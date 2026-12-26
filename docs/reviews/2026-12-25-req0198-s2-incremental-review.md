# REQ-0198 受治理语义数据 API（Phase 1）S2 增量终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，分支 `docs/v045-req0314-0199-0198`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md)（v1.0） · [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md)（v1.0） · [需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [术语标准](../../webui/docs/00-product-terminology-standard.md) |
| 前序审阅 | [2026-12-08 KSXC CLI 独立终审报告](2026-12-08-req0198-governed-semantic-data-api-ksxc-final-review.md)（F1–F5 与二次交叉审阅 N1–N4 已于 `v0.4-draft` 全部吸收） |
| 审阅结论 | **READY（S2 终稿确权）** |
| 授权边界 | 委托人 2026-12-25 批准补齐 S2 前置缺口并完成增量复核升 S2；本轮仅做文档定稿与术语登记，**未修改任何运行代码，未获 S3 开发授权，UAT 维持 `NOT RUN`，≠ 可上线** |

## 1. 本轮增量复核与 4 项 S2 前置缺口闭环

| 检查项 | 结论 | 闭环依据 |
|---|---|---|
| 前序 KSXC 终审（F1–F5）与 N1–N4 复核 | ✅ 已吸收 | `v0.4-draft` 已补齐 D3 `segments` 与严格子集边界、D4 `/openapi.json` 豁免 `{ data, meta }` 信封、D7 pure additive `channel` 列与 `inferred_turns`/MCP 监控隔离、`/admin/agents/:userId`（`E25`–`E32`）与协议中性「最近访问」文案，以及 SC-06 `target-3m` 数据夹具档。 |
| 缺口 1：新术语登记 | ✅ 已闭合 | 已在 `webui/docs/00-product-terminology-standard.md` §3 正式登记「语义数据 API」（`Data API`，禁用「万能 SQL 接口」「直连网关」）与「接入协议」（`protocols`，禁用「通道」）。 |
| 缺口 2：Spec §7 Q2–Q4 闭环冻结 | ✅ 已闭合 | Q2 裁定不提供纯 MCP 配置工具开通；Q3 裁定 Phase 1 不纳入 `lucy_read_source`/`lucy_freshness`；Q4 冻结初始配额基线（`LUCY_DATA_API_MAX_CONCURRENCY = 4`、按 Token 限流 `60 req/min` 突发 `15`、鉴权前粗限流全局 `240 req/min` / 单 IP `120 req/min`、`LUCY_DATA_API_MAX_ROWS = 5000`、`LUCY_DATA_API_QUERY_TIMEOUT_MS = 15000`）及 SC-06 退化门槛（KTX 队列深度与 MCP 审计写入 P95 退化 ≤ 20%，S3 隔离 Docker 压测校准）。 |
| 缺口 3：交互评审 Q1–Q6 签字 | ✅ 已闭合 | 核验 `/admin/tokens`、`/admin/tokens/new`、`/admin/agents/:userId/tokens/new`、`/admin/agents/:userId` 交互合同与 `E1`–`E32`，无导航 IA 变更、无双 primary 冲突，Q1–Q6 全部标记通过。 |
| 缺口 4：索引漂移修复与 `v0.44` 代码兼容性复核 | ✅ 已闭合 | 修正 `docs/README.md` 与 `docs/plans/README.md` 原先停留在 `v0.2-draft` 的滞后镜像，统一对齐至 `S2｜v1.0`；核实 `main @ 2a8feae9` 中 `webui/server/proxy/mcp-proxy.ts` 仍保留 `lucy_query`／`lucy_catalog` 规范形与 `field-exposure.ts`、`authorization-barrier.ts`，Phase 1 REST 协议适配边界无破坏性漂移。 |

## 2. 终审判定

**READY（S2 终稿确权）**。`REQ-0198`（Phase 1，定位 `v0.45.0` W3 Stretch，带宽不足可无损顺延 `v0.50.0`）达成设计冻结。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线。
