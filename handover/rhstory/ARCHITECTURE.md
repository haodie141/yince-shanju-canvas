# 实现原理与架构

## 总体架构

```
浏览器（public/：原生 HTML/JS/CSS，零框架）
   │  fetch /api/*
   ▼
Node 服务端（server.js，端口 3311，零第三方 npm 依赖，API Key 仅服务端）
   │
   ├── lib/rh.js        RunningHub 开放API客户端（鉴权/轮询/上传/multipart）
   ├── lib/pipeline.js  「平台一键」状态机（剧本导入→平台全链路，依赖平台服务健康）
   ├── lib/story.js     「创作工作流」状态机（一句话→剧本→资产→分镜→视频→成片）★主线
   ├── lib/remake.js    「成片转会」状态机（中文成片→切片→换语言/换人→拼接）
   ├── lib/llm.js       LLM 抽象层（OpenAI 兼容，config.llm 配置后启用对话生成剧本）
   ├── lib/ark.js       火山方舟 Seedream 生图（用户自有 API）
   ├── lib/shanju.js    影作视频 API（用户自有 API，双端点）
   ├── lib/library.js   全局参考素材库（人物图/音频，跨任务复用）
   └── runs/            每次运行的状态快照（断点续跑依据）
```

## 两个模式的能力来源矩阵

| 能力 | 实现方式 | 能力来源 |
|---|---|---|
| 一句话→完整剧本 | `POST /project-generations {idea}` → 轮询 → `GET /episodes/{id}/script/versions[/{vid}]` 读回正文 | **RunningHub 平台 AI 编剧** |
| 剧本对话式迭代 | lib/llm.js（OpenAI 兼容 chat） | **自有 LLM**（config.llm 配置后启用；未配置时降级为手动粘贴剧本） |
| 资产清单提取 | LLM JSON 提取；未配置时本地规则解析（四要素/工业剧本两种格式的正则状态机） | **自有规则 + 可插拔 LLM** |
| 资产形象图 | Seedream-5.0-pro/flash/5.5（ark API，默认 pro，网站内自选）；备用平台 NANO T2I | **自有 Ark API** |
| 场次/镜头管理 | 平台 `POST /episodes/{id}/scenes`、`POST /scenes/{id}/shots`、PATCH 编辑 | **RunningHub 平台** |
| 分镜拆解 + 提示词 | lib/story.js `naiveSplitShots` 规则状态机（场次→动作节拍→镜头，台词归镜），每镜提示词生成时组装（画面+资产一致性指令+台词逐字指令） | **自有规则 + 可插拔 LLM** |
| 资产库匹配 | 每镜 `refs` 数组记录引用的资产，生成时按序挂为参考图 1/2/…；未指定则自动引用全部形象图 | **自有** |
| 音频/配音 | edge-tts 中文 TTS（按镜台词），atempo 对齐镜时长 | **自有**（可换火山 TTS） |
| 对口型 | 影作 `reference_audio`（参考音频驱动口型）+ 首帧 image；注意：此方式画面为重绘 | **影作 API** |
| 视频生成 | 影作双端点：通用（video-fast/cinema/overseas/seedance2.0，1-15s）+ jimeng（Seedance_2.5_flash，4-30s，Base64 参考图） | **自有影作 API** |
| 转会（成片换语言/换人） | ffmpeg 切片 ≤15s → 平台 shot 挂"视频+人物图+音频"参考 → 平台素材模式生成 → 拼接 | **RunningHub 平台**（需平台余额） |
| 中文配音替换 | edge-tts 按镜配音 → ffmpeg `-map 0:v -map 1:a -c:v copy` 换音轨 → concat | **自有**（画面零改动） |
| 拼接 | ffmpeg concat demuxer（产片前强制删除旧分段文件） | **自有** |
| 可视化 | 六步步骤条 / 三栏工作台（剧本·提示词·资产）/ 底部时间轴 / 实时日志 / 分段预览，全部读 `runs/story_*/state.json` | **自有** |

## 一键成片主流程（创作工作流）

```
用户输入一句话创意 + 画风 + 时长档（镜头数上限）
  → [1] POST /project-generations（平台AI编剧）→ 轮询 → 读剧本正文（可视化：步骤条2）
  → [2] 剧本确认 → 规则/LLM 提取资产清单 → Seedream 生图（步骤条3，资产面板实时刷新）
  → [3] 拆镜（30镜上限）→ 每镜提示词卡可编辑（步骤条4，时间轴展示）
  → [4] produce：per-shot 影作提交（参考图=该镜引用的资产形象图，音频=可选 TTS/上传音色）
       → 并行轮询 → 下载各镜 → ffmpeg 拼接 → final.mp4（步骤条5/6）
```

状态机支持断点续跑：每步产物落盘 `runs/story_{id}/state.json`，任何阶段失败/中断后重调 `produce`/`autoRun` 会跳过已完成部分。

## 关键设计决策

1. **双供应商架构**：RunningHub（剧本/生图/镜头管理/转会）+ 自有 API（Seedream 生图/影作视频），`config.json → videoProvider/imgProvider` 一键切换。供应商故障（如平台提资产故障、余额耗尽）时主链路不中断。
2. **状态机 + 落盘**：所有长任务（平台异步任务/影作任务/TTS）的中间态持久化，服务重启后从断点继续，已完成阶段不重复计费。
3. **规则优先的拆镜器**：不依赖 LLM 也能拆镜（保证无 Key 可用），LLM 配置后自动升级为 AI 拆镜。
4. **资产入库复用**：每步产物（角色形象图/TTS 音频/分段视频）写入 `library.json` + `assets_store/`，跨创作复用。
5. **音轨替换而非对口型重绘**：中文配音需求最终以 `-c:v copy` 换音轨实现（画面像素级保留），因为当前所有可用的视频生成 API 都做不到"保留原画面只改口型"。
