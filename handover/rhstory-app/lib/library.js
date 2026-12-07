// 全局参考素材库：人物参考图 / 音色，跨转会任务复用；支持自动匹配（无则 AI 生成通用款）
const fs = require('fs');
const path = require('path');
const { RHClient, BASE } = require('./rh');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));
const LIB_PATH = path.join(__dirname, '..', 'library.json');
const client = new RHClient(CONFIG.apiKey);

let lib = fs.existsSync(LIB_PATH)
  ? JSON.parse(fs.readFileSync(LIB_PATH, 'utf-8'))
  : { project: null, episode: null, cast: [], voices: [] };

function save() { fs.writeFileSync(LIB_PATH, JSON.stringify(lib, null, 1), 'utf-8'); }
function list() { return { cast: lib.cast, voices: lib.voices }; }

async function ensureLibraryProject() {
  if (lib.project && lib.episode) return { projectId: lib.project, episodeId: lib.episode };
  const { status, data } = await client.post('/projects', { title: '参考素材库' }, 'library-project-2026');
  if (status !== 200) throw new Error(`建库项目失败 HTTP ${status}: ${JSON.stringify(data)}`);
  const projectId = data.data.projectId;
  const { status: s2, data: d2 } = await client.post(`/projects/${projectId}/episodes`, { title: '通用人物参考' }, 'library-episode-2026');
  if (s2 !== 200) throw new Error(`建库剧集失败 HTTP ${s2}: ${JSON.stringify(d2)}`);
  lib.project = projectId;
  lib.episode = d2.data.episodeId;
  save();
  return { projectId, episodeId: lib.episode };
}

/** AI 生成一张人物参考并入库（已存在同名则直接复用） */
async function generateCast(name, prompt) {
  const exist = lib.cast.find(c => c.name === name && c.url);
  if (exist) return exist;
  const { episodeId } = await ensureLibraryProject();
  const { status, data } = await client.post(`/episodes/${episodeId}/assets`, {
    name: name.slice(0, 255), type: 'CHARACTER', description: (prompt || '').slice(0, 5000) || '通用人物参考',
  });
  if (status !== 200) throw new Error(`建资产失败 HTTP ${status}: ${JSON.stringify(data)}`);
  const assetId = data.data.assetId;
  const { status: s2, data: d2 } = await client.post(`/assets/${assetId}/image-generations`, {
    appCode: CONFIG.apps.assetImage, aspectRatio: '3:4', prompt: (prompt || '').trim() || undefined,
  });
  if (s2 !== 200) throw new Error(`生图提交失败 HTTP ${s2}: ${JSON.stringify(d2)}`);
  const r = await client.waitTask(d2.data.taskId, { label: '库人物生成', pollMs: 5000, maxMs: 600000 });
  if (r.status !== 'SUCCEEDED') throw new Error(`库人物生成失败: ${r.data?.error?.message || r.status}`);
  const url = r.data?.result?.imageUrl || null;
  const entry = { id: `c${Date.now().toString(36)}`, name, url, assetId, prompt, createdAt: new Date().toISOString() };
  lib.cast.push(entry);
  save();
  return entry;
}

/** 上传图片入库 */
async function addCastFromUpload(name, filename, contentType, buf) {
  const r = await client.uploadBuffer('IMAGE', filename || 'cast.png', contentType || 'image/png', buf);
  if (r.status !== 200 || !r.data?.data?.fileId) throw new Error(`上传失败 HTTP ${r.status}: ${JSON.stringify(r.data)}`);
  const entry = { id: `c${Date.now().toString(36)}`, name: name || filename || '人物参考', fileId: r.data.data.fileId, createdAt: new Date().toISOString() };
  lib.cast.push(entry);
  save();
  return entry;
}

function removeCast(id) {
  lib.cast = lib.cast.filter(c => c.id !== id);
  save();
}

/** 自动匹配：优先复用库里现有人物；库空则生成通用欧美男女主角 */
async function autoMatchCast(maxCount = 2) {
  const picks = lib.cast.filter(c => c.url || c.fileId).slice(0, maxCount);
  if (picks.length >= maxCount) return picks;
  const GENERIC = [
    { name: '欧美男主角（通用）', prompt: 'Handsome Western male protagonist, around 28 years old, short dark brown hair, sharp jawline, wearing a dark jacket, cinematic realistic style, character portrait, upper body, 3:4' },
    { name: '欧美女主角（通用）', prompt: 'Beautiful Western female character, around 25 years old, long blonde hair, wearing a beige trench coat, cinematic realistic style, character portrait, upper body, 3:4' },
  ];
  for (const g of GENERIC) {
    if (picks.length >= maxCount) break;
    const entry = await generateCast(g.name, g.prompt);
    picks.push(entry);
  }
  return picks.slice(0, maxCount);
}

module.exports = { list, generateCast, addCastFromUpload, removeCast, autoMatchCast, ensureLibraryProject };
