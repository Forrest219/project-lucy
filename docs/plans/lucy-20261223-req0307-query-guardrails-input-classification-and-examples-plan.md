# REQ-0307 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0307 查询护栏前置校验、LUCY-037 输入错误归类与 explicit_table_required 示例/维度修复 Plan |
| 文档类型 | 实施计划 Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Agent-B1（Coder）/ `kscc` |
| 委托人 | 项目委托人（REQ-0307 S2 终审与 S3 开发授权） |
| 基于材料 | [REQ-0307 需求正文](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md)、[REQ-0307 Spec](../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md)、[S2 独立终审与闭环确权记录](../reviews/2026-12-23-req0307-s2-review.md) |
| 适用范围 | REQ-0307 在 `v0.44.1` 列车的 S3 实施步骤、验证命令与完成定义 |
| 输出位置 | `docs/plans/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-plan.md` |
| 阶段 | S5 |
| 状态 | S5｜v1.0（PR #202 已合入 `main`；2026-12-23 完成隔离 Docker `lean` 纯 MCP UAT **PASS** 收口，见 [`2026-12-23-req0307-s5-closure-record.md`](../reviews/2026-12-23-req0307-s5-closure-record.md)） |
| 需求 ID | [REQ-0307](../backlog/entries/REQ-0307-query-guardrails-input-classification-and-examples.md)（P0，目标列车 `v0.44.1`） |
| 授权边界 | 已获 S3 开发授权；禁止修改 `docs/backlog/README.md`、`docs/releases/` 或执行 `git commit` |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AR-05 |
| 配对 Spec | [REQ-0307 Spec](../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md) |
| S2 独立终审 | [`docs/reviews/2026-12-23-req0307-s2-review.md`](../reviews/2026-12-23-req0307-s2-review.md) |
| 验收 | 纯 MCP 自动化单测（SC-01 至 SC-06）＋ `npm --prefix webui run typecheck`；最低充分夹具档 `lean`，不触及 WebUI |

## 1. 目标

在本地语义清单前置拦截不存在的 `measures` / `dimensions` 与 `measures[].expr` 子查询，统一输入错误反馈分类为 `input` / `retryable:false` / `fix_input`，补齐 `granularity_type_mismatch` 及新增 reason 码在反馈、恢复、审计三处映射一致性；修正 `explicit_table_required:<empty>` 的候选 `examples` 按 `connectionId` 过滤并补齐可重放参数，同时将空来源 `failureDimension` 改为 `"用法与语义"`。

## 验收

- SC-01–SC-06 对应单测全绿（186/186 PASS）及 `tsc --noEmit` 零错误。
- `node scripts/lint-spec-docs.mjs` 与 `node scripts/uat/check-e2e-ledger.mjs` 零违规。

## 2. 开工前置

1. ~~完成 [REQ-0307 Spec](../specs/lucy-20261223-req0307-query-guardrails-input-classification-and-examples-spec.md) §7 三个待确认项的 S2 裁定~~ —— 已完成，结论见 Spec v1.0 §7 与 [S2 独立终审](../reviews/2026-12-23-req0307-s2-review.md)。
2. ~~完成独立评审（结论落 `docs/reviews/`）与 S2 终稿确权，获得委托人 S3 开发授权~~ —— 已完成：结论落 [`docs/reviews/2026-12-23-req0307-s2-review.md`](../reviews/2026-12-23-req0307-s2-review.md)，S2 通过并获 S3 开发授权。
3. 从最新 `origin/main` 切出单任务短分支（当前 `fix/req0307-query-guardrails`），不混入版本号提交。

## 2.1 S2 闭环裁定约束（P1-01~P1-05）

