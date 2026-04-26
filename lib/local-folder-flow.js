#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadModelConfig } = require('./model-client');
const {
  getAllTableRecords,
  getTableFieldNames,
  filterPayloadToKnownFields,
  getRecordSourceId,
  upsertRecord,
  uploadRecordAttachment,
} = require('./feishu-base');
const {
  analyzeImage,
  buildFeishuPayload,
} = require('./image-analysis');
const { syncInspirationIndexFromBase } = require('./inspiration-index');
const { readUserConfig, resolveWorkspaceDir, resolveIndexPath } = require('./skill-config');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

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

function buildDefaultImportBatch() {
  return `local-import-${formatDateTime(new Date()).replace(/[: ]/g, '-')}`;
}

function parseArgs(argv, localConfig = {}) {
  const args = {
    folder: process.env.AESTHETIC_PROMOTION_LOCAL_FOLDER || localConfig.defaultLocalFolder || '',
    recursive: false,
    batchSize: Number(process.env.AESTHETIC_PROMOTION_LOCAL_BATCH_SIZE || localConfig.localBatchSize || 5),
    baseToken: process.env.AESTHETIC_PROMOTION_BASE_TOKEN || process.env.FEISHU_BASE_TOKEN || localConfig.defaultBaseToken || '',
    tableId: process.env.AESTHETIC_PROMOTION_TABLE_ID || process.env.FEISHU_TABLE_ID || localConfig.defaultTableId || '',
    importBatch: buildDefaultImportBatch(),
    collection: '',
    outputFormat: 'pretty',
    workspace: '',
    indexPath: '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--folder') {
      args.folder = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--recursive') {
      args.recursive = true;
      continue;
    }
    if (arg === '--batch-size') {
      args.batchSize = Number(argv[index + 1] || args.batchSize);
      index += 1;
      continue;
    }
    if (arg === '--base-token') {
      args.baseToken = argv[index + 1] || args.baseToken;
      index += 1;
      continue;
    }
    if (arg === '--table-id') {
      args.tableId = argv[index + 1] || args.tableId;
      index += 1;
      continue;
    }
    if (arg === '--import-batch') {
      args.importBatch = argv[index + 1] || args.importBatch;
      index += 1;
      continue;
    }
    if (arg === '--collection') {
      args.collection = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--workspace') {
      args.workspace = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--index-path') {
      args.indexPath = argv[index + 1] || '';
      index += 1;
      continue;
    }
    if (arg === '--output-format') {
      args.outputFormat = argv[index + 1] || args.outputFormat;
      index += 1;
    }
  }

  return args;
}

function normalizeBatchSize(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return 5;
  return Math.floor(parsed);
}

function isImageFile(filePath) {
  return IMAGE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function walkFolder(folderPath, recursive) {
  const entries = fs.readdirSync(folderPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const absolutePath = path.join(folderPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        files.push(...walkFolder(absolutePath, recursive));
      }
      continue;
    }

    if (entry.isFile() && isImageFile(absolutePath)) {
      files.push(absolutePath);
    }
  }

  return files.sort((left, right) => left.localeCompare(right));
}

function hashFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function getExistingIndexes(records) {
  const recordsBySourceId = new Map();
  const recordsByHash = new Map();

  for (const record of records || []) {
    const sourceId = getRecordSourceId(record);
    const hash = String(record?.fields?.['图片 Hash'] || '').trim();
    if (sourceId && !recordsBySourceId.has(sourceId)) {
      recordsBySourceId.set(sourceId, record);
    }
    if (hash && !recordsByHash.has(hash)) {
      recordsByHash.set(hash, record);
    }
  }

  return { recordsBySourceId, recordsByHash };
}

function shouldResumeExistingRecord(record) {
  if (!record) return false;
  const status = String(record?.fields?.['处理状态'] || '').trim();
  const attachments = record?.fields?.['图片展示'];
  const hasAttachment = Array.isArray(attachments) ? attachments.length > 0 : Boolean(attachments);
  return status !== '已完成' || !hasAttachment;
}

