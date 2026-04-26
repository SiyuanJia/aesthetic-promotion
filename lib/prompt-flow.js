#!/usr/bin/env node

const {
  loadModelConfig,
  callJsonModel,
  assertBriefOnlyRetrievalOutput,
  assertBriefOnlyFinalOutput,
  assertStageOneOutput,
  assertStageTwoOutput,
} = require('./model-client');
const {
  getAllTableRecords,
  resolveExplicitReferenceRecords,
  getRecordSourceId,
  getRecordDisplayTitle,
} = require('./feishu-base');
const {
  readInspirationIndex,
  compactIndexEntriesForModel,
  syncInspirationIndexFromBase,
} = require('./inspiration-index');
const {
  buildSourceContextEnvelope,
  buildReferenceContextEnvelope,
} = require('./inspiration-context');
const {
  buildBriefOnlyRetrievalSelectionPrompt,
  buildBriefOnlyDirectGenerationPrompt,
  buildRetrievalOrchestrationPrompt,
  buildGenerationPrompt,
} = require('./inspiration-prompts');
const { readUserConfig, resolveIndexPath } = require('./skill-config');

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
    brief: '',
    sourceIds: [],
    pinIds: [],
    pinUrls: [],
    baseToken: process.env.AESTHETIC_PROMOTION_BASE_TOKEN || process.env.FEISHU_BASE_TOKEN || localConfig.defaultBaseToken || '',
    tableId: process.env.AESTHETIC_PROMOTION_TABLE_ID || process.env.FEISHU_TABLE_ID || localConfig.defaultTableId || '',
    viewId: '',
    referenceLimit: 8,
    writeback: false,
    stdoutMode: 'final',
    outputFormat: 'pretty',
    indexPath: resolveIndexPath({ workspaceDir: process.cwd() }),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--brief') {
      args.brief = argv[i + 1] || '';
      i += 1;
      continue;
    }
    if (arg === '--source-id') {
      args.sourceIds.push(argv[i + 1] || '');
      i += 1;
      continue;
    }
    if (arg === '--pin-id') {
      args.pinIds.push(argv[i + 1] || '');
      i += 1;
      continue;
    }
    if (arg === '--pin-url') {
      args.pinUrls.push(argv[i + 1] || '');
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
    if (arg === '--view-id') {
      args.viewId = argv[i + 1] || '';
      i += 1;
      continue;
    }
    if (arg === '--reference-limit') {
      args.referenceLimit = Number(argv[i + 1] || args.referenceLimit);
      i += 1;
      continue;
    }
    if (arg === '--index-path') {
      args.indexPath = resolveIndexPath({ workspaceDir: process.cwd(), indexPath: argv[i + 1] || args.indexPath });
      i += 1;
      continue;
    }
    if (arg === '--writeback') {
      args.writeback = true;
      continue;
    }
    if (arg === '--stdout-mode') {
      args.stdoutMode = argv[i + 1] || args.stdoutMode;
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

function resolveMode(args) {
  if (args.sourceIds.length > 0 || args.pinIds.length > 0 || args.pinUrls.length > 0) {
    return 'explicit_references';
  }
  if (args.brief) {
    return 'brief_only';
  }
  throw new Error('Please provide either --brief, or at least one --source-id/--pin-id/--pin-url.');
}

function normalizeReferenceLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 8;
  }
  return Math.floor(parsed);
}

function normalizeSelectedReferences(selectedReferences, referenceLimit) {
  const sortedReferences = [...(selectedReferences || [])].sort((left, right) => Number(left.rank) - Number(right.rank));
  const uniqueReferences = [];
  const seenSourceIds = new Set();

  for (const item of sortedReferences) {
    const sourceId = String(item.sourceId || '').trim();
    if (!sourceId || seenSourceIds.has(sourceId)) continue;
    seenSourceIds.add(sourceId);
    uniqueReferences.push({
      sourceId,
      sourceType: String(item.sourceType || '').trim(),
      pinId: String(item.pinId || '').trim(),
      rank: Number(item.rank),
      whySelected: String(item.whySelected || '').trim(),
      confidence: Number(item.confidence),
    });
    if (uniqueReferences.length >= referenceLimit) {
      break;
    }
  }

  return uniqueReferences.map((item, index) => ({
    ...item,
    rank: index + 1,
  }));
}

function ensureBriefOnlyIndex({ indexPath, baseToken, tableId, viewId }) {
  let indexEntries = readInspirationIndex(indexPath);
  if (indexEntries.length > 0) {
    return indexEntries;
  }

  syncInspirationIndexFromBase({
    baseToken,
    tableId,
    viewId: viewId || undefined,
    indexPath,
  });

  indexEntries = readInspirationIndex(indexPath);
  if (indexEntries.length === 0) {
    throw new Error(`No inspiration index entries found at ${indexPath}`);
  }

  return indexEntries;
}

