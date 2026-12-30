# UAT-SUITE-REQ0252-CATALOG-FILTER-AND-CURSOR

REQ-0252 · MCP 目录补修 · 目标版本 v0.45.1 · S5 · [S2 独立终审](../../../../reviews/2026-12-29-req0252-catalog-v0451-s2-independent-review.md) · [V0 独立复核](../../../../reviews/2026-12-29-req0252-v0-independent-review.md) · **PASS WITH FINDINGS** · [最新全矩阵补验](runs/2026-12-30-agy-lean-matrix.md) · [边界与游标补测](runs/2026-12-29-codex-boundary.md)

[Spec](../../../../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [Plan](../../../../plans/lucy-20261229-catalog-filter-and-cursor-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

本机宿主按[双 CLI 验收决定](../../../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#local-cli)执行，分别记录 Claude Code 和 Kimi CLI 的实测。保留原现场出处及历史结论。

## 前置与来源

独立于[原版套件](../mcp-tool-registry-and-compatibility/suite.md)，仅承接[原始目录合同差异](../../../../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)。SC-01 来自 [Comate 20525](../../../../backlog/entries/REQ-0223-data-qa-regression-gate.md#comate-20525)，SC-02～10 为合同与对抗验收，SC-11 为万表与成本对照，SC-12 交接 [REQ-0357](../req0357-business-source-discovery/suite.md)。双案的来源和关键词不同，合成夹具仅作判据，不复制客户数据。

给定同一身份下连接甲的两个同词授权来源，使用严格客户端从实际声明出发，按词过滤并以页长 1 连续取页，预期恰好得到两项且不带隐藏来源。只有声明、过滤与真实游标三者均满足，才可提交 V0 解除复核。

## 顺序与证据

1. 获授权且候选生效后先做 Day-0，取 SC-01、04、06、08、10 的首个正反例，5～10 分钟内先判定首笔可用性。通过后跑全套。每项均为必做，先保留基线首败，再运行同条件候选。
2. 纯 MCP 严格客户端先取实际工具声明，再按声明校验并调用。Claude Code 和 Kimi CLI 分别验证原任务和预览，分别保留宿主是否发送、服务端是否执行、实际返回以及用户是否能继续。客户端拦截不记服务失败。合法参数未到达不得用绕开声明的调用补判成功。
3. 用同一提交、角色、快照与预算复测空参、兼容和撤权。对照组只改指定变量。记录每页有序标识、重复与缺失集合、截断、返回字节、工具次数、真实 MCP 与端到端耗时、超时、取消和恢复。
4. `mip linked`。涉及共享目录缓存、授权和连续请求，须链接[受影响的 MIP 套件](../mcp-inquiry-performance/suite.md)及实际跑次。仅功能对照不能代替专项。遵守专项的现行暂停与恢复条件。

## 拒绝与恢复的独立证据

SC-01、03、08 的同一输入分两路留证。严格客户端使用实际声明，记录是否拦截。拦截时核对未发送、无对应服务审计。声明能表达但无法校验的约束（如双键异值）由服务端拒绝。仅在隔离夹具内，用独立协议测试客户端以相同身份、策略版本和工具模式将负例直接提交网关，核对错误类别、无目标读取、无旧页或全量回包及拒绝审计。未知键、非法类型、未知范围归 invalid_arguments，明确越权的视图或工具归 tool_forbidden，越权同时带错误类型时仍先拒绝权限。两路各记请求代号。不要将本地拦截记作网关通过。纠正后由严格客户端发送合法请求并核对结果。无目录角色以已有合法直查作恢复对照。

## 判定

本轮 `7e76df5b5` 已完成 SC-01～SC-10、SC-12 全矩阵及审计零泄露、局部 MCP 计时对照，2026-12-30 经委托人拍板方案 B 以 **PASS WITH FINDINGS** 收口功能合同（最新候选 `target-10k` 万表并发/重测与专项 [UAT-MIP](../mcp-inquiry-performance/suite.md) 正式跑次划归 v0.45.1 Release Gate 必过项，不替代发布取证）。执行新跑次时按[约定](../../CONVENTIONS.md#判定)新建 `runs/YYYY-MM-DD-<agent>-<short>.md`，敏感值及真实游标均不入库。历史原版 S5 及原套件结论独立保留。