function copyFileToUploadStaging(filePath, hash, workspaceDir) {
  const uploadDir = path.join(workspaceDir, 'tmp', 'local-upload');
  ensureDir(uploadDir);
  const ext = path.extname(filePath).toLowerCase();
  const stagedName = `${hash}${ext}`;
  const stagedAbsolutePath = path.join(uploadDir, stagedName);
  fs.copyFileSync(filePath, stagedAbsolutePath);
  return {
    absolutePath: stagedAbsolutePath,
    relativePath: `./tmp/local-upload/${stagedName}`,
    stagedName,
  };
}

function buildLocalSourceFields({ filePath, rootFolder, collection, importBatch, hash }) {
  const relativePath = path.relative(rootFolder, filePath) || path.basename(filePath);
  const sourceId = `local:${hash}`;
  return {
    '灵感标题': path.basename(filePath),
    '标题': path.basename(filePath),
    '记录ID': `local-${hash.slice(0, 16)}`,
    '来源类型': 'local_folder',
    '来源唯一ID': sourceId,
    '来源平台': '本地文件夹',
    '来源集合': collection,
    '来源文件名': path.basename(filePath),
    '来源相对路径': relativePath,
    '来源目录': rootFolder,
    '导入批次': importBatch,
    '图片 Hash': hash,
    '采集时间': formatDateTime(new Date()),
  };
}

function extractRecordId(response) {
  return response?.data?.record?.record_id_list?.[0]
    || response?.data?.record_id
    || response?.data?.record?.record_id
    || '';
}

async function importLocalFile({
  filePath,
  rootFolder,
  collection,
  importBatch,
  config,
  tableFieldNames,
  baseToken,
  tableId,
  existingRecordId,
  workspaceDir,
}) {
  const hash = hashFile(filePath);
  const sourceFields = buildLocalSourceFields({
    filePath,
    rootFolder,
    collection,
    importBatch,
    hash,
  });

  const createPayload = filterPayloadToKnownFields({
    ...sourceFields,
    '处理状态': '待分析',
    '错误信息': '',
  }, tableFieldNames);

  let recordId = existingRecordId || '';
  if (recordId) {
    upsertRecord({
      baseToken,
      tableId,
      recordId,
      payload: createPayload,
    });
  } else {
    const createResult = upsertRecord({
      baseToken,
      tableId,
      payload: createPayload,
    });
    recordId = extractRecordId(createResult);
  }

  if (!recordId) {
    throw new Error(`Failed to create record for ${filePath}`);
  }

  const stagedUpload = copyFileToUploadStaging(filePath, hash, workspaceDir);

  try {
    uploadRecordAttachment({
      baseToken,
      tableId,
      recordId,
      fieldId: '图片展示',
      file: stagedUpload.relativePath,
      name: path.basename(filePath),
      cwd: workspaceDir,
    });

    const analysis = await analyzeImage({
      config,
      imagePath: filePath,
    });
    const finalPayload = filterPayloadToKnownFields({
      ...sourceFields,
      ...buildFeishuPayload(analysis.parsedModelOutput, analysis.modelContent),
    }, tableFieldNames);

    upsertRecord({
      baseToken,
      tableId,
      recordId,
      payload: finalPayload,
    });

    return {
      filePath,
      fileName: path.basename(filePath),
      sourceId: sourceFields['来源唯一ID'],
      recordId,
      hash,
      status: 'completed',
      relativePath: sourceFields['来源相对路径'],
      feishuFields: analysis.parsedModelOutput?.images?.[0]?.feishuFields || {},
    };
  } catch (error) {
    upsertRecord({
      baseToken,
      tableId,
      recordId,
      payload: filterPayloadToKnownFields({
        ...sourceFields,
        '处理状态': '分析失败',
        '错误信息': error.message || String(error),
        '分析时间': formatDateTime(new Date()),
      }, tableFieldNames),
    });

    return {
      filePath,
      fileName: path.basename(filePath),
      sourceId: sourceFields['来源唯一ID'],
      recordId,
      hash,
      status: 'failed',
      relativePath: sourceFields['来源相对路径'],
      error: error.message || String(error),
    };
  }
}

