const fs = require('fs');
const path = require('path');
const { extractModelJson } = require('./model-client');

function guessMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

function toDataUrl(filePath) {
  const absolutePath = path.resolve(process.cwd(), filePath);
  const mimeType = guessMimeType(absolutePath);
  const base64 = fs.readFileSync(absolutePath).toString('base64');
  return `data:${mimeType};base64,${base64}`;
}

function toImageUrl(input) {
  if (/^https?:\/\//i.test(input)) return input;

  const absolutePath = path.resolve(process.cwd(), input);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Image input not found: ${input}`);
  }

  return toDataUrl(absolutePath);
}

function buildPrompt() {
  return [
    '你现在是顶尖 Art Director，同时具备资深前端设计、平面设计、视觉动效经验。',
    '审美参考：Apple 发布会叙事节奏 + Web3 / 顶级 SaaS 官网（Vercel、Stripe、Linear、Framer）的视觉标准。',
    '任务：对输入图片做高价值设计拆解，同时产出可直接写入飞书的字段。',
    '',
    '输出规则：',
    '- 只输出一个合法 JSON 对象。',
    '- 不要输出 markdown，不要输出 ```json 代码块，不要输出任何前后解释。',
    '- 所有字段都必须存在。无法判断时用 "" 或 []，不要 null。',
    '- 若输入多张图片，按图片顺序逐张分析。',
    '- deepAnalysis 保持精炼：每个字符串字段 1 句，数组 2-4 项即可。',
    '- 优先保证 feishuFields 稳定、具体、可直接落表。',
    '- 全部使用简体中文。',
    '- 字段名必须与下面 schema 完全一致，不要新增字段，不要省略字段。',
    '',
    '返回 JSON Schema：',
    '{',
    '  "batchSummary": string,',
    '  "images": [',
    '    {',
    '      "imageIndex": number,',
    '      "deepAnalysis": {',
    '        "视觉定位": string,',
    '        "创意方向": string,',
    '        "配色逻辑": string,',
    '        "材质与光感": string,',
    '        "组件线索": string[],',
    '        "动效叙事": string,',
    '        "品牌适配": string,',
    '        "可复用设计点": string[],',
    '        "风险提示": string[]',
    '      },',
    '      "feishuFields": {',
    '        "一句话摘要": string,',
    '        "主色": string,',
    '        "辅助色": string,',
    '        "色彩关键词": string,',
    '        "材质标签": string,',
    '        "组件标签": string,',
    '        "设计思想标签": string,',
    '        "适用场景": string,',
    '        "可借鉴点": string',
    '      }',
    '    }',
    '  ]',
    '}',
    '',
    '飞书字段填充要求：',
    '- `一句话摘要`：1 句高度凝练总结。',
    '- `主色`：2-4 个主色，优先 hex + 中文名，逗号分隔。',
    '- `辅助色`：1-3 个辅助色，逗号分隔。',
    '- `色彩关键词`：3-6 个词，逗号分隔。',
    '- `材质标签`：3-6 个词，逗号分隔。',
    '- `组件标签`：3-6 个词，逗号分隔。',
    '- `设计思想标签`：3-6 个词，逗号分隔。',
    '- `适用场景`：2-4 个场景，逗号分隔。',
    '- `可借鉴点`：输出 2-3 条，合并成一段文本，用分号分隔。',
    '',
    '质量标准：专业、具体、可执行，避免空话。',
  ].join('\n');
}

async function analyzeImageUrls({ config, imageUrls, maxTokens = 3200, timeoutMs }) {
  const body = {
    model: config.model,
    ...(config.extraBody || {}),
    max_tokens: maxTokens,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPrompt() },
          ...imageUrls.map((url) => ({
            type: 'image_url',
            image_url: { url },
          })),
        ],
      },
    ],
  };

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
    signal: AbortSignal.timeout(timeoutMs || config.timeoutMs || 180000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Vision API request failed: ${response.status} ${response.statusText}\n${text}`);
  }

  let rawResponse;
  try {
    rawResponse = JSON.parse(text);
  } catch {
    rawResponse = { raw: text };
  }

  const modelContent = rawResponse?.choices?.[0]?.message?.content || null;
  const parsedModelOutput = extractModelJson(modelContent);
  if (!parsedModelOutput) {
    throw new Error('Vision model did not return parseable JSON.');
  }

  return {
    rawResponse,
    modelContent,
    parsedModelOutput,
  };
}

async function analyzeImage({ config, imagePath, maxTokens = 3200, timeoutMs }) {
  return analyzeImageUrls({
    config,
    imageUrls: [toDataUrl(imagePath)],
    maxTokens,
    timeoutMs,
  });
}

async function analyzeInputs({ config, inputs, maxImages, maxTokens = 3200, timeoutMs }) {
  const imageUrls = (inputs || []).slice(0, maxImages || inputs.length).map(toImageUrl);
  const result = await analyzeImageUrls({
    config,
    imageUrls,
    maxTokens,
    timeoutMs,
  });

  return {
    ...result,
    imageUrls,
  };
}

function buildFeishuPayload(parsedModelOutput, rawContent) {
  const batchSummary = parsedModelOutput?.batchSummary || '';
  const image = parsedModelOutput?.images?.[0] || {};
  const feishuFields = image.feishuFields || {};
  const inspirationTitle = feishuFields['一句话摘要'] || batchSummary || '';

  return {
    '灵感标题': inspirationTitle,
    '一句话摘要': batchSummary,
    '主色': feishuFields['主色'] || '',
    '辅助色': feishuFields['辅助色'] || '',
    '色彩关键词': feishuFields['色彩关键词'] || '',
    '材质标签': feishuFields['材质标签'] || '',
    '组件标签': feishuFields['组件标签'] || '',
    '设计思想标签': feishuFields['设计思想标签'] || '',
    '适用场景': feishuFields['适用场景'] || '',
    '可借鉴点': feishuFields['可借鉴点'] || '',
    '原始分析 JSON': JSON.stringify(parsedModelOutput || { raw: rawContent }, null, 2),
    '分析时间': new Date().toISOString().slice(0, 19).replace('T', ' '),
    '处理状态': '已完成',
    '错误信息': '',
  };
}

module.exports = {
  guessMimeType,
  toDataUrl,
  toImageUrl,
  buildPrompt,
  analyzeImageUrls,
  analyzeImage,
  analyzeInputs,
  buildFeishuPayload,
};
