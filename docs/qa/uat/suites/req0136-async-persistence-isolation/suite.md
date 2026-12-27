# UAT-SUITE-REQ0136-ASYNC-PERSISTENCE-ISOLATION

| 字段 | 内容 |
|---|---|
| 稳定 ID | [REQ-0136](../../../../backlog/entries/REQ-0136-audit-trace-async-writer-and-tiering.md) |
| 版本 | [v1.1 跨批补订已确权](../../../../reviews/2026-12-27-req0136-v11-final.md) · [Spec](../../../../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md) · [Plan](../../../../plans/lucy-20261227-req0136-async-persistence-isolation-plan.md) |
| 状态 | **FAIL**，S4.2，V9 冻结，[V10 复验](runs/2026-12-27-codex-v10.md)，[AP-00 补验](runs/2026-12-27-codex-ap00.md) 后完整 Day-0 通过，[第二梯队首败](runs/2026-12-27-codex-linked.md)，AP-09、AP-10 和 0316 复核未通过，流水缺 4 笔，[连接退出与低负载配对](runs/2026-12-27-codex-exit59.md)，[v1.1 针对性验证](runs/2026-12-27-codex-v11.md)，[容量复审](../../../../reviews/2026-12-27-req0136-capacity.md)，[第九版复验](runs/2026-12-27-codex-disconnect.md)，[第八版](runs/2026-12-27-codex-streams.md)，[第七版](runs/2026-12-27-codex-trace.md)，[第五版](runs/2026-12-27-codex-day0.md)，[第四版](runs/2026-12-27-codex-expiry.md)，[前三版及首败](runs/2026-12-27-codex-writers.md)。 |
| 验证面 | strict · 真实前台 WebUI、API、纯 MCP、[UAT-MIP 专项](../mcp-inquiry-performance/suite.md)（linked） |
| 入口 | [用例](cases.md) · [夹具](fixtures.md) · [判定真源](../../INDEX.md) |

## 目标与顺序

按[验收约定](../../CONVENTIONS.md)，从可独立计数的客户端请求追至线程提交、实际传输和双库事实。覆盖合法用户、真实撤权和有界存储故障。所有用例均必做，产品交付不依赖客户环境。文档核查、测试替身和 0316 历史跑次不能抵扣。

1. Day-0 先做 AP-00 及 AP-01 至 08 的最小正反对（每项取首个故障和合法对照，AP-01 每库空载与 1.55 s 持锁。每次解除注入后连续三次合法问数）。含一次真实加表或增加 MCP 工具、核验生效及还原，先确认无其他发布写占用。约 5–10 分钟为快验目标，时间不足保留未执行项。
2. Day-0 通过才进入第二梯队，改序须记录缺口并获委托人同意。第二梯队补全故障矩阵和边界、AP-09 性能及 AP-10 混部。故障栈与正常混部隔离，禁止通过注入环境解释正常组失败。
3. 受影响联验按[0316](../req0316-runtime-stall-watchdog/suite.md)、[0310](../req0310-runtime-stability/suite.md)、[0219](../lucy-io-full-record/suite.md)、[0220](../audit-inquiry-trace-upgrade/suite.md)各自判据取证。相同镜像和指纹才可引用覆盖充分的原始跑次，本套件只判 AP，不能代签上述需求。

## 判定与存档

以 `runs/YYYY-MM-DD-<agent>-<short>.md` 为入口，关联同名子目录、原始脱敏样本及摘要清单。按 [AP-00](cases.md) 留运行参数、请求全集、预期与实测矩阵、首败、处置、回滚、清理、补验 runId 和指纹。分别记录 API、浏览器与纯 MCP 原始计时，使用“证据项 / 模式 / 浏览器耗时 / API 耗时”四列表，按[约定](../../CONVENTIONS.md)登记 faces 与 mip 关联。更新 INDEX、勾连和阶段时不得抹除历史。

任一产品违约、超限、静默漏账或判定器放过负控为 FAIL。无违约但必要身份、注入真实性、基线或样本不足为 BLOCKED。未开始为 NOT RUN。所有必做实测通过才可 PASS。普通失败不得重试洗绿。仅允许合同预先列明的故障拒绝，必须精确匹配故障窗、对象及数量并证明恢复。
