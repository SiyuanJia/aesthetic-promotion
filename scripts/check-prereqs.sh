#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SKILL_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  printf '{"status":"blocked","reason":"missing_node","nextStep":"请先安装 Node.js。"}\n'
  exit 1
fi

if ! command -v lark-cli >/dev/null 2>&1; then
  printf '{"status":"blocked","reason":"missing_lark_cli","nextStep":"请先安装 lark-cli。"}\n'
  exit 1
fi

AUTH_JSON="$(lark-cli auth status 2>/dev/null || true)"
if [ -z "$AUTH_JSON" ]; then
  printf '{"status":"blocked","reason":"auth_status_unavailable","nextStep":"请先执行 ! lark-cli auth login。"}\n'
  exit 1
fi

AUTH_JSON="$AUTH_JSON" node - "$SKILL_ROOT" <<'EOF'
const path = require('path');
const skillRoot = process.argv[2];
const { readUserConfig, resolveModelConfig } = require(path.join(skillRoot, 'lib', 'skill-config.js'));

const auth = JSON.parse(process.env.AUTH_JSON || '{}');
const userConfig = readUserConfig();
const modelConfig = resolveModelConfig();
const authValid = auth.tokenStatus === 'valid';
const modelConfigOk = Boolean(modelConfig.config && modelConfig.config.apiKey && modelConfig.config.apiKey !== 'PASTE_YOUR_KEY_HERE' && modelConfig.config.apiKey !== 'YOUR_API_KEY');
const status = authValid && modelConfigOk ? 'completed' : 'blocked';
const reason = !authValid ? 'not_authenticated' : (!modelConfigOk ? 'missing_model_config' : '');
const nextStep = !authValid
  ? '请先执行 ! lark-cli auth login。'
  : (!modelConfigOk ? '请先配置环境变量或填写 ~/.claude/aesthetic-promotion.model.json。' : '');

console.log(JSON.stringify({
  status,
  reason,
  nextStep,
  prereqs: {
    node: true,
    larkCli: true,
    authValid,
    modelConfigOk,
  },
  authStatus: {
    tokenStatus: auth.tokenStatus || 'unknown',
    userName: auth.userName || '',
    expiresAt: auth.expiresAt || '',
  },
  localConfig: {
    configPath: userConfig.configPath,
    exists: userConfig.exists,
    hasDefaultBaseToken: Boolean(userConfig.config.defaultBaseToken),
    hasDefaultTableId: Boolean(userConfig.config.defaultTableId),
    hasDefaultBoardUrl: Boolean(userConfig.config.defaultBoardUrl),
    hasDefaultLocalFolder: Boolean(userConfig.config.defaultLocalFolder),
    hasDefaultChromePath: Boolean(userConfig.config.defaultChromePath),
  },
  modelConfig: {
    source: modelConfig.source,
    configPath: modelConfig.configPath || '',
  },
}, null, 2));
EOF
