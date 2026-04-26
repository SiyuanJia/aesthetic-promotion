#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { loadModelConfig } = require('./model-client');
const { analyzeImage, buildFeishuPayload } = require('./image-analysis');
const { syncInspirationIndexFromBase } = require('./inspiration-index');
const {
  getAllTableRecords,
  getTableFieldNames,
  filterPayloadToKnownFields,
  getRecordSourceId,
  upsertRecord,
  uploadRecordAttachment,
} = require('./feishu-base');
const { readUserConfig, resolveWorkspaceDir, resolveIndexPath } = require('./skill-config');

const SOURCE_TYPE_PINTEREST = 'pinterest';
const runtimeOptions = {
  boardUrl: '',
  chromePath: '',
  baseToken: '',
  tableId: '',
};

function setRuntimeOptions(options = {}) {
  Object.assign(runtimeOptions, options);
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') + ' ' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join(':');
}

function parseArgs(argv, localConfig = {}) {
  const args = {
    boardUrl: process.env.AESTHETIC_PROMOTION_BOARD_URL || localConfig.defaultBoardUrl || '',
    chromePath: process.env.AESTHETIC_PROMOTION_CHROME_PATH || process.env.CHROME_PATH || localConfig.defaultChromePath || '',
    batchSize: Number(process.env.AESTHETIC_PROMOTION_PINTEREST_BATCH_SIZE || localConfig.pinterestBatchSize || 3),
    baseToken: process.env.AESTHETIC_PROMOTION_BASE_TOKEN || process.env.FEISHU_BASE_TOKEN || localConfig.defaultBaseToken || '',
    tableId: process.env.AESTHETIC_PROMOTION_TABLE_ID || process.env.FEISHU_TABLE_ID || localConfig.defaultTableId || '',
    outputFormat: 'pretty',
    workspace: '',
    indexPath: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--board-url') {
      args.boardUrl = argv[i + 1] || args.boardUrl;
      i += 1;
      continue;
    }
    if (arg === '--chrome-path') {
      args.chromePath = argv[i + 1] || args.chromePath;
      i += 1;
      continue;
    }
    if (arg === '--batch-size') {
      args.batchSize = Number(argv[i + 1] || args.batchSize);
      i += 1;
      continue;
    }
    if (arg === '--base-token') {
      args.baseToken = argv[i + 1] || args.baseToken;
      i += 1;
      continue;
    }
    if (arg === '--table-id') {
      args.tableId = argv[i + 1] || args.tableId;
      i += 1;
      continue;
    }
    if (arg === '--workspace') {
      args.workspace = argv[i + 1] || args.workspace;
      i += 1;
      continue;
    }
    if (arg === '--index-path') {
      args.indexPath = argv[i + 1] || args.indexPath;
      i += 1;
      continue;
    }
    if (arg === '--output-format') {
      args.outputFormat = argv[i + 1] || args.outputFormat;
      i += 1;
    }
  }

  return args;
}

function normalizeBatchSize(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return 3;
  return Math.floor(parsed);
}

