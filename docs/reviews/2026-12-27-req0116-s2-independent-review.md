# REQ-0116 自动关联推断独立终审

审阅人是负责集成与独立终审的主 Agent，编写人是 Join Graph 工作树 Agent。本文由编写人按独立审阅人返回的结论登记。基线 `main@7dcf0af45`，受审草案 `686672685`，复核增量 `b5e9f2404`。2026-12-27，**READY**，设计阻断项 0。审查限于 [Spec](../specs/lucy-20261126-auto-join-graph-inference-spec.md) 与 [Plan](../plans/lucy-20261126-auto-join-graph-inference-plan.md) 的设计及其与既有源码的衔接，运行验证 NOT RUN。

| 编号 | 独立源码核对 | 修订及判定 |
|---|---|---|
| F1 | `webui/server/semantic-layer.ts:830–834,889,973–1039` 表明关联写入 Manifest，既有写管线持发布锁 | D4 与 T2 改用现有单一持锁点，锁内重算候选和补丁，禁止嵌套持锁。已闭合 |
| F2 | `webui/server/index.ts:2704–2720` 旧 PUT 全量覆盖 sidecar | 新拒绝独立存储，读时合并历史拒绝，AJ-03 覆盖旧写入后的持久性。已闭合 |
| F3 | `webui/src/pages/semantic/join-utils.ts:17–39` 与 `TableEditor.tsx:1270–1298` 当前仅能证明命名推荐和手工确认 | D2–D3、AJ-01 与 AJ-10 要求真实外键来源和净表画像。没有合法实证时保留缺口，样本不证明唯一。已闭合 |

终审认可设计冻结和 [测试台](../qa/uat/suites/auto-join-inference/suite.md) 的断言划分。外键生成或导入、画像联验、真实前台浏览器和 MCP 运行验收仍须独立取证。版本发布不在本次范围。
