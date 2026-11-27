'use strict';

/**
 * AI 服务层
 * - OpenAI 兼容 /v1/chat/completions 调用（主流大厂模型均可接入）
 * - 内置模型预设模板：OpenAI / DeepSeek / 通义千问 / 智谱 / Kimi / Ollama(本地)
 * - 未配置 API Key 时自动降级为本地规则模板，保证功能可用
 */
const https = require('https');
const http = require('http');

/* ---------------- 模型预设模板 ---------------- */

const PROVIDERS = [
  {
    id: 'deepseek', name: 'DeepSeek V4.1 Flash',
    baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash',
    desc: '官方模型名 deepseek-flash · 多模态 · 1M 上下文，性价比最高'
  },
  {
    id: 'deepseek-pro', name: 'DeepSeek V4 Pro',
    baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro',
    desc: '官方模型名 deepseek-v4-pro · 更强但更贵，纯文本（不支持图片）'
  },
  {
    id: 'openai', name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    desc: '通用能力均衡，生态最成熟'
  },
  {
    id: 'qwen', name: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',
    desc: '阿里云大模型，中文长文本能力好'
  },
  {
    id: 'zhipu', name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash',
    desc: '免费额度友好，flash 模型响应快'
  },
  {
    id: 'kimi', name: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k',
    desc: '长上下文，适合文献与文档处理'
  },
  {
    id: 'ollama', name: 'Ollama 本地',
    baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b',
    desc: '完全离线，数据不出本机（需本地已装 Ollama）'
  }
];

function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}

function resolvedSettings(settings = {}) {
  let { aiProvider, aiBaseUrl, aiModel, aiApiKey, aiThinkingMode } = settings;
  if (aiProvider && aiProvider !== 'custom') {
    const p = getProvider(aiProvider);
    if (p) {
      aiBaseUrl = aiBaseUrl || p.baseUrl;
      aiModel = aiModel || p.model;
    }
  }
  return {
    aiBaseUrl: (aiBaseUrl || '').replace(/\/+$/, ''), aiModel: aiModel || 'gpt-4o-mini',
    aiApiKey: aiApiKey || '', aiThinkingMode: ['enabled', 'disabled'].includes(aiThinkingMode) ? aiThinkingMode : 'disabled'
  };
}

function isConfigured(settings) {
  const s = resolvedSettings(settings);
  return !!(s.aiBaseUrl && s.aiModel && s.aiApiKey);
}

function applyModelSpecificOptions(payload, settings) {
  if (/api\.deepseek\.com/i.test(settings.aiBaseUrl) || /^deepseek/i.test(settings.aiModel)) {
    payload.thinking = { type: settings.aiThinkingMode };
  }
  return payload;
}

/* ---------------- HTTP 请求 ---------------- */

function postJson(url, payload, apiKey, timeoutMs = 60000) {
  const u = new URL(url);
  const mod = u.protocol === 'http:' ? http : https;
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
        },
        timeout: timeoutMs
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/* ---------------- 核心对话 ---------------- */

async function chat(messages, settings, { temperature = 0.7, maxTokens = 2000, system, timeoutMs = 60000 } = {}) {
  const s = resolvedSettings(settings);
  if (!isConfigured(settings)) {
    return { ok: false, source: 'local', error: '未配置 AI 服务，请到「设置」页填写 Base URL 与 API Key' };
  }
  const finalMessages = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const payload = { model: s.aiModel, messages: finalMessages, temperature, max_tokens: maxTokens };
  try {
    const res = await postJson(`${s.aiBaseUrl}/chat/completions`, payload, s.aiApiKey, Math.min(60000, Math.max(1000, Number(timeoutMs) || 60000)));
    if (res.status !== 200) {
      let detail = res.body;
      try { detail = JSON.parse(res.body).error?.message || detail; } catch (e) { /* ignore */ }
      return { ok: false, source: 'ai', error: `AI 接口错误(${res.status}): ${String(detail).slice(0, 300)}` };
    }
    const json = JSON.parse(res.body);
    const content = json.choices?.[0]?.message?.content || '';
    return { ok: true, source: 'ai', content };
  } catch (e) {
    return { ok: false, source: 'ai', error: `AI 请求失败: ${e.message}` };
  }
}

async function testConnection(settings) {
  const result = await chat([{ role: 'user', content: '请回复"连接成功"四个字' }], settings, { maxTokens: 10 });
  return result;
}

