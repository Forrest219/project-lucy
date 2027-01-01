# REQ-0391 访问日志 Trace 路径按调用维度筛选泄漏鉴权失败（含 401）记录修复 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v1.0 |
| 阶段 | S5 |
| 稳定 ID | `REQ-0391` |
| 台账号 | 无 |
| 需求台 | [REQ-0391](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · 缺陷 P1（不入既有核心分母）· 目标版本 `v0.46.0` |
| 目标版本 | v0.46.0 |
| 独立终审 | [Codex CLI R1–R3 评审与确权记录](../reviews/2027-01-01-req0391-codex-independent-review.md)（R1 BLOCK→R2 REVISE 0 Blocker，7/7 闭合且 36/36 实证通过；R3 因 Codex CLI 额度耗尽未执行，2027-01-01 委托人明示终稿确权 S2｜v1.0）· [CR 与 S5 收口记录](../reviews/2027-01-01-req0391-s5-closure-record.md) |
| 验收夹具 | 最低配置 `2C/4Gi`，`lean`，小批量自建隔离审计样本（见[夹具说明](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/fixtures.md)与 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#new-contracts)），叠加 `docker-compose.customer-stability.yml` 限额并复用已有具名卷，测后清理 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · [愿景](../governance/vision.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [REQ-0314 Spec](lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md) · [REQ-0301 Spec](lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) |
| 架构对齐 | AR-02 · AR-05 · AR-06 · AUTH-10 |
| 状态 | S5｜v1.0 功能合同已收口（SC-01～SC-06 隔离 Docker `lean` `2C/4Gi` 与真实前台 Chrome `1920×1080` 6/6 全项 PASS，[跑次](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md) · [收口记录](../reviews/2027-01-01-req0391-s5-closure-record.md)；≠ 可上线） |
| 授权边界 | 2027-01-01 委托人明示终稿确权（S2｜v1.0）并授予 S3 开发授权，推进至 S5 后 commit 发起目标 `main` 的 PR（暂不合并 `main`）；仅改后端只读审计过滤与回归测试，零 `webui/src/` 改动，不改导航 IA |
| 配对 Plan | [lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md](../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md) |
| 测试台 | [UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/suite.md) · **PASS**（[2027-01-01 跑次](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/runs/2027-01-01-antigravity-lean-uat.md)） |
| 关联既有合同 | [REQ-0314 Spec](lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md) · [REQ-0301 Spec](lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md) |
| 输出位置 | `docs/specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：在访问日志调用流水接口（`GET /api/admin/audit?traceSchema=1` 覆盖 SQL 快路径、`deliveryState` 流式路径及带冻结 `traceRead.filters` 的 `readToken` 续页，以及旧路径 `GET /api/admin/audit`）中，当调用方按 `tool`、全部 7 个现行 `AccessGrade`（`connect`/`browse`/`prepare`/`ask`/`query`/`control`/`unclassified`）或本路径实际生效的任意调用专属／Trace 专属维度筛选且未显式传 `includeAuthFailures=1|true` 时，跳过合并阶段的 `auth_failure_log` 分页与计数查询，返回 `authFailureCount === 0` 且 `entries` 零 `eventType: "auth_failure"`（覆盖 401 令牌失败及 404／405／403 入口拒绝）；同时保留无调用筛选时间线与显式 `includeAuthFailures=1|true` 下的既有独立计数与双源分页语义，并在 Trace 与旧路径按 `tokenHashPrefix` 精确限定 `auth_failure_log` 范围。
- 本条出口：SC-01～SC-06 的自动化单测、Worker 静态隔离＋文件库集成测试与隔离 Docker `lean`（`2C/4Gi`）实跑证据（含非空正向调用命中、冻结参数跨页续读、未认证 401 拒绝与合法管理员恢复、v1 证据包 `auth_failure_log.csv` 核对，以及 `/admin/audit` 调用流水真实前台浏览器 `1920×1080` 防旧路径回退验证与改前／改后分列计时）；`mip exempt`（不触碰 MCP 问询执行路径）。
- 不在本条出口：修改 `webui/src/` 界面控件、文案、旧版 `includeSummary=1` 汇总或导航 IA；新增 `auth_failure_log` 独立全量分页能力或改变双源分页合并上限；修改 `auth_failure_log` 写入路径、表结构/索引或证据包 v1／v2 文件集合；重构旧路径与 Trace 既有的调用 SQL 差异（如 `accessGrade=all`、`includeProtocol=1` 或 `key` 解析）；修改 `turns` 视图、`facets` 接口或 MCP 问询代理；实现 WebUI MCP 工具名改版；整库 Agent 旅程、系统级故障演练与版本发布取证。
- 上线关系：本条收口不表示可上线。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条仅修复后端只读审计查询接口 `GET /api/admin/audit`（含 `traceSchema=1` 与旧路径 `buildAuthFailureWhere`／`shouldIncludeAuthFailures`）；`/admin/audit` 复用 `REQ-0314` 既有交互合同与 `Audit.tsx` 渲染逻辑，零 `webui/src/` 改动，在后端停止返回无关 `auth_failure` 记录后自然消除误显；同时通过 SC-06 前台浏览器验证确认无旧路径回退且三态表现符合预期。
- 不改变：`/admin/audit` 及全站所有页面、路由、一级与二级导航、样式、筛选控件、文案、表格结构及前端请求协议。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None. 本条仅复用既有已登记术语（访问日志、调用流水、工具、鉴权失败、时间窗），不新增产品可见术语。

## 产品取舍

任务：治理方与运维方（P2·权限授权面／P3·运行观察面）在 `/admin/audit`「调用流水」标签页或通过只读管理 API `GET /api/admin/audit?traceSchema=1` 按工具名（`tool`）、访问等级（`accessGrade`）或其他调用专属维度排查调用时，需要结果与统计仅反映匹配的调用记录，而不混入 `auth_failure_log` 中的无关独立 `auth_failure` 记录（以 401 令牌失败为代表，含 404／405／403 入口拒绝）；同时在无调用筛选的默认时间线或显式请求 `includeAuthFailures=1|true` 时，仍按既有独立计数与双源分页语义查看鉴权失败事件，按 `tokenHashPrefix` 排查时仅见目标令牌对应的记录。

取舍：抽离零主线程依赖的纯函数模块 `webui/server/admin/audit-auth-failure-filter.ts`，引入显式路径模式 `mode: "legacy" | "trace"`，将 7 个现行合法 `AccessGrade` 纳入编译期穷尽校验，分别精确对齐旧路径与 Trace 路径各自生效的调用过滤条件（确保旧路径不会因收到其 SQL 忽略的 Trace 专属参数而误隐藏鉴权失败），并在双路径 `buildAuthFailureWhere`（及 `countAuthFailures`/`queryAuthFailures` 公开签名）补齐 `token_hash_prefix` 精确过滤。不改 `webui/src/`、不改既有调用 SQL 差异、不改 `auth_failure_log` 表结构/索引及 v1/v2 导出包文件集合、不承诺全量鉴权失败独立翻页、不与未合入的 MCP 工具名专项强耦合（仅声明协同不变量）。

可验证结果：SC-01～SC-06 证明 Trace 与旧路径按 `tool`、全部 7 个现行 `AccessGrade` 及本路径生效的调用专属／Trace 专属维度筛选时均命中非空真实调用且零 `auth_failure` 泄漏（含跨页冻结参数续读）；默认时间线、显式 `includeAuthFailures=1|true` 与旧路径收到 Trace 参数时均保留既有 `auth_failure` 展示；`tokenHashPrefix` 精确限定目标令牌；Worker 静态＋文件库隔离与未认证 401／合法恢复成立；`/admin/audit` 前台浏览器在确认走 `traceSchema=1` 无回退前提下完成改前／改后分列计时验证。

---

## 1. 问题背景与源码实证

详见需求正文[来源与背景](../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md#来源与背景)。基于 `origin/main` @ `7a042b5cb` 的直接源码锚点：

| 锚点 | 代码位置 | 现行事实 |
|---|---|---|
| `E-01` | `webui/src/pages/admin/Audit.tsx:2619-2645,2728-2741,3432-3448,3915-3926` | WebUI「调用流水」首屏请求固定带 `traceSchema=1`（`:2738`；续页分支在 `:2732`）且**不传** `includeAuthFailures`；下拉框暴露全部 7 个现行 `AccessGrade`（`connect`/`browse`/`prepare`/`ask`/`query`/`control`/`unclassified`）。当接口返回 `authFailureCount > 0` 或含 `eventType: "auth_failure"` 的 `entries` 且 `slowOnly` 关闭时，顶部摘要显示 `独立鉴权失败共 N 条（本页 M 条，不计入调用筛选总数）` 并在调用表中直接渲染 `auth_failure` 行。 |
| `E-02` | `webui/server/admin/audit.ts:194-211,4782-4810,5567-5571`；`webui/server/proxy/usage-classification.ts:406-413` | 旧路径已通过 `shouldIncludeAuthFailures` 实施 P1-01 过滤隔离，但其 `CALL_SCOPED_ACCESS_GRADES` 仍停留在过时的 `query`/`metadata`/`governance`/`protocol`/`connect`，遗漏现行合法等级 `browse`/`prepare`/`ask`/`control`/`unclassified`；另 `audit.ts:5571` 将带额外查询参数的 `qWithWindow` 直接传入。 |
| `E-03` | `webui/server/admin/audit-inquiry-trace-query-core.ts:1443-1592,3635-3651,3774-3781,3879-3886` | Trace 路径的 `mergeCallsWithAuthFailures`（同时服务 `runCallsFastPath` SQL 快路径与 `runCallsStream` `deliveryState` 流式路径）仅判断 `filters.includeAuthFailures !== "0" && filters.includeAuthFailures !== "false"`，完全忽略 `tool`、全部调用专属维度与 6 项 Trace 专属维度（`accessClass`/`questionState`/`truncated`/`sqlSent`/`sqlExec`/`deliveryState`）。 |
| `E-04` | `webui/server/admin/audit-inquiry-trace-query-core.ts:1838-1851`；`webui/server/admin/audit.ts:989-1001,4752-4775,4813-4848`；`webui/server/proxy/audit.ts:543-549`；`webui/server/__tests__/req0314-audit-sql-pagination.test.ts:87-91,698-703` | ① `auth_failure_log` 承载认证失败（如 `missing_bearer`/`token_unrecognized`/`token_revoked`/`token_expired`）与入口拒绝（`route_not_found`/`method_not_allowed`/`origin_not_allowed`），无 HTTP 状态码列，含可空 `token_hash_prefix` 列及 `idx_afl_ts`/`idx_afl_reason_ts` 索引，但双路径 `buildAuthFailureWhere` 均未按 `tokenHashPrefix` 过滤；② `req0314-audit-sql-pagination.test.ts:89` 默认填充 `includeAuthFailures=0`，掩盖了现网默认行为回归。 |

---

## 2. 功能契约与边界

### 2.1 D1：纯函数单一事实源、路径模式与 Worker 隔离边界

1. 新增零副作用纯函数模块 `webui/server/admin/audit-auth-failure-filter.ts`，导出：
   - `CALL_SCOPED_ACCESS_GRADES`: `ReadonlySet<string>`，由全量 7 个现行 `AccessGrade`（`connect`、`browse`、`prepare`、`ask`、`query`、`control`、`unclassified`）构建，并附带编译期穷尽类型检查 `const ALL_ACCESS_GRADES: Record<AccessGrade, true> = { ... }`（仅 `import type { AccessGrade } from "../proxy/usage-classification.js"`，零运行时导入），确保未来新增 `AccessGrade` 时编译即报错提醒同步。
   - `AuthFailureFilterMode = "legacy" | "trace"`；
   - `AuthFailureFilterInput`（兼容旧路径 `AccessLogFilterQuery` 与 Trace 路径 `CanonicalFilters` 的只读字段子集）；
   - `AuthFailureWhereFilter = { since?: string | null; until?: string | null; user?: string | null; clientIp?: string | null; tokenHashPrefix?: string | null }`；
   - `shouldIncludeAuthFailures(filters: AuthFailureFilterInput, options?: { mode?: AuthFailureFilterMode }): boolean`（默认 `mode = "legacy"`，保证 `audit.ts` 与既有单测零破坏调用）。
2. **严格遵守 `REQ-0301` Worker 安全边界**：`audit-auth-failure-filter.ts` **禁止**产生任何运行时模块导入（不得导入 Fastify、SQLite、`SecurityStore`、HMAC、文件系统或主线程单例；`AccessGrade` 仅允许 `import type`）。既有静态隔离测试（`req0301-audit-trace-read-worker.test.ts:432-445`）同步扩展扫描 `audit-auth-failure-filter.ts` 源码，断言无禁用依赖。
3. `webui/server/admin/audit.ts` 改为从 `./audit-auth-failure-filter.js` 导入并**原名重导出** `shouldIncludeAuthFailures`（在 `audit.ts:5571` 显式传 `{ mode: "legacy" }`），保持所有既有导入方与 `auth-failure-timeline.test.ts` 兼容。
4. `webui/server/admin/audit-inquiry-trace-query-core.ts` 在 `mergeCallsWithAuthFailures` 中调用 `shouldIncludeAuthFailures(filters, { mode: "trace" })`，统一覆盖 `runCallsFastPath`（`:3774`）、`runCallsStream`（`:3879`）以及首屏与所有带 `readToken` 的续页。
5. `runCallsStep`（`traceDetail=step`）维持现行合同不变：入口 `audit-inquiry-trace-read.ts:1331-1344` 继续强制校验 `traceDetail="step"`、正整数 `eventId`、`includeAuthFailures ∈ {"0", "false"}`、`limit="1"`、`offset=0`，响应固定 `authFailureCount: 0` 且不含 `auth_failure` 记录。

### 2.2 D2：`shouldIncludeAuthFailures` 判定矩阵与双路径 SQL 对齐边界

本条**仅统一 `auth_failure` 纳入判定**，**不重构**旧路径与 Trace 路径既有的 `access_log` 调用 SQL 差异。判定严格按「显式开关 → 本路径实际生效的调用过滤 → 默认包含」执行：

| 优先级 | 输入维度 | 实际生效条件（对齐 SQL） | 现有旧路径 vs Trace 差异 | 本条是否改变调用 SQL | 判定结果（`includeAuthFailures` 未显式指定） |
|---|---|---|---|---|---|
| 1（最高） | `includeAuthFailures` | 去首尾空白并转小写后为 `"0"`／`"false"` 或 `"1"`／`"true"` | 旧路径原精确小写比较，Trace 原仅判 `!== "0" && !== "false"` | 否；统一去空白转小写（兼容 `"TRUE"`/`" 1 "` 等，未知值落入优先级 2→3，不新增 400） | `"0"`/`"false"` → `false`；`"1"`/`"true"` → `true` |
| 2 | `tool`、`outcome`、`primaryStatus`、`tableSearch`、`sessionId`、`key`、`platform`、`deviceName` | 双路径均以 `typeof v === "string" && v.length > 0` 写入调用 `WHERE`（含空白串如 `?tool=%20%20`） | 旧路径 `resolveCallIdentityQuery` 会把数字/`lucy_`/`inf_` 的 `key` 改写为 `turnId`，Trace 对 `key` 做模糊匹配；但两者均为有效调用过滤 | 否 | 双模式均 → `false` |
| 2 | `turnId` | 旧路径 `buildAccessLogFilter:350` 对非空字符串（含纯空白）生成 `LIKE`；Trace `buildCallsWhere:1531` 先 `.trim()` 后判非空 | 仅纯空白 `turnId=%20%20` 时旧路径进 SQL、Trace 忽略 | 否 | `legacy`: `v.length > 0` → `false`；`trace`: `v.trim().length > 0` → `false` |
| 2 | `eventId` | `v.trim().length > 0` 时双路径均按精确数字或模糊匹配过滤 `access_log.id`（`audit.ts:352,404`、`core:1554`） | 纯空白 `eventId=%20%20` 时旧路径生成通配 `LIKE '%%'`（不收窄行）、Trace 忽略 | 否 | 双模式均 `v.trim().length > 0` → `false` |
| 2 | `callSource` | 双路径（`audit.ts:413`、`core:1564`）仅对去空白后精确等于 `"agent"` 或 `"playground"` 的值写入 SQL | 两者一致；其他值（如 `"AGENT"`、`"other"`）不触发 SQL 过滤 | 否 | 双模式均 `v.trim() ∈ {"agent", "playground"}` → `false` |
| 2 | `accessGrade` | 旧路径 `parseAccessGradeFilter:207-210` 仅识别去空白后的 7 个精确小写 `AccessGrade`（`connect`/`browse`/`prepare`/`ask`/`query`/`control`/`unclassified`），`all`/`exclude_connect`/大写的 `QUERY`/已废弃的 `metadata`/`governance`/`protocol` 均落回 `exclude_connect` 或不限等级；Trace `buildCallsWhere:1585-1589` 对任何 `v.length > 0 && v !== "all" && v !== "exclude_connect"` 的原串都写入 `(${expr}) = '${v}'` | ① 旧路径原 `CALL_SCOPED_ACCESS_GRADES` 遗漏 5 个现行等级并错含 3 个废弃名；② Trace 将 `accessGrade=all` 折算为 `exclude_connect` 且对原串做精确比较 | 否（保留调用 SQL 现状；仅修复 `auth_failure` 判定） | `legacy`: `CALL_SCOPED_ACCESS_GRADES.has(v.trim())` → `false`（废弃的 `metadata`/`governance`/`protocol` 与非法大小写 `QUERY` 均不收窄旧路径调用，归 `true`）；`trace`: `v.length > 0 && v !== "all" && v !== "exclude_connect"` → `false`（覆盖全部 7 个现行等级及 Trace SQL 实际精确过滤的非默认串） |
| 2（仅 `trace`） | `accessClass` | 合法值见 `audit-inquiry-trace-contract.ts:15-17`：`all`（Calls 默认）或 `interactive`/`integration`/`probe`/`unclassified`；非法值与大小写错误在 `buildCanonicalFilters:299-301` 返回 `400 AUDIT_TRACE_QUERY_INVALID` | 旧路径 SQL 忽略该参数 | 否 | `legacy`: **忽略**；`trace`: `v.trim().toLowerCase() !== "all"`（非空）→ `false` |
| 2（仅 `trace`） | `questionState`、`truncated`、`sqlSent`、`sqlExec`、`deliveryState` | 合法枚举严格对齐 `audit-inquiry-trace-contract.ts:22-35`：`questionState ∈ {reported, unreported, suppressed, legacy}`、`truncated ∈ {true, false, unknown}`、`sqlSent ∈ {yes, no, unknown, not_applicable}`、`sqlExec ∈ {ok, failed, not_executed, unknown, not_applicable}`、`deliveryState ∈ {delivered, failed, interrupted, pending, unknown}`；非法值在 `buildCanonicalFilters` 返回 `400` | 旧路径 SQL（含 WebUI 独立 `includeSummary=1` 请求）完全忽略上述参数 | 否 | `legacy`: **忽略**（避免旧路径收到 Trace 参数时调用未收窄却误隐 401）；`trace`: `v.length > 0` → `false` |
| 3（默认） | 仅共享时间线／身份维度或无筛选 | `since`、`until`、`hours`、`lookbackHours`、`user`、`clientIp`、`tokenHashPrefix`、`includeProtocol`、`accessGrade ∈ {"all", "exclude_connect"}`、`accessClass="all"`，及 Calls SQL 未消费的 `inquiryKind`/`source`/`q` | 旧路径 `includeProtocol` 认 `"true"`/`"1"`，Trace 认 `"true"` | 否 | 双模式均 → `true` |

关于跳过查询的范围限定：
- 当 `shouldIncludeAuthFailures(filters, { mode: "trace" })` 返回 `false` 时，`mergeCallsWithAuthFailures` **跳过** `loadAuthFailuresPaged`（即不执行 `auth_failure_log` 的 `COUNT(*)` 与分页 `SELECT`），直接返回 `{ authFailureCount: 0, entries: callEntries }`。
- 首屏捕获冻结水位（`audit-inquiry-trace-read.ts:722`、`audit-inquiry-trace-query-core.ts:2744`）仍按原合同读取 `MAX(id) FROM auth_failure_log`，不在本条移除，以保证 `TraceReadWatermark` 结构与既有水位契约不变。

### 2.3 D3：`tokenHashPrefix` 在双路径 `buildAuthFailureWhere` 中的精确过滤

1. **Trace 路径**（`audit-inquiry-trace-query-core.ts:1838` `buildAuthFailureWhere`）：
   - 当 `typeof filters.tokenHashPrefix === "string" && filters.tokenHashPrefix.length > 0` 时，追加 `token_hash_prefix = @tokenHashPrefix`（`params.tokenHashPrefix = filters.tokenHashPrefix`），同时服务 `loadAuthFailuresPaged` 与 `loadAuthFailures`。
2. **旧路径**（`audit.ts:4752,4813,4824` `buildAuthFailureWhere`、`countAuthFailures`、`queryAuthFailures`）：
   - 同步扩展三个函数参数类型为共享 `AuthFailureWhereFilter`（新增可选 `tokenHashPrefix?: string | null`），当 `q.tokenHashPrefix` 非空字符串时追加 `token_hash_prefix = ?`。
3. **语义与索引边界**：
   - 采用参数化精确字符串相等比较（大小写敏感、不自动 trim、自动排除 `token_hash_prefix IS NULL`），与 `access_log.token_hash_prefix = @tokenHashPrefix` 口径完全一致；仅按已存储的前缀字符串比对，不承诺完整令牌唯一性。
   - **无 schema／索引迁移**：依托既有时间窗索引 `idx_afl_ts`（`audit.ts:1000`）先收敛窗口行，实施时核对时间窗查询计划即可，不新增 DDL 迁移。
   - **组合行为**：仅传 `tokenHashPrefix=<A>` 返回令牌 A 的调用与令牌 A 的 `auth_failure`（零其他令牌或 `NULL` 泄漏）；`tokenHashPrefix=<A>&tool=<name>` 默认排除 `auth_failure`（`authFailureCount === 0`）；`tokenHashPrefix=<A>&tool=<name>&includeAuthFailures=1` 显式返回但仍限定于令牌 A。

### 2.4 D4：跨页冻结参数、双源分页边界、账本导出与工具名专项协同

1. **`readToken` 冻结参数与翻页一致性**：
   - 沿用 `REQ-0314` 既有续页协议：第 2 页及以上请求必须回传首屏响应的 `traceRead.filters`（含服务端冻结的 `since`/`until`）＋原 `readToken`，仅更新 `limit`/`offset`；篡改 `tool`、`tokenHashPrefix` 或 `includeAuthFailures` 且复用旧 `readToken` 须由既有 `filterHashOf` 拦截返回 `400 AUDIT_READ_TOKEN_INVALID`。
   - 首屏与全部续页传入完全相同的 `scope.filters`，因此 `shouldIncludeAuthFailures(scope.filters, { mode: "trace" })` 跨页结论恒定，绝不出现第 1 页无 `auth_failure`、第 2 页漏出的漂移。
2. **既有双源分页边界（不扩范围）**：
   - 显式包含或默认时间线包含 `auth_failure` 时，本条**保留**既有双源独立 `LIMIT/OFFSET` 分页与页内按 `ts DESC` 合并语义（`total` 与 `hasMore` 及 WebUI 总页数仍以 `access_log` 为准）。全量 `auth_failure_log` 超越调用总页数的独立翻页能力不属于本条承诺范围。
3. **账本不可变与导出包边界（`AR-02` / `AUTH-10`）**：
   - 本修复仅作用于调用流水查询响应过滤，**绝不**改写或删除 `auth_failure_log` 原表记录。
   - `/api/admin/audit/export-pack`（v1）继续独立产出 `auth_failure_log.csv`（按 v1 自身时间／用户／IP 过滤）；`/api/admin/audit/export-pack-v2` 维持既有文件集合（原本不含 `auth_failure_log.csv`）不变，不新增导出文件。
4. **与后续 MCP 工具名专项的协同不变量**：
   - 本条在 `v0.46.0` 独立收口，不阻塞也不依赖任何未合入的 MCP 工具名改版。后续任何改造若扩展 `tool` 筛选支持规范名／旧名双向映射或多值别名集合，仍须保证：只要 `tool` 筛选生效且未显式传 `includeAuthFailures=1|true`，`shouldIncludeAuthFailures` 必须返回 `false`。

---

## 核心流程（伪代码）

```text
// 模块：webui/server/admin/audit-auth-failure-filter.ts（零运行时导入，Worker 安全）
// 编译期穷尽检查（仅 import type { AccessGrade }）：
const ALL_ACCESS_GRADES: Record<AccessGrade, true> = {
  connect: true, browse: true, prepare: true, ask: true,
  query: true, control: true, unclassified: true
}
const CALL_SCOPED_ACCESS_GRADES = Set(Object.keys(ALL_ACCESS_GRADES))
const CALL_SCOPED_SOURCES = Set(["agent", "playground"])

function shouldIncludeAuthFailures(filters, { mode = "legacy" } = {}):
  // 1. 显式开关最高优先级（SC-02）
  raw = isString(filters.includeAuthFailures)
    ? filters.includeAuthFailures.trim().toLowerCase() : ""
  if raw == "0" or raw == "false": return false
  if raw == "1" or raw == "true":  return true

  // 2. 双路径均按非空原串写入 SQL 的调用专属过滤（SC-01）
  for key in ["tool", "outcome", "primaryStatus", "tableSearch",
              "sessionId", "key", "platform", "deviceName"]:
    if isString(filters[key]) and filters[key].length > 0:
      return false

  // 3. turnId / eventId / callSource 按实际 SQL 生效条件判定（SC-01、SC-02）
  if isString(filters.turnId):
    if mode == "legacy" and filters.turnId.length > 0: return false
    if mode == "trace"  and filters.turnId.trim().length > 0: return false
  if isString(filters.eventId) and filters.eventId.trim().length > 0:
    return false
  if isString(filters.callSource) and CALL_SCOPED_SOURCES.has(filters.callSource.trim()):
    return false

  // 4. accessGrade 按模式对齐实际 SQL（SC-01、SC-02）
  if isString(filters.accessGrade):
    if mode == "legacy":
      if CALL_SCOPED_ACCESS_GRADES.has(filters.accessGrade.trim()): return false
    else: // mode == "trace"
      if filters.accessGrade.length > 0
         and filters.accessGrade != "all"
         and filters.accessGrade != "exclude_connect":
        return false

  // 5. Trace 专属调用过滤（仅 mode == "trace" 生效，legacy 模式忽略；SC-02、SC-03）
  if mode == "trace":
    if isString(filters.accessClass):
      ac = filters.accessClass.trim().toLowerCase()
      if ac != "" and ac != "all": return false
    for key in ["questionState", "truncated", "sqlSent", "sqlExec", "deliveryState"]:
      if isString(filters[key]) and filters[key].length > 0:
        return false

  // 6. 其余共享时间线/身份筛选默认保留 auth_failure（SC-02、SC-04）
  return true

// Trace 合并点：mergeCallsWithAuthFailures（runCallsFastPath & runCallsStream 共用）
function mergeCallsWithAuthFailures(database, filters, watermark, callEntries, limit, offset):
  if not shouldIncludeAuthFailures(filters, { mode: "trace" }):
    return { authFailureCount: 0, entries: callEntries } // 跳过 loadAuthFailuresPaged 的 COUNT/SELECT
  auth = loadAuthFailuresPaged(database, filters, watermark, limit, offset)
  // buildAuthFailureWhere：id <= maxAuthFailureId + since + until + user + clientIp + tokenHashPrefix（SC-04）
  return { authFailureCount: auth.count, entries: sortByTsDesc([...callEntries, ...auth.entries]) }

// 旧路径：audit.ts 调用 shouldIncludeAuthFailures(qWithWindow, { mode: "legacy" })
// buildAuthFailureWhere / countAuthFailures / queryAuthFailures 同步支持 tokenHashPrefix（SC-04）
```

---

## 受影响画像

按 [`docs/governance/user-personas.md`](../governance/user-personas.md) 4 画像与子面规则逐行判定：

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与补偿路径 |
|---|---|---|---|---|
| **P1 问数方** | 纯 MCP 问数与 Live Report 消费链路完全不经由管理端 `/api/admin/audit` 查询接口 | 与变更前完全一致 | `＝` | 未触碰路径：MCP Proxy 数据面（`webui/server/proxy/`）与 Live Report 路径零改动 |
| **P2 治理方** | **权限授权面**：在 `/admin/audit`「调用流水」按 `tool`、`accessGrade`（含 `browse`/`prepare`/`ask`/`control`/`unclassified`）或 Trace 维度排查权限拒绝与工具调用时，结果混入无关 `auth_failure` 记录（含 401 与非 401 入口拒绝）；**语义口径面**：不经由该接口编辑语义/Wiki/Skill/Eval | **权限授权面**：调用与权限排障列表与计数仅反映目标调用，按 `tokenHashPrefix` 排查仅见目标令牌记录，默认时间线与显式 `includeAuthFailures=1` 仍按既有分页口径可用；**语义口径面**：无变化 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | 权限授权面依据：`Audit.tsx:2738,3432-3448` 默认走 `traceSchema=1`，修复 `mergeCallsWithAuthFailures` 与 7 等级集合后直接消除排障噪音（SC-01～SC-04、SC-06）；语义口径面未触碰语义资产读写路径 |
| **P3 运维方** | **交付运维面**：无部署/升级/配置变更；**运行观察面**：按工具或访问等级定位异常时默认混入无关 `auth_failure` 记录，且按 `tokenHashPrefix` 筛查会混入其他令牌与 `NULL` 令牌记录 | **交付运维面**：保持原样；**运行观察面**：调用维度排障零 `auth_failure` 噪音并跳过合并阶段 `auth_failure_log` 额外查询，令牌前缀排查精确限定到目标令牌，默认时间线既有独立计数与双源分页语义及 v1 `auth_failure_log.csv` 保持不变 | `P3·交付运维面 ＝／P3·运行观察面 ↑` | 交付运维面未触碰部署／配置／DDL 迁移；运行观察面由 SC-01～SC-06 核对过滤精度、跨页冻结参数、Worker 隔离与未认证 401／合法恢复 |
| **P4 管理层** | 管理层消费的是概览、审计汇总与口径质量结果，不直接依赖调用流水细粒度筛选 | 与变更前一致；底层 `auth_failure_log` 与导出包保持原样 | `＝` | 未触碰路径：概览页、v1／v2 导出文件集合与审计汇总口径零改动 |

---

## 3. 验收标准（SC-01～SC-06）

运行资源与夹具档位：最低配置 `2C/4Gi`，`lean`，小批量自建隔离审计样本（见[`fixtures.md`](../qa/uat/suites/req0391-trace-calls-auth-failure-filter/fixtures.md)与 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#new-contracts)），不依赖百万行压测卷。

| 编号 | 验收场景 | 入口与前置 | 可观察通过判据 |
|---|---|---|---|
| **SC-01** | Trace 与旧路径按 `tool`、全部 7 个现行 `AccessGrade` 及调用专属维度筛选命中非空目标调用且零 `auth_failure` 泄漏（含空白边界与冻结参数跨页） | `GET /api/admin/audit?traceSchema=1`（内存库与独立 Worker 文件库）与旧路径对照；窗内同存可核对的 `access_log` 样本（覆盖全部 7 个 `AccessGrade`、不同 `tool`/`outcome`/`primaryStatus`/`callSource`/`tables`/`session`/`turn`/`platform`/`device`）及多条 `auth_failure_log`（含 401 令牌失败与非 401 `origin_not_allowed` 入口拒绝） | ① 不传 `includeAuthFailures` 时，分别按 `tool=lucy_query`、`tool=data_query_run`、`outcome=ok`、`primaryStatus=succeeded`、`callSource=agent`、`callSource=playground`、`tableSearch`、`sessionId`、`turnId`、`eventId`、`key`、`platform`、`deviceName` 及全部 7 个现行 `accessGrade`（`browse`/`prepare`/`ask`/`query`/`control`/`unclassified` 与 `connect`+`includeProtocol=true`）筛选：均返回 HTTP 200、**非空**且精确等于预期目标调用 ID 集合（排除干扰调用）、`authFailureCount === 0` 且无 `eventType === "auth_failure"`；② 空白边界 `tool=%20%20` 明确返回 `total === 0`、`entries === []`、`authFailureCount === 0`；③ `tool=lucy_query&limit=2` 携带首屏 `traceRead.filters`（含冻结 `since`/`until`）＋`readToken` 翻至第 2 页，两页均命中非空不重不漏的目标调用且 `authFailureCount === 0`；④ 用首屏 `readToken` 篡改 `tool`/`tokenHashPrefix`/`includeAuthFailures` 之一返回 `400 AUDIT_READ_TOKEN_INVALID` |
| **SC-02** | 默认时间线、显式开关、旧路径（含 Summary）兼容与 v1 导出包保留（防止过度屏蔽） | 同夹具，对照 Trace 与旧路径 | ① 无调用专属筛选时：无身份筛选返回完整 `[AF1, AF2, AF3, AF4]`（`authFailureCount === 4`，含 401 与 `origin_not_allowed`）；`user=u-alpha` 仅返回 `[AF1]`（`authFailureCount === 1`，排除 `AF2`/`AF3`/`AF4`）；`clientIp=10.0.0.1` 仅返回 `[AF1, AF4]`（`authFailureCount === 2`，排除 `AF2`/`AF3`）；`includeProtocol=true`、`accessGrade=exclude_connect`、`accessGrade=all`、`accessClass=all` 默认保留 `auth_failure`；② `tool=lucy_query` 叠加 `includeAuthFailures=1`／`true`／`TRUE` 返回目标调用 + `auth_failure`（含带冻结参数＋`readToken` 续页对照）；③ 无调用筛选叠加 `includeAuthFailures=0`／`false` 返回 `authFailureCount === 0` 且零 `auth_failure`；④ 旧路径（无 `traceSchema=1`）携带 Trace 专属参数（含 `GET /api/admin/audit?includeSummary=1&questionState=reported` 与不带 `includeSummary`）及非生效 `callSource=AGENT`／废弃 `accessGrade=metadata` 时，调用集与 `auth_failure` 集及计数与旧路径基准完全一致（不误隐藏）；同请求叠加 `tool=lucy_query` 时仍排除 `auth_failure`；⑤ `GET /api/admin/audit/export-pack`（v1）在同冻结窗口内产出的 `auth_failure_log.csv` 与 `auth_failure_log` 原表按 ID、数量、原因完全一致，v2 导出包文件集合保持不变 |
| **SC-03** | Trace 专属 6 维度（含 `runCallsStream` 流式路径与续页）及非法枚举 400 负控 | `GET /api/admin/audit?traceSchema=1`（未传 `includeAuthFailures`），覆盖 `audit-inquiry-trace-contract.ts` 全部真实枚举 | ① 正向非空命中并零 `auth_failure` 泄漏：`accessClass` 全部 4 值（`interactive`→`[C1,C2,C3,C7,C8]`、`integration`→`[C4,C9]`、`probe`→非协议独立样本 `[C6]`、`unclassified`→`[C10]`）、`questionState=reported`→`[C1,C2,C3]`、`truncated=true`→`[C1]`、`sqlSent=yes`→`[C1,C2,C3]`、`sqlExec=ok`→`[C1,C2,C3]`、`deliveryState=unknown`（触发 `runCallsStream` 并含 `limit=2` 冻结参数续页）及 `deliveryState=delivered`→`[C1]`（配真实 `security.db` 投递终态夹具）——每组均命中精确非空调用 ID 且 `authFailureCount === 0`；② 抽样叠加 `includeAuthFailures=1` 仍按显式优先返回 `auth_failure`；③ 负控：`sqlSent=true`、`sqlExec=succeeded`、`accessClass=INTERACTIVE`、`sqlSent=%20yes%20` 均在 `buildCanonicalFilters` 拦截返回既有 `400 AUDIT_TRACE_QUERY_INVALID` |
| **SC-04** | `tokenHashPrefix` 在 Trace 与旧路径双端精确限定 `auth_failure`（含边界与组合） | 构造令牌 A（`C1`–`C3` + `AF1` `token_expired`）、令牌 B（`C4`–`C10` + `AF2` `token_revoked`）、空令牌 `NULL`（`AF3` `missing_bearer` 与 `AF4` `origin_not_allowed`），双路径测试 | ① 仅传 `tokenHashPrefix=sha256:tok-a`：双路径均返回令牌 A 的预期调用 `[C1, C2, C3]` + 鉴权失败子集 `[AF1]`（`authFailureCount === 1`），零 `AF2`/`AF3`/`AF4` 泄漏；② `tokenHashPrefix=sha256:tok-a&tool=lucy_query`：双路径返回 `[C1, C2, C3]` 且 `authFailureCount === 0`；③ `tokenHashPrefix=sha256:tok-a&tool=lucy_query&includeAuthFailures=1`：双路径同时返回匹配调用 `[C1, C2, C3]` 且鉴权失败子集严格仅含 `[AF1]`（`authFailureCount === 1`，零 `AF2`/`AF3`/`AF4`）；④ 边界单测覆盖不存在前缀、大小写不匹配（`SHA256:TOK-A`）、首尾空白、空串、`NULL` 及叠加 `user`/`clientIp` |
| **SC-05** | 只读 Worker 静态＋文件库隔离、合并跳过 SQL 计数验证与权限拒绝／恢复 | ① 扩展 `req0301-audit-trace-read-worker.test.ts` 静态隔离扫描 `audit-auth-failure-filter.ts` ② 单元／集成 SQL 执行观测（如 spy `database.prepare`）③ 隔离 Docker `lean`（`2C/4Gi`，叠加 `docker-compose.customer-stability.yml`）文件 SQLite 实栈（已初始化管理员） | ① 静态扫描确认新纯模块零禁用导入；② SQL 执行观测对照证明：调用专属筛选下首屏 `MAX(id)` 水位查询保留、合并阶段 `auth_failure_log` 的 `COUNT(*)` 为 **0 次**且分页 `SELECT` 为 **0 次**，而默认时间线正控下三者均正常执行；③ 文件库 Worker 路径执行 SC-01／SC-03 零导入错误；④ 未认证请求 `GET /api/admin/audit?traceSchema=1&tool=lucy_query` 返回 HTTP `401 AUTH_REQUIRED`；⑤ 合法管理员登录后复放同一请求返回 HTTP `200`、命中预期非空调用且零 `auth_failure` 泄漏；⑥ `traceDetail=step` 正反控（缺 `includeAuthFailures=0` 返 400、带正整数 `eventId`+`limit=1`+`offset=0`+`includeAuthFailures=0` 返 200 且 `authFailureCount === 0`）保持不变 |
| **SC-06** | `/admin/audit` 调用流水真实前台浏览器防回退验证与改前／改后分列计时 | 隔离 Docker `lean`（`2C/4Gi`），真实前台 Chrome `1920×1080`，干净筛选态且关闭 `slowOnly` | ① 先记录改前基线同条件下筛选 `tool` 时 `auth_failure` 混入的复现证据与计时；② 候选实测通过 Network／响应核实列表请求为 `GET /api/admin/audit?...&traceSchema=1...`（不含 `includeAuthFailures`）、HTTP 200 且响应含 `traceRead`（证实未发生旧路径回退）；③ 无筛选时页面可见 `独立鉴权失败共 N 条` 与 `auth_failure` 行；输入目标 `tool` 等待防抖与请求完成后，至少 1 条目标调用真实可见、`auth_failure` DOM 行与顶部鉴权失败摘要消失；输入不存在 `tool` 显示「暂无记录」且零 `auth_failure`；清空 `tool` 等待新响应后默认时间线 `auth_failure` 恢复可见；④ 按 [CONVENTIONS.md](../qa/uat/CONVENTIONS.md) 记录改前与候选的浏览器／API 分列计时 |

---

## 4. 风险与回退

| 编号 | 风险 | 缓解与回退 |
|---|---|---|
| R-01 | Worker 线程经新模块误引入主线程状态破坏 `REQ-0301` 隔离 | `audit-auth-failure-filter.ts` 仅允许 `import type`，禁止一切运行时导入；SC-05 同步覆盖源码静态检查与文件 SQLite Worker 实跑 |
| R-02 | `AccessGrade` 未来扩充导致排除集合再次漂移 | 通过 `Record<AccessGrade, true>` 编译期穷尽检查绑定 `usage-classification.ts` 的 `AccessGrade` 联合类型，新增等级不更新即编译失败 |
| R-03 | 旧路径因共享函数误受 Trace 专属参数影响 | 显式区分 `mode: "legacy" | "trace"`，SC-02 ④ 固化旧路径携带 Trace 参数时的兼容回归用例 |
| R-04 | 仅靠空数组断言或前端静默回退旧路径导致假通过 | SC-01／SC-03／SC-04 强制校验非空精确调用 ID 集；SC-06 强制校验 Network 请求含 `traceSchema=1` 且响应含 `traceRead`；本修复无 DDL 变更、无前端改动，必要时可单提交原子回退 |
