# 企业价值核心指标体系（首批 8 项）与 `lucy-ops` 数据面扩展 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v0.3 |
| 稳定 ID | REQ-0312 |
| 阶段 | S4.1 |
| 日期 | 2026-12-24 |
| 架构对齐 | MCP §4.1 · MCP §6.3 · AUTH-02、AUTH-06 · 治理面 §2 |
| 状态 | S4.1｜开发授权已获得（2026-12-24）；T1–T4 运行代码与单测已交付并完成自 CR，见 [2026-12-24 实现 CR](../reviews/2026-12-24-req0312-implementation-cr.md)；UAT NOT RUN；Docker／T5 实跑按委托人指示 SKIPPED；配对 Spec [v0.3](../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md)；≠ 可上线 |
| 授权边界 | 2026-12-24 委托人授权 S3 运行代码开发：严格按 Spec／Plan 推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证。开发基线叠在 REQ-0230 PR #221。T5 及受影响场景 MIP 另需实跑授权。不改动非 `lucy-ops` 业务查询热路径、不改动 WebUI 导航 IA、不暴露 `question_text` 或凭据列 |
| 验收 | Spec SC-01–SC-09（`LUCY-042` 治理源名提取与 `gov.*` fail-closed、W0 视图列与 `ops_inquiries` 专属自排除、W2 三张新物化表与 `0/1` 标志位、存量库 `ensureColumn` 平滑升级与 `stock-digests.ts` 零冲突、禁止列安全门禁、非 `lucy-ops` 零回归）；开发及实跑分别授权后按本 Plan T1–T5 及 [`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`](../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md)（夹具档 `lean`）执行 |
| 主 Spec | [REQ-0312 Spec](../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md) |
| 终审记录 | [REQ-0312 S2 终审记录](../reviews/2026-12-24-req0312-v03-s2-final-review.md) |
| 关联 | [REQ-0312 Backlog](../backlog/entries/REQ-0312-enterprise-value-kpi-and-lucy-ops-extension.md) · [实现 CR](../reviews/2026-12-24-req0312-implementation-cr.md) · [`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`](../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md) |

## 目标

在不改动 WebUI 导航 IA、不侵入业务查询热路径、不泄露客户问数原文的前提下，修复 `LUCY-042` 并扩展 `lucy-ops` 的只读视图与 W2 治理物化表，使委托人批准的首批 8 项企业价值核心指标中的 **7 项全量指标（M1–M7）＋ M8 P95 时延**均可通过标准 MCP `data_query_run` 按固定窗口可复算产出。

## 开工前置

1. **S2 终稿确权（已完成）**：已完成源码级独立终审（闭合交付前复审 11 项），评审结论已落盘 [REQ-0312 S2 终审记录](../reviews/2026-12-24-req0312-v03-s2-final-review.md)。
2. **S3 开发授权（已获得）**：2026-12-24 委托人明示授权进入运行代码开发，推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证。
3. **前置缺陷状态核对**：确认 `X-01`（HTTP `GET` 404 剔除出 `defaultUsageConditionSql()`）的并行修复进度；无论合入与否均须证明 GET 404 不进入 Q。开发基线叠在 REQ-0230 PR #221／`21aad220`，不从尚未包含 D1–D4 的 `origin/main` 开工。

## 实施波次与原子任务（Wave 1–3）

### Wave 1：代理层治理源解析与 `gov.*` 校验顺序修复（`LUCY-042`）

#### T1：复用 [REQ-0230 D1–D4](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) 关闭 LUCY-042
- 基线检查 `mcp-proxy.ts` 唯一源、两段 ACL、最终合取、绑定释放及同会话恢复。若依赖未合入，标注 T1 阻塞，单独跟踪 REQ-0230，不将本项授权外推。
- `gov-filters.ts` 按 Spec §4.1 校验形状、顶层预解析、剥离后解析来源并复查适用性。禁止任意正则猜源和多治理源注入。
- `ops-evidence-governance-closure.test.ts` 增补 EVKO-01/11 全部正反例、拒绝零物化、16 源分类与纯 MCP 重试。

### Wave 2：SQLite 视图、安全门禁与 W2 治理物化表扩展

