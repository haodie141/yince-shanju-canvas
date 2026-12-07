// AI 短剧工厂 前端逻辑 v2
const $ = (s, root) => (root || document).querySelector(s);
const $$ = (s, root) => [...(root || document).querySelectorAll(s)];
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const escAttr = escapeHtml;
const px = (u) => u ? `/api/proxy?url=${encodeURIComponent(u)}` : '';

let META = null;          // { balance, imgApps, vidApps, styles, aspects }
let curFilmRun = null, remakeRunId = null;
let filmTimer = null, remakeTimer = null;
let styleFilter = '', styleSelected = '';
const taskTimers = new Map(); // taskId -> interval（手动操作轮询）

// ============ Toast ============
function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

// ============ 导航 ============
$$('#topnav .nav-item').forEach(btn => {
  btn.onclick = () => {
    $$('#topnav .nav-item').forEach(b => b.classList.toggle('active', b === btn));
    $$('.view').forEach(v => { v.hidden = v.id !== `view-${btn.dataset.view}`; });
    if (btn.dataset.view === 'assets') { loadAssetProjects(); loadLibrary(); }
    if (btn.dataset.view === 'remake') loadLibrary();
    if (btn.dataset.view === 'projects') loadProjects();
    if (btn.dataset.view === 'records') { loadHistory(); loadRemakeHistory(); loadUsage(); }
  };
});

// ============ 元信息 ============
async function loadMeta() {
  try {
    const r = await fetch('/api/meta');
    const d = await r.json();
    META = d;
    if (d.balance) $('#balance').innerHTML = `余额 <b>¥${d.balance.amount ?? d.balance.balance ?? '?'}</b>`;
    fillAppSelect('#asset-img-app', d.imgApps, /T2I/);
    fillAppSelect('#shot-img-app', d.imgApps, /I2I/);
    fillAppSelect('#vid-app', d.vidApps, /FAST/);
    fillAppSelect('#remake-app', d.vidApps, /FAST/);
    if (d.styles && d.styles.length) {
      const opts = '<option value="">默认</option>' +
        d.styles.map(s => `<option value="${escAttr(s.id)}">${escapeHtml(s.name)}</option>`).join('');
      const ideaStyle = $('#story-idea-style');
      if (ideaStyle) ideaStyle.innerHTML = opts;
      const remakeStyle = $('#style');
      if (remakeStyle && !remakeStyle.options.length) remakeStyle.innerHTML = opts;
    }
    if (d.sjModels && d.sjModels.length) {
      const vm = $('#story-video-model');
      if (vm) vm.innerHTML = d.sjModels.map(m => `<option value="${escAttr(m.id)}">${escapeHtml(m.name)}（${m.id}）</option>`).join('');
    }
    if (styleSelected) renderStyleWall();
  } catch { /* ignore */ }
}

function fillAppSelect(sel, apps, prefer) {
  const el = $(sel);
  if (!el) return;
  const cur = el.value;
  const list = apps && apps.length ? apps : [];
  el.innerHTML = list.map(a => `<option value="${escAttr(a.appCode)}">${escapeHtml(a.name)}</option>`).join('');
  const def = (prefer && list.find(a => prefer.test(a.appCode))) || list[0];
  if (cur && list.some(a => a.appCode === cur)) el.value = cur;
  else if (def) el.value = def.appCode;
}

// ============ 画风选择弹层 ============
$('#style-open').onclick = () => { $('#style-modal').hidden = false; renderStyleWall(); };
$('#style-close').onclick = () => { $('#style-modal').hidden = true; };
$('#style-modal').onclick = (e) => { if (e.target === $('#style-modal')) $('#style-modal').hidden = true; };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#style-modal').hidden = true; });
$('#style-search').oninput = () => { styleFilter = $('#style-search').value.trim(); renderStyleWall(); };
$('#style-reset').onclick = () => {
  styleSelected = '';
  $('#style-current').textContent = '默认（跟随平台推荐）';
  toast('已恢复默认画风');
};

function renderStyleWall() {
  const wall = $('#style-wall');
  if (!META) { wall.innerHTML = '<div class="hint">画风目录加载中…</div>'; return; }
  const styles = (META.styles || []).filter(s => !styleFilter || (s.name || '').includes(styleFilter));
  wall.innerHTML = styles.slice(0, 400).map(s => `
    <button class="style-tile ${styleSelected === s.id ? 'sel' : ''}" data-id="${escAttr(s.id)}" type="button">
      ${s.preview ? `<img src="${escAttr(px(s.preview))}" loading="lazy">` : '<div class="ph">无预览</div>'}
      <div class="nm">${escapeHtml(s.name)}</div>
    </button>`).join('') || '<div class="hint">没有匹配的画风</div>';
  $$('.style-tile', wall).forEach(t => t.onclick = () => {
    styleSelected = t.dataset.id;
    const s = (META?.styles || []).find(x => x.id === styleSelected);
    $('#style-current').textContent = `已选：${s ? s.name : styleSelected}`;
    $('#style-modal').hidden = true;
  });
}

// ============ 一键成片 ============
$('#btn-go').onclick = async () => {
  const script = $('#script').value.trim();
  if (!script) { toast('请先粘贴剧本', 'err'); return; }
  const btn = $('#btn-go');
  btn.disabled = true; btn.textContent = '提交中…';
  try {
    const r = await fetch('/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        script,
        aspect: $('#aspect').value,
        style: styleSelected || null,
        maxShots: Number($('#max-shots').value) || 0,
        title: $('#title').value.trim() || '未命名短剧',
        apps: {
          assetImage: $('#asset-img-app').value || undefined,
          shotImage: $('#shot-img-app').value || undefined,
          video: $('#vid-app').value || undefined,
        },
      }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    startFilmPolling(d.runId);
    toast('已提交，流水线启动');
  } catch (e) {
    toast('提交失败: ' + e.message, 'err');
  } finally {
    btn.disabled = false; btn.textContent = '开始生成成片';
  }
};

function startFilmPolling(runId) {
  curFilmRun = runId;
  if (filmTimer) clearInterval(filmTimer);
  filmTimer = setInterval(pollFilm, 3000);
  pollFilm();
}

async function pollFilm() {
  if (!curFilmRun) return;
  try {
    const r = await fetch(`/api/runs/${curFilmRun}`);
    const d = await r.json();
    if (d.ok) renderFilm(d.state);
  } catch { /* ignore */ }
}

const FILM_STEPS = ['import', 'assets', 'asset_images', 'storyboard', 'shot_images', 'videos', 'film'];

function renderFilm(st) {
  // 步骤条
  const stageIdx = FILM_STEPS.indexOf(st.stage);
  $$('#film-stepper .step').forEach((el, i) => {
    el.classList.remove('done', 'active', 'failed');
    const k = el.dataset.k;
    const s = st.stages?.[k];
    if (s?.status === 'done') el.classList.add('done');
    else if (st.stage === 'failed' && k === prevActiveStep(st)) el.classList.add('failed');
    else if (i === stageIdx && !['done', 'failed'].includes(st.stage)) el.classList.add('active');
    else if (st.stage === 'done') el.classList.add('done');
  });

  const statusText = st.stage === 'done' ? '✅ 全部完成' : st.stage === 'failed' ? `❌ ${st.error || ''}` : '⏳ 生成中…';
  $('#run-info').innerHTML = `<b>${escapeHtml(st.title)}</b> · ${statusText}
    ${st.projectId ? ` · 项目 <code>${st.projectId}</code>` : ''}
    ${st.stage === 'failed' ? ' <button class="btn-sm" id="btn-resume">断点续跑</button>' : ''}`;
  const br = $('#btn-resume');
  if (br) br.onclick = async () => {
    const r = await fetch(`/api/runs/${st.runId}/resume`, { method: 'POST' });
    const d = await r.json();
    if (d.ok) { startFilmPolling(st.runId); toast('续跑已启动'); } else toast(d.error || '续跑失败', 'err');
  };

  $('#logs').innerHTML = (st.logs || []).slice(-12).map(l =>
    `<div class="log ${l.level}">${new Date(l.t).toLocaleTimeString()} ${escapeHtml(l.msg)}</div>`).join('');
  $('#logs').scrollTop = 1e9;

  if (st.assets?.length) {
    $('#film-assets-card').hidden = false;
    renderAssetCards($('#asset-grid'), st.assets, false);
  }
  if (st.shots?.length) {
    $('#film-shots-card').hidden = false;
    renderShotCards($('#scenes'), st.shots, false);
  }
  if (st.film?.url || st.film?.filmUrl) {
    $('#film-panel').hidden = false;
    const url = px(st.film.url || st.film.filmUrl);
    $('#film-player').src = url;
    $('#film-dl').href = url;
  }
  if (['done', 'failed'].includes(st.stage)) {
    if (filmTimer) { clearInterval(filmTimer); filmTimer = null; }
    loadMeta();
  }
}