/* ---------------- 原生 function calling（Agent 工具路由） ---------------- */

/**
 * 解析 OpenAI 兼容 /chat/completions 响应，提取 content / tool_calls / finish_reason。
 * 纯函数，独立可测。
 */
function parseChatResponse(json) {
  const choice = json?.choices?.[0] || {};
  const msg = choice.message || {};
  const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls.map((tc) => {
    const fn = tc.function || {};
    let args = {};
    try { args = JSON.parse(fn.arguments || '{}'); } catch (e) { args = { __raw: String(fn.arguments || '') }; }
    return { id: tc.id || null, name: fn.name || '', arguments: args };
  }) : [];
  return {
    content: msg.content || '',
    toolCalls,
    finishReason: choice.finish_reason || 'stop',
    usage: json.usage || null
  };
}

/**
 * 带工具调用的对话（OpenAI 兼容 function calling）。
 * tools: [{ type:'function', function:{ name, description, parameters } }]
 * 返回 { ok, source, content, toolCalls, finishReason }；响应解析失败视为纯文本 chat（零副作用）。
 */
async function chatWithTools(messages, tools, settings, { temperature = 0.7, maxTokens = 3000, system } = {}) {
  const s = resolvedSettings(settings);
  if (!isConfigured(settings)) {
    return { ok: false, source: 'local', error: '未配置 AI 服务，请到「设置」页填写 Base URL 与 API Key' };
  }
  const finalMessages = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const payload = { model: s.aiModel, messages: finalMessages, temperature, max_tokens: maxTokens };
  if (Array.isArray(tools) && tools.length) payload.tools = tools;
  // DeepSeek V4 默认会开启 thinking；Agent 工具路由默认关闭，避免推理耗尽输出预算后 content 为空。
  // 用户仍可在设置页显式开启。其他 OpenAI 兼容服务不发送该厂商专属字段。
  applyModelSpecificOptions(payload, s);
  try {
    const res = await postJson(`${s.aiBaseUrl}/chat/completions`, payload, s.aiApiKey);
    if (res.status !== 200) {
      let detail = res.body;
      try { detail = JSON.parse(res.body).error?.message || detail; } catch (e) { /* ignore */ }
      return { ok: false, source: 'ai', error: `AI 接口错误(${res.status}): ${String(detail).slice(0, 300)}` };
    }
    const json = JSON.parse(res.body);
    const parsed = parseChatResponse(json);
    return { ok: true, source: 'ai', ...parsed };
  } catch (e) {
    return { ok: false, source: 'ai', error: `AI 请求失败: ${e.message}` };
  }
}

/* ---------------- 领域功能（AI + 本地降级） ---------------- */

/** 文献结构化摘要 */
async function summarizeLiterature(meta, settings) {
  const sourceText = String(meta.fullText || meta.abstract || '').slice(0, 24000);
  const prompt = `你是科研助理。请严格基于提供的文献正文或摘要生成结构化中文笔记。必须包含：1)一句话概述；2)研究问题；3)核心方法；4)数据与实验设计；5)主要结论；6)局限性；7)对当前研究的启发；8)关键词。不得编造来源中不存在的实验、数字或结论；证据不足时明确写“原文信息不足”。
文献信息：
标题：${meta.title || '-'}
作者：${meta.authors || '-'}
期刊/会议：${meta.venue || '-'}，${meta.year || '-'}
DOI：${meta.doi || '-'}
依据类型：${meta.fullText ? 'PDF 正文' : meta.abstract ? '原文摘要' : '仅元数据'}
正文或摘要：${sourceText || '（无）'}`;
  if (isConfigured(settings)) {
    const r = await chat([{ role: 'user', content: prompt }], settings, { maxTokens: 1800, temperature: 0.2 });
    if (r.ok) return { ok: true, source: 'ai', content: r.content };
    return { ok: false, source: 'ai', error: r.error };
  }
  // 本地模板降级
  const summary = [
    `## ${meta.title || '未命名文献'}`,
    '',
    `- **作者**：${meta.authors || '未知'}`,
    `- **出处**：${meta.venue || '未知'}${meta.year ? ` (${meta.year})` : ''}${meta.doi ? `  · DOI: ${meta.doi}` : ''}`,
    '',
    '### 一句话概述',
    meta.abstract ? meta.abstract.split('。')[0] + '。' : '（待补充）',
    '',
    '### 研究问题',
    '（待补充）',
    '',
    '### 核心方法',
    '（待补充）',
    '',
    '### 数据与实验设计',
    '（待补充）',
    '',
    '### 主要结论',
    '（待补充）',
    '',
    '### 局限性',
    '（待补充）',
    '',
    '### 对当前研究的启发',
    '（待补充）',
    '',
    '### 关键词',
    '（待补充）',
    '',
    '> 提示：在设置页配置 AI 服务后可自动生成完整摘要。'
  ].join('\n');
  return { ok: true, source: 'local', content: summary };
}

