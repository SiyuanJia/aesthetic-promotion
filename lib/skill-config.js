const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_CONFIG = {
  defaultBaseToken: '',
  defaultTableId: '',
  defaultTableName: 'Pins V2',
  defaultBaseName: '审美灵感库',
  defaultBoardUrl: '',
  defaultLocalFolder: '',
  defaultChromePath: '',
  defaultFolderToken: '',
  timeZone: 'Asia/Shanghai',
  pinterestBatchSize: 3,
  localBatchSize: 5,
};

function normalizeConfig(config = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...config,
  };
}

function getUserConfigPath() {
  return path.join(os.homedir(), '.claude', 'aesthetic-promotion.local.json');
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8') || '{}');
  } catch (error) {
    throw new Error(`Failed to read JSON at ${filePath}: ${error.message || error}`);
  }
}

function readUserConfig() {
  const configPath = getUserConfigPath();
  const config = readJsonIfExists(configPath);
  return {
    configPath,
    config: normalizeConfig(config || {}),
    exists: Boolean(config),
  };
}

function writeUserConfig(config = {}) {
  const configPath = getUserConfigPath();
  const normalized = normalizeConfig(config);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  return {
    configPath,
    config: normalized,
  };
}

function readModelConfig() {
  const explicitPath = process.env.AESTHETIC_PROMOTION_MODEL_CONFIG || '';
  const candidatePaths = [
    explicitPath,
    path.join(os.homedir(), '.claude', 'aesthetic-promotion.model.json'),
  ].filter(Boolean);

  for (const filePath of candidatePaths) {
    const parsed = readJsonIfExists(filePath);
    if (parsed) {
      return {
        configPath: filePath,
        config: parsed,
        exists: true,
      };
    }
  }

  return {
    configPath: explicitPath || path.join(os.homedir(), '.claude', 'aesthetic-promotion.model.json'),
    config: null,
    exists: false,
  };
}

function buildModelConfigFromEnv() {
  const apiKey = process.env.AESTHETIC_PROMOTION_API_KEY || process.env.MODEL_API_KEY || '';
  const url = process.env.AESTHETIC_PROMOTION_MODEL_URL || '';
  const model = process.env.AESTHETIC_PROMOTION_MODEL_NAME || '';

  if (!apiKey || !url || !model) {
    return null;
  }

  return {
    name: 'aesthetic-promotion-env-model',
    url,
    method: process.env.AESTHETIC_PROMOTION_MODEL_METHOD || 'POST',
    model,
    apiKey,
    requestFormat: 'openai-compatible',
    imageInputMode: 'image_url',
    headers: {
      Accept: 'application/json',
      Authorization: 'Bearer {{apiKey}}',
      'Content-Type': 'application/json',
    },
    extraBody: {
      stream: false,
      max_tokens: Number(process.env.AESTHETIC_PROMOTION_MODEL_MAX_TOKENS || 3200),
    },
    timeoutMs: Number(process.env.AESTHETIC_PROMOTION_MODEL_TIMEOUT_MS || 300000),
    batchSize: Number(process.env.AESTHETIC_PROMOTION_BATCH_SIZE || 3),
  };
}

function resolveModelConfig() {
  const envConfig = buildModelConfigFromEnv();
  if (envConfig) {
    return {
      source: 'env',
      configPath: '',
      config: envConfig,
    };
  }

  const fileResult = readModelConfig();
  if (fileResult.config) {
    return {
      source: 'file',
      configPath: fileResult.configPath,
      config: fileResult.config,
    };
  }

  return {
    source: 'missing',
    configPath: fileResult.configPath,
    config: null,
  };
}

function resolveWorkspaceDir(explicitWorkspace) {
  if (explicitWorkspace) {
    return path.resolve(process.cwd(), explicitWorkspace);
  }
  return process.cwd();
}

function resolveIndexPath({ workspaceDir, indexPath }) {
  if (indexPath) {
    return path.resolve(process.cwd(), indexPath);
  }
  return path.join(workspaceDir, 'inspiration-index.md');
}

module.exports = {
  DEFAULT_CONFIG,
  normalizeConfig,
  getUserConfigPath,
  readUserConfig,
  writeUserConfig,
  readModelConfig,
  resolveModelConfig,
  resolveWorkspaceDir,
  resolveIndexPath,
};
