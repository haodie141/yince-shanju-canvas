// RH STORY 开放API 客户端（Node 24+, 使用全局 fetch, 零依赖）
const BASE = 'https://story.runninghub.cn/aivideo/open/v1';

class RHClient {
  constructor(apiKey, base = BASE) {
    this.key = apiKey;
    this.base = base;
  }

  headers(idem) {
    const h = { Authorization: `Bearer ${this.key}` };
    if (idem) h['Idempotency-Key'] = String(idem).slice(0, 128);
    return h;
  }

  async request(method, path, body, idem, timeoutMs = 60000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(this.base + path, {
        method,
        headers: { ...this.headers(idem), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      let data = null;
      try { data = await resp.json(); } catch { /* 空响应体 */ }
      return { status: resp.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async get(path) { return this.request('GET', path); }
  async post(path, body, idem) { return this.request('POST', path, body, idem); }

  /** 通用二进制上传（multipart），purpose: SCRIPT|IMAGE|AUDIO|VIDEO */
  async uploadBuffer(purpose, filename, contentType, buf) {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', new Blob([buf], { type: contentType }), filename);
    const resp = await fetch(`${this.base}/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
    });
    const data = await resp.json().catch(() => null);
    return { status: resp.status, data };
  }

  /** 轮询单个任务直到终态 */
  async waitTask(taskId, { pollMs = 3000, maxMs = 1800000, label = '', onPoll } = {}) {
    const t0 = Date.now();
    let n = 0;
    for (;;) {
      const { status: code, data } = await this.get(`/tasks/${taskId}`);
      if (code !== 200) throw new Error(`查询任务失败 HTTP ${code}: ${JSON.stringify(data)}`);
      const d = data?.data || {};
      const status = d.status;
      n++;
      if (onPoll) onPoll(status, d);
      if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(status)) return { status, data: d };
      if (Date.now() - t0 > maxMs) return { status: 'TIMEOUT', data: d };
      const ttype = d.type || '';
      let sleep = n < 5 ? pollMs : Math.min(pollMs * 3, 15000);
      if (/VIDEO|FILM/.test(ttype)) sleep = Math.max(sleep, 12000);
      await new Promise(r => setTimeout(r, sleep));
    }
  }

  /** 轮询多任务，全部到终态返回 {taskId: {status,data}} */
  async waitTasksAll(taskIds, { pollMs = 3000, maxMs = 3600000, label = '', onPoll } = {}) {
    const out = {};
    const pending = new Set(taskIds);
    const t0 = Date.now();
    while (pending.size && Date.now() - t0 < maxMs) {
      await Promise.all([...pending].map(async (tid) => {
        try {
          const { status: code, data } = await this.get(`/tasks/${tid}`);
          const d = code === 200 ? (data?.data || {}) : {};
          if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(d.status)) {
            out[tid] = { status: d.status, data: d };
            pending.delete(tid);
          } else if (onPoll) {
            onPoll(tid, d.status, pending.size);
          }
        } catch (e) { /* 单次查询失败忽略，下轮重试 */ }
      }));
      if (pending.size) await new Promise(r => setTimeout(r, pollMs));
    }
    for (const tid of pending) out[tid] = { status: 'TIMEOUT', data: {} };
    return out;
  }
}

module.exports = { RHClient, BASE };
