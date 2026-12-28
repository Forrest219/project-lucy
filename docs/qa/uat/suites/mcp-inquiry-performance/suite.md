# UAT-SUITE-MCP-INQUIRY-PERF — MCP 问询端到端性能基准与持续门禁

| 元数据 | 内容 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-MCP-INQUIRY-PERF` / v1.0（设计随 Spec v1.0 定稿） |
| 日期 | 2026-11-23 |
| 总账 / 需求 | **P1-78／REQ-030-099**，P0，[v0.45.0 同列车非核心](../../../../backlog/README.md#mip-045)，独立发布与升级性能门禁 |
| 合同 | [Spec](../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [Plan](../../../../plans/lucy-20261123-mcp-inquiry-performance-baseline-plan.md) |
| 剧本 | [用例](cases.md) · [夹具](fixtures.md) · [跑次槽](runs/README.md) |
| 运行环境 | 本机隔离 Docker compose、真实 KTX／数据库、Public MCP、≥1 真实 Agent；全局规模档须先通过规模基线断言 |
| 当前判定 | [测试台](../../INDEX.md) **BLOCKED**（2026-12-28）。[正式探针与本地诊断](runs/2026-12-28-formal-diagnostic/report.md)仅归档。保留[历史失败记录](runs/2026-12-08-kscc-nightly-record.md)及历史 SEED_ONLY。GitHub [PR 轻量档](runs/2026-12-28-pr-baseline/report.md)单列。 |

**增量复核**　日常功能按[实际影响分级](../../../../governance/DEVELOPMENT.md#mip-分级验收)。专项保留原始判定，逐项另附[配对归因](../../../../plans/lucy-20261216-mip-regression-attribution-plan.md)。PR lite 通过不覆盖真实 Agent。独立复核只针对绑定提交和场景。

## 0.45 验收安排

**当前暂停真实 Agent 与 nightly**。下方触发档与用例供恢复后执行。额度恢复后仍待委托人确认。当前无正式认可基线，`releaseReady=false`，不得以归档记录补齐样本。

| 类别 | 已有证据 | 仍需验证 |
|---|---|---|
| A 类工程修复 | 修复分支离线回归 487/487。GitHub 工作流两次在模型预检结束，复验定位 HTTP 402。 | 核对集成提交的错误留证、10 个负控、基线复算、发布制品目录与镜像绑定。 |
| B 类升级复验 | 隔离栈 R0 自检 6/6。升级脚本的非默认端口和容器传递已用模拟环境复核。源级字段裁剪不证明角色间列权限差异。 | 按[续办计划](../../../../plans/lucy-20261123-mcp-inquiry-performance-baseline-plan.md#mip-045-plan)重新执行全套 R0／01–15，分别提交同卷 PRE／POST 与发布候选证据。 |
| C 类历史诊断 | [跑次目录](runs/README.md)保留失败、中断和脱敏观察。 | 只供定位，未完成的 29 组 MCP 与 9 题 Agent 抽测均不作正式判定样本。 |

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
- PR lite 档（`--trigger pr --lite --ci-baseline`）若唯一未过门禁为 D8 相对回退，正确性、绝对预算、伴随哨兵、证据与基线可比性全部通过时，允许一次独立复测确认（新 `runId`、首轮证据保留，两次独立采样均回退才 FAIL；Spec D24）。其他失败立即阻断，不复测兜底。

## 证据与清理

每轮保存候选／环境／题库／配置／预算／客户端／模型指纹、逐次原始尝试、实际在途、阶段耗时、分位、基线差、负控和 verifier 复算结果。`SOAK` 另存窗口序号、到达模型参数、计划到达与终态一一对应关系；`LONG_FOLLOW` 另存链级与逐轮轨迹、`chainId／turnIndex／processId／hostSessionId`。公开证据必须脱敏；私有凭据和任何客户材料留在仓库外。

每轮结束后恢复延迟注入、缓存和权限夹具，删除专用 Token、容器、网络和卷。原始失败不得因后续成功或清理而删除。纯 MCP 套件不改变 WebUI，不强制浏览器测试；新增 WebUI 看板不在本套件范围。

## Target-3M 扩展规模档挂接说明（2026-11-30，遵守 Spec D13）

- 本说明**不修改** P1-78 现行已冻结预算、到达模型（`scale-baseline.md §1.1`）与 `SEED_ONLY` 基线。
- 面向未来 3 个月目标水位的 **3,200 启用表 × 200 张 RLS 表 × 500 Agent** 新规模档及长追问扩展链，已统一登记在 [scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) 并由 **`REQ-0138`** 承接测试基建扩档；新增规模档预算与 `SOAK`/`LONG_FOLLOW` 扩展条目须按 Spec **D13** 走独立具名审批（与产品优化提交分离），不得在本套件私改预算。
