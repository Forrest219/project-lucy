# REQ-0391：访问日志 Trace 路径按调用维度筛选泄漏鉴权失败（含 401）记录修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0391` |
| 类型 | `缺陷` |
| 优先级 | `P1`（不入既有核心分母；独立缺陷排期，预估 ≤ 0.5 人周） |
| 阶段 | `S5` |
| 目标版本 | `v0.46.0`（同列车非核心缺陷修复，不改变 `REQ-0198` 唯一功能阻断项地位） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2027-01-01 委托人明示终稿确权（S2｜v1.0）并授予 S3 开发授权推进至 S5（Claude Code 落地实现，Antigravity 独立 CR 与隔离 UAT 验收，完成后 commit 发 PR 至 `main`，暂不合并 `main`）；同日完成 [S5 功能合同收口](../../reviews/2027-01-01-req0391-s5-closure-record.md)（≠ 可上线） |

## 来源与背景

- 任务：治理方与运维方（P2·权限授权面／P3·运行观察面）在 WebUI `/admin/audit`「调用流水」标签页按工具名（`tool`，如 `lucy_query`、`data_query_run`）、访问等级（`accessGrade`）或其他调用专属维度排查具体调用时，期望列表与计数仅反映匹配的 `access_log` 调用记录，不混入 `auth_failure_log` 中与该调用筛选无关的独立 `auth_failure` 记录（以 401 令牌鉴权失败为主要代表，亦含 404／405／403 入口拒绝记录）。该入口为默认调用路径（`Audit.tsx:2738` 默认发 `GET /api/admin/audit?traceSchema=1&...`，且不携带 `includeAuthFailures=0`）。
- 证据：源码核实的既有 P1-01 合同回归（基线 `origin/main` @ `7a042b5cb`，无外置生产事故回执，属默认 `traceSchema=1` 路径直接可达的代码缺陷）。① 旧路径 `webui/server/admin/audit.ts:4782-4810,5567-5571` 已按 P1-01 合同在调用专属筛选下默认排除 `auth_failure_log`（见 `auth-failure-timeline.test.ts:242-263`），但其 `CALL_SCOPED_ACCESS_GRADES` 遗漏 `browse`/`prepare`/`ask`/`control`/`unclassified` 五个现行合法 `AccessGrade`（见 `usage-classification.ts:406-413` 与 `Audit.tsx:3432-3448`），反而保留已废弃的 `metadata`/`governance`/`protocol`；② 默认执行的 Trace 路径 `webui/server/admin/audit-inquiry-trace-query-core.ts:3635-3651`（`mergeCallsWithAuthFailures`，被 `runCallsFastPath:3774` 与 `runCallsStream:3879` 共用）仅判断 `filters.includeAuthFailures !== "0" && filters.includeAuthFailures !== "false"`，完全忽略 `tool`、全部调用专属维度与 6 项 Trace 专属维度；③ `buildAuthFailureWhere`（`audit-inquiry-trace-query-core.ts:1838-1851` 与 `audit.ts:4752-4775`）未对 `tokenHashPrefix` 施加 `token_hash_prefix = ?` 精确条件，导致按令牌前缀排查时混入其他令牌及空令牌的鉴权失败记录；④ `req0314-audit-sql-pagination.test.ts:87-91,698-703` 测试辅助函数在未传 `includeAuthFailures` 时默认填充 `"0"`，掩盖了上述缺省回归。
- 决定：`继续`。属默认路径直接可达、影响明确且改动收敛（预计 ≤ 0.5 人周）的 P1 合同回归，安排在 `v0.46.0` 独立轻量修复闭环，并与后续 MCP 工具名筛选改版共享 `tool` 筛选零 `auth_failure` 泄漏协同不变量。

## 任务与依据

