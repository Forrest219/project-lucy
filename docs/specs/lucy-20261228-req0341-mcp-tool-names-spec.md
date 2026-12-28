# MCP 工具名称统一与调用防错治理 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 跨版本工程与产品治理 Spec / v1.0 |
| 稳定 ID | [REQ-0341](../backlog/entries/REQ-0341-mcp-tool-names.md) · P1 · 目标版本 — |
| 日期 / 基线 | 2026-12-28 · origin/main `ecc00558e` |
| 阶段 | S4.2 |
| 状态 | S4.2｜四批已实施，UAT 退修。SC-11 校准候选复验通过，SC-12 真实问答未通过 · [最新复验](../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0345/report.md) · [验收报告](../qa/uat/suites/req0341-mcp-tool-names/runs/2026-12-28-mcp-tool-names/report.md) |
| 授权边界 | 委托人明确授予 S3 四批实施、验收及 MIP 授权，全部通过后方可 S5。复验 REQ-0339 SC-10 单独判定。不含发布或主干合并。 |
| 台账号 | 无 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) · [共同框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [原注册合同](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) |
| 架构对齐 | MCP §6.3 · MCP §6.6 · AUTH-02 · AUTH-06 · ADJ-004 · ADJ-005 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 |
| 设计章节 | [表格](../../webui/docs/design-system/11-components-data-grid.md) · [筛选](../../webui/docs/design-system/14-components-filter-input.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) |
| 夹具档／复用 | lean，隔离 Docker Compose 复用具名卷，合成分权身份。适用规模回归先 check 再复用，禁止默认重灌。 |
| 验收 | SC-01～12 · [专项套件](../qa/uat/suites/req0341-mcp-tool-names/suite.md) · [独立终审](../reviews/2026-12-28-req0341-independent-review.md) |

> **[2026-12-28 投入决定](../backlog/entries/REQ-0341-mcp-tool-names.md#来源与背景)**　直接选到合法备用与拒绝后恢复分别取证。前者不证明名称有错，后者必须实际触发。原 SC-11 双配置分母及 SC-12 独立门槛不变。 [验证步骤](../qa/uat/suites/req0341-mcp-tool-names/cases.md#验证边界)

[实施计划](../plans/lucy-20261228-req0341-mcp-tool-names-plan.md) · [审计取证](../../webui/docs/08-mcp-audit-question-tracing-spec.md) · [验收规范](../governance/spec-and-ledger-governance.md#mcp-name-checks)

## 产品取舍

任务：问数方能照着网关指引完成合法调用，运维方能还原客户端实际发了什么。

取舍：保留旧客户端与已授动作，优先治理所有平台维护的可执行建议、取证和回归。存量原文保真，不批量改写客户知识，不迁移历史事实，不借此放宽权限或增删工具。

可验证结果：同一会话可逐步验证建议、实际请求和审计的对应关系。既能阻止错误调用指引，也能从拒绝或空结果回到合法路径。

## 闭口层级

- 层级：功能合同
- 本条承诺：落实四项全局约束，覆盖所有在册能力、可调用别名及平台建议出口，单次调用可追溯。
- 本条出口：SC-01～12 同候选完成，独立核对分母、失败和恢复。S2 仅冻结设计。
- 不在本条出口：通用模型正确率、所有上游可用性、历史明文还原、REQ-0339 改判及发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 问题与可推翻条件

基线见[问题验证](../backlog/entries/REQ-0341-mcp-tool-names.md)。一次 `data_schema_get` 可以执行为 `lucy_read_source`，同一标准名的仅新鲜度视图可执行为 `lucy_freshness`。当前 [分派](../../webui/server/proxy/mcp-proxy.ts#L9292)先处理指标别名，再改写参数。只读执行名不能证明旧名调用。初始化已有会话投影，局部错误与恢复构造仍含旧名。代码字符串本身不能证明线上错调。

首批用线上的协议形态在隔离栈抓取调用前和发送后的证据。若某出口已正确投影，保留原路径并增加回归。若始终未见错误下发，记录未复现并收窄该出口实现，不宣称已修复线上事故。未发请求、宿主本地拦截、权限拒绝、格式错误与算错分别登记，禁止按内部名称推断因果。

## 2. 注册与兼容

- [注册表](../../webui/server/mcp/tool-registry.ts)持有能力、标准名、别名、动作、视图、参数白名单及旧合同要求。[会话适配](../../webui/server/mcp/tool-profile.ts)执行名称转换。已登记独立分派器、指标预归一化、操作与观察域、预算续查及兼容入口必须逐一盘点并校验。禁止平行映射表。保留上游专用协议边界，不把内部 KTX 名当作公开推荐。
- 按 REQ-0252 §3，初始化以合法显式 Header、已锁定的 Agent 配置、默认 `canonical` 的顺序决定配置，显式 `legacy` 按已绑定配置列举。保留 ADJ-004 已授旧名双轨调用和既有会话冲突拒绝。两种配置下仅可调用的别名（含指标旧名）均不进入发现、可执行示例或推荐。标准配置的完整、1 秒降级与 integration 三种初始化均在工具发现段固定一行 ≤80 tokens 的兼容桥。无可见映射也保留一行通用声明，不写具体名称。兼容桥只在获授且目标可见时说明旧词如何解释，旧词只作输入词条。普通指引不得诱导照抄旧词。保留已有合法未注册通道的原裁决，独立清点并补齐正式注册或明确上游边界，不因接入治理突然拒绝合法请求。
- 每个建议用能力、动作、视图及已知对象构造。不能仅做字符串替换。例如旧新鲜度必须锁定 `view=freshness_only`，只有该视图时不能推荐读定义。仅有描述性名称、缺必要参数时只能解释可用操作及需补充的信息。禁止自动执行、跨别名重试、写操作重放、隐式提权和自行替换用户意图。
- 既有令牌、授权原子性、行列围栏、知识权限、预算、持久操作身份、幂等键及原有跨版本兼容不变。同一能力同字同义（如 `wiki_search`）按 `resolveToolOrAlias` 的标准名优先判 `alias_used=false`，不得因此丢失既有动作。跨能力冲突、不可逆映射、异义重名、循环、歧义或丢失锁定动作阻断候选，保留上个已验证版本。

## 3. 单次调用证据

保持现行 Header、通道及权限检查顺序。宿主本地拦截须由宿主事件证明，不补网关记录。已到网关但在解析前因非法 Header、配置冲突等拒绝，或解析失败，仅保留原有拒绝证据、可证绑定值和可用追踪标识。三个工具名与别名标记均为空，状态标注未解析。禁止为取名抢先解析或把初始默认值当事实。已解析的调用在分派前拒绝时只记录可证请求、映射和原拒绝原因，执行名为空。

仅在可信入口从本次 JSON-RPC 解析结果建立只读快照，贯穿同步、流式、早退、异常、取消及异步落库。禁止用客户端附带的“审计字段”、变更后的 params 或后续注册表回填。跟随既有接入记录标识与 trace 关联，不以时间窗或可复用 RPC id 唯一配对。

| 新增可空字段 | 取值和缺值语义 |
|---|---|
| `requested_tool` | 在 `canonicalMetricToolName` 等任何转换前读取 `params.name`，已识别且符合安全规范时按原大小写保存，不保存宿主包装前缀。未知、过长、非字符串或敏感输入不存原文，标注未识别或已脱敏 |
| `canonical_tool` | 用当时注册表解析的标准名。未解析为 null |
| `execution_tool` | 实际进入处理器的内部名。尚未派发即拒绝为 null，已进入后失败仍保留。不得以该字段推断 SQL 已执行 |
| `tool_profile` | 当前生效的会话配置。未建立且不可证时为 null。冲突时记录已绑定值和原拒绝原因 |
| `alias_used` | 同一次解析明确命中别名为 true，直接命中标准名为 false。未知或旧记录为 null，不能根据名称不等推定 |

新增证据状态 `tool_identity_status` 区分可证、未知、脱敏、非调用、历史缺失与不可用。状态和名称字段独立表达，未执行看原执行状态。标准名合并时复用已净化的动作／视图与注册版本证据，不保存完整参数。已知调用缺快照要有可观测计数并阻断验收，不得静默回填。禁止把原始请求体、凭据、未授权对象、任意输入带入日志、DOM、CSV、提示或高基数指标。

| 请求样例 | 标准名 | 执行名 | 使用别名 |
|---|---|---|---|
| 默认会话 `data_schema_get` 读取定义 | `data_schema_get` | `lucy_read_source` | false |
| 已获授 `lucy_read_source` 兼容请求 | `data_schema_get` | `lucy_read_source` | true |
| 已获授 `lucy_freshness` | `data_schema_get` | `lucy_freshness` | true |
| 标准名读取定义，在分派前拒绝 | `data_schema_get` | null | false |
| 仅存历史 `tool` | null | null | null |

保留 `access_log.tool`、原始 API 及筛选字段的既有语义和聚合键。扩展写入、热冷读取、分页、快照和详情，单次诊断默认显示请求名，聚合明确标注统计口径。新增请求名精确筛选独立参数 `requestedTool`，和旧 `tool` 同传取交集，旧深链不改义。历史行显示“请求名未记录”，原值单列为“历史工具字段”，排除在新请求名筛选之外。授权范围内版本化导出附列，旧导出格式、顺序和转义不变。采用加列或等价旁表，幂等升级、旧读写兼容、无全量回填，禁止热路径逐行查库。

## 4. 调用建议与安全恢复

对完整、超时降级和集成态初始化，工具描述、示例和入参说明，目录与起始问题、内置 Skill／Wiki，成功／空数据／错误／拒绝、预算与续查统一检查。包括结果文本、结构体、`_meta`、`next_step.calls`、`nextTools`、`recovery`、`feedback.next_tools` 和用户操作提示。JSON 与 SSE 保持同一含义。只投影平台自有指引，禁止全局替换数据行、名称、SQL、签名、错误码、追踪号、用户文本或历史材料。客户自编内容保留出处并与平台指引分离，引用旧名不得自动生成建议。

清单与建议共用同一可见性计算及清单版本，支持分页和条件工具。对已有清单的会话不得建议当前配置未列出的新目标，失效时提示刷新清单。初始化期间按同一快照派生，未实际列举不伪称已见。授权变化使旧建议失效，发送前复核当前权限，执行时独立重验。不能证明动作、对象、字段、连接、知识范围和必要授权同时满足时省略该候选。保留其他合法路径，均不可用时明确说明缺少条件和允许的下一步，禁止重试确定性拒绝或泄露隐藏对象。沿用原有瞬时错误、未知提交状态与续查协议，不增加网络探测和逐候选上游请求。

## 核心流程（伪代码）

```text
ingress(frame, boundSession):
  preserve transport and profile gates before parsing
  if rejected early or parse fails: record only provable transport facts, return original error
  if not tools/call: preserve existing protocol handling and omit tool identity
  capture sanitized requested name before normalization
  resolve registered identity and locked operation at pinned registry revision
  preserve original profile, channel, conflict checks and ACL order
  on handler entry record actual execution name
  on every existing audit finalization attach snapshot once, including failures

emit(platformGuidance, session):
  derive same list projection as tools/list and intersect current effective grants
  for each typed suggestion:
    preserve action, view, arguments and all required object constraints
    omit if unprovable or stale, never invent an alternative write
    project to this profile and verify the reverse binding and schema
  render typed and human guidance together, recheck before send
  if none survive explain stop or safe discovery, preserve original result
```

## 5. 持续门禁和量化验收

[套件用例](../qa/uat/suites/req0341-mcp-tool-names/cases.md)持有 SC-01～12 的执行步骤。CI 从注册表和实际分派入口双向求差，独立维护测试场景与预期操作，禁止只用被测函数生成答案。静态扫描生产指引与内置资料，按语义区分合法处理器、兼容桥词条、历史引用、负控与建议，禁止目录级豁免。动态协议测试覆盖拼接文案、可执行参数和重复载体。变更文件筛选遗漏、空矩阵、负控不红、缺必需宿主或证据一律不得报绿。CI 接线与人工复核边界见实施计划。

按每个配置、身份、能力、动作与出口分别列出应测、命中、未覆盖和失败。分母取冻结矩阵和新增发现的并集，未覆盖不移除。应测清单匹配、合法建议可调用、可核请求审计一致均须 100%，非法推荐、未知工具误用和已证名称致错均须 0。无合法操作的场景必须验证零建议和停止说明，不能用全空建议通过。旧客户端、纯 MCP、拒绝及恢复全部通过。

## 受影响画像

按[四画像](../governance/user-personas.md)逐子面取最差值，表内为设计目标。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 旧名指引可能被宿主拦截，报告走独立入口 | 恢复建议与工具清单一致，报告 URL 不变 | 问数面 ↑／报告面 ＝，整体 ＝ | SC-02～05、11。SC-01 核对无报告入口变更 | — |
| P2 治理方 | 规程可能写旧名，现有权限按原策略裁决 | 规程按配置解释，授权与写操作边界不变 | 语义口径面 ↑／权限授权面 ＝，整体 ＝ | SC-04 规程，SC-03、06 授权 | — |
| P3 运维方 | 单看执行名不能还原请求，存量有旧库 | 新记录可比对，旧版本无须重发凭据或手工回填 | 运行观察面 ↑／交付运维面 ＝，整体 ＝ | SC-07、09 诊断，SC-02、08 兼容 | — |
| P4 管理层 | 归因需人工核对，报表使用历史口径 | 工具误用可独立归因，趋势与业务结果口径保持 | 口径质量面 ↑／业务结果面 ＝，整体 ＝ | SC-07、11 归因，SC-08、12 统计 | — |

沿用 `/admin/tokens` 的筛选控件、数据表格和次级按钮。保持访问日志暂停／恢复与导出、调用监控刷新这两处既有页头动作。PageHeader 可见按钮最多 3 个，primary 最多 1 个、次级最多 2 个，其他动作组各最多 1 个 primary。只在现有访问日志与调用监控增加证据，不改导航和分页 Tab。对象名和协议标识加翻译防御，权限不足不展示越权细节。可披露值截断时支持键盘查看完整值，敏感、无权限和历史缺失分别说明原因。

交互合同适用

## 交互合同

- 路由：/admin/audit、/ops/calls
- 基准页：/admin/tokens
- 一件事：从单次调用辨认请求名、内部执行及排查依据。
- 状态：首访：明确时间范围和统计口径；空：无记录显示原因；加载：占位不沿用旧详情；错误：说明失败和重试；0 条：说明筛选无匹配并允许清除；成功：展示可证的请求名；部分：历史或降级字段显示缺值原因
- 主动作：保留页头原有 primary 规则，取证区不做新增 primary，单次详情沿用次级动作
- 决定信息：请求名、标准名、执行名、会话配置、别名标识、证据状态及时间
- 术语：本条新增请求名、标准名、执行名和会话配置
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，执行失败与证据缺失分列

## 元素清单

- E1｜/admin/audit｜首访｜调用流水｜时间范围与原筛选口径可见
- E2｜/admin/audit｜空｜列表｜面板内解释时间内无记录
- E3｜/admin/audit｜加载｜详情｜占位不残留前一条
- E4｜/admin/audit｜错误｜详情｜面板内说明失败原因并可重试
- E5｜/admin/audit｜0 条｜筛选｜面板内说明无匹配原因并可清除
- E6｜/admin/audit｜成功｜列表｜实际请求名优先
- E7｜/admin/audit｜部分｜旧记录｜显示缺失原因和历史字段
- E8｜/admin/audit｜主动作｜筛选栏｜请求名独立筛选与详情可达
- E9｜/admin/audit｜决定信息｜详情｜三名、配置、别名、状态及时间可辨
- E10｜/ops/calls｜首访｜窗口｜时间范围和聚合口径可见
- E11｜/ops/calls｜空｜窗口｜面板内解释无流量
- E12｜/ops/calls｜加载｜监控区｜占位无伪零值
- E13｜/ops/calls｜错误｜监控区｜面板内说明失败原因并可重试
- E14｜/ops/calls｜0 条｜事件列表｜面板内说明筛选无匹配原因并可恢复
- E15｜/ops/calls｜成功｜单次事件｜请求名与聚合维度分开
- E16｜/ops/calls｜部分｜历史事件｜缺失有说明
- E17｜/ops/calls｜主动作｜事件行｜按现有权限进入诊断
- E18｜/ops/calls｜决定信息｜事件及下钻｜有权可比对同次调用，无权不暴露详情

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 请求名指网关收到的工具标识，标准名指注册表主名，执行名指实际进入的处理器，会话配置指当前生效的工具名配置。产品文案不暴露凭据。标识使用 `translate="no"` 和 `notranslate`。

## Design System Compliance

### Referenced Specs

头部所列设计章节和 [PR 模板](../../webui/docs/design-system/30-pr-compliance-template.md)。

### What This Change Follows

沿用表格、筛选和详情，保留键盘焦点与完整值查看，空态和错误可恢复。

### Exceptions (If Any)

无。无导航变更。

### Follow-up Needed

真实浏览器逐项结果、API 与前台计时见[实施复核](../reviews/2026-12-28-req0341-uat-review.md)，术语定义见上文。
