#!/usr/bin/env node

const { execFileSync } = require('child_process');
const {
  listBaseTables,
  listTableFields,
  createBase,
  createTable,
  createField,
} = require('./feishu-base');
const {
  DEFAULT_CONFIG,
  getUserConfigPath,
  readUserConfig,
  writeUserConfig,
} = require('./skill-config');

const DEFAULT_BASE_NAME = DEFAULT_CONFIG.defaultBaseName;
const DEFAULT_TABLE_NAME = DEFAULT_CONFIG.defaultTableName;
const REQUIRED_FIELDS = [
  { field_name: '灵感标题', type: 'text' },
  { field_name: '标题', type: 'text' },
  { field_name: '记录ID', type: 'text' },
  { field_name: '来源类型', type: 'text' },
  { field_name: '来源唯一ID', type: 'text' },
  { field_name: '来源平台', type: 'text' },
  { field_name: '来源集合', type: 'text' },
  { field_name: '来源文件名', type: 'text' },
  { field_name: '来源相对路径', type: 'text' },
  { field_name: '来源目录', type: 'text' },
  { field_name: '导入批次', type: 'text' },
  { field_name: 'Board URL', type: 'text' },
  { field_name: 'Pin ID', type: 'text' },
  { field_name: 'Pin URL', type: 'text' },
  { field_name: '图片 URL', type: 'text' },
  { field_name: '缩略图 URL', type: 'text' },
  { field_name: '原始描述', type: 'text' },
  { field_name: '图片 Hash', type: 'text' },
  { field_name: '图片展示', type: 'attachment' },
  { field_name: '一句话摘要', type: 'text' },
  { field_name: '主色', type: 'text' },
  { field_name: '辅助色', type: 'text' },
  { field_name: '色彩关键词', type: 'text' },
  { field_name: '材质标签', type: 'text' },
  { field_name: '组件标签', type: 'text' },
  { field_name: '设计思想标签', type: 'text' },
  { field_name: '适用场景', type: 'text' },
  { field_name: '可借鉴点', type: 'text' },
  { field_name: '原始分析 JSON', type: 'text' },
  { field_name: '处理状态', type: 'text' },
  { field_name: '错误信息', type: 'text' },
  { field_name: '采集时间', type: 'datetime' },
  { field_name: '分析时间', type: 'datetime' },
];

function parseArgs(argv, localConfig = {}) {
  const args = {
    baseToken: process.env.AESTHETIC_PROMOTION_BASE_TOKEN || process.env.FEISHU_BASE_TOKEN || localConfig.defaultBaseToken || '',
    tableId: process.env.AESTHETIC_PROMOTION_TABLE_ID || process.env.FEISHU_TABLE_ID || localConfig.defaultTableId || '',
    baseName: process.env.AESTHETIC_PROMOTION_BASE_NAME || localConfig.defaultBaseName || DEFAULT_BASE_NAME,
    tableName: process.env.AESTHETIC_PROMOTION_TABLE_NAME || localConfig.defaultTableName || DEFAULT_TABLE_NAME,
    folderToken: process.env.AESTHETIC_PROMOTION_FOLDER_TOKEN || localConfig.defaultFolderToken || '',
    timeZone: process.env.AESTHETIC_PROMOTION_TIME_ZONE || localConfig.timeZone || 'Asia/Shanghai',
    persist: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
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
    if (arg === '--base-name') {
      args.baseName = argv[i + 1] || args.baseName;
      i += 1;
      continue;
    }
    if (arg === '--table-name') {
      args.tableName = argv[i + 1] || args.tableName;
      i += 1;
      continue;
    }
    if (arg === '--folder-token') {
      args.folderToken = argv[i + 1] || args.folderToken;
      i += 1;
      continue;
    }
    if (arg === '--time-zone') {
      args.timeZone = argv[i + 1] || args.timeZone;
      i += 1;
      continue;
    }
    if (arg === '--persist') {
      args.persist = true;
    }
  }

  return args;
}

