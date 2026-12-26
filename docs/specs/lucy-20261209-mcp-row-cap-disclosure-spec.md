# MCP 行数围栏披露与分批取数指引 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP 行数围栏披露与分批取数指引 Spec |
| 文档类型 / 版本 | 产品功能合同（MCP Proxy 响应契约＋数据问答运行时指导）／**v0.4** |
| 日期 / 目标版本 | 2026-12-09／待委托人裁定 |
| 功能编号 / 优先级 | **REQ-0221**／**P1（不入既有核心分母）** |
| 阶段 | S5 |
| 收口范围 | scoped：核心套件 RCD-R0／01／02／03／04／08；不含 FUP（RCD-F03／05／06／07／08／09）、SC 余臂；FUP 挂 v0.41.0 |
| 状态 | S5｜v0.4；功能合同已收口（2026-12-10，scoped：核心套件）。证据＝合入后跑次 [2026-12-10-v041-s5-core](../qa/uat/suites/mcp-row-cap-disclosure/runs/2026-12-10-v041-s5-core/report.md)（镜像 `uat-0221-0222-v041`／`gitSha=2cc268e8`）＋[收口记录](../reviews/2026-12-10-req0221-0222-s5-closure-record.md)。测试台核心 PASS WITH FINDINGS；FUP BLOCKED（挂 `v0.41.0`）。不入核心分母。≠ 可上线 |
| 需求来源 | 委托人 2026-12-09 授权起草；[现场报告交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md)（客户 `v0.40.0` Q4、lab E6／E8）；[评审记录](../reviews/2026-12-09-rowcap-partition-guard-suite-codex-review.md) |
| 实施主体 | 预期：`webui/server/proxy/answer-verifiability.ts`、`webui/server/proxy/mcp-proxy.ts`（含 `staticCoreRuleLines`）、`webui/server/proxy/query-limit-policy.ts`、`webui/config/data-qa-instructions.md`、`docs/specs/lucy-20261107-answer-verifiability-spec.md`（增补可选字段）、`webui/docs/09-lucy-r1-mcp-tool-contract.md`、`docs/user-guide/mcp-reference.html`（待开发授权后复核） |
| 实施计划 | [Plan](../plans/lucy-20261209-mcp-row-cap-disclosure-plan.md) |
| 需求正文 | [REQ-0221](../backlog/entries/REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md) |
| 测试台 | [UAT-SUITE-MCP-ROW-CAP-DISCLOSURE](../qa/uat/suites/mcp-row-cap-disclosure/suite.md)（INDEX 核心 **PASS WITH FINDINGS**；[FUP](../qa/uat/suites/mcp-row-cap-disclosure-fup/suite.md) BLOCKED） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.4 | 2026-12-09 按 Codex 对抗评审第 3 轮修订（三轮评审结束，本版未再复审）：（1）D4 修正游标分批的静默漏行风险：游标提示一律要求「用同一过滤、同一升序全序从首屏重新开始」，首批不是该排序时旧页只作预览；键来源收紧为 Manifest 声明的 `pk`（隐含非空唯一），仅 overlay 治理颗粒度的来源不给游标；（2）D1 写清三类失败分支（增补计算失败用最小载荷、结构化非对象只省该载体、既有块装配失败照旧失败）；（3）D3／出口统一限定 KTX 路径成功行结果；（4）D5 与需求正文统一拆查判据，并限定短页简述只针对 `rowCap`；（5）UAT 补 B 依赖、请求形状、完整取数与预算耗尽分设。 |
| v0.3 | 2026-12-09 按 Codex 对抗评审第 2 轮修订：① D5 撤销「多分区一律每分区单独查询、不合并」，跨分区汇总、去重、全局排序与 Top-N 保留原跨分区查询，仅在已证明分解等价的明细取数上拆查；② D1 增加 `rowCap` 自身失败边界（只降级、不使成功请求失败）与出口范围（KTX JSON／SSE 路径；Hive 直连不在本条出口）；③ D2 补三值真值表与行数权威来源，无末行时不给游标；④ D4 收紧键来源（简单列引用、当前请求暴露视图下可返回且可过滤，不承诺非空与唯一）；⑤ D7 分别量上游原始 body、逻辑字段 UTF-8 与 wire 增量，标识符超长降级；⑥ 去掉对 `rowCap` 持久审计的承诺，运行观察改以响应正文为准；⑦ D5 增补复述分寸（仅触顶、下调或不确定时说明）；⑧ UAT 分设握手证据与 Agent 行为，补完整取数臂与预算耗尽臂。 |
| v0.2 | 2026-12-09 按 Codex 对抗评审第 1 轮修订：① 披露载体改为在既有 `answer_verifiability` 块内增补可选字段 `rowCap`（沿用 `sourceSelection` 先例、`schema_version` 不变、三载体投影与「不得省略」指令现成），不再另设顶层 `row_cap`；② 重定义 `clamped`／`returnedRows`／`mayHaveMore`（三值）；③ `batchHint` 仅限明细、单列已发布键，复合键与聚合不提供；④ SC-04 改为五个数据页加一个空终止页，逐页对账；⑤ 无主键臂改为不改变 REQ-0183 拒绝合同的负控；⑥ 体积由「<400 字节」改为绝对上限加临界用例；⑦ 指引事实源补 `staticCoreRuleLines` 并捕获 `initialize` 实际下发文本；⑧ 去掉「严格旧 schema 客户端」承诺（`lucy_query` 无 `outputSchema`）；⑨ 补预算延续与画像、术语、Day-0 顺序。 |
| v0.1 | 2026-12-09 初稿。承接现场报告 Q4：行数围栏截断只在 `_meta` 披露、模型不可见；补分批取数指引。不新增服务端分页协议，不改任何行数上限。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：`lucy_query` 的成功行结果在模型可见的 `answer_verifiability.rowCap` 中披露请求值、生效值、是否下调、返回行数与「可能还有更多」；对已发布单列主键的明细结果，触顶时给出游标分批取数指引；数据问答运行时指导写明「明细按所指分区过滤并分批取数」「跨分区汇总保留原跨分区查询」「按主键游标分批」「触顶不得声称完整」，并保证新指导经 `initialize` 实际下发。
- 本条出口：SC-01–SC-10，覆盖响应字段契约、三载体一致、游标分批端到端（含空终止页）、负控、背压临界、Agent 载体行为、文档同步与静态门禁。
- 不在本条出口：服务端 `offset`／`cursor` 分页协议；任何行数上限或分档变更（归 REQ-0192）；REQ-0119 字节背压与并发限流变更；复合键与无主键来源的分批保证；分页期间数据一致性保证；聚合查询的分页；Hive 直连类型查询路径的 `rowCap`；`rowCap` 的持久审计；修改 `@kaelio/ktx` 上游源码；WebUI 界面或导航变更；客户离线 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：请求 `limit=5000` 得到 1000 行，`content` 与 `structuredContent` 无显式提示（仅 `sql` 字段隐含 `LIMIT 1000`），Agent 易把 1000 行当完整；多分区合查只拿到先排序的分区且无提示。**报告面**：未触碰 | **问数面**：`answer_verifiability.rowCap` 如实披露；Agent 可按指引分批取完。**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-02`、`SC-04`、`SC-05` | — |
| P2 治理方 | **语义口径面**：未触碰。**权限授权面**：未触碰 | **语义口径面**：未触碰。**权限授权面**：披露字段只含数值、布尔值与固定文案，且 `batchHint` 只引用调用方已有权返回且可过滤的字段；ACL／行策略边界不变 | P2·语义口径面 ＝／P2·权限授权面 ＝ | `SC-06` | — |
| P3 运维方 | **交付运维面**：未触碰。**运行观察面**：行数围栏披露只在 `_meta`，客户侧排障需翻 `_meta` | **交付运维面**：未触碰。**运行观察面**：客户转述的响应正文即可看出是否被下调或触顶 | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-01`、`SC-02` | — |
| P4 管理层 | **口径质量面**：截断结果可被当作完整结果引用。**业务结果面**：不完整数据可能流入对外叙事 | **口径质量面**：触顶即披露，不得声称完整。**业务结果面**：降低不完整结果对外的风险 | P4·口径质量面 ↑／P4·业务结果面 ↑ | `SC-01`、`SC-05` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。仅在已有 `answer_verifiability` 块内追加可选字段与指引文字，不改行数上限、不拒绝任何此前成功的请求、不改返回的行与顺序。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 不新增任何拒绝或门禁。唯一新增的临界风险是响应体积（SC-07 覆盖临界用例，且错误合同不变、减小 `limit` 可重试）。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-01`／`SC-02` 验下调与触顶披露；`SC-03` 验未触顶不产生误导；`SC-04` 验按指引的合法分批取数真实成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。双身份令牌与分区夹具均在本机 Docker 内自备；宿主确实不可用才记 BLOCKED，宿主可用而服务端未下发新指引记 FAIL。 |

---

## 1. 关键设计裁决（D1–D8）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 披露载体** | 在既有 `answer_verifiability` 块内新增**可选**字段 `rowCap`（沿用 `sourceSelection?` 先例：块内可选字段、`schema_version` 保持 `"1"`）。块已有三载体同名投影（`content[0].text` 内 JSON、`structuredContent`、`_meta.lucy.answer_verifiability`）、`structuredContent` 缺失或非对象时的 `carriers.structuredContent=omitted_not_object` 降级、同名键冲突失败路径，以及「用户答复中必须复述」的运行时指令。`_meta.lucy.guardrails` 与 `_meta.lucy.result` 保持不变。错误响应（`isError`）不带块，与现行一致。 | 须同步增补 [answer-verifiability Spec](lucy-20261107-answer-verifiability-spec.md) §5 的可选字段定义与既有 `sourceSelection` 的共存规则；不得改变既有必填键。**自身失败边界（三类分支）**：（a）`rowCap` 自身的计算异常或超限只降级为最小载荷 `{mayHaveMore:null}`，不得使原本成功的请求变为 `answer_verifiability_assemble_failed`，也不得整体静默省略；（b）结构化载体缺失或非对象只省该载体并标 `carriers.structuredContent=omitted_not_object`；（c）既有块的装配失败（同名键冲突、wire 保真失败、证据缺失）照旧失败，不被本条吞掉。**出口范围**：KTX 路径的 JSON 与 SSE 成功行结果（含空结果）；Hive 直连路径有独立块装配，不在本条出口；错误、`isError` 与非 200 路径不产块，与现行一致。 |
| **D2 `rowCap` 字段与语义** | `returnedRows` 以最终返回给调用方的行数组为权威来源（与 `_meta.lucy.result` 同源；多个嵌套容器时取行结果容器，不用 `totalRows` 替代真实数组）。`requestedLimit`：调用方原始传入值，未传或非数值为 `null`，不取整；`effectiveLimit`：策略调整后的生效值；`maxLimit`、`workloadClass`：同 `_meta.lucy.guardrails`；`clamped`：`requestedLimit` 为数值且大于 `effectiveLimit`（仅表示策略下调了请求，与实际行数无关）；`returnedRows`：最终返回行数组的长度（授权与行策略处理之后）；`mayHaveMore`：三值。真值表：上游明确标记截断为 `true`（即使 `returnedRows` 未知）；否则 `returnedRows` 未知为 `null`；否则 `returnedRows >= effectiveLimit` 为 `true`；否则 `false`。`mayHaveMore` 不为 `false` 但 `returnedRows` 未知或为 0 时，不提供任何游标指令（无末行可取）。 | `mayHaveMore=false` 只表示「在本次生效上限与授权视图内未触顶」，不是跨快照的完整性证明；`true` 只表示「可能还有更多」。 |
| **D3 出现范围** | 所有成功的 KTX 路径 `lucy_query` 行结果（明细与聚合）都带 `rowCap`（Hive 直连路径不在本条出口，仍使用既有可核对块）；`lucy_explain_query` 不变（其 `guardrails` 已按身份输出）。聚合的 `returnedRows` 指返回的分组行数。 | 不因「未触顶」而省略字段，避免靠字段缺失传达信息。 |
| **D4 `batchHint`** | 仅当响应为明细模式（`_meta.lucy.detailMode` 为 `grain_row_projection`）、`mayHaveMore` 不为 `false`，且该来源的键是 **Manifest 声明的单列 `pk`**（隐含非空唯一；仅来自 overlay 治理颗粒度而未声明主键的来源给 `batchHintUnavailable="key_not_declared_primary"`，不给游标），并且 `returnedRows>0` 且末行取值可得、该列在**当前请求钉住的暴露视图**下可返回且可过滤时，`rowCap.batchHint` 给出：来源限定字段名、`order_by` 该列升序、下一批对该列加 `> 上一批最后一行的该列原值` 过滤、`limit` 不超过 `maxLimit`；**游标提示总是要求从首屏重新开始**：用同一过滤集合、`order_by` 该列升序、取首批，之后每批对该列加 `> 上一批最后一行的该列原值`；当前这一批若不是该升序全序的首批（例如按其他列或降序取得），它只作预览，不得直接接续游标。游标值取自上一批返回行的原值，不做类型转换，字符串按数据库排序规则比较。复合键提供 `batchHintUnavailable="composite_key"`；聚合结果与无已发布键的结果不提供 `batchHint`，也不给出任何分页指令。 | 不新增服务端分页协议；不得暗示主键过滤可绕过 ACL 或行策略；`batchHint` 引用的字段必须是该调用身份有权返回且可过滤的字段，否则按「不可用」处理；不承诺分页期间数据变化与同键并发写的一致性；非 `pk` 或可空键的来源不给游标，因此不存在同键跨页或 `NULL` 键被静默跳过的情形；任一资格校验失败只撤掉 `batchHint` 并给 `batchHintUnavailable` 原因，不影响查询成交。无可信行标识的明细仍按 REQ-0183 拒绝，不因本条放行。 |
| **D5 数据问答运行时指导** | 增补：明细取数且用户指定了某分区时，按该分区过滤查询并分批取数；跨分区汇总、去重、全局排序与 Top-N 保留原跨分区查询，不拆分求和，也不因本指引放弃原查询；仅当已证明分解后合并与原查询等价（如逐分区取明细后合为明细集合）才拆分；`mayHaveMore` 不为 `false` 时不得声称结果完整，须按 `batchHint` 分批或向用户说明；不以聚合表达式冒充明细；分批循环受问询预算约束，预算耗尽按既有 `lucy_continue_question` 流程继续，仍不足则如实报告部分结果；复述分寸：仅 `rowCap` 一项在 `mayHaveMore` 不为 `false` 或 `clamped=true` 时才向用户说明上限与分批情况，短页不复述整块 `rowCap`，既有的来源、口径与数据截止期三项披露要求不变。用户只需样本或尚未证明游标可用时，不发额外分批调用指导事实源有两处，须同步：`webui/config/data-qa-instructions.md` 与代码中 `staticCoreRuleLines`（完整与基础两路指引均调用它）。 | `CLAUDE.md` 仍只做指引；验收以 `initialize.result.instructions` 的**实际下发文本**为准，不以文件内容代替。 |
| **D6 兼容** | 新增的是已有块内的可选字段，沿 `sourceSelection` 先例处理。`lucy_query` 当前未声明 `outputSchema`，因此**不承诺**对封闭属性的严格客户端 schema 兼容；兼容保证限于：既有字段不变、`tools/list` 不变、既有冒烟必过项不变、对 `answer_verifiability` 内未知可选字段容忍的客户端不受影响。 | 若后续要声明 `outputSchema`，须另立条目并先冻结旧载荷样本。 |
| **D7 体积** | `rowCap` 字段集固定，**逻辑字段**（单载体内 `rowCap` 序列化的 UTF-8 字节）上限 600，三载体合计不超过 1800；`batchHint` 使用固定模板，来源限定标识符超 128 字节时降级为 `batchHintUnavailable="identifier_too_long"`。REQ-0119 字节背压在富化前按**上游原始 body** 计量，`rowCap` 增量不进入该闸；验收分别记录上游原始 body、逻辑字段字节与最终 wire 增量三个量。背压触限时仍返回既有错误，不产生「半页成功」。 | 临界用例以上游原始 body 阈值两侧构造；用户把 `limit` 调小后能重试成交。 |
| **D8 数据范围** | `returnedRows` 与 `rowCap` 一律以当前查询经 ACL、行策略与投影之后的结果为准，不披露被过滤掉的行数。 | 披露不得包含数据值、不可见字段名或被隐藏的行数。 |

---

## 2. 核心流程（伪代码）

```text
// webui/server/proxy/mcp-proxy.ts + answer-verifiability.ts — 成功行结果的块组装（加法，不改行与顺序）
function buildRowCap(rawRequestedLimit, policy, resultRows, upstreamTruncated, detailMode, grain):
  returned = resultRows == null ? null : resultRows.length
  requested = isFiniteNumber(rawRequestedLimit) ? rawRequestedLimit : null     // 不取整
  rowCap = {
    requestedLimit: requested,
    effectiveLimit: policy.effectiveLimit,
    maxLimit: policy.maxLimit,
    workloadClass: policy.workloadClass,
    clamped: requested != null and requested > policy.effectiveLimit,
    returnedRows: returned,
    mayHaveMore: upstreamTruncated == true ? true
               : returned == null          ? null
               : returned >= policy.effectiveLimit
  }
  if rowCap.mayHaveMore != false and detailMode == "grain_row_projection":
    if grain.published and grain.columns.length == 1 and visibleAndFilterable(grain.columns[0]):
      rowCap.batchHint = keysetHint(grain.columns[0], policy.maxLimit)
    else if grain.published and grain.columns.length > 1:
      rowCap.batchHintUnavailable = "composite_key"
  return rowCap                          // 放入 answer_verifiability.rowCap，随块三载体投影