function prevActiveStep(st) {
  for (const k of FILM_STEPS) { if (st.stages?.[k]?.status && st.stages[k].status !== 'done') return k; }
  return 'import';
}

// ============ 资产卡（成片视图 & 资产库共用） ============
function renderAssetCards(container, assets, libMode) {
  container.innerHTML = assets.map(a => {
    const img = a._img || a.imageUrl || a.selectedImageUrl || (a.images?.[0]?.url ?? '');
    return `<div class="asset-card" data-aid="${escAttr(a.assetId)}">
      ${img ? `<img src="${escAttr(px(img))}" loading="lazy">` : '<div class="ph">未生成</div>'}
      <div class="tag ${String(a.type).toLowerCase()}">${typeName(a.type)}</div>
      <div class="name">${escapeHtml(a.name)}</div>
      <div class="desc">${escapeHtml(a.description || '')}</div>
      <div class="acts">
        <button class="btn-sm" data-act="regen">重新生图</button>
        <button class="btn-sm" data-act="upload">上传形象图</button>
        <button class="btn-sm" data-act="pick">选图</button>
        <button class="btn-sm" data-act="editdesc">改设定</button>
      </div>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file>
    </div>`;
  }).join('');
  $$('.asset-card', container).forEach(card => {
    const aid = card.dataset.aid;
    $('[data-act=regen]', card).onclick = () => regenAssetImage(aid, card);
    $('[data-act=upload]', card).onclick = () => $('[data-file]', card).click();
    $('[data-file]', card).onchange = async () => {
      const f = $('[data-file]', card).files[0];
      if (f) await uploadAssetImage(aid, f, card);
    };
    $('[data-act=pick]', card).onclick = () => pickAssetImage(aid, card);
    $('[data-act=editdesc]', card).onclick = () => editAssetDesc(aid, card);
  });
}

function typeName(t) { return { character: '角色', scene: '场景', prop: '道具', wardrobe: '服装' }[String(t || '').toLowerCase()] || t; }