| 编号 | 实施约束 | 对应步骤 |
|---|---|---|
| P1-01 | `granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 纳入 `respondInvalidArguments` 路由（统一输入护栏原因集合），确保 feedback + recovery 注入生效 | 步骤 1、2、3 |
| P1-02 | 维度/指标存在性校验剥离最后一个点号前缀、跳过含 `(` 或空白的 SQL 表达式；仅在纯语义标识符且清单有正面声明时拦截 | 步骤 1 |
| P1-03 | `measures[].expr` 子查询基于词法扫描（跳过单/双引号字符串字面量、反引号标识符与 SQL 注释），仅令牌级 `SELECT` 拦截；合法嵌套括号不误杀，不可解析保守放行 | 步骤 1 |
| P1-04 | `explicit_table_required:<empty>` 候选源按 `originalArgs.connectionId` 归一化过滤，缺 `connectionId`/`sourceName` 候选跳过；每条 `example.args` 显式含 `connectionId` 与 `sourceName` | 步骤 3 |
| P1-05 | 仅 `reason === "explicit_table_required:<empty>"` 精确分支将 `failureDimension` 设为 `"用法与语义"`；其余拒绝分支保持 `"权限拒绝"`，全量回归既有单测 | 步骤 3、4 |

## 3. 实施步骤、文件改动清单与验证方式

> 每个步骤后附单测验证方式；命令均在仓库根目录执行（`webui` 的 `test` 脚本为 `vitest run --maxWorkers=1`）。

1. **Wave 1 — 本地语义清单前置校验（`query-guardrails.ts`）**
   - 修改 `webui/server/proxy/query-guardrails.ts`：
     - 新增 `guardFieldRefsAndMeasureExprSubquery`：仅在目标来源可唯一解析且调用方授权可见时，校验 `dimensions[].field` 与 `measures` 名称；返回 `stop`，固定 `reason` 为 `invalid_dimension_field` / `invalid_measure_field` / `measures_expr_subquery_forbidden`，`failureDimension: "用法与语义"`，`data: { reason, retryable: false, ... }`。
     - **P1-02**：存在性校验严格复用 `guardFilterFields` 归一化与豁免策略——剥离最后一个点号前缀（支持 `sourceName.`、`connectionId.source.` 限定名），跳过含 `(` 或空白的 SQL 表达式；仅对纯语义标识符且 `declaredMeasures` / `declaredColumns` 有正面声明时拦截。
     - **P1-03**：`measures[].expr`/ad-hoc 字符串表达式子查询识别采用词法扫描，跳过单/双引号字符串字面量、反引号标识符与 SQL 注释，仅检测令牌级 `SELECT`（含 `WITH ... SELECT` / `(SELECT ...)`）；`sum(round((a + b), 2))`、`CASE WHEN (...)` 等合法嵌套括号放行，不可解析保守放行。
     - 在 `applyLucyCallGuard` 的 `lucy_query` 分支中，于 `guardGranularityTypeMismatch` 之后、`guardFilterFields` 之前接入；保持既有函数顺序与前序拒绝优先。
     - 不覆盖、不改写既有 `REQ-0137` 行权限受保护源拒绝码路径。
     - **P1-01**：导出统一输入护栏原因集合（含既有 filter 码与上述新码 + `granularity_type_mismatch`）。
   - 验证：定向运行 `npm --prefix webui run test -- server/__tests__/query-guardrails.test.ts`；在 `webui/server/__tests__/req0307-query-guardrails.test.ts` 新增 SC-01 / SC-03 用例，断言拦截 reason、`data.retryable = false`、未调用上游，以及限定名、SQL 表达式/字符串字面量/注释、正面知识缺失不误拒。

2. **Wave 2 — 三处归类映射一致性**
   - 修改 `webui/server/proxy/inquiry-feedback.ts`：在 `LOCAL_REASON_CATEGORY` 增加 `granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 均映射 `"input"`；为 4 码补充专用清晰中文原因/下一步文案，保持精确查表，不使用正则/子串猜测。
   - 修改 `webui/server/proxy/detail-recovery.ts`：在 `recoveryForPlanningDenial` 的 `fix_input` 条件集合加入上述 4 个 reason 码（返回 `asker / fix_input / not_started / not_executed`）。
   - 修改 `webui/server/proxy/audit-classification.ts`：将上述 4 个 reason 码加入 `VALIDATION_REASONS`，确保 `classifyErrorCategory` 产出 `validation_failed` + `"用法与语义"`（`explicit_table_required:<empty>` 既有映射保持）。
   - 验证：定向运行 `npm --prefix webui run test -- server/__tests__/inquiry-feedback.test.ts server/__tests__/detail-recovery.test.ts`；在 `webui/server/__tests__/req0307-query-guardrails.test.ts` 新增 SC-02 / SC-06 用例，对四码逐一断言三模块输出一致。

3. **Wave 3 — `explicit_table_required:<empty>` 示例与失败维度修复（`mcp-proxy.ts`）**
   - 修改 `webui/server/proxy/mcp-proxy.ts`（`buildDenialRepairPayload`，L10007–L10204）：
     - **P1-01**：将 `granularity_type_mismatch`、`invalid_measure_field`、`invalid_dimension_field`、`measures_expr_subquery_forbidden` 纳入 `respondInvalidArguments` 路由（统一输入护栏原因集合），补齐信封注入。
     - **P1-04**：`candidateSources` 过滤条件追加：请求 `originalArgs.connectionId` 存在时，仅保留 `connectionId` 归一化匹配的可见来源；缺 `connectionId` 或 `sourceName` 的候选跳过；每条 `example.args` 显式确保含 `connectionId`（请求值或候选值）与 `sourceName`，`examples` 结构维持 `{ source, args }`。
     - **P1-05**：仅 `reason === "explicit_table_required:<empty>"` 精确分支将 `failureDimension` 设为 `"用法与语义"`（含同函数维修闭包维度分流）；`explicit_table_required:<table>` 及同函数其他权限拒绝分支保持 `"权限拒绝"`。
   - 验证：定向运行 `npm --prefix webui run test -- server/__tests__/failure-dimension.test.ts server/__tests__/denial-repair-hint.test.ts server/__tests__/mcp-proxy-acl.test.ts`；在 `webui/server/__tests__/req0307-query-guardrails.test.ts` 新增 SC-04 / SC-05 用例，覆盖多连接过滤、可重放参数、空/命名表维度分流。

4. **Wave 4 — 回归汇总与门禁核对**
   - 验证命令：
     - `npm --prefix webui run test -- server/__tests__/req0307-query-guardrails.test.ts server/__tests__/query-guardrails.test.ts server/__tests__/query-filter-field-validation.test.ts server/__tests__/lucy-query-correctness-guards.test.ts server/__tests__/inquiry-feedback.test.ts server/__tests__/failure-dimension.test.ts server/__tests__/denial-repair-hint.test.ts server/__tests__/mcp-proxy-acl.test.ts`
     - `npm --prefix webui run typecheck`
     - `npm --prefix webui run test`（全量服务端单测，收口前）
     - `npm run lint:spec-suite`、`npm run lint:spec-docs`、`npm run lint:e2e-ledger`（开发台状态/台账镜像同步后）
   - 本轮 S3 实施仅修改 Spec、Plan、运行代码与单测；按委托人要求禁止修改 `docs/backlog/README.md`、`docs/releases/` 或执行 `git commit`（台账镜像由后续授权阶段统一处理）。

## 浏览器验证

不适用：本需求仅涉及服务端 MCP Proxy 查询护栏、错误反馈映射与 ACL 拒绝修复载荷，不改变用户可见 WebUI 表面，默认不做前台浏览器验证。

## 4. 完成定义

1. SC-01 至 SC-06 单测全部 PASS，覆盖 `FP16-01/02/03/04` 对应场景与 `infer_unique / infer_ambiguous` 观察项。
2. `npm --prefix webui run test` 与 `npm --prefix webui run typecheck` 通过。
3. S3 阶段按治理要求同步 Spec v1.0、Plan v1.0 与 `e2e-ledger.md`（本轮禁止修改 `docs/backlog/README.md` 与 `docs/releases/`，需求池现值镜像与门禁核对在后续授权阶段处理）。

## 5. 风险与回滚

- **风险 1（正面知识缺失误拒）**：清单对来源无声明或来源不可解析时若贸然拒绝，会破坏合法问数主路径；实现必须以「仅有正面列/指标声明才拒绝」为硬约束，并由 SC-03 守护。
- **风险 2（子查询识别误判/漏判）**：`measures[].expr` 词法识别若把字符串字面量里的 `SELECT` 误判，或漏掉嵌套子查询；按 S2 裁定与词法器能力处理，必要时保守放行交既有路径，严禁引入对上游错误正文的正则归因。
- **风险 3（RLS 边界漂移）**：新增护栏不得抢先覆盖 `REQ-0137` 既有拒绝码与查询形态限制；由 SC-03(c) 守护。
- **回滚**：改动限于服务端代理纯函数与 ACL 拒绝修复载荷，不涉及数据库 Schema 或持久配置格式变更，单 PR 可无损回滚。
