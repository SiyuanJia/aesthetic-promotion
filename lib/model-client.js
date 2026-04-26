const fs = require('fs');
const { resolveModelConfig } = require('./skill-config');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function isPlaceholderApiKey(value) {
  return !value || value === 'PASTE_YOUR_KEY_HERE' || value === 'YOUR_API_KEY';
}

function loadModelConfig() {
  const resolved = resolveModelConfig();
  if (!resolved.config) {
    const targetPath = resolved.configPath || '~/.claude/aesthetic-promotion.model.json';
    throw new Error(`Model config missing. Set env vars or create ${targetPath}.`);
  }

  if (isPlaceholderApiKey(resolved.config.apiKey)) {
    const sourceHint = resolved.configPath || 'environment variables';
    throw new Error(`Please fill apiKey in ${sourceHint} before running the CLI.`);
  }

  return resolved.config;
}

function extractTextContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item.text === 'string') return item.text;
        return '';
      })
      .join('\n')
      .trim();
  }
  return String(content);
}

function extractBalancedJsonObject(text) {
  const source = String(text || '');
  const start = source.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }

  return null;
}

function extractModelJson(content) {
  const textContent = extractTextContent(content);
  if (!textContent) return null;

  const normalized = textContent
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  const candidates = [normalized];
  const balancedObject = extractBalancedJsonObject(normalized);
  if (balancedObject) {
    candidates.push(balancedObject);
  }

  const objectMatches = normalized.match(/\{[\s\S]*\}/g) || [];
  candidates.push(...objectMatches);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // keep trying
    }
  }

  return null;
}

function getValueByPath(object, dottedPath) {
  return dottedPath.split('.').reduce((current, key) => {
    if (current === null || current === undefined) return undefined;
    return current[key];
  }, object);
}

function validateRequiredKeys(object, requiredKeys) {
  const missingKeys = requiredKeys.filter((key) => {
    const value = getValueByPath(object, key);
    if (value === undefined || value === null) return true;
    if (typeof value === 'string' && !value.trim()) return true;
    return false;
  });

  return {
    ok: missingKeys.length === 0,
    missingKeys,
  };
}

function assertBriefOnlyRetrievalOutput(object) {
  const validation = validateRequiredKeys(object, [
    'retrievalDecision.mode',
    'retrievalDecision.userGoal',
    'retrievalDecision.selectionStrategy',
    'retrievalDecision.selectedReferences',
    'retrievalDecision.needsMoreDiversity',
  ]);

  if (!validation.ok) {
    throw new Error(`Brief-only retrieval output missing required keys: ${validation.missingKeys.join(', ')}`);
  }

  if (object.retrievalDecision.mode !== 'brief_only') {
    throw new Error('Brief-only retrieval output field retrievalDecision.mode must be "brief_only".');
  }

  const selectedReferences = object.retrievalDecision.selectedReferences;
  if (!Array.isArray(selectedReferences) || selectedReferences.length === 0) {
    throw new Error('Brief-only retrieval output field retrievalDecision.selectedReferences must be a non-empty array.');
  }

  const seenSourceIds = new Set();
  const normalizedReferences = [];

  for (const item of selectedReferences) {
    if (!item || typeof item !== 'object') {
      throw new Error('Brief-only retrieval output selectedReferences items must be objects.');
    }

    const sourceId = String(item.sourceId || '').trim();
    const sourceType = String(item.sourceType || '').trim();
    const pinId = String(item.pinId || '').trim();
    const whySelected = String(item.whySelected || '').trim();
    const rank = Number(item.rank);
    const confidence = Number(item.confidence);

    if (!sourceId) {
      throw new Error('Brief-only retrieval output selectedReferences items must include sourceId.');
    }
    if (!Number.isFinite(rank) || rank < 1) {
      throw new Error(`Brief-only retrieval output selectedReferences item ${sourceId} must include a valid rank.`);
    }
    if (!whySelected) {
      throw new Error(`Brief-only retrieval output selectedReferences item ${sourceId} must include whySelected.`);
    }
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new Error(`Brief-only retrieval output selectedReferences item ${sourceId} must include confidence between 0 and 1.`);
    }
    if (seenSourceIds.has(sourceId)) {
      continue;
    }

    seenSourceIds.add(sourceId);
    normalizedReferences.push({
      sourceId,
      sourceType,
      pinId,
      rank,
      whySelected,
      confidence,
    });
  }

  if (normalizedReferences.length === 0) {
    throw new Error('Brief-only retrieval output selectedReferences became empty after normalization.');
  }

  object.retrievalDecision.selectedReferences = normalizedReferences;
  return object;
}

