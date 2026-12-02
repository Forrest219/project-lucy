# 授权摘要信息架构去重与渐进披露 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 授权摘要信息架构去重与渐进披露 Spec |
| 文档类型 | Spec |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 委托人反馈、探查及 v0.1–v0.3 草案评审。字段口径对照 [授权摘要派生模型](../../webui/server/admin/authorization-summary.ts)、[Agent 最终行约束合成](../../webui/server/proxy/agent-constraints.ts)和 [MCP 运行时裁决](../../webui/server/proxy/acl.ts) |
| 适用范围 | 授权摘要只读投影的功能合同。终稿已确权，实施待开发授权 |
| 输出位置 | docs/specs/lucy-20261202-authorization-summary-ia-declutter-spec.md |
| 稳定 ID | REQ-0165 |
| 台账号 | 无 |
| 阶段 | S2 |
| 状态 | S2｜v0.4 终稿已确权（委托人 2026-12-02 明示确认）。未获开发授权，测试台 not_registered |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。改运行代码前须：终稿确权 ＋ 委托人另发开发授权。缺任一禁止改 `AuthorizationSummary*` 前端投影组件族与相关测试断言。**本条默认不改** `authorization-summary` API／服务端 `rowSummary` 契约与既有服务端闭口测试 |
| 关联需求 | REQ-0165 |
| 关联 Plan | docs/plans/lucy-20261202-authorization-summary-ia-declutter-plan.md（v0.4，配套） |
| 测试台 | not_registered（开工前按 Plan 验收矩阵登记套件） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-02 初稿。冻结问题画像、信息层级合同、Role／Agent 差异化密度、与 L25-01 关系及 SC；明确本期只登记。 |
| v0.2-draft | 2026-12-02 吸收评审：钉死前端消费既有结构化 `rowSummary`（取消服务端改契约假两难）；首屏保留受保护源阻断告警；工具分组折叠头展示非空分组计数＋未分类外显；明确 `grantPathCount`／`legacyAllow` 落点；区分信息层级一致与宿主可隐藏重复区块；补齐 UAT／SC 三臂与 Agent 表级口径。 |
| v0.3-draft | 2026-12-02 修正 Agent 行边界与受保护源告警，明确分组计数和谓词各自的展示位置，补齐宿主跳转、降级、候选预览与纯 MCP 回归验收。 |
| v0.4-draft | 2026-12-02 按终审意见修订。指纹变化时仅声明最终行约束已合成，保留表行谓词核对。Plan C 补入 Role 与 Agent 重复同一谓词的回归断言。 |
| v0.4 | 2026-12-02 委托人明示确权终稿，阶段升至 S2。未授予开发权限，测试台仍为 not_registered。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：授权摘要按「一次结论 → 资源主区 → 按需展开」呈现；消除同质行边界／口径脚注／工具清单的等权重复；保留排障告警与 L25-01 对账字段落点；独立深链与内嵌共用信息层级，允许宿主隐藏重复区块；不改变授权快照语义与 API 契约。
- 本条出口：获开发授权并登记套件后，按 Plan 对 SC-01–SC-14 分别取得前台浏览器与计时、既有部件与服务端回归、纯 MCP 合法问数证据。
- 不在本条出口：ACL、行权限编译、快照字段语义或 MCP 问数主路径变更，导航变更，重开 L25-01 已闭合的 ASV，客户环境、发布取证和上线判定。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 经 Agent／MCP 提问，或从固定链接打开 Live Report | 入口与可读结果沿用既有合同 | ＝ | 问数面 SC-14。报告面见[画像路径](../governance/user-personas.md#2-画像子面facets与判定粒度)与 §2.2 | — |
| P2 治理方 | 权限授权面需在多段重复展示间找表、工具和谓词。语义口径面在各自页面维护语义资产 | 权限授权面由资源表进入完整详情，默认可见具体受阻工具与判定缺口。语义口径面沿用既有入口和内容 | 权限授权面 ↑／语义口径面 ＝ | 权限授权面 SC-02–SC-05、SC-09、SC-11。语义口径面见[模块入口](../../webui/docs/06-navigation-ia.md)与 §2.2 | — |
| P3 运维方 | 从部署运行手册、健康探针和日志观察运行状态 | 部署与运行观察路径沿用现有入口和信号 | ＝ | [运维方接触面](../governance/user-personas.md#13-p3-运维方)与 §2.2 | — |
| P4 管理层 | 从使用概况、审计和报告查看覆盖率及业务结果 | 概况、质量口径和报告刷新沿用现有路径 | ＝ | [使用概况与审计入口](../../webui/docs/06-navigation-ia.md)与 §2.2 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 工具分组明细改为渐进披露 | 折叠头仍展示非空分组计数；展开后工具集合完备；`unclassifiedTools` 外显（SC-05） |
| Role 场景弱化「角色来源」列 | Agent 多 Role 场景仍可见全部贡献角色（SC-04） |
| 表行摘要化 | 一次展开可查看每工具行授予、可证明的最终行约束和完整谓词。相关工具阻断或判定缺口默认可见（SC-02、SC-11） |
| 页级提炼 Role／Agent 通用口径 | Agent 表行按 §4.2 区分已合成、与有效行授予一致、未合成和不可判定。目标表行可展开核对完整谓词（SC-03） |
| 宿主可隐藏与详情页重复的区块 | 在 Role 概览能继续直达对应 Agent 的授权摘要。宿主缺等价导航时保留原列表（SC-09） |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None.

沿用：授权摘要、资源卡片、数据能力、有效行授予、最终行约束、个人行限制、MCP 调试台、旧 ACL（legacy allow）、`Agent`、`Role`、`Schema`。受保护 DOM 节点须 `notranslate`／`translate="no"`。

Forbidden:

- 把投影层去重视为「无权限」或「行约束消失」。
- 把 Role 行授予口径说成 Agent 最终行约束。
- 由约束比较结果推断是否配置了个人行限制，或将判定缺口写成已阻断、可取数或无约束。
- 由形态或指纹变化推断授权行集进一步收窄。
- 把受保护源阻断告警折叠后假装工具可取数。
- 用户主文把本条写成 ACL／工具授权语义变更。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- L25-01 Spec §7（资源树为主区；工具与技术详情渐进披露）

### What This Change Follows

- [x] 首屏单一主任务：授权理解；不新堆 KPI 卡样式。
- [x] 资源表为主工作区；次级信息折叠／渐进披露。
- [x] 空／部分／不可用态文案仍须可区分（沿用 L25-01 §6）。
- [x] 长列表可折叠但必须能展开全部。
- [x] 排障级告警（受保护源不能取数）属决定信息，不得默认藏进折叠。
- [x] 复用 `webui/src/components/ui/` 原语及现有数据网格规范。折叠与关联导航支持键盘操作。

### Exceptions (If Any)

- 无。字段判定与既有 API 的边界见 §4.2–4.3。

### Follow-up Needed

- 开工前按 Plan 的 A–K 验收矩阵登记套件。实现后执行 `npm run lint:design-system`。
- 若前端断言仍依赖逐行 `constraintSummary` 原文，须在 Plan 显式迁移测试期望，不得静默删覆盖。

## 交互合同

- 路由：/admin/authorization-summary
- 基准页：/admin/agents
- 一件事：让治理方在不打开 YAML 的前提下，快速看清某主体可读哪些表、有哪些工具（含语义／Wiki／Meta 是否非空）、行边界是否受限、受保护源是否存在取数阻断。
- 状态：首访：可读结论、资源主区入口和工具折叠头；空：成功返回时说明当前无表授权；加载：显示正在读取授权摘要；错误：HTTP 读取失败与摘要不可用分别显示原因；0 条：在结论条说明可证明范围内的受限表零值；成功：目标表行可展开核对，候选预览标明尚未生效；部分：保留已解析范围、失败主体与诊断
- 主动作：只读页不做写入 primary；关联深链为次要导航
- 决定信息：主体、连接数、表数及可证明分母、受限表数或不可判定原因、授权路径数、非空工具分组计数、具体受阻工具或判定缺口，以及适用的旧 ACL 提示
- 术语：已登记；本条无 New terms
- 台账：无新台账
- 状态维度：summaryContext.state（ok／partial／unavailable）与 candidateOnly 可区分，同一状态维度不得互相否定

## 元素清单

- E1｜/admin/authorization-summary｜首访｜结论条｜可见主体、连接数、表数及可证明分母、受限表数或不可判定原因、授权路径数
- E2｜/admin/authorization-summary｜成功｜资源主表｜连接→Schema→表可扫，目标表一次展开即可查看具体工具、行授予、可证明的最终行约束及完整谓词
- E3｜/admin/authorization-summary｜行策略口径｜口径｜页级口径按证据展示一次。Agent 表行按 §4.2 区分已合成、与有效行授予一致、未合成和不可判定。指纹变化时仅显示「最终行约束已合成」，同一表行可展开核对谓词
- E4｜/admin/authorization-summary｜工具分组｜工具分组｜首屏折叠头是非空分组计数的唯一落点，未分类非空时外显。展开后可查完整工具 ID，空写入组长说明随明细展开
- E5｜/admin/authorization-summary｜0 条｜行边界｜仅有可证明的零值时在结论条表达一次。完整谓词和模板溯源从对应表行查看
- E6｜/admin/authorization-summary｜部分｜摘要降级提示｜部分结果显示已解析范围、失败主体与诊断。不可用时显示原因并省略计数和资源空态。候选预览明确尚未生效
- E7｜/admin/authorization-summary｜主动作｜关联页面｜独立深链展示访问关系图／行权限视图／MCP 调试台／受影响 Agent（有则）；内嵌宿主可按 §4.6 隐藏与宿主重复的区块
- E8｜/admin/authorization-summary｜技术详情｜技术详情｜默认折叠；可键盘展开复制快照身份（非 `legacyAllow`／`grantPathCount` 的唯一落点）
- E9｜/admin/authorization-summary｜内嵌对照｜信息层级｜与独立深链同一信息层级合同；允许紧凑密度与隐藏重复区块，不得删减 SC 要求的决定信息
- E10｜/admin/authorization-summary｜决定信息｜受保护源告警｜按 §4.3 使用工具级行授予或最终行约束，表行默认指明受阻工具。Agent 证据不足时显示判定缺口
- E11｜/admin/authorization-summary｜旧 ACL 提示｜legacyAllow｜旧 ACL 提示页级可见（沿用 L25-01 ASV-12 纪律），不得静默丢到仅技术详情
- E12｜/admin/authorization-summary｜空｜资源区｜成功返回的空授权明确说明当前无表授权，工具分组仍按同一快照展示
- E13｜/admin/authorization-summary｜加载｜工作区｜展示正在读取授权摘要
- E14｜/admin/authorization-summary｜错误｜工作区｜HTTP 请求失败时显示读取失败，与成功返回的摘要不可用和空授权可区分

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 伪代码豁免

本条为只读投影信息架构与展示密度合同，无新编译／鉴权／持久化算法。**伪代码豁免**（层级见 §4；实现锚点见 §7）。

## 1. 背景与问题

### 1.1 探查锚点（2026-12-02）

触发：`http://127.0.0.1:55176/admin/authorization-summary?kind=role&id=cscec8_debt_branch`

实测（demo，`cscec8_debt_branch`）：

| 区段 | 观察 |
|---|---|
| Headline | Role 可读 1 连接、35 中的 5 张；其中 0 张有行约束；含授权路径数 |
| 资源卡片 | 5 表；每表 3 工具各标「行边界：全部行」；`constraintSummary`＝「仅本 Role 的行授予（不含 Agent 个人行限制）」×5；角色来源＝本 Role id×5；操作列全「—」 |
| 工具分组 | 11 工具全集再列；空写入组仍占位长说明；语义／Wiki／Meta 仅出现于此 |
| 行边界 | 再写 Role 口径＋「没有带行约束的表」；另承载 `legacyAllow` 提示 |
| 关联／技术 | 访问关系图；受影响 Agent；技术详情折叠 |

组件链：`AuthorizationSummary.tsx` → `AuthorizationSummarySection` → `GET /api/admin/authorization-summary/:kind/:id` → `AuthorizationSummaryPanel`（Headline → ResourceCard → ToolGroups → RowBoundary → RelatedLinks → TechnicalDetails）。

服务端已下发结构化 `rowSummary` 与每个工具的数据能力元组。Agent 的 `agentPersonalLimitsApplied` 是有效行授予与最终行约束的比较结果，`constraintSummary` 中的「该表无 Agent 个人行限制」超出了该结果表达的含义。

### 1.2 痛点归类

1. **同质事实多轨复述**：Role 页级口径在资源卡每行、行边界区重复。
2. **工具×表笛卡尔默认展开**：全部行场景主视线被能力清单占满。
3. **主体场景列未裁剪**：Role 摘要上「角色来源」信息量为 0；操作列对 Role 常空。
4. **与 L25-01 §7 IA 偏差**：合同要求资源树为主、工具／技术渐进披露；实现六段等权竖排。
5. **压缩风险（v0.1 盲区）**：若一刀切折叠，会丢掉受保护源告警、语义／Wiki／Meta 首屏可见性、`legacyAllow`／`grantPathCount` 落点，以及 Agent 表级口径差异。

## 2. 目标与非目标

### 2.1 目标

1. 首屏以一次结论说明连接、表、受限表概况和授权路径数，同区的工具折叠头独立承载各非空分组计数。
2. 资源主区为默认阅读路径。目标表行一次展开可查对应工具和完整行谓词，受保护源阻断与判定缺口默认可见。
3. 页级只解释一次通用行边界口径，按表保留 Agent 的实际判定及其依据。
4. 工具分组按需展开完整工具 ID 和空写入组说明，折叠时仍可识别未分类工具。
5. **保留** `grantPathCount`（结论条）与 `legacyAllow`（页级提示，非仅技术详情）。
6. 独立深链与内嵌：**信息层级一致**；允许宿主隐藏重复区块／紧凑密度（§4.6）。

### 2.2 非目标

- 不改授权编译、ACL 写入、快照哈希字段含义、MCP 工具实际授予集合。
- **不改** `authorization-summary` API／服务端 `rowSummary` 契约与既有服务端闭口测试（去重在前端展示层完成）。
- 不删除 L25-01 要求的完备性（工具仍可查、行谓词仍可证、降级仍诚实、legacy／路径数仍可对账）。
- 不改一级分组、二级菜单及 Agent／Role 页内 Tab，继续使用既有深链。
- 报告、语义资产维护、使用概况、审计与运维探针沿用各自现有合同。
- 不做 REQ-0164 的 Agent／Role 编辑页 Tab／壳宽改版（可协同密度，但合同分离）。
- 本次确权仅更新文档。实施和 UAT 待后续授权与安排。

## 3. 与既有条目关系

| 条目 | 关系 |
|---|---|
| L25-01／P1-2 授权摘要 | **上游合同**：本条修订其**投影层 IA／密度**；不否定 ASV 已关闭事实；实现期须保持同源快照与不可用／部分态纪律；`grantPathCount`／`legacyAllow`／受保护源告警不得静默丢失 |
| REQ-0164 访问治理详情布局 | **正交**：编辑壳／Tab／壳宽；本条管摘要投影；内嵌紧凑密度可协同但不得互相吞并合同 |
| REQ-0151 Role 概览轻量读 | **正交／互补**：概览请求纪律；本条管摘要 UI 结构；Role「使用情况」与摘要「受影响 Agent」去重见 §4.6 |
| REQ-0129／0130 行权限 UX | 不改配置向导；行边界只读展示可链到行权限视图 |

## 4. 信息层级合同

- **首屏结论区**展示主体、连接数、表数与可证明分母、行约束概况、授权路径数、适用降级状态及旧 ACL 提示。工具分组折叠控件与结论相邻，头部独立承载非空分组计数，长表不会把分组概况挤出首屏。
- **资源主区**按连接 → Schema → 表组织。默认可见能力摘要、行边界形态与口径、Agent 的全部贡献 Role、适用告警或判定缺口，以及已有表级深链。因降级无法证明的行边界以状态和原因表达。
- **展开目标表行**即可查看工具×表的行授予、可证明的工具级最终行约束、表级完整谓词及模板溯源。表行是完整可读谓词的唯一入口，页面不再另列逐表行边界明细。相同行集合在展开区可共用一份表达，须明确适用的工具与行约束口径。保留 OR 分支、分支内 AND 关系及完整标识。
- **关联与技术详情**保留既有跳转。技术详情默认折叠，供核对和复制同一快照身份。

### 4.1 Role 与 Agent 差异

| 维度 | Role 摘要 | Agent 摘要 |
|---|---|---|
| 角色来源列 | 可隐藏或降级（恒等于主体时） | 必须列出全部贡献 Role |
| 通用口径脚注 | 页级说明仅展示该 Role 的行授予 | 页级一次说明可证明的最终行约束是有效行授予与个人行限制的交集。如果部分表只能展示有效行授予或无法判定，脚注须指向表行状态。没有可证明的最终行约束时只说明当前可证明的口径或证据缺口 |
| 表级口径 | 按实际显示「行权限：全部行」、受限或不可判定 | 按 §4.2 展示当前表的可证明结果 |
| MCP 调试台深链 | 按服务端 `playgroundUrl` 有则显示；无则不占死列 | 同左；表行预填优先保留 |

### 4.2 行摘要判定

前端消费同一快照的 `rowSummary`，按表自上而下匹配下表。`constraintSummary` 保留兼容用途。Role 只使用有效行授予和不可判定两种口径。

| Agent 判定条件 | 表行默认展示 |
|---|---|
| `kind=unknown` 或存在 `error` | 「行边界不可判定」，同时展示原因 |
| `agentFinalRowsAvailable=false` 或 `basis` 不是 `final_rows` | 「最终行约束未合成」。有可证明的有效行授予时，在表行及展开处标明该口径 |
| 最终行约束可用且 `agentPersonalLimitsApplied=true` | 「最终行约束已合成」。从同一表行展开核对完整谓词 |
| 最终行约束可用且 `agentPersonalLimitsApplied=false` | 「与有效行授予一致」 |

`agentPersonalLimitsApplied` 只表达服务端在本快照中按行授予形态和摘要指纹进行的比较。Role 和 Agent 配置同一个条件时，合成可能保留重复谓词，指纹可以变化而授权行集相同。指纹变化分支只显示「最终行约束已合成」。展开详情保留完整 `orArms`，摘要指纹用于核对，模板名用于溯源。受限表数沿用 `headline.scopedTableCountBasis`，结果未知时说明原因。部分结果须注明已解析范围，零值只描述其可证明范围。

### 4.3 受保护源阻断告警

告警按同一表行的工具×表能力判断。适用工具以 [运行时 `ROW_POLICY_UNWRAPPED_TOOLS`](../../webui/server/proxy/acl.ts) 为准，当前包括 `lucy_read_source`、`lucy_freshness`、`entity_details` 和 `sl_validate`。只判断响应中实际带有该表能力元组的工具。主体级工具列表只用于分组展示，不能据此推断某工具与某表的关系。

| 主体与证据 | 表行默认展示 |
|---|---|
| Role 的工具级 `rowGrant.kind=scoped` | 指明该 Role 行授予下受阻的工具及「需包装工具」 |
| Agent 该表按 §4.2 已判定最终行约束可用，且该工具的 `capability.finalRows.kind=scoped` | 指明该 Agent 受阻的工具及「需包装工具」，含仅由个人行限制造成收窄的情况 |
| Agent 最终行约束未合成、不可判定，或该工具缺少 `finalRows` | 指明相关工具的阻断情况暂无法确认 |
| 有关行约束已知为全部行，或该表无适用工具能力元组 | 省略对应工具的受保护源提示 |

阻断提示紧邻表行能力摘要，收起明细时仍可见。说明应限定到具体工具，同一表的其他工具保持独立展示。告警无权证明任一工具可成功执行。

### 4.4 工具分组渐进披露

- 工具分组展示主体级清单，资源表展示已有工具×表能力。
- 首屏折叠头是各非空分组计数的唯一展示处，如 `查询 1 · 读取语义 2 · 读取 Wiki 4 · Meta 4`。结论条与展开内容均省略重复计数。
- 空「写入」组：计数可为 0 或不出现在折叠头；其长说明与「本组没有已授予的工具」类文案仅在展开态占用。
- `unclassifiedTools.length > 0`：须在折叠头旁或页级外显提示，不得只进展开态。
- 展开后工具 ID 集合须与授权摘要一致。

### 4.5 `grantPathCount` 与 `legacyAllow` 落点

| 字段 | 现网落点 | 本条落点（强制） | 禁止 |
|---|---|---|---|
| `headline.grantPathCount` | `AuthorizationHeadline` 结论句 | **结论条**保留「授权路径 N 条」（L25-01 §6／与 L25-08 对账） | 仅塞进技术详情或删除 |
| `legacyAllow` | `AuthorizationRowBoundary` 页级提示 | 在结论区附属位置显示一次 | 静默删除或仅技术 JSON |

### 4.6 独立深链 vs 内嵌宿主

| 合同层 | 要求 |
|---|---|
| 信息层级 | 结论条／资源主区／工具折叠头／口径／告警／legacy／路径数 的决定信息在深链与内嵌**一致可得** |
| 取数 | 继续共用 `AuthorizationSummarySection`（已统一） |
| 宿主适配（允许） | 可采用紧凑字号与间距。Role 概览仅在宿主提供同一受影响 Agent 集合、每个 Agent 均可直达其授权摘要、且从概览明确可找到该入口时才可省略摘要列表 |
| 宿主适配（禁止） | 内嵌删除受保护源告警、非空工具分组计数、`grantPathCount`、`legacyAllow`、partial／diagnostics、Agent 表级口径差异 |

现有 Role「使用情况」链接到 Agent 详情。沿用该宿主行为时，概览继续显示摘要自己的「受影响 Agent」直达列表。独立深链始终保留完整列表。

## 5. 成功标准

| ID | 标准 |
|---|---|
| SC-01 | 独立深链首屏可读主体、连接数、表数与可证明分母、行约束概况、授权路径数和相邻工具折叠头。未知分母和未知受限表数给出各自原因 |
| SC-02 | 资源主区默认可扫描。目标表行一次展开可核对工具、可证明的行边界及完整谓词，保留 OR-of-AND 与模板溯源 |
| SC-03 | 页级通用口径至多一次。Agent 四类状态按 §4.1–4.2 呈现。指纹变化时只标「最终行约束已合成」并可展开核对谓词。重复同一条件的场景不得出现「进一步收窄」。Role 不逐行重复口径 |
| SC-04 | Role 主体且角色来源恒等于该 Role 时，主表不强制展示噪音「角色来源」列；Agent 多 Role 仍可见全部来源 |
| SC-05 | 非空工具分组计数只在折叠头展示，未分类非空外显。展开可查完备工具 ID 和空写入组说明 |
| SC-06 | 可证明的受限表零值只在结论条出现，所有逐表谓词由对应表行展开查阅。行边界不可判定时显示原因 |
| SC-07 | 读取失败、成功空授权、不可用摘要、部分摘要和候选预览按各自状态处理，保留失败主体、诊断及候选失效纪律 |
| SC-08 | 独立深链上关联深链与受影响 Agent、技术详情折叠仍可用 |
| SC-09 | 内嵌与独立深链的决定信息一致，可使用紧凑密度。Role 概览可直达每个受影响 Agent 的授权摘要 |
| SC-10 | `grantPathCount` 保留在结论条（或等价页级结论），不得仅技术详情 |
| SC-11 | 默认展示具体受阻工具，覆盖仅由 Agent 个人行限制造成的阻断。证据不足时展示判定缺口，适用能力全部行时省略对应工具告警 |
| SC-12 | `legacyAllow=true` 时页级可见旧 ACL 提示（非仅技术详情） |
| SC-13 | 前端展示基于既有结构化 `rowSummary`；本条不改 API／服务端闭口测试契约 |
| SC-14 | 纯 MCP 合法问数仍可完成并得到同一授权行集，受保护源原有阻断仍生效。以真实 MCP 入口及既有 ACL／API 回归证据核对 |

## 6. 闸门与本期边界

| 闸门 | 状态 |
|---|---|
| 入常青需求池 | 已完成（REQ-0165） |
| v0.4-draft 终审意见修订 | 已写入展示合同与验收矩阵 |
| 终稿确权 | 已获得。委托人于 2026-12-02 明示确认 v0.4 为终稿 |
| 开发授权 | 未获得 |
| Plan／UAT 套件 | Plan v0.4 已配套，测试台 not_registered |

本次仅登记终稿确权。开发授权待委托人另行授予。

## 7. 实现锚点（供 Plan；非授权）

- `webui/src/pages/admin/AuthorizationSummary.tsx`
- `webui/src/components/admin/AuthorizationSummarySection.tsx`
- `webui/src/components/admin/AuthorizationSummaryPanel.tsx`（工具折叠控件位置、宿主适配及关联入口）
- `webui/src/components/admin/AuthorizationHeadline.tsx`（结论条、降级、候选预览与旧 ACL 提示）
- `webui/src/components/admin/AuthorizationResourceCard.tsx`（摘要化 + 受保护源告警默认可见）
- `webui/src/components/admin/AuthorizationToolGroups.tsx`（折叠头非空计数）
- `webui/src/components/admin/AuthorizationRowBoundary.tsx`（可复用行谓词和原因展示见 §4.2，逐表展示迁入资源行展开区）
- `webui/src/components/admin/AuthorizationTechnicalDetails.tsx`
- `webui/src/components/admin/AuthorizationTypes.tsx`（只读消费既有类型；不改服务端）
- **默认不改** `webui/server/admin/authorization-summary.ts` 契约
- 相关前端测试：`webui/src/__tests__/authorization-summary*.tsx`（允许迁移展示断言）

## 关联

- 需求正文：[REQ-0165](../backlog/entries/REQ-0165-authorization-summary-ia-declutter.md)
- Plan：[lucy-20261202-authorization-summary-ia-declutter-plan.md](../plans/lucy-20261202-authorization-summary-ia-declutter-plan.md)
- 上游：[lucy-20261025-v0p25-access-authorization-summary-spec.md](lucy-20261025-v0p25-access-authorization-summary-spec.md)
- 正交：REQ-0164、REQ-0151