- 用户或 Agent 的任务、消费侧或治理侧、原本可达的主路径：治理侧与运维侧管理员通过 `/admin/audit`「调用流水」或管理 API `GET /api/admin/audit?traceSchema=1` 按 `tool`／`accessGrade` 等维度排查调用。原本在旧路径已具备 P1-01 调用过滤隔离（但遗漏 5 个现行访问等级），且默认无调用筛选时间线（Spec 162 §8 / SC-21）及显式 `includeAuthFailures=1|true` 仍保留独立 `auth_failure` 展示。
- [愿景](../../governance/vision.md) §1、§5、§6 及适用的架构和设计依据：对齐愿景 §1 面向企业的数据治理与全链路留痕目标，以及 [架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) `AR-02`、`AR-05`、`AR-06` 与 [权限总纲](../../design/design-2026-12-12-permission-authorization-architecture-spec.md) `AUTH-10`（审计与导出权限边界）；仅修复只读审计查询过滤口径，不新增 MCP 工具、不改变权限裁决、不触碰 WebUI 页面控件或导航 IA。
- 保留、推迟或舍弃的内容，批准记录或待裁定事项：2027-01-01 委托人批准保留 `REQ-0391`、目标 `v0.46.0` 起草 Spec 套件经 Codex CLI 独立评审（最多 3 轮，无阻断则定稿 S2）。保留默认时间线既有独立计数与 `LIMIT/OFFSET` 双源分页语义、保留显式 `includeAuthFailures=1|true` 能力、保留 `auth_failure_log` 原表与 v1 证据包 `auth_failure_log.csv`（v2 维持原文件集合不变）；不扩大到旧路径与 Trace 既有的调用 SQL 差异重构、全量鉴权失败独立翻页或前端改造；不与未排期的 WebUI MCP 工具名专项强绑定。
- 可观察的改善、拒绝与合法路径验收：Trace 与旧路径按 `tool`、全部 7 个现行 `AccessGrade` 及各自生效的调用专属维度筛选且未显式传 `includeAuthFailures=1|true` 时，返回精确命中的非空目标调用、零 `eventType: "auth_failure"` 且 `authFailureCount === 0`；默认时间线与显式 `includeAuthFailures=1|true` 保留 `auth_failure`；`tokenHashPrefix` 仅匹配目标令牌；未认证访问维持 401 拒绝且合法管理员恢复可查。

## 期望方向（非实现承诺）

- 抽离零主线程依赖的纯函数模块 `webui/server/admin/audit-auth-failure-filter.ts`，按 `mode: "legacy" | "trace"` 分别对齐旧路径与 Trace 路径的实际生效过滤条件（含编译期穷尽的 7 个现行 `AccessGrade`），严守 `REQ-0301` 只读 Worker 隔离。
- 在 Trace 与旧路径的 `buildAuthFailureWhere`（含 `countAuthFailures`／`queryAuthFailures` 公开签名）同步补齐 `token_hash_prefix` 精确过滤，并补齐不传 `includeAuthFailures` 的回归单测与 `/admin/audit` 前台浏览器防回退验证。
- 与后续 MCP 工具名展示/筛选专项保持协同不变量：无论 `tool` 传入旧名、规范名或别名集合，只要启用工具筛选且未显式开启 `includeAuthFailures=1|true`，均不混入 `auth_failure` 记录。

## 非目标与边界

- 不修改 `webui/src/` 页面布局、文案、筛选控件、旧版 Summary 请求或一级/二级导航 IA。
- 不修改 `auth_failure_log` 写入路径、表结构/索引或证据包 v1／v2 的文件集合。
- 不重构既有调用 SQL 差异（如旧路径与 Trace 对 `accessGrade=all`、`includeProtocol=1` 或 `key` 解析的既有实现），不新增独立的全量鉴权失败分页能力。
- 不改变 `GET /api/admin/audit/turns`、`GET /api/admin/audit/facets` 或 MCP 问询执行热路径。
- 不把 `REQ-0391` 变为 `v0.46.0` 核心阻断项，也不挤占 `REQ-0198` 指标接入范围。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md](../../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md)
- 配对 Plan：[lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md](../../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md)
- 测试台套件：[UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER](../../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md)
