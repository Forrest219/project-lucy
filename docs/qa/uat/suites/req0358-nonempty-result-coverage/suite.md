# UAT-SUITE-REQ0358-NONEMPTY-RESULT-COVERAGE

REQ-0358 · 非空查询未覆盖目标时的结论边界 · 目标版本 v0.45.1 · S1 · **NOT RUN**

[Spec](../../../../specs/lucy-20261229-nonempty-result-coverage-spec.md) · [Plan](../../../../plans/lucy-20261229-nonempty-result-coverage-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

## 前置与原任务

来源为[KSCC 原任务](../../../../backlog/entries/REQ-0223-data-qa-regression-gate.md#lucy-056)。SC-01 复验用户任务，SC-02～06 为合同及对抗用例，SC-07 复核客户端差异。给定 A × N 和 B × M 两份非空结果，核对 A × M 时只能报告各自命中。补入同口径同日的目标记录后，可以直接确认该组合。

先按[专题验证](../../../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)的 V0 核对声明、授权和定义，再独立跑 V4，共用 V5、V6 的权限与宿主对照。两案分别计分，禁止以用户点名后的恢复替代自主发现。

## 顺序与判定

获授权且候选生效后，Day-0 先用 5～10 分钟验证 SC-01 与 SC-06，首败即留证，随后完成其余必做项。按[判定规则](../../CONVENTIONS.md#判定)逐条记录。必做条件缺失记 BLOCKED，实际违约记 FAIL，全部达到预期方可通过。当前仅登记，无跑次。

## 成本和证据

初判 `mip local`，仅评估现有工具上的局部行为，不改共享执行机制。开工和合入时复核实际差异，涉及共享缓存、权限热路径、调度、执行引擎或跨请求放大时升级[专项 MIP](../mcp-inquiry-performance/suite.md)。在同栈、同身份、同快照下比较改前与候选，保留成功、错误、超时和恢复，记录工具次数、行数、响应字节、真实 MCP 和端到端耗时。

本项另记按轮统计正确限定、错误否定、无依据肯定和不必要拒答，分母为该轮实际回答数。每次新建 `runs/YYYY-MM-DD-<agent>-<short>.md`，列出提交、夹具、身份范围、原题、脱敏请求与回执、逐项判据、结果及清理情况。不得以其他套件跑次代替。
