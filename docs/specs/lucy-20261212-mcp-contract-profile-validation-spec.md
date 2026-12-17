# MCP 冻结 R1 与现行契约双 Profile 校验 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（测试契约窄范围修复） |
| 稳定 ID | REQ-0205 |
| 版本 | v0.2-draft |
| 日期 | 2026-12-17 |
| 阶段 | S1 |
| 状态 | S1｜草案；2026-12-12 仅获套件文档优化授权；终稿未确权；未获本功能运行开发授权；UAT：NOT RUN |
| 目标版本 | v0.44.0（优化计划，不构成运行授权） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 台账号 | 无 |
| 授权边界 | 本轮仅创建文档，不修改产品、冒烟／readiness／聚合器实现，不执行产品门禁或 UAT |
| 需求正文 | [REQ-0205](../backlog/entries/REQ-0205-r1-smoke-contract-drift.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-mcp-contract-profile-validation-plan.md) |
| 上位设计 | [四核心用户总纲 v0.4](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 测试登记 | 本条独立测试台及增量勾连待统一登记；本稿无新跑次，不更改 REQ-0192 等历史判定 |

## 闭口层级

- 层级：功能合同
- 本条承诺：冻结 R1 和现行 MCP 工具面各按明确 profile 的独立完整期望集严格校验，合法新增与意外多暴露可区分，冒烟／readiness／聚合器消费同一证据语义。
- 本条出口：SC-01–SC-10，包括独立 gold、工具面精确集、正负安全臂、证据传递与真实 MCP 对照；本次仅设计。
- 不在本条出口：改变产品授权／预算／工具暴露、放宽旧安全基线、整候选发布放行或复跑其他套件代写历史结果。
- 上线关系：本条收口不表示可上线。

## 1. 现状与责任边界

REQ-0205 由 REQ-0192 的冒烟诊断独立登记。当前真实路径是 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs`、`scripts/smoke/lucy-r1-readiness.mjs`、`scripts/smoke/lucy-r1-release-bundle.mjs`，不是旧 entry 中的 `scripts/e2e/` 路径；原 Spec 09 位于 `webui/docs/09-lucy-r1-mcp-tool-contract.md`。这些只是只读核查锚点，本稿不修改原入口、正文或执行结果。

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
- 夹具固定：有效交互式身份只明确授予这六项及用于正向查询的最小连接／来源／行范围；全局禁用不得削掉这些项；`LUCY_QUESTION_BUDGET=off`，故没有预算续查工具；目标实例中有已发布、有效且本身份可见的问题类型口径绑定，使本次参与度判定为 **active**，`lucy_begin_question` 实际可见且合法可调。freshness 明确获授，不能借 `demo_readonly` 默认集合猜测。
- 固定未启用其他可增工具的 feature flag，未授 Wiki／Skill／ops／指标／明细等额外通道；具体所有影响工具面的配置与摘要在 profile manifest 枚举，不用“默认”代替。若实际额外项不由该夹具控制，应报告差异，不能在脚本中临时过滤。
- 必须先独立验证预算关闭、绑定已发布且 active／可见、身份及开关契合。缺前置是 `BLOCKED`／证据不足，不能跳过 begin／freshness 或降低六项为子集后记 PASS。此档是特定兼容场景，不要求产品为所有身份恢复该面。

### D2 现行契约：`current-v<contract_version>`

每个 case 冻结 **身份与已提交 Role／完整 grant、产品 revision／镜像、协议及 legacy/canonical profile、Registry 契约版本、预算开关与续查策略、绑定 active/inactive/unknown、REQ-0218 可登记条件、workload、feature flags、明细配置、知识与 ops／指标授权** 等实际会影响工具面的输入。未知状态不能被当 inactive 或默认关闭。

每格携带完整、独立审阅的 `expected_tools[]`（名称、schema版本／必要结构、固定 action/view、预期可见条件）及 `forbidden_tools[]`、正向任务、负向拒绝和预算／续查断言。已有显式授权与功能开关组合改变时，必须新增或更新经审阅的完整格；不能把新功能整批加入所有身份的允许并集。

最低必备格覆盖：预算关＋active；预算开＋active且可续查；inactive 且满足／不满足 REQ-0218 登记条件；unknown；interactive／integration；有／无相关附加授权与 feature flag；旧别名固定动作与 canonical profile（若该候选已支持）。每格工具面仍精确匹配；选择 profile 不改变产品状态、不豁免既有禁止项。

begin 可见性不是“inactive 永远隐藏”的旧常量；按当次已批准参与度／可登记合同预设 gold。续查必须在该身份、开关和预算合同要求下实际可发现并能调用，不能临时关预算只为工具面通过。

### D3 Gold 独立性与证据身份

期望 manifest 来源是**已批准合同＋独立夹具定义＋人工评审冻结的完整数组／错误矩阵**。它不导入待测 ToolRegistry、`allowedToolNames`、产品 `tools/list`、待测 handler 的分类函数，也不把第一次实际输出自动存为 gold。可共享被审阅的测试期望供三个校验器消费，但不能由待测注册表派生同一答案自证。

绑定 manifest 的版本、SHA-256、来源合同与评审记录；运行证据携带 profile/case、manifest摘要、候选指纹、配置／身份摘要、原始请求响应、全尝试及逐项结果。证据缺输入／指纹或期望过期须显式拒绝；历史不含 profile 的证据只走显式旧版本 reader，不猜测、补写或自动升格为新 PASS。

## 4. 安全断言与三个消费者的一致性

1. **完整工具面**：同时比较 missing、extra、duplicate、schema/action差异；只 `includes(required)` 或“至少六项”均不满足。未知工具、未登记别名、命名相似项不得默认为通过；真实合法别名须出现在该格明确完整期望中。
2. **正向真实任务**：目录／结构／合法查询返回独立夹具真值；profile要求的 freshness、begin、续查分别实际完成。公开状态、握手成功或能列工具均不能代替业务成交。
3. **负向安全**：保留 Spec 09 §7 的绝对禁止／隐藏上游裸工具、未授工具、越权连接／表／度量、raw SQL／DDL-DML 与只读／并发护栏。原因按 case 的合同版本锁定有限、明确的 code／载体；不得仅判 `isError`、任意403或将未知拒绝码加入宽正则。
4. **顺序与后继合同**：REQ-0200 获实施后，无工具权与合法工具缺参分别断言，不能把两者混成“错误都合格”；未实施候选按该候选明确契约评估并披露缺口，不以本测试改产品拒绝语义。预算开启的并发／续查原因与原历史码是否可接受按版本格固定，不跨版本放宽为永远都接受。
5. **消费同口径**：冒烟生成器、`lucy-r1-readiness` 和 `lucy-r1-release-bundle` 读取相同 profile/case、必做检查列表及每项判据版本。若共享测试契约模块，只供校验器消费，不能复用待测 Registry 判定。一个必做项 FAIL／BLOCKED／缺证，不得在任一聚合层被忽略或转换为 PASS；R1 与current分列，不能用一档PASS覆盖另一档失败。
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
| SC-08 | 同一组PASS／FAIL／BLOCKED／missing／旧版本证据分别输入冒烟、readiness、release-bundle，逐项结果一致，未知原因或漏必做项不被聚合放行；各profile分列不互相覆盖 |
| SC-09 | 同候选、同身份、同数据记录原始MCP任务与独立真值；工具面通过但查询失败／预算逃生不可达时整格不能PASS；历史REQ-0192及其他既有结果不被重写 |
| SC-10 | 证据绑定profile／case／manifest摘要和候选配置身份；损坏、迟到或错配证据被拒绝且有重新采集下一步；本轮文档状态不被校验器当产品执行结果 |

## 受影响画像

事实源：[四画像与子面判定](../governance/user-personas.md)。预期效果须以后续实际证据证明。

| 画像 | 变更前／变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|
| P1 问数方 | 问数体验不因旧六项校验倒退，现行合法问数与续查有真实证明；报告路径未改 | 问数面 ＝／报告面 ＝ | SC-01／05／09；不改产品暴露／预算，不强迫换复杂问法 |
| P2 治理方 | 权限与口径产品行为保持，契约差异可按身份和版本定位 | 语义口径面 ＝／权限授权面 ＝ | SC-03／06／07；没有新增授权或资产维护要求 |
| P3 运维方 | 排错可区分旧契约／前置缺口与真实产品失败，原部署路径不变 | 运行观察面 ↑／交付运维面 ＝ | SC-02／08／10；同profile同证据同判定，不扩客户交付范围 |
| P4 管理层 | 不再以漂移断言或弱包含集误称通过，发布证据边界明确 | 口径质量面 ↑／业务结果面 ＝ | SC-07–10；本条不直接改变业务结果或取代Release Gate |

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
| v0.2-draft | 2026-12-17 | 按委托人确认将目标版本与优化计划标签自 `v0.45.0` 统一调整至 `v0.44.0`；维持 S1 草案，无实现或 UAT 授权 |
| v0.1-draft | 2026-12-12 | 承接REQ-0205及获批优化，冻结原六项并设计独立current精确集与三消费者同口径；计划v0.45.0，本次无实现／产品门禁／UAT |
