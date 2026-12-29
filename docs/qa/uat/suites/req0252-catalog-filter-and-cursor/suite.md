# UAT-SUITE-REQ0252-CATALOG-FILTER-AND-CURSOR

REQ-0252 · MCP 目录补修 · 目标版本 v0.45.1 · S1 · **NOT RUN**

[Spec](../../../../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [Plan](../../../../plans/lucy-20261229-catalog-filter-and-cursor-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

## 前置与来源

独立于[原版套件](../mcp-tool-registry-and-compatibility/suite.md)，仅承接[原始目录合同差异](../../../../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)。SC-01 来自 [Comate 20525](../../../../backlog/entries/REQ-0223-data-qa-regression-gate.md#comate-20525)，SC-02～10 为合同与对抗验收，SC-11 为万表与成本对照，SC-12 交接 [REQ-0357](../req0357-business-source-discovery/suite.md)。双案的来源和关键词不同，合成夹具仅作判据，不复制客户数据。

给定同一身份下连接甲的两个同词授权来源，使用严格客户端从实际声明出发，按词过滤并以页长 1 连续取页，预期恰好得到两项且不带隐藏来源。只有声明、过滤与真实游标三者均满足，才可提交 V0 解除复核。

## 顺序与证据

1. 获授权且候选生效后先做 Day-0，取 SC-01、04、06、08、10 的首个正反例，5～10 分钟内先判定首笔可用性。通过后跑全套。每项均为必做，先保留基线首败，再运行同条件候选。
2. 纯 MCP 严格客户端先取实际工具声明，再按声明校验并调用。Comate 另验原任务和预览，分别保留宿主是否发送、服务端是否执行、实际返回以及用户是否能继续。客户端拦截不记服务失败。合法参数未到达不得用绕开声明的调用补判成功。
3. 用同一提交、角色、快照与预算复测空参、兼容和撤权。对照组只改指定变量。记录每页有序标识、重复与缺失集合、截断、返回字节、工具次数、真实 MCP 与端到端耗时、超时、取消和恢复。
4. `mip linked`。涉及共享目录缓存、授权和连续请求，须链接[受影响的 MIP 套件](../mcp-inquiry-performance/suite.md)及实际跑次。仅功能对照不能代替专项。遵守专项的现行暂停与恢复条件。

## 判定

当前只登记，未创建跑次。执行时按[约定](../../CONVENTIONS.md#判定)新建 `runs/YYYY-MM-DD-<agent>-<short>.md`，记录构建、夹具、身份代次、SC 对应关系、原题与修正输入、逐项真值、审计、首败、复测、MIP 和清理。敏感值及真实游标均不入库。必做前置缺失记 BLOCKED，违约记 FAIL。全部满足后才可提交本项收口。不得继承原 S5 的 PASS WITH FINDINGS。
