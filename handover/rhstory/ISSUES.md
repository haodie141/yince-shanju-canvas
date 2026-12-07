# 当前问题与后续处理清单（交接同事）

> **定位说明**：下面的 P0-1（RunningHub 欠费）只影响「成片转会」冗余模式；**核心「一键成片」已完全走自有 API（Seedream 生图 + 影作视频），不受其影响**。P0-2（提资产故障）同样仅影响转会首步，创作工作流已绕行。请优先处理与一键成片相关的 P1/P2 项。

## P0 阻塞项

### 1. RunningHub 平台余额耗尽（欠费状态）
- 现象：任何视频生成任务（SEEDANCE/HAILUO H3/H3 RH Enhanced）提交即报 `605 您的账户余额不足`；账面显示 ¥10 但实际为延迟结算欠费。账单（GET /bills）滞后不反映视频扣费。
- 影响：**转会模式整体不可用**（转会完全依赖平台素材模式生成）；创作工作流不受影响（已切自有 API）。
- 处理：① 充值 RunningHub 企业账号（账号 13276480637，Key 在 config.json）后转会恢复；② 或长期方案：将转会也迁移到影作 API（需解决"输入视频+参考图"的 img2video 通道，影作当前仅支持图生视频，不支持视频参考）。
- 附失败任务号（向平台客服反馈提资产故障时可一并问）：tk_2XH8t0sAOO1、tk_2XH99pdVY2b、tk_2XH86lbpgri、tk_2XH7VSaCLT8

### 2. 平台 ASSET_EXTRACT（提取资产）服务故障
- 现象：`ASSET_EXTRACT`/`PROJECT_REEXTRACT` 任务运行数十秒~数分钟后 FAILED（`DRAMA_REQUEST_FAILED 资产提取失败`），2026-12-05 起持续。PROJECT_IMPORT 等其他 LLM 任务正常，失败未扣费。
- 影响：平台式"确认剧本+拆场次"不可用；创作工作流已用自有规则拆解器绕行，平台转会流程的首步仍依赖它。
- 处理：向 RunningHub 客服反馈；恢复后创作工作流可选重新启用平台提取。

### 3. 对口型（音频驱动口型替换）无可用通道
- 已实测并排除：影作无 replace/lipsync 产品（全部价格档 400/402 实测）；jimeng 端点 reference_audios 字段被网关 400 拒绝；RunningHub 素材模式+音频=重绘画面（用户已否决）；GPU6 LatentSync 服务器 SSH 不可达（27.115.18.166:18159 banner 超时，疑似下线）。
- 当前替代：音轨替换（画面不动，口型不对齐）。成片8 为该方案样例。
- 后续方向：① GPU6 恢复后部署 LatentSync/Wav2Lip 做真对口型；② 或采购对口型 SaaS（如 HeyGen API 类）；③ 或推动影作补充 replace/lipsync 产品。

## P1 体验/质量问题

### 4. TTS 音色单一
- 当前 edge-tts `zh-CN-YunyangNeural` 单音色，多角色对话无区分，情感平淡。
- 方向：火山 TTS 情感音色（按角色分配）、或影作/即梦的音色克隆；台词-音色映射存资产库。

### 5. 分镜拆解为规则版
- `naiveSplitShots` 正则状态机能覆盖四要素/工业剧本，但提示词质量依赖剧本原文，缺少景别/运镜的专业化改写。
- 方向：配置 LLM（config.llm）后走 AI 拆镜（代码已预留，`generateShots` 自动升级）。

### 6. 生成画面角色一致性
- 跨镜角色一致性靠"每镜挂同一批资产形象图"近似保证，Seedream 形象图之间的角色长相仍有漂移。
- 方向：角色首帧链（上一镜尾帧作下一镜 first_frame，jimeng 支持）已在影作能力范围内，未实现。

### 7. 前端单文件体量
- app.js 约 1100 行原生 JS，多视图状态混杂。
- 方向：如需长期迭代建议拆模块或迁移 Vite+框架；当前零依赖方案便于交付运行。

## P2 待办

- [ ] 启动网站.bat 在无 Node 环境机器上的安装引导
- [ ] 影作 API Key 轮换与余额监控告警（当前手动 admin 充值）
- [ ] 转会模式迁移影作（依赖其视频参考能力上线）
- [ ] 音频资产在资产库前端 UI 的展示（library.json 已有 audio/clips 数据，前端只展示 cast）
- [ ] project-generations 的 stylePresetId 与多集剧本支持（当前只取第 1 集）

## 账号/凭据位置

- RunningHub Key：`config.json → apiKey`（账户 13276480637）
- 影作 API：admin（api.shanju.media，充值/客户管理）→ 客户 duanju_factory → Key `config.json → shanju.apiKey`（客户余额充值走 admin 接口，需 Cookie+X-CSRF-Token+Idempotency-Key）
- 火山方舟（Seedream 生图）：`config.json → ark.apiKey`
- LLM（未配置）：`config.json → llm`
