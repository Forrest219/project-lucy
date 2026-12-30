# REQ-0372 指标绑定规范来源输出、`data_query_run` 字符串过滤前缀规范化、上游错误留痕与 `op=between` 契约对齐 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0372` |
| 台账号 | 无 |
| 需求台 | [REQ-0372](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) · 缺陷 P1（不入既有核心分母）· 目标版本 `v0.45.1` |
| 目标版本 | v0.45.1 |
| 独立终审 | [REQ-0372 S2 独立对抗终审与闭合记录](../reviews/2026-12-30-req0372-s2-independent-review.md) · 2026-12-30 |
| 验收夹具 | [lean](../qa/uat/suites/req0372-string-filter-prefix-and-between/fixtures.md)（见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，复用已有具名卷，小批量自建隔离数据） |
| 配对 Spec | [lucy-20261230-string-filter-prefix-and-between-contract-spec.md](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [需求正文](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S5｜功能合同已收口（SC-01～SC-11 隔离 Docker `lean` 纯 MCP 与跨方言单测 PASS，见[收口记录](../reviews/2026-12-30-req0372-s5-closure-record.md)；≠ 可上线） |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1、完成 S2 独立终审并明示授予 S3 开发授权（含代码实施、单测与隔离验收；切版与发布另行授权） |
| 验收 | [UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN](../qa/uat/suites/req0372-string-filter-prefix-and-between/suite.md) · SC-01～SC-11 · **PASS**（[2026-12-30 跑次](../qa/uat/suites/req0372-string-filter-prefix-and-between/runs/2026-12-30-req0372-lean-mcp/report.md)）；功能合同收口不表示可上线 |
| 输出位置 | `docs/plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md` |

## 目标

落实配对 [Spec](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md)（v1.0，S2 终稿已确权，目标 `v0.45.1`）的四项闭环目标，彻底消除 2026-12-30 现场迫使用户手工贴 5 条协议规避提示词的前提：① 输出端 `metric_search` / `metric_get` 按已授权元组唯一解析原大小写规范 `sourceName` 与 `query_measure_ref`（G0）；② 输入端在 `aclCheck` 前纯语法展开结构化 `op=between` 为 `gte`/`lte` 并补全兼容别名的 Schema `enum`（G5-A），在 `aclCheck` 后以独立词法器规范化复合字符串 `filters` 与 `measures` 中的合法 `schema.source.col`、取消聚合静默放行并仅对用户过滤执行字符串字段护栏（G1–G3）；③ `data_query_explain` 复用前置字段护栏并输出 `filter_diagnostics`（G5-B）；④ 在任何响应改写前采样原始上游载荷修复审计 `errorDetail`，维持 `REQ-0219 D8` `sqlMissingReason = "upstream_no_sql"`，并以两阶段先净化再细化输出受控 `upstream_filter_compile_error` 与结构化错误码字段（G4）。

## 产品取舍

任务：消费侧纯 MCP Agent 按标准路径从 `metric_get` 调 `data_query_run` / `data_query_explain` 完成带日期区间过滤的问数，不依赖任何人工避坑提示词；失败时调用方拿到可读错误码与修正指引，运维方凭真实审计哈希对照上游日志。

取舍：继承配对 [Spec](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md#产品取舍)——双端止血并严守 `REQ-0242`/`REQ-0263`/`REQ-0219`/`REQ-0233`/`REQ-0259`/`REQ-0137` 零泄露、闭集与 RLS 边界；不改 KTX 源码、不新增 MCP 工具、不改 WebUI。

可验证结果：SC-01～SC-11 逐条通过单测、组件集成与隔离 Docker `lean` 档纯 MCP 验收（成对验证约束拦截与合法成交）。

## 开工前置

1. 配对 Spec 与本 Plan 已于 2026-12-30 完成 [S2 独立对抗终审](../reviews/2026-12-30-req0372-s2-independent-review.md)并闭合全部 5 Blocker / 5 Major / 3 Minor。
2. 等待委托人明示授予 **S3 开发授权**；未获授权前严禁修改 `webui/server/` 运行代码。
3. 获授权后从最新 `main` 另建隔离开发分支与 worktree，按 TDD 先固化 G0–G5 失败基线单测，确认复现目标缺口且不破坏现有回归集，再分步实施最小修复。
4. 与同列车 `REQ-0282`（`LUCY-044`，`data_schema_get` 修复）在 `v0.45.1` 联验时核对完整 `metric_get → data_schema_get → data_query_run` 旅程；两项功能合同各自独立收口，不互代通过。

## 实施步骤（获授权后）

| 步骤 | 触及模块（预期） | 内容 | 关联验收 |
|---|---|---|---|
| T0 基线固化（TDD 红灯） | `webui/server/__tests__/metric-mcp-tools.test.ts`、`webui/server/proxy/schema-prefixed-field-reference.test.ts`、`webui/server/__tests__/req0307-query-guardrails.test.ts`、`webui/server/__tests__/mcp-proxy-smoke.test.ts` | 先补齐 G0–G5 失败基线单测：物理名 `metric_get`、带 `dm.` 的 `BETWEEN`/复合 `AND`/转义反斜杠/科学计数法字符串过滤、`dm.` 度量与 `expr`、RLS 下 `op=between` 展开与深度 4 负控、用户过滤 vs `forced_filters` 隔离、审计 `errorDetail` 原始哈希与 `explain` 诊断 | SC-01～SC-10 基线 |
| T1 G0 指标规范来源名输出 | `webui/server/proxy/metric-tools.ts`、`webui/server/proxy/mcp-proxy.ts` | 实现按 `.toLowerCase()` 去重但保留原大小写 `sourceName` 与 `matchedSchema` 的唯一解析（含 `legacyAllow` 兜底按需查 `sourceMap` 及单测 `options.sourceMap` 注入）；严格校验 schema+source 后规范化三段 `measure_ref` 并补充 `query_measure_ref`；保持 `unbound`/`broken_link`/未授权/歧义零侧信道 | SC-01 |
| T2 G5-A ACL 前 `op=between` 展开与 Schema 兼容 | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/caliber-binding.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/audit-classification.ts`、`webui/server/proxy/detail-recovery.ts` | 在 `mcp-proxy.ts:9928`（ACL 前）接入纯语法 `validateAndExpandBetweenFilters`（校验 `[low, high]` 非空标量 `<=512` 字符，非法返 `filters_between_bounds_invalid`；顶层/`and` 0 增深拼接 `gte`/`lte`，`or` 臂包 `{ and: [...] }`）；`caliber-binding.ts` `collectFilterFields` 补 `{ and }`/`{ or }` 树递归（不放宽字符串解析）；更新 `filters[].op` Schema 含完整兼容别名 `enum`；将 `filters_between_bounds_invalid` 与 `filters_op_unsupported` 加入 `preservedReason` 与中文模板 | SC-05、SC-06、SC-10 |
| T3 G1/G2 独立词法扫描、前缀规范化与顺序收口 | `webui/server/proxy/filter-lexical-scanner.ts`（新）、`webui/server/proxy/schema-prefixed-field-reference.ts`、`webui/server/proxy/mcp-proxy.ts` | 实现单次 $O(n)$ 词法扫描器（跳过引号/转义反斜杠/反引号/注释、识别函数调用与数字左边界）；扩展 `normalizeSchemaPrefixedFieldRefs` 覆盖 `measures`（字符串与 `expr`）及嵌套过滤树，保留 `normalizedCount` 兼容并新增 `rewrittenRefCount`；取消聚合 `unresolvable` 静默放行，重构权限作用域化的 `qualifiedFieldReferenceHint`（`AUTH-03`）；理顺 `decision.normalizedArgs` 合并与 `validateUnprotectedLucyFilterSemantics` 顺序，并在 `runSemanticReadRevalidation` 从原始入参重跑全链 | SC-02、SC-03、SC-10 |
| T4 G3 用户字符串 `filters` 字段护栏 | `webui/server/proxy/query-guardrails.ts`、`webui/server/proxy/mcp-proxy.ts` | 放宽 `guardFilterFields` 支持顶层单字符串 `filters`，复用词法器提取非字面量、非函数调用（含 `fn (` 空格）二段限定字段并大小写无关比对；确保仅扫描 `forced_filters` 注入前的 `userFiltersSnapshot`，绝不误扫 RLS 隐藏列 | SC-04、SC-05 |
| T5 G5-B `explain` 前置护栏对齐与风险提示 | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/query-guardrails.ts` | 在 `lucy_explain_query`（`:12317` 前）对非受保护路径接入 `evaluateExplainFilterFieldGuard`（共用 fenced/strict 目录）；保留 RLS `explain` 既有 `wouldDeny` 结构；扩展 `lucyExplainQuery` 输出只读 `filter_diagnostics`（`hasStringFilters`/`normalizedSchemaPrefixCount`/`expandedBetweenCount`/`warnings`） | SC-09 |
| T6 G4 审计原始采样修复与两阶段错误分类 | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/audit-classification.ts`、`webui/server/proxy/detail-recovery.ts` | 在 `applyDialectRecovery`/`withRecovery`/`finalizeDecodedFailure` 前对 `observedUpstreamPayload`/`originalBody`（JSON/SSE/非 JSON）计算 `replaceExternalErrorDetail`；维持 `REQ-0219 D8` `sqlMissingReason = "upstream_no_sql"`；新增严格白名单 + 显式排除超时/权限/断连的 `classifyUpstreamFilterCompileError`（`upstream_filter_compile_error`），沿两阶段先 `upstream` 净化再 `local` 细化输出并在 `SAFE_DATA_KEYS`/`LOCAL_MACHINE_KEYS` 后净化保留 `reason`/`failureCategory`/`retryable`/`traceId`（未知错与 `observedRecovery` 兼容） | SC-07、SC-08 |
| T7 隔离 UAT 与收口 | `docs/qa/uat/suites/req0372-string-filter-prefix-and-between/`、三台账与 `docs/reviews/` | 在隔离 Docker `lean`（`2C/4Gi`）纯 MCP 执行 Day-0 验收（SC-01～SC-11）与 `mip local` 局部对照（跨方言组件臂由定向集成测试补齐并诚实标注证据等级）；会话结束 `docker compose down` 保卷；落盘跑次与收口记录并同步三台账 | SC-01～SC-11 |

## 验收

- **自动化与工程门禁**：相关代理单测全绿（`metric-mcp-tools.test.ts`、`schema-prefixed-field-reference.test.ts`、`caliber-binding.test.ts`、`req0307-query-guardrails.test.ts`、`scoped-filter-guard`、`plain-mysql-detail-compile.test.ts`、`detail-fetch-filters`、`hive/row-policy`、`io-sql-a3-paths.test.ts`、`inquiry-feedback*.test.ts`、`mcp-proxy-smoke.test.ts`、`detail-recovery.test.ts`），`npm run typecheck` 通过，`npm run lint:spec-docs`、`npm run lint:spec`、`npm run lint:e2e-ledger`、`npm run lint:inventory-stage`、`npm run lint:terminology` 通过。
- **Day-0 隔离实跑（第一梯队）**：按 [UAT 套件](../qa/uat/suites/req0372-string-filter-prefix-and-between/suite.md) 在隔离 Docker `lean`（`2C/4Gi`）纯 MCP 先用 5–10 分钟验证 `UAT-372-01`、`UAT-372-02`、`UAT-372-05`、`UAT-372-06`、`UAT-372-07`，随后跑完其余项，保留首败、复测、真值对账与清理证据。
- **MIP 分级**：初判 `mip local`（普通 MCP 局部正确性/诊断/契约对齐修复，未改共享缓存、调度并发、执行引擎或权限热路径），同环境同身份对比改前/改后耗时与错误率；开工与合入前按实际 diff 复核，若触及共享热路径或跨请求放大则升级专项 MIP。

## 浏览器验证

不适用：本条为纯 MCP 服务端代理与审计修复，不改变用户可见 WebUI 表面（见配对 Spec「交互合同豁免」）。

## 完成定义

- 配对 Spec `SC-01`～`SC-11` 全部取得可复核证据，UAT 套件在 `docs/qa/uat/INDEX.md` 登记为 `PASS`（或经批准的 `PASS WITH GAP`）且有 `runs/` 落盘报告。
- 三台账（`docs/backlog/README.md`、Spec/Plan 头部、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`）现值镜像完全一致。
- 功能合同收口记录落盘 `docs/reviews/`；本条收口不替代 `v0.45.1` 联合发布取证或上线审批。

## 风险与回退

| 编号 | 风险 | 缓解 / 回退 |
|---|---|---|
| R-01 | `metric_search`/`metric_get` 规范化 `binding.source` 破坏既有大小写敏感路径或旧测试 | 保留原大小写 `sourceName`，仅在唯一匹配且校验 `schema` 后规范化三段 `measure_ref`；裸 `measure_ref` 保持兼容并新增 `query_measure_ref`；`unbound`/`broken_link`/未授权/歧义路径零变更 |
| R-02 | 词法扫描误改字面量（回归 `LUCY-004`）、漏转义反斜杠或破坏 `caliber-binding` 防绕过 | 独立词法器不放松 `parseFilterStringField`；单测显式覆盖 `'abc\\'`、科学计数法、注释与字面量内三段串；`collectFilterFields` 仅增结构化树递归 |
| R-03 | `guardFilterFields` 误扫 RLS 代理注入的隐藏列 `forced_filters` | 显式传入 `forced_filters` 注入前的 `userFiltersSnapshot`，SC-05 ⑥ 强制覆验 |
| R-04 | `op=between` 嵌套深度超 RLS `maxDepth = 3` 或严格客户端拒旧别名 | 顶层/`and` 0 增深，`or` 臂按 `maxDepth <= 3` 显式界定并逐路径建矩阵；Tool Schema `enum` 保留 `eq`/`gte`/`lte` 等既有别名；必要时可独立开关回退 `between` 展开 |
| R-05 | 上游错误分类器绕过净化透出敏感文本或与 `observedRecovery` 冲突 | 强制先 `origin: "upstream"` 净化再 `origin: "local"` 细化；严格白名单 + 显式排除超时/权限/断连；未知错误 `retryable` 与 `observedRecovery` 保持一致；审计维持 `REQ-0219` 脱敏与 `sqlMissingReason = "upstream_no_sql"` |
| R-06 | 改动共享代理文件 `mcp-proxy.ts` 引入延迟回归 | 词法扫描仅对含 `.` 的字符串项执行 $O(n)$ 单次扫描；按 `mip local` 同条件对照改前/改后耗时，异常即止损 |
