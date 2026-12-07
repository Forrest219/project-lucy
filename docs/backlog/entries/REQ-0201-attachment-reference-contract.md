# REQ-0201：单据附件引用数据合同（Lucy 暴露引用，提供方管取件，Agent 受控取件与解析）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0201` |
| 类型 | `需求`（数据合同与三方分工，配置型；不含 Lucy 运行时代码） |
| 优先级 | `P1`（冷门专项能力，暂缓放行；不入既有核心分母） |
| 阶段 | `S1`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-07 委托人依[交叉审阅](../../reviews/2026-12-07-req0201-cross-review.md)明示**暂不放行**，回调至 `S1` 草案继续优化 ICP 与架构设计（目标：对普通 MCP 用户数据问询影响降至最低）；终稿未确权；未获开发授权；禁止改运行代码，且重新放行前禁止向共享／生产实例落地配置 |

## 来源与背景

- 提出日期／来源：2026-12-06／CEO 审批 Bot 项目（OA、每刻、SRM 统一只读接入，Bot 为 OpenClaw／Hermes 等自主 Agent）要求 Agent 能取得单据附件（合同正文、报价单等）；老板原话「附件内容：只拿到文件名，合同正文、报价单这些 AI 还读不到」。
- 现象或痛点：
  - Lucy 目前无法让 Agent 读取附件：MCP 工具结果只有 `text` 内容、Lucy 不原生支持 HTTP 接口、无文档解析依赖。
  - 乙方设计包的「路线 A」假设 Lucy 可挂 HTTP 工具转发取件，与 Lucy 现状不符。
  - 若在 Lucy 内新增取件工具，要承担出站网络、SSRF、体积上限、文本分页，且取件授权仍须提供方判定。
- 委托人裁定：
  - 2026-12-06：Lucy 经 MCP 暴露附件引用（元数据＋取件路径），由对方自主 Agent 经受控取件工具调取并本地解析，保持 Lucy MCP 聚焦数据；Lucy 只保证适配绝大多数标准 API，非标系统由对方二开对齐。
  - 2026-12-07（交叉审阅后拍板）：**本需求属冷门专项场景，不应成为普通 MCP 用户降低问数体验与系统稳定性的阻碍；暂不放行，回调 `S1` 持续优化 ICP 边界与架构设计，直到将对普通 MCP 用户的影响降至最低。**

## 期望方向（非实现承诺）

- 严格收敛 ICP 边界（仅限有独立附件网关＋自主 Agent 编排的专项客户），确立普通 MCP 用户零侵入四重红线：零 `_exposure` 台账、独立只读连接＋独立专用 Role、客户端取件包迁出 Lucy 服务端 `skills/`、单实例独立并发与标准治理配置通道。
- 废止依赖 `_exposure` 隐藏 `principal_id` 的旧方案 A，改为方案 B1（提供方按主体/角色发布严格 16 列受控只读视图，单据与引用双向隔离，彻底不触发全实例 `trimmed` 态与 KTX `composeOverlay` 风险）。
- 固定「业务单据行→`doc_id`→附件引用→提供方流式取件」两步穿透链；独立客户端窄工具凭隔离 `provider_bearer` 取件（流式体积上限即时中止、禁重定向、摘要 fail-closed、防文件名幻觉）。
- 重写 `ATT-11` 为共享栈普通业务 MCP 角色 100% 零退化硬门禁，待架构与夹具完成升级并过二次交叉审阅后，再由委托人裁决是否重新放行。

## 非目标与边界

- 不做附件正文读取、文本抽取、OCR、解压与格式转换；不做原件转发。
- 不在 Lucy 新增附件读取工具、HTTP connector 或出站取件；不修改 Lucy 运行时代码。
- 不依赖 `P1-26` 字段暴露台账，严禁在任何实例发布 `_exposure` 台账。
- 不为单一非标 SaaS 修改核心合同；不面向普通 BI／常规 MCP 问数客户默认启用。
- 不改 WebUI 与导航；不改 `data-qa-instructions.md`。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- Spec：[lucy-20261206-attachment-reference-contract-spec.md](../../specs/lucy-20261206-attachment-reference-contract-spec.md)（`S1｜v0.5-draft`）
- Plan：[lucy-20261206-attachment-reference-contract-plan.md](../../plans/lucy-20261206-attachment-reference-contract-plan.md)（`v0.5-draft`）
- 交叉审阅：[2026-12-07-req0201-cross-review.md](../../reviews/2026-12-07-req0201-cross-review.md)（暂不放行，回调 `S1`）
- UAT：[UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT](../../qa/uat/suites/attachment-reference-contract/suite.md)（历史 `v0.3-draft` 跑次 PASS WITH GAP；`v0.5-draft` 待重新放行后复验）
- 相邻条目：[REQ-0198 受治理语义数据 API](REQ-0198-governed-semantic-data-api.md)（入站只读 API，与本条的「引用」互补，不重叠）