async function rhReq(method, path, body) {
  const r = await fetch(`/api/rh/${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => null);
  return { status: r.status, data: d };
}

// 通用任务轮询（手动操作用）
function pollTask(taskId, label, onDone) {
  if (taskTimers.has(taskId)) return;
  const timer = setInterval(async () => {
    try {
      const { data } = await rhReq('GET', `tasks/${taskId}`);
      const st = data?.data?.status;
      if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(st)) {
        clearInterval(timer); taskTimers.delete(taskId);
        onDone(st, data?.data);
        toast(`${label} ${st === 'SUCCEEDED' ? '完成' : '失败: ' + (data?.data?.error?.message || st)}`, st === 'SUCCEEDED' ? 'ok' : 'err');
      }
    } catch { /* ignore */ }
  }, 4000);
  taskTimers.set(taskId, timer);
}

async function regenAssetImage(aid, card) {
  const app = $('#asset-img-app').value || undefined;
  const p = prompt('自定义形象图提示词（留空 = 平台默认按资产描述拼装）：');
  if (p === null) return;
  const body = { appCode: app, aspectRatio: '3:4' };
  if (p.trim()) body.prompt = p.trim();
  const { status, data } = await rhReq('POST', `assets/${aid}/image-generations`, body);
  if (status !== 200) { toast('提交失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('重新生图已提交（约 ¥0.8/张）');
  pollTask(data.data.taskId, '资产生图', async (st) => {
    if (st === 'SUCCEEDED') await refreshAssetCard(aid, card);
  });
}

async function uploadAssetImage(aid, file, card) {
  const ext = (file.name.split('.').pop() || 'png').toLowerCase();
  const buf = await file.arrayBuffer();
  const r = await fetch(`/api/upload?purpose=IMAGE&ext=${ext}`, { method: 'POST', body: buf });
  const d = await r.json();
  if (!d.ok) { toast('上传失败: ' + d.error, 'err'); return; }
  const { status, data } = await rhReq('POST', `assets/${aid}/images`, { fileId: d.fileId });
  if (status !== 200) { toast('挂载失败: ' + JSON.stringify(data).slice(0, 120), 'err'); return; }
  toast('形象图已上传');
  await refreshAssetCard(aid, card);
}

async function pickAssetImage(aid, card) {
  const { status, data } = await rhReq('GET', `assets/${aid}/images`);
  if (status !== 200) { toast('读取历史失败', 'err'); return; }
  const items = data?.data || [];
  if (!items.length) { toast('该资产还没有候选图片', 'err'); return; }
  const list = items.map((im, i) => `${i + 1}. ${im.selected ? '[当前] ' : ''}${(im.url || '').split('?')[0].slice(-40)}`);
  const idx = Number(prompt('选择图片序号：\n' + list.join('\n'), '1'));
  const im = items[idx - 1];
  if (!im) return;
  const r2 = await rhReq('PUT', `assets/${aid}/selected-image`, { imageId: im.imageId });
  if (r2.status === 200) { toast('已选中'); await refreshAssetCard(aid, card); }
  else toast('选中失败: ' + JSON.stringify(r2.data).slice(0, 120), 'err');
}

async function refreshAssetCard(aid, card) {
  const { status, data } = await rhReq('GET', `assets/${aid}/images`);
  if (status !== 200) return;
  const items = data?.data || [];
  const best = items.find(i => i.selected) || items[0];
  if (best) {
    let img = $('img', card);
    if (!img) {
      const ph = $('.ph', card);
      if (ph) ph.remove();
      card.querySelector('.tag').insertAdjacentHTML('beforebegin', '<img loading="lazy">');
      img = $('img', card);
    }
    img.src = px(best.url);
  }
}

async function editAssetDesc(aid, card) {
  const cur = card.querySelector('.desc')?.textContent || '';
  const v = prompt('修改资产名称与描述（格式：名称 | 描述）：', `${card.querySelector('.name')?.textContent || ''} | ${cur}`);
  if (v === null) return;
  const [name, ...rest] = v.split('|');
  const body = {};
  if (name.trim()) body.name = name.trim();
  if (rest.join('|').trim()) body.description = rest.join('|').trim();
  if (!Object.keys(body).length) return;
  const { status, data } = await rhReq('PATCH', `assets/${aid}`, body);
  if (status !== 200) { toast('修改失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('资产已更新');
  if (body.name) card.querySelector('.name').textContent = body.name;
  if (body.description) card.querySelector('.desc').textContent = body.description;
}

// ============ 镜头卡（成片视图 & 资产库共用） ============
function renderShotCards(container, shots, libMode) {
  const byScene = {};
  shots.forEach(s => { (byScene[s.sceneIndex] = byScene[s.sceneIndex] || []).push(s); });
  container.innerHTML = Object.entries(byScene).map(([si, arr]) => `
    <div class="scene-block"><h3>场次 ${si}</h3>
    <div class="shot-grid">${arr.map(s => shotCard(s, libMode)).join('')}</div></div>`).join('');
  $$('.shot-card', container).forEach(card => {
    const sid = card.dataset.sid;
    $('[data-act=regimg]', card).onclick = () => regenShotImage(sid, card);
    $('[data-act=regvid]', card).onclick = () => regenShotVideo(sid, card);
    $('[data-act=edit]', card).onclick = () => editShotDialogue(sid, card);
    $('[data-act=pickimg]', card).onclick = () => pickShotMedia(sid, 'images', 'imageId', card, true);
    $('[data-act=pickvid]', card).onclick = () => pickShotMedia(sid, 'videos', 'videoId', card, false);
    const cb = $('[data-pick]', card);
    if (cb) cb.onchange = () => { if (cb.checked) selectedShotIds.add(sid); else selectedShotIds.delete(sid); };
  });
}

function shotCard(s, libMode) {
  const rawImg = s.imageUrl || s.selectedImageUrl || (s.images?.[0]?.url ?? '');
  const img = rawImg ? px(rawImg) : '';
  const rawVid = s.videoUrl || s.selectedVideoUrl || (s.videos?.[0]?.url ?? '');
  const vid = rawVid ? px(rawVid) : '';
  const dial = (s.dialogues || []).map(d => `<div class="dlg"><b>${escapeHtml(d.character || '')}</b> ${escapeHtml(d.line || '')}</div>`).join('')
    || (s.dialogue ? `<div class="dlg"><b>台词</b> ${escapeHtml(s.dialogue)}</div>` : '');
  return `<div class="shot-card" data-sid="${escAttr(s.shotId)}">
    <div class="shot-head">#${s.sceneIndex}-${s.shotIndex} · ${s.durationSeconds || '?'}s
      ${libMode ? `<label class="pick-label"><input type="checkbox" data-pick> 选</label>` : ''}</div>
    ${vid ? `<video src="${escAttr(vid)}" controls preload="metadata"></video>`
      : img ? `<img src="${escAttr(img)}" loading="lazy">`
      : '<div class="ph">生成中…</div>'}
    <div class="desc">${escapeHtml(s.description || s.prompt || '')}</div>
    ${dial}
    <div class="acts">
      <button class="btn-sm" data-act="regimg">重生成图</button>
      <button class="btn-sm" data-act="regvid">重拍视频</button>
      <button class="btn-sm" data-act="edit">改台词</button>
      <button class="btn-sm" data-act="pickimg">选图</button>
      <button class="btn-sm" data-act="pickvid">选视频</button>
    </div>
  </div>`;
}

async function regenShotImage(sid, card) {
  const app = $('#shot-img-app').value || undefined;
  const { status, data } = await rhReq('POST', `shots/${sid}/image-generations`, { appCode: app });
  if (status !== 200) { toast('提交失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('镜头生图已提交');
  pollTask(data.data.taskId, '镜头生图', async (st) => { if (st === 'SUCCEEDED') await refreshShotCard(sid, card); });
}

async function regenShotVideo(sid, card) {
  const app = $('#vid-app').value || undefined;
  const p = prompt('自定义视频指令（留空 = 平台默认渲染）：');
  if (p === null) return;
  const body = { appCode: app };
  if (p.trim()) body.promptOverride = p.trim();
  const { status, data } = await rhReq('POST', `shots/${sid}/video-generations`, body);
  if (status !== 200) { toast('提交失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('镜头视频已提交（生成约 1~3 分钟）');
  pollTask(data.data.taskId, '镜头视频', async (st) => { if (st === 'SUCCEEDED') await refreshShotCard(sid, card); });
}

async function editShotDialogue(sid, card) {
  const cur = ($('.dlg', card)?.textContent || '').replace(/^台词\s*/, '');
  const v = prompt('修改台词（清空 = 删除台词）：', cur);
  if (v === null) return;
  const { status, data } = await rhReq('PATCH', `shots/${sid}`, { dialogue: v.trim() });
  if (status !== 200) { toast('修改失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('台词已更新');
  let dlg = $('.dlg', card);
  if (!dlg && v.trim()) {
    card.querySelector('.desc').insertAdjacentHTML('afterend', '<div class="dlg"></div>');
    dlg = $('.dlg', card);
  }
  if (dlg) dlg.innerHTML = v.trim() ? `<b>台词</b> ${escapeHtml(v.trim())}` : '';
}

async function pickShotMedia(sid, kind, idField, card, isImage) {
  const { status, data } = await rhReq('GET', `shots/${sid}/${kind}`);
  if (status !== 200) { toast('读取失败', 'err'); return; }
  const items = data?.data || [];
  if (!items.length) { toast('还没有候选' + (isImage ? '图' : '视频'), 'err'); return; }
  const list = items.map((m, i) => `${i + 1}. ${m.selected ? '[当前] ' : ''}${(m.url || '').split('?')[0].slice(-44)}`);
  const idx = Number(prompt(`选择${isImage ? '图' : '视频'}序号：\n` + list.join('\n'), '1'));
  const m = items[idx - 1];
  if (!m) return;
  const r2 = await rhReq('PUT', `shots/${sid}/selected-${isImage ? 'image' : 'video'}`, { [idField]: m[idField] });
  if (r2.status === 200) { toast('已选中'); await refreshShotCard(sid, card); }
  else toast('选中失败: ' + JSON.stringify(r2.data).slice(0, 120), 'err');
}

async function refreshShotCard(sid, card) {
  for (const kind of ['images', 'videos']) {
    const { data } = await rhReq('GET', `shots/${sid}/${kind}`);
    const items = data?.data || [];
    const best = items.find(i => i.selected) || items[0];
    if (best) {
      if (kind === 'videos') {
        let v = $('video', card);
        if (!v) { card.querySelector('.shot-head').insertAdjacentHTML('afterend', '<video controls preload="metadata"></video>'); v = $('video', card); }
        v.src = px(best.url);
      } else if (!$('video', card)) {
        let im = $('img', card);
        if (!im) { card.querySelector('.shot-head').insertAdjacentHTML('afterend', '<img loading="lazy">'); im = $('img', card); }
        im.src = px(best.url);
      }
    }
  }
}

// ============ 参考素材库 ============
let LIB = { cast: [] };
const pickedCastIds = new Set();

async function loadLibrary() {
  try {
    const r = await fetch('/api/library');
    const d = await r.json();
    if (d.ok) { LIB = d; renderLibWall('#lib-wall', true); renderLibWall('#lib-wall2', false); }
  } catch { /* ignore */ }
}

function renderLibWall(sel, pickable) {
  const wall = $(sel);
  if (!wall) return;
  wall.innerHTML = (LIB.cast || []).map(c => `
    <div class="lib-tile ${pickedCastIds.has(c.id) ? 'sel' : ''}" data-id="${escAttr(c.id)}">
      ${c.url ? `<img src="${escAttr(px(c.url))}" loading="lazy">` : '<div class="ph">无预览</div>'}
      <div class="nm" title="${escAttr(c.name)}">${escapeHtml(c.name)}</div>
      ${!pickable ? `<button class="del" data-del="${escAttr(c.id)}" type="button">✕</button>` : ''}
    </div>`).join('') || '<div class="hint">库为空，点「+ AI 生成人物」或上传图片。</div>';
  $$('.lib-tile', wall).forEach(tile => {
    tile.onclick = (e) => {
      if (e.target.dataset.del) return;
      const id = tile.dataset.id;
      if (!pickable) return;
      if (pickedCastIds.has(id)) pickedCastIds.delete(id); else pickedCastIds.add(id);
      tile.classList.toggle('sel', pickedCastIds.has(id));
      updatePickedHint();
    };
    const del = $('[data-del]', tile);
    if (del) del.onclick = async () => {
      await fetch(`/api/library/cast/${del.dataset.del}`, { method: 'DELETE' });
      loadLibrary();
    };
  });
}

function updatePickedHint() {
  const el = $('#cast-picked-hint');
  if (!el) return;
  el.textContent = pickedCastIds.size
    ? `已选 ${pickedCastIds.size} 个人物参考（将按选择顺序挂载为 参考图1/2/…）`
    : '未选择时走自动匹配。';
}

$('#lib-refresh').onclick = loadLibrary;
$('#lib-refresh2').onclick = loadLibrary;
$('#cast-gen-btn').onclick = () => { $('#cast-gen-form').hidden = !$('#cast-gen-form').hidden; };
$('#cast-gen-submit').onclick = async () => {
  const btn = $('#cast-gen-submit');
  const name = $('#cast-gen-name').value.trim();
  const prompt = $('#cast-gen-prompt').value.trim();
  if (!prompt) { toast('请先填写外观描述', 'err'); return; }
  btn.disabled = true; btn.textContent = '生成中（约1分钟）…';
  try {
    const r = await fetch('/api/library/cast', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, prompt }) });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    toast(`已生成「${d.entry.name}」并加入库`);
    $('#cast-gen-form').hidden = true;
    $('#cast-gen-prompt').value = '';
    await loadLibrary();
    pickedCastIds.add(d.entry.id);
    renderLibWall('#lib-wall', true);
    updatePickedHint();
  } catch (e) { toast('生成失败: ' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = '生成并加入库（约 ¥0.8/张）'; }
};
$('#cast-up-btn').onclick = () => $('#cast-up-file').click();
$('#cast-up-file').onchange = async () => {
  const f = $('#cast-up-file').files[0];
  if (!f) return;
  const ext = (f.name.split('.').pop() || 'png').toLowerCase();
  try {
    const r = await fetch(`/api/library/cast-upload?ext=${ext}&name=${encodeURIComponent(f.name.replace(/\.\w+$/, ''))}`, { method: 'POST', body: f });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    toast('人物图已入库');
    await loadLibrary();
  } catch (e) { toast('上传失败: ' + e.message, 'err'); }
  $('#cast-up-file').value = '';
};
$('#lib-gen2').onclick = () => {
  $('#cast-gen-btn').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

// ============ 转会 ============
let pendingRunId = null;

$('#btn-remake').onclick = async () => {
  const btn = $('#btn-remake');

  // 第二阶段：提交台词并启动
  if (pendingRunId) {
    const items = $$('#dialogue-list textarea').map(ta => ({ idx: Number(ta.dataset.dlgIdx), text: ta.value.trim() })).filter(x => x.text);
    btn.disabled = true; btn.textContent = '启动中…';
    try {
      if (items.length) {
        const rd = await fetch(`/api/remakes/${pendingRunId}/dialogue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) });
        const dd = await rd.json();
        if (!dd.ok) throw new Error('台词提交失败: ' + (dd.error || rd.status));
        toast(`已填 ${items.length} 段台词，将逐字对口型`);
      }
      const startQ = new URLSearchParams();
      if (pickedCastIds.size) startQ.set('castIds', [...pickedCastIds].join(','));
      const rs = await fetch(`/api/remakes/${pendingRunId}/start?${startQ}`, { method: 'POST' });
      const ds = await rs.json();
      if (!ds.ok) throw new Error(ds.error || rs.status);
      startRemakePolling(pendingRunId);
      toast('转会已启动');
    } catch (e) {
      toast('启动失败: ' + e.message, 'err');
    } finally {
      pendingRunId = null;
      btn.disabled = false; btn.textContent = '开始转会';
    }
    return;
  }

  // 第一阶段：上传成片 + 音色，弹出台词分段
  const file = $('#remake-file').files?.[0];
  if (!file) { toast('请先选择成片 mp4 文件', 'err'); return; }
  btn.disabled = true; btn.textContent = '上传中…';
  try {
    const q = new URLSearchParams({
      title: file.name.replace(/\.mp4$/i, ''),
      lang: $('#remake-lang').value,
      castWestern: $('#remake-cast').value,
      sliceSec: $('#remake-slice').value,
      maxSegments: Number($('#remake-max').value) || 0,
      appCode: $('#remake-app').value || '',
      customPrompt: $('#remake-prompt').value.trim() || '',
      autoCast: $('#auto-cast').checked ? 'true' : 'false',
    });
    const r = await fetch(`/api/remake?${q}`, { method: 'POST', body: file });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    const vf = $('#remake-voice').files?.[0];
    if (vf) {
      const ext = vf.name.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3';
      const rv = await fetch(`/api/remakes/${d.runId}/voice?ext=${ext}`, { method: 'POST', body: vf });
      const dv = await rv.json();
      if (!dv.ok) throw new Error('音色上传失败: ' + (dv.error || rv.status));
      if (dv.voice?.trimmedFrom) toast(`音色 ${dv.voice.trimmedFrom}s 超限，已自动裁剪为 ${dv.voice.durationSec}s`);
    }
    // 弹出台词分段输入
    const st = (await (await fetch(`/api/remakes/${d.runId}`)).json()).state;
    const segs = st.segments || [];
    if (segs.length) {
      $('#dialogue-list').innerHTML = segs.map(s => `
        <div class="dlg-row">
          <span class="dlg-tag">第 ${s.idx + 1} 段 · ${s.start}s ~ ${(s.start + s.dur).toFixed(0)}s</span>
          <textarea class="dlg-input" data-dlg-idx="${s.idx}" placeholder="该段目标语言台词（留空 = 自由演绎）…"></textarea>
        </div>`).join('');
    }
    $('#remake-hint').textContent = `已上传（时长 ${d.duration}s，本次生成 ${d.totalSegments} 段${d.note ? '，' + d.note : ''}）。填好台词后点下方按钮开始。`;
    pendingRunId = d.runId;
    btn.textContent = '确认台词并开始生成';
    toast('成片已上传，请填写台词（可跳过）');
  } catch (e) {
    toast('转会发起失败: ' + e.message, 'err');
    pendingRunId = null;
    btn.disabled = false; btn.textContent = '开始转会';
    return;
  }
  btn.disabled = false;
};

