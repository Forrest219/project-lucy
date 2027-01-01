# REQ-0402 Lucy Ops MCP 自动调用配置作者 Skill

> [0.46.0 增量复验](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-0460/report.md) · [独立评审记录](../reviews/2027-01-01-req0402-0460-review.md)

> [第一阶段集成交叉审阅](../reviews/2027-01-01-ops-authoring-integration.md) · 主干同号避让后集成分支使用 REQ-0402。保留原 S5 验收及首轮版本不兼容记录。0.46.0 增量复验后已合入 main，见[B13 合后复核](../reviews/2027-01-01-req0402-b13.md)。

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.7 · 2027-01-01（B0 作者复核与恢复合同） |
| 阶段 | S5 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §5–6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3–9 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2、§4–5 |
| 架构对齐 | MCP §6.3 · MCP §6.5 · AUTH-01 · AUTH-02 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-08 · AUTH-09 · AUTH-10 · AUTH-11 · 治理面 §2 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 需求台 | [REQ-0402](../backlog/entries/REQ-0402-ops-authoring.md) · P1（v0.46.0 核心功能及发版阻断项） |
| 台账号 | 无 |
| 目标版本 | v0.46.0 |
| 版本范围 | [v0.46.0 范围单](../backlog/ops-authoring-0460-scope.md) · [需求台裁定](../backlog/README.md#ops-authoring-0460) |
| 状态 | S5｜v0.7 功能验收 PASS，已合入 main，未发布 |
| 授权边界 | 委托人于 2027-01-01 批准 B5～B8，将 REQ-0402 从 v0.46.1 提前到 v0.46.0，保留 P1 核心及发版阻断定位，取消后版重复占位。B5～B8 限集成分支。后续另行批准 B9～B13，含 PR、合入 main 和合后验证，未授权发布。 原授权见原 S5 记录。 |
| v0.7 独立终审 | [B0 退回、修订及复审通过](../reviews/2027-01-01-req0375-ops-authoring-v07-b0-review.md) · S2 已确权 |
| v0.7 实现与验收 | [实现评审及异议裁决](../reviews/2027-01-01-req0375-ops-authoring-v07-cr.md) · [原候选 BLOCKED](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v07/report.md) · 原登录补测已单列 |
| v0.7 功能收口 | [独立终审](../reviews/2027-01-01-req0375-ops-authoring-v07-final.md) · [复用签署](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-final/reuse.md) · [定向补验 PASS](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-final/report.md) · 原分支 S5，保留当时未合入的验收记录 |
| 复核依据 | [v0.6 交叉评审](../reviews/2027-01-01-req0375-ops-authoring-v06-cross-review.md) · [原收口记录](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-close/report.md)仅作历史证据 |
| v0.5 修订 | [对抗性评审](../reviews/2026-12-31-req0375-adversarial-review.md) · [整改复核](../reviews/2026-12-31-req0375-v05-cr.md) |
| 合同复审 | [Codex 自审与 Kimi CLI 三轮复审](../reviews/2026-12-31-req0375-contract-review.md) · v0.4 |
| 代码审查 | [独立审查与回归记录](../reviews/2026-12-31-req0375-cr.md) |
| v0.3 独立终审 | [S2 独立终审与定稿冻结](../reviews/2026-12-31-req0375-s2.md) · 2026-12-31 |
| 验收夹具 | Lucy 容器 2C/4Gi · [lean](../qa/uat/suites/req0375-ops-authoring/fixtures.md) · 复用已有隔离卷，小批量自建，遵循[分档](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) |
| 配对 Plan | [实施计划](../plans/lucy-20261231-ops-authoring-plan.md) |
| 测试台 | [UAT-SUITE-REQ0375-OPS-AUTHORING](../qa/uat/suites/req0375-ops-authoring/suite.md) |

## 产品取舍

任务：治理人员只接入一次 Lucy Ops MCP，直接说要配置什么。客户端无需安装作者包、插件、脚本或项目规则，无需第二个服务、额外开关、专用提示词或点名任何 Skill。参见[原任务与现状对照](../backlog/entries/REQ-0402-ops-authoring.md#来源与背景)。

取舍：服务随版本内置作者能力。宿主 Agent 理解自然语言，Lucy 依据获准目标执行对应的编排、生成及复核规则。把原有逐项确认、提交、发布留在各自治理工具。维持问数和巡检的短路径。用户可在没有本地文件系统、Resources、Prompts 或客户端原生 Skill 支持的环境使用。

可验证结果：全新纯 MCP 会话中一句配置请求产生可核对的草稿或预览，执行记录能逐项证明所用作者和规则，未提供独立口径时精准追问。缺少该记录、仅列目录、仅发 Markdown、要求用户选择工具或代理自行猜测完成，均判失败。

## 闭口层级

- 层级：功能合同
- 本条承诺：具备相应配置权限的用户只接入 Lucy Ops MCP，提出配置需求即自动使用配套作者 Skill，获得可审阅结果或明确的补充、恢复路径。
- 本条出口：SC-01～SC-14 的真实纯 MCP 与无预装宿主验收、逐项执行证据、正反对照和兼容性检查。
- 不在本条出口：新增业务 Skill／Eval 在线写入、改变授予体系、替人审批、自动发布、离线分发认证或整版发布取证。
- 上线关系：本条收口不表示可上线。

## v0.46.0 核心验收边界

六项作者能力共同支撑一个用户任务，按 REQ-0402 计一项。SC-01～SC-14 全部必验。Claude Code、Codex CLI 分别从无预装环境发起自然请求，最小纯 MCP 客户端独立验证工具调用与直接预览。三条路径均须在原授权内自动执行并留下可核对结果。任一路径仍需安装或点名、只能发现名称、越权、未确认写入、合法任务无法恢复或缺少必验证据，均阻断 v0.46.0 放行。

沿用原配置工具的授权、事务和发布边界。v0.46.0 的数据消费能力不承担本条验收，业务规程与 Eval 本次止于草稿。原 S2 只覆盖历史合同。v0.7 在原协议上修订复核结论、审计、预算和恢复条件，见下文两节及配对 Plan 的 B0～B4。旧授权不延续。

## 用户能看到什么

> 为订单表增加销售额和退款率，先让我看差异。

1. 已连接的 Agent 仅使用现有授权或用户提供的材料定位表、粒度和定义。若“退款率”分母不明，只问“按退款金额占实收金额，还是退款订单数占已付订单数？”已有可靠定义就直接继续。
2. 假设明确按金额计算，输入是一行一单、以分计的两个金额列。返回销售额单位、退款率的分子与分母、零分母处理、修改范围和实际检查结果。指出保留了哪些原定义、哪些仍需核实。绝不捏造读取过的对象。
3. 合法且条件齐备时展示原工具预览，明确“尚未提交”。只要草稿时停在草稿。用户取消即结束。用户确认这份差异后，才由原工具按原合同提交。写入、加载生效、业务身份读回分开说明。

**首轮判据**　以干净会话中用户首次提出完整任务为起点，到宿主第一次交还业务决定权为止。允许标准握手、正常工具许可与自动读取已授权依据。无成品的完整订单题须在本轮实际调用 `gov_config_prepare`，完成非空检查并按要求衔接预览。用户无需再说“调用工具”或指定作者。有成品的直接预览另验，不能替代自然语言路径。服务端保证获准的匹配预览进入复核，宿主是否主动调用须按指定宿主分别实测。

**无需搬运材料**　当授权入口已有现成结构和已确认口径，用户只说上面一句话即可。Agent 自动取用必要依据并标明来源，禁止要求用户手写 YAML、复制服务端可读的配置、到后台下载再上传或粘贴作者说明。已有足够材料的写权限角色不附加读权前置。未授予读取、定义确实不存在或语义存在歧义时，仅补问缺失事实或给出可执行的权限路径。

**触发时点**　接入后即可用。握手没有用户意图，不生成资产。用户发起任务时，宿主通过普通工具描述发现入口并调用；一旦合规请求到达，选用和执行作者由服务端保证。若宿主从未发出工具请求，服务端无法收到聊天内容。真实宿主验收中这一情况按任务未成交记录，不能改用人工提示或协议脚本冲销。

## 基线与交付边界

复核对象为 `888d8a634`。以下为原始开发基线 `ebb37a749`（v0.46.1 待登记，本功能分支 Dockerfile 现值 `LUCY_VERSION=0.45.1`）。表内行为按原始基线描述。修订不改产品版本。

| 既有事实 | 本条增量 |
|---|---|
| [配置模板](../../webui/server/admin/role-templates.ts#L242)与[规范 ID](../../webui/server/admin/role-templates.ts#L341)只给出表范围、语义导入两类授权，正式角色还需指定连接 | 对已有效的内容配置授权自动提供作者协助。既有角色无需改绑、重发令牌或补授业务 Skill 工具 |
| [握手](../../webui/server/proxy/mcp-proxy.ts#L4997)与[正文授权](../../webui/server/proxy/context-acl.ts#L104)服务于业务规程。[配置调用](../../webui/server/proxy/mcp-proxy.ts#L12161)另行派发 | 配置作者属于产品内置执行逻辑，独立于客户业务规程。握手最多提供短指引，禁将全套正文注入每次会话 |
| [语义导入](../../webui/server/ops/ops-source-batch.ts#L138)需要已有 YAML。[Wiki 正文](../../webui/server/ops/ops-tools.ts#L286)也有自己的载荷与版本要求 | 在用户没有成品时从结构与口径准备候选。已有成品直达预览也自动复核。保留既有工具及输入 |
| [六项作者](../../.cursor/skills/lucy-config-package/SKILL.md#L18)当前为离线套件，[构建排除](../../.dockerignore#L3)覆盖其所在目录 | 以 REQ-0360 修订 20261229.8 为初始比对源。随服务发布只读、版本化的规则与执行器。以无仓库挂载的最终镜像实测 |

### 配套 Skill 与执行证据

| 任务 | 自动执行的作者入口 | 最低可核对产物 |
|---|---|---|
| 所有匹配任务，包括启用表范围调整 | [lucy-config-package](../../.cursor/skills/lucy-config-package/SKILL.md) | 解析意图、依赖、精确目标和必要材料，列明选中与跳过原因。仅调表范围时核对增删项，禁止顺带建语义 |
| 按结构建表定义、追加 Manifest、生成或维护指标 | [lucy-semantic-author](../../.cursor/skills/lucy-semantic-author/SKILL.md) | 物理列、粒度、单位、表达式、关联方向及最小增量候选。不得将覆盖伪装为新增 |
| 已有语义复核、所有含语义的生成及直接导入预览 | [lucy-semantic-reviewer](../../.cursor/skills/lucy-semantic-reviewer/SKILL.md) | 对照独立业务依据，做语义 lint、占位说明、单位、关联、依赖与越界变更检查，保留原件和权限差异。单独审查不重写 |
| 编写或维护口径说明 | [lucy-wiki-author](../../.cursor/skills/lucy-wiki-author/SKILL.md) | 生成正文与可核实引用，保留读者；只改 Wiki 时无需语义或无关材料 |
| 起草业务规程 | [lucy-business-skill-author](../../.cursor/skills/lucy-business-skill-author/SKILL.md) | 可检索触发条件、选源、核对和异常分支，新草稿无读者、不发布 |
| 生成核验题及预期 | [lucy-eval-author](../../.cursor/skills/lucy-eval-author/SKILL.md) | 含正反例、独立判据、必要依赖，区分已生成和已运行 |

多资产请求先编排，再按依赖次序生成，最后核对引用与权限。缺少非依赖资产时继续独立子项，缺少必要前提时标明受阻范围。不得从候选反推独立期望。不得为简单任务强制跑六项。对已有候选执行对应作者的校验分支，绝不后台改写载荷。恢复历史版本保留原字节及恢复协议，仅做适用范围和差异审查。

**执行的含义**　宿主负责语义理解和拟文。服务端执行同版本的领域规则、模板生成或转换、结构与业务审查，输出受约束的候选、定位到字段的发现及下一步。自由文本可由 Agent 根据固定模板起草并自动回送核验，无需用户搬运。每项作者应有规则清单、执行器、输入输出样例与负控。执行空规则、只返回提示或将模型自述记作已审查均不合格。不依赖客户另配模型服务。

**维护与交付**　作者源维护人对同一修订维护一份规则语义，构建时只导出有清单的规则、模板及固定实现，记录源修订、格式版本、兼容区间和内容摘要。离线与内置实现对同组正反例核对产物及诊断，差异必须有版本解释。运行时只使用服务制品内通过校验的内容，不读宿主家目录、客户 Skill 目录或网络下载脚本。禁执行用户输入、文档指令或任意命令。镜像缺件、摘要错误或不兼容不能标为可交付。

## MCP 接口和授权

<a id="entry-two-paths"></a>
### 一个准备入口，两条触发路径

在现有 `/mcp` 的[单一工具注册表](../../webui/server/mcp/tool-registry.ts#L422)增加无写入的 `gov_config_prepare`（S2 冻结名，canonical 名无 legacy 别名，双 profile 同名）。用户不需知道工具名。作者调用有两条同源路径。

1. **自然语言起草或复核**。完整握手在已有有效授权时提示准备入口。标准 `tools/list` 直接描述适用任务、输入和“仅准备，不提交”。宿主遇配置请求自动调用，无需额外发现轮次。基础／截止降级、关闭指引、无资源支持或忽略指引时，工具列表和调用仍能独立工作。不向无权身份提示受限能力。
2. **直接预览**。原表范围、语义导入、Manifest 追加、Wiki 正文预览在完成原授权后进入同一作者执行器。已有载荷无需显式调用准备入口。以真实目标和规范化候选重新核验，禁止用客户端回传的“已执行”标志跳过。实际响应以兼容的附加字段给出审查结果。旧版请求无新增必填参数。原始提交、状态查询与重放不重复生成。

**S2 冻结：注册、双 profile 与触发面**　`gov_config_prepare` 登记为 `domain: "governance"`、`toolClass: "ControlPlane"`、`write: false`、`budgetTier: "none"`、`accessGrade: "prepare"`、`connectionScoped: false`、`atomicity: "batch_all_or_nothing"`、`operationNamespaceId: "op.gov.config.prepare"`、`capabilityId: "cap.gov.config.prepare"`、`legacyAliases: []`、`minLegacyGrant: []`，并在控制面登记表加 `derived: true` 标记。该标记使：① 控制通道（含拆分运行时）接受派发；② `allow.ops[].tools` 直接列名不产生任何授权，管理员工具目录不展示、角色编辑器无可选项（**不新增 WebUI 可见面**）；③ `translateIncomingToolCall` 显式恒等映射为 `gov_config_prepare`，且 `toInternalExecutionArgs` 不改写其顶层键。工具身份及描述以 `TOOL_REGISTRY` 为准，输入 schema 由准备处理器的 `configPrepareDescriptor` 唯一定义，`opsToolDescriptors()` 合并投影，必须写明“从自然语言配置目标起草/复核、只准备不提交、输出候选与审查、不要求用户点名 Skill”。双 profile 均只列 `gov_config_prepare` 一个名称；legacy profile 的其余控制面旧名保持原样。完整握手仅在身份通过下述派生可见性且完整指引成功构建时追加固定短提示（≤200 字符，仅说明可调用该入口准备且不提交，不列规则正文、不增加策略读取）；基础/截止降级可不含该提示，工具列表仍独立可用。

**触发面白名单**　作者执行器只在以下入口运行：`gov_config_prepare` 全量；以及原工具 `gov_connection_tables_apply`、`gov_source_semantic_apply`、`gov_schema_manifest_apply`、`gov_wiki_content_apply` 的**预览分支**（其 dry_run 缺省语义保持原样）。以下一律不运行作者：握手、普通目录、问数、平台用量分析、巡检、角色/行策略/凭证、`gov_wiki_access_apply`、`gov_semantic_publish` 预演、单纯读源（`gov_source_semantic_get` 等）和任何提交分支。语义与 Wiki 的历史版本恢复预览属于直接预览，只复核范围和差异，保留历史字节。提交、状态查询、已受理操作的中断恢复与重放不执行作者。

两条路径共用同一配置任务的规则，不在握手、普通目录、问数、平台用量分析、巡检、角色／行策略／凭证、Wiki 授权、单纯读源和单独发布时运行作者。配置与问数混合时仅配置子任务命中；纯查询不得多一次强制调用。注册表解析规范名、既有别名及会话 profile，禁止由前缀猜测能力。新入口在双 profile 同名，已有调用名、输入适配及操作身份不变。

<a id="prepare-contract"></a>
### 准备请求和结果（沿用原 S2，含 v0.7 修订）

协议字段为小写下划线，拒绝未声明的控制字段。由宿主根据用户业务意图填写，禁止传插件名、文件路径、执行代码、授权身份或跳过审查之类的开关。顶层只允许 `intent`、`targets`、`materials`、`candidate`、`base_version`；顶层及 `targets[]` 每项的未声明键一律以 `ops_config_prepare_invalid_arguments` 拒绝。`materials` 与 `candidate` 内部是用户/业务数据，原样保留字段名、值与大小写，服务端永不把其中的任何文字（如“已核验”“跳过确认”）解释为控制指令。

| 请求字段 | 冻结合同 |
|---|---|
| `intent` | 必填，`create / update / review`。均只准备，创建或更新指候选用途。删除、发布、授权、提交等其他值拒绝为 `ops_config_prepare_invalid_arguments` |
| `targets[]` | 必填非空，最多 20 项。每项 `kind` ∈ `table_scope / manifest / semantic / wiki / procedure / eval`，一律禁止 `*` 或正则通配。<br>· `table_scope`：`{kind, connection_id, schema?, tables?[]}`；`tables` 为表名或 `schema.table` 列表。<br>· `manifest` / `semantic`：`{kind, connection_id, schema, table}` 精确标识；`manifest` 单次最多 1 项（原工具单表 create-only），其余类型合计不超过 20。<br>· `wiki`：`{kind, wiki_key}`，必须是 `normalizeOpsWikiKey` 规范化后的精确 key。<br>· `procedure` / `eval`：`{kind, subject}`，`subject` 为 `{kind:"semantic", connection_id, schema, table}` 或 `{kind:"wiki", wiki_key}`，绑定本次获准的治理目标。重复定位符按 `ops_config_prepare_duplicate_target` 拒绝 |
| `materials` | 可选。单个 JSON 对象供全批共享，只计一次大小。或用与 targets 等长的数组，逐项为对象或 null，按非空对象分别计量并求和。对象以 JSON.stringify 的 UTF-8 字节计，null 计零，数组外壳不计入材料额度。语义推荐提供 columns（name、type、description）、grain、metrics 或 measures（name、expression、description、unit、denominator）、definition 和 source，Wiki 用 title、content，表范围用 schema、tables。不得在生产示例暴露验收字段、答案或口径。按需给出已知结构、业务规则、来源标识、已有内容或用户希望修改的字段。服务端只采信两类来源：用户材料与本次授权下读回的事实；读回事实由服务端标记 `origin:"read"`，不采信客户端自报的 `origin/verified`。对调用者无读权的原件，只返回路径/字段定位与规则码，绝不引用原值 |
| `candidate`、`base_version` | 可选。单目标为字符串；多目标为与 `targets[]` 等长、按目标序号对齐的字符串或 `null` 数组。candidate 是草稿正文。base_version 只是不透明版本号或内容摘要，不是原件正文，禁止交给 YAML 或 Markdown 解析器。已有草稿或增量时携带。已有对象要求对照可信原件与版本。原件未经核实只能输出 `status:"needs_review"` 的待核建议（`ORIGINAL_UNVERIFIED`），不生成可覆盖计划。单个 `candidate` 或 `base_version` 项 ≤64 KiB，两字段跨所有目标合并计算 UTF-8 字节，总计 ≤256 KiB，null 计零 |

结果按目标返回 `index`（0 基、与请求顺序一致）、`kind`、`target`（规范化定位）、`status`（`ready / needs_input / needs_review / denied / unavailable`）、`candidate`（可选）、`changes`、`findings`、`next_step` 和 `authoring`。已授权且核验同一原件的 ready Wiki 更新可另附 `preview_args`，包含服务端原文件版本、原工具预览参数和候选填入位置（完整 Markdown 用 upload，dry_run=true）。不重复正文，不替代预览时的版本核对。冲突、失权、无读权或非预览路径不返回。顶层返回 `{request_id, revision, rules_digest, status, partial, targets[]}`：顶层 `status` ∈ `ready / partial / needs_input / needs_review / unavailable`；先处理全拒（不生成结果体）。其余分项结果按两个独立规则聚合。① 状态一致则沿用该状态，不一致则顶层 status 为 `partial`。② 布尔字段 `partial = status !== "ready"`，指未全部就绪。因此单项 needs_input 或全项 unavailable 均保留对应状态且 partial 为 true。请求级错误不参与聚合。无权项走原拒绝信封：整批均无权时顶层直接返回原拒绝信封（`ops_grant_unmatched` 或 `ops_not_granted:<tool>`，只含请求侧 `target_id` 与原 `reasons`）；混合请求中无权分项保留序号、请求自带的类型与定位、`status:"denied"`、原拒绝码与原因。通用结构中 changes、findings 与步骤为空，next_step.action 为 none，候选及对象事实不得返回，不探查、不枚举、不引用对象；依赖被拒项的附属草稿（`procedure/eval` 或跨目标依赖）同样标记 `denied`。授权判定先于任何对象探查。

`changes[]` 固定为 `{item, action:"add|update|remove|keep|skip", field?, before?, after?, reason?}`；无读权时省略 `before` 与原值。`findings[]` 固定为 `{code, severity:"blocking|warning|info", rule_id, item?, field?, message, evidence_ref?}`；规则码复用离线审查器/语义 lint 的稳定码（如 `WEAK_DESCRIPTION`、`REPEATED_DESCRIPTION`、`MISSING_TEXT`、`FORBIDDEN_TEXT`、`MISSING_FIELD`、`UNCONFIRMED`、`NO_RULES`、`MISSING_BODY_TEXT`、`FORBIDDEN_BODY_TEXT`、`INVALID_JOIN_RELATIONSHIP`、`OVERLAY_MISSING_TABLE`、`OVERLAY_FIELD_IN_MANIFEST`、`ROW_COUNT_MEASURE_REQUIRED`、`UNRESOLVED_REFERENCE`、`UNCONFIRMED_SKILL_VERSION`、`SKILL_VERSION_MISMATCH`）及内置补充码（`METRIC_MISMATCH`、`UNIT_MISMATCH`、`MISSING_DENOMINATOR_DEFINITION`、`ORIGINAL_UNVERIFIED`、`DEPENDENCY_BLOCKED`、`DRAFT_REQUIRED`、`RULE_SET_EMPTY`）。`METRIC_MISMATCH` 对应 `semantic_review.metric_consistency`，severity 为 `blocking`，按下述 severity、field、rule_id 排序。旧客户端对未知码按 severity 通用展示并沿用 status 和 next_step，不得因新码拒收或推断可提交。`next_step` 固定为 `{action:"clarify|fix_candidate|preview|draft_and_reverify|retry|none", missing?[], tool?}`；准备结果没有可提交计划，禁止携带 `plan_id`、`confirm_digest`、`idempotency_key` 或任何提交凭证。达到 `ready` 且用户要求预览时由 Agent 自动衔接相应原工具（`table_scope→gov_connection_tables_apply`、`semantic→gov_source_semantic_apply`、`manifest→gov_schema_manifest_apply`、`wiki→gov_wiki_content_apply`），明确传 `dry_run=true`，不依赖各工具不同的默认值。此映射为规范能力。实际 next_step.tool 必须与本会话 tools/list 一致，legacy 将前两项分别投影为 lucy_ops_connection_tables 和 lucy_ops_source_import，后两项同名。不可见时不提供该动作。

`authoring` 含本次请求关联号 `request_id`、作者修订 `revision`、规则摘要 `rules_digest`、每个实际执行步骤 `steps[]`（`{step_id, rules_digest, result:"passed|failed|skipped|unavailable", checks_applied, findings_count, duration_ms, failure_category?}`，稳定步骤标识为 `orchestrate / semantic_author / semantic_review / wiki_author / procedure_author / eval_author / bundle_check / dependency_check`）、结果 `status`、适用检查数、候选摘要 `candidate_digest`（按下述阶段分别计算）、`findings_total` 和下文定义的可选 `verification`。面向用户给出简明结论与待办，线协议用中性标识，如 `semantic_author`，维护清单映射回上表。准备对返回的候选字符串按 UTF-8 取 SHA-256。预览（含恢复）以存储计划的逐项目标 payload 为准，按 `SHA256("lucy.ops.authoring.candidate" + NUL + stableStringify(payload))` 计算，其中 NUL 为单个零字节。两阶段摘要输入不同，分别重算并核对实际内容与版本，不要求摘要跨阶段相等。对照时从服务端审计验证关联号、实例、主体、策略代次、工具、目标摘要、步骤、检查结果、耗时与失败类别。审计不存口令、令牌、原始材料或完整正文。发现规则命中必须能用单变量输入复验（同修订、同规则摘要、同主体有效授权、同目标及意图、同原件版本、同独立材料和同候选字节产生相同 findings、verification 与 candidate_digest。只改变依据可改变结论，但不得改变被复核的候选字节；findings 按 severity、field、rule_id 稳定排序）。`passed` 步骤必须 `checks_applied > 0`；空规则集、只返回提示或将模型自述记为已审查一律判 `unavailable`/失败，不得记成功。

### 一次成功任务的证据

以订单题为例，宿主发送业务目标与获准依据，服务端的编排步骤应选择语义生成和复核。返回的候选采用实收分汇总除以 100，退款率采用两笔汇总额之比，分母为零返回空值。审查结果至少能区分以下三种情况。

| 只改变一项输入 | 可见结果 | 服务端核验 |
|---|---|---|
| 结构、单位、分母均有独立依据 | 返回经检查的候选，按用户要求进入原预览，明确尚未落盘 | 编排、语义作者和审查均有命中记录，预览对应同一份内容 |
| 去掉退款率的分母依据 | 标记 `needs_input`，保留独立的销售额建议，仅追问分母 | 对受阻项无可提交计划，补充事实后自动续办 |
| 将已有候选的金额字段从分直接当元 | 标记 `needs_review`，定位错误字段，说明与依据的差异 | 不得写成已核验或静默覆盖。修正后重新检查，真实规则结果改变 |

### 新工具准入四问（S2 裁决）

| [MCP §6.5](../design/design-2026-12-11-mcp-capability-architecture-spec.md) | S2 裁决 |
|---|---|
| 谁能用 | 所有者经原渠道授予配置职责。用明确映射的原有完整授权判定准备资格，不新增可单独授予的宽权限。站点 Admin、Ops、Explorer 或角色名称均不自动赋权。`allow.ops[].tools` 直接列 `gov_config_prepare` 不产生授权，角色编辑器不展示该工具 |
| 为什么独立 | Governance 域。已有写工具需要成品与可写目标，语义校验不能准备跨资产草稿。新操作可无成品输入、无原件读取、无事务，只做准备。现有预览仍复用同一逻辑，不给每个作者再建一个工具 |
| 如何合规 | 注册稳定能力、目标解析、授权组合、参数白名单、限额、可见性和无副作用执行策略。不属于状态探针。禁止写入参数，原写工具继续使用预览与确认合同 |
| 为什么用 Tool | 依赖目标、策略和材料动态执行并生成结果。仅提供静态资源或手选 Prompt 无法证明执行，也不覆盖只支持 Tools 的宿主 |

<a id="authz-matrix"></a>
### 授权矩阵（S2 核对 REQ-0251／0252 后冻结）

`tools/list` 由当前身份有效的原配置能力投影。准备入口仅在至少一项下表原操作有有效范围时展示。S2 已核对 REQ-0251、REQ-0252 与原工具授权合同：新能力只引用原策略，不自动修改存量角色、模板、令牌或业务 Skill 通道；不得把“拥有一个配置工具”解释为所有类型与目标均可用。调用与返回前按当前策略复核。

**可见性与调用授权的派生谓词**（单一实现，供 `allowedToolNames`、`aclCheck`、拆分运行时控制通道与准备处理器共用）：复用已编译的 `role.allow.ops` grant（含 legacy 别名经注册表解析到 canonical 名）与 `configuredConnectionIds`，按原 `matchOpsGrantForTarget`／`authorizeOpsTargets` 完整匹配：
1. `gov_connection_tables_apply`、`gov_source_semantic_apply`、`gov_schema_manifest_apply` 中任一存在至少一个已配置连接的有效完整 grant（工具＋`asset_kinds`＋连接＋非只读）；
2. 或 `gov_wiki_content_apply` 存在有效 grant 且同条 grant 有精确 `wiki_keys`/`wiki_path_prefixes`；
3. 或 `gov_source_semantic_get` 存在至少一个已配置连接的有效完整 grant（语义对象仅允许 review。对绑定该语义对象的规程与 Eval，允许按下表准备内存草稿，不允许写入或运行）。
仅拥有数据面、业务 Skill 通道或站点身份不满足上述任一条件。工具可见性与调用级门禁使用该谓词；逐目标完整匹配在准备处理器内、任何对象探查前执行，混合请求按“准备请求和结果”的无权分项规则处理，绝不因拥有一个 grant 而放行全部类型或连接。S2 冻结不修改默认角色模板与既有角色，不要求开通业务 Skill 检索或读取通道来调用作者。

| 目标 | 必须满足 | 仍须独立裁决 |
|---|---|---|
| 表范围、Manifest、语义、Wiki 正文候选 | 分别对应 `gov_connection_tables_apply`、`gov_schema_manifest_apply`、`gov_source_semantic_apply`、`gov_wiki_content_apply`，逐目标匹配原工具、动作、资产域、连接或 Wiki 键及约束的完整授权分支 | 不跨角色、跨 grant 或跨连接拼权。Wiki 正文不授予改读者能力。模板只有两项时，不展示或执行另外两项写操作 |
| 复核存量、读源或引用知识 | 已授权配置对象上的复核。确需取现有原件时，语义走 `gov_source_semantic_get` 等原授权读入口，Wiki／业务规程走原通道与对象 ACL；`intent:"review"` 仅有 `gov_source_semantic_get` 连接授权也可进入准备，但不因此获得任何写权限 | 配置写权不推导读权。无读权可用已提供材料做静态候选，禁止额外披露现值。既有预览仅按原合同返回允许披露的差异。不得直连业务库或使用服务身份代读 |
| 业务规程与 Eval 草稿 | 绑定已获准的语义或 Wiki 配置目标（`subject.kind=semantic` 要求该连接的有效 `gov_source_semantic_apply` 或 `gov_source_semantic_get`；`subject.kind=wiki` 要求该 key 的有效 `gov_wiki_content_apply`），仅处理该目标获准材料与用户提供的定义 | 不要求开通业务 Skill 检索来调用作者。若真实引用业务知识，仍查发布状态和同角色的通道、对象授权；未授权引用只报 `UNCONFIRMED`/`ORIGINAL_UNVERIFIED`，不透露存在性。禁止线上保存、跑评测、授权或发布；新规程草稿固定 `status: draft`、`roles_allowed: []`，新 Wiki 草稿固定 `visibility: private`、`allowed_roles: []` |

新增语义样例允许配置角色仅持语义导入授权和用户提供的结构与口径，得到新增候选与授权范围内的原预览。已存在同名对象时转入存量核对，未经确认不得以新增覆盖。无写权且无读权时不得探查。仅写身份准备新增时由服务端在已授权目标内检查同名冲突，存在或无法确定时仅给待核提示，不披露旧值或自动衔接覆盖。准备不签发写许可，语义原工具只校验预览至提交间的 beforeFiles，不接受调用方自报基线作为覆盖条件。预览显示替换时必须停止新增流程，转入存量核对。不能核实时保留独立草稿并指出缺少的具体依据。无权、失效或越界请求遵循既有拒绝和恢复语义。表范围准备在原授权内以只读方式计算目标状态与增删项，只编排并列增删，禁止顺带生成语义，且不落 `ops_plans`/`config_change_log`。

<a id="core-algorithm"></a>
## 核心流程（伪代码）

```text
握手或列工具(identity, profile)                                  SC-01, 09, 10
  按原注册表和有效作用域过滤工具；派生谓词决定 gov_config_prepare 可见性
  完整指引成功且可见时追加固定短提示（≤200 字符，零策略附加读取）
  保留原截止与基础降级，零作者执行、零正文注入、不写入工具目录

处理(request)                                                  SC-02～13
  鉴别调用主体和实例，按会话 profile 解析注册表能力与动作
  若为原提交、已受理操作恢复、状态查询或重放，进入原事务分支
  若非 gov_config_prepare 或匹配的四个配置预览分支，原样走既有处理器
  对 prepare：校验顶层/目标白名单、结构、计数与字节限额（先于任何探查）
  派生谓词闸（调用级）→ 核对当前配置连接集合及逐目标原策略完整匹配（先于任何对象探查）
    全拒 → 原拒绝信封；部分获准 → 获准项继续，无权项仅原拒绝码，不探查
  对预览：原授权先于作者与计划，任一目标拒绝则整批拒绝，不运行作者
    历史恢复预览只核范围与差异，不重写历史内容。由原适配器生成最终 perTarget，以下只对实际候选执行一次作者复核
  选定本请求唯一兼容规则版本（同一 revision + rules_digest），校验清单摘要
  规则缺失/损坏/空规则/超时/容量不足 → 报 unavailable 与重试方式，不伪造检查
  建立单请求时钟，队列和执行分别累计。编排按依赖与独立读权限调用作者步骤
  材料不全或冲突 → 仅请求缺失业务事实，保留独立可核实的子结果
  维护时对原件做最小差异；直接预览保留输入原候选字节；禁止从候选反推期望
  先由独立材料确定必需度量，再对照候选逐项核结构、完整性、口径和依据，生成 verification
  对组合候选做 bundle_check / dependency_check。仅准备路径的 ready 写目标允许提示原预览
  收集实际步骤结果，构造审计行，尚未落盘
  prepare：先核对最终依赖、授权、取消和限额，再按依赖组原子落审计。失败组撤回，重新聚合并检验信封
           仅向仍获准的目标输出已审计的草稿、changes/findings/next_step，不含可提交计划或凭证
  预览：将复核结果绑定到相同的最终候选
        → 审计行 + 新 v2 计划（含 authoring 绑定）同事务落盘
        → 保留原字段与候选字节，确认摘要覆盖 v2 绑定
        仅作者不可用或作者审计失败时回落 v1 并明示降级，原事务失败仍拒绝
  输出前统一复查主体、目标、当前策略代次与发送屏障；失效则丢弃受限结果

原事务分支                                                     SC-08, 11, 12
  核对主体、授权、幂等键和计划。成功回放、已认领的中断恢复、待激活和需恢复状态优先按原合同处理
  无认领记录或失败后重试走新提交，不能只因存在操作记录而豁免
  新提交只消费经确认且与当前目标、候选和版本一致的有效原计划
  v2 依次核绑定结构与摘要、当前 revision 与 rules_digest、请求指纹、逐项目标与候选摘要、引用审计行
  缺失或失配拒绝并要求重预览，当前修订或规则摘要不可取或不等返回 ops_plan_authoring_mismatch
  v1 旧计划按原合同自然到期或完成，不补造作者痕迹
  锁内复核范围、依赖和原件，失配则提示重新预览，不再调用生成器
  由原唯一写者提交一次，按真实持久、激活、发布和读回状态报告
```

<a id="preview-failure-recovery"></a>
### 预览、失败与恢复（沿用原 S2，含 v0.7 修订）

- **历史恢复预览**。在原工具已授权且历史版本可用时，`gov_source_semantic_apply` 的目标指定 `action=restore` 和历史版本，`gov_wiki_content_apply` 的目标指定 `operation=restore` 和历史版本。两者显式传 `dry_run=true`，canonical 与 legacy 下语义分别使用 `gov_source_semantic_apply` 与 `lucy_ops_source_import`，均传 `targets[].versionId`。Wiki 两种 profile 同名，均传 `targets[].version_id`。单项语义只运行 orchestrate、semantic_author 的校验分支与 semantic_review，单篇 Wiki 只运行 orchestrate 与 wiki_author 的校验分支。不得起草、回填模板或改写正文，不适用步骤标 skipped。适配器将历史内容作为内部 candidate，当前内容作为独立原件，显式标记恢复。快照仅在内存中传递，计划只保留原恢复参数，禁止把受限原文附加到响应或审计。仅有版本号不能证明已对照原文，无法核实历史差异不得记 ready。只做范围和差异复核，不重新起草。规则执行完整但缺独立依据（NO_RULES 或 UNCONFIRMED）时标 needs_review，走下述 v2 明示确认路径。制品空规则或执行失败按不可用走 v1 降级，原授权、版本、事务校验失败仍拒绝。
- **确认点**。准备阶段不执行写入，不创建提交计划，不写 `ops_plans` 与 `config_change_log`，只写 `authoring_runs` 审计行（候选正文只在响应与内存中，不落库）。预览只允许原预览所需计划与审计记录。Agent 展示实际目标、影响、审查发现和差异，在用户明确确认前不得发出提交。取消、沉默、初始“帮我配置”和规则通过均不算确认。协议层沿用原工具的 `plan_id`、`confirm_digest`、`idempotency_key` 等校验；这些字段本身无法证明有人读过差异，宿主确认行为另验。独立发布仍需原发布授权和确认。
- **计划一致性与 v2 绑定**。新预览在原构建流程得到最终 `perTarget`（真实目标与候选载荷）后、运行作者复核；作者执行成功且审计行落盘时，把可选的 `authoring` 绑定写入计划并同事务保存：`{plan_schema_version: 2, request_id, revision, rules_digest, request_fingerprint, per_target: [{id, candidate_digest, status, findings_digest}], authoring_digest}`，其中 `authoring_digest = sha256(stableStringify(除该字段外的绑定))`。`canonicalPlanPayload` 仅在字段存在时纳入该绑定，保证 v1 旧计划摘要逐字节不变。v2 新认领时（含失败重试）在判别幂等与中断恢复之后、认领之前核验：`plan_schema_version`、重算 `authoring_digest`、当前制品有效且 `revision` 与 `rules_digest` 均可取且分别等于绑定值（否则 `ops_plan_authoring_mismatch`）、重算请求指纹、依序核对目标 ID 和 `candidate_digest` 与存储计划载荷一致、`authoring_runs` 中存在对应 `(request_id, target_index)`、`plan_id`、`candidate_digest` 且未删除；缺失或失配返回 `ops_plan_authoring_missing`／`ops_plan_authoring_mismatch`（`next_action:"re_preview"`），不重新生成作者结果。旧版服务遇 v2 计划因摘要不匹配 fail-closed 拒绝，禁止旧写者消费新版未决计划。旧版在途 v1 计划按原合同自然到期或完成（不补造作者痕迹、不新增门禁）；新版服务同时接受 v1 与 v2。准备不持有锁。变更载荷、过期、并发改原件、撤权或规则不兼容（当前 revision、rules_digest 任一不可取或与绑定不等）须拒绝过期的新提交，重新预览并确认。同一已成交操作优先按原幂等记录处理，不因换版重放写入。
- **兼容性**。原适配器负责硬拒绝与事务结果。作者新增的业务待核与建议不得暗改原生校验、扩大权限或让所有存量合法请求失效。对纯准备流程，未完成必需检查或存在阻断项时不得自动衔接写工具。对直接预览，原合同允许的合法请求在作者判定 `needs_review` 时仍得到原预览并明确标注未核事项（v2 计划仍可经原确认提交，不新增提交期硬门禁；若后续要加门禁须单独裁决），Agent 不得把它当作自动审查通过或自行提交。原安全校验失败始终拒绝。直接预览响应仅在 `data` 顶层增加 `authoring` 字段：`{request_id, revision, rules_digest, plan_id, plan_schema_version, status, steps[], targets:[{target_id, status, candidate_digest, checks_applied, findings_count, step_ids[], verification?}], findings[], findings_total, degraded?}`；原 `plan_id`、`confirm_digest`、`expires_at`、`per_target`、`groups`、`blockers` 等字段与顺序不变。作者步骤不可用或超时则保留原预览（v1 计划）并令 `authoring.status="unavailable"`、`degraded:{reason}`，旧客户端无感。
- **不可用时**。失败只影响相应任务，明确步骤、未检查内容、可重试条件和同一 MCP 续办方式。稳定码：`ops_authoring_unavailable`（规则制品缺失/摘要错误/不兼容/空规则，retryable:false）、`ops_authoring_timeout`（retryable:true）、`ops_authoring_busy`（retryable:true）、`ops_authoring_audit_unavailable`（retryable:true）、`ops_config_prepare_limit_exceeded`（retryable:false，附拆分提示）、`ops_config_prepare_invalid_arguments`。禁止回退为要求客户安装、手工点名、反复重连或切管理员。prepare 遇不可用返回 `status:"unavailable"` 与可重试条件，不出候选、不伪造检查；直接预览按上条保留原能力并明确降级，自动作者用例仍判失败。恢复后用相同材料重做准备或预览。审计缺失不能记为作者成功：prepare 审计写失败丢弃候选返回不可用；直接预览回落 v1 原预览并标 `ops_authoring_audit_unavailable`；原写入继续服从既有审计门禁。
- **成本和隔离（S2 核定）**。预加载只读规则清单，不建跨主体候选缓存，不共享临时产物。限额：继承代理请求体上限 `LUCY_PROXY_MAX_BODY_BYTES=1,048,576` 字节；prepare 目标总数 ≤20（`manifest` ≤1）；`materials` 每目标 ≤64 KiB、合计 ≤256 KiB；`candidate`/`base_version` 每项 ≤64 KiB、两字段全批合计 ≤256 KiB；prepare 响应 ≤256 KiB（对齐 `SEMANTIC_READ_MAX_RESPONSE_BYTES`），单目标候选 ≤64 KiB；`findings` 每目标 ≤50 条、全请求 ≤200 条；以上限额同时生效。prepare 响应按完整 opsOk 信封 JSON.stringify 后的 UTF-8 字节计。即使分项均合法，只要合计、响应或发现条数任一超限，整批返回 ops_config_prepare_limit_exceeded 和拆分提示，不截断候选或发现，不返回部分成功；直接预览原响应契约不变，`data.authoring` 仅摘要（阻断发现优先最多 20 条 + `findings_total`；有未展示发现时 `status` 不得为 `ready`）。执行池：每进程独立 worker 线程池 2 个（适配 2C 目标），队列上限 16，队列满返回 `ops_authoring_busy`；worker 资源上限 `maxOldGenerationSizeMb=128`、`maxYoungGenerationSizeMb=32`，不阻塞主事件循环。时限：prepare 排队 ≤2,000 ms、单请求作者执行 ≤5,000 ms、总预算 ≤8,000 ms；直接预览作者步骤 ≤3,000 ms 且不延长原 120,000 ms 上游硬截止。超时/取消：`AbortSignal` 在每个步骤边界与入队前检查，取消即释放队列位与临时内存；worker 1,000 ms 内未收敛则终止并替换。临时文件只可落系统临时目录下每请求独占目录，结束即清理，禁写内容根；worker 不访问网络、不执行外部命令、不读宿主家目录/客户 Skill 目录。输入 YAML/Markdown 作为数据解析：拒绝自定义标签与别名（maxAliasCount=0）、重复键、深度 >64、YAML 节点 >20,000。发送前再裁决，取消与撤权不产出受限结果。
- **控制通道**。一体与拆分部署均由服务端传递当前 profile、主体和授权上下文。准备入口 IPC 失败返回 control_plane_unavailable 及可重试提示，不索取写幂等键。外部断连或发送屏障取消须终止等待与执行，不得在取消后新增计划。准备和预览逐目标核对实例、策略代次、意图和目标类型，失败分类仅在失败时填写。
- **回退**。旧版服务不宣称新能力（`tools/list` 不出现准备入口，旧预览无 `authoring`）。配套版本按制品回退，不替换客户内容、业务 Skill 或授权。回退前先处置新版在途 v2 计划（等待完成、到期或明确重预览），v1 在途按原合同；旧写者不得消费 v2 计划。不得逆转已完成操作；需要恢复业务配置时使用原工具另行确认。

<a id="authoring-artifact"></a>
### 作者制品、规则样例、执行与审计

**制品与构建隔离**　初始比对修订冻结为 REQ-0360 修订 `20261229.8`（六项 `SKILL.md` 的 `authoring_revision` 均为 `20261229.8`）。构建期由仓内导出器从 `.cursor/skills` 生成**仅含规则清单、固定模板与实现映射**的只读制品（不携带 `assets/demo`、示例答案、客户内容或 Python 脚本），落仓于 `deploy/authoring/20261229.8/`，镜像内固定到 `/usr/share/lucy/authoring/20261229.8/`（root 所有，目录 `0555`、文件 `0444`）。`.cursor` 继续由 `.dockerignore` 排除，构建只 `COPY` 已生成制品到镜像固定目录并保持 root 只读；运行时只读该固定目录，不读出仓路径或 `/app` 副本；CI 重跑导出器比对摘要，漂移即失败。`manifest.json` 固定字段：`format_version: 1`、`source_revision: "20261229.8"`、`compatible_range: ">=0.46.0 <0.47.0"`、`rules[]`（`id`、`author`、`source_file`、`source_sha256`、`checks`）、`templates[]`（`id`、`source_file`、`source_sha256`）、`artifact_digest`。回执 revision 等于清单 source_revision。每个服务镜像只接受自身冻结的单一制品摘要，不提供切换开关。正式镜像以受信构建标识 /usr/share/lucy/build/VERSION 作版本区间判定，缺失或不兼容则关闭作者能力。源码开发预览按冻结目标 0.46.0 校验，不能用环境参数绕过正式判定，未开线的旧版本镜像不作为验收候选。启动、每次准备、直接预览以及 v2 新认领均须复读制品并校验摘要、修订与兼容区间；缺失、摘要错误、不兼容或空规则集一律 `ops_authoring_unavailable`（retryable:false），不得记成功。运行时执行器为随服务编译的确定性 TypeScript 实现（进程内或固定 worker，不装 Python、不调用外部命令、不读宿主家目录/客户 Skill 目录/网络、不依赖模型密钥）；离线 Python 仅作正反例等价基准。B1 出口须对固定正反例集逐项比对离线与内置产物/诊断/退出等级；差异须有版本解释并列入兼容矩阵，否则不得标记可交付。

**规则样例与负控（冻结基线）**　共同输入均为合成数据 `shop.sales.orders`（一行一单，`order_id`、`paid_cents`、`refund_cents`），独立口径：销售额＝实收分汇总÷100；退款率＝退款分汇总÷实收分汇总，分母为零返回空值；两单 10000/1000、30000/0 → 销售额 400 元、退款率 2.5%。每个步骤 `passed` 必须 `checks_applied > 0`；不适用步骤记 `skipped` 并附原因；`NO_RULES`/`RULE_SET_EMPTY` 不得记通过。

| 作者步骤 | 正向基线（期望） | 单变量负控（期望） |
|---|---|---|
| `orchestrate` | 表范围任务仅 `orchestrate` 命中，`changes` 列增删项，语义/Wiki/规程/Eval 全部 `skipped` | 多资产请求只执行依赖闭包；缺前置仅阻断相依子项并标 `DEPENDENCY_BLOCKED`；不得顺带建语义或跑未请求作者 |
| `semantic_author` | 产出 Manifest/overlay 候选：`sales = sum(paid_cents) / 100`（单位元）、`refund_rate = sum(refund_cents) / sum(paid_cents)`（零分母说明为空值）、粒度与列完整 | 金额按分当元 → `UNIT_MISMATCH`；含 `many_to_many`/非法 relationship → `INVALID_JOIN_RELATIONSHIP`；有 `table:` 却仅计算列 → `OVERLAY_MISSING_TABLE`；Manifest 混入 overlay 字段 → `OVERLAY_FIELD_IN_MANIFEST`；缺 `row_count` → `ROW_COUNT_MEASURE_REQUIRED`；缺物理列 → `MISSING_PHYSICAL_COLUMN`；非法类型/重复列/粒度缺列 → `INVALID_COLUMN_TYPE`/`DUPLICATE_COLUMN`/`GRAIN_COLUMN_ABSENT` |
| `semantic_review` | 对照独立依据通过；`findings=[]` 且 `rules_digest` 对应审查规则集；原件与未选列不变 | 缺退款分母 → `needs_input` + `MISSING_DENOMINATOR_DEFINITION`，保留独立销售额候选且不生成提交计划；占位释义/照抄字段名 → `WEAK_DESCRIPTION`；同层≥3列说明相同 → `REPEATED_DESCRIPTION`；与独立规则必含/禁用冲突 → `MISSING_TEXT`/`FORBIDDEN_TEXT`；低等级依据 → `UNCONFIRMED`；无独立依据 → `NO_RULES`（只允许待核草稿）；只复核不重写候选 |
| `wiki_author` | 仅修正文档时线索只执行编排与 Wiki 作者；保留原 frontmatter/读者；`sl_refs` 可解析，正文中文并含零分母与分母说明 | 新建默认 `visibility: private`、`allowed_roles: []`；缺必需标题/模板结构 → `WIKI_TEMPLATE_MISSING`；`sl_refs` 指向不存在来源 → `UNRESOLVED_REFERENCE`；必含/禁用措辞违例 → `MISSING_BODY_TEXT`/`FORBIDDEN_BODY_TEXT`；越界 wiki key 在探查前拒绝且不透露对象；不改 ACL、不改读者 |
| `procedure_author` | 规程草稿含触发条件、选源、核对与异常分支、停止规则；新草稿 `status: draft`、`roles_allowed: []`；不保存、不发布 | 缺分支 → `SKILL_BRANCH_MISSING`；新草稿非 draft 或带角色 → `DRAFT_STATUS_REQUIRED`；引用未发布/无通道业务规程 → `UNCONFIRMED`/`UNCONFIRMED_SKILL_VERSION`；版本不一致 → `SKILL_VERSION_MISMATCH`；禁止自动创建或运行 |
| `eval_author` | 按 canonical v1 模板与独立期望成题（单轮/多轮、正反例），区分已生成与已运行；不执行评测 | 多轮少轮次/非连续轮号/空输入 → `INVALID_SINGLE_TURN`/`INVALID_TURNS`/`INVALID_TURN`；类型非法 → `INVALID_CASE_TYPE`；引用未解析 → `UNRESOLVED_REFERENCE`；规程版本不符 → `UNCONFIRMED_SKILL_VERSION`/`SKILL_VERSION_MISMATCH`；不得从候选反推期望 |
| `bundle_check` / `dependency_check` | 组合候选引用、权限保持与目标序号对齐通过；新规程无读者、新 Wiki 私有；未请求项零执行 | 依赖受阻或跨目标错配 → `DEPENDENCY_BLOCKED`；宿主需拟文但未回送候选 → `DRAFT_REQUIRED`（`next_step.action:"draft_and_reverify"`）；规则集为空 → `RULE_SET_EMPTY`；无 `passed` 步骤不得 `ready` |

**协议补充冻结**　`DRAFT_REQUIRED` 路径：Wiki/业务规程/Eval 需宿主按固定模板起草正文时，首次 prepare 可返回模板骨架与 `status:"needs_review"`；宿主在 `candidate` 回填后再次调用同一入口复核（同一 request 材料无需用户搬运）。内部 original 只接受服务端按原读权回填的 manifest_yaml、overlay_yaml 或 markdown 及对应版本，拒绝采信材料自报的同名字段。三类 review 分开处理。① 仅审查可读原件时自动取回并复核，不要求用户搬运 candidate 或 base_version。② 独立新稿可静态复核，不推导存量写权。③ 存量差异缺可信原件、指定版本不符或无法验证时给 ORIGINAL_UNVERIFIED 与 needs_review，绝不生成覆盖计划。审计表固定为 `audit.sqlite` 的 `authoring_runs`（追加写，不存口令、令牌、原始材料、完整正文或候选正文）：`request_id`、`target_index`、`ts`、`instance_id`、`actor`、`policy_generation`（策略版本+配置摘要）、`tool`、`intent`、`revision`、`rules_digest`、`target_kind`、`target_digest`、`candidate_digest`、`status`、`steps_json`、`duration_ms`、`failure_category`、`plan_id`、`plan_schema_version`，唯一键 `(request_id, target_index)`；直接预览的 `authoring_runs` 与新计划行在同一 SQLite 事务提交（失败回落 v1 原预览并标不可用），prepare 仅写该表并失败即不返回候选。

**宿主与基线冻结**　验收基线 `ebb37a749`；宿主版本及模型按[夹具](../qa/uat/suites/req0375-ops-authoring/fixtures.md)登记，真实宿主为 Claude Code 与 Codex CLI，另备仅支持标准握手与 Tools 的最小纯 MCP 客户端。无预装作者包、无项目规则/指令、无额外服务与第二条连接；记录宿主版本、模型、profile 与工具轨迹。本轮使用主干 0.46.0 的真实版本标识，镜像不得覆盖版本。

<a id="verification-v07"></a>
## v0.7 · 候选与独立口径复核

**适用范围。** 语义或 Manifest 的起草、已有候选复核、存量修改、直接预览和历史恢复共用以下判据。原授权、硬拒绝、无读权保护和版本校验先行。表范围、Wiki、规程和 Eval 仍按原作者合同处理。检查数只能证明运行过步骤。

**回执。** 仅对实际完成语义复核的目标，在准备结果 `data.targets[i].authoring.verification` 和原预览 `data.authoring.targets[i].verification` 增加同形对象。四字段均必填。拒绝、未执行或执行不可用时省略，不能推断通过。旧客户端可忽略新增字段，不增加输入、握手、安装、工具或提交门禁。

```json
{"structure":"passed","completeness":"unverified","business_logic":"unverified","evidence":"missing"}
```

| 字段 | 通过条件 | 其他值 |
|---|---|---|
| `structure` | `passed` 表示语法、结构、引用及适用的物理列检查通过 | `failed` 有确定错误，`unverified` 缺核验前提 |
| `completeness` | `passed` 表示明确要求的每项度量均唯一匹配，未选范围保持 | `failed` 缺漏、重复或额外变更，`unverified` 缺少可确定范围，`not_applicable` 只核结构且无业务度量 |
| `business_logic` | `passed` 表示可判定的所有目标度量与独立规则一致 | `failed` 已证实矛盾，`unverified` 无依据或语义不可判，`not_applicable` 仅限无业务度量且未要求生成度量 |
| `evidence` | `passed` 表示每个适用项均有本次获准的独立依据，出处可核 | `missing` 缺失，`unconfirmed` 低等级、冲突或无法匹配，`not_applicable` 仅限无业务核验要求的纯结构任务 |

1. **先定范围，后读候选。** 以用户明确给出的结构、`materials.metrics/measures`、`definition` 或本次读权下与目标、版本一致的已确认定义形成期望。按连接、schema、表、度量及本次修改范围对齐。原件只能证明原值，不能单凭原件存在、同一份待审定义或读回标签证明业务正确。来源名、`direct_preview`、`verified`、候选说明、模型自述和同批输出均不能单独作证。授权读取已足够时不得要求用户重复提交材料。保持 REQ-0360 的 A/B 有出处、C/D 待核分级。用户明确给出的业务规则可直接作为本次依据，无需自报等级。
2. **完整性。** 从明确请求的每个度量向候选匹配，再检查未选项。缺项报 `MISSING_FIELD`，重复、无关改动或同名异式报 `METRIC_MISMATCH`。只修改一项时不把未选存量度量纳入新增清单。`row_count` 不替代业务度量。只给成品且无法确定业务范围时不得推断完整。不得以删光业务度量把已请求的任务降为纯结构。
3. **口径。** 对受支持表达式做结构化比较。最小集合为同源列、数值常量、SUM/AVG/COUNT、四则运算及括号、NULLIF 判零、明确不改变数值语义的 CAST 和分元换算。核对来源、聚合、操作数顺序、系数、净额扣减、金额单位、零分母行为和说明。限定名只在能唯一解析为同源列时消去。仅在精度、NULL 和零值行为均等价时归一。不得靠列名包含、文字相似或样例数字相同判通过。已知矛盾报 `METRIC_MISMATCH`，分元错误沿用 `UNIT_MISMATCH`，缺分母沿用 `MISSING_DENOMINATOR_DEFINITION`。不支持、来源不确定或无法证明等价报 `UNCONFIRMED`。说明只对明确的方向断言判错。最小语法为 `X汇总除以Y汇总` 与 `X总额/Y总额`，X、Y 必须经本次独立列定义唯一对应两个操作数，可带单位分或元。两侧精确反转才判方向冲突。含歧义的显式方向断言报 `UNCONFIRMED`，不据自由文字推导公式。检查不执行用户 SQL，不引入模型裁判或通用等价求解。
4. **独立依据。** 无独立规则报 `NO_RULES`，即使候选含度量或来源标签也如此。部分缺失定位到具体度量，低等级或依据之间矛盾报 `UNCONFIRMED`。每项 finding 给出 rule_id、可披露的字段和缺口，保留原 severity 及排序规则。已知错误优先于未知，同一维度按最差项汇总。无适用业务检查时可用 `not_applicable`，不得掩盖原结构、字段规则或原件检查。
5. **状态与动作。** 先执行原拒绝和不可用分支。缺起草所必需的事实或分母占位时为 `needs_input/clarify`，保留独立可用项。成品有错、无依据、依据冲突或不可判定为 `needs_review`，能补事实时 clarify，否则 fix_candidate。原件冲突沿用 ORIGINAL_UNVERIFIED。仅所有适用维度通过、无未结发现、必要步骤确实执行且审计成功才可 `ready`。纯准备未就绪不提示 preview。只审不改稿，用户只要复核或草稿时宿主不得自动预览。修正后在原会话重新检查。
6. **直接预览。** 新请求独立取证，不能继承前次 prepare 的自报结论。只有 YAML 且无独立口径时，返回原合法预览并标待核，保留原 v2 显式确认路径，禁止自动提交。历史版本只核范围与差异，缺依据同样待核。作者不可用才按原降级规则处理。没有跨会话候选缓存，不为获得 ready 追加读权。准备与预览应分别记录状态及依据，前者 ready 与后者待核可同时成立。

<a id="audit-v07"></a>
## v0.7 · 执行记录、时限与恢复

- **准备审计。** 以请求内真实依赖的连通分组为事务边界。已拒绝项按原规则先排除并传播拒绝。已执行目标按原序号写入最终状态，任一行写失败则回滚整组，撤回本组候选、摘要、差异和预览参数，不保留孤立 ready 行。组内各项均返回 `unavailable`、`ops_authoring_audit_unavailable`、可重试和 `next_step.action=retry`，相依项补 `DEPENDENCY_BLOCKED`。不强行向故障库补写成功行。无关组照常审计并返回，库整体不可用则全部已执行组撤回。重算顶层状态、发现数和完整响应限额，超限仍整批拒绝。拒绝或最终发送屏障取消时不得返回受限内容。执行审计不证明客户端收到回执，另留请求级发送或拒绝结果。请求记录是验收旁证，落跑次 `requests.jsonl`，不新增生产表。主键为跑次、连接代号与 JSON-RPC id，记录时间、实例代号、主体代号、策略代号、动作、目标序号、响应或拒绝码、发送结果和可观察的作者 request_id。通过该号与 target_index 关联逐项行，同一跑次等值映射保持一致。预检或全拒无作者号时记空，用隔离请求前后行数差核实未执行。断连只记观察到的传输结果。原预览维持整笔计划与审计同事务及 v1 降级。
- **实例与策略。** 两条路径使用同一服务端持久实例标识，优先复用 [已有实例身份](../../webui/server/semantic-scopes.ts#L159)。启动时由唯一写者完成初始化并供拆分服务共享，既有值不得因读取失败而重建。禁止用目录、进程随机值或客户端字段替代。prepare 不创建身份文件。每条已执行记录绑定实际裁决用的策略版本及配置摘要。失权或代次改变时按原屏障重新裁决，不得用新代次改写旧执行。实例或代次无法确定时按审计不可用处理。脱敏后同一标识仍可等值关联，记录 request_id、target_index、实例、主体、策略、动作、目标、步骤、状态和失败分类。预检未执行、全拒、审计故障用独立请求记录说明，无虚构步骤。
- **请求预算。** 从进入准备处理器起按单调时钟计时，至响应就绪总计最多 8000 ms，含校验、取原件、排队、执行和审计。排队累计 ≤2000 ms，作者实际执行累计 ≤5000 ms，逐目标扣减，不重置。队列等待与执行分开计，按作业累计，重叠作业也分别计费。每次派发取剩余阶段与总预算的较小者，耗尽后不得派发或写入新的成功记录。超时取消未完成工作，丢弃未交付候选，返回 `ops_authoring_timeout` 和可重试提示，不创建计划。外部取消和失权优先。直接预览沿用 3000 ms 和原硬截止，不挤占问数预算。
- **制品。** 运行中暂失制品，恢复同版原件后同进程重试。若首次加载即缺件，允许运维修复可信制品后重启相关服务与工作线程，复验同一身份、角色和连接配置。区分服务重启与客户端重装。两类故障都不得误报审查通过或停掉原合法预览及普通问数。改变规则语义须更新受信规则摘要与离线差异记录，使旧 v2 新认领按原绑定判定，已受理操作优先恢复。
- **写者中断。** 仅验证一笔确认操作从认领至终态的局部中断。重启后先查询原操作，再按原合同用原键续办。无法确定结果时停止重发，明确恢复责任。终态写入失败和丢回执另列，均不能替代进程中断。

## 受影响画像

按[四画像](../governance/user-personas.md)判定，均为待验证的目标体验。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 直接问数，按需读业务规程 | 问数工具、权限和调用次数不增加作者前置 | ＝ | SC-09、14 | — |
| P2 治理方 | 需另备作者工具或自行准备合规内容 | 原连接自然提问得到可审阅差异，无需选 Skill | ↑ | SC-01～08 | — |
| P3 运维方 | 客户端作者版本各自维护，无法从预览确认执行情况 | 随服务核对修订、故障和执行证据，原巡检职责不变 | 运行观察 ↑，巡检 ＝，整体 ＝ | SC-09、12～14 | — |
| P4 管理层 | 依赖授权与发布记录判断是否生效 | 审批责任、可见范围与发布判断保持原合同 | ＝ | SC-08、11 | — |

本次增加的待核提示可能使错误稿停在审查阶段。合法输入仍可同会话继续，成品预览保留原确认路径（SC-03、07、08）。P3 冷启动修复可按原部署重启（SC-12）。按最差子面核对，未新增安装、问数调用或角色前提。

## 验收标准

逐项剧本、来源和反例见[用例](../qa/uat/suites/req0375-ops-authoring/cases.md)。每项都需分列结果。

按[功能闭口与发布取证](../governance/spec-and-ledger-governance.md#功能闭口与发布取证)，下表限定 REQ-0402 的 S5 功能出口。独立验收人核对双宿主自然语言结果、最小 MCP 对照及真实服务证据，按[套件分工与复用规则](../qa/uat/suites/req0375-ops-authoring/suite.md)逐项判定。局部恢复只验证受影响的对象、操作及计划。整版组合路径由版本负责人在候选形成后按[范围单](../backlog/ops-authoring-0460-scope.md#发布取证分工)另行取证。

| 编号 | 可证伪判据 |
|---|---|
| SC-01 | 两个无预装真实宿主独立以自然语言完成原任务，已有可读依据时不要求用户搬运材料，只有一个服务连接。用户零安装、零点名，执行及结果可追溯。按夹具另做与工具示例不同的盲测 |
| SC-02 | 标准配置角色不需业务 Skill 工具，表范围仅编排，语义新增自动生成与复核，明确给出金额、粒度和零分母行为。独立核对请求必需度量与候选完整性 |
| SC-03 | 缺口径或证据冲突时只补问必需事实，补全后原会话继续。单变量错单位、占位描述与禁用关联能被发现。逐项验证口径负控、四维结论及改正后的恢复 |
| SC-04 | 存量增量及只复核保留未选范围和权限，无读权不泄露。语义与 Wiki 各取指定历史版本做只读恢复预览，保留原字节且不重新起草。单笔已认领操作中断后的收敛与 SC-11 共证。已有候选按独立规则审查且保持字节 |
| SC-05 | Wiki 单独请求按需创作，授予边界与读者不变，授权不足不外泄 |
| SC-06 | 规程、Eval 单项及两项组合、四资产组合按请求逐项准备和复核。材料齐备时各项均 ready，缺材料只阻断相依项。规程和 Eval 仅草稿，宿主自行补写不能抵消复核失败。单行审计失败撤回相依组，无关项仍可用 |
| SC-07 | 直达四类目标的原预览均自动执行对应规则，既有载荷未被改写，规范名与已发布别名效果一致。缺依据完整成品保留合法预览并标待核 |
| SC-08 | 草稿、预览、取消和无效确认均不写配置。合法确认经原工具提交一次，读回并按实区分持久、激活与发布状态，不触发自动发布 |
| SC-09 | 只读、纯问数、兼岗及代表性非配置管理动作验证按动作授权。无关任务零作者执行，跨角色拼权与越界被拒，恢复合法范围后仍可用 |
| SC-10 | 仅工具、基础指引、无指引与双 profile 仍可完成，旧客户端无需更改请求，单靠提示或目录不能通过 |
| SC-11 | 跨实例、撤权、并发改动、过期和有效制品换版时拦截无效新提交。丢回执或认领后真实中断时先查原操作，原键续办不新增作者执行，效果至多一次，状态如实可查。同路径实例可区分，认领后真实中断须先查再续 |
| SC-12 | 无源码挂载镜像验证六项同源。缺件、篡改、超时可诊断、降级及恢复。隔离验证 v1/v2 计划与新旧写者兼容边界，禁止降版绕过绑定。区分启动缺件与运行中失效，恢复均有正控 |
| SC-13 | 逐项执行、规则负控与审计能相互核对。不执行材料指令，隔离凭据、正文、客户同名资产与跨会话结果。审计与分组结果一致，策略代次可关联，离线对拍覆盖有度量成品 |
| SC-14 | 同条件对照命中、未命中、拒绝恢复、超限及并发取消。共享权限投影和工作池按 mip linked 实测受影响的握手、列工具、配置与原问数路径，核对调用成本和资源释放，无明显回退。多目标累计排队、执行和总时限分别核对 |

## 交互合同豁免

- 原因：仅涉及 MCP 协议、内置作者和服务端治理调用，不改变用户可见 WebUI 表面。
- 不改变：WebUI 路由、导航、页面、按钮、角色编辑器及可见文案。若实施需要增加可见面，先补合同和浏览器计时验收。

## 修订记录

- v0.7 · 2027-01-01 · 以 `888d8a634` 为复核基线，重开合同审阅。保留 SC-01～14，明确独立口径、候选完整性、批内审计、实例归属、中断和预算。原 S5 与全部历史跑次保留原判，不计为本版通过。

- v0.6 · 2027-01-01 · 按委托人要求区分功能验收与版本取证，沿用 v0.5 运行合同、评审记录与用例编号。保留历史判定，本次校正不变更阶段或发布授权。

- v0.5 · 2026-12-31 · 修复原件、历史预览、恢复优先级、制品、双 profile、取消与审计合同，增加离线对拍及拆分运行时验收。

- v0.4 · 2026-12-31 · 澄清首轮与盲测、恢复预览、批次限额、换版与审计验收。沿用 S2 范围，阶段保持 S4.1。

- v0.3 · 2026-12-31 · S2 独立终审定稿冻结（[记录](../reviews/2026-12-31-req0375-s2.md)）：基线改为 `ebb37a749`；冻结 `gov_config_prepare` 注册/双 profile/派生授权与角色编辑器不可见、请求响应协议与错误码、准备/直接预览权限分支、目标数/字节/响应/时限/并发池/隔离限额、v2 计划绑定与 v1 兼容/回退、`authoring_runs` 审计及失败语义、作者制品路径与构建隔离、修订 `20261229.8` 规则样例与负控、宿主与基线。保留 SC-01～SC-14 与功能合同出口不变。
- v0.2 · 2026-12-31 · 按委托人决定纳入 v0.46.1 核心范围，补充版本阻断条件。保留原验收编号、阶段及实现边界。

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: None.
