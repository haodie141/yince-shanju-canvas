// 一键成片流水线状态机（网站后端核心）
// 阶段: import → assets(提资产) → asset_images → storyboard → shots(列表) → shot_images → videos → film
const fs = require('fs');
const path = require('path');
const { RHClient } = require('./rh');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));
const RUNS_DIR = path.join(__dirname, '..', 'runs');
if (!fs.existsSync(RUNS_DIR)) fs.mkdirSync(RUNS_DIR, { recursive: true });

const APPS = CONFIG.apps;

class PipelineRun {
  constructor(runId, opts) {
    this.id = runId;
    this.filePath = path.join(RUNS_DIR, `${runId}.json`);
    this.apps = { ...APPS, ...(opts.apps || {}) }; // 每次运行可覆盖生图/生视频应用
    this.state = {
      runId,
      createdAt: new Date().toISOString(),
      title: opts.title || '未命名短剧',
      script: opts.script,
      aspect: opts.aspect || '9:16',
      style: opts.style || null,
      maxShots: opts.maxShots || 0,
      stage: 'import',
      stages: {},
      assets: [],
      scenes: [],
      shots: [],
      film: null,
      error: null,
      logs: [],
    };
    this.client = new RHClient(CONFIG.apiKey);
    this.save();
  }

  static exists(runId) { return fs.existsSync(path.join(RUNS_DIR, `${runId}.json`)); }

  /** 断点续跑：加载失败/中断的运行，清掉未完成阶段的任务号后重新执行 */
  static resume(runId) {
    const run = PipelineRun.load(runId);
    for (const [name, s] of Object.entries(run.state.stages)) {
      if (!s || s.status === 'done' || name === 'import') continue;
      if (s.taskId) { s.taskId = null; s.needResubmit = true; }
      if (s.taskMap) s.taskMap = null;
    }
    run.state.error = null;
    run.log('手动触发断点续跑');
    run.save();
    return run;
  }

  static load(runId) {
    const p = path.join(RUNS_DIR, `${runId}.json`);
    const st = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const run = Object.create(PipelineRun.prototype);
    run.id = st.runId;
    run.filePath = p;
    run.state = st;
    run.client = new RHClient(CONFIG.apiKey);
    return run;
  }