function buildPrettyOutput(result) {
  const lines = [];
  lines.push('=== Summary ===');
  lines.push(`Folder: ${result.folder}`);
  lines.push(`Collection: ${result.collection}`);
  lines.push(`Import Batch: ${result.importBatch}`);
  lines.push(`Discovered Images: ${result.discoveredImages}`);
  lines.push(`Planned Imports: ${result.plannedImports}`);
  lines.push(`Processed Count: ${result.processedCount}`);
  lines.push(`Skipped Duplicates: ${result.skippedDuplicates.length}`);
  lines.push(`Failures: ${result.results.filter((item) => item.status === 'failed').length}`);
  lines.push('');

  if (result.skippedDuplicates.length > 0) {
    lines.push('=== Skipped Duplicates ===');
    for (const item of result.skippedDuplicates) {
      lines.push(`- ${item.relativePath} | ${item.reason}`);
    }
    lines.push('');
  }

  lines.push('=== Results ===');
  for (const item of result.results) {
    lines.push(`- ${item.status.toUpperCase()} | ${item.relativePath}`);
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
  const folder = args.folder ? path.resolve(process.cwd(), args.folder) : '';
  if (!folder) {
    throw new Error('Please provide --folder <path>.');
  }
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    throw new Error(`Folder not found: ${folder}`);
  }

  if (!args.baseToken) {
    throw new Error('Please provide --base-token <token> or configure AESTHETIC_PROMOTION_BASE_TOKEN.');
  }
  if (!args.tableId) {
    throw new Error('Please provide --table-id <id> or configure AESTHETIC_PROMOTION_TABLE_ID.');
  }

  args.batchSize = normalizeBatchSize(args.batchSize);
  const workspaceDir = resolveWorkspaceDir(args.workspace);
  ensureDir(workspaceDir);
  const indexPath = resolveIndexPath({ workspaceDir, indexPath: args.indexPath });
  const collection = args.collection || path.basename(folder);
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
  const files = walkFolder(folder, args.recursive);

  if (files.length === 0) {
    throw new Error(`No image files found in ${folder}`);
  }

  const duplicateHashesInBatch = new Set();
  const candidates = [];
  const skippedDuplicates = [];

  for (const filePath of files) {
    const hash = hashFile(filePath);
    const sourceId = `local:${hash}`;
    const relativePath = path.relative(folder, filePath) || path.basename(filePath);
    const existingRecord = existingIndexes.recordsBySourceId.get(sourceId) || existingIndexes.recordsByHash.get(hash) || null;

    if (duplicateHashesInBatch.has(hash)) {
      skippedDuplicates.push({ relativePath, sourceId, reason: 'duplicate_in_folder_batch' });
      continue;
    }
    duplicateHashesInBatch.add(hash);

    if (existingRecord && !shouldResumeExistingRecord(existingRecord)) {
      skippedDuplicates.push({ relativePath, sourceId, reason: 'existing_source_id' });
      continue;
    }

    candidates.push({
      filePath,
      hash,
      sourceId,
      relativePath,
      existingRecordId: existingRecord?.recordId || '',
      resume: Boolean(existingRecord),
    });
  }

  const filesToImport = candidates.slice(0, Math.min(args.batchSize, candidates.length));
  const results = [];

  for (const item of filesToImport) {
    results.push(await importLocalFile({
      filePath: item.filePath,
      rootFolder: folder,
      collection,
      importBatch: args.importBatch,
      config,
      tableFieldNames,
      baseToken: args.baseToken,
      tableId: args.tableId,
      existingRecordId: item.existingRecordId,
      workspaceDir,
    }));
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
    folder,
    collection,
    importBatch: args.importBatch,
    recursive: args.recursive,
    requestedBatchSize: args.batchSize,
    discoveredImages: files.length,
    plannedImports: filesToImport.length,
    processedCount: results.length,
    skippedDuplicates,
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
  walkFolder,
  hashFile,
  shouldResumeExistingRecord,
  buildLocalSourceFields,
  importLocalFile,
};
