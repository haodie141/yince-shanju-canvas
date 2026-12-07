# AI 短剧工厂（rhstory-app）开发日志

> 项目：基于 RunningHub AI漫剧开放 API + 自有影作视频 API 的套壳网站
> 周期：2026-12-05 ~ 2026-12-07
> 交付：`rhstory-app/`（零依赖 Node 18+ 单服务），一句话一键成片 + 成片转会双模式
> **开发重心**：一键成片（创作工作流）是核心功能；转会模式为早期验证的冗余备份，仅存档不上线

## 时间线

### Day 1（12-05）RunningHub API 跑通与套壳起步

- **API 摸底**：从 story.runninghub.cn 前端 JS chunk（CifTY5rk.js）解析出完整 OpenAPI 规范（16 组 98 端点），确定一键成片流水线：`project-imports → asset-extractions → assets/{id}/image-generations → storyboards → shot-image-generations → shot-video-generations → films`。
- **鉴权/计费确认**：企业 Key（Bearer），余额 ¥100，限流 20 QPS；64 位整数以字符串返回；列表接口 cursor 分页。
- **关键发现 1（剧本格式）**：平台 `script-detections` 会把含"第X镜/镜头"字样的文本判为分镜脚本，导致资产提取失败。剧本必须为标准影视剧本四要素（场景/人物/动作提示/对白）。
- **关键发现 2（阻塞）**：平台 `ASSET_EXTRACT`（提资产）服务持续 FAILED（`DRAMA_REQUEST_FAILED 资产提取失败`）。10 次对照实验排除全部我方变量（新旧项目/长短剧本/有无画风/显式 PUT script/episode 级与项目级接口），确认平台侧故障，未扣费。**该故障贯穿全程未恢复**，倒逼出"手动建场次/镜头"绕行路径。
- **套壳网站 v1**：零依赖 Node（`server.js + lib/rh.js + lib/pipeline.js + public/`），一键成片状态机、断点续跑、失败重试、306 画风选择器、媒体代理。

### Day 1 下午 转会模式（成片→换语言/换人）

- **能力验证**：扒原站 `/ai-comic/repaint` 前端，确认原站有完整 remake 内部接口族（`/aivideo/remake/*`：上传→解析→对白/身份确认→换声→逐镜重生成→导出），但 **Open API 未暴露任何 remake 端点**。
- **开放 API 替代路径跑通**：手动建 project→episode→scene→shot（绕开 ASSET_EXTRACT），`POST /files`（purpose=VIDEO）挂镜头参考，`SEEDANCE_2_FAST` 素材模式 + `promptOverride` 生成。**硬限制：参考视频/音频单个 2~15 秒**。
- **实测**：12s 中文片段 → 5.1s 英文重演，画面相似度 73%（无关帧基线 38%），~165s/镜。
- **转会网站化（v2/v3）**：上传成片→ffmpeg 切片（≤15s）→逐段挂"视频+人物图+音频"三类参考→逐镜转会→拼接。人物参考库（22 张 AI 生成欧美化角色）+ 音色参考（超 15s 自动裁 13s）+ 自动匹配。

### Day 2（12-06）创作工作流 + 自有 API 接入

- **平台 AI 编剧接入**：`POST /project-generations {idea}`——一句话创意 → 平台 AI 写完整剧本并自动建项目/分集；剧本正文经 `GET /episodes/{id}/script/versions[/{versionId}]` 读回。**这是平台提供的唯一 LLM 能力，免费额度内**。
- **分镜拆解器自研**（平台 storyboards 接口依赖故障中的提资产）：兼容两种剧本格式的规则拆解器——标准四要素（场景：/动作提示：）+ 工业剧本（`1-2 晨 内 祠堂院子` 场次头 + `△` 动作行 + `角色名：台词`），台词归前一镜，30 镜上限。
- **额度危机**：视频生成延迟结算导致账面余额与实际不符，SEEDANCE/H3 系列全部报 `605 余额不足`。**决策：切换自有影作 API**。
- **影作 API（api.shanju.media）全链路跑通**：admin 建客户→充值→发 Key。双端点：
  - `/v1/video/generations`：video-fast（极速版 ¥0.06/s@768p）/cinema-a/b/overseas-a/b/seedance2.0/2.5 系列，1-15s，reference_images 1-9 + reference_audio
  - `/v1/jimeng/video/generations`：Seedance_2.5_flash 专用，4-30s，参考图须 Base64（即梦拉不动外链签名 URL），**提交返回 HTTP 202 也算受理**
- **Seedream 生图接入**：火山方舟 `ark /api/plan/v3/images/generations`（Seedream-5.0-pro/flash/5.5 自选，默认 pro；size 最小面积 921600px），替代平台 NANO 生图（¥0.76/张）。
- **三份成片交付**：15.4s / 40.4s（8 镜整集）/ 64.0s，全部走网站一键流程（平台剧本+Seedream 生图+影作出片），总成本约 ¥7.4。
- **音频中文替换定案**：用户否决视频模型"首帧延续重绘"（画面走样）；影作无 replace/lipsync 产品（全部价格档实测）；GPU6 LatentSync 服务器 SSH 下线。**定案=音轨替换**：edge-tts 中文配音（atempo 压速对齐镜时长）→ ffmpeg `-c:v copy` 换音轨 → 画面像素级不动。台词语言参数化（`dialogueLang` 默认中文，修复英文版根因——原模板写死"用英语自然说出"）。
- **资产入库**：`library.json` 扩展 audio/clips 类别 + `assets_store/`，各步产物（31 角色形象图/4 段 TTS 配音/6 段分段视频）入库可复用。

## 关键踩坑清单（按杀伤力排序）

1. **RunningHub 视频扣费是延迟结算**：账面余额不实时反映，bills 也滞后，直到 `605 余额不足` 才发现欠费。
2. **影作 jimeng 提交返回 HTTP 202**：也是受理（task 已创建并预扣费），只认 200 会丢任务。
3. **即梦拒绝外链签名 URL 参考图**：统一下载转 Base64 传入。
4. **拼接前必须删除旧 shot/out/final 文件**：旧文件复用导致成片时长/内容不更新（两个模块都修过）。
5. **CSS `display` 覆盖 `hidden` 属性**：弹层关不掉（`.modal-mask[hidden]{display:none!important}` 修复）。
6. **镜号/idx/TTS 文件名三方编号错位**：配对必须以 state 的 `outFile` 权威映射为准（踩坑三次）。
7. **URL 查询串中文必须编码**，否则请求挂起无响应。
8. **平台剧本格式检测**：剧本含"镜头"字样会被判为分镜脚本，资产提取失败。