async function runBriefOnlyModelRetrieval({ config, brief, indexEntries, referenceLimit }) {
  const promptText = buildBriefOnlyRetrievalSelectionPrompt({
    brief,
    indexEntries,
    referenceLimit,
  });
  const response = await callJsonModel({
    config,
    promptText,
    maxTokens: 3200,
  });
  const output = assertBriefOnlyRetrievalOutput(response.parsedModelOutput);
  const selectedReferences = normalizeSelectedReferences(output.retrievalDecision.selectedReferences, referenceLimit);

  if (selectedReferences.length === 0) {
    throw new Error('Brief-only semantic retrieval returned no usable source IDs.');
  }

  output.retrievalDecision.selectedReferences = selectedReferences;
  return {
    promptText,
    response,
    output,
    selectedReferences,
  };
}

function resolveBriefOnlyRecordsFromSelection({ allRecords, selectedReferences }) {
  const selectedSourceIds = (selectedReferences || []).map((item) => item.sourceId).filter(Boolean);
  return resolveExplicitReferenceRecords({
    records: allRecords,
    sourceIds: selectedSourceIds,
    pinIds: [],
    pinUrls: [],
  });
}

function buildRetrievalSelectionSummary({ selectedReferences, resolvedRecords }) {
  const recordBySourceId = new Map(
    (resolvedRecords || []).map((record) => [getRecordSourceId(record), record])
  );

  return (selectedReferences || []).map((item) => {
    const record = recordBySourceId.get(String(item.sourceId || '').trim());
    return {
      sourceId: item.sourceId,
      sourceType: item.sourceType,
      pinId: item.pinId,
      rank: item.rank,
      whySelected: item.whySelected,
      confidence: item.confidence,
      resolved: Boolean(record),
      recordId: record?.recordId || '',
      title: record ? getRecordDisplayTitle(record) : '',
    };
  });
}

function buildPrettyOutput(result) {
  const lines = [];
  lines.push('=== Summary ===');
  lines.push(`Mode: ${result.summary.mode}`);
  lines.push(`Title: ${result.summary.title}`);
  lines.push(`One-line Summary: ${result.summary.oneLineSummary}`);
  lines.push(`Reference Count: ${result.summary.referenceCount}`);
  if (result.summary.missingTargets.length > 0) {
    lines.push(`Missing Targets: ${result.summary.missingTargets.map((item) => `${item.type}:${item.value}`).join(', ')}`);
  }
  lines.push('');
  lines.push('=== Prompts ===');
  lines.push('[推荐版]');
  lines.push(result.promptResult['推荐版'] || '');
  lines.push('');
  lines.push('[增强版]');
  lines.push(result.promptResult['增强版'] || '');
  lines.push('');
  lines.push('[强约束版]');
  lines.push(result.promptResult['强约束版'] || '');
  lines.push('');

  if ((result.referenceResult.retrievalSelectionSummary || []).length > 0) {
    lines.push('=== Brief-only Selection ===');
    for (const item of result.referenceResult.retrievalSelectionSummary || []) {
      lines.push(`- Rank ${item.rank}: ${item.sourceId}${item.title ? ` | ${item.title}` : ''}${item.resolved ? '' : ' | unresolved'}`);
      lines.push(`  Why: ${item.whySelected}`);
      lines.push(`  Confidence: ${Number(item.confidence).toFixed(2)}`);
    }
    lines.push('');
  }

  lines.push('=== Matched References ===');
  for (const item of result.referenceResult.matchedReferenceSummary || []) {
    lines.push(`- Source ID: ${item.sourceId || ''}`);
    if (item.pinId) {
      lines.push(`  Pin ID: ${item.pinId}`);
    }
    lines.push(`  Record ID: ${item.recordId}`);
    lines.push(`  Title: ${item.title}`);
    if ((item.matchedFieldHighlights || []).length > 0) {
      lines.push(`  Highlights: ${item.matchedFieldHighlights.join(' | ')}`);
    }
  }
  lines.push('');
  lines.push('=== Reference Notes ===');
  for (const note of result.referenceResult.referenceRemarks || []) {
    lines.push(`- ${note}`);
  }
  lines.push('');
  lines.push('=== Process Highlights ===');
  lines.push(`Creative Direction: ${result.process.creativeDirection || ''}`);
  if ((result.process.namedStyles || []).length > 0) {
    lines.push(`Named Styles: ${result.process.namedStyles.join(' | ')}`);
  }
  if ((result.process.background || []).length > 0) {
    lines.push(`Background: ${result.process.background.join(' | ')}`);
  }
  if ((result.process.primaryPalette || []).length > 0) {
    lines.push(`Primary Palette: ${result.process.primaryPalette.join(' | ')}`);
  }
  if ((result.process.secondaryPalette || []).length > 0) {
    lines.push(`Secondary Palette: ${result.process.secondaryPalette.join(' | ')}`);
  }
  if ((result.process.mustKeep || []).length > 0) {
    lines.push(`Must Keep: ${(result.process.mustKeep || []).join(' | ')}`);
  }
  if ((result.process.shouldAvoid || []).length > 0) {
    lines.push(`Should Avoid: ${(result.process.shouldAvoid || []).join(' | ')}`);
  }
  lines.push('');
  lines.push('=== Meta ===');
  lines.push(`Generated At: ${result.meta.generatedAt}`);
  lines.push(`Model: ${result.meta.model}`);
  lines.push(`Version: ${result.meta.version}`);
  lines.push(`Retrieval Method: ${result.meta.retrievalMethod}`);
  return lines.join('\n');
}

