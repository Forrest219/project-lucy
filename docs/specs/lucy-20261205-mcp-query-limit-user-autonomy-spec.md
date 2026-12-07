# MCP 查数 `limit` 用户侧自主分档（`interactive` / `integration`）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 查数 `limit` 用户侧自主分档（`interactive` / `integration`）Spec |
| 文档类型 / 版本 | 产品功能合同（MCP Proxy 查询护栏分档）／**v1.1** |
| 日期 / 目标版本 | 2026-12-05／`v0.40.0`（同列车非核心，不挡核心判定） |
| 功能编号 / 优先级 | **REQ-0192**／**P1（辅线，不入既有核心分母）** |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（v1.1，2026-12-08）。测试台 [UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY](../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md) **PASS WITH FINDINGS**（[qla-r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md)：干净候选 `d24b6c2f`，`gitDirty=false`；必过项双档全绿；整脚本 exit=1，三项漂移归 REQ-0205；QLA-03 接受 kscc）。[收口记录](../reviews/2026-12-08-req0192-s5-closure-record.md)。≠ 可上线 |
| 需求来源 | 委托人 2026-12-05 明确方向：由终端客户端（Agent／Python／Java）在所属 `workloadClass` 档位上限内自行传 `limit`，不再依赖运维修改服务端环境变量；同日审阅修正 `defaultLimit` 口径与代码影响面后定稿 |
| 实施主体 | `webui/server/proxy/query-limit-policy.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/hive/proxy-hook.ts`、`webui/server/__tests__/mcp-query-limit-user-autonomy.test.ts`、`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`、`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/integration-mcp-python-java.md`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md`；不修改 `@kaelio/ktx` 上游源码；不改 WebUI |
| 实施计划 | [Plan](../plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md) |
| 需求正文 | [REQ-0192](../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) |
| 测试台 | [UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY](../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md)（INDEX **PASS WITH FINDINGS**；最近跑次 [qla-r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md)） |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.1 | 2026-12-08 收口 S5。SC-06 改为 2026-12-06 收窄后的必过项；`toolSurface`／`toolSchemas`／`beginQuestion` 与整脚本 `exit=1` 归 REQ-0205，不写成整脚本 PASS。目标版本定为 `v0.40.0`。SC-07 载体臂按委托人 2026-12-08 裁定接受 kscc；安全无退化以双档安全臂为准。证据为干净候选 r4。 |
| v1.0 | 2026-12-05 首次立项并按委托人授权修复审阅发现、定稿 S2：① 修正需求正文 `defaultLimit` 口径矛盾，冻结两档 `defaultLimit=100`、`interactive.maxLimit=1000`、`integration.maxLimit=10000`；② 明确 `LUCY_QUERY_DEFAULT_LIMIT`、`LUCY_QUERY_MAX_LIMIT` 与新增 `LUCY_QUERY_INTEGRATION_MAX_LIMIT` 的覆写优先级及防倒挂不变量；③ 修正 `tools/list` 按每次请求 `identity.workloadClass` 动态注入 schema（非仅 `initialize`）；④ 补齐 `lucy_explain_query` schema／guardrails 与响应截断审计 `rowCap` 全链路覆盖；⑤ 补齐 4 画像表、第一性原理检查、核心流程伪代码、交互合同豁免与 Spec 09 §7 安全回归＋Hermes benchmark 验收门槛。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy MCP Proxy 按已认证身份的 `workloadClass`（`interactive` / `integration`，缺省或未知值 fail-closed 归入 `interactive`）对 `lucy_query` 与 `lucy_explain_query` 执行分档行数上限：`interactive` 维持 `defaultLimit=100`、`maxLimit=1000`；`integration` 维持 `defaultLimit=100`、出厂放宽 `maxLimit=10000`，允许 Python／Java 等系统集成客户端在 `[1, 10000]` 内自主传入 `limit`，同时在 `tools/list` inputSchema、上游 `sl_query` 参数钳制、`lucy_explain_query` 诊断、`lucy_query` `_meta.lucy.guardrails` 与审计 `rowCap` 六处保持单一口径一致，并继续由 REQ-0119 SC-06 字节背压与既有安全护栏兜底。
- 本条出口：SC-01–SC-09，覆盖分档限流单测、`tools/list` 与 `guardrails` 双档契约断言、`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 两档 cap 与负样本回归、Spec 09 §7 要求的安全回归＋Hermes benchmark，以及 4 份用户／契约文档同步。
- 不在本条出口：原生 `offset` / `cursor` 分页协议；放宽 `interactive` 对话档上限；放宽 REQ-0119 SC-06 字节背压（`response_too_large` / `memory_pressure`）或并发限流；修改 `@kaelio/ktx` 上游源码；任何 WebUI 界面或导航变更；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面（integration）**：系统集成客户端拉取 >1000 行明细被全局硬顶静默钳回，只能手工分片或找运维改 env；**问数面（interactive）**：默认 100、上限 1000；**报告面**：未触碰 | **问数面（integration）**：出厂即可在 `[1, 10000]` 内自由传 `limit`，且 `tools/list` 与 `guardrails` 如实反映上限；**问数面（interactive）**：默认 100、上限 1000 零退化；**报告面**：未触碰 Live Report 路径 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-02`、`SC-03`、`SC-06` | — |
| P2 治理方 | **语义口径面**：未触碰；**权限授权面**：Token 的 `workloadClass` 仅影响容量池，不影响 `lucy_query` 行数上限 | **语义口径面**：未触碰语义层与发布链路；**权限授权面**：复用既有 `workloadClass` 身份分档，无需新增权限模型或 WebUI 配置项，ACL／Row Policy 边界不变 | P2·语义口径面 ＝／P2·权限授权面 ＝ | `SC-05`、`SC-07` | — |
| P3 运维方 | **交付运维面**：为满足 integration 大明细查询须人工修改 `LUCY_QUERY_MAX_LIMIT` 并重启服务，且改后会顺带放宽 interactive 风险；**运行观察面**：审计 `rowCap` 按全局常量记录 | **交付运维面**：出厂即满足常见 integration 场景，无需为单个集成客户端改 env 重启，且保留分档 env 覆写能力；**运行观察面**：审计 `rowCap` 与 `_meta.lucy.guardrails` 按身份如实记录，SC-06 字节背压继续兜底 | P3·交付运维面 ↑／P3·运行观察面 ↑ | `SC-02`、`SC-04`、`SC-05` | — |
| P4 管理层 | **口径质量面**：未触碰；**业务结果面**：集成场景受全局 1000 行限制产生额外分片成本 | **口径质量面**：安全回归与 Hermes benchmark 复跑确保口径与安全基线不退化；**业务结果面**：系统集成取数能力提升且不牺牲对话问数稳定性 | P4·口径质量面 ＝／P4·业务结果面 ↑ | `SC-07`、`SC-08` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。`interactive` 档 `defaultLimit=100`、`maxLimit=1000` 与未传 `limit` 行为完全不变；合法纯 MCP 对话问数与集成问数主路径均可用。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。本条不新增阻断性门禁，仅按 `workloadClass` 放宽 `integration` 上限；当 `integration` 请求超大结果触及 REQ-0119 SC-06 字节背压时，客户端可在同一纯 MCP 路径下调小 `limit` 或按既有分片指南重试。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-01`/`SC-05` 验 `interactive` 超 1000 仍被钳回、`integration` 超 10000 仍被钳回且 SC-06 字节背压生效；`SC-03`/`SC-06` 验合法纯 MCP `interactive`（≤1000）与 `integration`（如 `limit=2500`）真实成交且元数据一致。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。双档验收均在本机 Docker + 纯 MCP Token（`interactive` 与 `integration` 两类 Token）即可完整闭环，无外部宿主依赖。 |