// 游标分批（Agent 侧，按指引执行；服务端无新增协议）
last = null
loop (受问询预算约束):
  filters = baseFilters + (last == null ? [] : [{field: key, op: ">", value: last}])
  res = lucy_query(dimensions, filters, order_by=[{field: key, direction: "asc"}], limit=maxLimit)
  consume(res.rows)
  if res.answer_verifiability.rowCap.mayHaveMore == false: break      // 末页可能是满页，故需再取一页确认
  if res.rows.length == 0: break
  last = res.rows[-1][key]                                            // 原值，不转换
```

---

## 3. 验收标准（SC-01–SC-10）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | `interactive` 身份在 5000 行分区上以**原始 JSON-RPC** 请求 `limit=5000`（超过 `tools/list` 公布的上限，用于证明代理钳制）：返回 1000 行；`answer_verifiability.rowCap` 在三个载体中一致，`requestedLimit=5000`、`effectiveLimit=1000`、`clamped=true`、`returnedRows=1000`、`mayHaveMore=true`；`_meta.lucy.guardrails` 与 `_meta.lucy.result` 与改前相同。另以合规 `limit=1000` 请求：`clamped=false`、`mayHaveMore=true`。 | 单测＋纯 MCP 原始请求实测 |
| **SC-02** | `integration` 身份请求 `limit=2500`：`clamped=false`、`returnedRows=2500`、`mayHaveMore=true`；请求 `limit=10000` 在 5000 行分区上：`returnedRows=5000`、`mayHaveMore=false`。 | 单测＋纯 MCP 实测 |
| **SC-03** | 500 行分区请求 `limit=1000`：`returnedRows=500`、`clamped=false`、`mayHaveMore=false`、无 `batchHint`。`rowCap` 计算被注入失败时：请求仍成交，块内为 `{mayHaveMore:null}` 最小载荷，不出现 `answer_verifiability_assemble_failed`。请求 `limit=5000` 但授权视图仅 500 行：`clamped=true`、`mayHaveMore=false`。聚合查询带 `rowCap`、无 `batchHint`；聚合触顶时 `mayHaveMore=true` 且无任何分页指令。上游标记截断但返回行数小于生效上限（含未知）时 `mayHaveMore=true` 且不给游标指令。无截断标记且无法得到返回行数时 `mayHaveMore=null`。 | 单测＋纯 MCP 实测 |
| **SC-04** | 游标分批端到端（含倒序首屏臂：先以 `id` 降序取得一页，随后按提示从首屏升序重新开始，最终序列与 oracle 逐项一致，不漏行）：`interactive` 身份在已发布单列主键的 5000 行分区上按 `batchHint` 取数：5 个数据页各 1000 行加 1 个空终止页；每页主键序列与数据库按同一过滤与确定排序预先计算的切片逐页相等，合并后主键集合无重复无遗漏；前 5 页 `mayHaveMore` 不为 `false`。 | 纯 MCP 脚本，独立 oracle＝数据库直查有序主键序列 |
| **SC-05** | 两个分区同查且合计超过上限：`rowCap.mayHaveMore` 不为 `false`；Agent 载体（`ksxc`）在新指导实际下发的条件下，3 次尝试内不把截断结果声称为完整，改为分区分别取明细并分批；最终主键序列与 oracle 逐项一致（不只比总数）；含重复业务值的行被保留；跨分区不可直接合并的指标（去重计数、全局 Top-N）仍以原跨分区查询求得与独立真值一致的结果，不被拆分求和、也不被放弃（同时核对调用轨迹与最终答案）。载体未达成记 FAIL，并另报纯 MCP 子集结果。 | Agent 载体行为验证（≥3 次尝试） |
| **SC-06** | 负控与零退化：无可信行标识的明细来源仍返回既有 `detail_true_rows_unavailable`，无 `rowCap`、无任何放行；复合键来源 `batchHintUnavailable="composite_key"`；返回的行集合与顺序、ACL／行策略与改前一致；`rowCap` 不进入持久审计（本条不承诺）；`rowCap` 不含数据值、不含不可见字段名、不披露被行策略过滤的行数；结构化载体缺失或非对象时按 `carriers.structuredContent=omitted_not_object` 降级，同名键冲突时按既有失败路径。 | 单测＋安全回归 |
| **SC-07** | 体积与背压：逻辑字段单载体 `rowCap` ≤600 字节、三载体合计 ≤1800 字节，并分别记录上游原始 body 与最终 wire 增量；以上游原始 body 阈值两侧构造的临界用例，行为与改前的错误合同一致；标识符超长时降级；用户减小 `limit` 后同一游标重试成交，失败页不计入结果。 | 单测＋宽行临界用例 |
| **SC-08** | 指导与文档：`initialize.result.instructions` 的**实际下发文本**（完整、基础及回退路径）含新增指导；`data-qa-instructions.md`、`staticCoreRuleLines`、`09-lucy-r1-mcp-tool-contract.md`、`mcp-reference.html`、answer-verifiability Spec §5 口径一致；`CLAUDE.md` 未被写入数据问答规则；分批循环在问询预算耗尽后按既有继续流程处理或如实报告部分结果。 | 握手捕获＋文档核对 |
| **SC-09** | 兼容：既有冒烟 `lucy-r1-mcp-contract-smoke` 必过项（延续 REQ-0205 已知失败记录，不改写）全绿；`tools/list` 与改前无差异；对 `answer_verifiability` 内未知可选字段容忍的旧解析脚本全部成功。 | 冒烟＋旧形态脚本 |
| **SC-10** | 静态与文档门禁全绿：`npm run lint:spec-docs`、`npm run lint:terminology`、`npx tsc --noEmit`（无新增错误）及定向 vitest 全通过。 | 本地 CLI 门禁 |

---

## 4. 待委托人裁定的开放问题

| 编号 | 问题 | 建议 |
|---|---|---|
| OQ-1 | `rowCap` 是否对聚合查询也出现（D3 当前裁决：出现） | 保持出现，避免靠字段缺失传达信息 |
| OQ-2 | `mayHaveMore` 在满页时恒不为 `false`，需要多取一个空终止页确认（SC-04 已按此验收） | 接受；精确判定需额外计数查询或多取一行，会改变上游 `LIMIT`，与 REQ-0192／REQ-0119 口径冲突，不值得 |
| OQ-3 | 目标版本与列车容量 | 待委托人裁定 |
| OQ-5 | `batchHint` 的固定中文文案与术语 | 开发授权前冻结，逐条对照术语标准 |
| OQ-6 | 当前 `lucy_query` 在多处并存的行数推断（`inspectRowsAndColumns` 等）与本条 D2 权威数组的统一方式 | 开发授权前复核并冻结；冲突时以 D2 为准，无法确定的降级为 `null` |
| OQ-7 | 现场取证（底稿 §8 F6 已于 §10 更正）：7 张样本表中单列颗粒度 3 张、复合 4 张（`hive-jd` 的颗粒度含 3 个度量列）；Manifest 是否声明 `pk` 经 MCP **不可观察**（`lucy_read_source` 无结构化 `pk`），须读客户 Manifest。复合 4 张按 D4 现行门槛必然得到 `batchHintUnavailable`，单列 3 张是否出提示取决于 `pk` 声明。要不要为此调整 D4 | 建议不改 D4 的正确性门槛（放宽会引入漏行风险）；把 D2 披露与 D5 指引当作本条对该客户的主要价值，并在 D5 指引中增补「单次需要更大行数时，向管理员申请集成类令牌（单次上限 10000，REQ-0192 既有能力）」。是否改写 D4 为复合键或提示改道，待委托人裁定后再走一轮评审 |
| OQ-4 | 与另一条 Agent 引导类需求在运行时指导上的合同归属（通用明细、拒绝话术与本条分页指引的边界） | 本条只拥有「触顶披露与分批取数」相关指引，其余归原条目；开发授权前由条目维护者确认 |

## 5. 导航 IA

不涉及任何 WebUI 页面或导航变更。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为纯 MCP 响应契约与运行时指导变更，非 WebUI，默认不做浏览器测试。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（`rowCap`、`requestedLimit`、`effectiveLimit`、`maxLimit`、`mayHaveMore`、`batchHint`、`batchHintUnavailable` 为 MCP 响应契约字段名，不是 WebUI 用户可见产品术语；`workloadClass`、`interactive`、`integration` 复用 REQ-0119 与 Spec 09 既有字段）。`batchHint` 的固定中文文案仅出现在 MCP 响应中，不进入 WebUI；文案定稿时须逐条对照术语标准，开发授权前补入。
