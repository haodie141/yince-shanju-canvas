// 转会模式流水线 v3：成片 → 切片 → 逐镜（视频参考+人物图参考+音色参考）重生成 → 拼接成片
// 依赖 ffmpeg/ffprobe（PATH 中检测），零第三方 npm 依赖
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { RHClient, BASE } = require('./rh');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf-8'));
const RUNS_DIR = path.join(__dirname, '..', 'runs');
if (!fs.existsSync(RUNS_DIR)) fs.mkdirSync(RUNS_DIR, { recursive: true });

const REF_VIDEO_MAX_SEC = 15;  // 平台限制：视频/音频参考均 2~15 秒
const REF_MIN_SEC = 2;
const AUDIO_SAFE_SEC = 13;     // 音频自动裁剪到 13 秒，规避服务端 15s 判定边界
const CAST_MAX = 4;            // 人物参考图上限（每镜头参考素材≤10）

const LANGS = {
  en: { name: '英语（美式口音）', speech: '地道美式英语' },
  ja: { name: '日语', speech: '自然日语' },
  ko: { name: '韩语', speech: '自然韩语' },
  zh: { name: '中文普通话', speech: '标准普通话' },
};

function haveFFmpeg() {
  for (const bin of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(bin, ['-version'], { windowsHide: true });
    if (r.error || r.status !== 0) return { ok: false, missing: bin };
  }
  return { ok: true };
}

function ffprobeDuration(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffprobe 读取时长失败：' + String(r.stderr || '').slice(0, 200));
  return Math.round((Number(JSON.parse(r.stdout).format?.duration) || 0) * 100) / 100;
}

function ffmpegSlice(input, out, start, dur) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(start), '-t', String(dur),
    '-i', input, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-crf', '25', '-preset', 'fast',
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg 切片失败：' + String(r.stderr || '').slice(0, 300));
}

function ffmpegTrimAudio(input, out, maxSec = AUDIO_SAFE_SEC) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-t', String(maxSec),
    '-i', input, '-vn', '-c:a', 'libmp3lame', '-b:a', '96k', out], { windowsHide: true });
  if (r.status !== 0) throw new Error('ffmpeg 音频裁剪失败：' + String(r.stderr || '').slice(0, 300));
}

function ffmpegConcat(dir, files, out) {
  const listPath = path.join(dir, 'concat_list.txt');
  fs.writeFileSync(listPath, files.map(f => `file '${JSON.stringify(f).slice(1, -1)}'`).join('\n'), 'utf-8');
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
    '-i', listPath, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-crf', '23', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(dir, out)], { windowsHide: true, cwd: dir });
  if (r.status !== 0) throw new Error('ffmpeg 拼接失败：' + String(r.stderr || '').slice(0, 300));
}

function buildPrompt(langSpeech, castWestern, castList, hasVoiceRef, custom) {
  if (custom) return custom;
  let p = '严格复刻参考视频的画面构图、场景、服装、动作、表情、镜头运动与节奏，成片节奏与参考视频保持一致。';
  if (castList.length) {
    p += `将画面中的角色替换为参考图片中的形象：${castList.map((c, i) => `参考图${i + 1}=${c.name}`).join('，')}。服装与场景保持原片。`;
  } else if (castWestern) {
    p += '将画面中所有角色替换为欧美人形象（白人面孔、立体五官、美剧质感的造型与妆容），场景与镜头语言保持不变。';
  }
  p += `将片中所有对白与旁白改为${langSpeech}演绎，台词含义与原片一致，情绪语气贴合原片`;
  if (hasVoiceRef) p += '，参考音频提供语气与节奏参考';
  p += `，口型自然匹配${langSpeech}发音。画面中不要出现任何字幕或文字。`;
  return p;
}

