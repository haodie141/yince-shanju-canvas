// RH STORY 套壳网站服务端（零依赖，Node 18+）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { PipelineRun, RUNS_DIR, CONFIG } = require('./lib/pipeline');
const { RemakeRun, LANGS, haveFFmpeg } = require('./lib/remake');
const library = require('./lib/library');
const { StoryRun } = require('./lib/story');
const { isConfigured: llmConfigured } = require('./lib/llm');
const { RHClient } = require('./lib/rh');

const PORT = process.env.PORT || 3311;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp4': 'video/mp4' };

const client = new RHClient(CONFIG.apiKey);
const runs = new Map(); // runId -> PipelineRun（内存引用，保证后台协程状态及时落盘）
const remakeRuns = new Map(); // runId -> RemakeRun
const storyRuns = new Map(); // runId -> StoryRun

function loadStory(runId) {
  return storyRuns.get(runId) || (StoryRun.exists(runId) ? StoryRun.load(runId) : null);
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 5e6) reject(new Error('body too large')); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function readRawBody(req, capBytes = 220 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > capBytes) { reject(new Error('文件过大（上限 200MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ============ API 路由 ============
async function handleApi(req, res, u) {
  const p = u.pathname;

  // 能力/余额/画风/应用清单
  if (p === '/api/meta' && req.method === 'GET') {
    const [cap, bal, appsI, appsV, stylesR, arR, dsR] = await Promise.all([
      client.get('/capabilities'), client.get('/balance'),
      client.get('/catalog/apps?capability=IMAGE'), client.get('/catalog/apps?capability=VIDEO'),
      client.get('/catalog/styles?limit=100'),
      client.get('/catalog/aspect-ratios'),
      client.get('/catalog/director-styles').catch(() => ({ status: 404, data: null })),
    ]);
    const apps = (cap.status === 200 ? (cap.data?.data?.apps) : null) || CONFIG.apps;
    const balance = bal.status === 200 ? bal.data?.data : null;
    const pickApps = (r) => r.status === 200 ? ((r.data?.data?.items) || r.data?.data || [])
      .map(a => ({ appCode: a.appCode, name: a.name })) : [];
    const styles = stylesR.status === 200
      ? ((stylesR.data?.data?.items) || stylesR.data?.data || [])
        .map(s => ({ id: s.stylePresetId, name: s.name, preview: s.previewUrl || null }))
      : [];
    const aspects = arR.status === 200 ? ((arR.data?.data?.items) || arR.data?.data || []) : [];
    const directorStyles = dsR.status === 200 ? ((dsR.data?.data?.items) || dsR.data?.data || []) : [];
    // 影作（自有API）视频模型列表
    let sjModels = [];
    try {
      const sjResp = await fetch('https://api.shanju.media/v1/models', {
        headers: { Authorization: `Bearer ${CONFIG.shanju?.apiKey || ''}` },
      });
      const sjData = await sjResp.json().catch(() => null);
      sjModels = (sjData?.data || []).map(m => ({ id: m.id, name: m.name }));
    } catch { /* 影作未配置时忽略 */ }
    return json(res, 200, { ok: true, apps, balance, imgApps: pickApps(appsI), vidApps: pickApps(appsV), styles, aspects, directorStyles, llmReady: llmConfigured(), sjModels, videoProvider: CONFIG.videoProvider });
  }

  // 开放API 通用透传（前端直调资产/镜头/任务等管理接口）
  const mRh = p.match(/^\/api\/rh\/(.+)$/);
  if (mRh) {
    const method = req.method;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return json(res, 405, { ok: false, error: 'method not allowed' });
    let body;
    if (method !== 'GET' && method !== 'DELETE') {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    }
    let target = '/' + mRh[1] + (u.search || '');
    try {
      const r = await client.request(method, target, body);
      return json(res, r.status, r.data ?? { raw: null });
    } catch (e) {
      return json(res, 502, { ok: false, error: String(e.message) });
    }
  }

  // 通用文件上传（图片/音频/视频 → fileId）
  if (p === '/api/upload' && req.method === 'POST') {
    const purpose = (u.searchParams.get('purpose') || 'IMAGE').toUpperCase();
    const ext = (u.searchParams.get('ext') || 'png').replace(/[^\w.]/g, '').slice(0, 6) || 'bin';
    const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4' };
    const buf = await readRawBody(req, 60 * 1024 * 1024);
    if (!buf.length) return json(res, 422, { ok: false, error: '文件内容为空' });
    const r = await client.uploadBuffer(purpose, `upload.${ext}`, MIME[ext] || 'application/octet-stream', buf);
    if (r.status !== 200 || !r.data?.data?.fileId) return json(res, r.status, { ok: false, error: JSON.stringify(r.data) });
    return json(res, 200, { ok: true, fileId: r.data.data.fileId });
  }

  // 发起一键成片
  if (p === '/api/generate' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    if (!body.script || !body.script.trim()) return json(res, 422, { ok: false, error: '剧本内容不能为空' });
    if (body.script.length > 200000) return json(res, 422, { ok: false, error: '剧本超长（上限20万字符）' });
    const runId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const run = new PipelineRun(runId, {
      script: body.script,
      title: (body.title || '未命名短剧').slice(0, 255),
      aspect: ['9:16', '16:9', '1:1', '4:3', '3:4'].includes(body.aspect) ? body.aspect : '9:16',
      style: body.style || null,
      maxShots: Math.max(0, Math.min(200, Number(body.maxShots) || 0)),
      apps: (body.apps && typeof body.apps === 'object') ? {
        assetImage: String(body.apps.assetImage || '').trim() || undefined,
        shotImage: String(body.apps.shotImage || '').trim() || undefined,
        video: String(body.apps.video || '').trim() || undefined,
      } : undefined,
    });
    runs.set(runId, run);
    run.run(); // 后台执行
    return json(res, 200, { ok: true, runId });
  }

  // 查询进度
  const mStatus = p.match(/^\/api\/runs\/([\w-]+)$/);
  if (mStatus && req.method === 'GET') {
    const run = runs.get(mStatus[1]) || (PipelineRun.exists(mStatus[1]) ? PipelineRun.load(mStatus[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    return json(res, 200, { ok: true, state: run.state });
  }

  // ===== 创作工作流（对话→剧本→资产→提示词→视频） =====
  if (p === '/api/story' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    const runId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const run = new StoryRun(runId, { title: body.title, aspect: body.aspect });
    storyRuns.set(runId, run);
    return json(res, 200, { ok: true, runId, llmReady: run.state.llmReady });
  }

  if (p === '/api/story' && req.method === 'GET') {
    const dirs = fs.readdirSync(RUNS_DIR).filter(f => f.startsWith('story_')).sort().reverse().slice(0, 30);
    const items = dirs.map((d) => {
      try {
        const st = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, d, 'state.json'), 'utf-8'));
        return { runId: st.runId, title: st.title, stage: st.stage, createdAt: st.createdAt, shots: (st.shots || []).length, hasFinal: !!st.finalFile };
      } catch { return null; }
    }).filter(Boolean);
    return json(res, 200, { ok: true, items });
  }

  const storyGet = p.match(/^\/api\/story\/([\w-]+)$/);
  if (storyGet && req.method === 'GET') {
    const run = loadStory(storyGet[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    return json(res, 200, { ok: true, state: run.state });
  }

  const storyFile = p.match(/^\/api\/story\/([\w-]+)\/file$/);
  if (storyFile && req.method === 'GET') {
    const run = loadStory(storyFile[1]);
    if (!run || !run.state.finalFile) { res.writeHead(404); return res.end('Not Found'); }
    const fp = path.join(run.dirPath(), run.state.finalFile);
    if (!fs.existsSync(fp)) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': fs.statSync(fp).size });
    fs.createReadStream(fp).pipe(res);
    return;
  }

  const storyChat = p.match(/^\/api\/story\/([\w-]+)\/chat$/);
  if (storyChat && req.method === 'POST') {
    const run = loadStory(storyChat[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      const reply = await run.chat(body.text || '');
      return json(res, 200, { ok: true, reply });
    } catch (e) {
      return json(res, e.code === 'LLM_NOT_CONFIGURED' ? 400 : 500, { ok: false, error: String(e.message), code: e.code || null });
    }
  }

  const storyScript = p.match(/^\/api\/story\/([\w-]+)\/script$/);
  if (storyScript && req.method === 'POST') {
    const run = loadStory(storyScript[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      run.setScript(body.text || '');
      await run.ensureProject();
      return json(res, 200, { ok: true });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const storyExtract = p.match(/^\/api\/story\/([\w-]+)\/assets\/extract$/);
  if (storyExtract && req.method === 'POST') {
    const run = loadStory(storyExtract[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    run.state.assets = run.state.assets.filter(a => a.type === 'VOICE'); // 保留已传音色
    run.state.stage = 'assets';
    run.state.imgModel = u.searchParams.get('imgModel') || run.state.imgModel;
    run.save();
    run.extractAssets().catch(e => run.fail(e));
    return json(res, 200, { ok: true });
  }

  const storyAssetManual = p.match(/^\/api\/story\/([\w-]+)\/assets\/manual$/);
  if (storyAssetManual && req.method === 'POST') {
    const run = loadStory(storyAssetManual[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      await run.ensureProject();
      run.state.imgModel = body.model || run.state.imgModel;
      const asset = await run.addManualAsset(body.name, body.type, body.desc, body.model);
      return json(res, 200, { ok: true, asset });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const storyVoice = p.match(/^\/api\/story\/([\w-]+)\/assets\/voice$/);
  if (storyVoice && req.method === 'POST') {
    const run = loadStory(storyVoice[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const buf = await readRawBody(req, 50 * 1024 * 1024);
    if (!buf.length) return json(res, 422, { ok: false, error: '音频内容为空' });
    const ext = (u.searchParams.get('ext') || 'mp3').replace(/[^\w]/g, '');
    try {
      await run.ensureProject();
      const asset = await run.addVoice(u.searchParams.get('name') || '音色参考', `voice.${ext}`, ext === 'wav' ? 'audio/wav' : 'audio/mpeg', buf);
      return json(res, 200, { ok: true, asset });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const storyShots = p.match(/^\/api\/story\/([\w-]+)\/shots\/generate$/);
  if (storyShots && req.method === 'POST') {
    const run = loadStory(storyShots[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    try {
      const shots = await run.generateShots();
      return json(res, 200, { ok: true, shots });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const storyShotPatch = p.match(/^\/api\/story\/([\w-]+)\/shots$/);
  if (storyShotPatch && req.method === 'PATCH') {
    const run = loadStory(storyShotPatch[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      const s = run.updateShot(Number(body.idx), body);
      return json(res, 200, { ok: true, shot: s });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const storyProduce = p.match(/^\/api\/story\/([\w-]+)\/produce$/);
  if (storyProduce && req.method === 'POST') {
    const run = loadStory(storyProduce[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    if (!run.state.shots.length) return json(res, 422, { ok: false, error: '请先生成镜头提示词' });
    let upto = 0, videoModel = '';
    try { const b = await readBody(req); if (b) { upto = Number(JSON.parse(b).upto) || 0; } } catch { /* 无 body */ }
    videoModel = u.searchParams.get('videoModel') || '';
    if (videoModel) { run.state.videoModel = videoModel; run.save(); }
    run.state.error = null;
    run.save();
    run.produce(upto).catch(e => run.fail(e));
    return json(res, 200, { ok: true });
  }

  // ===== 一句话一键成片 =====
  const storyIdea = p.match(/^\/api\/story\/([\w-]+)\/idea$/);
  if (storyIdea && req.method === 'POST') {
    const run = loadStory(storyIdea[1]);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    let body = {};
    try { body = JSON.parse(await readBody(req)) || {}; } catch { /* 允许空 body */ }
    const idea = body.idea || u.searchParams.get('idea') || '';
    if (!idea.trim()) return json(res, 422, { ok: false, error: '请输入创意' });
    run.state.idea = String(idea).slice(0, 5000);
    run.state.imgModel = body.imgModel || u.searchParams.get('imgModel') || run.state.imgModel;
    if (body.dialogueLang || u.searchParams.get('dialogueLang')) run.state.dialogueLang = body.dialogueLang || u.searchParams.get('dialogueLang');
    run.state.styleId = body.styleId || u.searchParams.get('styleId') || null;
    run.state.title = body.title || u.searchParams.get('title') || run.state.title;
    run.save();
    // 全自动接力：平台AI剧本→资产→分镜→视频→成片
    run.autoRun(Number(body.upto || u.searchParams.get('upto')) || 0).catch(e => { /* autoRun 内部已 fail() */ });
    return json(res, 200, { ok: true });
  }

  // ===== 参考素材库 =====
  if (p === '/api/library' && req.method === 'GET') return json(res, 200, { ok: true, ...library.list() });

  const mLibGen = p.match(/^\/api\/library\/cast$/);
  if (mLibGen && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    try {
      const entry = await library.generateCast((body.name || '人物参考').slice(0, 60), (body.prompt || '').slice(0, 5000));
      return json(res, 200, { ok: true, entry });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const mLibUp = p.match(/^\/api\/library\/cast-upload$/);
  if (mLibUp && req.method === 'POST') {
    const buf = await readRawBody(req, 15 * 1024 * 1024);
    const ext = (u.searchParams.get('ext') || 'png').replace(/[^\w]/g, '');
    try {
      const entry = await library.addCastFromUpload(u.searchParams.get('name') || '', `cast.${ext}`, ext === 'png' ? 'image/png' : 'image/jpeg', buf);
      return json(res, 200, { ok: true, entry });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  const mLibDel = p.match(/^\/api\/library\/cast\/([\w-]+)$/);
  if (mLibDel && req.method === 'DELETE') {
    library.removeCast(mLibDel[1]);
    return json(res, 200, { ok: true });
  }

  // ===== 转会模式 =====
  // 创建转会任务（原始视频二进制上传）
  const mRemakeCreate = p.match(/^\/api\/remake$/);
  if (mRemakeCreate && req.method === 'POST') {
    const ff = haveFFmpeg();
    if (!ff.ok) return json(res, 500, { ok: false, error: `服务器缺少 ${ff.missing}，请安装 FFmpeg 并加入 PATH` });
    const buf = await readRawBody(req);
    if (!buf.length) return json(res, 422, { ok: false, error: '视频内容为空' });
    const q = u.searchParams;
    const runId = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let run;
    try {
      run = new RemakeRun(runId, {
        title: q.get('title') || '转会成片',
        lang: q.get('lang') || 'en',
        castWestern: q.get('castWestern') !== 'false',
        sliceSec: q.get('sliceSec') || 5,
        maxSegments: q.get('maxSegments') || 0,
        appCode: q.get('appCode') || undefined,
        customPrompt: q.get('customPrompt') || undefined,
        autoCast: q.get('autoCast') === 'true',
      });
      fs.writeFileSync(run.inputPath(), buf);
      run.acceptInput();
    } catch (e) {
      return json(res, 500, { ok: false, error: String(e.message) });
    }
    remakeRuns.set(runId, run);
    const est = run.state.totalPlanned;
    return json(res, 200, { ok: true, runId, duration: run.state.inputDuration, plannedSegments: run.state.segments.length || undefined, totalSegments: est, note: est > (run.state.maxSegments || Infinity) ? '已按段数上限截取' : undefined });
  }

  // 人物参考：AI 生成
  const mCastGen = p.match(/^\/api\/remakes\/([\w-]+)\/cast$/);
  if (mCastGen && req.method === 'POST') {
    const run = remakeRuns.get(mCastGen[1]) || (RemakeRun.exists(mCastGen[1]) ? RemakeRun.load(mCastGen[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      const item = await run.addCastGenerated((body.name || '').slice(0, 60), (body.prompt || '').slice(0, 5000));
      return json(res, 200, { ok: true, item });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  // 人物参考：上传图片
  const mCastUp = p.match(/^\/api\/remakes\/([\w-]+)\/cast-upload$/);
  if (mCastUp && req.method === 'POST') {
    const run = remakeRuns.get(mCastUp[1]) || (RemakeRun.exists(mCastUp[1]) ? RemakeRun.load(mCastUp[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const buf = await readRawBody(req, 15 * 1024 * 1024);
    if (!buf.length) return json(res, 422, { ok: false, error: '图片内容为空' });
    const ext = (u.searchParams.get('ext') || 'png').replace(/[^\w]/g, '');
    try {
      const item = await run.addCastUploaded(u.searchParams.get('name') || '', `cast.${ext}`, ext === 'png' ? 'image/png' : 'image/jpeg', buf);
      return json(res, 200, { ok: true, item });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  // 音色参考（自动裁剪到 ≤13 秒）
  const mRemakeVoice = p.match(/^\/api\/remakes\/([\w-]+)\/voice$/);
  if (mRemakeVoice && req.method === 'POST') {
    const run = remakeRuns.get(mRemakeVoice[1]) || (RemakeRun.exists(mRemakeVoice[1]) ? RemakeRun.load(mRemakeVoice[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const buf = await readRawBody(req, 50 * 1024 * 1024);
    if (!buf.length) return json(res, 422, { ok: false, error: '音频内容为空' });
    const ext = (u.searchParams.get('ext') || 'mp3').replace(/[^\w]/g, '');
    try {
      const voice = await run.setVoice(`voice.${ext}`, ext === 'wav' ? 'audio/wav' : 'audio/mpeg', buf);
      return json(res, 200, { ok: true, voice });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  // 设置分段台词（提交前调用）
  const mRemakeDlg = p.match(/^\/api\/remakes\/([\w-]+)\/dialogue$/);
  if (mRemakeDlg && req.method === 'POST') {
    const run = remakeRuns.get(mRemakeDlg[1]) || (RemakeRun.exists(mRemakeDlg[1]) ? RemakeRun.load(mRemakeDlg[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    const body = JSON.parse(await readBody(req));
    try {
      const items = Array.isArray(body.items) ? body.items : [];
      for (const it of items) run.setDialogue(Number(it.idx), String(it.text || ''));
      return json(res, 200, { ok: true, count: items.length });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  }

  // 启动转会流水线
  const mRemakeStart = p.match(/^\/api\/remakes\/([\w-]+)\/start$/);
  if (mRemakeStart && req.method === 'POST') {
    const run = remakeRuns.get(mRemakeStart[1]) || (RemakeRun.exists(mRemakeStart[1]) ? RemakeRun.load(mRemakeStart[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    if (!['ready', 'failed'].includes(run.state.stage)) return json(res, 409, { ok: false, error: `当前状态 ${run.state.stage} 不可启动` });
    try {
      const castIds = (u.searchParams.get('castIds') || '').split(',').filter(Boolean).slice(0, 4);
      if (castIds.length) {
        const lib = library.list();
        const picks = lib.cast.filter(c => castIds.includes(c.id)).slice(0, 4);
        run.state.cast.push(...picks.map(c => ({ name: c.name, source: c.fileId ? 'uploaded' : 'generated', fileId: c.fileId, url: c.url, status: 'ready' })));
        run.log(`使用所选人物参考：${run.state.cast.map(c => c.name).join('、')}`);
        run.save();
      } else if (run.state.autoCast && !run.state.cast.length && !run.state.customPrompt) {
        const picks = await library.autoMatchCast(2);
        run.state.cast.push(...picks.map(c => ({ name: c.name, source: c.fileId ? 'uploaded' : 'generated', fileId: c.fileId, url: c.url, status: 'ready' })));
        run.log(`自动匹配人物参考：${run.state.cast.map(c => c.name).join('、')}`);
        run.save();
      }
    } catch (e) { return json(res, 500, { ok: false, error: '自动匹配失败: ' + String(e.message) }); }
    remakeRuns.set(run.id, run);
    run.run();
    return json(res, 200, { ok: true });
  }

  // 转会任务状态
  const mRemakeStatus = p.match(/^\/api\/remakes\/([\w-]+)$/);
  if (mRemakeStatus && req.method === 'GET') {
    const run = remakeRuns.get(mRemakeStatus[1]) || (RemakeRun.exists(mRemakeStatus[1]) ? RemakeRun.load(mRemakeStatus[1]) : null);
    if (!run) return json(res, 404, { ok: false, error: '任务不存在' });
    return json(res, 200, { ok: true, state: run.state });
  }

  // 转会任务列表
  if (p === '/api/remakes' && req.method === 'GET') {
    const dirs = fs.readdirSync(RUNS_DIR).filter(f => f.startsWith('remake_')).sort().reverse().slice(0, 30);
    const items = dirs.map((d) => {
      try {
        const st = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, d, 'state.json'), 'utf-8'));
        return { runId: st.runId, title: st.title, stage: st.stage, lang: st.lang, createdAt: st.createdAt, segments: (st.segments || []).length, hasFinal: !!st.finalFile };
      } catch { return null; }
    }).filter(Boolean);
    return json(res, 200, { ok: true, items });
  }

  // 转会成片文件
  const mRemakeFile = p.match(/^\/api\/remakes\/([\w-]+)\/file$/);
  if (mRemakeFile && req.method === 'GET') {
    const run = RemakeRun.load(mRemakeFile[1]);
    if (!run || !run.state.finalFile) { res.writeHead(404); return res.end('Not Found'); }
    const fp = path.join(run.dir, run.state.finalFile);
    if (!fs.existsSync(fp)) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': fs.statSync(fp).size });
    fs.createReadStream(fp).pipe(res);
    return;
  }

  // 断点续跑（失败/中断后从上次阶段继续，已完成的阶段不重复计费）
  const mResume = p.match(/^\/api\/runs\/([\w-]+)\/resume$/);
  if (mResume && req.method === 'POST') {
    if (!PipelineRun.exists(mResume[1])) return json(res, 404, { ok: false, error: '任务不存在' });
    const run = PipelineRun.resume(mResume[1]);
    runs.set(run.id, run);
    run.run();
    return json(res, 200, { ok: true, runId: run.id });
  }

  // 项目列表（最近运行）
  if (p === '/api/runs' && req.method === 'GET') {
    const files = fs.readdirSync(RUNS_DIR).filter(f => f.endsWith('.json')).sort().reverse().slice(0, 30);
    const items = files.map((f) => {
      try {
        const st = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, f), 'utf-8'));
        return { runId: st.runId, title: st.title, stage: st.stage, createdAt: st.createdAt, episodeCount: st.episodeCount, shotCount: (st.shots || []).length };
      } catch { return null; }
    }).filter(Boolean);
    return json(res, 200, { ok: true, items });
  }

  // 媒体代理（绕过跨域/防盗链）
  if (p === '/api/proxy' && req.method === 'GET') {
    const target = u.searchParams.get('url');
    if (!target || !/^https?:\/\//.test(target)) return json(res, 422, { ok: false, error: 'invalid url' });
    try {
      const resp = await fetch(target);
      res.writeHead(resp.status, { 'Content-Type': resp.headers.get('content-type') || 'application/octet-stream' });
      const buf = Buffer.from(await resp.arrayBuffer());
      res.end(buf);
    } catch (e) {
      json(res, 502, { ok: false, error: String(e.message) });
    }
    return;
  }

  return json(res, 404, { ok: false, error: 'not found' });
}

// ============ 静态文件 ============
function serveStatic(req, res, u) {
  let fp = u.pathname === '/' ? '/index.html' : u.pathname;
  fp = path.join(PUBLIC, fp.replace(/\.\./g, ''));
  if (!fs.existsSync(fp)) { res.writeHead(404); return res.end('Not Found'); }
  const ext = path.extname(fp).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (u.pathname.startsWith('/api/')) await handleApi(req, res, u);
    else serveStatic(req, res, u);
  } catch (e) {
    json(res, 500, { ok: false, error: String(e.message) });
  }
});

server.listen(PORT, () => console.log(`RH STORY 套壳站已启动: http://localhost:${PORT}`));