/** 报告润色 */
async function polishReport(markdown, settings, typeLabel) {
  const prompt = `你是科研助理。请对下面的${typeLabel}进行润色与优化，要求：1)保持事实不变；2)语言专业、简洁、有条理；3)适当补充结构化小标题；4)输出 Markdown 格式，不要输出多余解释。
原始内容：
"""${markdown}"""`;
  if (isConfigured(settings)) {
    const r = await chat([{ role: 'user', content: prompt }], settings, { maxTokens: 2000, temperature: 0.4 });
    if (r.ok) return { ok: true, source: 'ai', content: r.content.trim() };
    return { ok: false, source: 'ai', error: r.error };
  }
  return { ok: true, source: 'local', content: markdown, note: '未配置 AI，返回原稿。配置后可自动润色。' };
}

/** 任务拆解 */
async function splitTask(task, settings) {
  const prompt = `你是项目管理助手。请把任务「${task}」拆解为 3-6 个可执行步骤。每一步必须包含清晰动作和可判断的完成结果，按 Markdown 无序列表输出，不要输出其他内容。`;
  if (isConfigured(settings)) {
    const r = await chat([{ role: 'user', content: prompt }], settings, { maxTokens: 600, temperature: 0.3 });
    if (r.ok) return {
      ok: true, source: 'ai',
      goal: `完成「${task}」并形成可验收结果`,
      deliverable: `${task}的完整交付成果与检查记录`,
      items: extractList(r.content)
    };
    return { ok: false, source: 'ai', error: r.error };
  }
  const items = [
    `明确「${task}」的目标与验收标准`,
    '收集所需资料与前置条件',
    '拆分为更小的时间块并安排优先级',
    '执行并记录进展',
    '检查结果，复盘改进'
  ];
  return {
    ok: true, source: 'local',
    goal: `完成「${task}」并形成可验收结果`,
    deliverable: `${task}的完整交付成果与检查记录`,
    items
  };
}