class RemakeRun {
  constructor(runId, opts) {
    this.id = runId;
    this.dir = path.join(RUNS_DIR, `remake_${runId}`);
    fs.mkdirSync(this.dir, { recursive: true });
    this.filePath = path.join(this.dir, 'state.json');
    this.state = {
      runId,
      createdAt: new Date().toISOString(),
      title: (opts.title || '转会成片').slice(0, 255),
      lang: LANGS[opts.lang] ? opts.lang : 'en',
      castWestern: opts.castWestern !== false,
      sliceSec: Math.max(3, Math.min(12, Number(opts.sliceSec) || 5)),
      maxSegments: Math.max(0, Math.min(200, Number(opts.maxSegments) || 0)),
      appCode: (opts.appCode && /^[A-Za-z0-9_]{4,80}$/.test(opts.appCode)) ? opts.appCode : CONFIG.apps.video,
      customPrompt: (opts.customPrompt && String(opts.customPrompt).trim().slice(0, 5000)) || null,
      autoCast: !!opts.autoCast,
      stage: 'ready',        // ready | slicing | creating | submitting | generating | merging | done | failed
      cast: [],              // [{name, source:'generated'|'uploaded', assetId, imageId, fileId, url, prompt, taskId, status}]
      voiceRef: null,        // {fileId, durationSec, trimmedFrom}
      inputDuration: null,
      segments: [],          // [{idx,start,dur,file,fileId,refIds,taskId,shotId,status,videoUrl,outFile}]
      projectId: null, episodeId: null, sceneId: null,
      totalPlanned: null,
      finalFile: null,
      error: null,
      logs: [],
    };
    this.client = new RHClient(CONFIG.apiKey);
    this.save();
  }

  static dirOf(runId) { return path.join(RUNS_DIR, `remake_${runId}`); }
  static exists(runId) { return fs.existsSync(path.join(RUNS_DIR, `remake_${runId}`, 'state.json')); }

  static load(runId) {
    const p = path.join(RUNS_DIR, `remake_${runId}`, 'state.json');
    const st = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const run = Object.create(RemakeRun.prototype);
    run.id = st.runId;
    run.dir = path.join(RUNS_DIR, `remake_${runId}`);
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
    console.log(`[remake ${this.id}] ${msg}`);
  }

  fail(err) {
    this.state.error = String(err.message || err);
    this.state.stage = 'failed';
    this.log(this.state.error, 'error');
    this.save();
  }

  isTerminal() { return ['done', 'failed'].includes(this.state.stage); }

  inputPath() { return path.join(this.dir, 'input.mp4'); }

  /** 接收视频：探测时长 + 立即建项目结构（人物参考需要挂在剧集资产上） */
  acceptInput() {
    this.state.inputDuration = ffprobeDuration(this.inputPath());
    const dur = this.state.inputDuration;
    if (dur < 2) throw new Error('视频太短（<2秒）');
    const sliceSec = Math.min(this.state.sliceSec, REF_VIDEO_MAX_SEC);
    const total = Math.ceil(dur / sliceSec);
    const n = this.state.maxSegments > 0 ? Math.min(total, this.state.maxSegments) : total;
    this.state.totalPlanned = total;
    this.state.sliceSec = sliceSec;
    this.state.segments = Array.from({ length: n }, (_, i) => ({ idx: i, status: 'pending' }));
    this.log(`视频时长 ${dur}s，计划切 ${n}/${total} 段（每段 ${sliceSec}s）`);
    this.save();
    return this.ensureProject();
  }

  async ensureProject() {
    const c = this.client;
    if (!this.state.projectId) {
      const { status, data } = await c.post('/projects', { title: `转会-${this.state.title}`.slice(0, 255) }, `remake-${this.id}-proj`);
      if (status !== 200) throw new Error(`建项目失败 HTTP ${status}: ${JSON.stringify(data)}`);
      this.state.projectId = data.data.projectId;
    }
    if (!this.state.episodeId) {
      const { status, data } = await c.post(`/projects/${this.state.projectId}/episodes`, { title: this.state.title }, `remake-${this.id}-ep`);
      if (status !== 200) throw new Error(`建剧集失败 HTTP ${status}: ${JSON.stringify(data)}`);
      this.state.episodeId = data.data.episodeId;
    }
    if (!this.state.sceneId) {
      const { status, data } = await c.post(`/episodes/${this.state.episodeId}/scenes`, {
        title: '转会重制', content: `由成片《${this.state.title}》转制${LANGS[this.state.lang].name}版本${this.state.castWestern ? '，角色替换为欧美人物形象' : ''}。`,
      });
      if (status !== 200) throw new Error(`建场次失败 HTTP ${status}: ${JSON.stringify(data)}`);
      this.state.sceneId = data.data.sceneId;
    }
    this.save();
  }

