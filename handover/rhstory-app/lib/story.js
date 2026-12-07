// 创作工作流：对话生成剧本 → 资产库（角色/道具/音色）→ 视频提示词 → 视频生成（平台素材模式，可切换引擎）→ 拼接成片
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { RHClient, BASE } = require('./rh');
const { chat, extractJson, isConfigured, LLMNotConfiguredError } = require('./llm');
const shanju = require('./shanju');
const ark = require('./ark');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));
const RUNS_DIR = path.join(__dirname, '..', 'runs');
if (!fs.existsSync(RUNS_DIR)) fs.mkdirSync(RUNS_DIR, { recursive: true });

const IMG_APP = () => CONFIG.apps.assetImage; // 资产形象图 T2I
const VID_APP = () => {
  // 硬性禁用 SEEDANCE（用户指定只用 MiniMax H3 RH Enhanced，SEEDANCE 消耗积分）
  const app = CONFIG.apps.video;
  if (/SEEDANCE/i.test(app)) throw new Error('已禁用 SEEDANCE 引擎（积分消耗大）。请在 config.json → apps.video 设置 MiniMax H3（RHART_VIDEO_MINIMAX_H3_RH_ENHANCED_REF2VA）');
  return app;
};

const SYSTEM_SCRIPT = '你是顶级短剧编剧。根据用户的需求创作竖屏短剧剧本，使用标准影视剧本四要素格式：场次、场景（内景/外景+地点+时间）、人物、动作提示、对白。不要出现"第X镜""镜头"等分镜词。每集1-3分钟，冲突密集，钩子前置。直接输出剧本正文。';
const SYSTEM_ASSETS = '你是短剧制片助手。从剧本中提取制作资产清单，输出 JSON 数组，每项 {"name":"资产名","type":"CHARACTER|SCENE|PROP","desc":"视觉外观描述，用于AI生图，具体到发型服装气质"}。角色用 CHARACTER，场景用 SCENE，重要道具用 PROP。只输出 JSON。';
const SYSTEM_SHOTS = '你是短剧分镜师。把剧本拆成镜头序列，输出 JSON 数组，每项 {"sceneNo":场次号,"prompt":"画面提示词：景别+画面内容+人物动作+镜头运动，具体可执行","dialogue":"该镜台词（原文，可空）","duration":秒数3到8}。按叙事顺序，覆盖全部剧本内容。只输出 JSON。';

function haveFFmpeg() {
  for (const bin of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(bin, ['-version'], { windowsHide: true });
    if (r.error || r.status !== 0) return { ok: false, missing: bin };
  }
  return { ok: true };
}

function ffmpegConcat(dir, files, out) {
  const listPath = path.join(dir, 'concat_list.txt');
  fs.writeFileSync(listPath, files.map(f => `file '${JSON.stringify(f).slice(1, -1)}'`).join('\n'), 'utf-8');
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
    '-i', listPath, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-crf', '23', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(dir, out)], { windowsHide: true, cwd: dir });
  if (r.status !== 0) throw new Error('ffmpeg 拼接失败：' + String(r.stderr || '').slice(0, 300));
}

/** 无 LLM 时的剧本资产粗提取（正则兜底，前端可改） */
function naiveExtractAssets(script) {
  const out = [];
  const seen = new Set();
  const push = (name, type, desc) => {
    const key = `${type}:${name}`;
    if (seen.has(key) || name.length > 20) return;
    seen.add(key);
    out.push({ name, type, desc });
  };
  for (const m of script.matchAll(/人物[:：](.+)/g)) {
    for (const name of m[1].split(/[、，,]/).map(s => s.trim()).filter(Boolean)) {
      push(name, 'CHARACTER', `${name}，短剧角色形象，具体外观可在下一步修改`);
    }
  }
  for (const m of script.matchAll(/场景[:：](.+)/g)) {
    const s = m[1].trim();
    if (s) push(s.slice(0, 20), 'SCENE', `场景：${s}`);
  }
  return out.slice(0, 12);
}