---

## 1. 关键设计裁决（D1–D6）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 分档默认值与上限冻结** | 依据既有 `resolveWorkloadClass(identity.workloadClass)`（复用 REQ-0119；缺失或非 `"integration"` 一律 fail-closed 归入 `"interactive"`）：<br>• **`interactive`**：`defaultLimit = 100`，`maxLimit = 1000`（与现行 `mcp-proxy.ts:293-294` 及 Spec 09 §3 完全一致，不放松）。<br>• **`integration`**：`defaultLimit = 100`（未显式传 `limit` 时维持轻量默认，防止无意识大拉取），`maxLimit = 10000`（出厂放宽，客户端可在 `[1, 10000]` 自主传 `limit`）。 | 禁止把两档 `defaultLimit` 静默改为 `1000`；`limit` 非有限数字或缺失返回 `defaultLimit`，小于 `1` 钳为 `1`，大于档位 `maxLimit` 向下取整并钳为 `maxLimit`。 |
| **D2 环境变量覆写优先级与防倒挂** | 支持三个可选环境变量（均为正整数，非法／`NaN`／`<=0` 时回退各自出厂默认）：<br>1. `LUCY_QUERY_DEFAULT_LIMIT`（默认 `100`）：两档共用默认行数。<br>2. `LUCY_QUERY_MAX_LIMIT`（默认 `1000`）：`interactive` 档上限（保持既有部署兼容）。<br>3. `LUCY_QUERY_INTEGRATION_MAX_LIMIT`（默认 `10000`）：`integration` 档上限。<br>**不变量**：<br>• `effectiveIntegrationMax = Math.max(interactiveMax, integrationMax)`（防止运维将 `LUCY_QUERY_MAX_LIMIT` 调高后出现 `integration < interactive` 的倒挂）。<br>• `effectiveDefault = Math.min(defaultLimit, tierMax)`（保证两档恒有 `1 <= defaultLimit <= maxLimit`）。 | 环境变量配置非法字符串、负数或 `0` 时不得导致 `NaN` 或 `0` 放行，必须安全回退至出厂默认值。 |
| **D3 全链路六处统一按身份解析** | 在 `webui/server/proxy/mcp-proxy.ts` 引入单一策略解析器 `resolveQueryLimitPolicy(workloadClass)` 与 `numericLimitForWorkload(value, workloadClass)`，统一替换现有 6 处全局常量引用：<br>1. `tools/list` 处理器：按当次请求 `identity.workloadClass` 构建 `localToolBuilders(workloadClass)`，将 `policy.maxLimit` 注入 `lucy_query` 与 `lucy_explain_query` 的 `inputSchema.properties.limit.maximum`。<br>2. `lucyQueryUpstreamArgs(args, workloadClass)`：改写发往上游 `sl_query` 的 `limit`。<br>3. `lucy_explain_query`（L2408–L2416）：`guardrails.{defaultLimit, maxLimit, effectiveLimit}` 按身份输出。<br>4. `lucy_query` / `lucy_read_source` 响应 `_meta.lucy.guardrails`（L4513–L4520）：按身份输出 `defaultLimit`、`maxLimit`、`effectiveLimit`（`lucy_read_source` 的 `effectiveLimit` 维持 `undefined`）。<br>5. 响应截断判定与审计 `rowCap`（L4397、L4962–L4968）：使用 `numericLimitForWorkload(args.limit, workloadClass)`。<br>6. 未知／缺失 `workloadClass` 统一 fail-closed 为 `interactive`。 | 严禁遗漏 `lucy_explain_query` 或审计 `rowCap`，避免出现「`tools/list` 报 10000、实际执行钳 1000」或「实际返回 2500 行却按 1000 误报截断」的口径分裂。 |
| **D4 REQ-0119 SC-06 字节背压与安全边界不变** | 分档放宽仅调整行数上限，不改变以下任何护栏：① REQ-0119 SC-06 字节背压（`response_too_large`／`memory_pressure`）；② `LUCY_QUERY_MAX_INFLIGHT` 并发池与借用规则；③ `UPSTREAM_HARD_DEADLINE_MS` 上游硬超时；④ ACL、Row Policy、raw SQL／DDL／DML 拦截。 | 超大明细即使 `limit <= 10000`，触达 SC-06 字节上限仍必须被自然拦截，不得放宽字节阈值。 |
| **D5 Spec 09 §7 兼容与回归门禁** | 依据 [`webui/docs/09-lucy-r1-mcp-tool-contract.md`](../../webui/docs/09-lucy-r1-mcp-tool-contract.md) §7「放宽必须重新跑安全回归和 Hermes benchmark」：本条收口前必须执行 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`（覆盖双档 cap 数值与既有负样本）、安全回归套件及 Hermes benchmark。 | 未跑安全回归或 Hermes benchmark 不得主张 S5 功能合同收口。 |
| **D6 文档同步面** | 代码落地后同步更新 4 处文档：`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md`（§3 `guardrails` 说明与 §7 修订记录）。 | 禁止出现用户文档仍宣称「所有客户端均写死 1000 上限」或仍指导运维改 `LUCY_QUERY_MAX_LIMIT` 作为首选方案。 |

---

## 2. 核心流程（伪代码）

```text
// 1. 解析分档限流策略（webui/server/proxy/mcp-proxy.ts）
function parsePositiveIntEnv(raw, fallback):
  n = Number(raw)
  if not Number.isFinite(n) or Math.floor(n) < 1:
    return fallback
  return Math.floor(n)

