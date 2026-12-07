# MCP 查数 `limit` 用户侧自主分档（`interactive` / `integration`）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0** |
| 日期 / 功能编号 | 2026-12-05／**REQ-0192**（P1，辅线，不入既有核心分母） |
| 状态 | S5｜功能合同已收口（2026-12-08，[r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md) PASS WITH FINDINGS，[收口记录](../reviews/2026-12-08-req0192-s5-closure-record.md)）。≠ 可上线 |
| 授权边界 | 开发授权已获得（2026-12-05）；功能合同已于 2026-12-08 收口（r4 PASS WITH FINDINGS）。≠ 可上线 |
| 验收 | Spec `SC-01`–`SC-09`（含 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 双档断言与 Spec 09 §7 安全回归＋Hermes benchmark） |
| 关联 | [Spec](../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [需求正文](../backlog/entries/REQ-0192-mcp-query-limit-user-autonomy.md) · [REQ-0119](../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md) · [Spec 09](../../webui/docs/09-lucy-r1-mcp-tool-contract.md) |

## 目标

在不改变 `interactive` 对话档上限（`defaultLimit=100`、`maxLimit=1000`）、不放松 REQ-0119 SC-06 字节背压、不引入 `offset`/`cursor` 分页、且不修改 `@kaelio/ktx` 上游源码的前提下，将 Lucy MCP Proxy 的 `lucy_query` / `lucy_explain_query` 行数上限改造为按 `identity.workloadClass` 分档（`integration` 档出厂 `defaultLimit=100`、`maxLimit=10000`），并拉齐 `tools/list` schema、上游参数钳制、`guardrails` 元数据、审计 `rowCap`、契约冒烟与用户文档。

## 开工前置

1. 取得委托人对 `REQ-0192` 的**独立开发授权**（并将 Spec / Plan / 常青池阶段同步推进至 `S3`）。
2. 开工前复核 `webui/server/proxy/mcp-proxy.ts` 中 `LUCY_QUERY_DEFAULT_LIMIT`、`LUCY_QUERY_MAX_LIMIT`、`numericLimit`、`localToolBuilders` 的最新行号与调用点，确认无新增硬编码引用。
3. 明确 `REQ-0192` 的测试台挂载方式（在 `docs/qa/uat/INDEX.md` 登记独立套件或明确挂入 R1 MCP 契约验证，并在 `docs/governance/e2e-ledger.md` 登记勾连）。

## 任务分解

### Task 1：分档策略解析器与全链路六处改造（TDD）

- **目标文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/__tests__/`（新增或扩充 proxy limit 分档单测）。
- 实现 `resolveQueryLimitPolicy(workloadClass, env)` 与 `numericLimitForWorkload(value, workloadClass, env)`：
  - `interactive`（含缺省／未知值）：`defaultLimit=100`、`maxLimit=1000`；
  - `integration`：`defaultLimit=100`、`maxLimit=10000`；
  - 支持 `LUCY_QUERY_DEFAULT_LIMIT`、`LUCY_QUERY_MAX_LIMIT`、`LUCY_QUERY_INTEGRATION_MAX_LIMIT` 覆写、非法值安全回退与防倒挂不变量。
- 同步更新 `mcp-proxy.ts` 全部 6 处调用点：
  1. `localToolBuilders(policy)` → `lucyQueryTool(policy.maxLimit)` / `lucyExplainQueryTool(policy.maxLimit)` → `semanticQueryInputProperties(policy.maxLimit)`，在 `tools/list` 处理器按当次请求 `identity.workloadClass` 注入；
  2. `lucyQueryUpstreamArgs(args, workloadClass)`；
  3. `lucy_explain_query` 的 `guardrails` 输出；
  4. `lucy_query` / `lucy_read_source` 响应 `_meta.lucy.guardrails`；
  5. 响应截断判定与审计 `rowCap`；
  6. 确认 `resolveWorkloadClass` 对未知值 fail-closed 至 `interactive`。
- 编写单测覆盖 `SC-01`、`SC-02`、`SC-03`、`SC-04` 与 `SC-05`（SC-06 字节背压联动不退化）。

### Task 2：契约冒烟、安全回归与 Hermes Benchmark

- **目标文件**：`scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`。
- 扩展 contract smoke 分别校验 `interactive` Token（`maxLimit=1000`）与 `integration` Token（`maxLimit=10000`）的 `tools/list` schema、`limit` 钳制与 `_meta.lucy.guardrails` 一致性（`SC-06`）。
- 在本机 Docker 环境按 `DEVELOPMENT.md` Day-0 优先级实跑双档纯 MCP 冒烟，并按 Spec 09 §7 补齐安全回归与 Hermes benchmark 复跑证据（`SC-05`、`SC-07`）。

### Task 3：用户指南与工具契约文档同步

- **目标文件**：`docs/SYSTEM_HANDBOOK.md`、`docs/user-guide/integration-mcp-python-java.html`、`docs/user-guide/mcp-reference.html`、`webui/docs/09-lucy-r1-mcp-tool-contract.md`。
- 更新 `lucy_query` 分档 `limit` 说明、客户端自主传参指引及新增 `LUCY_QUERY_INTEGRATION_MAX_LIMIT` 运维参考，并在 Spec 09 §3 / §7 补充版本修订记录（`SC-08`）。

## 浏览器验证

不适用：本条为纯 MCP Proxy 后端查询护栏变更，不改变用户可见 WebUI 表面，非 WebUI，默认不做浏览器测试。

## 验收

- 覆盖 Spec `SC-01`–`SC-09` 全部条款。
- 定向 vitest 单测、TypeScript 编译检查、`npm run lint:spec-docs`、`npm run lint:terminology` 全绿。
- 本机 Docker 实机执行 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`（覆盖 `interactive` 与 `integration` 两档纯 MCP 实测）＋安全回归＋Hermes benchmark，确认无退化。
- 本条为纯 MCP 后端变更，无 WebUI 界面改动，默认不执行浏览器测试。

## 完成定义

1. `SC-01`–`SC-09` 全部具备可复核命令输出或测试台跑次证据。
2. 4 份相关文档同步完成且无双真源矛盾。
3. 静态与文档门禁全绿，收口记录落盘后再按治理流程推进 Spec／Plan／常青池阶段至 `S5`（本条收口不表示可上线）。

## 风险

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| `integration` 客户端一次拉取 10,000 行宽表导致响应体过大 | 触发内存压力或拖慢同实例其他请求 | 严格保持 REQ-0119 SC-06 字节背压与 `LUCY_QUERY_MAX_INFLIGHT` 并发限流不放松；`defaultLimit` 仍维持 `100` 避免隐式大查询 |
| `tools/list` 缓存或静态表结构导致跨身份串档 | `interactive` 看到 `10000` 或 `integration` 看到 `1000` | 在 `tools/list` 处理器每次按当次请求 `identity.workloadClass` 动态生成 `localToolBuilders(policy)`，并用单测与 smoke 双档并发/交替请求验证 |
| 遗漏 `lucy_explain_query` 或审计 `rowCap` 旧常量引用 | 诊断结果与实际执行不一致，或误报 `truncated` | Task 1 完成后以 `rg "LUCY_QUERY_(DEFAULT|MAX)_LIMIT|numericLimit\(" webui/server/proxy/mcp-proxy.ts` 清查零遗漏 |
| Spec 09 §7 放宽上限引发安全或回答质量回归 | 违反 R1 契约版本兼容规则 | Task 2 强制重跑安全回归与 Hermes benchmark 作为 S5 收口硬前置 |