/** 无 LLM 时的镜头粗拆：兼容两种格式
 *  A. 标准四要素（场景：/动作提示：/角色：（情绪）台词）
 *  B. 工业剧本（1-2 晨 内 祠堂院子 场次头 / △动作行 / 角色名：台词）
 *  场次行 → 开新场次；动作行 → 开新镜头；台词归当前镜 */
function naiveSplitShots(script) {
  const lines = script.split(/\n+/).map(s => s.trim()).filter(Boolean);
  const shots = [];
  let cur = null;
  let sceneNo = 0;
  const isDialogue = (line) => /^[一-龥A-Za-z0-9_]{1,14}：/.test(line) && !/^(场景|人物|动作提示|对白|旁白|△|角落小字)/.test(line);
  const isSceneHead = (line) => {
    if (/^(第[一二三四五六七八九十0-9]+[集场])/.test(line) && line.length < 40) return true;
    if (/^\d{1,2}-\d{1,2}\s/.test(line)) return true;
    if (/^(晨|夜|日|黄昏|傍晚|清晨|深夜)[，,]/.test(line) && line.length < 30) return true;
    return false;
  };
  for (const line of lines) {
    if (isSceneHead(line)) {
      sceneNo++;
      if (cur) shots.push(cur);
      cur = { sceneNo, prompt: line, dialogue: '', duration: 5 };
      continue;
    }
    if (/^△/.test(line)) {
      if (cur) shots.push(cur);
      cur = { sceneNo: Math.max(1, sceneNo), prompt: line.replace(/^△\s*/, ''), dialogue: '', duration: 5 };
      continue;
    }
    if (/^(动作提示)[:：]/.test(line)) {
      if (cur) shots.push(cur);
      cur = { sceneNo: Math.max(1, sceneNo), prompt: line.replace(/^动作提示[:：]\s*/, ''), dialogue: '', duration: 5 };
      continue;
    }
    if (isDialogue(line)) {
      if (!cur) cur = { sceneNo: Math.max(1, sceneNo), prompt: '', dialogue: '', duration: 5 };
      cur.dialogue = (cur.dialogue ? cur.dialogue + ' ' : '') + line;
      continue;
    }
    // 其他说明行（人物：/道具：等）附加到当前镜
    if (cur && /^(人物|道具|角落小字|服装)[:：]/.test(line)) cur.prompt += ' ' + line;
  }
  if (cur) shots.push(cur);
  return shots
    .filter(s => s.prompt.length > 4 || s.dialogue)
    .slice(0, 30)
    .map((s, i) => ({ sceneNo: s.sceneNo, prompt: s.prompt.replace(/\s+/g, ' ').slice(0, 400), dialogue: s.dialogue, duration: 5, idx: i }));
}

class StoryRun {
  constructor(runId, opts = {}) {
    this.id = runId;
    this.dir = path.join(RUNS_DIR, `story_${runId}`);
    fs.mkdirSync(this.dir, { recursive: true });
    this.filePath = path.join(this.dir, 'state.json');
    this.state = {
      runId,
      createdAt: new Date().toISOString(),
      title: (opts.title || '新剧本').slice(0, 255),
      aspect: opts.aspect || '9:16',
      stage: 'script',          // script | assets | shots | producing | done | failed
      idea: null, genTaskId: null, genStatus: null, styleId: null, imgModel: null, dialogueLang: '中文',
      llmReady: isConfigured(),
      messages: [],             // 对话历史 {role:'user'|'assistant', content}
      script: '',
      assets: [],               // {name,type,desc,assetId,imageUrl,fileId(VOICE),imageTaskId,status}
      shots: [],                // {idx,sceneNo,prompt,dialogue,duration,shotId,taskId,videoUrl,outFile,status}
      projectId: null, episodeId: null, sceneId: null,
      finalFile: null,
      error: null,
      logs: [],
    };
    this.client = new RHClient(CONFIG.apiKey);
    this.save();
  }

  static exists(runId) { return fs.existsSync(path.join(RUNS_DIR, `story_${runId}`, 'state.json')); }

  static load(runId) {
    const p = path.join(RUNS_DIR, `story_${runId}`, 'state.json');
    const st = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const run = Object.create(StoryRun.prototype);
    run.id = st.runId;
    run.dir = path.join(RUNS_DIR, `story_${runId}`);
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
    console.log(`[story ${this.id}] ${msg}`);
  }

