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
| 0.46 | P1 核心 REQ-0198 指标接入。优先跟踪 P0 REQ-0143 和 P1 REQ-0199、030-098、0179、0116。单查和分页均未挂车 | 同身份分别授权后，REST 与 MCP 口径一致，撤权生效，合法纯 MCP 仍可用。受控视图按引擎对照 |
| 0.47～0.48 | P1 REQ-0311、0318 顺延到此窗口评估，尚未指定交付版本。REQ-0207 继续按下节独立处理 | 核对企业身份与凭据职责、明细同步分页的实际边界和容量后决定是否拉取 |
| 0.50 及后续 | 沿用企业身份与跨平台授权规划（REQ-0362、0248～0250） | 分开验证现权、加工授权、成品消费和来源时效。结果可信度先对照 REQ-030-022、030-028、0356、0358、0250，不另设行业功能 |

<a id="req0198"></a>
### REST Semantic API · 分项交付

[现行裁定](../backlog/README.md#req0198-split) · [专项路线图](../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [LUS-003](../stories/LUS-003-programmatic-data-consumption.md)。[REQ-0198 受治理语义指标 API](../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [REQ-0385 受治理原始明细单次查询](../specs/lucy-20261231-rest-semantic-detail-spec.md) · [REQ-0386 受控明细分页与批量对账](../specs/lucy-20261231-rest-semantic-paging-spec.md)。0198 v1.7 为 S3（开发授权已获得），0385、0386 为 S1（未授权开发）。三项 UAT NOT RUN。F6 仅约束 0386。显式 split＋WAL，默认迁移另议。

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
| [指标能力演进路线图（0.46 修复 → 0.47 → 0.50）](lucy-20270101-metric-capability-roadmap.md) | **v0.1（2027-01-01，S0 占位排期草案）**：[REQ-0375](../backlog/entries/REQ-0375-metric-discovery-match-and-failure-hints.md) 0.46 缺陷修复；REQ-0394、0395 为 0.47 迭代优化占位，REQ-0396 占位；REQ-0207 为 0.47 核心。≠ 开发授权。 |
| [从普通 HTML 个人报告到可持续使用的数据应用](lucy-20261230-agent-app-hosting-roadmap.md) | [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [LUS-005](../stories/LUS-005-agent-app-hosting.md) · S0，六域十三项，B1 分两项需求。v0.50 验证、v0.51～v0.56 为候选窗口，未排期。A1（`REQ-0393`）已完成 M1 S5 收口，[A3 交互增强](../backlog/entries/REQ-0399-interactive-snapshot-reports.md) 与 [受控导出 PDF](../backlog/entries/REQ-0397-hosted-report-pdf-export.md) 另列 S0。 |
| [应用托管 Demo MVP 综合交付及验收清单](lucy-20261231-app-hosting-demo-mvp-checklist.md) | REQ-0373 · A1（`REQ-0393`，S5）与 B1-a（`REQ-0398`，S1）独立验收后联验，[B1-b](../backlog/entries/REQ-0387-enterprise-sharing-governance.md) 另列 S0。静态 M1 已完成 Docker UAT 收口（PASS WITH FINDINGS），M2 维持 NOT RUN、未排期。 |
| [LUS-001 从首次问数到次日复用](lucy-20261228-lus001-joint-iteration.md) | S0｜Lucy × Moz 联合 P0 分工与验收顺序，未排版本 · [评估](../reviews/2026-12-28-lus001-value-review.md) |
| [2026-12-27 502/503 稳定性收口总纲（Program Roadmap）](lucy-20261227-502-503-stability-closure-program.md) | **v1.0（2026-12-27，S3 开发授权已获得）**：统筹 REQ-0319（S3，本地 Docker 收口）、REQ-0327 v0.5 集成分支与腾讯云日测套件；记录 Codex CLI 评审修订、孤儿 A 口径、合并顺序与 G0–G5 门禁；腾讯云现场升级由专人复测；≠ 可上线 |
| [2026-12-25 现场故障修复总纲（Program Roadmap）](lucy-20261225-field-gap-remediation-program.md) | **v1.0（2026-12-25，S2 终稿已确权；2026-12-27 REQ-0319 已获 S3 开发授权）**：统筹 `v0.44.3` `REQ-0316` 紧急止血与后续列车；2026-12-25 委托人明示授予 `REQ-0316` 与 `REQ-0317` S3 开发授权；`REQ-0319` 于 2026-12-27 获 S3，`REQ-0318` 仍待分批授权；收口计划见 12-27 总纲；≠ 可上线 |
| [产品架构框架与roadmap对齐](lucy-20261212-product-architecture-framework.md) | **v1.1（2026-12-31）** 同步 ADJ-033。v1.0（REQ-0258）经 Codex CLI R2 READY 确权；MCP／权限／治理面共同框架、规则归属、共同接口、差集和roadmap接入。 |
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
| [REST Semantic API 排期与合同核对](lucy-20261229-rest-semantic-api-roadmap.md) | 0198 v1.7 指标为 0.46.0 唯一功能阻断项，0385 单查和 0386 分页未挂车。0198 为 S2，0385、0386 为 S1，三项 UAT NOT RUN。 |
| [Lucy AI 准确率飞轮演进路线图（P1 0.45/0.46 / P2 0.50+）](lucy-20261206-ai-accuracy-flywheel-roadmap.md) | **v0.2（S1 战略蓝图，不是功能 Spec，不授权实现）**：对标《AtScale for AI: Technical Overview》v274，按容量与因果序规划 `0.45`／`0.46`（`P1-0` `REQ-0199` 净表探查修剪 → `P1-3` Canary/`REQ-030-025` 整包 + `P1-4` CoModel → `P1-1/P1-2` 记忆消歧 + 0.46 核心 `REQ-0198` Phase 1）与 `0.50+`（Live Report MVP、固化端点、缓存聚合与深层计算），拍定 ADR-1＝A、ADR-2＝A。2026-12-28 委托人批准 `REQ-0199`、`REQ-0116`、`REQ-0198` Phase 1 自 `v0.45.0` 推迟至 `v0.46.0`；`REQ-030-025` 留 `v0.45.0`。**≠ 开发授权；≠ 可上线** |
