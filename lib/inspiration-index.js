const fs = require('fs');
const path = require('path');
const {
  getAllTableRecords,
  getRecordSourceType,
  getRecordSourceId,
} = require('./feishu-base');

const INDEX_HEADER = [
  '# 轻量图库索引',
  '',
  '> 用于 `brief only` 模式的全库速查。这里只保留轻量摘要，完整数据仍以飞书为准。',
].join('\n');

const INDEX_FIELDS = [
  ['Source Type', 'sourceType'],
  ['Source ID', 'sourceId'],
  ['Pin ID', 'pinId'],
  ['Pin URL', 'pinUrl'],
  ['灵感标题', 'inspirationTitle'],
  ['一句话摘要', 'summary'],
  ['主色', 'primaryColors'],
  ['辅助色', 'secondaryColors'],
  ['材质标签', 'materials'],
  ['组件标签', 'components'],
  ['设计思想标签', 'designTags'],
  ['适用场景', 'scenes'],
  ['可借鉴点', 'borrowPoints'],
];

function cleanText(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function splitKeywords(text) {
  const normalized = cleanText(text);
  const roughParts = normalized
    .split(/[\s，,、；;|/]+/)
    .map((item) => cleanText(item).toLowerCase())
    .filter(Boolean);

  const cjkTokens = [];
  const cjkMatches = normalized.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const chunk of cjkMatches) {
    cjkTokens.push(chunk.toLowerCase());
    for (let size = 2; size <= Math.min(6, chunk.length); size += 1) {
      for (let index = 0; index <= chunk.length - size; index += 1) {
        cjkTokens.push(chunk.slice(index, index + size).toLowerCase());
      }
    }
  }

  return Array.from(new Set([...roughParts, ...cjkTokens]));
}

function normalizeIndexEntry(entry = {}) {
  const pinId = cleanText(entry.pinId || entry['Pin ID']);
  const sourceType = cleanText(entry.sourceType || entry['Source Type']) || (pinId ? 'pinterest' : '');
  const sourceId = cleanText(entry.sourceId || entry['Source ID']) || (pinId ? `pinterest:${pinId}` : '');

  return {
    sourceType,
    sourceId,
    pinId,
    pinUrl: cleanText(entry.pinUrl || entry['Pin URL']),
    inspirationTitle: cleanText(entry.inspirationTitle || entry['灵感标题']),
    summary: cleanText(entry.summary || entry['一句话摘要']),
    primaryColors: cleanText(entry.primaryColors || entry['主色']),
    secondaryColors: cleanText(entry.secondaryColors || entry['辅助色']),
    materials: cleanText(entry.materials || entry['材质标签']),
    components: cleanText(entry.components || entry['组件标签']),
    designTags: cleanText(entry.designTags || entry['设计思想标签']),
    scenes: cleanText(entry.scenes || entry['适用场景']),
    borrowPoints: cleanText(entry.borrowPoints || entry['可借鉴点']),
  };
}

function parseEntryBlock(block) {
  const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
  const entry = {
    raw: block.trim(),
  };

  for (const line of lines) {
    const match = line.match(/^[-*]\s*([^:：]+)[:：]\s*(.+)$/);
    if (!match) continue;
    const key = cleanText(match[1]);
    const value = cleanText(match[2]);
    entry[key] = value;
  }

  const normalized = normalizeIndexEntry(entry);
  if (!normalized.sourceId && !normalized.pinId) return null;
  return {
    ...normalized,
    raw: entry.raw,
  };
}

function readInspirationIndex(indexPath) {
  if (!fs.existsSync(indexPath)) {
    return [];
  }

  const content = fs.readFileSync(indexPath, 'utf8');
  return content
    .split(/\n\s*\n(?=-\s*(?:Source Type|Source ID|Pin ID)[:：])/)
    .map(parseEntryBlock)
    .filter(Boolean);
}

function scoreEntryAgainstBrief(entry, brief) {
  const briefTokens = splitKeywords(brief);
  if (briefTokens.length === 0) return 0;

  const textFields = [
    entry.sourceType,
    entry.sourceId,
    entry.inspirationTitle,
    entry.summary,
    entry.primaryColors,
    entry.secondaryColors,
    entry.materials,
    entry.components,
    entry.designTags,
    entry.scenes,
    entry.borrowPoints,
  ].join(' \n ')
    .toLowerCase();

  let score = 0;
  for (const token of briefTokens) {
    if (textFields.includes(token)) {
      score += token.length > 2 ? 3 : 1;
    }
  }

  return score;
}

function searchIndex({ brief, entries, limit = 8 }) {
  const scored = (entries || [])
    .map((entry) => ({
      ...entry,
      score: scoreEntryAgainstBrief(entry, brief),
    }))
    .sort((left, right) => right.score - left.score);

  const positiveMatches = scored.filter((entry) => entry.score > 0);
  if (positiveMatches.length > 0) {
    return positiveMatches.slice(0, limit);
  }

  return scored.slice(0, Math.min(limit, scored.length));
}