  fail(err) {
    this.state.error = String(err.message || err);
    this.state.stage = this.state.stage === 'producing' ? 'failed' : this.state.stage;
    this.log(this.state.error, 'error');
    this.save();
  }

  dirPath() { return this.dir; }

  // ===== 步骤1：对话生成剧本 =====
  async chat(text) {
    this.state.messages.push({ role: 'user', content: String(text).slice(0, 8000) });
    this.save();
    const msgs = [{ role: 'system', content: SYSTEM_SCRIPT }, ...this.state.messages];
    const reply = await chat(msgs, { temperature: 0.85, maxTokens: 6000 });
    this.state.messages.push({ role: 'assistant', content: reply });
    this.save();
    return reply;
  }

  // ===== 一句话创意 → 平台 AI 生成完整剧本（走 RunningHub project-generations） =====
  async generateFromIdea(idea, styleId) {
    this.state.idea = String(idea).slice(0, 5000);
    this.state.stage = 'script';
    this.state.genStatus = '提交创意中';
    this.save();
    const c = this.client;
    const body = { idea: this.state.idea, aspectRatio: this.state.aspect === '16:9' ? '16:9' : '9:16' };
    if (styleId && /^\d+$/.test(String(styleId))) body.stylePresetId = String(styleId);
    if (this.state.title && this.state.title !== '新剧本') body.title = this.state.title;
    const { status, data } = await c.post('/project-generations', body);
    if (status !== 200) throw new Error(`创意生成提交失败 HTTP ${status}: ${JSON.stringify(data)}`);
    const taskId = data.data.taskId;
    this.state.genTaskId = taskId;
    this.save();
    this.log(`平台AI编剧已开工（任务 ${taskId}），正在撰写完整剧本…`);
    const r = await c.waitTask(taskId, { label: '平台AI剧本创作', pollMs: 6000, maxMs: 1800000, onPoll: (s) => { this.state.genStatus = `平台AI创作中（${s}）`; this.save(); } });
    if (r.status !== 'SUCCEEDED') throw new Error(`平台剧本生成 ${r.status}: ${JSON.stringify(r.data)}`);
    const res = r.data.result || {};
    this.state.projectId = res.projectId;
    this.state.episodeId = res.episodeId;
    this.state.genStatus = '剧本完成，读取正文…';
    this.save();
    this.log(`剧本创作完成：项目 ${res.projectId} 第1集 ${res.episodeId}`);
    // 读剧本正文（取最新快照）
    const { status: s2, data: d2 } = await c.get(`/episodes/${this.state.episodeId}/script/versions`);
    if (s2 !== 200) throw new Error(`读取剧本版本失败: ${JSON.stringify(d2)}`);
    const versions = d2?.data?.items || d2?.data || [];
    if (!versions.length) throw new Error('剧集没有剧本快照');
    const latest = versions[versions.length - 1];
    const { status: s3, data: d3 } = await c.get(`/episodes/${this.state.episodeId}/script/versions/${latest.versionId}`);
    if (s3 !== 200) throw new Error(`读取剧本正文失败: ${JSON.stringify(d3)}`);
    const content = d3?.data?.content;
    if (!content) throw new Error('剧本正文为空');
    this.state.script = String(content).slice(0, 200000);
    this.state.stage = 'assets';
    this.state.genStatus = null;
    this.log(`剧本正文已读取（${this.state.script.length} 字）`);
    this.save();
    return this.state.script;
  }

  /** 全自动接力：创意→剧本→资产→分镜→视频→成片 */
  async autoRun(upto) {
    try {
      if (this.state.idea && !this.state.script && this.state.stage === 'script') {
        await this.generateFromIdea(this.state.idea, this.state.styleId);
      }
      if (!this.state.script) throw new Error('没有剧本');
      if (this.state.stage === 'assets') await this.extractAssets();
      if (!this.state.shots.length) await this.generateShots();
      await this.produce(upto);
    } catch (e) { this.fail(e); }
  }

