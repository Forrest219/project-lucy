# 路线图、核心方向与作战进度文档（`docs/roadmap/`）

本目录存放**非单功能施工计划**的治理与编排文档，包括：

- 产品线核心方向（如 `lucy-YYYYMMDD-lucy-0-40-core-direction.md`）
- 版本 Roadmap 进度 Checklist（如 `lucy-YYYYMMDD-lucy-0-40-roadmap-progress-checklist.md`）
- 跨迭代 / 跨功能依赖闭合 Taskboard 与作战进度板（如 `lucy-YYYYMMDD-*-taskboard.md`、`*-progress.md`）

**与 `docs/plans/` 的边界**：

- `docs/plans/` **只放功能或批次实施 Plan**（必须以 `-plan.md` 结尾，含 `状态 / 授权边界 / 验收` 元数据及 `目标 / 开工前置 / 验收 / 完成定义 / 风险` 五类小节）。
- `docs/roadmap/` 放上述方向、清单与作战进度板文档（`lint:spec-docs` 校验索引登记 `index`、头部 `状态 / 授权边界` 元数据 `metadata`、中文状态词 `status-vocab` 与作废句 `stale-status`，不强制 `-plan.md` 后缀与五段施工小节）。
- 脚手架：`npm run new:roadmap -- <slug> [--title "..."]`（实施 Plan 请用 `npm run new:plan -- <slug>`）。

## 0.45 客户集成验证安排（2026-12-28）