function compactIndexEntriesForModel(entries = []) {
  return (entries || []).map((entry) => ({
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    pinId: entry.pinId,
    pinUrl: entry.pinUrl,
    inspirationTitle: entry.inspirationTitle,
    summary: entry.summary,
    primaryColors: entry.primaryColors,
    secondaryColors: entry.secondaryColors,
    materials: entry.materials,
    components: entry.components,
    designTags: entry.designTags,
    scenes: entry.scenes,
    borrowPoints: entry.borrowPoints,
  }));
}

function pickIndexableRecords(records = []) {
  return (records || []).filter((record) => {
    const fields = record?.fields || {};
    const sourceId = getRecordSourceId(record);
    const pinId = cleanText(fields['Pin ID']);
    const status = cleanText(fields['处理状态']);
    const title = cleanText(fields['灵感标题']);
    const summary = cleanText(fields['一句话摘要']);

    if (!sourceId && !pinId) return false;
    if (status && status !== '已完成') return false;
    return Boolean(title || summary);
  });
}

function recordToIndexEntry(record) {
  const fields = record?.fields || {};
  return normalizeIndexEntry({
    sourceType: getRecordSourceType(record),
    sourceId: getRecordSourceId(record),
    pinId: fields['Pin ID'],
    pinUrl: fields['Pin URL'],
    inspirationTitle: fields['灵感标题'] || fields['标题'] || fields['来源文件名'],
    summary: fields['一句话摘要'],
    primaryColors: fields['主色'],
    secondaryColors: fields['辅助色'],
    materials: fields['材质标签'],
    components: fields['组件标签'],
    designTags: fields['设计思想标签'],
    scenes: fields['适用场景'],
    borrowPoints: fields['可借鉴点'],
  });
}

function countPopulatedFields(entry) {
  return Object.values(normalizeIndexEntry(entry)).filter(Boolean).length;
}

function sortIndexEntries(entries = []) {
  return [...(entries || [])].sort((left, right) => {
    const sourceTypeCompare = String(left.sourceType || '').localeCompare(String(right.sourceType || ''));
    if (sourceTypeCompare !== 0) return sourceTypeCompare;

    const sourceIdCompare = String(left.sourceId || '').localeCompare(String(right.sourceId || ''));
    if (sourceIdCompare !== 0) return sourceIdCompare;

    return String(left.pinUrl || '').localeCompare(String(right.pinUrl || ''));
  });
}

function buildIndexEntriesFromRecords(records = []) {
  const entryMap = new Map();

  for (const record of pickIndexableRecords(records)) {
    const entry = recordToIndexEntry(record);
    const key = entry.sourceId || entry.pinId;
    if (!key) continue;

    const existing = entryMap.get(key);
    if (!existing || countPopulatedFields(entry) >= countPopulatedFields(existing)) {
      entryMap.set(key, entry);
    }
  }

  return sortIndexEntries(Array.from(entryMap.values()));
}

function renderEntryBlock(entry) {
  const normalized = normalizeIndexEntry(entry);
  if (!normalized.sourceId && !normalized.pinId) return '';

  return INDEX_FIELDS
    .map(([label, key]) => {
      const value = normalized[key];
      return value ? `- ${label}: ${value}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

function renderInspirationIndex(entries = []) {
  const blocks = sortIndexEntries(entries)
    .map(renderEntryBlock)
    .filter(Boolean);

  return `${INDEX_HEADER}${blocks.length > 0 ? `\n\n${blocks.join('\n\n')}` : '\n'}`;
}

function writeInspirationIndex({ indexPath, entries }) {
  const normalizedEntries = sortIndexEntries(entries);
  const content = renderInspirationIndex(normalizedEntries);
  fs.writeFileSync(indexPath, content, 'utf8');

  return {
    indexPath,
    entryCount: normalizedEntries.length,
  };
}

function rebuildInspirationIndexFromRecords({ records, indexPath = path.join(process.cwd(), 'inspiration-index.md') }) {
  const entries = buildIndexEntriesFromRecords(records);
  const result = writeInspirationIndex({ indexPath, entries });

  return {
    ...result,
    sourceRecordCount: Array.isArray(records) ? records.length : 0,
  };
}

function syncInspirationIndexFromBase({
  baseToken,
  tableId,
  viewId,
  indexPath = path.join(process.cwd(), 'inspiration-index.md'),
  pageSize = 100,
  maxPages = 0,
}) {
  const records = getAllTableRecords({
    baseToken,
    tableId,
    viewId,
    pageSize,
    maxPages,
  });

  return rebuildInspirationIndexFromRecords({
    records,
    indexPath,
  });
}

module.exports = {
  readInspirationIndex,
  searchIndex,
  cleanText,
  splitKeywords,
  compactIndexEntriesForModel,
  normalizeIndexEntry,
  pickIndexableRecords,
  recordToIndexEntry,
  sortIndexEntries,
  buildIndexEntriesFromRecords,
  renderInspirationIndex,
  writeInspirationIndex,
  rebuildInspirationIndexFromRecords,
  syncInspirationIndexFromBase,
};