  /** 采用剧本（LLM 回复原文或用户手写/编辑稿） */
  setScript(text) {
    if (!text || text.trim().length < 30) throw new Error('剧本内容太短');
    this.state.script = String(text).slice(0, 200000);
    this.state.stage = 'assets';
    this.log(`剧本已确认（${this.state.script.length} 字）`);
    this.save();
  }

  // ===== 步骤2：资产生成 =====
  async extractAssets() {
    let list;
    if (isConfigured()) {
      const reply = await chat([
        { role: 'system', content: SYSTEM_ASSETS },
        { role: 'user', content: '剧本：\n' + this.state.script.slice(0, 30000) },
      ], { temperature: 0.5, json: true, maxTokens: 3000 });
      list = extractJson(reply);
    } else {
      this.log('LLM 未配置，使用规则粗提取（可手动修改）');
      list = naiveExtractAssets(this.state.script);
    }
    list = (Array.isArray(list) ? list : []).slice(0, 12).map(a => ({
      name: String(a.name || '未命名').slice(0, 60),
      type: ['CHARACTER', 'SCENE', 'PROP'].includes(String(a.type).toUpperCase()) ? String(a.type).toUpperCase() : 'CHARACTER',
      desc: String(a.desc || '').slice(0, 2000),
      status: 'pending',
    }));
    // 平台创建 + 生图
    for (const a of list) {
      try {
        const { status, data } = await this.client.post(`/episodes/${this.state.episodeId}/assets`, {
          name: a.name, type: a.type, description: a.desc,
        });
        if (status !== 200) throw new Error(JSON.stringify(data).slice(0, 160));
        a.assetId = data.data.assetId;
        if ((CONFIG.imgProvider === 'ark') && ark.isConfigured()) {
          // 自有 Ark Seedream 生图（URL 直填，无需轮询）
          try {
            const r = await ark.generateImage({
              prompt: a.desc + (a.type === 'SCENE' ? ', cinematic scene background, no people' : ', cinematic realistic style, character portrait'),
              size: a.type === 'SCENE' ? '1280x720' : null,
              model: this.state.imgModel || null,
            });
            a.imageUrl = r.url;
            a.imgModel = r.model || this.state.imgModel;
            a.status = 'ready';
          } catch (e) {
            a.status = 'img-failed';
            this.log(`资产「${a.name}」Ark生图失败: ${e.message.slice(0, 140)}`, 'warn');
          }
          this.log(`资产「${a.name}」已建 ${a.assetId}，Ark生图 ${a.imageUrl ? '完成' : '失败'}`);
        } else {
          const gen = await this.client.post(`/assets/${a.assetId}/image-generations`, {
            appCode: IMG_APP(), aspectRatio: a.type === 'SCENE' ? '16:9' : '3:4',
            prompt: a.desc + (a.type === 'SCENE' ? ', cinematic scene background, no people' : ', cinematic realistic style, character portrait'),
          });
          a.imageTaskId = gen.status === 200 ? gen.data.data.taskId : null;
          a.status = gen.status === 200 ? 'generating' : 'img-failed';
          this.log(`资产「${a.name}」已建 ${a.assetId}，平台生图 ${a.imageTaskId || '失败'}`);
        }
      } catch (e) {
        a.status = 'create-failed';
        this.log(`资产「${a.name}」创建失败: ${e.message.slice(0, 160)}`, 'warn');
      }
      this.state.assets.push(a);
      this.save();
    }
    // 轮询生图任务
    const tids = this.state.assets.filter(a => a.imageTaskId).map(a => a.imageTaskId);
    if (tids.length) {
      const res = await this.client.waitTasksAll(tids, { pollMs: 5000, maxMs: 900000, label: '资产生图' });
      for (const a of this.state.assets) {
        if (!a.imageTaskId) continue;
        const r = res[a.imageTaskId];
        if (r && r.status === 'SUCCEEDED') {
          a.imageUrl = r.data?.result?.imageUrl || null;
          a.status = 'ready';
        } else a.status = 'img-failed';
      }
      this.save();
    }
    this.state.stage = 'shots';
    this.log(`资产生成完成：${this.state.assets.filter(a => a.status === 'ready').length}/${this.state.assets.length} 张形象图就绪`);
    this.save();
    return this.state.assets;
  }