async function main() {
  const localConfig = readUserConfig().config;
  const args = parseArgs(process.argv.slice(2), localConfig);
  args.referenceLimit = normalizeReferenceLimit(args.referenceLimit);

  const mode = resolveMode(args);
  const config = loadModelConfig();

  if (!args.baseToken) {
    throw new Error('Please provide --base-token <token> or configure AESTHETIC_PROMOTION_BASE_TOKEN.');
  }
  if (!args.tableId) {
    throw new Error('Please provide --table-id <id> or configure AESTHETIC_PROMOTION_TABLE_ID.');
  }

  const allRecords = getAllTableRecords({
    baseToken: args.baseToken,
    tableId: args.tableId,
    viewId: args.viewId || undefined,
  });

  let selectedRecords = [];
  let missingTargets = [];
  let sourceType = '';
  let briefOnlySelection = null;

  if (mode === 'explicit_references') {
    const resolved = resolveExplicitReferenceRecords({
      records: allRecords,
      sourceIds: args.sourceIds,
      pinIds: args.pinIds,
      pinUrls: args.pinUrls,
    });
    selectedRecords = resolved.resolvedRecords;
    missingTargets = resolved.missingTargets;
    sourceType = 'explicit_references';

    if (missingTargets.length > 0) {
      throw new Error(`Missing explicit reference targets: ${missingTargets.map((item) => `${item.type}:${item.value}`).join(', ')}`);
    }
  } else {
    const indexEntries = ensureBriefOnlyIndex({
      indexPath: args.indexPath,
      baseToken: args.baseToken,
      tableId: args.tableId,
      viewId: args.viewId,
    });

    const compactIndexEntries = compactIndexEntriesForModel(indexEntries);
    const retrieval = await runBriefOnlyModelRetrieval({
      config,
      brief: args.brief,
      indexEntries: compactIndexEntries,
      referenceLimit: args.referenceLimit,
    });

    const resolved = resolveBriefOnlyRecordsFromSelection({
      allRecords,
      selectedReferences: retrieval.selectedReferences,
    });

    selectedRecords = resolved.resolvedRecords;
    missingTargets = resolved.missingTargets;
    sourceType = 'model_led_index_selection';
    briefOnlySelection = {
      promptText: retrieval.promptText,
      retrievalDecision: retrieval.output.retrievalDecision,
      rawResponse: retrieval.response,
      indexEntryCount: compactIndexEntries.length,
    };

    if (selectedRecords.length === 0) {
      const missingText = missingTargets.length > 0
        ? ` Missing targets: ${missingTargets.map((item) => `${item.type}:${item.value}`).join(', ')}`
        : '';
      throw new Error(`Brief-only semantic retrieval resolved no usable records.${missingText}`);
    }
  }

  const sourceContext = buildSourceContextEnvelope({
    sourceRecords: selectedRecords,
    brief: args.brief,
    sourceType,
  });
  const referenceContext = buildReferenceContextEnvelope(selectedRecords);

  const retrievalSelectionSummary = buildRetrievalSelectionSummary({
    selectedReferences: briefOnlySelection?.retrievalDecision?.selectedReferences || [],
    resolvedRecords: selectedRecords,
  });

  let finalOutput;
  let stageOnePrompt = '';
  let stageOneResponse = null;
  let stageTwoPrompt = '';
  let stageTwoResponse = null;

  if (mode === 'brief_only') {
    stageTwoPrompt = buildBriefOnlyDirectGenerationPrompt({
      brief: args.brief,
      sourceContext,
      referenceContext,
      retrievalDecision: briefOnlySelection?.retrievalDecision,
    });
    stageTwoResponse = await callJsonModel({
      config,
      promptText: stageTwoPrompt,
      maxTokens: 5200,
    });
    finalOutput = assertBriefOnlyFinalOutput(stageTwoResponse.parsedModelOutput);
  } else {
    stageOnePrompt = buildRetrievalOrchestrationPrompt({
      mode,
      brief: args.brief,
      sourceContext,
      referenceContext,
    });
    stageOneResponse = await callJsonModel({
      config,
      promptText: stageOnePrompt,
      maxTokens: 5200,
    });
    const stageOneOutput = assertStageOneOutput(stageOneResponse.parsedModelOutput);

    stageTwoPrompt = buildGenerationPrompt({
      stageOneOutput,
      sourceContext,
      referenceContext,
    });
    stageTwoResponse = await callJsonModel({
      config,
      promptText: stageTwoPrompt,
      maxTokens: 5200,
    });
    finalOutput = assertStageTwoOutput(stageTwoResponse.parsedModelOutput);

    finalOutput.processSummary = {
      requestSummary: stageOneOutput.requestSummary,
      creativeDirection: stageOneOutput.inspirationOrchestration.creativeDirection,
      namedStyles: stageOneOutput.inspirationOrchestration.promptAnchors?.namedStyles || [],
      background: stageOneOutput.inspirationOrchestration.promptAnchors?.background || [],
      primaryPalette: stageOneOutput.inspirationOrchestration.promptAnchors?.primaryPalette || [],
      secondaryPalette: stageOneOutput.inspirationOrchestration.promptAnchors?.secondaryPalette || [],
      mustKeep: stageOneOutput.inspirationOrchestration.mustKeep || [],
      shouldAvoid: stageOneOutput.inspirationOrchestration.shouldAvoid || [],
    };
    finalOutput.referenceSelection = {
      selectedReferences: stageOneOutput.referenceSelection.selectedReferences || [],
    };
  }

  const result = {
    summary: {
      mode,
      title: finalOutput.finalPromptPackage.title,
      oneLineSummary: finalOutput.finalPromptPackage.oneLineSummary,
      referenceCount: selectedRecords.length,
      missingTargets,
      recommendedPrompt: '推荐版',
    },
    promptResult: {
      '推荐版': finalOutput.finalPromptPackage.prompts['推荐版'],
      '增强版': finalOutput.finalPromptPackage.prompts['增强版'],
      '强约束版': finalOutput.finalPromptPackage.prompts['强约束版'],
    },
    referenceResult: {
      matchedReferenceSummary: finalOutput.finalPromptPackage.matchedReferenceSummary || [],
      referenceRemarks: finalOutput.finalPromptPackage.referenceRemarks || [],
      selectedReferences: finalOutput.referenceSelection?.selectedReferences || [],
      retrievalSelectionSummary,
      resolvedReferences: {
        requestedSourceIds: args.sourceIds,
        requestedPinIds: args.pinIds,
        requestedPinUrls: args.pinUrls,
        retrievalSelectedSourceIds: briefOnlySelection?.retrievalDecision?.selectedReferences?.map((item) => item.sourceId) || [],
        resolvedRecordIds: selectedRecords.map((record) => record.recordId),
        resolvedSourceIds: selectedRecords.map((record) => getRecordSourceId(record)).filter(Boolean),
        resolvedPinIds: selectedRecords.map((record) => record.fields['Pin ID']).filter(Boolean),
        missingTargets,
      },
    },
    process: {
      requestSummary: finalOutput.processSummary?.requestSummary || {
        mode,
        userGoal: args.brief,
        coreTask: '',
        targetOutput: '',
        constraints: [],
        openQuestions: [],
      },
      creativeDirection: finalOutput.processSummary?.creativeDirection || '',
      namedStyles: finalOutput.processSummary?.namedStyles || [],
      background: finalOutput.processSummary?.background || [],
      primaryPalette: finalOutput.processSummary?.primaryPalette || [],
      secondaryPalette: finalOutput.processSummary?.secondaryPalette || [],
      mustKeep: finalOutput.processSummary?.mustKeep || [],
      shouldAvoid: finalOutput.processSummary?.shouldAvoid || [],
      retrievalSelectionStrategy: briefOnlySelection?.retrievalDecision?.selectionStrategy || '',
    },
    writeback: {
      attempted: false,
      status: 'skipped',
      targetTable: '',
      error: '',
    },
    meta: {
      generatedAt: formatDateTime(new Date()),
      model: config.model,
      version: 'standalone-v1',
      retrievalMethod: mode === 'brief_only' ? 'model_led_index_selection' : 'explicit_reference_resolution',
    },
  };

  if (args.stdoutMode === 'debug') {
    result.debug = {
      sourceContext,
      referenceContext,
      indexSelection: briefOnlySelection,
      stageOnePrompt,
      stageOneRaw: stageOneResponse,
      stageTwoPrompt,
      stageTwoRaw: stageTwoResponse,
      indexPath: args.indexPath,
    };
  }

  if (args.outputFormat === 'json') {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(buildPrettyOutput(result));
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
