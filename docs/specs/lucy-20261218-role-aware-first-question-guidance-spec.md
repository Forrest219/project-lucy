# 角色化首问引导与可执行问数建议 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色化首问引导与可执行问数建议 Spec |
| 文档类型 | Spec（产品功能合同） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-18 |
| 稳定 ID | REQ-0290 |
| 阶段 | S3 |
| 状态 | S3｜v1.0 开发授权已获得。2026-12-18 委托人明示终稿确权（无需 Codex CLI）并授予运行代码开发授权；§8 开放问题已按推荐答案裁定；按子合同 A／B 两波实施；未执行 UAT；≠ 功能合同收口；≠ 可上线。 |
| 授权边界 | 已获需求登记、Spec／Plan／测试台套件文档起草、终稿确权（S2）与运行代码开发授权（S3，2026-12-18 委托人明示，无需 Codex CLI）；授权范围仅限本 Spec 闭口层级与配对 Plan；发布取证／上线／客户交付另需授权；UAT 须按测试台约定执行 |
| 目标版本 | —（待排期；不入既有核心分母；合入须晚于或同波位于 `REQ-0252` 之后，见 §3.3） |
| 优先级 | P1（候选；同列车非核心） |
| 架构对齐 | MCP §2.2 · MCP §6.3 · AR-01 · AR-05 · ADJ-004 · ADJ-005 |
| 关联需求 | [REQ-0290](../backlog/entries/REQ-0290-role-aware-first-question-guidance.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-role-aware-first-question-guidance-plan.md) |
| 相关合同 | [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [REQ-0259](lucy-20261212-inquiry-failure-feedback-spec.md) · [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [REQ-0254](lucy-20261212-lucy-connect-skill-onboarding-spec.md) · [REQ-0283](lucy-20261214-token-mcp-config-download-spec.md) |
| 测试台 | [UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE](../qa/uat/suites/first-question-guidance/suite.md)（NOT RUN） |
| 评审记录 | [2026-12-18 Kimi Code 独立评审 R1](../reviews/2026-12-18-req0290-spec-kimicode-review-r1.md) |
| 台账号 | 无 |
| 去代号依据 | 工具名与协议面以 `REQ-0252`（MCP 工具注册表与 `canonical`／`legacy` Profile）为准，本文不新增第二套工具名 |

## 闭口层级

- 层级：功能合同
- 本条承诺：已通过 MCP 连接 Lucy 的用户（含无 WebUI 账号的纯 MCP 客户端）在首次使用时能得到**按当前权限生成的**可问示例与简短引导；遇到拒绝或空结果时能得到分类说明与可执行的下一步，而不是只知道“连上了”或面对无出路的报错。
- 本条出口：SC-01–SC-10（角色化可问清单生成与下发、首会话引导规则、拒绝／空结果可执行下一步、主路径与性能不回退、授权零泄露负控、compatibility）。
- 不在本条出口：接入安装与首次问数连通性（归 `REQ-0254`）；Token 签发页配置下载（归 `REQ-0283`）；WebUI 新页面或导航 IA 变更；业务口径／Skill／目录正文的事实源迁移；客户环境发布取证；数据库 schema 或语义层变更。
- 上线关系：本条收口不表示可上线。

## 1. 背景与问题

2026-12-18 委托人指出：当前很多用户连接 Lucy 的 MCP 之后，并不知道该如何使用。连接成功只解决了“通道”，用户在三个时刻仍然卡住：

1. **首问前**：不知道实例里有什么数据、自己能看哪些、该从哪个问题开始。
2. **首问中**：不知道怎么说才查得到（时间范围、指标口径、跨表来源怎么选）。
3. **问砸后**：空结果、无权限、选表歧义、缺口径时，不知道下一步怎么改问法。

现有能力与缺口：

- `initialize` instructions（`webui/config/data-qa-instructions.md` 与 `webui/server/proxy/mcp-proxy.ts` 的 role-aware 动态生成）是**给模型**的问数规则；除 `catalog.examples` 外没有从用户视角组织的“你现在可以问什么”，且基础指引（fallback）不含任何角色化名单。
- `lucy-connect`（`REQ-0254`）止于“接入并验证第一条问数”；`REQ-0283` 只交付客户端配置；`HelpCenter`／`docs/user-guide` 依赖 WebUI 登录，纯 MCP 问数方没有 WebUI 账号。
- MCP Proxy 已有 `prompts/list`、`prompts/get` 与 `resources/list` 通道，但尚未承载“角色化可问清单”。
- 失败与空结果已有结构化信封（`REQ-0259`／`REQ-0284` 的 `next_step`／`recovery`／`feedback` 与既有空结果 `next_step`），但面向用户“下一步怎么说”的可执行建议不完整、各拒绝类别口径不统一。

## 2. 受影响画像

按 [`docs/governance/user-personas.md`](../governance/user-personas.md) 判定（2026-12-18 终稿确权复核）：

| 画像 | 判定 | 变更前 | 变更后 | 可核对依据 |
|---|---|---|---|---|
| 问数方 | ↑ | 连上 MCP 后需自行猜测能问什么、怎么表述；被拒后多靠反复试错 | 首会话即可看到按权限生成的可复制示例问法；空结果／拒绝附带可执行下一步 | SC-01、SC-02、SC-04、SC-05、SC-06 |
| 治理方 | ＝ | 无需额外配置 | 不新增配置项、不改 ACL／Role 语义；示例完全从既有已治理元数据与权限生成 | SC-01、SC-09；非目标「不新增权限模型」 |
| 运维方 | ＝ | 无变化 | 不改部署拓扑、不新增外部依赖；`initialize` fail-open 与握手时延预算保持 | SC-07 |
| 管理层 | ＝ | 无变化 | 无新报表／指标；可见范围与既有审计一致 | 非目标「不新增管理面」 |

无 `↓` 画像；触发最差口径：无可见数据的纯 MCP 身份——不编造示例，明确告知无授权数据并给出申请授权路径（SC-02、SC-04）。

## 3. 功能合同

### 3.1 子合同 A：角色化可问清单（Starter Questions）

#### 3.1.1 定义与生成来源

“可问清单”是服务端按**当前请求身份的有效权限与当前有效目录快照**生成的、面向用户的示例问法集合。每条条目必须来自以下已治理事实源之一，禁止硬编码业务表名／指标名或从历史对话猜造：

| 来源 | 用法 |
|---|---|
| 可见 catalog 的 source 与 examples（`lucy_catalog`／`kx_catalog` 合同既有字段） | 作为首选素材；保留原始 source 限定语义 |
| 可见 source 的 measures／dimensions／grain 元数据 | 在 examples 不足时组装“指标 + 维度 + 时间范围”的完整问法 |
| 可见且通过的已认证指标（`metric_search` 可见时） | 指标简称／口径别名类示例 |
| 当前身份可发现（discover ACL 过滤后）的已发布业务 Skill | 指向业务域 SOP 的入口式示例（如「按某域规程看本周…」） |

条目结构（概念模型，具体 TS 类型由实施 Spec／Plan 细化，不得引入用户不可见对象名）：

```text
StarterQuestion {
  prompt: string        // 可直接复制给 Agent 的中文问法；含具体时间口径或指标名时须与来源元数据一致
  scopeRef?: { connection?, source? }  // 仅指向当前身份可见对象
  basis: "source_example" | "measure_template" | "metric" | "skill"
  title?: string        // 可选短标题
}
```

生成规则（Normative）：

1. 候选集合只包含**当前有效授权快照**下可见且可查询的 source／measure／metric／skill；不可见或未授权对象不得出现在 `prompt`、`title`、`scopeRef` 或排序提示中。
2. 数量上限 5 条；当存在至少一个可见且可查询 source 且具备可生成素材（examples／measures／dimensions／grain 任一）时下限 1 条。若来源可见但没有任何可生成素材，允许返回空数组并标注 `reason: "no_composable_material"`，引导文案说明“暂无可推荐的示例问法”，不得违反可见范围编造。去重（规范化后 `prompt` 相同即去重）；排序确定（basis 优先级：source_example → measure_template → metric → skill；同级按 source 名称字典序），同一身份与目录代次下输出稳定。
3. `prompt` 必须是**用户可直接说出口的完整问句**，不得是工具调用 JSON、字段名或 `lucy_*` 工具指令；其中若带时间范围，须使用来源元数据里的可用日期口径或标注为示例期间，不得承诺不存在的数据。
4. 无任何可见可查询 source／skill 时：`starterQuestions` 为空数组，并通过引导文本说明“当前账号没有可查询的数据范围，请联系管理员申请授权或切换到已授权实例”；不得给出看似可用但必然失败的示例。若仅有可见 Skill 而无数据 source，可给出 Skill 入口示例并在 `basis` 标注 `skill`。
5. 多连接／跨 source 场景：每条示例只指向单一来源（或明确的已声明 join 组），不得生成必然触发 `source_ambiguity_gate` 的多来源裸问法；来源歧义类引导按 §3.3 给单来源表达式。
6. 生成结果不写入长期配置，不跨权限变化复用：每次请求按当前授权快照与目录代次重新过滤；撤权／目录切换后必须失效（SC-03、SC-09）。

#### 3.1.2 下发通道（复用既有通道，不新增查询 API）

| 通道 | 要求 |
|---|---|
| `initialize` 动态 role-aware instructions | 在既有可见范围与 `catalog.examples` 之后新增紧凑的“首问示例”小节，最多 5 条 starter questions，仅列当前可见范围；当角色化生成不可用／失败时退化为既有基础指引（不新增名单，保持 fail-open）。新增小节须受长度预算约束（见 §3.4）。 |
| `lucy_catalog`（及既有 `kx_catalog` 兼容名） | 后续增量字段 `starterQuestions: StarterQuestion[]`（可为空数组），与既有返回字段并存、向后兼容；仅调用者可见范围内生成。不改变既有字段语义。 |
| MCP `prompts/list`／`prompts/get` | 注册一个固定、只读的 Prompt 条目（建议名 `data_starter_questions`；`canonical`／`legacy` 工具名按 `REQ-0252` 同源派生），描述写明“获取当前账号可见数据范围内的可问示例”。`prompts/get` 返回按当前身份过滤后的纯文本模板（含最多 5 条 starter questions 与一句如何限定时间／口径的提示），不含凭据、不含未授权对象名。Prompt 名称与协议面遵循 `REQ-0252`，不得引入悬空旧名或第二套命名。 |

**Prompt 通道共存合同（Normative）**：现状 `prompts/list`／`prompts/get` 完全由业务 Skill 驱动（prompt 名＝Skill `name`，`prompts/get` 走 `getSkillByName` 返回 Skill 正文）。新增固定只读条目必须遵守：

1. **命名与派生**：固定 Prompt 名由 `REQ-0252` 工具注册表同一命名源登记并派生（建议 `canonical` 会话 `data_starter_questions`、`legacy` 会话按既有别名桥派生），不得游离于注册表之外自造第二套命名；Prompt 与 Skill 共用 `prompts` 命名空间，固定名为保留名。
2. **合成规则**：`prompts/list` 返回「固定条目（置前）＋当前可发现 Skill 条目」；固定条目不计入 Skill ACL 过滤但必须按当前身份可见范围生成内容；`prompts/get` 先命中固定条目，未命中再走既有 `getSkillByName` 解析；既有 Skill Prompt 的正文、参数与 ACL 行为不得改写。
3. **保留名冲突**：客户已发布同名 Skill 时，固定条目优先返回（确定性行为），该 Skill 仍可经 `lucy_skill_search`／`lucy_skill_read` 与 Skill Resource 读取；不得静默隐藏或改写 Skill 正文；`prompts/list` 不得出现同名重复条目。
4. **响应面落点**：`lucy_catalog`（及 `kx_catalog` 兼容名）的 `starterQuestions` 仅在 `sources`／默认（`all`）范围顶层返回；`scope=connections` 不返回该字段或返回空数组；cursor 分页时不逐页重复携带（仅首页顶层含该字段）。`initialize` instructions 与 `prompts/get` 的 starter 内容必须同源（同一生成函数与当前授权快照）。

禁止：新增独立查询 API 端点；把 starter questions 写入持久化静态文件由客户端直接读取；在 instructions 中复制业务口径正文或 Skill 正文。

#### 3.1.3 权限、行策略与最小披露

- starter questions 的筛选必须经过与 `lucy_catalog`／`lucy_skill_search` 相同的 ACL 与可见范围判定（含工具级授权：无 `lucy_catalog`／数据工具权的身份不得经 starter 通道旁路看到不可达 source 名称）。
- 行级策略（RLS）与字段暴露不改变示例的“存在性”披露口径：示例仅基于既有已允许披露的元数据生成；不得借示例名透露隐藏列、受限表或未授权连接。
- 拒绝或空清单文案沿用最小披露：未授权与不存在对外不可区分（SC-09）。

### 3.2 子合同 B：首会话引导与可执行问数建议

#### 3.2.0 与 `data-qa-instructions.md` 既有规则小节的合并方案（Normative）

`data-qa-instructions.md` 是数据问答规则唯一事实源；本条新增规则必须**合并进既有小节（amend）或单列不冲突小节**，禁止在既有条目之外追加平行第二套口径：

| 既有小节 | 相交点 | 合并与优先级（Normative） |
|---|---|---|
| 「问询范围确认／多表命中先问」 | 首句含具体业务词但可能命中多来源 | 既有规则优先：存在可识别数据主题／业务词时按既有澄清规则直接处理，**不触发**首会话引导；只有无明确业务主语的寒暄／能力询问／模糊意图才触发引导。 |
| 「数据回答质量规范」三类缺失（无记录／NULL／可推算） | §3.2.2 空结果行 | 不重复定义缺失分类；空结果下一步直接引用既有三类缺失语义，仅补充“下一步可说出口的建议”。 |
| 「失败预算与恢复」重试规则 | §3.2.2 参数类／上游失败 | 沿用既有限重与恢复判定；新增内容仅为按拒绝类别的用户可执行话术，不改变重试预算与 `retryable` 语义。 |
| `[C1a]`–`[C6]` 业务上下文采用 | 首会话引导回复 | 引导阶段不查数、不改写口径与 provenance 规则；进入正常问数后完全沿用既有 `[C1a]`–`[C6]`。 |

落地时同时更新 `webui/config/data-qa-instructions.md` 与 `webui/server/proxy/mcp-proxy.ts` 的 `staticCoreRuleLines` 镜像，保证两份不漂移；不得把规则正文抄进本 Spec 以外的第二个文档。

#### 3.2.1 首会话引导规则（instructions 增量，Normative）

在 `data-qa-instructions.md`（及动态 role-aware 承载）补充一段可机器核对的首会话规则，受既有“数据问答规则唯一事实源”约束（写规则正文只落 `webui/config/data-qa-instructions.md`／同源动态生成器）：

1. **触发条件（仅当同时满足）**：当前 MCP 会话中用户的首个发言是寒暄（如“你好”）、或显式询问“怎么用／能问什么／你能做什么”、或模糊意图且不含可识别数据主题（无对象、指标、时间或业务词）。
2. **不触发**：用户首句已含明确数据问题（实体／指标／期间之一）时，直接走既有最短查数路径（catalog → source → `lucy_query` → 作答），不得先输出引导、不得额外增加一次工具调用往返。
3. **引导回复形态**：用用户语言回答，简短（不超过 5 行要点），包含：当前可查的可见数据域／来源类别（只来自 starter questions 的可见范围，不列举全新对象）、3–5 条当前可见的 starter questions（可直接复制）、一句如何缩小范围（补时间／指标／组织）的提示；不调用数据查询工具、不输出工具 JSON。
4. **频率**：同一会话默认只给一次；用户后续再问“能问什么”时才重新给出当前 starter questions。不得每轮重复。
5. **无可见数据**：说明当前账号没有可查询的数据范围及可执行的下一步（联系管理员申请授权／切换已授权实例），不得编造示例或虚假承诺“可以查”。
6. **与业务上下文规则一致**：引导本身不替代 `[C1a]`–`[C6]` 的作答规则；不得因输出引导而跳过口径披露或 provenance 要求（引导阶段无数据查询，故无 provenance）。

#### 3.2.2 拒绝与空结果的可执行下一步（消费既有信封，不新建第二生产者）

失败信封与空结果 `next_step` 的唯一生产者保持既有合同（`REQ-0259`／`REQ-0284` 的 `feedback`／`recovery`／`next_step`；既有空结果 `next_step`）。本条只补齐“按失败类别必有一个用户可执行的下一步”，并在模型规则中要求如实转述：

| 类别（示例既有码／语义） | 必须给出的可执行下一步 |
|---|---|
| 无权限／无可见数据（工具无权、ACL 拒绝、仓库无权、空目录） | 不透露隐藏对象的存在；说明“当前账号未获授权”类别，并给出来源明确的申请路径（联系管理员／数据负责人为当前 Agent 或角色申请对应资源授权，或切换已授权实例）。不得只返回裸错误码或“Schema 不可判定”类误导文案。 |
| 来源歧义／多表命中（`source_ambiguity_gate`、`ambiguous_field`、`explicit_table_required:*`） | 列出返回中的合法候选（仅当前已授权可见集），给出至少一条可直接重试的单来源表达式（如 `source.measure` 形式）；未授权与不存在不可区分。 |
| 缺口径／口径绑定缺失／口径冲突 | 指明缺失的定义类别；若已有可用已治理口径或 Skill，给出可继续的替代问法；多处口径冲突时要求用户确认适用范围，不擅自选第一个命中。 |
| 参数／用法类拒绝（`invalid_arguments:*` 等） | 说明哪一项参数不被接受及可接受的形态（Example 可复制），保留 `retryable` 语义，不诱导无意义重试。 |
| 空结果／无记录（查询成功但 0 行） | 沿用既有空结果 `next_step`，区分“无记录”与其他缺失；建议核对时间范围／过滤条件／freshness 来源，不擅自用近似值替代，不编造数值。 |
| 上游／工具失败 | 如实说明失败是否已重试、结果是否不确定；给出可重试条件或上报路径；无成功事实数据时不得给数值结论。 |

通用约束：

- 拒绝／空结果的 `next_step`／`repair`／`feedback.userAction` 等承载字段及结构须沿用既有信封合同（不改 HTTP 状态、RPC 码、既有字段、最小披露）；本条不新增错误码生产者、不改变既有码的映射。
- 模型侧规则：instructions 要求模型把上述下一步以用户可执行的话术转述（不只贴错误码）；在 `answer_verifiability` 要求披露时仍须保留来源身份、口径与数据截止说明。
- 第一性原理：每类拒绝都有可达下一步；不得增加无逃生的硬门禁。

### 3.3 边界与兼容

- 不改 WebUI 页面、导航、Token API、`access.yaml` 或 `ktx.yaml` 语义；不新增工具名之外的协议面；不改 KTX 源码。
- 与 `REQ-0252` 双 Profile 一致：`canonical`／`legacy` 会话中的工具名、Prompt 名、`next_step` 工具引用按会话 Profile 同源派生，不出现悬空旧名。
- 与 `REQ-0259`／`REQ-0284` 失败信封同源：不另建第二套错误投影；新增的可执行下一步字段（若有）必须落入既有信封承载对象并保持既有 Schema 兼容。
- 与 `REQ-0254`／`REQ-0283` 分层：接入包与配置下载不复制本条清单与业务目录；它们可引用本条服务端通道，但不替代本条。
- **合入顺序硬约束**：本条合入须晚于或同波位于 `REQ-0252`（至少 Step A 统一工具注册表与双 Profile 命名源就绪）；与 `REQ-0284` 共享失败信封的字段以其合入或双方约定接口为准。在依赖未就绪的候选上，相关 SC（SC-03／SC-05／SC-10）按实际范围记 `NOT RUN`，不得以旧版命名或旧信封冒充通过；目标版本挂车时再入对应范围单。

### 3.4 性能、预算与失效

- `initialize` 仍须满足既有 1 秒决策线（自 ingress 起）与 fail-open：角色化生成超时／失败时回退既有基础指引或既有动态生成结果；新增 starter 小节不得使握手突破既有预算；starter 数量上限 5 且文本有界（总字符数预算写入 Plan／实现，须保证与 `catalog.examples` 合计不显著增长）。
- `prompts/get`、`lucy_catalog.starterQuestions` 为按需计算，禁止把它们加入高频数据查询主路径的强制前置调用；普通问数不因本条多一次往返。
- 目录／授权变化后：依赖既有授权快照代次与目录缓存失效语义，禁止跨撤权缓存旧 starter questions。

### 3.5 审计与隐私

- 复用既有 MCP 审计与脱敏：不新增凭据、原始 Token 或用户私密原文记录；若记录 starter questions 命中／生成失败，仅记摘要与 reason code（如 `starter_questions_timeout`）。
- 不把用户对话原文写入 starter 生成输入；不基于历史日志推断个人隐私。

## 4. 核心流程（伪代码）

```text
function buildStarterQuestions(identity, catalogSnapshot, skillsSnapshot, metricsSnapshot):
  # 1. 以当前有效授权快照过滤，任何不可见对象不得进入候选
  visibleSources = filterQueryable(catalogSnapshot.sources, acl(identity))
  visibleSkills  = filterDiscoverable(skillsSnapshot, acl(identity))
  visibleMetrics = metricToolVisible(identity) ? filterCertified(metricsSnapshot, acl(identity)) : []

  if visibleSources is empty and visibleSkills is empty:
      return { items: [], reason: "no_visible_scope",
               guidance: "NO_VISIBLE_DATA_NEXT_STEP" }   # 联系管理员申请授权/切换实例

  candidates = []
  for source in sortByName(visibleSources):
      for ex in source.examples (cap per source):
          if isSingleSourceScoped(ex): candidates.push({
              prompt: ex, scopeRef: source, basis: "source_example" })
  if candidates.length < 5:
      for source in sortByName(visibleSources):
          for (measure, dim) in firstAllowedMeasureDimensionPairs(source):
              candidates.push({ prompt: composeQuestion(measure, dim, source),
                                scopeRef: source, basis: "measure_template" })
  if candidates.length < 5:
      for metric in visibleMetrics:
          candidates.push({ prompt: composeMetricQuestion(metric, metric.defaultPeriod),
                            scopeRef: metric.scopeRef, basis: "metric" })
  if candidates.length < 5:
      for skill in visibleSkills:
          candidates.push({ prompt: skillEntryQuestion(skill),
                            scopeRef: skill.scopeRef, basis: "skill" })

  # 2. 去重 + 稳定排序 + 截断
  items = dedupeByNormalizedPrompt(candidates)
  items = stableSortBy(basisPriority, sourceName)(items).slice(0, 5)
  assertNoUnauthorizedNames(items, identity)   # 负控：任何隐藏/未授权名出现即拒绝生成并降级
  return { items, reason: "ok" }

function composeInstructions(identity, session):
  starter = buildStarterQuestions(...) with deadline(budget)
  if starter timedOut or starter.failed:
      return existingRoleAwareOrBasicInstructions(identity, session)   # fail-open，无新小节
  return existingDynamicInstructions(...)
       + renderStarterSection(starter.items)     # 有界：<=5 条；无可见数据时写 NO_VISIBLE_DATA_NEXT_STEP
       + FIRST_SESSION_GUIDANCE_RULES           # 见 3.2.1（规则正文唯一事实源）

function shouldFirstSessionGuide(session, userFirstMessage):
  if session.hasDeliveredStarterGuidance: return false        # 一会话默认一次
  if isGreetingOrMetaQuestion(userFirstMessage)
     or (isVagueIntent(userFirstMessage) and noIdentifiableDataSubject(userFirstMessage)):
      return true
  return false                                                # 具体问题：最短路径直查，不插播引导

function firstSessionResponse(starter):
  if starter.items is empty:
      return "NO_VISIBLE_DATA_NEXT_STEP"                      # 不编造示例/不承诺可查
  return "可查数据域摘要 + 3~5 条可复制 starter questions + 如何补时间/指标/组织"

function executableNextStep(decodedFailureOrEmpty, identity):
  category = classifyFromExistingEnvelope(decodedFailureOrEmpty)   # 不新增码表，读既有 reason/feedback/next_step
  switch category:
    case NO_PERMISSION:
        return { action: "apply_authorization", message: genericNoPermission,
                 target: "联系管理员/数据负责人（不回显隐藏对象名）" }
    case SOURCE_AMBIGUITY:
        return { action: "retry_single_source",
                 candidates: usableTargetsFromEnvelope(onlyVisible=true),
                 retryExample: singleSourceExpressionFromEnvelope() }
    case MISSING_CALIBER / CALIBER_CONFLICT:
        return { action: "clarify_or_alternatives",
                 missing: missingDefinitionKind, alternatives: governedAlternatives }
    case INVALID_ARGUMENTS:
        return { action: "fix_argument", field, acceptedShape, retryable }
    case EMPTY_RESULT:
        return existingEmptyResultNextStep(...)   # 区分无记录/NULL/可推算；不得编数
    case UPSTREAM_OR_TOOL_ERROR:
        return { action: retryOrReport, retried, uncertain, retryable }
  assertNextStepIsExecutableOrExplicitNoPath(result)
  preserveExistingEnvelopeFields(result)      # REQ-0259 / REQ-0284 兼容
  applyMinimalDisclosure(result)
```

## 5. 验收标准

| 编号 | 验收项 | 判定要点 |
|---|---|---|
| SC-01 | 角色化可问清单只来自当前可见已治理来源 | ≥3 档正控身份（单源可见／多源可见／无数据可见）得到与其可见范围一致的 starter 列表，另加 1 档无 catalog 工具权负控身份；每条 `basis` 可追溯；`prompt` 含完整问法而非工具 JSON；无隐藏或未授权对象名（成对正控＋负控）。 |
| SC-02 | 数量、去重、排序、空范围与确定性 | 有可见可查询 source 且具备可生成素材时 1–5 条、去重后最多 5 条、同身份同目录代次输出稳定；无可见数据时为空数组并给出可执行授权路径，零编造示例；可见 source 但无可生成素材时按 §3.1.1 规则 2 返回空并标注 `no_composable_material`；多来源不生成必然歧义的裸问法。 |
| SC-03 | 三通道下发与权限失效 | `initialize` 动态 role-aware instructions 含紧凑首问示例小节（≤5 条，基础指引保留 fail-open）；`lucy_catalog` 新增 `starterQuestions` 字段且仅按 §3.1.2 范围／分页规则返回、向后兼容；`prompts/list`／`prompts/get` 按共存合同返回固定条目＋Skill 条目、保留名冲突确定性、同源且按当前权限过滤；撤权／目录切换后不复用旧清单；`canonical`／`legacy` 命名一致且 `canonical` 会话首问示例小节零 `lucy_*`／`kx_*` 旧名。 |
| SC-04 | 首会话引导规则 | 寒暄／“能问什么”／模糊意图触发一次简短引导（含可见域摘要＋3–5 条可复制示例＋范围提示，无数据查询工具调用）；首个发言已含具体数据主题或经「问询范围确认」可澄清的业务词时**不**插播引导、不增加往返；空可见范围给出授权路径而不编造；真实宿主分支每场景至少 10 轮记录触发一致性。 |
| SC-05 | 拒绝类别的可执行下一步 | 无权限、来源歧义、缺口径、参数用法类各自产出分类说明与可执行下一步（含可复制重试表达或申请路径）；最小披露（未授权与不存在不可区分）；沿用既有失败信封字段／状态码，不新建第二生产者。 |
| SC-06 | 空结果与上游失败的可执行下一步 | 成功但 0 行时保留既有 `next_step` 并区分无记录／NULL／可推算；给出核对时间／过滤／freshness 的建议且不编造数值；上游失败如实说明重试状态与不确定性，无成功事实数据时无数值结论。 |
| SC-07 | 主路径与性能不回退 | 简单事实题仍走最短路径、调用次数不增加；`initialize` 握手在既有预算内完成（含新增小节）且 fail-open 保持；`mip local` 同身份同数据对照改前/候选真实 MCP 耗时、调用次数、错误与恢复；既有 instructions／catalog／prompts 回归通过。 |
| SC-08 | 纯 MCP 覆盖与范围守卫 | 无 WebUI 账号的纯 MCP 身份可完成上述全部链路（无需宿主 UI 能力）；`git diff` 不触及导航 IA、WebUI 页面、Token API、`access.yaml` 语义、KTX 源码；不做移动窄屏测试。 |
| SC-09 | 授权零泄露与审计隐私 | 隐藏／未授权 source、measure、skill、metric 名在 starter 列表、instructions 小节、prompts 响应、拒绝文案中均不出现；撤权后立即失效且不泄露旧名；审计无凭据／用户私密原文，新增 reason code 不含敏感细节。 |
| SC-10 | 兼容与幂等 | `lucy_catalog` 旧消费者／既有契约校验通过；重复调用 `prompts/get` 或同一请求对同权威快照输出幂等；失败信封既有字段与 `answer_verifiability` 要求不被改写；`REQ-0252` 新旧名兼容与 `REQ-0259`／`REQ-0284` 既有测试集零回归。 |

## 6. 非目标与边界

- 不做 WebUI 新页面／导航／二级分页 Tab 变更；不新增「问数引导」控制台。
- 不新增查询 API、权限模型或拨款语义；不改 ACL／行策略／字段暴露规则；不绕过问数预算。
- 不维护手写静态「业务问题大全」或第二份业务口径／目录／Skill 正文副本。
- 不改 KTX 源码或上游协议实现；不改客户部署拓扑（不默认 Helm／K8s）。
- 不替代 `REQ-0254`（接入 Skill）、`REQ-0283`（配置下载）、`REQ-0259`／`REQ-0284`（失败信封生产者）。
- 不做移动端／窄屏测试；不做客户现场发布取证。

## 7. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 「首问示例／可问清单（Starter Questions）」为本条新增产品概念：指服务端按当前可见权限生成的示例问法集合；不是新工具名、不进入主导航。其余沿用既有术语（Agent、Role、MCP、Connection、Source、Skill、口径）。

## 8. 开放问题裁定（2026-12-18 终稿确权）

以下开放问题已按推荐答案由委托人于 2026-12-18 明示确权（无需 Codex CLI），终稿冻结：

1. **首会话触发的判定归属**：采用**模型按 instructions 无状态自判**（零状态、零额外往返）；服务端不新增按会话状态识别首轮的逻辑。模型按 §3.2.1 的触发／不触发规则执行，首个发言已含具体数据主题／业务词时走既有最短查数或既有「问询范围确认」路径，不插播引导。
2. **starter 来源优先级与预算**：优先级固定为 `source_example → measure_template → metric → skill`；最多 5 条；单条 `prompt` 上限 ≤120 字符，`initialize` 首问示例小节整体（含标题与提示）≤600 字符；`initialize` 仍须满足既有 1 秒决策线（自 ingress 起），超时／失败按 §3.4 回退既有输出；实施后以 `mip local` 实测核对。
3. **`prompts/list` 命名落点与客户端可见性**：固定保留 Prompt 名登记于 `REQ-0252` 工具注册表同一命名源：`canonical` 会话为 `data_starter_questions`，`legacy` 会话经别名桥派生为 `lucy_starter_questions`（仅为 Prompt 名，不新增工具、不改变工具注册表与 Skill Prompt 行为）。客户端不支持 prompts 时以 instructions 与 `lucy_catalog` 为必达通道，不阻塞主路径（SC-08 已覆盖）。
4. **空结果／拒绝下一步的载荷落位**：优先复用既有失败信封 `next_step`／`feedback.userAction`／`recovery` 字段承载分类与可执行下一步；仅在现有承载不足时，于既有信封承载对象内新增可选字段（不新增顶层信封、不新增错误码、不改既有字段语义与状态码），字段命名与 `REQ-0284` 最终信封对齐。
5. **是否引入首问效果度量**：本条**不内置**首问效果度量；仅允许复用既有审计并按现行脱敏口径记录生成失败 reason code（如 `starter_questions_timeout`）。首问成功率／触发率等运营度量另立后续需求，不阻塞本条。
6. **是否拆分实施**：按**子合同 A（可问清单生成＋三通道）与子合同 B（首会话规则＋拒绝／空结果下一步）分两波提交／PR**；两子合同共享 SC-01–SC-10 出口并分列判定，任一子合同未过不得宣告整条 `S5`；合入顺序仍受 §3.3 约束。S3 时若委托人要求一次交付可合并为单 PR，但不改变两子合同分列判定的验收口径。

## 9. Changelog

- v0.1-draft（2026-12-18）：按委托人要求起草；确定子合同 A（角色化可问清单）／子合同 B（首会话引导与可执行下一步），登记 SC-01–SC-10、开放问题与测试台套件。
- v0.2-draft（2026-12-18）：按 Kimi Code 独立对抗性评审 R1（CHANGES REQUESTED）修订：补 Prompt 通道共存合同与保留名冲突规则（P1-1）；补 §3.2.0 与既有规则小节合并方案（P1-2）；补 §3.3 合入顺序硬约束（P1-3）；修正 SC-01 身份档位、规则 2 下限边界、`starterQuestions` 响应落点、FQG-03 canonical 旧名负控、FQG-04 轮次下限（P2）。
- v1.0（2026-12-18）：按委托人明示终稿确权（S2，无需 Codex CLI）；§8 全部开放问题按推荐答案裁定并冻结：模型无状态自判、来源优先级与预算（≤5 条／单条 ≤120 字符／小节 ≤600 字符／保持 1 秒决策线）、固定 Prompt 保留名（`data_starter_questions`／`lucy_starter_questions`）、下一步优先复用既有信封字段、不内置效果度量、子合同 A／B 分两波实施分列判定。