function assertBriefOnlyFinalOutput(object) {
  const validation = validateRequiredKeys(object, [
    'finalPromptPackage.title',
    'finalPromptPackage.oneLineSummary',
    'finalPromptPackage.recommendedUsage',
    'finalPromptPackage.prompts.推荐版',
    'finalPromptPackage.prompts.增强版',
    'finalPromptPackage.prompts.强约束版',
    'processSummary.requestSummary.mode',
    'processSummary.requestSummary.userGoal',
    'processSummary.requestSummary.coreTask',
    'processSummary.creativeDirection',
    'qualityChecklist.coversUserGoal',
  ]);

  if (!validation.ok) {
    throw new Error(`Brief-only final output missing required keys: ${validation.missingKeys.join(', ')}`);
  }

  if (object.processSummary.requestSummary.mode !== 'brief_only') {
    throw new Error('Brief-only final output field processSummary.requestSummary.mode must be "brief_only".');
  }

  return object;
}

function assertStageOneOutput(object) {
  const validation = validateRequiredKeys(object, [
    'requestSummary.mode',
    'requestSummary.userGoal',
    'requestSummary.coreTask',
    'referenceSelection.selectedReferences',
    'inspirationOrchestration.creativeDirection',
    'inspirationOrchestration.promptAnchors.namedStyles',
    'inspirationOrchestration.promptAnchors.background',
    'inspirationOrchestration.promptAnchors.primaryPalette',
    'generationBlueprint.requiredSections',
  ]);

  if (!validation.ok) {
    throw new Error(`Stage 1 output missing required keys: ${validation.missingKeys.join(', ')}`);
  }

  if (!Array.isArray(object.referenceSelection.selectedReferences)) {
    throw new Error('Stage 1 output field referenceSelection.selectedReferences must be an array.');
  }

  return object;
}

function assertStageTwoOutput(object) {
  const validation = validateRequiredKeys(object, [
    'finalPromptPackage.title',
    'finalPromptPackage.oneLineSummary',
    'finalPromptPackage.recommendedUsage',
    'finalPromptPackage.prompts.推荐版',
    'finalPromptPackage.prompts.增强版',
    'finalPromptPackage.prompts.强约束版',
    'qualityChecklist.coversUserGoal',
  ]);

  if (!validation.ok) {
    throw new Error(`Stage 2 output missing required keys: ${validation.missingKeys.join(', ')}`);
  }

  return object;
}

async function callJsonModel({ config, promptText, maxTokens }) {
  const body = {
    model: config.model,
    ...(config.extraBody || {}),
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: promptText,
          },
        ],
      },
    ],
  };

  if (maxTokens) {
    body.max_tokens = maxTokens;
  }

  const headers = Object.fromEntries(
    Object.entries(config.headers || {}).map(([key, value]) => [
      key,
      String(value).replace('{{apiKey}}', config.apiKey),
    ])
  );

  const response = await fetch(config.url, {
    method: config.method || 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeoutMs || 60000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Model request failed: ${response.status} ${response.statusText}\n${text}`);
  }

  let rawResponse;
  try {
    rawResponse = JSON.parse(text);
  } catch {
    rawResponse = { raw: text };
  }

  const choice = rawResponse?.choices?.[0] || {};
  const modelContent = choice.message?.content || null;
  const parsedModelOutput = extractModelJson(modelContent);
  if (!parsedModelOutput) {
    const finishReason = choice.finish_reason ? ` finish_reason=${choice.finish_reason}` : '';
    throw new Error(`Model did not return parseable JSON.${finishReason}`);
  }

  return {
    rawResponse,
    modelContent,
    parsedModelOutput,
  };
}

module.exports = {
  readJson,
  loadModelConfig,
  extractModelJson,
  validateRequiredKeys,
  assertBriefOnlyRetrievalOutput,
  assertBriefOnlyFinalOutput,
  assertStageOneOutput,
  assertStageTwoOutput,
  callJsonModel,
};