function startRemakePolling(runId) {
  remakeRunId = runId;
  if (remakeTimer) clearInterval(remakeTimer);
  remakeTimer = setInterval(pollRemake, 3000);
  pollRemake();
}

async function pollRemake() {
  if (!remakeRunId) return;
  try {
    const r = await fetch(`/api/remakes/${remakeRunId}`);
    const d = await r.json();
    if (d.ok) renderRemake(d.state);
  } catch { /* ignore */ }
}

const REMAKE_STEPS = ['slicing', 'creating', 'submitting', 'generating', 'merging'];
const REMAKE_LABEL = { ready: '待启动', slicing: '切片', creating: '建镜', submitting: '提交', generating: '逐镜转会', merging: '拼接成片', done: '完成', failed: '失败' };
const LANG_NAME = (c) => ({ en: '英语', ja: '日语', ko: '韩语', zh: '中文' }[c] || c);

function renderRemake(st) {
  const idx = REMAKE_STEPS.indexOf(st.stage);
  $$('#remake-stepper .step').forEach((el, i) => {
    el.classList.remove('done', 'active', 'failed');
    if (st.stage === 'failed' && i === Math.max(0, idx)) el.classList.add('failed');
    else if (i < idx || st.stage === 'done') el.classList.add('done');
    else if (i === idx) el.classList.add('active');
  });
  $('#remake-info').innerHTML = `<b>${escapeHtml(st.title)}</b> · ${LANG_NAME(st.lang)}${st.castWestern ? ' · 欧美角色' : ''} ·
    ${st.stage === 'done' ? '✅ 完成' : st.stage === 'failed' ? `❌ ${escapeHtml(st.error || '')}` : '⏳ ' + (REMAKE_LABEL[st.stage] || st.stage) + '…'}`;
  $('#remake-logs').innerHTML = (st.logs || []).slice(-12).map(l =>
    `<div class="log ${l.level}">${new Date(l.t).toLocaleTimeString()} ${escapeHtml(l.msg)}</div>`).join('');
  $('#remake-logs').scrollTop = 1e9;
  if (st.segments?.length) {
    $('#remake-segs').innerHTML = st.segments.map(s => {
      const cls = s.status === 'failed' ? 'failed' : (s.videoUrl || s.status === 'generated') ? 'done' : 'active';
      return `<div class="seg-item ${cls}">#${s.idx + 1} · ${s.dur}s</div>`;
    }).join('');
    const withVid = st.segments.filter(s => s.videoUrl);
    if (withVid.length) {
      $('#remake-seg-videos-card').hidden = false;
      $('#remake-seg-videos').innerHTML = withVid.map(s => `
        <div class="shot-card">
          <div class="shot-head">#${s.idx + 1} · ${s.dur}s · 已生成</div>
          <video src="${escAttr(px(s.videoUrl))}" controls preload="metadata"></video>
        </div>`).join('');
    }
  }
  if (st.finalFile) {
    $('#remake-result-panel').hidden = false;
    const url = `/api/remakes/${st.runId}/file`;
    $('#remake-player').src = url;
    $('#remake-dl').href = url;
  }
  if (['done', 'failed'].includes(st.stage)) {
    if (remakeTimer) { clearInterval(remakeTimer); remakeTimer = null; }
    loadMeta();
  }
}