function resolveQueryLimitPolicy(rawWorkloadClass, env = process.env):
  workloadClass = resolveWorkloadClass(rawWorkloadClass) // only "integration" -> "integration", else "interactive"
  rawDefault = parsePositiveIntEnv(env.LUCY_QUERY_DEFAULT_LIMIT, 100)
  interactiveMax = parsePositiveIntEnv(env.LUCY_QUERY_MAX_LIMIT, 1000)
  rawIntegrationMax = parsePositiveIntEnv(env.LUCY_QUERY_INTEGRATION_MAX_LIMIT, 10000)
  integrationMax = Math.max(interactiveMax, rawIntegrationMax)

  maxLimit = (workloadClass == "integration") ? integrationMax : interactiveMax
  defaultLimit = Math.min(rawDefault, maxLimit)
  return { workloadClass, defaultLimit, maxLimit }

function numericLimitForWorkload(value, rawWorkloadClass, env = process.env):
  policy = resolveQueryLimitPolicy(rawWorkloadClass, env)
  if typeof value != "number" or not Number.isFinite(value):
    return policy.defaultLimit
  return Math.min(policy.maxLimit, Math.max(1, Math.floor(value)))

// 2. tools/list 按当次请求身份动态生成 schema
ON MCP "tools/list" (identity):
  policy = resolveQueryLimitPolicy(identity.workloadClass)
  builders = localToolBuilders(policy)
  // lucyQueryTool(policy.maxLimit) & lucyExplainQueryTool(policy.maxLimit)
  // -> semanticQueryInputProperties(policy.maxLimit)
  // -> limit: { type: "number", minimum: 1, maximum: policy.maxLimit }
  return filterVisibleTools(identity, builders)