  /** 手动加资产 */
  async addManualAsset(name, type, desc, model = null) {
    const t = ['CHARACTER', 'SCENE', 'PROP'].includes(String(type).toUpperCase()) ? String(type).toUpperCase() : 'CHARACTER';
    const { status, data } = await this.client.post(`/episodes/${this.state.episodeId}/assets`, {
      name: String(name).slice(0, 255), type: t, description: String(desc || '').slice(0, 2000),
    });
    if (status !== 200) throw new Error(`建资产失败: ${JSON.stringify(data).slice(0, 160)}`);
    const a = { name: String(name).slice(0, 60), type: t, desc: String(desc || '').slice(0, 2000), assetId: data.data.assetId, status: 'pending' };
    this.state.assets.push(a);
    this.save();
    if ((CONFIG.imgProvider === 'ark') && ark.isConfigured()) {
      try {
        const r = await ark.generateImage({
          prompt: (desc || name) + (t === 'SCENE' ? ', cinematic scene background, no people' : ', cinematic realistic style, character portrait'),
          size: t === 'SCENE' ? '1280x720' : null,
          model: this.state.imgModel || null,
        });
        a.imageUrl = r.url;
        a.imgModel = r.model || this.state.imgModel;
        a.status = 'ready';
      } catch (e) {
        a.status = 'img-failed';
        this.log(`Ark生图失败: ${e.message.slice(0, 140)}`, 'warn');
      }
    } else {
      const gen = await this.client.post(`/assets/${a.assetId}/image-generations`, {
        appCode: IMG_APP(), aspectRatio: t === 'SCENE' ? '16:9' : '3:4', prompt: (desc || name) + ', cinematic realistic style',
      });
      a.imageTaskId = gen.status === 200 ? gen.data.data.taskId : null;
      a.status = a.imageTaskId ? 'generating' : 'img-failed';
      if (a.imageTaskId) pollLater(this, a);
    }
    this.save();
    return a;
  }

  /** 上传音色资产（VOICE：上传平台 AUDIO 参考 + 本地保留 wav 副本给自有API用） */
  async addVoice(name, filename, contentType, buf) {
    const ext = (path.extname(filename || '') || '.mp3').replace('.', '').toLowerCase() || 'mp3';
    // 本地存原始文件并转 wav（≤15s，影作API要求 PCM WAV）
    const rawPath = path.join(this.dir, `voice_raw.${ext}`);
    fs.writeFileSync(rawPath, buf);
    const wavPath = path.join(this.dir, 'voice_ref.wav');
    const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-t', '15', '-i', rawPath, '-vn', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath], { windowsHide: true });
    if (r.status !== 0) this.log('音色 wav 转换失败（自有API将不带音色）', 'warn');
    const r2 = await this.client.uploadBuffer('AUDIO', `voice.${ext}`, ext === 'wav' ? 'audio/wav' : 'audio/mpeg', buf);
    if (r2.status !== 200 || !r2.data?.data?.fileId) throw new Error(`音色上传失败 HTTP ${r2.status}: ${JSON.stringify(r2.data)}`);
    const a = { name: (name || '音色').slice(0, 60), type: 'VOICE', desc: '对口型配音参考', fileId: r2.data.data.fileId, wavPath: fs.existsSync(wavPath) ? wavPath : null, status: 'ready' };
    this.state.assets.push(a);
    this.save();
    return a;
  }

  // ===== 步骤3：视频提示词生成 =====
  async generateShots() {
    await this.ensureProject();
    let list;
    if (isConfigured()) {
      const assetDesc = this.state.assets.filter(a => a.type !== 'VOICE').map(a => `${a.name}(${a.type}):${a.desc}`).join('；');
      const reply = await chat([
        { role: 'system', content: SYSTEM_SHOTS },
        { role: 'user', content: `剧本：\n${this.state.script.slice(0, 30000)}\n\n资产参考：${assetDesc || '无'}` },
      ], { temperature: 0.6, json: true, maxTokens: 6000 });
      list = extractJson(reply);
    } else {
      this.log('LLM 未配置，按场次粗拆镜头（可手动编辑提示词）');
      list = naiveSplitShots(this.state.script);
    }
    list = (Array.isArray(list) ? list : []).slice(0, 30).map((s, i) => ({
      idx: i,
      sceneNo: Number(s.sceneNo) || i + 1,
      prompt: String(s.prompt || '').slice(0, 2000),
      dialogue: String(s.dialogue || '').slice(0, 1000),
      duration: Math.max(3, Math.min(12, Number(s.duration) || 5)),
      status: 'draft',
    }));
    this.state.shots = list;
    this.state.stage = 'shots';
    this.log(`镜头提示词就绪：${list.length} 个镜头`);
    this.save();
    return list;
  }

