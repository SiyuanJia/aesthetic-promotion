#!/usr/bin/env node

const { syncInspirationIndexFromBase } = require('./inspiration-index');
const { readUserConfig, resolveIndexPath } = require('./skill-config');

function parseArgs(argv, localConfig = {}) {
  const args = {
    baseToken: process.env.AESTHETIC_PROMOTION_BASE_TOKEN || process.env.FEISHU_BASE_TOKEN || localConfig.defaultBaseToken || '',
    tableId: process.env.AESTHETIC_PROMOTION_TABLE_ID || process.env.FEISHU_TABLE_ID || localConfig.defaultTableId || '',
    viewId: '',
    indexPath: resolveIndexPath({ workspaceDir: process.cwd() }),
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
    if (arg === '--view-id') {
      args.viewId = argv[i + 1] || args.viewId;
      i += 1;
      continue;
    }
    if (arg === '--index-path') {
      args.indexPath = resolveIndexPath({ workspaceDir: process.cwd(), indexPath: argv[i + 1] || args.indexPath });
      i += 1;
    }
  }

  return args;
}

function main() {
  const localConfig = readUserConfig().config;
  const args = parseArgs(process.argv.slice(2), localConfig);

  if (!args.baseToken) {
    throw new Error('Please provide --base-token <token> or configure AESTHETIC_PROMOTION_BASE_TOKEN.');
  }
  if (!args.tableId) {
    throw new Error('Please provide --table-id <id> or configure AESTHETIC_PROMOTION_TABLE_ID.');
  }

  const result = syncInspirationIndexFromBase({
    baseToken: args.baseToken,
    tableId: args.tableId,
    viewId: args.viewId || undefined,
    indexPath: args.indexPath,
  });

  console.log(JSON.stringify({
    status: 'completed',
    indexPath: result.indexPath,
    entryCount: result.entryCount,
    sourceRecordCount: result.sourceRecordCount,
  }, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error.message || error);
  process.exit(1);
}