// ============ 资产库 ============
async function loadAssetProjects() {
  const sel = $('#asset-project');
  const { status, data } = await rhReq('GET', 'projects?limit=50');
  if (status !== 200) { toast('项目列表加载失败', 'err'); return; }
  const items = data?.data?.items || data?.data || [];
  sel.innerHTML = '<option value="">选择项目…</option>' +
    items.map(p => `<option value="${escAttr(p.projectId)}">${escapeHtml(p.title)}（${p.projectId}）</option>`).join('');
}

$('#asset-project').onchange = async () => {
  const pid = $('#asset-project').value;
  const sel = $('#asset-episode');
  if (!pid) { sel.innerHTML = '<option value="">先选项目</option>'; return; }
  const { status, data } = await rhReq('GET', `projects/${pid}/episodes`);
  if (status !== 200) { toast('剧集加载失败', 'err'); return; }
  const items = data?.data?.items || data?.data || [];
  sel.innerHTML = items.map(e => `<option value="${escAttr(e.episodeId)}">${escapeHtml(e.title)}（第${e.episodeIndex}集）</option>`).join('');
};

$('#asset-load').onclick = async () => {
  const epId = $('#asset-episode').value;
  if (!epId) { toast('请先选择项目与剧集', 'err'); return; }
  const [aRes, sRes] = await Promise.all([rhReq('GET', `episodes/${epId}/assets?limit=100`), rhReq('GET', `episodes/${epId}/shots?limit=100`)]);
  if (aRes.status === 200) {
    const assets = aRes.data?.data?.items || aRes.data?.data || [];
    $('#assets-card').hidden = false;
    renderAssetCards($('#lib-asset-grid'), assets, true);
    if (!assets.length) $('#lib-asset-grid').innerHTML = '<div class="hint">该项目还没有资产，可点右上角「+ 创建资产」手动添加。</div>';
    else toast(`载入 ${assets.length} 个资产`);
  } else {
    toast('资产加载失败: ' + JSON.stringify(aRes.data).slice(0, 100), 'err');
  }
  if (sRes.status === 200) {
    const shots = sRes.data?.data?.items || sRes.data?.data || [];
    if (shots.length) { $('#lib-shots-card').hidden = false; renderShotCards($('#lib-shot-grid'), shots, true); }
    else $('#lib-shots-card').hidden = true;
  }
};

