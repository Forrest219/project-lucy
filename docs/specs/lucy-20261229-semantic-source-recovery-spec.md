# REQ-0363 语义资产完整性、逐源装载与故障恢复 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.1 |
| 阶段 | S1 |
| 稳定 ID | `REQ-0363` · LUCY-057 |
| 台账号 | 无 |
| 目标版本 | v0.45.1 |
| 需求台 | [事故修复 P0](../backlog/entries/REQ-0363-semantic-source-recovery.md) · [本版范围](../releases/v0.45.1-scope.md#lucy-057) · 不入既有核心分母 |
| 验收夹具 | [lean](../qa/uat/suites/req0363-semantic-source-recovery/fixtures.md) · 复用已有具名卷，小批量自建隔离数据，专项沿用原档 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | MCP §6.3 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 |
| 设计章节 | [11 表格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S1｜方案草案，待独立评审与终稿确权，未授权开发 |
| 授权边界 | 2026-12-29 委托人确认编写 S1 并纳入 v0.45.1 范围。未授权运行代码、运行验收、现场写入、出包或发布。 |
| 配对 Plan | [实施与回退](../plans/lucy-20261229-semantic-source-recovery-plan.md) |
| 测试台 | [场景与判据](../qa/uat/suites/req0363-semantic-source-recovery/cases.md) · NOT RUN |

## 产品取舍

任务：问数方用原身份在纯 MCP 读快照定义、查询日期和汇总。治理方批量同步后要能指出哪个源失败，修复后直接验证原任务。

取舍：本版用一个 P0 修复覆盖写入、执行、恢复与既有发布记录的结果解释。沿用原工具、授权、发布协调和审计。只拒绝新增或恶化的无效引用，允许有证据的合法修复。推迟自动猜测改名、批量清理、定时告警、独立看板和新导航。禁止改 KTX 上游或以跳过读回来缩短恢复。

可验证结果：4 个连接的 11 个变更源中，隔离一个局部失败，另外十个独立源逐一验证后均可用。未验证或依赖失败源的请求安全拒绝。修正后无需强制清除、手工空同步或新令牌，能用原参数完成查询。

## 闭口层级

- 层级：功能合同
- 本条承诺：阻止新增失配，按本代证据缩小影响范围，提供可审计的恢复路径。
- 本条出口：SC-01～SC-12 的实现、局部故障注入和正反自动化证据可定位。产品侧另按测试台核实真实入口及专项性能。
- 不在本条出口：整版升级演练、客户实例写入、存量五项实际清理、发布取证与关系外的编译器故障。
- 上线关系：本条收口不表示可上线。

## 事故边界与合同差异

[任务及证据](../backlog/entries/REQ-0363-semantic-source-recovery.md)显示旧键失配、同批连带、删除再失败。事故时 11 个门禁记录共享一个失败详情，缺逐源结果，不能补记其余十个已成功。旧文件粒度为空，行数按可空金额列计数；有效定义用三列粒度与全行计数。文件迁移不能只比较指标数量或物理表名。

| 既有合同 | 本项新增决定与兼容条件 |
|---|---|
| [REQ-030-112](lucy-20261125-overlay-publish-guard-spec.md)、[0149](lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) | 沿用列表、预览、删除二次确认及 Manifest 禁放业务字段。增验拟提交文件组合的反向引用。 |
| [REQ-0148](lucy-20261201-semantic-publish-execution-reload-spec.md) SC-05 | 现行失败按本次度量变更集合保护。拟对独立且已证实的源缩小保护范围。旧批次和无证明分支保守处理。此差异须在 S2 独立复核，未确权前沿用原合同。 |
| REQ-0225、[0309](lucy-20261223-req0309-detail-readiness-reload-cache-and-trace-parity-spec.md) | 保留全局发布权威和缓存刷新，增加限源证据。不得把已装载若干连接或配置摘要一致当作度量已验证。 |
| [REQ-0292](lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md)、0295 | 沿用重验与应急审计。按当前代次重新取证，保留仅描述变更的合法恢复，旧失败记录留存。 |
| [REQ-0282](lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) | 保持名字转换和未授权不可枚举，已授权且唯一命中的装载拒绝不再折叠为来源不存在。 |
| [REQ-0343](lucy-20261228-source-fault-isolation-spec.md) | 该草案处理单表合并或编译导致同连接加载失败。本项处理 Lucy 发布确认及门禁，不能假定连接已能加载。连接整体失败须保护其影响域，不能用本项宣称 0343 已交付。 |

## 一、提交前查依附关系（SC-02、03）

逻辑键为连接和语义源名，Manifest 表键保留所属 schema 与物理表映射。物理表可有多个合法逻辑视图。检查计划涉及连接内所有相关 schema，使用与加载器相同的解析和路径规则。合并型 overlay 必须有唯一依附。合法独立源自带 table 或 sql，沿用覆盖冲突检查。无法解析、扫描不全、重名与缺失分开上报。列表的 shadowsManifest 标记仅供发现，不能充当删除依据。

1. 单表编辑与导入、整份 Manifest 上传或替换、批量发布、治理 MCP、恢复和删除均从同一基线合并拟写入、删除及未变文件，先预览，再在实际提交锁内复核版本和结果。保留原权限、幂等、审计、日志与回滚边界。路径有旁路就不得宣称覆盖完整。
2. 新增悬空引用、同名歧义、直接改挂其他物理表且未确认依赖，或触及对象的扫描证据不足，整次拟写入拒绝，原文件和基线不变。给授权治理方返回受影响的键、冲突类型及修正方式。旧存量未变化且与本次无依赖只报告，不阻塞无关提交。
3. 合法路径优先保留稳定表键。确需改名时核对粒度、度量表达式与过滤、关联关系及授权引用。在已有事务支持时整组验证后提交。不能原子迁移时保留旧键，另行准备新定义并验证，确认引用已迁移后再明确退役旧定义；不自动继承权限、合并或删文件。既有坏配置允许恢复原映射或经预览确认显式移除。

## 二、单源确认和请求裁决（SC-01、04、05、08、10）

**先证明共同前提，再逐源决定。** 每轮记录发布 ID、基线与生效代次、运行实例及重载标识、目标源、变更类型、接受定义摘要、预期移除项、读回证据、原因、时间及建议动作。配置摘要、语义摘要各自比较。持久化逐源结果与当前门禁归属，在同一版本的读取中可核对。保留已有字段和枚举，新增结果可缺省。全批成功才记 confirmed，有失败或超预算未完成仍记 failed 并附逐源结果；处理中记 unconfirmed。

| 结果 | 如何判断 | 用户路径 |
|---|---|---|
| 已确认 | 同代运行时可读，目标定义和受影响依赖比对通过，已移除内容确实消失 | 仅相应源解除自己持有的阻断 |
| 失败 | 已识别的引用失配、读回缺定义、定义不同或旧项残留 | 当前源及依赖它的请求受保护，其他独立项继续 |
| 待确认 | 超时、未尝试、证据不完整 | 保持保护并指明可重验项，禁止当成已成功 |
| 已退役 | 当前目录及执行层均证实目标退出，或旧引用已按受控替换完成验证 | 不再提供旧源或旧指标，按当前授权处理有效源 |

**发布权威。** 只在全局前提通过、失败被证明局限于其他源、目标及其依赖都有本代有效证据时，允许带明确作用域的读取越过批次汇总失败。复用原有未变源可用路径，若需跨代复用须用基线证明定义及依赖未变、当前执行层有效。聚合、明细、读定义及明细缓存采用相同归属和失效规则。无作用域的全局检查在部分失败时不报 proven。全局重载未验证、状态损坏、身份或代次不一致，按能证明的影响范围保护，无法界定时不得局部放行。

**耐久性。** 先持久记录待确认集合，再切换可见代次。继续使用发布互斥与恢复日志，逐源证明先于清除门禁，清除时比较版本、源、归属及写入序号。任一步中断均可凭未完成记录重验，读不到一致记录则保持保护。过期重试不得覆盖新发布或撤权。读路径复用同代快照，不逐请求全盘扫描。原有单源查询边界不变，涉及关联依赖时要求相关项均可用，禁止静默删掉受阻项返回部分数。

## 三、删除、重验与升级（SC-06～10）

| 最终对象 | 确认条件 |
|---|---|
| 已无依附且旧源应退出 | 当前配置、目录无此源，同代已验证的执行层返回可区分的明确不存在证据。超时、通用错误、权限拒绝、解析失败或空列表均不足。 |
| 删除业务文件但保留 Manifest | 读回基础源、验证物理映射和保留项，核对旧业务指标、派生定义不再生效。独立源退出后回落 Manifest 也按最终定义核实。 |
| 删除部分指标或替换表达式 | 逐项核对存续定义与明确移除集合。不能让空目标的全部满足判断证明删除。 |
| 旧版门禁缺逐源证明 | 保持原门禁，按原记录与当前生效基线建立修复尝试。只有当前目标明确且已验证，才取代对应旧阻断。禁止从工作区未发布内容推定新口径。 |

重验按代次与发布归组，同轮共享一次必要重载，按所选源及依赖复验。先区分修配置、待重载、可重试、待核对。零文件变化但存在待恢复项时，走真实重验。若修复文件尚待发布，返回需审核的变更，仅在正常授权同步后复验关联旧阻断，不夹带其他待发布内容。完成后刷新当前视图与明细就绪状态，逐项返回结果，历史失败保持可追踪。强制清除仍限 Owner 明确选源、填写原因和审计，不能生成成功证明。旧记录或基线丢失时给出重建或受控恢复步骤。

**S2 必核技术前提。** 现有上游调用失败会折叠成空读回。须用隔离样本证明当前 KTX 能区分明确缺失、调用失败和旧编译残留，验证完整定义可读范围。若不可区分，采用可核验的当前运行时清单等独立证据，仍无法证明则保持待确认并阻断该分支收口。不得推断成功或修改上游源码。

## 核心流程（伪代码）

```text
preview = diffReferences(before, applyAll(before, proposed))
under existing publish coordinator:
  if versionChanged or unsafe(preview.recomputeUnderLock()): rejectWithRepair()  # 02–03
  commitWithRecoveryJournal()  # 暂存配置尚不可作为生效目标
on authorized activation of reviewed snapshot under coordinator:
  journalPending(impactedSources, expectedAfter, explicitlyRemoved)
  activateAndSettleUnderReloadWindow()
settle(current, selected):
  work = groupAndDeduplicate(changed + describedByContract + retirements + selectedRecovery)
  # 拟写入无效时整单拒绝；已存在的孤儿参与诊断，不向它索取正常源度量
  if work.empty: return currentViewWithoutInventingProof()
  if not verifiedCommonRuntime(current): protectAffectedAndStop()               # 05
  for source in work within existing deadline:
    if permanentReferenceError(source): recordFailureAndContinue()             # 01,04
    else: record(compareExpectedAndRemoved(source, typedReadback(current)))     # 06–07
  markUnattemptedPending()
  under generation fence:
    if staleAttempt: discardWithoutClearing()
    else: persistProofsThenClearMatchingOwnersAndRefreshView()                 # 08,10
serve(request):
  require validOriginalAuthorizationAndUniqueResolution()
  if not provenForRequestAndDependencies(): return scopedSafeFailure()          # 09
  enforceCurrentPoliciesAndExecute()
```

## 四、用户与治理回执（SC-09、11、12）

授权前保持不可枚举。名称无匹配、歧义、无权、装载未确认分别在内部诊断。仅当目标唯一且完整权限已独立核实，读定义和问数才一致说明当前源暂未就绪，保留既有机器原因、追踪标识和可执行下一步。示例为“该来源尚未完成装载确认。调整字段或行数无法解决。请联系治理管理员核对，恢复后用原请求重试。”不得披露其他源、用户、处理人或虚构恢复时间。旧客户端仍可读原响应。

管理员状态沿用已有建议动作与逐源列表，显示真实失败点、同批待验源、可重试范围及最近尝试。发布记录区分索引结果与问数结果，空同步仍有阻断时明示剩余项。结果显示限定在既有发布记录页，按查看者范围投影，其他页面与共享回执组件不增加操作。所有动作沿用原权限。未授权的治理对象不泄露名称或数量。

## 受影响画像

| 画像 | 改前与改后 | 判定与补偿 |
|---|---|---|
| P1 问数方 | 同批被拒、读源误导 → 已验证源直查，受阻源给出下一步 | 问数面 ↑，报告面 ＝，固定 URL 不变。SC-01、09 |
| P2 治理方 | 引用失配可写入 → 冲突写入需先修正 | 语义口径面 ↓，权限授权面 ＝。补偿为预览定位、保留旧键或整组修复后重新提交，纯治理 MCP 也可完成合法更新。SC-02、03、12 |
| P3 运维方 | 重放整批与手工解锁 → 按源取证和恢复 | 交付运维面 ↑，运行观察面 ↑。SC-08、10、11 |
| P4 管理层 | 只看发布成功难判断可用性 → 可分辨部分失败 | 口径质量面 ↑，业务结果面 ＝，不改报表口径。SC-11 |

## 交互合同

- 路由：/publish/history
- 基准页：/catalog
- 一件事：核对一次发布中哪些来源已能问数及失败后的下一步。
- 状态：首访：展示最近记录；空：说明暂无历史；加载：正在核对结果；错误：标明读取失败及重试方式；0 条：解释筛选无匹配；成功：本次全部确认；部分：区分已确认、失败与待确认
- 主动作：保留查看错误，页头不新增 primary，不做直接清除或自动重发。
- 决定信息：本次索引、问数确认、受影响范围、失败原因及下一步。
- 术语：沿用已登记的发布记录、来源、问数面。
- 台账：无新台账
- 状态维度：索引和问数分列，同一状态维度不得互相否定。

## 元素清单

- E1｜/publish/history｜首访｜记录区｜能辨认最近发布与问数结果
- E2｜/publish/history｜空｜记录区｜说明尚无记录
- E3｜/publish/history｜加载｜记录区｜不提前报成功
- E4｜/publish/history｜错误｜记录区｜说明失败和恢复方式
- E5｜/publish/history｜0 条｜筛选区｜可清除筛选
- E6｜/publish/history｜成功｜结果列｜有完整证据才显示全部确认
- E7｜/publish/history｜部分｜结果列｜索引成功可与问数部分失败并列
- E8｜/publish/history｜主动作｜行操作｜查看错误只读无副作用
- E9｜/publish/history｜决定信息｜错误详情｜范围内可定位原因、待验项和下一步

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: 无。专业名、来源标识与原始错误码做翻译防御。只在现有发布记录结果及错误详情呈现，不改变导航和分页。

## 验收与评审

[SC-01～12 判据](../qa/uat/suites/req0363-semantic-source-recovery/cases.md)为逐项合同。独立终审重点核对跨域授权、明确不存在的证据、局部失败时的明细权威、旧记录恢复、写入入口完整性和交互六问。当前无终审结论。