#### T2：扩展 `ops_calls` 视图、新增 `ops_inquiries` 视图并收口安全门禁
- **涉及文件**：
  - `webui/server/proxy/audit.ts`：
    - `ops_calls` 补 `call_access_class`/`effective_turn_id`/`usability_status`；
    - 新建 `ops_inquiries` 视图（按 Spec §4.2 以 turn 和 user 关联 access_log，再以 access_log_id 关联 access_log_sources，复用默认分类及物理名兜底，保留 `REQ-0218` 前 `inquiry_access_class` 原生 `NULL`，不暴露 `question_text`）；
    - `OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS` 追加 `"question_text"`；
    - `OPS_EVIDENCE_SELF_PHYSICAL_TABLES` 与 `assertOpsEvidenceViewsSafe` 改为从 `OPS_EVIDENCE_SOURCE_NAMES` 统一派生；
    - 导出 `percentile(values: number[], p: number): number | null`。
  - `webui/server/__tests__/ops-evidence-views.test.ts`（覆盖 `ops_inquiries` 自排除、`question_text` 禁止列断言与 `NULL` 保留）

#### T3：扩展 `ops_agents` / `ops_question_kpi_agents` 存量库平滑迁移并新增 3 张 W2 物化表
- **涉及文件**：
  - `webui/server/ops-evidence/governance-snapshot.ts`：
    - `ensureGovernanceSnapshotTables` 为 `ops_agents` 与 `ops_question_kpi_agents` 追加幂等 `ensureColumn`（`workload_class TEXT NOT NULL DEFAULT 'interactive'`、`materialized_at TEXT NOT NULL DEFAULT ''`）；
    - 自排除物理表集合改为从 `OPS_EVIDENCE_SOURCE_NAMES` 统一派生；
    - 按 Spec §5 隔离原代与扩展代，在扩展代查缓存前计算语义摘要，更新键与命中校验。`semantic-layer.ts` 增治理专用严格读取模式，事务外 await 预读、前后复核版本，事务内同步写，漂移丢弃。单测命中、overlay 增改删、读取失败、并发漂移、旧代回收和绑定释放。
    - 新增 `ops_semantic_coverage`（复用 `semantic-layer.ts` `listSources(projectRoot, { skipAuthorizedCounts: true, strictSnapshot: true })` 与 `completion.ts` `computeCompletion`，写入 `0/1` 整数列 `is_top20` 及 `is_enabled`/`is_semantically_defined`/`is_semantically_done`/`is_granted`，并写 successful_query_count，单测双人口、去重、并列及空集）；
    - 新增 `ops_latency_daily`（全 Q、ok、有效样本三计数分离，含空值单测，复用 `audit.ts` 导出的 `percentile` 计算 `p50_ms`/`p95_ms`）；
    - 新增 `ops_monthly_retention`（独立于短窗口，以 `window.endIso` 锚定扫描近 6 个完整 CST 自然月（不含当月） + 前置基线月）。
  - `webui/server/proxy/audit-retention.ts`（`AUDIT_RETENTION_TABLE_MATRIX` 登记 `ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention` 为 `keep` / `deletable: false` / `keep-as-is`）
  - `webui/server/__tests__/ops-evidence-governance-closure.test.ts`（含旧版无 `workload_class` 列 SQLite 平滑升级迁移回归单测）

### Wave 3：契约、语义层资产、Stock Digests 与端到端验收