function extractPinId(pinUrl) {
  const match = String(pinUrl || '').match(/\/pin\/(\d+)\/?/);
  return match ? match[1] : null;
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function pickFirstValue(...values) {
  for (const value of values) {
    if (typeof value === 'string') {
      const normalized = cleanText(value);
      if (normalized) return normalized;
      continue;
    }
    if (value !== undefined && value !== null) {
      return value;
    }
  }
  return null;
}

function parseBoardCount(value) {
  const text = cleanText(value);
  if (!text) return null;
  const match = text.match(/(\d+)\s*(?:张\s*Pin\s*图|Pins?)/i);
  return match ? Number(match[1]) : null;
}

function canonicalizePinUrl(pinUrl, pinId, boardUrl = runtimeOptions.boardUrl) {
  const resolvedPinId = pinId || extractPinId(pinUrl || '');
  if (resolvedPinId) {
    return `https://jp.pinterest.com/pin/${resolvedPinId}/`;
  }
  if (!pinUrl) return null;
  try {
    return new URL(pinUrl, boardUrl).toString();
  } catch {
    return null;
  }
}

function pickBestImageFromImages(images = {}) {
  return pickFirstValue(
    images.orig?.url,
    images['736x']?.url,
    images['564x']?.url,
    images['474x']?.url,
    images['236x']?.url,
    images['170x']?.url,
    images['136x136']?.url
  );
}

function pickPreviewImageFromImages(images = {}) {
  return pickFirstValue(
    images['236x']?.url,
    images['170x']?.url,
    images['136x136']?.url,
    images['474x']?.url,
    images.orig?.url
  );
}

function sourcePriority(source) {
  switch (source) {
    case 'embedded_state':
      return 3;
    case 'json_ld':
      return 2;
    case 'board_dom':
      return 1;
    default:
      return 0;
  }
}

function normalizePinRecord(pin, boardContext = {}, boardUrl = runtimeOptions.boardUrl) {
  const pinId = pickFirstValue(pin.pinId, extractPinId(pin.pinUrl || '')) || '';
  const pinUrl = canonicalizePinUrl(pin.pinUrl, pinId, boardUrl) || '';
  const previewUrl = pickFirstValue(pin.previewUrl, pin.imagePreviewUrl) || '';
  const rawPosition = pin.position;
  const position = rawPosition === '' || rawPosition === null || rawPosition === undefined
    ? null
    : Number(rawPosition);
  const collectionSources = Array.from(new Set([
    ...(pin.collectionSources || []),
    pin.collectionSource,
  ].filter(Boolean)));

  return {
    sourceType: SOURCE_TYPE_PINTEREST,
    boardUrl: pickFirstValue(pin.boardUrl, boardContext.boardUrl, boardUrl) || boardUrl,
    boardId: pickFirstValue(pin.boardId, boardContext.boardId) || '',
    boardName: pickFirstValue(pin.boardName, boardContext.boardName) || '',
    boardPinCount: pickFirstValue(pin.boardPinCount, boardContext.expectedPinCount) || 0,
    pinId,
    pinUrl,
    imageUrl: pickFirstValue(pin.imageUrl, previewUrl) || '',
    previewUrl,
    imagePreviewUrl: previewUrl,
    title: pickFirstValue(pin.title) || '',
    description: pickFirstValue(pin.description) || '',
    ariaLabel: pickFirstValue(pin.ariaLabel) || '',
    position: Number.isFinite(position) ? position : null,
    collectionSource: pin.collectionSource || '',
    collectionSources,
    collectedAt: pickFirstValue(pin.collectedAt) || new Date().toISOString(),
  };
}

function mergePinRecords(existingPin, incomingPin, boardContext = {}, boardUrl = runtimeOptions.boardUrl) {
  const existing = normalizePinRecord(existingPin, boardContext, boardUrl);
  const incoming = normalizePinRecord(incomingPin, boardContext, boardUrl);
  const primary = sourcePriority(incoming.collectionSource) > sourcePriority(existing.collectionSource)
    ? incoming
    : existing;
  const secondary = primary === incoming ? existing : incoming;
  const previewUrl = pickFirstValue(
    primary.previewUrl,
    secondary.previewUrl,
    primary.imagePreviewUrl,
    secondary.imagePreviewUrl
  ) || '';
  const positions = [existing.position, incoming.position].filter((value) => Number.isFinite(value));

  return {
    sourceType: SOURCE_TYPE_PINTEREST,
    boardUrl: pickFirstValue(primary.boardUrl, secondary.boardUrl, boardContext.boardUrl, boardUrl) || boardUrl,
    boardId: pickFirstValue(primary.boardId, secondary.boardId, boardContext.boardId) || '',
    boardName: pickFirstValue(primary.boardName, secondary.boardName, boardContext.boardName) || '',
    boardPinCount: pickFirstValue(primary.boardPinCount, secondary.boardPinCount, boardContext.expectedPinCount) || 0,
    pinId: pickFirstValue(primary.pinId, secondary.pinId) || '',
    pinUrl: pickFirstValue(primary.pinUrl, secondary.pinUrl) || '',
    imageUrl: pickFirstValue(primary.imageUrl, secondary.imageUrl, previewUrl) || '',
    previewUrl,
    imagePreviewUrl: previewUrl,
    title: pickFirstValue(primary.title, secondary.title, primary.ariaLabel, secondary.ariaLabel) || '',
    description: pickFirstValue(primary.description, secondary.description) || '',
    ariaLabel: pickFirstValue(primary.ariaLabel, secondary.ariaLabel, primary.title, secondary.title) || '',
    position: positions.length ? Math.min(...positions) : null,
    collectionSource: primary.collectionSource || secondary.collectionSource || '',
    collectionSources: Array.from(new Set([
      ...existing.collectionSources,
      ...incoming.collectionSources,
      existing.collectionSource,
      incoming.collectionSource,
    ].filter(Boolean))),
    collectedAt: pickFirstValue(existing.collectedAt, incoming.collectedAt) || new Date().toISOString(),
  };
}

function mergePinCandidates(existingPins, candidates, boardContext = {}, boardUrl = runtimeOptions.boardUrl) {
  const pinMap = new Map(
    existingPins.map((pin) => {
      const normalized = normalizePinRecord(pin, boardContext, boardUrl);
      return [normalized.pinId || normalized.pinUrl, normalized];
    })
  );

  for (const candidate of candidates) {
    const normalized = normalizePinRecord(candidate, boardContext, boardUrl);
    const key = normalized.pinId || normalized.pinUrl;
    if (!key) continue;
    const existing = pinMap.get(key);
    pinMap.set(key, existing ? mergePinRecords(existing, normalized, boardContext, boardUrl) : normalized);
  }

  return Array.from(pinMap.values()).sort((left, right) => {
    const leftPosition = Number.isFinite(left.position) ? left.position : Number.MAX_SAFE_INTEGER;
    const rightPosition = Number.isFinite(right.position) ? right.position : Number.MAX_SAFE_INTEGER;
    if (leftPosition !== rightPosition) {
      return leftPosition - rightPosition;
    }
    return String(left.pinId || left.pinUrl).localeCompare(String(right.pinId || right.pinUrl));
  });
}

function guessExtension(url, contentType) {
  if (contentType?.includes('png')) return '.png';
  if (contentType?.includes('webp')) return '.webp';
  if (contentType?.includes('gif')) return '.gif';
  const urlPath = new URL(url).pathname.toLowerCase();
  if (urlPath.endsWith('.png')) return '.png';
  if (urlPath.endsWith('.webp')) return '.webp';
  if (urlPath.endsWith('.gif')) return '.gif';
  return '.jpg';
}

function buildPinterestSourceFields(pin, imageInfo) {
  return {
    '记录ID': `pin-${pin.pinId}`,
    '来源类型': SOURCE_TYPE_PINTEREST,
    '来源唯一ID': `pinterest:${pin.pinId}`,
    '来源平台': 'Pinterest',
    '来源集合': pin.boardName,
    'Board URL': pin.boardUrl || runtimeOptions.boardUrl,
    'Pin ID': pin.pinId,
    'Pin URL': pin.pinUrl,
    '标题': pin.title || '',
    '原始描述': pin.description || '',
    '图片 URL': pin.imageUrl,
    '缩略图 URL': pin.previewUrl || pin.imageUrl,
    '图片 Hash': imageInfo?.hash || '',
    '采集时间': formatDateTime(new Date()),
  };
}

async function extractBoardMetadata(page) {
  return page.evaluate(() => {
    const cleanText = (value) => {
      if (typeof value !== 'string') return '';
      return value.replace(/\s+/g, ' ').trim();
    };
    const parseBoardCount = (value) => {
      const text = cleanText(value);
      if (!text) return null;
      const match = text.match(/(\d+)\s*(?:张\s*Pin\s*图|Pins?)/i);
      return match ? Number(match[1]) : null;
    };
    const jsonScripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    const reduxScript = jsonScripts.find((script) => (script.textContent || '').includes('initialReduxState'));
    let boardFromState = null;

    if (reduxScript) {
      try {
        const parsed = JSON.parse(reduxScript.textContent || '{}');
        const boards = Object.values(parsed?.initialReduxState?.boards || {});
        boardFromState = boards[0] || null;
      } catch {
        boardFromState = null;
      }
    }

    const boardHeader = document.querySelector('[data-test-id="board-header"]');
    const boardCountNode = document.querySelector('[data-test-id="board-count-info"]')
      || document.querySelector('[data-test-id="board-summary-container"]');
    const titleNode = document.querySelector('[data-test-id="board-title"]') || document.querySelector('h1');
    const titleText = cleanText(titleNode?.textContent || '');
    const headerText = cleanText(boardHeader?.textContent || '');
    const boardCountText = cleanText(boardCountNode?.textContent || headerText || '');

    return {
      boardId: cleanText(String(boardFromState?.id || '')),
      boardName: cleanText(boardFromState?.name || titleText || document.title || ''),
      expectedPinCount: boardFromState?.pin_count || parseBoardCount(boardCountText) || parseBoardCount(document.title) || 0,
      boardUrl: new URL(boardFromState?.url || location.pathname, location.origin).toString(),
      metadataSource: boardFromState ? 'embedded_state' : titleText ? 'dom' : 'title',
    };
  });
}

async function extractPinsFromEmbeddedState(page, boardContext) {
  return page.evaluate((context) => {
    const cleanText = (value) => {
      if (typeof value !== 'string') return '';
      return value.replace(/\s+/g, ' ').trim();
    };
    const pickFirstValue = (...values) => {
      for (const value of values) {
        if (typeof value === 'string') {
          const normalized = cleanText(value);
          if (normalized) return normalized;
          continue;
        }
        if (value !== undefined && value !== null) {
          return value;
        }
      }
      return null;
    };
    const canonicalizePinUrl = (pinUrl, pinId) => {
      const resolvedPinId = pinId || (typeof pinUrl === 'string' ? (pinUrl.match(/\/pin\/(\d+)\/?/) || [])[1] : '');
      if (resolvedPinId) {
        return `https://jp.pinterest.com/pin/${resolvedPinId}/`;
      }
      if (!pinUrl) return null;
      try {
        return new URL(pinUrl, location.origin).toString();
      } catch {
        return null;
      }
    };
    const pickBestImageFromImages = (images = {}) => pickFirstValue(
      images.orig?.url,
      images['736x']?.url,
      images['564x']?.url,
      images['474x']?.url,
      images['236x']?.url,
      images['170x']?.url,
      images['136x136']?.url
    );
    const pickPreviewImageFromImages = (images = {}) => pickFirstValue(
      images['236x']?.url,
      images['170x']?.url,
      images['136x136']?.url,
      images['474x']?.url,
      images.orig?.url
    );

    const jsonScripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    const reduxScript = jsonScripts.find((script) => (script.textContent || '').includes('initialReduxState'));
    if (!reduxScript) return [];

    let parsed;
    try {
      parsed = JSON.parse(reduxScript.textContent || '{}');
    } catch {
      return [];
    }

    const state = parsed?.initialReduxState || {};
    const pins = Object.values(state.pins || {});
    return pins
      .filter((pin) => String(pin?.board?.id || pin?.board_id || '') === String(context.boardId || ''))
      .map((pin) => {
        const pinId = cleanText(String(pin.id || ''));
        return {
          pinId,
          pinUrl: canonicalizePinUrl(pin.url, pinId),
          imageUrl: pickBestImageFromImages(pin.images || {}),
          previewUrl: pickPreviewImageFromImages(pin.images || {}),
          title: pickFirstValue(pin.grid_title, pin.title),
          description: pickFirstValue(pin.description, pin.unauth_description, pin.unauth_on_page_description),
          ariaLabel: '',
          position: null,
          boardId: String(context.boardId || ''),
          boardName: context.boardName || '',
          boardUrl: context.boardUrl || location.href,
          boardPinCount: Number(context.expectedPinCount || 0),
          collectionSource: 'embedded_state',
        };
      })
      .filter((pin) => pin.pinId && pin.pinUrl);
  }, boardContext);
}

async function extractPinsFromJsonLd(page, boardContext) {
  return page.evaluate((context) => {
    const cleanText = (value) => {
      if (typeof value !== 'string') return '';
      return value.replace(/\s+/g, ' ').trim();
    };
    const canonicalizePinUrl = (pinUrl, pinId) => {
      const resolvedPinId = pinId || (typeof pinUrl === 'string' ? (pinUrl.match(/\/pin\/(\d+)\/?/) || [])[1] : '');
      if (resolvedPinId) {
        return `https://jp.pinterest.com/pin/${resolvedPinId}/`;
      }
      if (!pinUrl) return null;
      try {
        return new URL(pinUrl, location.origin).toString();
      } catch {
        return null;
      }
    };
    const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
    const itemList = scripts.map((script) => {
      try {
        return JSON.parse(script.textContent || '{}');
      } catch {
        return null;
      }
    }).find((entry) => entry?.['@type'] === 'ItemList');

    if (!itemList?.itemListElement) return [];

    return itemList.itemListElement
      .map((item) => {
        const pinUrl = canonicalizePinUrl(item.url, '');
        const pinId = pinUrl ? (pinUrl.match(/\/pin\/(\d+)\/?/) || [])[1] : '';
        return {
          pinId,
          pinUrl,
          imageUrl: '',
          previewUrl: '',
          title: cleanText(item.name || ''),
          description: '',
          ariaLabel: '',
          position: Number(item.position) || null,
          boardId: String(context.boardId || ''),
          boardName: context.boardName || '',
          boardUrl: context.boardUrl || location.href,
          boardPinCount: Number(context.expectedPinCount || 0),
          collectionSource: 'json_ld',
        };
      })
      .filter((pin) => pin.pinId && pin.pinUrl);
  }, boardContext);
}

async function extractPinsFromBoardDom(page, boardContext) {
  return page.evaluate((context) => {
    const cleanText = (value) => {
      if (typeof value !== 'string') return '';
      return value.replace(/\s+/g, ' ').trim();
    };
    const pickFirstValue = (...values) => {
      for (const value of values) {
        if (typeof value === 'string') {
          const normalized = cleanText(value);
          if (normalized) return normalized;
          continue;
        }
        if (value !== undefined && value !== null) {
          return value;
        }
      }
      return null;
    };
    const canonicalizePinUrl = (pinUrl, pinId) => {
      const resolvedPinId = pinId || (typeof pinUrl === 'string' ? (pinUrl.match(/\/pin\/(\d+)\/?/) || [])[1] : '');
      if (resolvedPinId) {
        return `https://jp.pinterest.com/pin/${resolvedPinId}/`;
      }
      if (!pinUrl) return null;
      try {
        return new URL(pinUrl, location.origin).toString();
      } catch {
        return null;
      }
    };

    const boardFeed = document.querySelector('[data-test-id="board-feed"]') || document;
    const anchors = Array.from(boardFeed.querySelectorAll('a[href*="/pin/"]'));
    const result = new Map();

    for (const anchor of anchors) {
      const pinId = (anchor.href.match(/\/pin\/(\d+)\/?/) || [])[1] || '';
      if (!pinId) continue;
      const card = anchor.closest('[data-test-id="pin"], [data-test-id="pin-with-alt-text"]');
      const img = anchor.querySelector('img') || card?.querySelector('img');
      const existing = result.get(pinId);
      const candidate = {
        pinId,
        pinUrl: canonicalizePinUrl(anchor.href, pinId),
        imageUrl: pickFirstValue(img?.currentSrc, img?.src) || '',
        previewUrl: pickFirstValue(img?.currentSrc, img?.src) || '',
        title: '',
        description: '',
        ariaLabel: pickFirstValue(anchor.getAttribute('aria-label'), img?.alt) || '',
        position: result.size + 1,
        boardId: String(context.boardId || ''),
        boardName: context.boardName || '',
        boardUrl: context.boardUrl || location.href,
        boardPinCount: Number(context.expectedPinCount || 0),
        collectionSource: 'board_dom',
      };

      if (!existing) {
        result.set(pinId, candidate);
        continue;
      }

      if (!existing.imageUrl && candidate.imageUrl) {
        result.set(pinId, candidate);
      }
    }

    return Array.from(result.values());
  }, boardContext);
}

async function limitedRecoveryScroll(page, boardContext, existingPins, boardUrl = runtimeOptions.boardUrl) {
  let pins = existingPins;
  const maxScrollAttempts = 3;

  for (let attempt = 0; attempt < maxScrollAttempts; attempt += 1) {
    if (boardContext.expectedPinCount && pins.length >= boardContext.expectedPinCount) {
      break;
    }

    await page.evaluate((stepIndex) => {
      const nextY = Math.min(
        document.body.scrollHeight - window.innerHeight,
        1200 * (stepIndex + 1)
      );
      window.scrollTo(0, Math.max(0, nextY));
    }, attempt);
    await page.waitForTimeout(1200);

    const embeddedPins = await extractPinsFromEmbeddedState(page, boardContext);
    const jsonLdPins = await extractPinsFromJsonLd(page, boardContext);
    const domPins = await extractPinsFromBoardDom(page, boardContext);
    pins = mergePinCandidates(pins, [...embeddedPins, ...jsonLdPins, ...domPins], boardContext, boardUrl);
  }

  return pins;
}

async function collectBoardPins({ boardUrl = runtimeOptions.boardUrl, chromePath = runtimeOptions.chromePath } = {}) {
  const launchOptions = {
    headless: true,
  };
  if (chromePath) {
    launchOptions.executablePath = chromePath;
  }

  const browser = await chromium.launch(launchOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
    await page.goto(boardUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    await page.waitForTimeout(8000);

    const boardContext = await extractBoardMetadata(page);
    const warnings = [];
    let pins = mergePinCandidates([], [
      ...(await extractPinsFromEmbeddedState(page, boardContext)),
      ...(await extractPinsFromJsonLd(page, boardContext)),
      ...(await extractPinsFromBoardDom(page, boardContext)),
    ], boardContext, boardUrl);

    if (boardContext.expectedPinCount && pins.length < boardContext.expectedPinCount) {
      pins = await limitedRecoveryScroll(page, boardContext, pins, boardUrl);
    }

    if (boardContext.expectedPinCount && pins.length < boardContext.expectedPinCount) {
      warnings.push(`expected ${boardContext.expectedPinCount} but only collected ${pins.length}`);
    }

    return {
      sourceType: SOURCE_TYPE_PINTEREST,
      boardUrl: boardContext.boardUrl || boardUrl,
      boardName: boardContext.boardName || '',
      expectedPinCount: boardContext.expectedPinCount || pins.length,
      actualPinCount: pins.length,
      pins,
      warnings,
    };
  } finally {
    await browser.close();
  }
}

async function downloadImage(imageUrl, pinId, workspaceDir, referer = runtimeOptions.boardUrl) {
  const tmpDir = path.join(workspaceDir, 'tmp', 'pinterest-downloads');
  ensureDir(tmpDir);
  const downloadPath = path.join(tmpDir, `pin-${pinId}.bin`);

  const contentType = execFileSync('python3', [
    '-c',
    [
      'import sys, urllib.request',
      'url, out, referer = sys.argv[1], sys.argv[2], sys.argv[3]',
      'req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": referer})',
      'r = urllib.request.urlopen(req, timeout=120)',
      'data = r.read()',
      'open(out, "wb").write(data)',
      'print(r.headers.get("Content-Type", ""))',
    ].join('; '),
    imageUrl,
    downloadPath,
    referer,
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

  const buffer = fs.readFileSync(downloadPath);
  const extension = guessExtension(imageUrl, contentType);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const fileName = `pin-${pinId}${extension}`;
  const absolutePath = path.join(tmpDir, fileName);
  fs.renameSync(downloadPath, absolutePath);
  return { absolutePath, relativePath: `./tmp/pinterest-downloads/${fileName}`, fileName, hash };
}

function removeFileIfExists(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}

function getExistingIndexes(records) {
  const recordsBySourceId = new Map();

  for (const record of records || []) {
    const sourceId = getRecordSourceId(record);
    if (sourceId && !recordsBySourceId.has(sourceId)) {
      recordsBySourceId.set(sourceId, record);
    }
  }

  return { recordsBySourceId };
}

function shouldResumeExistingRecord(record) {
  if (!record) return false;
  const status = String(record?.fields?.['处理状态'] || '').trim();
  const attachments = record?.fields?.['图片展示'];
  const hasAttachment = Array.isArray(attachments) ? attachments.length > 0 : Boolean(attachments);
  return status !== '已完成' || !hasAttachment;
}

function extractRecordId(response) {
  return response?.data?.record?.record_id_list?.[0]
    || response?.data?.record_id
    || response?.data?.record?.record_id
    || '';
}

async function processPin(pin, config, tableFieldNames, args, existingRecordId = '', workspaceDir = process.cwd()) {
  let imageInfo = null;
  let recordId = existingRecordId || '';

  try {
    imageInfo = await downloadImage(pin.imageUrl, pin.pinId, workspaceDir, args.boardUrl);
    const sourceFields = buildPinterestSourceFields(pin, imageInfo);
    const createPayload = filterPayloadToKnownFields({
      '灵感标题': pin.title || `Pinterest Pin ${pin.pinId}`,
      ...sourceFields,
      '处理状态': '待分析',
      '错误信息': '',
    }, tableFieldNames);

    if (recordId) {
      upsertRecord({
        baseToken: args.baseToken,
        tableId: args.tableId,
        recordId,
        payload: createPayload,
      });
    } else {
      const createResult = upsertRecord({
        baseToken: args.baseToken,
        tableId: args.tableId,
        payload: createPayload,
      });
      recordId = extractRecordId(createResult);
    }

    if (!recordId) {
      throw new Error(`Failed to create record for pin ${pin.pinId}`);
    }

    uploadRecordAttachment({
      baseToken: args.baseToken,
      tableId: args.tableId,
      recordId,
      fieldId: '图片展示',
      file: imageInfo.relativePath,
      name: imageInfo.fileName,
      cwd: workspaceDir,
    });

    const analysis = await analyzeImage({
      config,
      imagePath: imageInfo.absolutePath,
    });
    const finalPayload = filterPayloadToKnownFields({
      ...sourceFields,
      ...buildFeishuPayload(analysis.parsedModelOutput, analysis.modelContent),
    }, tableFieldNames);

    upsertRecord({
      baseToken: args.baseToken,
      tableId: args.tableId,
      recordId,
      payload: finalPayload,
    });

    return {
      pinId: pin.pinId,
      pinUrl: pin.pinUrl,
      sourceId: sourceFields['来源唯一ID'],
      recordId,
      imageUrl: pin.imageUrl,
      status: 'completed',
      title: pin.title || '',
      boardName: pin.boardName || '',
      feishuFields: analysis.parsedModelOutput?.images?.[0]?.feishuFields || {},
    };
  } catch (error) {
    const sourceFields = buildPinterestSourceFields(pin, imageInfo);
    if (recordId) {
      upsertRecord({
        baseToken: args.baseToken,
        tableId: args.tableId,
        recordId,
        payload: filterPayloadToKnownFields({
          ...sourceFields,
          '处理状态': '分析失败',
          '错误信息': error.message || String(error),
          '分析时间': formatDateTime(new Date()),
        }, tableFieldNames),
      });
    }

    return {
      pinId: pin.pinId,
      pinUrl: pin.pinUrl,
      sourceId: sourceFields['来源唯一ID'],
      recordId,
      imageUrl: pin.imageUrl,
      status: 'failed',
      title: pin.title || '',
      boardName: pin.boardName || '',
      error: error.message || String(error),
    };
  } finally {
    removeFileIfExists(imageInfo?.absolutePath);
  }
}

function buildPrettyOutput(result) {
  const lines = [];
  lines.push('=== Summary ===');
  lines.push(`Board URL: ${result.boardUrl}`);
  lines.push(`Board Name: ${result.boardName}`);
  lines.push(`Collector Count: ${result.collectorCount}`);
  lines.push(`Planned Imports: ${result.plannedImports}`);
  lines.push(`Processed Count: ${result.processedCount}`);
  lines.push(`Skipped Duplicates: ${result.skippedDuplicates.length}`);
  lines.push(`Failures: ${result.results.filter((item) => item.status === 'failed').length}`);
  if (result.warnings.length > 0) {
    lines.push(`Warnings: ${result.warnings.join(' | ')}`);
  }
  lines.push('');

  if (result.skippedDuplicates.length > 0) {
    lines.push('=== Skipped Duplicates ===');
    for (const item of result.skippedDuplicates) {
      lines.push(`- ${item.pinId || ''} | ${item.reason}`);
    }
    lines.push('');
  }

  lines.push('=== Results ===');
  for (const item of result.results) {
    lines.push(`- ${item.status.toUpperCase()} | ${item.pinId || ''}`);
    lines.push(`  Source ID: ${item.sourceId}`);
    lines.push(`  Record ID: ${item.recordId || ''}`);
    if (item.error) {
      lines.push(`  Error: ${item.error}`);
    }
  }
  lines.push('');
  lines.push('=== Index Sync ===');
  lines.push(`Status: ${result.indexSync.status}`);
  lines.push(`Entry Count: ${result.indexSync.entryCount}`);
  if (result.indexSync.error) {
    lines.push(`Error: ${result.indexSync.error}`);
  }

  return lines.join('\n');
}

async function main() {
  const localConfig = readUserConfig().config;
  const args = parseArgs(process.argv.slice(2), localConfig);
  args.batchSize = normalizeBatchSize(args.batchSize);

  if (!args.boardUrl) {
    throw new Error('Please provide --board-url <url>.');
  }
  if (!args.baseToken) {
    throw new Error('Please provide --base-token <token> or configure AESTHETIC_PROMOTION_BASE_TOKEN.');
  }
  if (!args.tableId) {
    throw new Error('Please provide --table-id <id> or configure AESTHETIC_PROMOTION_TABLE_ID.');
  }

  const workspaceDir = resolveWorkspaceDir(args.workspace);
  ensureDir(workspaceDir);
  const indexPath = resolveIndexPath({ workspaceDir, indexPath: args.indexPath });

  setRuntimeOptions(args);

  const config = loadModelConfig();
  const tableFieldNames = getTableFieldNames({
    baseToken: args.baseToken,
    tableId: args.tableId,
  });
  const existingRecords = getAllTableRecords({
    baseToken: args.baseToken,
    tableId: args.tableId,
  });
  const existingIndexes = getExistingIndexes(existingRecords);
  const collectionResult = await collectBoardPins({
    boardUrl: args.boardUrl,
    chromePath: args.chromePath || undefined,
  });

  if (collectionResult.actualPinCount === 0) {
    throw new Error(`No pins collected from board: ${args.boardUrl}`);
  }

  const skippedDuplicates = [];
  const candidates = [];
  const seenSourceIds = new Set();

  for (const pin of collectionResult.pins) {
    const normalizedPinId = pin.pinId || extractPinId(pin.pinUrl);
    const normalizedImageUrl = pin.imageUrl || pin.previewUrl;
    const sourceId = normalizedPinId ? `pinterest:${normalizedPinId}` : '';

    if (!normalizedPinId || !normalizedImageUrl || !sourceId) {
      skippedDuplicates.push({
        pinId: normalizedPinId || '',
        sourceId,
        reason: 'missing_pin_id_or_image',
      });
      continue;
    }

    if (seenSourceIds.has(sourceId)) {
      skippedDuplicates.push({
        pinId: normalizedPinId,
        sourceId,
        reason: 'duplicate_in_board_batch',
      });
      continue;
    }
    seenSourceIds.add(sourceId);

    const existingRecord = existingIndexes.recordsBySourceId.get(sourceId) || null;
    if (existingRecord && !shouldResumeExistingRecord(existingRecord)) {
      skippedDuplicates.push({
        pinId: normalizedPinId,
        sourceId,
        reason: 'existing_source_id',
      });
      continue;
    }

    candidates.push({
      ...pin,
      pinId: normalizedPinId,
      imageUrl: normalizedImageUrl,
      sourceId,
      existingRecordId: existingRecord?.recordId || '',
    });
  }

  const pinsToProcess = candidates.slice(0, Math.min(args.batchSize, candidates.length));
  const results = [];

  for (const pin of pinsToProcess) {
    results.push(await processPin(pin, config, tableFieldNames, args, pin.existingRecordId, workspaceDir));
  }

  let indexSync = {
    attempted: true,
    status: 'skipped',
    entryCount: 0,
    error: '',
  };

  try {
    const syncResult = syncInspirationIndexFromBase({
      baseToken: args.baseToken,
      tableId: args.tableId,
      indexPath,
    });
    indexSync = {
      attempted: true,
      status: 'completed',
      entryCount: syncResult.entryCount,
      error: '',
      indexPath,
    };
  } catch (error) {
    indexSync = {
      attempted: true,
      status: 'failed',
      entryCount: 0,
      error: error.message || String(error),
      indexPath,
    };
  }

  const result = {
    boardUrl: collectionResult.boardUrl,
    boardName: collectionResult.boardName,
    requestedBatchSize: args.batchSize,
    collectorCount: collectionResult.actualPinCount,
    expectedPinCount: collectionResult.expectedPinCount,
    plannedImports: pinsToProcess.length,
    processedCount: results.length,
    skippedDuplicates,
    warnings: collectionResult.warnings,
    indexSync,
    workspaceDir,
    results,
  };

  if (args.outputFormat === 'json') {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(buildPrettyOutput(result));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  collectBoardPins,
  mergePinCandidates,
  buildPinterestSourceFields,
  processPin,
};