// 3. tools/call 执行与元数据 / 审计口径一致
ON MCP "tools/call" (identity, toolName, args):
  policy = resolveQueryLimitPolicy(identity.workloadClass)
  if toolName == "lucy_explain_query":
    effectiveLimit = numericLimitForWorkload(args.limit, policy.workloadClass)
    return explainResult with guardrails = {
      defaultLimit: policy.defaultLimit,
      maxLimit: policy.maxLimit,
      effectiveLimit
    }
  if toolName == "lucy_query":
    effectiveLimit = numericLimitForWorkload(args.limit, policy.workloadClass)
    upstreamArgs = { ...normalizedArgs, limit: effectiveLimit }
    // 执行 ACL / Row Policy / SC-06 字节背压 / 并发池（均不放松）
    res = invokeUpstream("sl_query", upstreamArgs)
    attach _meta.lucy.guardrails = {
      defaultLimit: policy.defaultLimit,
      maxLimit: policy.maxLimit,
      effectiveLimit
    }
    writeAudit with rowCap = effectiveLimit
    return res
```

---

## 3. 验收标准（SC-01–SC-09）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | `interactive` 身份（含缺失／未知 `workloadClass`）：未传 `limit` 时 `effectiveLimit=100`；传 `limit=5000` 时钳制为 `1000`；`tools/list` 中 `lucy_query` 与 `lucy_explain_query` 的 `inputSchema.properties.limit.maximum === 1000`；`_meta.lucy.guardrails` 与 `lucy_explain_query` 返回 `defaultLimit=100, maxLimit=1000`。 | 单测＋纯 MCP 实测 |
| **SC-02** | `integration` 身份：未传 `limit` 时 `effectiveLimit=100`；传 `limit=2500` 时 `effectiveLimit=2500` 透传至上游 `sl_query`；传 `limit=25000` 时钳制为 `10000`；`tools/list` 中 `lucy_query` 与 `lucy_explain_query` 的 `limit.maximum === 10000`；`_meta.lucy.guardrails` 与 `lucy_explain_query` 返回 `defaultLimit=100, maxLimit=10000`。 | 单测＋纯 MCP 实测 |
| **SC-03** | 环境变量覆写与防倒挂：验证 `LUCY_QUERY_DEFAULT_LIMIT`、`LUCY_QUERY_MAX_LIMIT`、`LUCY_QUERY_INTEGRATION_MAX_LIMIT` 正常生效；非法值（`0`/`-5`/`abc`）回退默认；当 `LUCY_QUERY_MAX_LIMIT > LUCY_QUERY_INTEGRATION_MAX_LIMIT` 时 `integration` 取二者较大值且 `defaultLimit <= maxLimit` 恒成立。 | 单测 |
| **SC-04** | 响应截断与审计 `rowCap` 对齐：`integration` 身份查询 `limit=2500` 返回 1500 行时，审计记录 `rowCap=2500` 且不被按旧 1000 上限误判为 `truncated: true`。 | 单测＋审计断言 |
| **SC-05** | 背压与安全兜底不退化：`integration` 身份大结果触达 REQ-0119 SC-06 字节上限仍返回 `response_too_large`／`memory_pressure`；ACL、Row Policy、raw SQL 拦截与并发限流零退化。 | 单测＋安全回归 |
| **SC-06** | `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 在隔离 Docker 上按 2026-12-06 收窄门槛实跑。必过项：双档 `limitCapped`（interactive 1000／integration 10000，含 midTier 2500）、`forbiddenTableRejected`、`rawSqlRejected`、`deniedToolsHidden`、`negativeSamples`、`forbiddenToolRejected`。`toolSurface`、`toolSchemas`、`beginQuestion` 的失败与脚本 `exit=1` 归 REQ-0205，不得改写成整脚本 PASS。 | 隔离 Docker 冒烟 |
| **SC-07** | 满足 Spec 09 §7 放宽门槛：安全回归无退化并留存记录。载体臂按套件与委托人裁定；2026-12-08 裁定接受 kscc。四区订单数只作问数对照，不代替安全臂。 | 安全回归＋委托人接受的载体 |
| **SC-08** | 文档同步完成：`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md` 口径与本 Spec 一致。 | 文档核对＋门禁 |
| **SC-09** | 静态与文档门禁全绿：`npm run lint:spec-docs`、`npm run lint:terminology`、`npx tsc --noEmit`（无新增错误）及定向 vitest 全通过。 | 本地 CLI 门禁 |

---

## 4. 导航 IA

不涉及任何 WebUI 页面或导航变更。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为纯 MCP Proxy 后端查询护栏与工具契约变更，非 WebUI，默认不做浏览器测试。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（`workloadClass`、`interactive`、`integration`、`guardrails`、`defaultLimit`、`maxLimit`、`effectiveLimit` 均复用 REQ-0119 与 Spec 09 既有契约字段名，不新增 WebUI 用户可见产品术语）。
