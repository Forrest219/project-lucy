# REQ-0312 S2 终审与设计冻结记录

> 编号校正记录：PR #218 将提交 `33dd8a79c` 的企业价值指标套件统一登记为 REQ-0312，保留原评审基线、日期及结论。

| 字段 | 内容 |
| --- | --- |
| 评审对象 | `REQ-0312`（企业价值核心指标体系首批 8 项与 `lucy-ops` 数据面扩展，含前置缺陷 `LUCY-042`） |
| 评审日期 | 2026-12-24 |
| 代码基线 | 分支 `fix/req0286-v1p2-readiness-ux-and-lucy041`（`HEAD: c7a2b4c55`） |
| 评审套件 | Spec [`v0.2`](../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md) · Plan [`v0.2`](../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md) · Backlog [`REQ-0312`](../backlog/entries/REQ-0312-enterprise-value-kpi-and-lucy-ops-extension.md) · UAT [`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`](../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md) |
| 评审结论 | **PASS（S2 终稿确权，具备可交付开发条件；未改运行代码，待委托人 S3 开发授权）** |

## 1. 源码核验范围

本次 S2 独立终审逐行核验了 `REQ-0312` v0.1 草案所涉全部服务端源码与仓内门禁脚本：

- `webui/server/proxy/mcp-proxy.ts`（`:9535–9650`）
- `webui/server/ops-evidence/contract.ts`、`gov-filters.ts`、`governance-snapshot.ts`（`:120–148, :280–325, :955–985`）、`stock-digests.ts`
- `webui/server/proxy/audit.ts`（`:750–810, :1385–1555, :2380–2405`）、`audit-retention.ts`（`:108–118`）
- `webui/server/semantic-layer.ts`（`:551–728`）、`webui/server/completion.ts`
- `webui/config/ops-evidence/semantic-layer/lucy-ops/ops_calls.yaml`
- `scripts/lint-spec-docs.mjs`（`:1481–1510`）

## 2. 发现项与 v0.2 关闭清单

| 编号 | 严重度 | v0.1 缺口与源码证据 | v0.2 关闭措施 | 状态 |
| --- | --- | --- | --- | --- |
| **F1** | Blocker | `lint:spec-docs` 报错 `[interaction-contract]`：`scripts/lint-spec-docs.mjs:1493–1497` 要求豁免 Plan 的 `## 浏览器验证` 首行以 `不适用：` 开头，v0.1 带有列表前缀 `- 不适用：` | Plan v0.2 `## 浏览器验证` 首行改为 `不适用：...`（去掉 `- ` 前缀） | 已关闭 |
| **F2** | High | `mcp-proxy.ts:9575` 先调 `parseAndStripGovFilters(record.filters, { connectionId, sourceName })`，若省略顶层 `sourceName` 查询遗留源（如 `ops_calls`）并携 `gov.*`，将绕过 `gov-filters.ts` 的 fail-closed 拒绝；且 v0.1 伪代码漏覆盖字符串 `filters`、嵌套 `and/or` 树、`segments`、`order_by`/`orderBy`、`main.` 前缀及 SQL 单引号字面量剥离 | Spec §4.1 / §5 / SC-01 与 Plan T1 冻结：先提取并按 `legacySources`/`govSources` 分类，再调用 `parseAndStripGovFilters`（遗留源或混查携 `gov.*` 一律 fail-closed），并补全全语法提取与单引号字面量剥离；UAT `EVKO-01` 增加负向用例 | 已关闭 |
| **F3** | High | `governance-snapshot.ts:280–325` 使用 `CREATE TABLE IF NOT EXISTS` 创建 `ops_agents` / `ops_question_kpi_agents`，存量客户库升级后缺 `workload_class` 与 `materialized_at` 列，直接 `INSERT` 会抛 `no column named workload_class` | Spec §4.3 / SC-09 与 Plan T3 强制在 `ensureGovernanceSnapshotTables` 中追加幂等 `ensureColumn` 迁移，并补存量库升级单测 | 已关闭 |
| **F4** | High | `opsEvidenceSelfExclusionSql("access_log")`（`audit.ts`）依赖 `access_log.id`，无法套用于 `conversation_turns`；`OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS`（`audit.ts:1419`）未含 `"question_text"`；`OPS_EVIDENCE_SELF_PHYSICAL_TABLES` / `assertOpsEvidenceViewsSafe` / `governance-snapshot.ts:131` 硬编码 12 张源名 | Spec §4.2 / SC-04 / SC-09 与 Plan T2/T3 冻结 `ops_inquiries` 专属自排除谓词（保留 `REQ-0218` 前 `inquiry_access_class` 原生 `NULL`），`OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS` 追加 `"question_text"`，三处物理表集合统一从 `OPS_EVIDENCE_SOURCE_NAMES` 派生 | 已关闭 |
| **F5** | Medium | v0.1 伪代码虚构 `scanEnabledBusinessTablesWithSemantics`；真实代码库为 `semantic-layer.ts:727` `listSources(projectRoot, { skipAuthorizedCounts: true })` + `completion.ts` `computeCompletion(model)`（三态 `"not_started" \| "partial" \| "done"`） | Spec §4.3 / §5 / SC-06、Plan T3 与 UAT `EVKO-06` 对齐 `listSources` + `computeCompletion`，显式冻结 `0/1` 整数列 `is_enabled`、`is_semantically_defined`（`partial\|done`）、`is_semantically_done`（`done`）、`is_granted` | 已关闭 |
| **F6** | Medium | `audit.ts:2385` `percentile(values, p)` 未导出，且 `ops_monthly_retention` 未冻结独立 Cohort 扫描窗口（短周期 `gov.calendar_days = 7/30` 会截断 `prev_month_active_agents`） | Spec §4.2 / §4.3 / SC-03 与 Plan T2/T3 要求导出 `percentile`，并冻结 `ops_monthly_retention` 固定扫描以 `window.endIso` 锚定的近 6 个 CST 自然月（含前置基线月） | 已关闭 |
| **F7** | Medium | `stock-digests.ts`（Spec 20261104 H5）要求修改既有内置资产前先登记改前 SHA-256 摘要，否则存量客户升级误报 `OPS_EVIDENCE_ASSET_CONFLICT`；同时漏列 `wiki/lucy-ops/ops-questioning.md` 与 `audit-retention.ts` 新表留存矩阵 | Spec §4.4 / SC-09 与 Plan T3/T4 补齐 `stock-digests.ts` 摘要登记、`wiki/lucy-ops/ops-questioning.md` 同步及 `AUDIT_RETENTION_TABLE_MATRIX` 三张新表登记 | 已关闭 |

## 3. 门禁与边界核验

- **运行态代码零改动**：本轮仅变更 `docs/` 下 Spec、Plan、Backlog、UAT、Review 与四份台账索引，`webui/` 无任何改动。
- **数据建模约束核验**：全部布尔列严格采用 `INTEGER NOT NULL`（`0/1`），原生列 `inquiry_access_class` 不做静默回填。
- **仓内文档与台账门禁**：`npm run lint:spec-docs`、`npm run lint:inventory-stage`、`npm run lint:e2e-ledger` 对 `REQ-0312` 全部零告警通过。
- **下一步**：待委托人明示 **S3 开发授权**后，按 Plan v0.2 Wave 1–3 启动编码与隔离 Docker `lean` 档 UAT 实跑。