#### T4：同步 `contract.ts`、语义层 YAML、Skill/Wiki 文档与 `stock-digests.ts`
- **涉及文件**：
  - `webui/server/ops-evidence/contract.ts`（扩展 `OPS_EVIDENCE_LEGACY_SOURCE_NAMES`、`OPS_EVIDENCE_W2_SOURCE_NAMES`、`OPS_EVIDENCE_FROZEN`）
  - `webui/server/ops-evidence/stock-digests.ts`（按 Spec 20261104 H5 登记被修改既有内置文件 `_schema/main.yaml`、`ops_calls.yaml`、`skills/lucy-ops/ops-questioning.md`、`wiki/lucy-ops/ops-questioning.md` 修改前的 SHA-256 摘要，防止存量升级触发 `OPS_EVIDENCE_ASSET_CONFLICT`）
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/_schema/main.yaml`
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_calls.yaml`
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_inquiries.yaml`（新建）
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_semantic_coverage.yaml`（新建）
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_latency_daily.yaml`（新建）
  - `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_monthly_retention.yaml`（新建）
  - `webui/config/ops-evidence/skills/lucy-ops/ops-questioning.md` 与 `webui/config/ops-evidence/wiki/lucy-ops/ops-questioning.md`
  - `webui/server/__tests__/ops-evidence-assets.test.ts`、`ops-evidence-connection.test.ts`

- 核对 `admin/role-templates.ts`、`admin/ensure-system-formal-roles.ts`、`ops-evidence/connection-block.ts` 与角色模板测试。按 D22 仅缺则创建，补 Owner 显式授权、复验、回退说明及原厂/定制/缺失三态回归。同步 §3.1 全公式示例。

#### T5：隔离 Docker `lean` 档 UAT 实跑与 Day-0 核验
- 按 `UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS` 另获实跑授权后在 `lean` 档 Docker Compose 栈执行 `EVKO-01`–`EVKO-15`，落盘 `runs/` 报告并记录局部对照耗时。

## 浏览器验证

不适用：本条为纯服务端 MCP Proxy 与 `lucy-ops` 只读数据面扩展，不新增或修改任何 WebUI 路由、页面或前端交互控件，免前台浏览器验证；以纯 MCP 客户端实跑 `UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS` 为准。

## 验收

- 单元测试覆盖 SC-01–09（含 Q 分类、跨月、重试、Top 20%、分位数与角色三态），以下套件及新增测试全绿：`ops-evidence-views.test.ts`、`ops-evidence-governance-closure.test.ts`、`ops-evidence-assets.test.ts`、`ops-evidence-connection.test.ts`、`ops-evidence-acl.test.ts`。
- 真实进程 UAT：`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`（`EVKO-01`–`EVKO-15`）在隔离 Docker `lean` 档通过纯 MCP 客户端实跑 全部必测 `PASS`，满足 Spec SC-01–SC-09，并通过 Spec 指定的受影响场景 MIP。
- 文档与台账门禁：`npm run lint:spec-docs`、`npm run lint:inventory-stage`、`npm run lint:e2e-ledger` 全绿。

## 完成定义（Definition of Done）

1. Wave 1–3 代码与单测合入，禁止列安全断言全绿（含 `question_text`/Token/密码/IP）。
2. `lucy-ops` 现存环境平滑升级后，无需人工重建即可自动通过 `ensureColumn` 补齐新列与新视图/物化表，且未改动的存量内置资产经 `stock-digests.ts` 登记后零 `OPS_EVIDENCE_ASSET_CONFLICT`。
3. 受影响场景 MIP 证据齐全，UAT 跑次报告落盘 `docs/qa/uat/suites/enterprise-value-kpi-lucy-ops/runs/`，测试台 `INDEX.md` 标记 `PASS`，三台账同步推进至 `S5`。

## 风险

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| **快照物化耗时放大**：新增 3 张 W2 表可能拖慢 `rebuildGovernanceSnapshotAtomic` | 首次查询 `lucy-ops` 响应变慢 | `ops_latency_daily` 与 `ops_monthly_retention` 按各自窗口读取，禁止短窗截断 M2；UAT `EVKO-07` 记录真实重建耗时，超过 2s 排查并复测，禁止拆散单代事务；按 Spec 执行受影响场景 MIP |
| **客户存量 `lucy-ops` 资产冲突**：升级修改既有内置 YAML/Markdown 触发 `OPS_EVIDENCE_ASSET_CONFLICT` | 新表或新指标口径未自动镜像到内容根 | T4 强制先将改前 SHA-256 摘要写入 `stock-digests.ts`（Spec 20261104 H5），仅对客户真实手动修改的文件保留冲突保护不覆盖 |
| **与 `X-01` 未同步合入导致 M1/M4 含噪声** | 有效 DAU 与查数成功率偏低 | 按 §3.1 强制限定工具，含噪则阻断 |
