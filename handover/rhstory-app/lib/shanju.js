// 自有视频生成 API（影作 api.shanju.media）接入层
// config.json 增加:
// "videoProvider": "shanju",
// "shanju": { "baseUrl": "https://api.shanju.media", "apiKey": "..." }
//   （或 username/password，登录换取会话；API Key 方式优先）
// 产品模型：video-fast（极速版）/ video-cinema-a / video-cinema-b / video-overseas-a/b
const fs = require('fs');
const path = require('path');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));

function shanjuConfig() {
  const s = CONFIG.shanju || {};
  if (!s.baseUrl) s.baseUrl = 'https://api.shanju.media';
  if (!s.apiKey && !(s.username && s.password)) {
    const e = new Error('自有视频 API 未配置：请在 config.json 中添加 "shanju": {"apiKey": "..."} 或 {"username": "...", "password": "..."}');
    e.code = 'SHANJU_NOT_CONFIGURED';
    throw e;
  }
  return s;
}

let sessionToken = null;

async function ensureAuth() {
  const s = shanjuConfig();
  if (s.apiKey) return { Authorization: `Bearer ${s.apiKey}` };
  if (sessionToken) return { Authorization: `Bearer ${sessionToken}` };
  const resp = await fetch(`${s.baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: s.username, password: s.password }),
  });
  const data = await resp.json().catch(() => ({}));
  const token = data?.token || data?.access_token || (resp.headers.get('set-cookie') || '').split(';')[0];
  if (!token) throw new Error(`影作登录失败 HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 200)}`);
  sessionToken = token;
  return { Authorization: `Bearer ${token}` };
}

/** 提交视频生成。入参：
 *  prompt: 画面提示词
 *  images: 参考图 URL 数组（1-9，公网可访问）
 *  audioWavPath: 参考音频本地 wav 文件（≤15s PCM）或 null
 *  duration: 1-15 秒
 *  model: video-fast / video-cinema-a / video-cinema-b / video-overseas-a/b
 *  width/height: 输出尺寸（9:16 → 720x1280）
 *  返回 {taskId, model}
 */
async function submitVideo({ prompt, images = [], audioWavPath = null, duration = 5, model = null, width = 720, height = 1280, fps = 24, ratio = '9:16' }) {
  const s = shanjuConfig();
  const headers = await ensureAuth();
  const m = model || s.model || 'video-fast';

  // Seedance 2.5 Flash 专用通道（jimeng 端点）：时长 4-30s，9 参考图，3 参考音频，首尾帧
  if (/seedance2\.5/i.test(m) && m !== 'seedance2.5-standard') {
    const body = {
      model: 'Seedance_2.5_flash',
      prompt: String(prompt).slice(0, 4000),
      duration: Math.max(4, Math.min(30, duration)),
      ratio,
      mode: images.length ? 'reference' : 'text',
    };
    if (images.length) {
      // 即梦对部分外链（签名 URL）拉取会拒绝：统一下载转 Base64
      const refs = [];
      for (const u of images.slice(0, 9)) {
        try {
          const resp = await fetch(u);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length > 8 * 1024 * 1024) throw new Error('图过大');
          refs.push({ base64: buf.toString('base64') });
        } catch (e) {
          console.error('[shanju] 参考图下载失败，降级 URL 传入:', String(e.message).slice(0, 80));
          refs.push({ url: u });
        }
      }
      body.reference_images = refs;
    }
    if (audioWavPath && fs.existsSync(audioWavPath)) {
      const b64 = fs.readFileSync(audioWavPath).toString('base64');
      body.reference_audios = [`data:audio/wav;base64,${b64}`];
    }
    const resp = await fetch(`${s.baseUrl}/v1/jimeng/video/generations`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => null);
    // 200/202 都视为受理（202 = queued，任务已创建）
    if (resp.status !== 200 && resp.status !== 202) throw new Error(`影作(jimeng)提交失败 HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 300)}`);
    const taskId = data?.task_id || data?.id || data?.data?.task_id;
    if (!taskId) throw new Error('影作(jimeng)未返回 task_id: ' + JSON.stringify(data).slice(0, 300));
    return { taskId, model: 'Seedance_2.5_flash', endpoint: 'jimeng' };
  }

  const body = {
    model: m,
    prompt: String(prompt).slice(0, 5000),
    duration: Math.max(1, Math.min(15, duration)),
    width, height, fps,
  };
  if (images.length) body.reference_images = images.slice(0, 9);
  if (audioWavPath && fs.existsSync(audioWavPath)) {
    const b64 = fs.readFileSync(audioWavPath).toString('base64');
    body.reference_audio = `data:audio/wav;base64,${b64}`;
  }
  const resp = await fetch(`${s.baseUrl}/v1/video/generations`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => null);
  if (resp.status !== 200) throw new Error(`影作提交失败 HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 300)}`);
  const taskId = data?.task_id || data?.id || data?.data?.task_id;
  if (!taskId) throw new Error('影作未返回 task_id: ' + JSON.stringify(data).slice(0, 300));
  return { taskId, model: m };
}

/** 轮询任务 → {status: queued|running|completed|failed, url}。自动适配通用/jimeng 端点 */
async function pollVideo(taskId, { pollMs = 8000, maxMs = 1800000, onPoll, jimeng = false } = {}) {
  const s = shanjuConfig();
  const headers = await ensureAuth();
  const base = jimeng ? '/v1/jimeng/video/generations' : '/v1/video/generations';
  const t0 = Date.now();
  for (;;) {
    const resp = await fetch(`${s.baseUrl}${base}/${taskId}`, { headers });
    const data = await resp.json().catch(() => null);
    const st = data?.status || 'unknown';
    const url = data?.url || data?.video_url || (data?.results?.[0]?.url) || null;
    if (onPoll) onPoll(st, data);
    if (st === 'completed') return { status: 'SUCCEEDED', url };
    if (st === 'failed') return { status: 'FAILED', error: data?.error?.message || data?.error || 'unknown' };
    if (Date.now() - t0 > maxMs) return { status: 'TIMEOUT', error: 'timeout' };
    await new Promise(r => setTimeout(r, pollMs));
  }
}

function isConfigured() {
  try { shanjuConfig(); return true; } catch { return false; }
}

module.exports = { submitVideo, pollVideo, isConfigured };
