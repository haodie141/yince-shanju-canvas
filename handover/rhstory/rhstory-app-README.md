# AI 短剧工厂（rhstory-app）— RunningHub AI漫剧 API 套壳网站

对齐 RH 剧场设计语言的深色工作台。四个视图：**成片工作台**（剧本→成片全流程）、**成片转会**（中文成片→换语言/换欧美人物/对口型）、**资产库**（跨项目管理资产与镜头 + 全局参考素材库）、**任务记录**。

## 启动（Windows）

```bash
cd "E:\video project\youtube视频工作\rhstory-app"
node server.js
# 浏览器打开 http://localhost:3311
```

要求：Node 18+、**FFmpeg**（转会模式需要，加入 PATH）、零第三方 npm 依赖。

## 成片转会（🔁 完整工作流）

1. **① 上传成片** mp4（自动切片，每段 ≤15 秒——平台对视频参考的硬限制）
2. **② 人物参考**（三种来源）：
   - **参考素材库点选**：预置 22 张 AI 生成的欧美化角色设定图（霸总/学生/御姐/反派/保镖/护士/母亲等短剧常见类型），全部转会任务共享复用，点缩略图选中即挂为"参考图1/2/…"
   - **AI 生成**：输入名称+外观描述（英文更佳），约 ¥0.8/张，生成后自动入库
   - **上传图片**：png/jpg/webp
   - 或勾选「自动匹配」：不选人时 AI 自动从库中挑选/生成欧美主角
3. **③ 音色参考**：上传目标语言配音样本，**超过 15 秒自动裁剪到 13 秒**（实测 15.05s 会被服务端拒绝，参考音/视频均限 2~15 秒）
4. **④ 参数**：目标语言（英/日/韩/中）/切片长度/段数上限/视频引擎（17 选 1）/自定义指令（留空则按设定自动组装：画面复刻 + 角色替换为参考图N + 换语言 + 口型匹配）
5. 全程可视化：步骤条 + 日志 + **分段视频预览** + 成片在线播放/下载；失败段自动重试一次

每镜头参考挂载：视频 1 + 人物图 ≤4 + 音频 1（平台单镜头参考 ≤10 条）。`node gen_batch.js` 可批量扩充人物库。

## 成片工作台（🎬）

剧本四要素输入（场景/人物/动作提示/对白，不要出现"第X镜"等分镜词）、画幅、镜头数上限、**画风选择器（306 个画风全部带预览图，可搜索）**、**资产生图引擎（47 个）与视频引擎（17 个）自由选择**、五阶段步骤条实时进度、失败自动重试 + 断点续跑。顶部有平台「提取资产」故障提示。

## 资产库（🗂）

- **参考素材库**：全局人物参考图管理（生成/上传/删除），转会任务共用
- **项目资产**：选择平台账号下任意项目/剧集，浏览资产与镜头；**创建资产**（CHARACTER/SCENE/PROP）、**上传形象图**、**重新生成资产图**（可自定义提示词，约 ¥0.8/张）、**改设定**、**多候选选图/选视频**、**改台词**、**单镜重生成**——全部走通用 API 透传（/api/rh/*），服务端持有 Key。资产接口字段已逐一用真实 API 验证。

## 任务记录（📋）

成片任务 + 转会任务统一列表，点击回看进度与成片。

## 平台硬限制备忘（实测）

- 视频/音频参考单个 2~15 秒；图片参考可 URL 直挂（≤100MB 视频）；POST /files 直传 ≤10MB
- 资产类型必须大写 CHARACTER/SCENE/PROP；图片历史字段 {imageId,url,selected}，上传图自动 selected
- PATCH /assets/{id} 支持 {name,description}；PATCH /shots/{id} 支持 {description,dialogue,durationSeconds}
- 素材模式（material:true）生成的视频不写入镜头视频历史，从任务 result.videoUrl 取
- URL 查询串中文必须 URL 编码（前端 URLSearchParams 已处理）
- 资产/镜头生图约 ¥0.76/张（NANO_PRO_G2_T2I）

## 配置（config.json）

```json
{
  "apiKey": "企业Key（仅服务端持有）",
  "base": "https://story.runninghub.cn/aivideo/open/v1",
  "apps": {
    "assetImage": "NANO_PRO_G2_T2I_OFFICIAL",
    "shotImage": "NANO_PRO_G2_I2I_OFFICIAL",
    "video": "SEEDANCE_2_FAST_MULTIMODAL_VIDEO"
  }
}
```

**后续把生视频切换到便宜资源**：改 `apps.video` 为平台应用目录（GET /catalog/apps?capability=VIDEO）里更便宜的应用码即可；前端无需改动。

## 目录结构

```
rhstory-app/
├── server.js          # HTTP 服务 + API 路由（端口 3311）
├── config.json        # Key / 应用码配置
├── library.json       # 参考素材库（自动生成，22 张人物已入库）
├── gen_batch.js       # 批量生成库人物脚本
├── lib/
│   ├── rh.js          # 开放API客户端（鉴权/轮询/上传）
│   ├── pipeline.js    # 一键成片状态机
│   ├── remake.js      # 转会状态机（三类参考+自动裁剪+拼接）
│   └── library.js     # 参考素材库（自动匹配/AI生成/上传）
├── public/            # 前端（原生 HTML/JS/CSS）
└── runs/              # 运行状态快照（remake_* 为转会任务）
```

## 已知问题（2026-12-05 起观察）

**平台 Open API 的「提取资产」服务故障**（与调用方无关，已排除所有变量）：

- ASSET_EXTRACT / PROJECT_REEXTRACT 任务 RUNNING 数十秒~数分钟后 FAILED，`DRAMA_REQUEST_FAILED 资产提取失败，请稍后重试`
- PROJECT_IMPORT 等其他 LLM 任务正常，失败任务未扣费
- **建议向 RunningHub 客服反馈**，附失败任务号：tk_2XH8t0sAOO1、tk_2XH99pdVY2b、tk_2XH9PUuPQzR、tk_2XH86lbpgri、tk_2XH7VSaCLT8
- 平台恢复后无需改代码：断点续跑即可全链路出片

## 费用提示

- 生图约 ¥0.76/张；大头是镜头生视频（SEEDANCE_2_FAST）；转会全片费用 = 段数 × 单段视频费
- 正式出片前先用「只转前 N 段」小样确认效果
