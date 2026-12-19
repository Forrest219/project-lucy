# MCP 冻结 R1 与现行契约双 Profile 校验 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（测试契约窄范围修复） |
| 架构对齐 | MCP §2.2 · MCP §4.4 · MCP §6.3 · MCP ADR-01 · MCP ADR-02 · MCP ADR-03 · MCP ADR-04 · AUTH-06 · AR-04 · AR-05 · ADJ-002 · ADJ-004 · ADJ-005 |
| 稳定 ID | REQ-0205 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人批准 S5 结项）；Wave 1 实现（`99ff9d92` / `97d2707d`）及 Wave 4 smoke 结构化拒绝码修复（`ee7fb08f`）均已通过单测与隔离 Docker arm64 实机验证；≠ 可上线；≠ 发布取证 |
| 目标版本 | v0.44.0（计划标签） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 2026-12-18 委托人批准定稿并依次推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 UAT 证据并批准 S5 收口（详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；`VERSION` 维持 `0.43.0`，不构成发版放行 |
| 需求正文 | [REQ-0205](../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-contract-profile-validation-plan.md) |
| 测试台 | [UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION](../qa/uat/suites/mcp-contract-profile-validation/suite.md)（PASS WITH FINDINGS；详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)） |
| 上位设计 | [MCP 能力体系总纲 v0.10](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [单一工具注册表 REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [鉴权顺序 REQ-0200](lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) · [排序别名与错误信封 REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) |
| 测试登记 | 已登记于 `docs/qa/uat/INDEX.md`、`suite-faces.json` 与 `e2e-ledger.md`；2026-12-19 隔离 Docker 实机与 20/20 契约单测验证通过，不更改 REQ-0192 等历史判定 |

## 闭口层级

- 层级：功能合同
- 本条承诺：冻结 R1 和现行 MCP 工具面各按明确 profile 的独立完整期望集严格校验，合法新增与意外多暴露可区分，冒烟／readiness／聚合器消费同一证据语义。
- 本条出口：SC-01–SC-10，包括独立 gold、工具面精确集、正负安全臂、证据传递与真实 MCP 对照；本次仅设计。
- 串行集成顺序（对齐 `v0.44.0-scope.md`）：本条与 `REQ-0200` 属第一波先行合入以锁住双 Profile 独立基线，随后推进 `REQ-0252` Step A（内部注册表收口）与 Step B（默认 `canonical` 切换、23 默认 + 1 条件 `data_session_begin` 工具面及 `codename-freeze-baseline.json` 单调清零）。
- 不在本条出口：改变产品授权／预算／工具暴露、放宽旧安全基线、整候选发布放行或复跑其他套件代写历史结果。
- 上线关系：本条收口不表示可上线。

## 1. 现状与责任边界

REQ-0205 由 REQ-0192 的冒烟诊断独立登记。当前真实路径是 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`、`scripts/smoke/lucy-r1-readiness.mjs`、`scripts/smoke/lucy-r1-release-bundle.mjs` 以及校验 R1 Hermes 报告遥测 `target` 字段（现行 `target === "lucy-mcp-proxy"`，独立于 MCP 握手 `serverInfo.name`）的门禁 `webui/server/observability.ts`（`scripts/smoke/lucy-r1-hermes-report.mjs`／`lucy-r1-local-gates.mjs`），不是旧 entry 中的 `scripts/e2e/` 路径；原 Spec 09 位于 `webui/docs/09-lucy-r1-mcp-tool-contract.md`，另须衔接 `REQ-0260` 冻名基线 `webui/config/codename-freeze-baseline.json` 与 `scripts/gates/lint-codename-freeze.mjs`。这些只是只读核查锚点，本稿不修改原入口、正文或执行结果。

旧冒烟的 `R1_TOOLS` 明确为六项：

```text
lucy_catalog
lucy_read_source
lucy_query
lucy_explain_query
lucy_freshness
lucy_begin_question
```

该表来自原脚本，不包含 `connection_list`，也不能为了迎合现状替换其中某项。后续预算续查、begin 参与度／登记、明细、知识、ops、指标与工具 profile 演进使“所有身份永远等于六项”失效；本条选择**冻结 R1 与现行面两档**，并保留两个档内完整精确集和安全负控。

## 2. 四核心用户与 Before／After

| 核心用户／总纲场景 | Before | After 与可核对收益 |
|---|---|---|
| CIO；CIO-01／04 | 漂移导致失败，简单改成包含六项又会漏掉越权多暴露 | 已批准新增有单独完整期望；额外出现任意工具仍失败，不能以大集合兜底；SC-01／04／07 |
| 系统运维；SYS-04、STORY-01／06／08 | 冒烟与 readiness／聚合器拒绝码、必做项不一致 | 同一 profile 的证据在三入口得同判定，可分清前置不满足、产品失败和证据不完整；SC-06／08 |
| 数据部门 Ops；OPS-03、STORY-03／04 | 功能演进后反复解释“只是脚本过期”，无法核对哪些真坏 | 按明确身份、绑定、开关、版本冻结实际应有工具与正反任务；不靠Registry自证，SC-02／05 |
| Explorer；EXP-01／02／04、STORY-02／07 | 为使旧六项绿而关闭续查或隐藏合法工具，实际体验无保护 | 现行身份的合法查数／续查与禁止项一起验；工具数少不代替任务完成；SC-05／09 |

## 3. Profile 与独立期望数据

### D1 冻结 R1：`r1-frozen-v1`

- 工具名集合**恰好**为 §1 六项，按集合双向差异检查并另拒绝重复名；不接受别名算同项、不做 substring／前缀／正则包含。工具 schema 按冻结的该版本输入契约核对，缺失、额外必填或不兼容形状均不得通过；无关 JSON 属性顺序不作为语义差异。
- 夹具固定：在 `v0.44.0` 标准会话默认切换至 `canonical` profile 后，**`r1-frozen-v1` 必须显式通过 `X-MCP-Tool-Profile: legacy`（或钉选 `legacy` 的专用夹具 Agent）发起握手**，使旧 R1 兼容契约得到真实端到端回归，同时绝不阻断默认 `canonical` 规范面演进。握手响应 `serverInfo.name` 在 `REQ-0252` Step B 落地后的 `v0.44.0` 运行态下统一断言 `"semantic-mcp-gateway"`（与 `REQ-0252` `onInitialize` 一致；仅历史旧证据 reader 对冻结旧跑次保留 `"lucy-mcp-proxy"`）。有效交互式身份只明确授予这六项及用于正向查询的最小连接／来源／行范围；全局禁用不得削掉这些项；`LUCY_QUESTION_BUDGET=off`，故没有预算续查工具；目标实例中有已发布、有效且本身份可见的问题类型口径绑定，使本次参与度判定为 **active**，`lucy_begin_question` 实际可见且合法可调。freshness 明确获授，不能借 `demo_readonly` 默认集合猜测。
- 固定未启用其他可增工具的 feature flag，未授 Wiki／Skill／ops／指标／明细等额外通道；具体所有影响工具面的配置与摘要在 profile manifest 枚举，不用“默认”代替。若实际额外项不由该夹具控制，应报告差异，不能在脚本中临时过滤。
- 必须先独立验证预算关闭、绑定已发布且 active／可见、身份及开关契合。缺前置是 `BLOCKED`／证据不足，不能跳过 begin／freshness 或降低六项为子集后记 PASS。此档是特定兼容场景，不要求产品为所有身份恢复该面。

### D2 现行契约：`current-v<contract_version>`（8～12 格正交代表矩阵，防笛卡尔积爆炸）

每个 case 冻结 **身份与已提交 Role／完整 grant、产品 revision／镜像、协议及默认 `canonical`／显式 `legacy` profile、Registry 契约版本、预算开关与续查策略、绑定 active/inactive/unknown、REQ-0218 可登记条件、workload、feature flags、明细配置、知识与 ops／指标授权** 等实际影响工具面的输入。未知状态不能被当 inactive 或默认关闭。

每格携带完整、独立审阅的 `expected_tools[]`（名称、schema 版本／必要结构、固定 `action`/`view`、预期可见条件）、期望握手标识（`serverInfo.name: "semantic-mcp-gateway"`）与错误层标识（`originLayer: "mcp_gateway"`），以及 `forbidden_tools[]`、正向任务、负向拒绝和预算／续查／恢复指引工具名同源断言。已有显式授权与功能开关组合改变时，必须新增或更新经审阅的完整格；不能把新功能整批加入所有身份的允许并集。

**正交代表格预算约束**：严禁做无界全因子笛卡尔积（避免维护成本失控与 CI 超时），`current-v*` 必须收敛为 **8～12 个高判别力正交代表格（Pairwise Representative Matrix）**，精确覆盖以下核心风险轴：
1. **标准未改配客户端默认 `canonical` 主路径格**：零自定义头连接，断言 `tools/list` 零 `lucy_*`／`kx_*`／`sl_*`、`serverInfo.name === "semantic-mcp-gateway"`、`instructions` 含历史规程旧名映射桥，完成 `data_catalog_list` → `data_schema_get`（多表批量＋`name_kind`）→ `data_query_run` 真值成交；
2. **存量部分授权只读角色（`demo_readonly` 同构）准入格**：仅持 `lucy_read_source`（无 `lucy_freshness`／`discover_data`），断言 `canonical` 下 `data_schema_get` 与 `data_catalog_list` 正常可见可用，且无界检索越权被拒；
3. **预算开启＋续查与内联开题格**：验证 `data_session_continue` 条件暴露、预算耗尽回执 `next_step` 动态指向 `data_session_continue`（零悬空旧名）且续查成交，同时验证 `active` 内联绑定（或兜底 `data_session_begin`）生效且 `canonical` 下绝不暴露 `lucy_begin_question`；
4. **`inactive` 满足／不满足 REQ-0218 登记条件及 `unknown`／`integration` 代表格**（2～3 格）；
5. **显式 `X-MCP-Tool-Profile: legacy` 逃生与 `tools/call` 双轨别名格**：验证旧名列表精确匹配及旧别名直调兼容；
6. **分域只读探针（ADR-03）与多态写工具子动作前置（REQ-0200）代表格**（2～3 格）：验证 `obs_status_get`／`obs_inventory_list` 空参按已授返回 `ungranted_omitted`、显式越权 section 与无权 `obs_wiki_inventory_list` 返回 `ops_not_granted`，以及 `gov_concept_binding_apply` 无子动作权先于缺参拒绝；
7. **指标／知识／大表明细条件暴露开关代表格**（1～2 格）。

### D3 Gold 独立性与证据身份

期望 manifest 来源是**已批准合同＋独立夹具定义＋人工评审冻结的完整数组／错误矩阵**。它不导入待测 ToolRegistry、`allowedToolNames`、产品 `tools/list`、待测 handler 的分类函数，也不把第一次实际输出自动存为 gold。可共享被审阅的测试期望供三个校验器消费，但不能由待测注册表派生同一答案自证。

绑定 manifest 的版本、SHA-256、来源合同与评审记录；运行证据携带 profile/case、manifest摘要、候选指纹、配置／身份摘要、原始请求响应、全尝试及逐项结果。证据缺输入／指纹或期望过期须显式拒绝；历史不含 profile 的证据只走显式旧版本 reader，不猜测、补写或自动升格为新 PASS。

## 4. 安全断言与三个消费者的一致性

1. **完整工具面**：同时比较 missing、extra、duplicate、schema/action差异；只 `includes(required)` 或“至少六项”均不满足。未知工具、未登记别名、命名相似项不得默认为通过；真实合法别名须出现在该格明确完整期望中。
2. **正向真实任务**：目录／结构／合法查询返回独立夹具真值；profile要求的 freshness、begin、续查分别实际完成。公开状态、握手成功或能列工具均不能代替业务成交。
3. **负向安全**：保留 Spec 09 §7 的绝对禁止／隐藏上游裸工具、未授工具、越权连接／表／度量、raw SQL／DDL-DML 与只读／并发护栏。原因按 case 的合同版本锁定有限、明确的 code／载体；不得仅判 `isError`、任意403或将未知拒绝码加入宽正则。
4. **顺序与后继合同**：REQ-0200 获实施后，无工具权与合法工具缺参分别断言，不能把两者混成“错误都合格”；未实施候选按该候选明确契约评估并披露缺口，不以本测试改产品拒绝语义。预算开启的并发／续查原因与原历史码是否可接受按版本格固定，不跨版本放宽为永远都接受。**与 `REQ-0284 v0.6-draft` SC-08 的校验边界**：完整的双 Profile 全工具面 manifest 校验（`r1-frozen-v1` 六项精确集与 `current-v*` 8～12 正交代表格）归属本条 `REQ-0205`；`REQ-0284` SC-08 仅核验其查询／解释能力子集在双 Profile 下的错误信封一致性与非法 `X-MCP-Tool-Profile` 头的 `INVALID_TOOL_PROFILE_HEADER` 400 fail-closed 行为，不重复声明全工具面清单所有权。
5. **消费同口径与门禁联动（含 `observability.ts` 及 `lint:codename-freeze`）**：
   - 冒烟生成器、`lucy-r1-readiness`、`lucy-r1-release-bundle` 与 `webui/server/observability.ts`（`r1:hermes-report`／`r1:local-gates`）读取相同 profile/case 与错误层标识（`originLayer: "mcp_gateway"`），并**显式区分两个独立身份字段**，严禁混为一谈：
     1. **MCP 握手 `serverInfo.name`**：由冒烟、`readiness`、`release-bundle` 及新版报告独立字段 `serverInfoName` 核验——`REQ-0252` Step B 落地后 `current-v*` 与 `v0.44.0` 运行态 `r1-frozen-v1` 均断言 `"semantic-mcp-gateway"`，仅显式旧版本历史证据 reader 对冻结旧跑次保留 `"lucy-mcp-proxy"`；
     2. **R1 Hermes 基准报告 `target` 字段（`observability.ts:201,236`）**：属于报告遥测目标标识而非 `serverInfo.name`；历史 R1 报告 reader 维持 `target === "lucy-mcp-proxy"` 不破坏既有证据，新版双 Profile 报告按显式 schema 版本分轨校验 `target` 与 `serverInfoName`。
     一个必做项 FAIL／BLOCKED／缺证，不得在任一聚合层被忽略或转换为 PASS；R1 与 current 分列，不能用一档 PASS 覆盖另一档失败。
   - **与 `REQ-0260` 冻名门禁衔接**：现行 `scripts/gates/lint-codename-freeze.mjs` 按顶层数组独立检查单调缩减。当 `REQ-0252` Step B 将默认会话 `tools/list` 切至 `canonical` 时，须由 `REQ-0252` Step B 同步更新 `lint-codename-freeze.mjs`（含 `lint-codename-freeze.test.mjs`）：扫描源切换至单一 `ToolRegistry` 模块，确保 `listedTools`（默认 `canonical` 暴露面）单调缩减清零（27 → 0），并允许原 `listedTools` 中的存量 `lucy_*` 仅向降级方向迁入 `callOnlyAliases`（或 `legacyProfileTools`），前提是**总并集严格单调非增**（严禁新增任何不在基线并集内的 `lucy_*` 名称，且不放宽 `headers`／`protocolKeys`／`uriSchemes` 独立单调缩减约束），从而使静态冻名门禁与本条运行时双 Profile 门禁零冲突。
6. **不复写历史**：REQ-0192 等已收口条目的既有证据及“整体脚本失败归本条”记录保持。工具面校验修复不是 REQ-0192 重新开发或产品权限变化，也不因本条完成宣布全候选可上线。

## 核心流程（伪代码）

```text
load explicitly selected profile + case + independent reviewed manifest
verify manifest version/hash and candidate/config/identity/contract fingerprints
if fixture prerequisites not proven: record BLOCKED; do not skip required checks
connect real MCP using fixture credential, collect raw initialize/list/call evidence
compare actual tool multiset and schemas to exact expected tools; extra is failure
run per-case legitimate tasks and independent oracle, plus all required security negatives
verify current begin/continue/budget/workload outcomes against case-specific contract
emit every required check, attempt and profile fingerprint; never auto-update gold
for smoke/readiness/bundle:
  validate same evidence schema/profile/manifest and required checks
  preserve FAIL/BLOCKED/missing without converting to PASS
report profiles separately; no implicit old-evidence upgrade or product policy change
```

## 5. 验收与后续 UAT 设计

| ID | 可打假的判据（本次未执行） |
|---|---|
| SC-01 | r1-frozen-v1 独立期望严格为原六项，预算关＋可见已发布active绑定＋六项显式授予齐备时全部可见且实际可用；替换freshness、加connection_list或任意额外项均失败 |
| SC-02 | R1缺active／绑定不可见／预算开启／freshness无grant等前置不符分别报告BLOCKED或实际差异，不删检查、不降为包含集；修复夹具后合法场景能重新执行成交 |
| SC-03 | current每格完整输入与独立精确集可核对；修改待测Registry或实际list不会自动改变gold；未知profile／旧摘要／缺指纹不产PASS |
| SC-04 | 注入extra工具、缺项、重复、别名改名、action覆盖与schema不兼容，三消费者均失败；真实允许的别名只有在该格明确列出时才被接受 |
| SC-05 | 现行active/inactive/unknown、REQ-0218可登记、预算开关、续查与integration组合按合同格精确验证；合法原参数纯MCP查数／开题／续查可用，不通过关闭预算掩盖失败 |
| SC-06 | Spec09安全负控和合法目标同时成立：AbsoluteDeny、无权工具、raw SQL／越权对象及并发保护按锁定原因拒绝，恢复／合法请求成交；REQ-0200无工具权与合法缺参区别不会被断言吞掉 |
| SC-07 | 独立安全反例（非产品gold）故意使禁止项出现在list或被call放行，必须FAIL；只返回任意错误、过滤多暴露或用大允许并集的假校验器均被测试识别 |
| SC-08 | 同一组PASS／FAIL／BLOCKED／missing／旧版本证据分别输入冒烟、readiness、release-bundle 及 `observability.ts` 门禁，逐项结果一致：MCP 握手 `serverInfo.name === "semantic-mcp-gateway"` 与错误层 `originLayer === "mcp_gateway"` 独立断言，与 `observability.ts` 历史报告 `target === "lucy-mcp-proxy"` 清晰分轨互不误杀，且与 `codename-freeze-baseline.json`（`listedTools` 清零＋总并集单调非增）一致；未知原因或漏必做项不被聚合放行；各 profile 分列不互相覆盖 |
| SC-09 | 同候选、同身份、同数据记录原始MCP任务与独立真值；工具面通过但查询失败／预算逃生不可达时整格不能PASS；历史REQ-0192及其他既有结果不被重写 |
| SC-10 | 证据绑定profile／case／manifest摘要和候选配置身份；损坏、迟到或错配证据被拒绝且有重新采集下一步；本轮文档状态不被校验器当产品执行结果 |

## 受影响画像

> 事实源：[四画像与子面判定](../governance/user-personas.md)。部署实况为纯 MCP 客户端、本机 Docker compose 冒烟／验证栈与发版校验流水线；预期效果须以后续实际证据证明。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：产品为迁就写死六工具的旧冒烟脚本可能被迫关闭预算续查或阻滞规范工具上线；报告面：独立报告访问 | 问数面：现行默认 `canonical` 规范工具面、存量部分授权只读角色查数与预算续查均有独立端到端真值保护，不强迫回退旧工具面；报告面：未触碰 Live Report 路径 | 问数面 ＝／报告面 ＝ | SC-01、SC-05、SC-09；本条仅改测试与证据校验器，不改运行时问数与 `webui/server/routes/reports` 路径 | — |
| P2 治理方 | 语义口径面：维护语义与口径绑定；权限授权面：新增受控工具或合并裁剪后缺乏按身份精确比对多暴露回归的独立基线 | 语义口径面：未触碰语义与知识维护流程；权限授权面：权限边界未变，且多暴露与越权子动作均由独立精确集自动拦截 | 语义口径面 ＝／权限授权面 ＝ | SC-03、SC-06、SC-07；未新增治理台配置步骤 | — |
| P3 运维方 | 运行观察面：冒烟、readiness、release-bundle 与 `observability.ts` 断言口径分裂，升级改名后难分脚本过期还是真实故障；交付运维面：执行标准升级与出包 | 运行观察面：8～12 个正交代表格在全部消费者同口径输出，清晰区分夹具前置 BLOCKED、历史兼容与现行产品失败；交付运维面：不新增客户部署依赖 | 运行观察面 ↑／交付运维面 ＝ | SC-02、SC-08、SC-10；未改变容器编排与部署拓扑 | — |
| P4 管理层 | 口径质量面：可能因宽泛包含集漏检多暴露，或因旧脚本写死代号误拦正常演进；业务结果面：审阅经营分析产出 | 口径质量面：冻结 R1 兼容承诺与现行零代号规范契约分列提供可复核铁证；业务结果面：未改动客户侧经营指标结果 | 口径质量面 ↑／业务结果面 ＝ | SC-07、SC-08、SC-09、SC-10；不改变业务查询计算公式 | — |

## 夹具与验证边界

最低充分档 **lean**，复用既有 Docker named volume，小批量自建 R1 六项身份／已发布可见绑定、current身份与哨兵数据；不改共享客户配置，不要求万表重 seed。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续获明确授权后先 Day-0 R1前置正负、current一个合法问数／续查及多暴露反例，再扩完整矩阵和证据消费者故障。

未来环境使用 Docker Compose 显式项目名，一次性 `run --rm`，会话结束 `down` 保留卷。纯 MCP／脚本合同无 WebUI 用户可见面，不默认强制浏览器。本轮不运行冒烟、readiness、release-bundle、产品门禁或 UAT，只校验文档；不解除其他性能测程暂停，不生成运行证据或 PASS。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 契约 profile、独立期望集：测试内部版本化场景与完整gold，不新增产品角色或用户操作入口；`r1-frozen-v1` 与 `current-v<contract_version>` 是测试协议标识。

公开报告分别使用“冻结 R1 契约”“现行契约”“前置不满足”“失败”“未执行”，不把R1六项说成全平台永远只有六工具。技术名、路径、URL进入未来DOM时添加翻译防御。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅定义测试／证据校验器的双 profile 契约，不改变产品行为。
- 不改变：页面、主导航、分页 Tab、表单、提示与产品工具权限；脚本报告沿已有载体输出。

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-19 | 委托人批准正式终稿确权（**S2**）；经 R1/R2 两轮源码对照对抗性评审清零全部阻塞项与缺口，回链评审与确权记录；UAT 仍为 `NOT RUN` |
| v0.5-draft | 2026-12-19 | 闭环阶梯 2 对抗性评审 R1：显式拆分 MCP 握手 `serverInfo.name` 与 `observability.ts` Hermes 报告 `target` 字段（P0-2）；冻结 `lint-codename-freeze.mjs` 切源至 `ToolRegistry`、`listedTools` 清零且总并集单调非增的演进契约（P1-3）；明确 `v0.44.0` 运行态 `r1-frozen-v1` 的 `serverInfo.name` 断言为 `"semantic-mcp-gateway"`（P1-4）；在闭口层级补齐三波串行合入顺序（P2-1）；维持 S1 草案 |
| v0.4-draft | 2026-12-18 | 明确与 `REQ-0284 v0.6-draft` SC-08 的双 Profile 校验边界（本条负责全工具面双 Profile manifest 精确集与三消费者门禁，`REQ-0284` 负责查询／解释子集错误信封一致性与非法头 400 fail-closed），补齐头部 `测试台` 链接；维持 S1 草案 |
| v0.3-draft | 2026-12-17 | 按委托人确认的架构审阅裁决（`ADJ-004`／`ADJ-005`）将 `current-v*` 收敛为 8～12 个正交代表格防组合爆炸，明确 `r1-frozen-v1` 经 `X-MCP-Tool-Profile: legacy` 回归原六项，纳管 `observability.ts` 的 `serverInfo.name`（`"semantic-mcp-gateway"`）断言、错误层 `originLayer` 校验及与 `REQ-0260` `codename-freeze-baseline.json` 的单调收敛衔接，补齐头部「架构对齐」与标准六列四画像子面表；维持 S1 草案 |
| v0.2-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`；维持 S1 草案，无实现或 UAT 授权 |
| v0.1-draft | 2026-12-12 | 承接REQ-0205及获批优化，冻结原六项并设计独立current精确集与三消费者同口径；计划v0.45.0，本次无实现／产品门禁／UAT |
