// LLM 抽象层：OpenAI 兼容 chat（火山方舟/DeepSeek/通义/Kimi/Claude 中转均可）
// config.json 增加:
// "llm": { "baseUrl": "https://ark.cn-beijing.volces.com/api/v3", "apiKey": "sk-...", "model": "doubao-seed-1.6" }
// 未配置 apiKey 时调用会抛出友好错误，网站其余功能不受影响。
const fs = require('fs');
const path = require('path');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));

class LLMNotConfiguredError extends Error {
  constructor() {
    super('LLM 未配置：请在 config.json 中添加 "llm": {"baseUrl": "...", "apiKey": "...", "model": "..."} 后重启服务');
    this.code = 'LLM_NOT_CONFIGURED';
  }
}

function llmConfig() {
  const llm = CONFIG.llm || {};
  if (!llm.apiKey || !llm.baseUrl || !llm.model) throw new LLMNotConfiguredError();
  return llm;
}

async function chat(messages, { temperature = 0.8, maxTokens = 4096, json = false } = {}) {
  const llm = llmConfig();
  const body = {
    model: llm.model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (json) body.response_format = { type: 'json_object' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 180000);
  try {
    const resp = await fetch(`${llm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${llm.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await resp.json().catch(() => null);
    if (resp.status !== 200) {
      throw new Error(`LLM 调用失败 HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 300)}`);
    }
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM 返回为空: ' + JSON.stringify(data).slice(0, 300));
    return content;
  } finally {
    clearTimeout(timer);
  }
}

/** 从 LLM 回复中稳健提取 JSON（容忍 ```json 包裹/前后杂文本） */
function extractJson(text) {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = m ? m[1] : text;
  const start = raw.search(/[[{]/);
  if (start < 0) throw new Error('LLM 未返回 JSON: ' + text.slice(0, 200));
  const open = raw[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === open) depth++;
    if (ch === close) { depth--; if (!depth) { end = i; break; } }
  }
  if (end < 0) throw new Error('JSON 不完整: ' + raw.slice(start, start + 200));
  return JSON.parse(raw.slice(start, end + 1));
}

function isConfigured() {
  try { llmConfig(); return true; } catch { return false; }
}

module.exports = { chat, extractJson, isConfigured, LLMNotConfiguredError };