function hasCommand(command) {
  try {
    execFileSync('bash', ['-lc', `command -v ${command}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function getAuthStatus() {
  try {
    const stdout = execFileSync('lark-cli', ['auth', 'status'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(stdout);
  } catch (error) {
    return {
      tokenStatus: 'invalid',
      error: error.message || String(error),
    };
  }
}

function inferBaseToken(response) {
  return response?.data?.app?.app_token
    || response?.data?.app_token
    || response?.data?.base_token
    || response?.data?.base?.app_token
    || response?.data?.base?.base_token
    || '';
}

function inferTableId(response) {
  return response?.data?.table_id
    || response?.data?.table?.table_id
    || response?.data?.table?.id
    || '';
}

function ensureTableByName(baseToken, tableName) {
  const tables = listBaseTables({ baseToken });
  const existing = tables.find((item) => String(item.table_name || '').trim() === tableName);
  if (existing) {
    return {
      tableId: existing.table_id,
      tableName: existing.table_name,
      created: false,
    };
  }

  const createResult = createTable({
    baseToken,
    name: tableName,
  });
  return {
    tableId: inferTableId(createResult),
    tableName,
    created: true,
    raw: createResult,
  };
}

function ensureRequiredFields({ baseToken, tableId }) {
  const existingFields = listTableFields({ baseToken, tableId });
  const existingNames = new Set(existingFields.map((item) => String(item.field_name || '').trim()));
  const createdFields = [];

  for (const field of REQUIRED_FIELDS) {
    if (existingNames.has(field.field_name)) continue;
    createField({
      baseToken,
      tableId,
      field,
    });
    createdFields.push(field.field_name);
    existingNames.add(field.field_name);
  }

  return {
    existingFieldCount: existingFields.length,
    createdFields,
  };
}

function maybePersistConfig(currentConfig, args, resolved) {
  if (!args.persist) {
    return {
      persisted: false,
      configPath: getUserConfigPath(),
    };
  }

  const result = writeUserConfig({
    ...currentConfig,
    defaultBaseToken: resolved.baseToken,
    defaultTableId: resolved.tableId,
    defaultBaseName: args.baseName,
    defaultTableName: args.tableName,
    defaultFolderToken: args.folderToken || currentConfig.defaultFolderToken || '',
    timeZone: args.timeZone,
  });

  return {
    persisted: true,
    configPath: result.configPath,
  };
}

function runBootstrap(args) {
  const prereqs = {
    larkCliInstalled: hasCommand('lark-cli'),
    authStatus: null,
  };

  if (!prereqs.larkCliInstalled) {
    return {
      status: 'blocked',
      reason: 'missing_lark_cli',
      nextStep: '请先安装 lark-cli，然后重新运行 bootstrap。',
      prereqs,
    };
  }

  prereqs.authStatus = getAuthStatus();
  if (prereqs.authStatus.tokenStatus !== 'valid') {
    return {
      status: 'blocked',
      reason: 'not_authenticated',
      nextStep: '请先执行 `! lark-cli auth login` 完成登录，再重新运行 bootstrap。',
      prereqs,
    };
  }

  let baseToken = args.baseToken;
  let baseCreated = false;
  if (!baseToken) {
    const baseResult = createBase({
      name: args.baseName,
      folderToken: args.folderToken || undefined,
      timeZone: args.timeZone || undefined,
    });
    baseToken = inferBaseToken(baseResult);
    baseCreated = true;
  }

  if (!baseToken) {
    throw new Error('Failed to resolve base token after bootstrap.');
  }

  let tableId = args.tableId;
  let tableCreated = false;
  if (!tableId) {
    const ensured = ensureTableByName(baseToken, args.tableName);
    tableId = ensured.tableId;
    tableCreated = ensured.created;
  }

  if (!tableId) {
    throw new Error('Failed to resolve table id after bootstrap.');
  }

  const fieldResult = ensureRequiredFields({ baseToken, tableId });
  const currentConfig = readUserConfig().config;
  const persistResult = maybePersistConfig(currentConfig, args, { baseToken, tableId });

  return {
    status: 'completed',
    prereqs,
    baseToken,
    tableId,
    baseName: args.baseName,
    tableName: args.tableName,
    baseCreated,
    tableCreated,
    createdFields: fieldResult.createdFields,
    config: persistResult,
  };
}

function main() {
  const localConfig = readUserConfig().config;
  const args = parseArgs(process.argv.slice(2), localConfig);
  const result = runBootstrap(args);
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message || error);
    process.exit(1);
  }
}

module.exports = {
  REQUIRED_FIELDS,
  parseArgs,
  runBootstrap,
};