  async uploadBufferAs(purpose, filename, contentType, buf) {
    const r = await this.client.uploadBuffer(purpose, filename, contentType, buf);
    if (r.status !== 200 || !r.data?.data?.fileId) throw new Error(`上传失败 HTTP ${r.status}: ${JSON.stringify(r.data)}`);
    return r.data.data.fileId;
  }

  /** 人物参考：AI 生成（创建资产 + T2I，异步轮询） */
  async addCastGenerated(name, prompt) {
    if (this.state.cast.length >= CAST_MAX) throw new Error(`人物参考最多 ${CAST_MAX} 个`);
    await this.ensureProject();
    const c = this.client;
    const { status, data } = await c.post(`/episodes/${this.state.episodeId}/assets`, {
      name: (name || '人物参考').slice(0, 255), type: 'CHARACTER', description: (prompt || '').slice(0, 5000) || '转会人物参考',
    });
    if (status !== 200) throw new Error(`建资产失败 HTTP ${status}: ${JSON.stringify(data)}`);
    const assetId = data.data.assetId;
    const { status: s2, data: d2 } = await c.post(`/assets/${assetId}/image-generations`, {
      appCode: CONFIG.apps.assetImage, aspectRatio: '3:4', prompt: (prompt || '').trim() || undefined,
    });
    if (s2 !== 200) throw new Error(`生图提交失败 HTTP ${s2}: ${JSON.stringify(d2)}`);
    const item = { name: (name || '人物参考').slice(0, 60), source: 'generated', assetId, prompt, taskId: d2.data.taskId, status: 'generating' };
    this.state.cast.push(item);
    this.save();
    const r = await c.waitTask(item.taskId, { label: '人物图生成', pollMs: 5000, maxMs: 600000 });
    if (r.status !== 'SUCCEEDED') { item.status = 'failed'; this.save(); throw new Error(`人物图生成失败: ${r.data?.error?.message || r.status}`); }
    item.url = r.data?.result?.imageUrl || null;
    item.status = 'ready';
    this.save();
    return item;
  }

  /** 人物参考：上传图片 */
  async addCastUploaded(name, filename, contentType, buf) {
    if (this.state.cast.length >= CAST_MAX) throw new Error(`人物参考最多 ${CAST_MAX} 个`);
    await this.ensureProject();
    const fileId = await this.uploadBufferAs('IMAGE', filename || 'cast.png', contentType || 'image/png', buf);
    const item = { name: (name || filename || '人物参考').slice(0, 60), source: 'uploaded', fileId, status: 'ready' };
    this.state.cast.push(item);
    this.save();
    return item;
  }

  /** 音色参考：自动裁剪到 ≤13 秒 */
  async setVoice(filename, contentType, buf) {
    const rawPath = path.join(this.dir, 'voice_raw' + (path.extname(filename || '') || '.mp3'));
    fs.writeFileSync(rawPath, buf);
    const dur = ffprobeDuration(rawPath);
    if (dur < REF_MIN_SEC) throw new Error(`音频太短（${dur}s，需 ≥2 秒）`);
    let finalPath = rawPath, durFinal = dur;
    if (dur > REF_VIDEO_MAX_SEC) {
      finalPath = path.join(this.dir, 'voice_ref.mp3');
      ffmpegTrimAudio(rawPath, finalPath, AUDIO_SAFE_SEC);
      durFinal = ffprobeDuration(finalPath);
      this.log(`音频 ${dur}s 超过 15s 限制，已裁剪为 ${durFinal}s`);
    }
    const ext = finalPath.endsWith('.mp3') ? 'mp3' : 'wav';
    const fileId = await this.uploadBufferAs('AUDIO', `voice.${ext}`, ext === 'mp3' ? 'audio/mpeg' : 'audio/wav', fs.readFileSync(finalPath));
    this.state.voiceRef = { fileId, durationSec: durFinal, trimmedFrom: dur > REF_VIDEO_MAX_SEC ? dur : null };
    this.save();
    return this.state.voiceRef;
  }

  /** 设置某段台词（英文/目标语言），提交生成时并入指令 */
  setDialogue(idx, text) {
    const seg = this.state.segments[idx];
    if (!seg) throw new Error(`段 ${idx + 1} 不存在`);
    seg.dialogue = String(text || '').slice(0, 2000);
    this.save();
    return seg;
  }

