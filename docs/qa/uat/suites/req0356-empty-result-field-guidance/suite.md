# UAT-SUITE-REQ0356-EMPTY-RESULT-FIELD-GUIDANCE

REQ-0356 · 空结果时按当前可见字段提示核对筛选维度 · 目标版本 v0.45.1 · S1 · **NOT RUN**

[Spec](../../../../specs/lucy-20261229-empty-result-field-guidance-spec.md) · [Plan](../../../../plans/lucy-20261229-empty-result-field-guidance-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

## 前置与原任务

来源为[Comate 原任务](../../../../backlog/entries/REQ-0223-data-qa-regression-gate.md#comate-20525)。SC-01 复验用户任务，SC-02～06 为合同及对抗用例，SC-07 复核客户端差异。给定同一名称与同源可见字段，先按内部名查空，再由用户按提示改查外部名，应能命中原记录，首次查询保持零行。

先按[专题验证](../../../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)的 V0 核对声明、授权和定义，再独立跑 V3，共用 V5、V6 的权限与宿主对照。两案分别计分，禁止以用户点名后的恢复替代自主发现。

## 顺序与判定

获授权且候选生效后，Day-0 先用 5～10 分钟验证 SC-01 与 SC-06，首败即留证，随后完成其余必做项。按[判定规则](../../CONVENTIONS.md#判定)逐条记录。必做条件缺失记 BLOCKED，实际违约记 FAIL，全部达到预期方可通过。当前仅登记，无跑次。

## 成本和证据

初判 `mip local`，仅评估现有工具上的局部行为，不改共享执行机制。开工和合入时复核实际差异，涉及共享缓存、权限热路径、调度、执行引擎或跨请求放大时升级[专项 MIP](../mcp-inquiry-performance/suite.md)。在同栈、同身份、同快照下比较改前与候选，保留成功、错误、超时和恢复，记录工具次数、行数、响应字节、真实 MCP 和端到端耗时。

本项另记首个正确换列前的重复错列数、实际改查条件及返回行数。每次新建 `runs/YYYY-MM-DD-<agent>-<short>.md`，列出提交、夹具、身份范围、原题、脱敏请求与回执、逐项判据、结果及清理情况。不得以其他套件跑次代替。
