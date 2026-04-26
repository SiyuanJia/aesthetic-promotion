const { execFileSync } = require('child_process');

function cleanText(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function execLarkJson(args, options = {}) {
  const stdout = execFileSync('lark-cli', args, {
    cwd: options.cwd || process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout);
}

function normalizeBaseResponse(response) {
  const fields = response?.data?.fields || [];
  const rows = response?.data?.data || [];
  const recordIds = response?.data?.record_id_list || [];

  return rows.map((row, index) => {
    const object = {};
    fields.forEach((fieldName, fieldIndex) => {
      object[fieldName] = row[fieldIndex];
    });
    return {
      recordId: recordIds[index] || '',
      fields: object,
      raw: row,
    };
  });
}

function listTableRecords({ baseToken, tableId, viewId, limit = 100, offset = 0 }) {
  const args = [
    'base',
    '+record-list',
    '--base-token',
    baseToken,
    '--table-id',
    tableId,
    '--limit',
    String(limit),
    '--offset',
    String(offset),
  ];

  if (viewId) {
    args.push('--view-id', viewId);
  }

  const response = execLarkJson(args);
  return {
    records: normalizeBaseResponse(response),
    hasMore: Boolean(response?.data?.has_more),
    nextOffset: offset + limit,
    rawResponse: response,
  };
}

function getAllTableRecords({ baseToken, tableId, viewId, pageSize = 100, maxPages = 0 }) {
  const records = [];
  let offset = 0;
  let page = 0;

  while (true) {
    if (maxPages > 0 && page >= maxPages) {
      throw new Error(`Reached maxPages=${maxPages} while listing Base records for table ${tableId}.`);
    }

    const result = listTableRecords({
      baseToken,
      tableId,
      viewId,
      limit: pageSize,
      offset,
    });
    records.push(...result.records);
    page += 1;
    if (!result.hasMore) break;
    offset = result.nextOffset;
  }

  return records;
}

function getTableFieldNames({ baseToken, tableId, viewId }) {
  return listTableRecords({
    baseToken,
    tableId,
    viewId,
    limit: 1,
    offset: 0,
  }).rawResponse?.data?.fields || [];
}

function listBaseTables({ baseToken }) {
  const response = execLarkJson([
    'base',
    '+table-list',
    '--base-token',
    baseToken,
  ]);

  return response?.data?.items || [];
}

function listTableFields({ baseToken, tableId }) {
  const response = execLarkJson([
    'base',
    '+field-list',
    '--base-token',
    baseToken,
    '--table-id',
    tableId,
  ]);

  return response?.data?.items || [];
}

function createBase({ name, folderToken, timeZone }) {
  const args = [
    'base',
    '+base-create',
    '--name',
    name,
  ];

  if (folderToken) {
    args.push('--folder-token', folderToken);
  }
  if (timeZone) {
    args.push('--time-zone', timeZone);
  }

  return execLarkJson(args);
}

function createTable({ baseToken, name }) {
  return execLarkJson([
    'base',
    '+table-create',
    '--base-token',
    baseToken,
    '--name',
    name,
  ]);
}

function createField({ baseToken, tableId, field }) {
  return execLarkJson([
    'base',
    '+field-create',
    '--base-token',
    baseToken,
    '--table-id',
    tableId,
    '--json',
    JSON.stringify(field),
  ]);
}

function filterPayloadToKnownFields(payload, fieldNames = []) {
  if (!Array.isArray(fieldNames) || fieldNames.length === 0) {
    return { ...payload };
  }

  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => fieldNames.includes(key))
  );
}

function normalizePinUrl(pinUrl) {
  if (!pinUrl) return '';
  const match = String(pinUrl).match(/\/pin\/(\d+)\/?/);
  if (match) {
    return `https://jp.pinterest.com/pin/${match[1]}/`;
  }
  return String(pinUrl).trim();
}

function normalizeSourceType(value) {
  const normalized = cleanText(value).toLowerCase();
  if (!normalized) return '';
  if (normalized === 'pinterest') return 'pinterest';
  if (['local_folder', 'localfolder', 'local', '本地文件夹', '本地'].includes(normalized)) {
    return 'local_folder';
  }
  return normalized;
}

function getRecordSourceType(record) {
  const fields = record?.fields || {};
  const explicit = normalizeSourceType(fields['来源类型']);
  if (explicit) return explicit;

  const platform = cleanText(fields['来源平台']).toLowerCase();
  if (platform === 'pinterest') return 'pinterest';
  if (platform === 'localfolder' || platform === 'local_folder' || platform === 'local' || platform === '本地文件夹') {
    return 'local_folder';
  }

  if (cleanText(fields['Pin ID']) || cleanText(fields['Pin URL'])) {
    return 'pinterest';
  }
  if (cleanText(fields['来源文件名']) || cleanText(fields['来源相对路径']) || cleanText(fields['来源目录'])) {
    return 'local_folder';
  }
  if (cleanText(fields['记录ID']).startsWith('local-')) {
    return 'local_folder';
  }
  return '';
}