  segmentPrompt(basePrompt, seg) {
    let p = basePrompt;
    if (seg.dialogue && seg.dialogue.trim()) {
      p += `\n本段角色台词（用${LANGS[this.state.lang].speech}自然说出，语气贴合参考音频与画面情绪，口型精确匹配发音，逐字使用）：「${seg.dialogue.trim()}」`;
    }
    return p;
  }

  /** 异步执行全流程 */
  async run() {
    try { await this._run(); } catch (e) { this.fail(e); }
  }

  async _run() {
    const ff = haveFFmpeg();
    if (!ff.ok) throw new Error(`未检测到 ${ff.missing}，请安装 FFmpeg 并加入 PATH 后重试`);
    const c = this.client;

    // ===== 1. 切片 =====
    this.state.stage = 'slicing';
    this.save();
    {
      const sliceSec = this.state.sliceSec;
      const dur = this.state.inputDuration;
      const total = Math.ceil(dur / sliceSec);
      const n = this.state.maxSegments > 0 ? Math.min(total, this.state.maxSegments) : total;
      for (let i = 0; i < n; i++) {
        const start = Math.min(i * sliceSec, Math.max(0, dur - REF_MIN_SEC));
        const segDur = Math.min(sliceSec, dur - start);
        if (segDur < REF_MIN_SEC) break;
        const f = `seg_${String(i).padStart(3, '0')}.mp4`;
        if (!fs.existsSync(path.join(this.dir, f))) ffmpegSlice(this.inputPath(), path.join(this.dir, f), start, segDur);
        const seg = this.state.segments[i] || (this.state.segments[i] = {});
        Object.assign(seg, { idx: i, start: Math.round(start * 100) / 100, dur: Math.round(segDur * 100) / 100, file: f, status: 'sliced' });
        this.save();
        this.log(`切片 ${i + 1}/${n} 完成（${start.toFixed(1)}s 起 ${segDur}s）`);
      }
      this.state.segments = this.state.segments.slice(0, this.state.segments.filter(Boolean).length);
    }

    await this.ensureProject();

    // ===== 2. 建镜头 =====
    this.state.stage = 'creating';
    this.save();
    for (const seg of this.state.segments) {
      if (seg.shotId) continue;
      const { status, data } = await c.post(`/scenes/${this.state.sceneId}/shots`, {
        description: `转会重镜 #${seg.idx + 1}：与参考视频画面、动作、节奏一致，角色与语言按设定替换。`,
        durationSeconds: Math.round(seg.dur),
      });
      if (status !== 200) throw new Error(`建镜头失败 HTTP ${status}: ${JSON.stringify(data)}`);
      seg.shotId = data.data.shotId;
      this.save();
    }
    this.log(`${this.state.segments.length} 个镜头就绪（人物参考 ${this.state.cast.length} 个，音色参考 ${this.state.voiceRef ? '已设' : '无'}）`);

    // ===== 3. 上传/挂参考 + 提交生成 =====
    this.state.stage = 'submitting';
    this.save();
    const basePrompt = buildPrompt(LANGS[this.state.lang].speech, this.state.castWestern, this.state.cast, !!this.state.voiceRef, this.state.customPrompt);
    for (const seg of this.state.segments) {
      if (seg.taskId && seg.status !== 'failed') continue;
      if (!seg.fileId) {
        seg.fileId = await this.uploadBufferAs('VIDEO', seg.file, 'video/mp4', fs.readFileSync(path.join(this.dir, seg.file)));
        this.save();
      }
      const items = [{ mediaKind: 'VIDEO', fileId: seg.fileId }];
      for (const cast of this.state.cast) {
        if (cast.fileId) items.push({ mediaKind: 'IMAGE', fileId: cast.fileId });
        else if (cast.url) items.push({ mediaKind: 'IMAGE', url: cast.url });
      }
      if (this.state.voiceRef) items.push({ mediaKind: 'AUDIO', fileId: this.state.voiceRef.fileId });
      const { status, data } = await c.post(`/shots/${seg.shotId}/references`, { items });
      if (status !== 200) throw new Error(`挂参考失败(段${seg.idx + 1}) HTTP ${status}: ${JSON.stringify(data)}`);
      seg.refIds = (data.data || []).map(r => r.referenceId);
      const { status: s3, data: d3 } = await c.post(`/shots/${seg.shotId}/video-generations`, {
        appCode: (/SEEDANCE/i.test(this.state.appCode) ? 'RHART_VIDEO_MINIMAX_H3_RH_ENHANCED_REF2VA' : this.state.appCode), material: true, promptOverride: this.segmentPrompt(basePrompt, seg),
      }, `remake-${this.id}-seg${seg.idx}-${Date.now()}`);
      if (s3 !== 200) throw new Error(`生视频提交失败(段${seg.idx + 1}) HTTP ${s3}: ${JSON.stringify(d3)}`);
      seg.taskId = d3.data.taskId;
      seg.status = 'submitted';
      this.save();
      this.log(`段 ${seg.idx + 1}/${this.state.segments.length} 已提交 ${seg.taskId}（参考：视频+${this.state.cast.length}图${this.state.voiceRef ? '+音频' : ''}${seg.dialogue ? '+台词' : ''}）`);
    }

    // ===== 4. 等待生成 =====
    this.state.stage = 'generating';
    this.save();
    {
      const ids = this.state.segments.map(s => s.taskId);
      let lastLeft = -1;
      const res = await c.waitTasksAll(ids, {
        pollMs: 10000, maxMs: 3600000, label: '转会生成',
        onPoll: (tid, s, left) => {
          if (left !== lastLeft) { lastLeft = left; this.log(`剩余 ${left} 段生成中…`); this.save(); }
        },
      });
      // 失败段自动重试一轮
      const failedSegs = this.state.segments.filter(s => res[s.taskId] && res[s.taskId].status !== 'SUCCEEDED');
      for (const seg of failedSegs) {
        this.log(`段 ${seg.idx + 1} ${res[seg.taskId]?.status}，自动重试一次`, 'warn');
        const { status, data } = await c.post(`/shots/${seg.shotId}/video-generations`, {
          appCode: (/SEEDANCE/i.test(this.state.appCode) ? 'RHART_VIDEO_MINIMAX_H3_RH_ENHANCED_REF2VA' : this.state.appCode), material: true, promptOverride: this.segmentPrompt(basePrompt, seg),
        }, `remake-${this.id}-seg${seg.idx}-retry${Date.now()}`);
        if (status === 200) {
          const r2 = await c.waitTask(data.data.taskId, { pollMs: 10000, maxMs: 1800000, label: `段${seg.idx + 1}重试` });
          if (r2.status === 'SUCCEEDED') { res[seg.taskId] = { status: 'SUCCEEDED', data: r2.data }; seg.taskId = data.data.taskId; }
        }
        this.save();
      }
      const stillBad = this.state.segments.filter(s => !res[s.taskId] || res[s.taskId].status !== 'SUCCEEDED');
      for (const seg of stillBad) seg.status = 'failed';
      if (stillBad.length) throw new Error(`${stillBad.length} 段生成失败（可断点续跑重试）: ${stillBad.map(s => `#${s.idx + 1}:${res[s.taskId]?.status}`).join(', ')}`);
      for (const seg of this.state.segments) {
        seg.videoUrl = res[seg.taskId].data?.result?.videoUrl || null;
        seg.status = 'generated';
      }
      this.save();
      this.log(`全部 ${this.state.segments.length} 段生成完成`);
    }

    // ===== 5. 下载 + 拼接 =====
    this.state.stage = 'merging';
    this.save();
    {
      for (const seg of this.state.segments) {
        const out = `out_${String(seg.idx).padStart(3, '0')}.mp4`;
        const fp = path.join(this.dir, out);
        // 每次产片重新下载（签名 URL/时长可能变化，不能复用旧文件）
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
        const resp = await fetch(seg.videoUrl);
        if (!resp.ok) throw new Error(`下载段${seg.idx + 1}失败 HTTP ${resp.status}`);
        fs.writeFileSync(fp, Buffer.from(await resp.arrayBuffer()));
        seg.outFile = out;
        this.save();
      }
      const files = this.state.segments.map(s => s.outFile);
      if (fs.existsSync(path.join(this.dir, 'final.mp4'))) fs.unlinkSync(path.join(this.dir, 'final.mp4'));
      ffmpegConcat(this.dir, files, 'final.mp4');
      this.state.finalFile = 'final.mp4';
      this.state.stage = 'done';
      this.save();
      this.log(`拼接完成：final.mp4（${this.state.segments.length} 段）`);
    }
  }
}

module.exports = { RemakeRun, LANGS, buildPrompt, haveFFmpeg, CAST_MAX, AUDIO_SAFE_SEC, REF_VIDEO_MAX_SEC };
