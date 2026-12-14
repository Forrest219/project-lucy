# UAT-SUITE-LARGE-TABLE-QUERY-GUARD — 大表查询护栏与按数据源故障隔离（Phase 1）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-LARGE-TABLE-QUERY-GUARD` |
| 总账 | **REQ-0208**（原 `REQ-0175`） |
| 合同版本 | Spec／Plan v1.0（S5｜UAT PASS WITH GAP 已收口） |
| 关联 | [Spec](../../../../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [Plan](../../../../plans/lucy-20261211-large-table-query-guard-and-source-isolation-plan.md) · [正文](../../../../backlog/entries/REQ-0208-mcp-workload-source-isolation.md) · [终稿确权评审](../../../../reviews/2026-12-11-req0149-req0208-final-review.md) |
| 环境 | 本机 Docker `lean`（隔离栈）；双数据源（慢源 A／健康源 B）；真实纯 MCP；无浏览器必做臂 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict`、`mip exempt` |
| 结果 | **PASS WITH GAP**（S5｜2026-12-12 [跑次](runs/2026-12-12-ksxc-uat/report.md)。LTG-R0／01／02／03／04／06 PASS；LTG-05 触发臂 BLOCKED、`data.next_step` 缺口见 Findings。修复 `lucy_read_source` 未透出 `queryGuard`。≠ 可上线） |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 候选 Docker 镜像含 REQ-0208 修复；记录镜像 ID、`gitSha`、dirty 标记、MCP 地址 | 整套 BLOCKED |
| A | Owner 会话可修改 `ktx.yaml` 连接级 `query_guard` 与 `mcp_capacity` | 配置臂 BLOCKED |
| M | 已授权纯 MCP 问数身份，至少可见大表源 A 与健康源 B | 查询臂 BLOCKED |
| S | 两个独立数据连接：慢源 A（可注入延迟／超时／`aborted`）与健康源 B | SEG-04／LTG-05 BLOCKED |
| Q | 至少一张大表可配置 `query_guard.mode=require` 与 `required_filter_columns=["dt","cost_month"]` | LTG-02／03 BLOCKED |
| F | 可注入上游超时／连接中断的受控故障缝 | LTG-05 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| LTG-R0 | 前置 | 记录镜像 ID、`gitSha`、KTX 版本、MCP 地址；Docker healthy；确认 `lean` 档与双源连接可用 |
| LTG-01 | SC-01 | 连接级与源级 `query_guard` 经 `lucy_read_source` 返回 `queryGuard`（源级覆盖连接级）；未配置表默认 `off` 且响应兼容；非法配置保存时 fail-closed 拒绝 |
| LTG-02 | SC-02 | `require` 且无必选过滤列时，`lucy_query` 零上游执行返回 `missing_required_filter`、`retryable=true`、`source` 与提示；补 `dt` 后正常执行；字符串／表达式 filters 保守拒绝 |
| LTG-03 | SC-03 | `warn` 模式放行查询，只在 `_meta.lucy.queryGuard`／`data.next_step` 提示，结果数据与基线逐字节一致 |
| LTG-04 | SC-04 | 慢源 A 并发超过 `mcp_capacity.max_inflight` 时快速返回 `question_budget_concurrency_exceeded` 且 `capacityScope=connection`／`sourceConnectionId` 正确；健康源 B 100% 成功且 p95 无显著劣化；槽位 100% 归还；无第二套计数 |
| LTG-05 | SC-05 | 源 A 连续 5 次超时／`aborted` 后进入 `source_circuit_open`；第 6 次毫秒级拒绝、不打上游；源 B 不受影响；冷却后同一连接只放行 1 个探测请求；业务错／ACL／护栏拒绝不触发熔断；随机 `connectionId` 洪泛下状态表有界 |
| LTG-06 | SC-06 | 既有 P1-82、REQ-0119、REQ-0222 回归 vitest 全绿；审计原因码归类正确 |

## 执行顺序（Day-0 优先）

1. LTG-R0 → LTG-06（单测门禁）→ LTG-01 → LTG-02 → LTG-03。
2. LTG-04 → LTG-05（双源故障注入）。
3. 长周期／组合回归默认第二梯队，Day-0 绿后再排。

## 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有隔离 Docker 双源跑次落盘。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。
- 不得把静态评审、Code Review 或仅 API smoke 写成 UAT PASS。
- 本套件只证明“过滤列存在”护栏与连接级隔离，不证明过滤具有选择性；不得把 P4 收益写成无边界结论。

## 跑次

- [2026-12-12-ksxc-uat](runs/2026-12-12-ksxc-uat/report.md)：**PASS WITH GAP**。
