// 火山方舟 Seedream 生图接入（用户自有 API）
// config.json:
// "imgProvider": "ark",
// "ark": { "baseUrl": "https://ark.cn-beijing.volces.com/api/plan/v3", "apiKey": "ark-...", "model": "doubao-seedream-5.0-flash", "size": "960x1280" }
const fs = require('fs');
const path = require('path');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));

function arkConfig() {
  const a = CONFIG.ark || {};
  if (!a.apiKey) {
    const e = new Error('Ark 生图未配置：请在 config.json 添加 "ark": {"apiKey": "ark-..."}');
    e.code = 'ARK_NOT_CONFIGURED';
    throw e;
  }
  return { baseUrl: a.baseUrl || 'https://ark.cn-beijing.volces.com/api/plan/v3', apiKey: a.apiKey, model: a.model || 'doubao-seedream-5.0-flash', size: a.size || '960x1280' };
}

/** 生图 → {url}（公网直链，可直接作为视频参考图/资产形象图） */
async function generateImage({ prompt, size = null, model = null, referenceImages = [] }) {
  const a = arkConfig();
  const body = {
    model: model || a.model,
    prompt: String(prompt).slice(0, 4000),
    size: size || a.size,
    response_format: 'url',
  };
  if (referenceImages.length) body.image = referenceImages[0];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 300000);
  try {
    const resp = await fetch(`${a.baseUrl}/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await resp.json().catch(() => null);
    if (resp.status !== 200) throw new Error(`Ark 生图失败 HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 300)}`);
    const url = data?.data?.[0]?.url;
    if (!url) throw new Error('Ark 生图未返回 URL: ' + JSON.stringify(data).slice(0, 300));
    return { url, size: data.data[0].size || body.size };
  } finally {
    clearTimeout(timer);
  }
}

function isConfigured() {
  try { arkConfig(); return true; } catch { return false; }
}

module.exports = { generateImage, isConfigured };
