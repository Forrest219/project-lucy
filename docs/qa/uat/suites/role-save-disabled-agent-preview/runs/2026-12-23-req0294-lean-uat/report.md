# REQ-0294 角色保存超时语义澄清与停用 Agent 行策略预览放行 — 隔离 Docker lean UAT 跑次（2026-12-23）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0294 隔离 Docker `lean` UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Antigravity |
| 委托人 | xingchen |
| 基于材料 | [REQ-0294 Spec v1.0](../../../../../specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md) · [Plan v1.0](../../../../../plans/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-plan.md) |
| 适用范围 | REQ-0294 S2/代码已合入→S5 功能合同收口（随 `v0.44.1` 补丁收口） |
| 输出位置 | `docs/qa/uat/suites/role-save-disabled-agent-preview/runs/2026-12-23-req0294-lean-uat/report.md` |

| 项 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW` |
| 栈 | 隔离 Compose `lucy-uat-0299-0294`（`docker-compose.demo.yml` + override，WebUI `55294`，MCP `57894`，`LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS=45000`） |
| 候选镜像 / git | `project-lucy:uat-v0441-707a0bf5` @ `707a0bf509fb27aed03fc8069df7cc5585562c04`（`lucyVersion=0.44.1`，`gitDirty=false`，KTX `0.16.0`） |
| MIP 分级 | `mip local`（纯 MCP 停用 Agent 拦截零回归，3/3 403 `agent_disabled`） |
| 判定 | **PASS WITH GAP**（Track A `RSDP-R0/01/02/03/04/05/06` 隔离 Docker `lean` + 真实前台 Chrome 1920×1080 全 PASS；Track B `RSDP-07/08/09/10` 超时/并发锁/非 JSON 504 故障注入臂由 30/30 自动化单测与前端组件测试覆盖，作为本跑次明确登记的 GAP） |

## 单测与组件回归

- 后端：`req0294-role-save-and-reenable.test.ts` **8/8 PASS** + `role-save-resilience.test.ts` **15/15 PASS**
- 前端：`req0294-access-write-and-preview.test.ts` **3/3 PASS** + `role-detail-row-policy-save.test.tsx` **4/4 PASS**
- 合计：**4 文件 30/30 PASS**

## 用例结果

| 用例 | SC | 验收面 | 判定 | 证据要点 |
| --- | --- | --- | --- | --- |
| `RSDP-R0` | 基线 | `API` + `UI` | PASS | `/api/health` 200（`gitSha=707a0bf5…`, `gitDirty=false`）；角色/Agent 夹具创建与 Chrome 1920×1080 登录成功，0 控制台错误 |
| `RSDP-01` | SC-01 | `API` | PASS | `role_mixed` `display`（18ms）与 `confirmationOnly`（13ms）均 200 `ok:true`、`disabledSkippedCount=4`（`agent_disabled_1..4` 升序）、无 `role_unrelated_wide` 幽灵表、`confirmation` 非空；`PATCH` 保存 200（95ms） |
| `RSDP-02` | SC-02 | `API` | PASS | `role_all_disabled` 预览 200（14ms）`ok:true` 签发 `confirmation`，`PATCH` 保存 200（79ms） |
| `RSDP-03` | SC-03 | `API` | PASS | `role_mixed` 传入非法列 `missing_col_rsdp03` 预览返回 `data.ok=false`、`reason="row_policy_field_unresolved"`、`confirmation` 为空（fail-closed） |
| `RSDP-04` | SC-04 | `UI`（前台 Chrome） | PASS | 1920×1080 打开 `/admin/roles/role_mixed`（浏览器 204ms / API 19ms），新增 `region = West` 行策略触发预览（API 42.2ms），E7 横幅清晰展示「已跳过 4 个停用状态的 Agent…重新启用这些 Agent 时将自动重新校验行级策略」、展开 4 个停用 Agent（收起可见），确认保存 200（server 165.5ms），0 console error |
| `RSDP-05` | SC-05 | `API` | PASS | 对 `agent_disabled_conflict` 仅提交 `PATCH { patch: { enabled: true } }` 返回 **409 `AGENT_REENABLE_ROW_POLICY_BLOCKED`**（`failedTables: ["demo-mysql.dataforai.superstore_orders"]`），Agent 保持停用态；切回合法角色再次启用返回 200 |
| `RSDP-06` | SC-06 | `MCP` | PASS | 停用 `agent_disabled_1` 凭证纯 MCP 调用 `initialize`/`tools/list`/`data_query_run` 全部返回 **403 `agent_disabled`**，零数据泄漏 |
| `RSDP-07`–`10` | SC-07–10 | `API` + `UI`（单测/组件） | PASS (Unit/Component GAP) | `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS` 边界、`504 ACCESS_WRITE_PREPARATION_TIMEOUT` 信封与响应头、18s 准备独立入锁、4 类 `409 ACCESS_WRITE_BUSY` 脱敏与前端非 JSON 504 兜底/草稿保留由 30/30 自动化单测与组件测试覆盖；本隔离栈未注入慢代理/并发锁超时桩（记为 GAP） |

### 真实前台浏览器分列计时（浏览器耗时 vs API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 204 ms | 42 ms |

> 详情（前台 Chrome 1920×1080）：浏览器计时 204 ms（角色加载 API 计时 19.0 ms）；行策略预览 API 计时 42.2 ms；确认保存 API 计时 165.5 ms（客户端往返 390 ms）。截图：[browser-rsdp04-role-mixed.png](./browser-rsdp04-role-mixed.png)。

## 证据文件与清理

- [req0294-rsdp01-02.json](./req0294-rsdp01-02.json)：`RSDP-01`、`RSDP-02` 实测响应与计时。
- [req0294-api-mcp.json](./req0294-api-mcp.json)：`RSDP-03`、`RSDP-05`、`RSDP-06` 实测响应与纯 MCP 403 `agent_disabled` 证据。
- [browser-rsdp04-role-mixed.png](./browser-rsdp04-role-mixed.png)：前台 Chrome 1920×1080 实拍截图。
- 清理：已执行 `docker compose -p lucy-uat-0299-0294 down` 停止并清理隔离容器（保留 named volume）。
