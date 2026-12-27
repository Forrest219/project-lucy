# UAT-SUITE-MCP-INQUIRY-PERF — MCP 问询端到端性能基准与持续门禁

| 元数据 | 内容 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-MCP-INQUIRY-PERF` / v1.0（设计随 Spec v1.0 定稿） |
| 日期 | 2026-11-23 |
| 总账 / 需求 | **P1-78／REQ-030-099**；P0 核心体验／发布底线，独立门禁，不改变 0.30 既有核心分母 |
| 合同 | [Spec](../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [Plan](../../../../plans/lucy-20261123-mcp-inquiry-performance-baseline-plan.md) |
| 剧本 | [用例](cases.md) · [夹具](fixtures.md) · [跑次槽](runs/README.md) |
| 运行环境 | 本机隔离 Docker compose、真实 KTX／数据库、Public MCP、≥1 真实 Agent；全局规模档须先通过规模基线断言 |
| 当前判定 | [测试台](../../INDEX.md) **SEED_ONLY**，保留[正式 nightly 失败记录](runs/2026-12-08-kscc-nightly-record.md)。分级不改变跑次结论。 |

**增量复核**　日常功能按[实际影响分级](../../../../governance/DEVELOPMENT.md#mip-分级验收)。专项保留原始判定，逐项另附[配对归因](../../../../plans/lucy-20261216-mip-regression-attribution-plan.md)。PR lite 通过不覆盖真实 Agent。独立复核只针对绑定提交和场景。

## 目标

验证 Spec SC-01–SC-15：真实用户自然提问到正确完整答复可计时、可按场景复算、可与已接受基线比较，并能通过持续门禁发现绝对越线和相对回退。套件只测性能与证据，不实施或验收某个具体产品优化。

**题目与数据来源（不自制）**：自然问题语义与 oracle 写法引用 [P1-54 题库 Spec](../../../../specs/lucy-20261118-mcp-upgrade-question-bank-spec.md)；≥20 轮长链取自 [P1-79 长追问题组](../../../../specs/lucy-20261123-long-followup-question-pack-spec.md)（独立题组包与独立 `packDigest`）；身份、凭据、Wiki／Skill／审计行与 50 路压测 profile 引用[全局规模基线](../../scale-baseline.md)（含 §1.1 MCP-PERF 与 `uat:scale-baseline:seed:access｜wiki-skills｜audit`）；表夹具引用 [P1-34](../../../../specs/lucy-20261115-large-schema-ingestion-spec.md)。本套件不得新增自然语言题目、造数脚本或第二套规模数字；owner 侧未提供时相关用例记 BLOCKED。

## 全真性与双测程

- **Agent lane**：真实宿主自然语言→Public MCP→Lucy→真实库→最终答复。禁止 mock、预置答案、`:7878`、直连脚本冒充 Agent、换高权 Token 或更换模型凑绿。
- **MCP lane**：确定性客户端完成建连、通知、工具列表、目录／发现、查询和续查，只作阶段对照，不计入 Agent 分母。
- 两条 lane 使用同一 P1-54 题目引用和 oracle；性能套件不复制第二套自然问题。
- 所有计划尝试均保留，包括错误、意外拒绝、空信封、超时、取消、崩溃、重试和缺失证据。快速错误不算性能成功。

## 选择器

按[仓库分级](../../../../governance/DEVELOPMENT.md#mip-分级验收)触发。普通功能不启动独立测程。高风险变更按实际影响验收，下表规定触发后的样本与判据。nightly 和 release 集中执行，同候选相同指纹且覆盖充分的证据可共享。

| 选择器 | 必做范围 | 允许主张 |
|---|---|---|
| `pr` | R0／01–06／08–09 的 PR 子集；SIMPLE／FOLLOW／JOIN／DENIAL＋合法对照；MCP≥20、Agent≥3／场景 | 绝对上限与中位数；不得声称 Agent 正式 P95 或完整发布性能 PASS |
| `nightly` | R0／01–09／12／14／15（10／11 归 release；顺序以 [cases](cases.md#执行顺序与触发档映射)为准），全性能场景、冷／热、20 路、`SOAK` 持续压力与 `LONG_FOLLOW` 长追问；MCP≥100、Agent≥20／场景 | 正式分位、趋势和相对判定；连续两次无人值守后才能证明持续运行 |
| `release` | R0／01–15，全性能场景、20／50 路、`SOAK`、`LONG_FOLLOW` 和全部负控；消费已接受基线 | 出包性能门禁；正常放行仅 PASS，SEED_ONLY／FAIL／BLOCKED／NOT RUN 不得放行；唯一例外是 Spec D22 经校验的 `waived`（≠ PASS，只放行其绑定候选） |
| `upgrade-pre/post` | 与 release 同场景、同身份、同环境、同题库、同客户端／模型，含 `SOAK` 与 `LONG_FOLLOW`；PRE→POST→必要时 ROLLBACK | 实例升级性能门禁；缺 PRE 或指纹漂移即 BLOCKED |
| `optimization-ab` | 同夹具、同测程、单变量改前／改后；R0／03–09／11–12 | 供其他优化 Spec 消费，不在本套件修改产品或提高预算 |

## 必做判定

`UAT-MIP-R0／01–15` 全部为发布取证必做项。PR 的选择器只裁减本次执行范围，不改变 release 分母；`SOAK` 与 `LONG_FOLLOW` 不在 PR 执行，但不得从正式分母删除。

- 任一产品错误、错误答复、意外拒绝、预算越线、相对回退、证据篡改或负控未检出＝**FAIL**。
- 缺真实宿主、样本、基线、可比指纹或必要观测＝**BLOCKED**；题库缺长链、基线未登记压测 profile 同样 BLOCKED。
- 首次有效基线尚未具名接受＝**SEED_ONLY**，不是 PASS。
- 供应商／宿主错误只按 Spec D21 归类：证据＋审计对账后的瞬态错误有界重试，超限＝BLOCKED（`providerUnavailable`）；慢而无错误或 Lucy 侧错误＝FAIL。
- `waived`（Spec D22）只来自委托人具名、限时、绑定候选 digest 的事故修复豁免；它不是 PASS，不写基线、不晋级 `LATEST.json`，INDEX 不因此写 PASS。无豁免时 BLOCKED／SEED_ONLY 仍拦截。
- 长链按**链实例**（模板×身份×`runId`）计；同一链实例二次执行无效，不同身份执行同一模板合法（D20）。
- **长链只跑一次**：同一跑次内 `LONG_FOLLOW` 复用 `SOAK` 已产生的长链证据，不重复发起第二轮 ≥20 轮追问；跨 `runId` 的链单独计数、不与 `SOAK` 混算。
- 必做项不接受 PASS WITH GAP；INDEX 是唯一结果 SOT，Spec 状态不由此文件倒推。

## 证据与清理

每轮保存候选／环境／题库／配置／预算／客户端／模型指纹、逐次原始尝试、实际在途、阶段耗时、分位、基线差、负控和 verifier 复算结果。`SOAK` 另存窗口序号、到达模型参数、计划到达与终态一一对应关系；`LONG_FOLLOW` 另存链级与逐轮轨迹、`chainId／turnIndex／processId／hostSessionId`。公开证据必须脱敏；私有凭据和任何客户材料留在仓库外。

每轮结束后恢复延迟注入、缓存和权限夹具，删除专用 Token、容器、网络和卷。原始失败不得因后续成功或清理而删除。纯 MCP 套件不改变 WebUI，不强制浏览器测试；新增 WebUI 看板不在本套件范围。

## Target-3M 扩展规模档挂接说明（2026-11-30，遵守 Spec D13）

- 本说明**不修改** P1-78 现行已冻结预算、到达模型（`scale-baseline.md §1.1`）与 `SEED_ONLY` 基线。
- 面向未来 3 个月目标水位的 **3,200 启用表 × 200 张 RLS 表 × 500 Agent** 新规模档及长追问扩展链，已统一登记在 [scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) 并由 **`REQ-0138`** 承接测试基建扩档；新增规模档预算与 `SOAK`/`LONG_FOLLOW` 扩展条目须按 Spec **D13** 走独立具名审批（与产品优化提交分离），不得在本套件私改预算。

## REQ-0331 验收依赖专项

2026-12-27 · 仅覆盖既有 v1.0 的四类查询判定、五个正向业务身份绑定和受限对照。原性能预算、既有并发池与验收总状态保持不变。详见[独立审查与专项复验](../../../../reviews/2026-12-27-req0331-p1-cr.md)。

2026-12-27 · [REQ-0331 第二轮返修与复验](../../../../reviews/2026-12-27-req0331-r2-cr.md)。退货判定、条件聚合与真实会话复验。保留首评和公开样本回放，关联门禁 FAIL。已有合同总状态与授权范围保持不变。

## REQ-0331 第三轮关联验证（2026-12-27）

主干集成已完成。审计专项通过，参数恢复部分通过，关联 Agent 失败，保留换序哨兵首败，未收口。在 2e89cb9e7 上保留主干聚合提示，单独记录原可复制示例的覆盖差异。历史跑次和本合同原状态保留。[第三轮复核](../../../../reviews/2026-12-27-req0331-r3-cr.md)。

## REQ-0331 第四轮关联验证（2026-12-27）

S4.2，UAT FAIL。审计和参数恢复通过，真实 Agent 对照与候选各通过 13/15 个会话。两组纯 MCP 首批哨兵通过、复测均失败，未收口。 聚合输入专用提示与可复制示例并存，代理拒绝与字段可见性边界保留。判定按成功返回的来源及口径与独立真值交叉核验。本轮为 REQ-0331 专项，保留其他合同的既有结论及排期。[第四轮审查](../../../../reviews/2026-12-27-req0331-r4-cr.md)。