  save() { fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 1), 'utf-8'); }

  log(msg, level = 'info') {
    this.state.logs.push({ t: Date.now(), level, msg });
    if (this.state.logs.length > 400) this.state.logs = this.state.logs.slice(-300);
    this.save();
    console.log(`[run ${this.id}] ${msg}`);
  }

  setStage(name, patch = {}) {
    const s = this.state.stages[name] || (this.state.stages[name] = {});
    Object.assign(s, patch);
    s.status = s.status || 'running';
    this.state.stage = name;
    this.save();
  }

  finishStage(name, patch = {}) {
    const s = this.state.stages[name] || (this.state.stages[name] = {});
    Object.assign(s, { status: 'done' }, patch);
    this.save();
  }

  fail(err) {
    const cur = this.state.stage;
    if (cur !== 'failed' && cur !== 'done') {
      const s = this.state.stages[cur];
      if (s && s.status === 'running') s.status = 'failed';
    }
    this.state.error = String(err.message || err);
    this.state.stage = 'failed';
    this.log(this.state.error, 'error');
    this.save();
  }

  isTerminal() {
    return ['done', 'failed'].includes(this.state.stage);
  }

  /** 异步执行全流程 */
  async run() {
    try { await this._run(); }
    catch (e) { this.fail(e); }
  }

  async _run() {
    const c = this.client;
    // ===== S1 一键导入（建项目+自动分集） =====
    this.setStage('import', {});
    const idem = `web-${this.id}`;
    if (!this.state.stages.import.taskId) {
      const { status: code, data } = await c.post('/project-imports', {
        scriptContent: this.state.script,
        aspectRatio: this.state.aspect,
        stylePresetId: this.state.style || undefined,
        title: this.state.title,
      }, idem);
      if (code !== 200) throw new Error(`一键导入提交失败 HTTP ${code}: ${JSON.stringify(data)}`);
      this.state.stages.import.taskId = data.data.taskId;
      this.save();
    }
    {
      const r = await c.waitTask(this.state.stages.import.taskId, { label: '导入', onPoll: (s) => { this.state.stages.import.taskStatus = s; this.save(); } });
      if (r.status !== 'SUCCEEDED') throw new Error(`导入任务 ${r.status}: ${JSON.stringify(r.data)}`);
      const res = r.data.result || {};
      this.state.projectId = res.projectId;
      this.state.episodeId = res.episodeId;
      this.state.episodeCount = res.episodeCount;
      this.finishStage('import', { cost: r.data.cost });
      this.log(`导入完成: 项目 ${res.projectId} 第1集 ${res.episodeId}（共${res.episodeCount}集）`);
    }

    const epId = this.state.episodeId;

    // ===== S2 提取资产（拆场次+资产；服务端偶发/平台故障自动重试） =====
    this.setStage('assets', {});
    {
      const stA = this.state.stages.assets;
      const maxAttempts = 3;
      let r = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (!stA.taskId || stA.needResubmit) {
          const { status: code, data } = await c.post(`/episodes/${epId}/asset-extractions`, {});
          if (code !== 200) throw new Error(`提资产提交失败 HTTP ${code}: ${JSON.stringify(data)}`);
          stA.taskId = data.data.taskId;
          stA.needResubmit = false;
          stA.attempt = attempt;
          this.save();
          this.log(`提资产任务 ${stA.taskId}（第${attempt}次尝试）`);
        }
        r = await c.waitTask(stA.taskId, { label: '提资产', pollMs: 5000, maxMs: 900000, onPoll: (s) => { stA.taskStatus = s; this.save(); } });
        if (r.status === 'SUCCEEDED') break;
        if (r.status === 'FAILED' && attempt < maxAttempts) {
          this.log(`提资产失败（${(r.data && r.data.error && r.data.error.message) || r.status}），自动重试 ${attempt}/${maxAttempts - 1}`, 'warn');
          stA.taskId = null;
          stA.needResubmit = true;
          this.save();
          await new Promise(res => setTimeout(res, 5000));
          continue;
        }
        throw new Error(`提资产任务 ${r.status}: ${JSON.stringify(r.data)}`);
      }
      this.finishStage('assets', { cost: r.data.cost });
      this.log('资产提取完成');
    }

    // ===== S3 资产列表 + 生形象图 =====
    this.setStage('asset_images', {});
    {
      const assets = [];
      let cursor = null;
      for (;;) {
        const q = `/episodes/${epId}/assets?limit=100${cursor ? `&cursor=${cursor}` : ''}`;
        const { status: code, data } = await c.get(q);
        if (code !== 200) throw new Error(`资产列表失败 HTTP ${code}: ${JSON.stringify(data)}`);
        assets.push(...(data.data.items || []));
        cursor = data.data.nextCursor;
        if (!cursor) break;
      }
      this.state.assets = assets;
      this.log(`资产: ${assets.map(a => a.name).join('、')}`);
      // 并发提交资产生图
      const taskMap = {};
      for (const a of assets) {
        const { status: code, data } = await c.post(`/assets/${a.assetId}/image-generations`, {
          appCode: this.apps.assetImage, aspectRatio: '3:4',
        }, `asset-img-${a.assetId}`);
        if (code === 200) taskMap[data.data.taskId] = a.name;
        else this.log(`资产生图提交失败 ${a.name}: ${JSON.stringify(data)}`, 'warn');
      }
      this.state.stages.asset_images.taskMap = taskMap;
      this.save();
      const res = await c.waitTasksAll(Object.keys(taskMap), {
        label: '资产生图',
        onPoll: (tid, s, left) => { this.state.stages.asset_images.taskStatus = { running: left, done: Object.keys(taskMap).length - left }; this.save(); },
      });
      const fails = Object.entries(res).filter(([, v]) => v.status !== 'SUCCEEDED');
      if (fails.length) throw new Error(`资产生图失败: ${fails.map(([t, v]) => `${t}:${v.status}`).join(',')}`);
      // 刷新资产拿图片地址
      await this.refreshAssets(epId);
      this.finishStage('asset_images');
      this.log('资产生图完成');
    }

    // ===== S4 分镜生成 =====
    this.setStage('storyboard', {});
    if (!this.state.stages.storyboard.taskId) {
      const { status: code, data } = await c.post(`/episodes/${epId}/storyboards`, {});
      if (code !== 200) throw new Error(`分镜提交失败 HTTP ${code}: ${JSON.stringify(data)}`);
      this.state.stages.storyboard.taskId = data.data.taskId;
      this.save();
    }
    {
      const r = await c.waitTask(this.state.stages.storyboard.taskId, { label: '分镜', maxMs: 1800000, onPoll: (s) => { this.state.stages.storyboard.taskStatus = s; this.save(); } });
      if (r.status !== 'SUCCEEDED') throw new Error(`分镜任务 ${r.status}: ${JSON.stringify(r.data)}`);
      this.finishStage('storyboard', { cost: r.data.cost });
      this.log('分镜生成完成');
    }

    // ===== S5 镜头列表 =====
    this.setStage('shots', {});
    {
      const shots = [];
      let cursor = null;
      for (;;) {
        const q = `/episodes/${epId}/shots?limit=100${cursor ? `&cursor=${cursor}` : ''}`;
        const { status: code, data } = await c.get(q);
        if (code !== 200) throw new Error(`镜头列表失败 HTTP ${code}: ${JSON.stringify(data)}`);
        shots.push(...(data.data.items || []));
        cursor = data.data.nextCursor;
        if (!cursor) break;
      }
      this.state.shots = shots;
      this.state.scenes = [...new Set(shots.map(s => s.sceneIndex))];
      this.finishStage('shots');
      this.log(`共 ${shots.length} 个镜头 / ${this.state.scenes.length} 个场次`);
    }

    const selShots = this.state.maxShots > 0 ? this.state.shots.slice(0, this.state.maxShots) : this.state.shots;
    const selIds = selShots.map(s => s.shotId);

    // ===== S6 镜头生图 =====
    this.setStage('shot_images', {});
    if (!this.state.stages.shot_images.taskMap) {
      const { status: code, data } = await c.post(`/episodes/${epId}/shot-image-generations`, {
        appCode: this.apps.shotImage, shotIds: selIds,
      });
      if (code !== 200) throw new Error(`批量镜头生图失败 HTTP ${code}: ${JSON.stringify(data)}`);
      this.state.stages.shot_images.taskMap = Object.fromEntries((data.data.taskIds || []).map(t => [t, 1]));
      this.state.stages.shot_images.skipped = data.data.skipped || [];
      this.save();
      this.log(`镜头生图: 提交 ${this.state.stages.shot_images.taskMap ? Object.keys(this.state.stages.shot_images.taskMap).length : 0} 个，跳过 ${(data.data.skipped || []).length} 个`);
    }
    {
      const tids = Object.keys(this.state.stages.shot_images.taskMap || {});
      const res = await c.waitTasksAll(tids, { label: '镜头生图', onPoll: (tid, s, left) => { this.state.stages.shot_images.taskStatus = { running: left }; this.save(); } });
      const fails = Object.entries(res).filter(([, v]) => v.status !== 'SUCCEEDED');
      if (fails.length) throw new Error(`镜头生图失败: ${fails.map(([t, v]) => `${t}:${v.status}`).join(',')}`);
      await this.refreshShots(epId);
      this.finishStage('shot_images');
      this.log('镜头生图完成');
    }

    // ===== S7 镜头生视频 =====
    this.setStage('videos', {});
    if (!this.state.stages.videos.taskMap) {
      const { status: code, data } = await c.post(`/episodes/${epId}/shot-video-generations`, {
        appCode: this.apps.video, shotIds: selIds,
      });
      if (code !== 200) throw new Error(`批量生视频失败 HTTP ${code}: ${JSON.stringify(data)}`);
      this.state.stages.videos.taskMap = Object.fromEntries((data.data.taskIds || []).map(t => [t, 1]));
      this.state.stages.videos.skipped = data.data.skipped || [];
      this.save();
      this.log(`生视频: 提交 ${Object.keys(this.state.stages.videos.taskMap || {}).length} 个`);
    }
    {
      const tids = Object.keys(this.state.stages.videos.taskMap || {});
      const res = await c.waitTasksAll(tids, { pollMs: 12000, label: '镜头视频', onPoll: (tid, s, left) => { this.state.stages.videos.taskStatus = { running: left }; this.save(); } });
      const fails = Object.entries(res).filter(([, v]) => v.status !== 'SUCCEEDED');
      if (fails.length) throw new Error(`镜头生视频失败: ${fails.map(([t, v]) => `${t}:${v.status}`).join(',')}`);
      await this.refreshShots(epId);
      this.finishStage('videos');
      this.log('镜头视频完成');
    }

    // ===== S8 导出成片 =====
    this.setStage('film', {});
    if (!this.state.stages.film.taskId) {
      const { status: code, data } = await c.post(`/episodes/${epId}/films`, {}, `film-${this.id}-${Date.now()}`);
      if (code !== 200) throw new Error(`导出提交失败 HTTP ${code}: ${JSON.stringify(data)}`);
      this.state.stages.film.taskId = data.data.taskId;
      this.save();
    }
    {
      const r = await c.waitTask(this.state.stages.film.taskId, { label: '成片', maxMs: 1800000, onPoll: (s) => { this.state.stages.film.taskStatus = s; this.save(); } });
      if (r.status !== 'SUCCEEDED') throw new Error(`导出任务 ${r.status}: ${JSON.stringify(r.data)}`);
      const { status: code, data } = await c.get(`/episodes/${epId}/films`);
      const films = (data.data && data.data.items) || data.data || [];
      const f0 = films[0];
      if (!f0) throw new Error('成片列表为空');
      const u = await c.get(`/files/${f0.fileId}/url`);
      this.state.film = { fileId: f0.fileId, url: u?.data?.data?.url, filmUrl: f0.videoUrl || f0.filmUrl };
      this.finishStage('film');
      this.state.stage = 'done';
      this.log('成片导出完成');
      this.save();
    }
  }

  async refreshAssets(epId) {
    const assets = [];
    let cursor = null;
    for (;;) {
      const q = `/episodes/${epId}/assets?limit=100${cursor ? `&cursor=${cursor}` : ''}`;
      const { status: code, data } = await this.client.get(q);
      if (code !== 200) return;
      assets.push(...(data.data.items || []));
      cursor = data.data.nextCursor;
      if (!cursor) break;
    }
    this.state.assets = assets;
    this.save();
  }

  async refreshShots(epId) {
    const shots = [];
    let cursor = null;
    for (;;) {
      const q = `/episodes/${epId}/shots?limit=100${cursor ? `&cursor=${cursor}` : ''}`;
      const { status: code, data } = await this.client.get(q);
      if (code !== 200) return;
      shots.push(...(data.data.items || []));
      cursor = data.data.nextCursor;
      if (!cursor) break;
    }
    this.state.shots = shots;
    this.save();
  }
}

module.exports = { PipelineRun, RUNS_DIR, CONFIG };