/** 自然语言解析任务（本地规则；无 AI 配置或 AI 失败时兜底） */
function parseNaturalTask(text) {
  const raw = String(text || '').trim();
  const out = { title: raw, dueDate: null, priority: 'medium' };
  if (!raw) return out;
  const today = new Date();
  let m;

  // 1) 绝对日期优先
  if ((m = raw.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/))) {
    out.dueDate = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  } else if ((m = raw.match(/(\d{1,2})月(\d{1,2})[日号]/))) {
    out.dueDate = `${today.getFullYear()}-${pad(m[1])}-${pad(m[2])}`;
  } else if ((m = raw.match(/(?:^|\s)(\d{1,2})[-/](\d{1,2})(?:\s|$)/))) {
    out.dueDate = `${today.getFullYear()}-${pad(m[1])}-${pad(m[2])}`;
  }
  // 2) 相对日期与周几（按本周一为基准，正确处理「下周三」）
  else if ((m = raw.match(/(\d+)\s*天后/))) {
    out.dueDate = fmt(shift(today, Number(m[1])));
  } else if (/大后天/.test(raw)) {
    out.dueDate = fmt(shift(today, 3));
  } else if (/后天/.test(raw)) {
    out.dueDate = fmt(shift(today, 2));
  } else if (/明天|明早|明晚/.test(raw)) {
    out.dueDate = fmt(shift(today, 1));
  } else if (/今天|今日|今晚/.test(raw)) {
    out.dueDate = fmt(today);
  } else if (/下个月底|下月末/.test(raw)) {
    out.dueDate = fmt(new Date(today.getFullYear(), today.getMonth() + 2, 0));
  } else if (/月底|月末|本月末/.test(raw)) {
    out.dueDate = fmt(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  } else if ((m = raw.match(/(下下|下|本|这)?\s*(?:周|星期)([一二三四五六日天])/))) {
    const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
    const prefix = m[1] || '';
    const targetIdx = (map[m[2]] + 6) % 7; // 周一 = 0
    let monday = shift(today, -((today.getDay() + 6) % 7));
    if (prefix === '下下') monday = shift(monday, 14);
    else if (prefix === '下') monday = shift(monday, 7);
    let date = shift(monday, targetIdx);
    if (!prefix && fmt(date) < fmt(today)) date = shift(date, 7);
    out.dueDate = fmt(date);
  }

  // 3) 优先级：先判「低」，避免「低优先 / 不急」被旧的 /优先/ 误判成高
  if (/低优先|不急|不紧急|不着急|有空再|随便/.test(raw)) out.priority = 'low';
  else if (/紧急|加急|重要|高优先|尽快|优先处理|asap|urgent/i.test(raw)) out.priority = 'high';

  // 4) 清理标题：去掉括号标注、优先级词、日期词与时间点
  out.title = raw
    .replace(/[（(【\[]\s*(?:高|低)?优先级?\s*[)）】\]]/g, '')
    .replace(/高优先级|高优先|低优先级|低优先|不急|不紧急|不着急|有空再|紧急|加急|重要|尽快|优先处理/g, '')
    .replace(/(?:下下|下|本|这)?\s*(?:周|星期)[一二三四五六日天]/g, '')
    .replace(/\d+\s*天后|大后天|后天|明天|明早|明晚|今天|今日|今晚|下个月底|下月末|月底|月末|本月末/g, '')
    .replace(/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|\d{1,2}月\d{1,2}[日号]/g, '')
    .replace(/(?:上午|下午|晚上|中午|凌晨)?\s*\d{1,2}\s*[:：点]\s*\d{0,2}\s*分?/g, '')
    .replace(/上午|下午|晚上|中午|凌晨/g, '')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/^[：:，,、。\s前]+|[：:，,、。\s]+$/g, '')
    .trim() || raw;
  return out;
}

function validDateString(s) {
  const v = String(s || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  return Number.isNaN(new Date(`${v}T00:00:00`).getTime()) ? null : v;
}

/** AI 增强解析：已配置模型时让大模型输出结构化 JSON，任何失败都回落到本地规则 */
async function parseNaturalTaskSmart(text, settings) {
  const local = { ...parseNaturalTask(text), source: 'local' };
  if (!isConfigured(settings)) return { ...local, hint: '未配置 AI 服务，已用本地规则解析' };
  const prompt = `今天是 ${fmt(new Date())}。把下面这句自然语言解析成一条待办任务，只输出 JSON：{"title":"去掉时间词和优先级词后的任务标题","dueDate":"YYYY-MM-DD 或 null","priority":"high|medium|low"}。相对日期按今天推算（如「下周三」「月底」「3天后」）；判断不了截止日就填 null。不要输出解释或代码块。\n原文：${text}`;
  try {
    const r = await chat([{ role: 'user', content: prompt }], settings, {
      system: '你是任务解析助手，只输出一个 JSON 对象。', maxTokens: 240, temperature: 0.1
    });
    if (!r.ok) return { ...local, hint: r.error };
    const content = String(r.content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
    const obj = JSON.parse(content);
    const title = String(obj.title || '').trim();
    if (!title) throw new Error('AI 未返回标题');
    return {
      title,
      dueDate: validDateString(obj.dueDate) || local.dueDate,
      priority: ['high', 'medium', 'low'].includes(obj.priority) ? obj.priority : local.priority,
      source: 'ai'
    };
  } catch (e) {
    return { ...local, hint: 'AI 解析未成功，已用本地规则解析' };
  }
}

function extractList(content) {
  const lines = content.split('\n').map((l) => l.trim()).filter((l) => l && /^[-*•\d.]/.test(l));
  return lines.map((l) => l.replace(/^[-*•\d.、\s]+/, ''));
}

function pad(n) { return String(n).padStart(2, '0'); }
function shift(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function fmt(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

module.exports = {
  PROVIDERS, getProvider, chat, chatWithTools, parseChatResponse, testConnection, resolvedSettings, applyModelSpecificOptions,
  summarizeLiterature, polishReport, splitTask, parseNaturalTask, parseNaturalTaskSmart, isConfigured
};
