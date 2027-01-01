# UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION — 查询参数推断与歧义修复

| 元数据 | 内容 |
|---|---|
| 需求 | P1-92／REQ-030-113 · [Spec](../../../../specs/lucy-20261214-query-argument-normalization-spec.md) · [Plan](../../../../plans/lucy-20261214-query-argument-normalization-plan.md) |
| 当前判定 | **PASS WITH FINDINGS**（S5｜`mip local`）· v1.0，2027-01-01 隔离 Docker `lean` + Claude Code 跑次（候选 `de5ae9aa`，`gitDirty=false`）：协议面 49/49 PASS，Claude Code QAN-07 零旁路且 07a/07c/07d 撤权恢复/07e 固定报文与恢复全过；同日委托人批准将 07b/07e 宿主先澄清/暂停调为观察项；见 [2027-01-01 跑次](runs/2027-01-01-isolated-lean-qan-claude-code/report.md) · [S5 收口](../../../../reviews/2027-01-01-req030-113-s5-closure-record.md) · [2026-12-25 底账](runs/2026-12-25-isolated-lean-qan/report.md) |
| 必做面 | MCP · strict · Docker lean · [夹具](fixtures.md) · [用例](cases.md) · [跑次槽](runs/README.md) |
| 性能 | `mip local` · 仅规范查询参数，QAN-08 保留显式、推断、拒绝与重放的耗时和调用对照。 |

## 执行顺序

1. R0 冻结构建摘要、配置、工具 schema、策略代次、对象版本、原生宿主和模型。以 `docker compose -f deploy/compose/<file>.yml -p <project> up -d` 启动隔离项目。独立核对 SQL 和权限矩阵。仅连接本次 Lucy，仓库外空目录、新会话、禁用记忆和非原生旁路。探针与正式题分开。
2. 先在真实 /mcp 逐报文执行 01–06，再做涉及模型的独立原生宿主题，每个独立自然题新进程（明确要求的澄清、撤权、同会话恢复沿用原会话），禁止预塞答案。记录首次响应，复测和恢复分列。自然题先于显式题。宿主无法满足隔离记 BLOCKED，问数轨迹发生旁路、写调用或错误结果记 FAIL。夹具准备和治理方受控变更独立审计。
3. 08 使用相同环境、身份和数据，按[局部计时约定](../../CONVENTIONS.md)对照改前请求或等价的合法路径。每分支至少 3 次，逐样本列值，记录调用次数、错误和恢复，不声称 P95。保留 08 的全部专项断言。完整 MIP 由版本候选统一执行。

**本轮必做对照**。按 QAN-04a–c 分开冻结连接与联接身份，跑 QAN-07e 的不可区分、暂停和恢复。确认业务条件明确时零额外追问。

## 证据与总判定

各 SC 按同号 UAT 行及全部子项验收。保留脱敏请求、实际执行参数、身份代次、调用与审计关联键、SQL 真值、响应指纹、首尝试、最终答复、分段耗时、失败原因和恢复记录。拒绝须有合法对照，缺下游执行证据不能推断零执行。按[测试台约定](../../CONVENTIONS.md)判定，已证实违约记 FAIL，缺必要环境或证据记 BLOCKED，缺项不以其他成功抵销。逐项全过且清理完成才可登记 PASS。


按 [098 联合验收](../context-content/cases.md#联合验收与证据归属)区分服务端、宿主与用户结果。每题记录业务描述、原话、补充次数、调用和耗时，顺序互换的两轮各自判定。QAN-03、05、07 必须同时覆盖协议拒绝、隔离恢复和无需技术参数的实际选择。