$('#asset-create').onclick = async () => {
  const epId = $('#asset-episode').value;
  if (!epId) { toast('请先选择项目与剧集', 'err'); return; }
  const v = prompt('创建资产（格式：名称 | 类型 character/scene/prop | 描述）：', '新角色 | character | 角色外观描述');
  if (v === null) return;
  const [name, type, ...rest] = v.split('|');
  const t = (type || 'character').trim().toUpperCase();
  if (!['CHARACTER', 'SCENE', 'PROP'].includes(t)) { toast('类型必须是 character / scene / prop', 'err'); return; }
  const body = { name: (name || '').trim() || '未命名资产', type: t };
  const desc = rest.join('|').trim();
  if (desc) body.description = desc;
  const { status, data } = await rhReq('POST', `episodes/${epId}/assets`, body);
  if (status !== 200) { toast('创建失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  toast('资产已创建，可直接「重新生图」或「上传形象图」');
  $('#asset-load').click();
};

// ============ 项目管理 ============
async function loadProjects() {
  const box = $('#proj-list');
  box.innerHTML = '<div class="hint">加载中…</div>';
  const { status, data } = await rhReq('GET', 'projects?limit=100');
  if (status !== 200) { box.innerHTML = '<div class="hint">加载失败</div>'; return; }
  const items = data?.data?.items || data?.data || [];
  box.innerHTML = items.map(p => `
    <div class="hist-item" data-pid="${escAttr(p.projectId)}" data-title="${escAttr(p.title)}">
      <b>${escapeHtml(p.title)}</b>
      <span><code>${p.projectId}</code></span>
      <span>${new Date(p.createdAt).toLocaleString()}</span>
      <span style="margin-left:auto">
        <button class="btn-sm" data-act="eps">剧集</button>
        <button class="btn-sm" data-act="open">去资产库</button>
        <button class="btn-sm" data-act="del">删除</button>
      </span>
    </div>
    <div class="proj-eps" data-eps="${escAttr(p.projectId)}" hidden></div>`).join('') || '<div class="hint">暂无项目</div>';
  $$('#proj-list .hist-item').forEach(row => {
    const pid = row.dataset.pid;
    $('[data-act=eps]', row).onclick = async () => {
      const epsBox = $(`.proj-eps[data-eps="${pid}"]`);
      if (!epsBox.hidden) { epsBox.hidden = true; return; }
      epsBox.innerHTML = '加载中…';
      epsBox.hidden = false;
      const r = await rhReq('GET', `projects/${pid}/episodes`);
      const eps = (r.data?.data?.items) || r.data?.data || [];
      epsBox.innerHTML = eps.length
        ? eps.map(e => `<div class="hint" style="margin:2px 0">▸ ${escapeHtml(e.title)}（第${e.episodeIndex}集 · ${e.status} · <code>${e.episodeId}</code>）</div>`).join('')
        : '<div class="hint">无剧集</div>';
    };
    $('[data-act=open]', row).onclick = async () => {
      $$('#topnav .nav-item[data-view=assets]')[0].click();
      await loadAssetProjects();
      $('#asset-project').value = pid;
      $('#asset-project').dispatchEvent(new Event('change'));
    };
    $('[data-act=del]', row).onclick = async () => {
      if (!confirm(`确定删除项目「${row.dataset.title}」？\n将删除其下全部剧集/资产/镜头，不可恢复。`)) return;
      const r = await rhReq('DELETE', `projects/${pid}`);
      if (r.status === 200) { toast('项目已删除'); loadProjects(); }
      else toast('删除失败: ' + JSON.stringify(r.data).slice(0, 120), 'err');
    };
  });
}
$('#proj-refresh').onclick = loadProjects;

// ============ 费用面板 ============
async function loadUsage() {
  const box = $('#usage-box');
  const [u, b] = await Promise.all([rhReq('GET', 'usage'), rhReq('GET', 'bills?limit=8')]);
  const ud = u.data?.data || {};
  const total = ud.total || {};
  let html = `<div>近 30 天：任务 <b style="color:var(--gold)">${total.taskCount ?? 0}</b> · 费用 <b style="color:var(--gold)">¥${total.amount ?? 0}</b> · ${total.currency || 'CNY'}</div>`;
  const items = (ud.items || []).slice(-7);
  if (items.length) {
    html += '<table class="mini-table"><tr><th>日期</th><th>任务数</th><th>费用</th></tr>' +
      items.map(i => `<tr><td>${i.key}</td><td>${i.taskCount}</td><td>¥${i.amount}</td></tr>`).join('') + '</table>';
  }
  const bills = b.data?.data?.items || b.data?.data || [];
  if (bills.length) {
    html += '<h3>最近账单</h3><table class="mini-table"><tr><th>时间</th><th>阶段</th><th>金额</th><th>状态</th></tr>' +
      bills.map(x => `<tr><td>${new Date(x.createdAt).toLocaleString()}</td><td>${x.stage}</td><td>¥${x.amount}</td><td>${x.status}</td></tr>`).join('') + '</table>';
  }
  box.innerHTML = html;
}

// ============ 批量镜头操作（资产库） ============
const selectedShotIds = new Set();

$('#shots-all').onchange = () => {
  const on = $('#shots-all').checked;
  selectedShotIds.clear();
  $$('#lib-shot-grid .shot-card').forEach(card => {
    const cb = $('[data-pick]', card);
    if (cb) cb.checked = on;
    if (on) selectedShotIds.add(card.dataset.sid);
  });
};

$('#batch-img').onclick = async () => {
  const epId = $('#asset-episode').value;
  const ids = [...selectedShotIds];
  if (!epId || !ids.length) { toast('请先在下方勾选镜头（或点全选）', 'err'); return; }
  const { status, data } = await rhReq('POST', `episodes/${epId}/shot-image-generations`, { appCode: $('#shot-img-app').value || undefined, shotIds: ids });
  if (status !== 200) { toast('批量提交失败: ' + JSON.stringify(data).slice(0, 140), 'err'); return; }
  const tids = data?.data?.taskIds || [];
  const skipped = data?.data?.skipped || [];
  toast(`批量重生成图：提交 ${tids.length} 个${skipped.length ? `，跳过 ${skipped.length} 个` : ''}`);
  tids.forEach(tid => pollTask(tid, '镜头生图', () => {}));
};

$('#batch-vid').onclick = async () => {
  const ids = [...selectedShotIds];
  if (!ids.length) { toast('请先在下方勾选镜头（或点全选）', 'err'); return; }
  if (!confirm(`批量重拍 ${ids.length} 个镜头的视频？\n费用约为 单段视频费 × ${ids.length}，确认继续？`)) return;
  const app = $('#vid-app').value || undefined;
  let ok = 0;
  for (const sid of ids) {
    const { status, data } = await rhReq('POST', `shots/${sid}/video-generations`, { appCode: app });
    if (status === 200) { ok++; pollTask(data.data.taskId, '镜头视频', () => {}); }
  }
  toast(`批量重拍视频：提交 ${ok}/${ids.length} 个`);
};

// ============ 任务记录 ============
async function loadHistory() {
  try {
    const r = await fetch('/api/runs');
    const d = await r.json();
    if (!d.ok) return;
    $('#history').innerHTML = d.items.map(i =>
      `<div class="hist-item ${i.stage}" data-id="${i.runId}">
        <b>${escapeHtml(i.title)}</b>
        <span>${STAGE_LABEL(i.stage)}</span>
        <span>${new Date(i.createdAt).toLocaleString()}</span>
        ${i.shotCount ? `<span>${i.shotCount} 镜</span>` : ''}
      </div>`).join('') || '<div class="hint">暂无任务</div>';
    $$('#history .hist-item').forEach(el => el.onclick = () => {
      $$('#topnav .nav-item[data-view=remake]')[0].click();
      startRemakePolling(el.dataset.id);
    });
  } catch { /* ignore */ }
}

const FILM_STAGE_LABEL = { import: '导入中', assets: '提取资产', asset_images: '美术设定', storyboard: '生成分镜', shots: '拆镜头', shot_images: '镜头生图', videos: '生视频', film: '导出成片', done: '已完成', failed: '失败' };
const STAGE_LABEL = (s) => FILM_STAGE_LABEL[s] || s;

async function loadRemakeHistory() {
  try {
    const r = await fetch('/api/remakes');
    const d = await r.json();
    if (!d.ok) return;
    $('#remake-history').innerHTML = d.items.map(i =>
      `<div class="hist-item ${i.stage}" data-id="${i.runId}">
        <b>${escapeHtml(i.title)}</b>
        <span>${LANG_NAME(i.lang)} · ${REMAKE_LABEL[i.stage] || i.stage}${i.segments ? ` · ${i.segments} 段` : ''}</span>
        <span>${new Date(i.createdAt).toLocaleString()}</span>
        ${i.hasFinal ? '<span>有成片</span>' : ''}
      </div>`).join('') || '<div class="hint">暂无转会任务</div>';
    $$('#remake-history .hist-item').forEach(el => el.onclick = () => {
      startRemakePolling(el.dataset.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  } catch { /* ignore */ }
}

// ============ 创作工作流 ============
let storyRunId = null, storyTimer = null, storyAdoptText = '';

// 一句话成片
$('#story-idea-go').onclick = async () => {
  const idea = $('#story-idea').value.trim();
  if (!idea) { toast('请先输入创意', 'err'); return; }
  const btn = $('#story-idea-go');
  btn.disabled = true; btn.textContent = '提交中…';
  try {
    const r = await fetch('/api/story', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: idea.slice(0, 30), aspect: $('#story-aspect').value }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    storyRunId = d.runId;
    startStoryPolling(d.runId);
    const q = new URLSearchParams({
      idea,
      styleId: $('#story-idea-style').value || '',
      title: idea.slice(0, 30),
      upto: Number($('#story-idea-upto').value) || 0,
      imgModel: $('#story-img-model').value || '',
    });
    const r2 = await fetch(`/api/story/${d.runId}/idea?${q}`, { method: 'POST' });
    const d2 = await r2.json();
    if (!d2.ok) throw new Error(d2.error || r2.status);
    toast('一键成片已启动：平台AI正在写剧本…');
    $('#story-idea-go').textContent = '⚡ 已启动，可在下方编辑各环节';
  } catch (e) {
    toast('启动失败: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
    setTimeout(() => { btn.textContent = '⚡ 开始一键成片'; }, 3000);
  }
};

function renderStoryStepper(st) {
  const steps = $$('#story-stepper .step');
  const idx = storyStepIdx(st);
  steps.forEach((el, i) => {
    el.classList.remove('done', 'active', 'failed');
    if (st.stage === 'failed' && i === idx) el.classList.add('failed');
    else if (i < idx || st.stage === 'done') el.classList.add('done');
    else if (i === idx) el.classList.add('active');
  });
}

function storyStepIdx(st) {
  if (st.stage === 'done') return 6;
  if (st.stage === 'producing') return 4;
  if (st.stage === 'assets') return 2;
  if (st.stage === 'shots') return st.shots?.length ? 4 : 3;
  // script 阶段
  if (st.script) return 2;
  if (st.genTaskId) return 1;
  return 0;
}

$('#story-new').onclick = async () => {
  const r = await fetch('/api/story', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: $('#story-title').value.trim() || '新剧本', aspect: $('#story-aspect').value }),
  });
  const d = await r.json();
  if (!d.ok) { toast('创建失败: ' + (d.error || r.status), 'err'); return; }
  storyRunId = d.runId;
  startStoryPolling(d.runId);
  $('#story-llm-hint').textContent = d.llmReady
    ? 'LLM 已配置：可直接对话生成剧本。'
    : '⚠ LLM 未配置（config.json → llm），对话生成不可用；可手动粘贴剧本继续全流程。';
  toast('创作已新建');
};

function startStoryPolling(runId) {
  storyRunId = runId;
  if (storyTimer) clearInterval(storyTimer);
  storyTimer = setInterval(pollStory, 3000);
  pollStory();
}

async function pollStory() {
  if (!storyRunId) return;
  try {
    const r = await fetch(`/api/story/${storyRunId}`);
    const d = await r.json();
    if (d.ok) renderStory(d.state);
  } catch { /* ignore */ }
}

async function storySend() {
  const text = $('#story-chat-input').value.trim();
  if (!text || !storyRunId) { if (!storyRunId) toast('请先新建创作', 'err'); return; }
  $('#story-chat-input').value = '';
  $('#story-chat').insertAdjacentHTML('beforeend', `<div class="chat-msg user">${escapeHtml(text)}</div><div class="chat-msg ai">思考中…</div>`);
  $('#story-chat').scrollTop = 1e9;
  try {
    const r = await fetch(`/api/story/${storyRunId}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    const d = await r.json();
    $$('#story-chat .chat-msg').pop().remove();
    if (!d.ok) throw new Error(d.error || r.status);
    storyAdoptText = d.reply;
    $('#story-chat').insertAdjacentHTML('beforeend', `<div class="chat-msg ai">${escapeHtml(d.reply)}</div>`);
    $('#story-adopt').hidden = false;
  } catch (e) {
    $$('#story-chat .chat-msg').pop().remove();
    $('#story-chat').insertAdjacentHTML('beforeend', `<div class="chat-msg err">生成失败: ${escapeHtml(e.message)}</div>`);
  }
  $('#story-chat').scrollTop = 1e9;
}
$('#story-send').onclick = storySend;
$('#story-chat-input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); storySend(); } };

$('#story-adopt').onclick = async () => {
  if (!storyAdoptText) return;
  await saveScript(storyAdoptText);
};

$('#story-manual-toggle').onclick = () => {
  const ta = $('#story-script-manual');
  ta.hidden = !ta.hidden;
  $('#story-script-save').hidden = !ta.hidden;
};

$('#story-script-save').onclick = () => saveScript($('#story-script-manual').value);

async function saveScript(text) {
  try {
    const r = await fetch(`/api/story/${storyRunId}/script`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    toast('剧本已确认');
    $('#story-script-hint').textContent = '剧本已确认，下一步：提取资产。';
    $('#story-extract').hidden = false;
    $('#story-shots-gen').hidden = false;
    pollStory();
  } catch (e) { toast('剧本保存失败: ' + e.message, 'err'); }
}

$('#story-extract').onclick = async () => {
  const r = await fetch(`/api/story/${storyRunId}/assets/extract?imgModel=${encodeURIComponent($('#story-img-model').value)}`, { method: 'POST' });
  const d = await r.json();
  if (!d.ok) { toast('启动失败: ' + (d.error || r.status), 'err'); return; }
  toast('资产提取已启动');
  $('#story-extract').textContent = '提取中…';
};

$('#story-asset-add-btn').onclick = () => { $('#story-asset-form').hidden = !$('#story-asset-form').hidden; };
$('#asset-form-submit').onclick = async () => {
  const name = $('#asset-form-name').value.trim();
  const desc = $('#asset-form-desc').value.trim();
  if (!name) { toast('请填资产名称', 'err'); return; }
  const r = await fetch(`/api/story/${storyRunId}/assets/manual`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, type: $('#asset-form-type').value, desc, model: $('#story-img-model').value }),
  });
  const d = await r.json();
  if (!d.ok) { toast('创建失败: ' + (d.error || r.status), 'err'); return; }
  toast('资产已创建，生图中');
  $('#story-asset-form').hidden = true;
  $('#asset-form-name').value = ''; $('#asset-form-desc').value = '';
  pollStory();
};
$('#story-voice-btn').onclick = () => $('#story-voice-file').click();
$('#story-voice-file').onchange = async () => {
  const f = $('#story-voice-file').files[0];
  if (!f) return;
  const ext = f.name.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3';
  const r = await fetch(`/api/story/${storyRunId}/assets/voice?ext=${ext}&name=${encodeURIComponent('音色-' + f.name.replace(/\.\w+$/, ''))}`, { method: 'POST', body: f });
  const d = await r.json();
  if (!d.ok) { toast('音色上传失败: ' + (d.error || r.status), 'err'); return; }
  toast('音色已加入资产库');
  $('#story-voice-file').value = '';
  pollStory();
};

$('#story-shots-gen').onclick = async () => {
  const btn = $('#story-shots-gen');
  btn.textContent = '生成中…';
  try {
    const r = await fetch(`/api/story/${storyRunId}/shots/generate`, { method: 'POST' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    toast(`已生成 ${d.shots.length} 个镜头，可编辑后出片`);
    pollStory();
  } catch (e) { toast('镜头生成失败: ' + e.message, 'err'); }
  btn.textContent = 'AI 生成镜头';
};

$('#btn-story-produce').onclick = async () => {
  const btn = $('#btn-story-produce');
  btn.disabled = true; btn.textContent = '提交中…';
  try {
    const videoModel = $('#story-video-model').value || '';
    const r = await fetch(`/api/story/${storyRunId}/produce?videoModel=${encodeURIComponent(videoModel)}`, { method: 'POST' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || r.status);
    toast('成片生成已启动');
    pollStory();
  } catch (e) { toast('启动失败: ' + e.message, 'err'); }
  btn.disabled = false; btn.textContent = '🎬 生成成片（平台视频引擎）';
};

async function saveShot(idx, patch) {
  const r = await fetch(`/api/story/${storyRunId}/shots`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idx, ...patch }) });
  const d = await r.json();
  if (!d.ok) toast('保存失败: ' + (d.error || r.status), 'err');
  else toast(`镜头 ${idx + 1} 已保存`);
}

let selectedShotIdx = null;

function renderStory(st) {
  renderStoryStepper(st);
  $('#story-info').innerHTML = `<b>${escapeHtml(st.title)}</b> · 阶段：${STORY_STAGE(st.stage)}${st.genStatus ? ' · ' + escapeHtml(st.genStatus) : ''}${st.error ? ' · ❌ ' + escapeHtml(st.error) : ''}`;
  $('#story-logs').innerHTML = (st.logs || []).slice(-12).map(l =>
    `<div class="log ${l.level}">${new Date(l.t).toLocaleTimeString()} ${escapeHtml(l.msg)}</div>`).join('');
  $('#story-logs').scrollTop = 1e9;

  if (st.script) {
    // 剧本正文可视化：左栏直接展示完整剧本
    const chat = $('#story-chat');
    if (!chat.dataset.scriptShown || chat.dataset.scriptShown !== String(st.script.length)) {
      chat.innerHTML = `<div class="chat-msg ai" style="white-space:pre-wrap">${escapeHtml(st.script)}</div>`;
      chat.dataset.scriptShown = String(st.script.length);
      chat.scrollTop = 0;
    }
    $('#story-script-hint').textContent = `剧本已确认（${st.script.length} 字）`;
    $('#story-extract').hidden = false;
    $('#story-shots-gen').hidden = false;
  }

  const chat = $('#story-chat');
  if (st.messages?.length && chat.children.length < st.messages.length) {
    chat.innerHTML = st.messages.map(m => `<div class="chat-msg ${m.role === 'user' ? 'user' : 'ai'}">${escapeHtml(m.content)}</div>`).join('');
    chat.scrollTop = 1e9;
    if (st.messages[st.messages.length - 1]?.role === 'assistant') $('#story-adopt').hidden = false;
  }

  renderStoryAssets(st);
  renderStoryShots(st);
  renderTimeline(st);

  if (st.finalFile) {
    $('#story-final-card').hidden = false;
    const url = `/api/story/${st.runId}/file`;
    $('#story-player').src = url;
    $('#story-dl').href = url;
  }
  if (st.stage === 'done' || st.stage === 'failed') loadStoryHistory();
}

function assetStatusText(a) {
  return { pending: '待处理', generating: '生图中', ready: '就绪', 'img-failed': '生图失败', 'create-failed': '创建失败' }[a.status] || a.status || '';
}

function renderStoryAssets(st) {
  const assets = st.assets || [];
  if (!assets.length) return;
  const selShot = selectedShotIdx !== null ? (st.shots || [])[selectedShotIdx] : null;
  const selRefs = (selShot && selShot.refs) || [];
  $('#story-assets').innerHTML = assets.map((a, i) => {
    if (a.type === 'VOICE') {
      return `<div class="lib-tile" style="cursor:default"><div class="tl-ph" style="height:66px">🎙 音色</div><div class="nm">${escapeHtml(a.name)}</div></div>`;
    }
    const img = a.imageUrl ? px(a.imageUrl) : '';
    const refed = selRefs.includes(i);
    return `<div class="lib-tile ${refed ? 'sel' : ''}" data-aidx="${i}" data-ready="${a.imageUrl ? 1 : 0}" title="${escAttr(a.desc || '')}">
      ${img ? `<img src="${escAttr(img)}" loading="lazy">` : '<div class="tl-ph" style="height:88px">生成中…</div>'}
      <div class="nm">${escapeHtml(a.name)} · ${assetStatusText(a)}</div>
    </div>`;
  }).join('');
  $$('#story-assets .lib-tile[data-aidx]').forEach(tile => {
    tile.onclick = () => {
      if (tile.dataset.ready !== '1') { toast('该资产生成中，暂不可引用', 'err'); return; }
      if (selectedShotIdx === null) { toast('请先在中栏点选一个镜头', 'err'); return; }
      const idx = Number(tile.dataset.aidx);
      const selShot = (st.shots || [])[selectedShotIdx];
      const cur = (selShot.refs || []);
      const next = cur.includes(idx) ? cur.filter(x => x !== idx) : [...cur, idx].slice(0, 4);
      saveShot(selectedShotIdx, { refs: next });
    };
  });
}

function renderStoryShots(st) {
  const shots = st.shots || [];
  if (!shots.length) return;
  $('#story-shots-card') && ($('#story-shots-card').hidden = false);
  $('#btn-story-produce').hidden = false;
  $('#story-shots-gen').hidden = false;
  const assets = st.assets || [];
  $('#story-shots').innerHTML = shots.map(s => {
    const refs = s.refs || [];
    const refTags = refs.map(i => assets[i] ? `<span class="ref-tag">${escapeHtml(assets[i].name)}</span>` : '').join('');
    return `<div class="shot-edit ${selectedShotIdx === s.idx ? 'editing' : ''}" data-idx="${s.idx}">
      <div class="shot-head">镜 ${s.idx + 1} · 场次${s.sceneNo} · ${s.duration}s · ${s.status || ''}</div>
      <div class="ref-tags">${refTags || '<span class="ref-tag" style="color:var(--faint)">未指定引用（出片时自动引用全部形象图）</span>'}</div>
      <textarea class="tall-auto" data-f="prompt" placeholder="画面提示词：景别+画面+动作+镜头运动">${escapeHtml(s.prompt || '')}</textarea>
      <div class="field-row">
        <input data-f="dialogue" placeholder="台词（英文/目标语言）" value="${escAttr(s.dialogue || '')}" style="flex:1">
        <label>秒数<input data-f="duration" type="number" min="3" max="12" value="${s.duration || 5}" style="width:70px"></label>
        <button class="btn-sm" data-save="${s.idx}">保存</button>
      </div>
    </div>`;
  }).join('');
  $$('#story-shots .shot-edit').forEach(card => {
    card.onclick = (e) => {
      if (e.target.closest('textarea,input,button')) return;
      selectedShotIdx = Number(card.dataset.idx);
      renderStoryShots(st);
      renderStoryAssets(st);
      renderTimeline(st);
    };
    const b = $('[data-save]', card);
    b.onclick = (e) => {
      e.stopPropagation();
      const get = (f) => $(`[data-f=${f}]`, card).value;
      saveShot(Number(card.dataset.idx), { prompt: get('prompt'), dialogue: get('dialogue'), duration: Number(get('duration')) });
    };
  });
}

function renderTimeline(st) {
  const shots = st.shots || [];
  const assets = st.assets || [];
  const total = shots.reduce((s, x) => s + (x.duration || 5), 0);
  $('#story-timeline-meta').textContent = shots.length ? `${shots.length} 镜 · 约 ${total}s` : '';
  $('#story-timeline').innerHTML = shots.map(s => {
    const refNames = (s.refs || []).map(i => assets[i]?.name).filter(Boolean).join('、');
    const vid = s.videoUrl ? `<video src="${escAttr(px(s.videoUrl))}" preload="metadata" muted></video>` : '<div class="tl-ph">未生成</div>';
    return `<div class="tl-block ${selectedShotIdx === s.idx ? 'sel' : ''}" data-idx="${s.idx}" style="flex-basis:${Math.max(90, (s.duration || 5) * 22)}px" title="${escAttr((s.prompt || '').slice(0, 120))}">
      ${vid}
      <div class="tl-label"><b>#${s.idx + 1}</b> ${s.duration}s ${refNames ? '· ' + escapeHtml(refNames) : ''}${s.dialogue ? ' · 有台词' : ''}</div>
    </div>`;
  }).join('') || '<div class="hint">确认剧本后点「AI 生成镜头」，拆出的分镜会显示在这里。</div>';
  $$('#story-timeline .tl-block').forEach(b => {
    b.onclick = () => {
      selectedShotIdx = Number(b.dataset.idx);
      renderStoryShots(st);
      renderStoryAssets(st);
      renderTimeline(st);
      const card = $(`#story-shots .shot-edit[data-idx="${selectedShotIdx}"]`);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  });
}

const STORY_STAGE = (s) => ({ script: '剧本创作', assets: '资产生成', shots: '镜头提示词', producing: '视频生成中', done: '✅ 完成', failed: '❌ 失败' }[s] || s);

async function loadStoryHistory() {
  const r = await fetch('/api/story');
  const d = await r.json();
  if (!d.ok) return;
  $('#story-history').innerHTML = d.items.map(i =>
    `<div class="hist-item ${i.stage === 'done' ? 'done' : i.stage === 'failed' ? 'failed' : ''}" data-id="${i.runId}">
      <b>${escapeHtml(i.title)}</b>
      <span>${STORY_STAGE(i.stage)}${i.shots ? ` · ${i.shots} 镜` : ''}</span>
      <span>${new Date(i.createdAt).toLocaleString()}</span>
      ${i.hasFinal ? '<span>有成片</span>' : ''}
    </div>`).join('') || '<div class="hint">暂无创作</div>';
  $$('#story-history .hist-item').forEach(el => el.onclick = () => startStoryPolling(el.dataset.id));
}

// ============ 启动 ============
window.addEventListener('load', () => {
  loadMeta();
  loadLibrary();
  loadHistory();
  loadRemakeHistory();
  const rid = location.hash.slice(1);
  if (rid && /^[a-z0-9]+$/i.test(rid)) startFilmPolling(rid);
});