  updateShot(idx, patch) {
    const s = this.state.shots[idx];
    if (!s) throw new Error(`镜头 ${idx + 1} 不存在`);
    if (patch.prompt !== undefined) s.prompt = String(patch.prompt).slice(0, 2000);
    if (patch.dialogue !== undefined) s.dialogue = String(patch.dialogue).slice(0, 1000);
    if (patch.duration !== undefined) s.duration = Math.max(3, Math.min(12, Number(patch.duration) || 5));
    if (patch.refs !== undefined) {
      const valid = this.state.assets.map((a, i) => i).filter(i => this.state.assets[i].type !== 'VOICE' && (this.state.assets[i].imageUrl || this.state.assets[i].fileId));
      s.refs = (Array.isArray(patch.refs) ? patch.refs : []).map(Number).filter(i => valid.includes(i)).slice(0, 4);
    }
    this.save();
    return s;
  }

  async ensureProject() {
    if (this.state.projectId && this.state.episodeId && this.state.sceneId) return;
    const c = this.client;
    if (!this.state.projectId) {
      const { status, data } = await c.post('/projects', { title: `创作-${this.state.title}`.slice(0, 255) }, `story-${this.id}-proj`);
      if (status !== 200) throw new Error(`建项目失败 HTTP ${status}: ${JSON.stringify(data)}`);
      this.state.projectId = data.data.projectId;
    }
    if (!this.state.episodeId) {
      const { status, data } = await c.post(`/projects/${this.state.projectId}/episodes`, { title: this.state.title }, `story-${this.id}-ep`);
      if (status !== 200) throw new Error(`建剧集失败 HTTP ${status}: ${JSON.stringify(data)}`);
      this.state.episodeId = data.data.episodeId;
    }
    if (!this.state.sceneId) {
      // idea 模式复用平台已建剧集的场次（如有）；否则新建
      let reuse = null;
      try {
        const { status, data } = await c.get(`/episodes/${this.state.episodeId}/scenes?limit=1`);
        const existing = (data?.data?.items) || data?.data || [];
        if (status === 200 && existing.length) reuse = existing[0].sceneId;
      } catch { /* ignore */ }
      if (reuse) {
        this.state.sceneId = reuse;
      } else {
        const { status, data } = await c.post(`/episodes/${this.state.episodeId}/scenes`, {
          title: '创作工作流', content: this.state.script.slice(0, 20000) || this.state.title,
        });
        if (status !== 200) throw new Error(`建场次失败 HTTP ${status}: ${JSON.stringify(data)}`);
        this.state.sceneId = data.data.sceneId;
      }
    }
    this.save();
  }

