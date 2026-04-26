const {
  getRecordSourceId,
  getRecordSourceLabel,
  getRecordSourceType,
  getRecordDisplayTitle,
} = require('./feishu-base');

function pickHighSignalFields(fields = {}) {
  const preferredNames = [
    '灵感标题',
    '一句话摘要',
    '主色',
    '辅助色',
    '材质标签',
    '组件标签',
    '设计思想标签',
    '适用场景',
    '可借鉴点',
    '来源类型',
    '来源唯一ID',
    '来源文件名',
    '来源集合',
    '来源目录',
    'Pin ID',
    'Pin URL',
  ];

  return preferredNames
    .filter((name) => fields[name] !== undefined && fields[name] !== null && String(fields[name]).trim() !== '')
    .map((fieldName) => ({
      fieldName,
      fieldValue: fields[fieldName],
      whyItMatters: explainFieldImportance(fieldName),
    }));
}

function explainFieldImportance(fieldName) {
  switch (fieldName) {
    case '灵感标题':
      return '快速建立该灵感的总体定位。';
    case '一句话摘要':
      return '提供最浓缩的视觉与创意判断。';
    case '主色':
    case '辅助色':
      return '帮助模型理解主要色彩关系。';
    case '材质标签':
      return '帮助模型理解质感与表面语言。';
    case '组件标签':
      return '帮助模型理解具体可迁移的视觉组件。';
    case '设计思想标签':
      return '帮助模型理解方法论与风格内核。';
    case '适用场景':
      return '帮助模型匹配任务场景。';
    case '可借鉴点':
      return '帮助模型抓住最值得迁移的设计原则。';
    case '来源类型':
      return '帮助模型识别该灵感记录来自 Pinterest 还是本地文件夹。';
    case '来源唯一ID':
      return '用于统一追踪参考来源。';
    case '来源文件名':
    case '来源目录':
    case '来源集合':
      return '补充来源语境，帮助理解这条灵感的归属与整理方式。';
    case 'Pin ID':
    case 'Pin URL':
      return '用于精确追踪 Pinterest 参考来源。';
    default:
      return '补充理解该参考记录。';
  }
}

function buildRecordEnvelope(record) {
  if (!record) return null;
  const fields = record.fields || {};
  return {
    recordId: record.recordId || '',
    sourceId: getRecordSourceId(record),
    sourceType: getRecordSourceType(record),
    sourceLabel: getRecordSourceLabel(record),
    displayTitle: getRecordDisplayTitle(record),
    fields,
    attachments: {
      imageDisplay: fields['图片展示'] || [],
      imageUrl: fields['图片 URL'] || '',
      previewUrl: fields['缩略图 URL'] || '',
    },
    focusFields: pickHighSignalFields(fields),
    raw: record.raw,
  };
}

function buildSourceContextEnvelope({ sourceRecords, brief, sourceType }) {
  const envelopes = (sourceRecords || []).map(buildRecordEnvelope).filter(Boolean);
  return {
    sourceType,
    brief,
    referenceCount: envelopes.length,
    records: envelopes,
  };
}

function buildReferenceContextEnvelope(referenceRecords) {
  return {
    records: (referenceRecords || []).map(buildRecordEnvelope).filter(Boolean),
  };
}

module.exports = {
  pickHighSignalFields,
  buildRecordEnvelope,
  buildSourceContextEnvelope,
  buildReferenceContextEnvelope,
};
