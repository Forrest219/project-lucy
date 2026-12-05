# REQ-0192：MCP 查数 limit 用户侧自主分档（interactive/integration）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0192` |
| 类型 | `需求` |
| 优先级 | `P1`（辅线；不挡 0.40 五道闸／四波次核心判定） |
| 阶段 | `S4`（实现已落地，待验收） |
| 目标版本 | 待定（建议 `v0.40.x` 补丁或 `v0.41`） |
| 授权边界 | 开发授权已获得（2026-12-05，委托人明示「授权落地 S2，完成 S3」）；实现已落地，待独立 Docker 双档冒烟＋Spec 09 §7 安全回归与 Hermes benchmark 验收（≠ 功能合同收口；≠ 可上线） |

## 来源与背景

- 提出日期／来源：2026-12-05／委托人在 Plan 讨论中明确方向：**用户侧（Agent、Python、Java）自行调整行数上限，而非让服务器管理员改环境变量**。
- 现状（2026-12-05 代码探查）：
  - Lucy MCP Proxy 层对 `lucy_query` 的 `limit` 钳制是**全局常量**：`LUCY_QUERY_DEFAULT_LIMIT=100`、`LUCY_QUERY_MAX_LIMIT=1000`（`webui/server/proxy/mcp-proxy.ts:293-294`），通过环境变量覆盖是**部署方**操作。
  - 终端用户只能在 `[1, 1000]` 内传 `limit`，超出被 `numericLimit()` 静默钳回。
  - 无原生 `offset`／`cursor` 分页；大结果靠手动分片 workaround（`docs/user-guide/integration-mcp-shards.json`）。
  - `tools/list` inputSchema 的 `maximum`、`lucy_explain_query` guardrails、`lucy_query` `_meta.lucy.guardrails` 与审计 `rowCap` 也写死为同一全局常量。
  - `workloadClass=integration`／`interactive` 已存在（REQ-0119），但 limit 钳制未按身份分档。
- 第一性原理关联：**主路径可用性优先**——当前全局硬顶对合法大查询（integration 拉大明细）是"无逃生不可用"；但完全无上限又会把大结果变成 DoS 向量，打满 SC-06 字节背压后拖死其他用户。

## 冻结方向（以配对 Spec v1.0 为准）

- **按 `workloadClass` 分档**：
  - `interactive`（对话 Agent）：默认 `100`、上限 `1000`，维持现状不放松——防 Agent 对话拉大结果拖死问数主路径。
  - `integration`（Python/Java 系统间）：默认 `100`、上限出厂放宽至 `10000`，终端用户在 `[1, 10000]` 内通过 `limit` 参数自由传；支持 `LUCY_QUERY_INTEGRATION_MAX_LIMIT` 可选覆写。
- 服务端管理员不再需要改 `LUCY_QUERY_MAX_LIMIT` env 才能放开 integration 大查询；出厂默认即覆盖大多数 integration 场景。
- 超出上限时仍由 REQ-0119 SC-06 字节背压（`response_too_large`／`memory_pressure`）自然拦截——**分档放宽不等于无界**。
- 同步实现面（详见配对 Spec D1–D6）：
  1. `resolveQueryLimitPolicy()` / `numericLimitForWorkload()` 按 `workloadClass` 读不同上限。
  2. `tools/list` 处理器按当次请求 `identity.workloadClass` 动态注入 `lucy_query` 与 `lucy_explain_query` 的 `inputSchema.properties.limit.maximum`。
  3. `lucy_explain_query`、`lucy_query` `_meta.lucy.guardrails` 与响应截断审计 `rowCap` 同步按身份输出。
  4. contract smoke（`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`）分别验证两档 cap 数值。
  5. 文档同步：`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md`。
- 按 SPEC 09 §7 版本兼容规则：上限**放宽**须重跑安全回归＋Hermes benchmark。

## 受影响画像

- `P1 问数方（问数面 ↑／报告面 ＝）`：integration 客户端可在 `[1, 10000]` 内自由传 `limit`；interactive 维持 100/1000；报告面未触碰。
- `P2 治理方（语义口径面 ＝／权限授权面 ＝）`：复用既有 `workloadClass`，ACL／Row Policy 与语义层均不变。
- `P3 运维方（交付运维面 ↑／运行观察面 ↑）`：无需为 integration 临时改 env 并重启；审计 `rowCap` 按身份如实记录。
- `P4 管理层（口径质量面 ＝／业务结果面 ↑）`：安全回归与 Hermes benchmark 守住基线，系统集成取数能力提升。

## 非目标与边界

- **不引入原生 `offset`／`cursor` 分页**——那是更大的协议变更，本条仅放宽 limit 分档；cursor 分页另立项。
- **不放松 `interactive` 档**——Agent 对话场景仍卡 1000，避免大查询拖死主路径。
- **不取消 SC-06 字节背压**——分档放宽不等于无界，`response_too_large` / `memory_pressure` 仍按 REQ-0119 生效。
- **不修改 `@kaelio/ktx` 上游源码**。
- 本条目不构成开发授权；须取得委托人独立开发授权后方可修改运行代码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 容量背压：[REQ-0119](../../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md)（SC-06 字节背压；`workloadClass` 分档）
- 工具契约：[webui/docs/09-lucy-r1-mcp-tool-contract.md](../../webui/docs/09-lucy-r1-mcp-tool-contract.md)（§7 放宽须重跑安全回归＋Hermes benchmark）
- 明细拉数：[REQ-0124](../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md)（grain 行投影）
- 配对 Spec / Plan：[Spec v1.0](../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [Plan v1.0](../../plans/lucy-20261205-mcp-query-limit-user-autonomy-plan.md)