  // ===== 步骤4：视频生成（平台素材模式，可切换引擎） =====
  async produce(upto) {
    const ff = haveFFmpeg();
    if (!ff.ok) throw new Error(`未检测到 ${ff.missing}，请安装 FFmpeg 后重试`);
    const c = this.client;
    this.state.stage = 'producing';
    this.save();
    await this.ensureProject();
    const shots = upto > 0 ? this.state.shots.slice(0, upto) : this.state.shots;
    if (!shots.length) throw new Error('没有可生成的镜头');

    // 建镜头
    for (const s of shots) {
      if (s.shotId) continue;
      const { status, data } = await c.post(`/scenes/${this.state.sceneId}/shots`, {
        description: s.prompt.slice(0, 20000), dialogue: (s.dialogue || '').slice(0, 20000),
        durationSeconds: Math.round(s.duration),
      });
      if (status !== 200) throw new Error(`建镜头失败 HTTP ${status}: ${JSON.stringify(data)}`);
      s.shotId = data.data.shotId;
      this.save();
    }

    const voice = this.state.assets.find(a => a.type === 'VOICE' && a.fileId);
    const voiceWav = this.state.assets.find(a => a.type === 'VOICE' && a.wavPath);
    const CONSIST = '竖屏短剧画面。严格保持人物形象与场景风格前后一致。';
    const useShanju = (CONFIG.videoProvider === 'shanju') && shanju.isConfigured();

    // 提交
    for (const s of shots) {
      if (s.taskId && s.status !== 'failed') continue;
      // 该镜引用的资产（未手动指定时，用全部带形象图的资产）
      let refIdx = Array.isArray(s.refs) && s.refs.length ? s.refs
        : this.state.assets.map((a, i) => i).filter(i => this.state.assets[i].type !== 'VOICE' && this.state.assets[i].imageUrl);
      refIdx = refIdx.slice(0, 4);

      // ===== 自有影作 API：无需 shot，直接生成 =====
      if (useShanju) {
        let prompt = `${CONSIST}\n${s.prompt}`;
        if (refIdx.length) prompt += `\n画面中的角色/场景严格按照参考图形象呈现：${refIdx.map(i => this.state.assets[i].name).join('、')}`;
        if (s.dialogue && s.dialogue.trim()) prompt += `\n角色台词（用${this.state.dialogueLang || '中文'}自然说出，情绪贴合画面，口型精确匹配发音，逐字使用，不要翻译成其他语言）：「${s.dialogue.trim()}」`;
        const imgs = refIdx.map(i => this.state.assets[i].imageUrl).filter(Boolean).slice(0, 9);
        const wav = voiceWav ? path.join(this.dir, path.basename(voiceWav.wavPath)) : null;
        const { taskId, endpoint } = await shanju.submitVideo({
          prompt, images: imgs, audioWavPath: wav, duration: Math.max(1, Math.min(30, Math.round(s.duration))),
          model: this.state.videoModel || null,
        });
        s.taskId = taskId;
        s.endpoint = endpoint || null;
        s.provider = 'shanju';
        s.status = 'submitted';
        s.refIdx = refIdx;
        this.save();
        this.log(`镜 ${s.idx + 1}/${shots.length} 已提交影作API ${taskId}（参考：${imgs.length}图）`);
        continue;
      }

      // ===== RunningHub 平台：建镜 + 挂参考 + 素材模式 =====
      if (!s.shotId) {
        const { status, data } = await c.post(`/scenes/${this.state.sceneId}/shots`, {
          description: s.prompt.slice(0, 20000), dialogue: (s.dialogue || '').slice(0, 20000),
          durationSeconds: Math.round(s.duration),
        });
        if (status !== 200) throw new Error(`建镜头失败 HTTP ${status}: ${JSON.stringify(data)}`);
        s.shotId = data.data.shotId;
        this.save();
      }
      const items = [];
      for (const i of refIdx) {
        const a = this.state.assets[i];
        if (a.imageUrl) items.push({ mediaKind: 'IMAGE', url: a.imageUrl });
      }
      if (voice) items.push({ mediaKind: 'AUDIO', fileId: voice.fileId });
      if (items.length) {
        // 先清空该镜历史参考（RHART H3 RH 参考图上限 9 条，累积会超），再挂本轮的
        try {
          const { data: exist } = await c.get(`/shots/${s.shotId}/references`);
          const olds = (exist?.data || []).map(r => r.referenceId);
          if (olds.length) this.log(`清理镜${s.idx + 1}旧参考 ${olds.length} 条`);
          for (const rf of olds) await c.request('DELETE', `/shots/${s.shotId}/references/${rf}`);
        } catch (e) { this.log(`清理旧参考异常(镜${s.idx + 1}): ${String(e.message).slice(0, 100)}`, 'warn'); }
        const { status, data } = await c.post(`/shots/${s.shotId}/references`, { items });
        if (status !== 200) throw new Error(`挂参考失败(镜${s.idx + 1}) HTTP ${status}: ${JSON.stringify(data)}`);
      }
      let prompt = `${CONSIST}\n${s.prompt}`;
      if (refIdx.length) {
        prompt += `\n画面中的角色/场景严格按照参考图形象呈现：${refIdx.map(i => this.state.assets[i].name).join('、')}`;
      }
      if (s.dialogue && s.dialogue.trim()) {
        prompt += `\n角色台词（用${this.state.dialogueLang || '中文'}自然说出，情绪贴合画面，口型精确匹配发音，逐字使用，不要翻译成其他语言）：「${s.dialogue.trim()}」`;
      }
      const { status, data } = await c.post(`/shots/${s.shotId}/video-generations`, {
        appCode: VID_APP(), material: items.length > 0, promptOverride: prompt.slice(0, 4900),
      }, `story-${this.id}-shot${s.idx}-${Date.now()}`);
      if (status !== 200) throw new Error(`生视频提交失败(镜${s.idx + 1}) HTTP ${status}: ${JSON.stringify(data)}`);
      s.taskId = data.data.taskId;
      s.provider = 'runninghub';
      s.status = 'submitted';
      s.refIdx = refIdx;
      this.save();
      this.log(`镜 ${s.idx + 1}/${shots.length} 已提交（参考：${refIdx.length}图${voice ? '+音色' : ''}）`);
    }

    // 轮询（混合 provider）
    const res = {};
    {
      const rhIds = shots.filter(s => s.provider !== 'shanju').map(s => s.taskId);
      if (rhIds.length) Object.assign(res, await c.waitTasksAll(rhIds, { pollMs: 10000, maxMs: 3600000, label: '镜头视频' }));
      const sjShots = shots.filter(s => s.provider === 'shanju');
      await Promise.all(sjShots.map(async (s) => {
        const r = await shanju.pollVideo(s.taskId, { pollMs: 10000, maxMs: 3600000, jimeng: s.endpoint === 'jimeng' });
        res[s.taskId] = { status: r.status, data: { result: { videoUrl: r.url }, error: r.error ? { message: r.error } : null } };
      }));
    }
    const bad = shots.filter(s => !res[s.taskId] || res[s.taskId].status !== 'SUCCEEDED');
    for (const s of bad) s.status = 'failed';
    if (bad.length) throw new Error(`${bad.length} 镜生成失败: ${bad.map(s => `#${s.idx + 1}:${res[s.taskId]?.status}`).join(',')}`);
    for (const s of shots) {
      s.videoUrl = res[s.taskId].data?.result?.videoUrl || null;
      s.status = 'generated';
    }
    this.save();

    // 下载 + 拼接
    ffmpegConcat; // no-op 标记
    for (const s of shots) {
      const out = `shot_${String(s.idx).padStart(3, '0')}.mp4`;
      const fp = path.join(this.dir, out);
      // 每次产片都重新下载（URL 带签名且时长可能变化，不能复用旧文件）
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      const resp = await fetch(s.videoUrl);
      if (!resp.ok) throw new Error(`下载镜${s.idx + 1}失败 HTTP ${resp.status}`);
      fs.writeFileSync(fp, Buffer.from(await resp.arrayBuffer()));
      s.outFile = out;
      this.save();
    }
    if (fs.existsSync(path.join(this.dir, 'final.mp4'))) fs.unlinkSync(path.join(this.dir, 'final.mp4'));
    ffmpegConcat(this.dir, shots.map(s => s.outFile), 'final.mp4');
    this.state.finalFile = 'final.mp4';
    this.state.stage = 'done';
    this.save();
    this.log(`成片完成：final.mp4（${shots.length} 镜）`);
  }
}

/** 后台轮询单个资产生图完成 */
function pollLater(run, asset) {
  const timer = setInterval(async () => {
    try {
      const { data } = await run.client.get(`/tasks/${asset.imageTaskId}`);
      const st = data?.data?.status;
      if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(st)) {
        clearInterval(timer);
        asset.status = st === 'SUCCEEDED' ? 'ready' : 'img-failed';
        if (st === 'SUCCEEDED') asset.imageUrl = data.data?.result?.imageUrl || null;
        run.save();
      }
    } catch { /* ignore */ }
  }, 5000);
}

module.exports = { StoryRun };