按[需求台勘误](../backlog/README.md#offline-20261228)，`20261228-r1` 保留 REQ-0230 已合入的治理统计修复，专项 UAT 独立跟进。REQ-030-089 的错误提示、手动重试及晚到终态查询修复顺延至 `v0.45.x`。两项均不阻断本次出包，实际结果见[测试台](../qa/uat/INDEX.md)。

<a id="neutral-046"></a>
## 中立数据平台 · 2026-12-30 规划调整

[需求池决定](../backlog/README.md#neutral-046) · [下一版本范围](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)。Lucy 统一语义、授权、只读访问和审计。已获准的数据源可独立消费，需加工的来源由 Moz 或其他生产方提供成品及完整性依据。查询成功或读到末页均不能证明业务数据已齐。待办与审批只作验收样例。

| 窗口 | 优先级和取舍 | 验证依据 |
|---|---|---|
| 0.46 | P1 核心 REQ-0198 Phase 1。优先跟踪 P0 REQ-0143 和 P1 REQ-0199、030-098、0179、0116。无新增功能 Spec | 同身份分别授权后，REST 与 MCP 口径一致，撤权生效，合法纯 MCP 仍可用。受控视图按引擎对照 |
| 0.47～0.48 | P1 REQ-0311、0318 顺延到此窗口评估，尚未指定交付版本。REQ-0207 继续按下节独立处理 | 核对企业身份与凭据职责、明细同步分页的实际边界和容量后决定是否拉取 |
| 0.50 及后续 | 沿用企业身份与跨平台授权规划（REQ-0362、0248～0250） | 分开验证现权、加工授权、成品消费和来源时效。结果可信度先对照 REQ-030-022、030-028、0356、0358、0250，不另设行业功能 |

0.46 的 12 月 29 日专项合同与主干历史稿分开追溯，见[范围单的同版核对要求](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)。排期调整不授予开发或验收权限。

<a id="req0207"></a>
## REQ-0207 版本安排（2026-12-28）

委托人已批准[上游只读 API 直连与 MCP 问数](../backlog/entries/REQ-0207-domestic-dashboard-api-data-assessment.md)延期。按[需求台勘误](../backlog/README.md#scope-errata-20261228)核算版本范围。此处只登记该需求的安排，未开新版本线。

| 版本 | 范围与决定 | 复核依据 |
|---|---|---|
| v0.45.0 | 移出核心、容量和验收分母，解除 REQ-0207 发版阻断。原有问数、权限及独立性能门禁照常执行 | [原范围单](../releases/v0.45.0-scope.md)未列此项。开发分支旧口径由本次裁定替代 |
| v0.46.0 | 独立分支修复和专项验证，暂缓合入，不承诺交付。对外语义数据 API 仍按 [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 独立规划 | [实施计划](../plans/lucy-20261227-api-source-mcp-plan.md) · [专项测试计划](../qa/uat/suites/api-source-mcp/special-test-plan.md) |
| v0.47.0 | P1 核心候选，固定操作与受限语义查询一起评估。候选验收合格后再裁定正式纳入，未达标继续返工 | [v1.0 合同](../specs/lucy-20261227-api-source-mcp-spec.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/api-source-mcp/suite.md) |

## 索引

| 文档 | 说明 |
|---|---|
| [Lucy 项目架构总纲](lucy-20261230-project-architecture.md) | **v0.1 · 全项目持续维护入口**。数据语义、业务本体、业务行动三阶段，Agent、Lucy、KTX 和 Moz 的职责，部署演进与待决问题 |
| [产品架构框架与 roadmap 对齐](lucy-20261212-product-architecture-framework.md) | v1.0.1 · 接入项目总纲。保留 REQ-0258 的 v1.0 确权基线，维护能力、权限、治理面的共同接口和冲突处理 |
| [Lucy 统一语义对象模型](lucy-20261230-unified-semantic-object-model.md) | v0.1 · 四类一等分析对象。关系、Source 和 Implementation、选路和等价性为讨论稿 |
| [Lucy 技术架构蓝图 · 从轻量单机到分布式高可用](lucy-20261230-technical-architecture-blueprint.md) | v0.1 讨论稿 · [REQ-0171](../backlog/entries/REQ-0171-control-data-plane-decoupling.md) 单机隔离与 [REQ-0139](../backlog/entries/REQ-0139-state-externalization-and-multi-replica-ha.md) 多副本预案的衔接。现行架构基线及立项条件保持不变 |
| [Lucy 状态管理与存储架构](lucy-20261230-state-and-storage-architecture.md) | v0.1 讨论稿 · 技术蓝图 T2–T4。状态归属、SQLite 与 PostgreSQL 行为等价、单一写入权与接管验收 |
| [Lucy 语义资产管理架构](lucy-20261230-semantic-asset-management.md) | v0.1 讨论稿 · 语义正文的编辑权威、Git/YAML 协作、发布与逐域迁移。沿用 [REQ-0118](../backlog/entries/REQ-0118-enterprise-scale-semantic-identity-and-metadata-store.md) 原有边界 |
| [从交互式 HTML 快照到可持续使用的数据应用](lucy-20261230-agent-app-hosting-roadmap.md) | [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [LUS-005](../stories/LUS-005-agent-app-hosting.md) · S0，首期仅 Lucy 数据，支持 ECharts 和隔离的自定义脚本。按阶段 0～4 规划，最早候选窗口 v0.50+，未排期。见[产品与架构决策记录](../design/design-2026-12-30-agent-app-hosting-decisions.md) |
| [LUS-001 从首次问数到次日复用](lucy-20261228-lus001-joint-iteration.md) | S0｜Lucy × Moz 联合 P0 分工与验收顺序，未排版本 · [评估](../reviews/2026-12-28-lus001-value-review.md) |
| [2026-12-27 502/503 稳定性收口总纲（Program Roadmap）](lucy-20261227-502-503-stability-closure-program.md) | **v1.0（2026-12-27，S3 开发授权已获得）**：统筹 REQ-0319（S3，本地 Docker 收口）、REQ-0327 v0.5 集成分支与腾讯云日测套件；记录 Codex CLI 评审修订、孤儿 A 口径、合并顺序与 G0–G5 门禁；腾讯云现场升级由专人复测；≠ 可上线 |
| [2026-12-25 现场故障修复总纲（Program Roadmap）](lucy-20261225-field-gap-remediation-program.md) | **v1.0（2026-12-25，S2 终稿已确权；2026-12-27 REQ-0319 已获 S3 开发授权）**：统筹 `v0.44.3` `REQ-0316` 紧急止血与后续列车；2026-12-25 委托人明示授予 `REQ-0316` 与 `REQ-0317` S3 开发授权；`REQ-0319` 于 2026-12-27 获 S3，`REQ-0318` 仍待分批授权；收口计划见 12-27 总纲；≠ 可上线 |
| [权限与授权体系总纲：设计蓝图发布计划](lucy-20261212-permission-authorization-blueprint.md) | **v0.3（2026-12-12，REQ-0258／S0）**：计划已批准并执行；权限总纲／产品框架v1.0经Codex CLI R2 READY发布；规则归属、冲突处理与14组正反设计走查完成，运行功能另行承接。 |
| [GitHub Releases 正式版+预览双通道（仅委托人可打）](lucy-20261211-github-releases-dual-channel.md) | **v0.4（2026-12-27）**：Latest=`vX.Y.Z`＋Pre-release=`vX.Y.Z-rc.N`；正式正文 Features／Fixes／Changelog；**只有 xingchen 可打**。≠ 开发授权；≠ 可上线；不代替 P1-51。原二期已拆至 REQ-0332，暂缓开发。 |
| [平台运维可问题库（lucy-ops 升级盘点）](lucy-20261209-platform-ops-askable-question-bank.md) | **v1.2（2026-12-09）**：102 条；本流只做**数据统计**可问（保留 N-10／N-11）；能力探查／reindex 操作不管。Codex R1–R3。≠ Spec／开发授权。 |
| [lucy-ops SQLite 缺陷／gap／优化计划](lucy-20261209-platform-ops-sqlite-gap-upgrade.md) | **v1.0（2026-12-09）**：对照定稿 100 问盘点 audit.sqlite 中 `ops_*` 与 `config_change_log`；缺陷／缺口矩阵／波次优化。≠ 开发授权。 |
| [治理面统一架构合同（Agent／角色／令牌三页）](lucy-20261209-governance-plane-unified-architecture.md) | **v1.1（合同层 2026-12-09 Codex CLI 终审 r14 `READY WITH NITS`；v1.1 记 D5-F 执行）**：REQ-0171／0172／0173／0143 的共同上位约束——唯一所有者矩阵、差集登记表、统一准入、读写模型与反笛卡尔积规则、波次门禁；§12 设计附录待 W2／W3 开发授权前另行终审；承接项 D5-F 已执行。≠ 开发授权；≠ 可上线。 |
| [v0.42.0 发版范围单](../releases/v0.42.0-scope.md) | **历史产品线**（2026-12-11 自 tag `v0.41.0` 开出 `lucy-v0.42`／`0.42.0`）：生产止血快车；现行 0.42 维护线为 `release/0.42`。≠ 开发授权；≠ 可上线。 |
| [v0.40.0 正式发版与 v0.41.0 开线切版](lucy-20261208-v040-release-and-v041-cutover.md) | **v1.0（2026-12-08 批准执行）**：发布点 `c74a61a6`＝客户包构建修订；下一活跃线曾为 `lucy-v0.41`／`0.41.0`（不跳到 0.45）；现已 tag `v0.41.0`（Latest）并开出 `lucy-v0.42`。≠ 核心完成；≠ 可上线。 |
| [Lucy 0.45 UX/UI 统一与体验升档方向](lucy-20261207-lucy-0-45-ux-ui-unification.md) | **v0.2（S1 战略方向，不是功能 Spec，不授权实现）**：7 分组／28 入口；1/4、2/4 已在 `v0.45.0` 收口；3/4、4/4 余量推迟至 `v0.45.x`。子项现行阶段以 [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) 及四份子 Spec 为准。规范层级已注明：全局设计基线是 `webui/docs/design-system/README.md`，本文件不是全局设计标准；`/help` 按 `21-patterns-docs-site.md`。≠ 开发授权；≠ 可上线。 |
| [v0.40 在途条目推进到 S5：依赖关系与分批计划](lucy-20261206-v040-s5-batch-plan.md) | v0.3 草案（2026-12-06）：目标 `v0.40.0` 的 30 条在途条目加 3 条 0.35 锁仓必判补证的依赖图、批 0–4（批 2 拆为 2A／2B）加两条并行轨的分批建议、8 项待裁定决策；附[交互版 Canvas](assets/lucy-20261206-v040-s5-batch-plan.canvas.tsx)。≠ 开发授权；≠ 可上线。 |
| [0.35 遗留中间态（S3／S4.1／S4.2）处置单](lucy-20261206-stalled-intermediate-stage-triage.md) | v0.4（2026-12-06）；11 条停滞项去向已批准；第 5 节 9 条 S5 证据缺口已裁定去向；≠ 开发授权；≠ 可上线。 |
| [S2／S3／S4 依赖闭合 Taskboard](lucy-20261203-s2-s3-s4-dependency-taskboard.md) | v1.1，Codex CLI 审阅后定稿（2026-12-03）。按 Lane／门禁／Batch 编排；不新增开发授权，不改变 UAT 现值。 |
| [S2／S3／S4 依赖闭合 · 作战进度板](lucy-20261203-s2-s3-s4-dependency-progress.md) | **连续作战活进度**（门禁＋TB 状态）。合同仍以 Taskboard 为准；开发台／UAT 仍以 Spec／INDEX 为准。 |
| [Lucy 0.40 升级核心方向](lucy-20261204-lucy-0-40-core-direction.md) | **v0.5（不是功能 Spec，不授权实现）**：`0.40` **三核 check**＝架构跃迁 × 万表可用性 × 明确数据连接支持；五道闸；四波次；B 硬水位＝发现 ≥1 万／启用 ≥8 千／宽角色 ≥5 千；4 类连接（SQLite／ClickHouse／DuckDB／SQL Server）须达 `verified`（Hive 已于 2026-12-08 移至 0.45）。[审阅](../reviews/2026-12-04-lucy-0-40-core-direction-codex-review.md)。**≠ 开发授权；≠ 可上线** |
| [Lucy 0.40 Roadmap 进度 Checklist](lucy-20261204-lucy-0-40-roadmap-progress-checklist.md) | **v0.3 统领／实时监控表（`REQ-0195`）**：数据区由 `npm run pm:gaps:sync` 从各唯一真源自动聚合（五闸＋四波＋连接矩阵＋体验雷达＋实时 Gap）。**≠ 可上线** |
| [Lucy AI 准确率飞轮演进路线图（P1 0.45/0.46 / P2 0.50+）](lucy-20261206-ai-accuracy-flywheel-roadmap.md) | **v0.2（S1 战略蓝图，不是功能 Spec，不授权实现）**：对标《AtScale for AI: Technical Overview》v274，按容量与因果序规划 `0.45`／`0.46`（`P1-0` `REQ-0199` 净表探查修剪 → `P1-3` Canary/`REQ-030-025` 整包 + `P1-4` CoModel → `P1-1/P1-2` 记忆消歧 + 0.46 核心 `REQ-0198` Phase 1）与 `0.50+`（Live Report MVP、固化端点、缓存聚合与深层计算），拍定 ADR-1＝A、ADR-2＝A。2026-12-28 委托人批准 `REQ-0199`、`REQ-0116`、`REQ-0198` Phase 1 自 `v0.45.0` 推迟至 `v0.46.0`；`REQ-030-025` 留 `v0.45.0`。**≠ 开发授权；≠ 可上线** |