function getRecordSourceId(record) {
  const fields = record?.fields || {};
  const explicit = cleanText(fields['来源唯一ID']);
  if (explicit) return explicit;

  const pinId = cleanText(fields['Pin ID']);
  if (pinId) return `pinterest:${pinId}`;

  const sourceType = getRecordSourceType(record);
  const hash = cleanText(fields['图片 Hash']);
  const logicalRecordId = cleanText(fields['记录ID']);

  if (sourceType === 'local_folder') {
    if (hash) return `local:${hash}`;
    if (logicalRecordId) return `local:${logicalRecordId}`;
  }

  if (hash) return `asset:${hash}`;
  if (logicalRecordId) return `record:${logicalRecordId}`;
  if (cleanText(record?.recordId)) return `record:${record.recordId}`;
  return '';
}

function getRecordSourceLabel(record) {
  const fields = record?.fields || {};
  return cleanText(fields['来源集合'] || fields['来源目录'] || fields['来源平台']);
}

function getRecordDisplayTitle(record) {
  const fields = record?.fields || {};
  return cleanText(fields['灵感标题'] || fields['标题'] || fields['来源文件名']);
}

function getRecordsByPinIds({ records, pinIds }) {
  const targetPinIds = new Set((pinIds || []).map((value) => String(value).trim()).filter(Boolean));
  return records.filter((record) => targetPinIds.has(String(record.fields['Pin ID'] || '').trim()));
}

function getRecordsByPinUrls({ records, pinUrls }) {
  const targetUrls = new Set((pinUrls || []).map(normalizePinUrl).filter(Boolean));
  return records.filter((record) => targetUrls.has(normalizePinUrl(record.fields['Pin URL'] || '')));
}

function getRecordsBySourceIds({ records, sourceIds }) {
  const targetSourceIds = new Set((sourceIds || []).map(cleanText).filter(Boolean));
  return (records || []).filter((record) => targetSourceIds.has(getRecordSourceId(record)));
}

function resolveExplicitReferenceRecords({ records, sourceIds = [], pinIds = [], pinUrls = [] }) {
  const orderedTargets = [];
  const seen = new Set();

  for (const sourceId of sourceIds) {
    const normalized = cleanText(sourceId);
    const key = `source:${normalized}`;
    if (!seen.has(key) && normalized) {
      seen.add(key);
      orderedTargets.push({ type: 'sourceId', value: normalized });
    }
  }

  for (const pinId of pinIds) {
    const normalized = cleanText(pinId);
    const key = `id:${normalized}`;
    if (!seen.has(key) && normalized) {
      seen.add(key);
      orderedTargets.push({ type: 'pinId', value: normalized });
    }
  }

  for (const pinUrl of pinUrls) {
    const normalized = normalizePinUrl(pinUrl);
    const key = `url:${normalized}`;
    if (!seen.has(key) && normalized) {
      seen.add(key);
      orderedTargets.push({ type: 'pinUrl', value: normalized });
    }
  }

  const resolvedRecords = [];
  const missingTargets = [];
  const usedRecordIds = new Set();

  for (const target of orderedTargets) {
    let match;
    if (target.type === 'sourceId') {
      match = records.find((record) => getRecordSourceId(record) === target.value);
    } else if (target.type === 'pinId') {
      match = records.find((record) => String(record.fields['Pin ID'] || '').trim() === target.value);
    } else {
      match = records.find((record) => normalizePinUrl(record.fields['Pin URL'] || '') === target.value);
    }

    if (!match) {
      missingTargets.push(target);
      continue;
    }

    if (!usedRecordIds.has(match.recordId)) {
      usedRecordIds.add(match.recordId);
      resolvedRecords.push(match);
    }
  }

  return {
    resolvedRecords,
    missingTargets,
  };
}

function upsertRecord({ baseToken, tableId, recordId, payload }) {
  const args = [
    'base',
    '+record-upsert',
    '--base-token',
    baseToken,
    '--table-id',
    tableId,
    '--json',
    JSON.stringify(payload),
  ];

  if (recordId) {
    args.push('--record-id', recordId);
  }

  return execLarkJson(args);
}

function uploadRecordAttachment({ baseToken, tableId, recordId, fieldId = '图片展示', file, name, cwd }) {
  return execLarkJson([
    'base',
    '+record-upload-attachment',
    '--base-token',
    baseToken,
    '--table-id',
    tableId,
    '--record-id',
    recordId,
    '--field-id',
    fieldId,
    '--file',
    file,
    '--name',
    name,
  ], {
    cwd,
  });
}

module.exports = {
  cleanText,
  execLarkJson,
  normalizeBaseResponse,
  listTableRecords,
  getAllTableRecords,
  getTableFieldNames,
  listBaseTables,
  listTableFields,
  createBase,
  createTable,
  createField,
  filterPayloadToKnownFields,
  normalizePinUrl,
  normalizeSourceType,
  getRecordSourceType,
  getRecordSourceId,
  getRecordSourceLabel,
  getRecordDisplayTitle,
  getRecordsByPinIds,
  getRecordsByPinUrls,
  getRecordsBySourceIds,
  resolveExplicitReferenceRecords,
  upsertRecord,
  uploadRecordAttachment,
};
