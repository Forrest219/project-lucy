# REQ-0304 Lucy 能力总览与 Agent 自接入体验 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0304 Lucy 能力总览与 Agent 自接入体验 Spec |
| 文档类型 / 版本 | Spec / v1.1 |
| 日期 / 目标版本 | 2026-12-22 / `v0.45.0`（2026-12-22 委托人排定） |
| 功能编号 / 优先级 | **REQ-0304** / **P1**（不入既有核心分母） |
| 阶段 | S3 |
| 状态 | S3｜v1.1：2026-12-22 经 Gemini 独立终审 R1（6 阻断全闭合，[闭合记录](../reviews/2026-12-22-req0304-gemini-r1-closure.md)）后，获委托人明示授权优化定稿并启动开发（S3）；按配对 Plan v1.1 Task 1–4 实施静态文档、manifest 生成与门禁、安全叙事核对、自接入片段同源化及 UAT 套件骨架（NOT RUN）；不改运行代码；≠ 可上线。 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Kimi Code（草案） |
| 委托人 | xingchen |
| 架构对齐 | AUTH-01 · AUTH-06 · AR-04 |
| 基于材料 | [REQ-0304 需求正文](../backlog/entries/REQ-0304-capability-showcase-and-agent-onboarding.md)；[对标页](https://wanwang.aliyun.com/cli/index)；`docs/SYSTEM_HANDBOOK.md`；[`07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) · [`08-mcp-audit-question-tracing-spec.md`](../../webui/docs/08-mcp-audit-question-tracing-spec.md) · [`09-lucy-r1-mcp-tool-contract.md`](../../webui/docs/09-lucy-r1-mcp-tool-contract.md)；`webui/server/mcp/tool-registry.ts`；`webui/src/lib/mcpEndpoint.ts`；REQ-0283 Token 配置下载 Spec |
| 适用范围 | Lucy 能力总览页（量化门头＋场景卡片步骤流＋分级安全叙事＋Agent 自接入话术＋最小验证路径）的文档交付物、准确性门禁与验收合同 |
| 输出位置 | `docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` |
| 台账号 | 无 |

## 用户画像判定（4 画像）

| 画像 | 判定 | 说明 |
|---|---|---|
| P1 问数方 | ↑ 增强 | 能力可发现性与自助接入显著提升：量化门头 3 秒了解规模，场景卡直接给出完成任务路径，自接入话术免去手工配置 |
| P2 治理方 | ＝ 不变 | 治理控制台不变；总览页只读引用治理面既有事实，不给治理方新增工作 |
| P3 运维方 | ＝ 不变 | 部署面不变；门头数字由 manifest 快照生成，新增的是生成脚本与 lint，不改变运行时 |
| P4 管理层 | ↑ 增强 | 量化能力清单与分级安全叙事使「平台兑现了什么承诺」可一眼判断 |

无 `↓` 画像，无需补偿路径。主路径可用性：总览页为纯增量文档，不触碰任何既有主路径（含纯 MCP）。

## 交互合同豁免

- 原因：本条交付物为 `docs/user-guide/` 静态文档面（新增 `capabilities.html` 及同级互链），**不是** WebUI 应用表面，不改变用户可见 WebUI 表面，不新增 WebUI 页面、按钮或导航 IA；若 S2 后决定将总览页挂入 WebUI 帮助中心首页或导航，属导航 IA 变更，必须获委托人针对当次清单的独立明示确认，并补齐真实前台浏览器验证＋即时计时，另立 UI 增量 Spec。
- 不改变：既有 user-guide 各页正文只加互链入口，不改写其内容口径。

## 闭口层级

- 层级：功能合同
- 本条承诺：在不改 MCP 工具合同、不改权限/审计运行时语义的前提下，交付一份**数字真实、步骤可复现、安全承诺不夸大**的 Lucy 能力总览（D1–D6），并以生成快照＋lint 门禁保证其不随版本漂移。
- 本条出口：SC-01–SC-05（设计期；实现与 UAT 在 S3 后按配对 Plan 执行）。
- 不在本条出口：新增/删除 MCP 工具；任何运行时行为变更；客户端确认参数模式（`--confirm=true` 类）；WebUI 导航 IA 变更；移动窄屏适配；对 `SYSTEM_HANDBOOK.md` 正文的改写。
- 上线关系：本条收口不表示可上线。

## 1. 对标分析与仓库现状

### 1.1 对标页可借鉴手法（2026-12-22 探查）

| # | 手法 | Lucy 现状差距 |
|---|---|---|
| 1 | 一句话总述＋量化能力清单 | README 为散文式定位，无量化门头 |
| 2 | 场景卡片＋编号步骤流 | user-guide 按概念组织，无任务导向场景流 |
| 3 | 步骤内嵌风险标注 | 治理运行时已有，但用户侧看不到「这一步会发生什么」 |
| 4 | 安全分级闯关叙事 | 权限/审计只存在于 spec，无用户可感知的分级故事 |
| 5 | 「发给 AI 助手」自接入话术 | 接入需手工配 ktx.yaml＋client，无话术 |
| 6 | 两步最小验证路径 | onboarding runbook 偏重，无 5 分钟门面 |

### 1.2 差异化红线（不照搬的部分）

- 对标页的确认机制是**客户端参数**（`--confirm=true`／`--ack-future-charge`）；Lucy 的确认与拒绝在**服务端 Proxy 强制**（鉴权前置、行列/口径门禁、审计留痕）。D3 安全叙事必须讲清「不靠客户端自觉」，这是 Lucy 的差异化主张。
- 对标页数字为静态手抄；Lucy 工具面随版本演进，D1 数字必须由 manifest 派生＋门禁，禁止手抄。

## 2. 关键设计（v1.1，S2 终稿）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 量化能力门头** | 总览页顶部呈现：`N 个 MCP 工具 · M 个能力域 · K 个业务 Skill · W 个知识包 · 全链路审计`；MCP 工具计数以 `canonical N` 单列 `legacy alias M`。**计数唯一真源＝`webui/server/mcp/tool-registry.ts` registry 条目**：问数面工具＝`domain ∈ {"data","context"}` 且 `toolClass !== "ControlPlane"` 的 canonical 集（自然排除 `gov_*`/`obs_*`，两者分属 `governance`/`observe` 域）；`conditional` 条件启用工具**计入总数并单列标注**（口径见开放问题裁定 #5）。业务 Skill 从根级 `skills/` 派生，知识包从根级 `wiki/` 派生，**两者均显式排除 `lucy-ops/`**，禁止扫描 `config/wiki/`（其下仅运维包）。快照写入 `docs/user-guide/assets/capability-manifest.json`；新增 `lint:capability-manifest`：快照与事实源不一致即 fail；**硬校验：`lucy-ops` 混入计数或清单即 fail** | 禁止在 HTML 中手抄数字；快照生成脚本入 `scripts/` 并在 CI 跑；canonical/legacy 分列口径以 Tool Registry 现行清单为准；审计条目为定性声明，不虚构计数 |
| **D2 场景卡片＋编号步骤流** | 4–6 张场景卡，**仅面向 P1 普通问数 MCP 用户**：任务候选①首次接入并让 Agent 跑通首个查询 ②日常取数（指标＋维度＋过滤）③追溯口径与数据新鲜度（explain／freshness／wiki）④用业务 Skill 与知识包自助追问 ⑤回放审计一次问答。工具白名单**不自列清单，由 D1 同一 registry 过滤派生**（问数面 canonical 集＋其 `aliases`；R1 发布 token 的 `tools/list` 另受 `09-lucy-r1-mcp-tool-contract.md` 冻结的 6 工具子集约束，卡片步骤按 token profile 呈现 canonical 名或 legacy alias）。每张卡＝任务摘要（≤2 句）＋编号步骤（01–0N）＋**每步风险标注**。问数面全部工具 `write` 未置 `true`（实查 registry 仅 `gov_*` 有写工具），**风险枚举收窄为只读态**：`只读（元数据）`／`只读（数据行）`；流水线检测到写态标签即 fail | 卡片中出现的每个工具名必须解析到问数面 canonical 集或其 alias（随 D1 门禁一并校验，`gov_*`／`obs_*` 出现即 fail）；步骤写操作仅可出现在 D3 L2 门禁的概念叙事中，不给出任何写工具调用步骤；风险标注枚举固定上列两类，术语遵守 `webui/docs/00-product-terminology-standard.md`；步骤不得超过 6 步，超出则拆卡 |
| **D3 分级安全叙事（服务端强制口径，问数面四级防线）** | **L1 只读数据面硬锁**：数据面 `writeOperationsAllowed: false`、`rawSqlAllowed: false`，问数工具天然不产生写副作用 → **L2 鉴权前置与行列/口径门禁**：身份鉴权与行列级权限裁剪在服务端前置（REQ-0200），多源歧义由 `source_ambiguity_gate`、口径歧义由 `caliber_binding` 在服务端拦截澄清 → **L3 问询预算与受控续查**：问询按步数/预算配额限流，用尽后由 `data_session_continue`（legacy `lucy_continue_question`）受控续查开额度 → **L4 全链路审计留痕**：每次问答落 `traceId`，问询可回放、可对账（08 spec）。每级配一句「谁在什么时机拦住了什么」。管理面边界单列一句：配置/治理类写操作属 `gov_*` 控制面，不在问数面开放、不在本页展开 | 只承诺既有实现（07/08/09 spec、REQ-0200、registry 实查），不得出现未实现能力（如不对标的「双重确认」文案）；明示「拦截与拒绝由服务端强制，不依赖客户端自觉」；`lucy_continue_question` 不得描述为「口径追问」（实为预算续查），`certified route`（`data_template_run`）不得描述为写路径（实为只读模板查询）；叙事改动须随 07/08/09 spec 版本复核 |
| **D4 Agent 自接入话术（两层结构）** | **第一层 自然语言引导**：带 `{{productName}}` 品牌占位的可复制话术，说明服务地址（部署地址占位）、协议（Streamable HTTP）、认证（现行 token 签发流程）与服务名来源，用户粘贴给任意 AI 助手完成接入。**第二层 配置片段**：直接复用 `webui/src/lib/mcpEndpoint.ts` 的 `buildMcpConfig`／`buildCodexMcpToml`／`clientServerName(brandSlug)`／`MCP_TOKEN_PLACEHOLDER` 生成的占位片段（四客户端 tab：`hermes`／`claude-code`／`codex`／`generic`，Cursor 等未列出的客户端归入 `generic` HTTP 片段），与 REQ-0283 成功页**同一函数同源**，品牌随 `brandSlug` 动态替换（默认回退 `lucy`，客户环境走 REQ-0261 品牌配置）；话术与页面文案不出现 `gov_*` 或运维面引导 | 服务名不得硬编码（由 `clientServerName` 派生）；单边修改展示片段与 `mcpEndpoint.ts` 输出即 fail（结构化 diff 校验）；客户环境不得内置真实 host/凭据；不暗示「无需重启」等未验证承诺 |
| **D5 最小验证路径** | 总览页顶部「5 分钟跑通」：步骤 1 `tools/list` 验证连通，步骤 2 一条 demo `lucy_query` 返回结果；显式链接完整 onboarding runbook 作为深入路径。**计时口径（起止事件）**：自 demo 栈 `/api/health` 返回 200 后执行首个接入动作起，至 demo `lucy_query` 返回首个结果止，目标 ≤5 分钟（不含镜像构建与代码检出） | 验证路径必须在 lean Docker demo 栈（`demo-mysql`）可复现；失败时给出指向 runbook 的下一步指引 |
| **D6 视觉与版式（纳入 REQ-0214 轨道）** | 视觉效果为本条一等公民。版式对标 [阿里云域名 CLI 能力页](https://wanwang.aliyun.com/cli/index) 的信息架构（顶部量化门头→安装验证→场景卡片区→分级安全关→Agent 接入→深入资料），视觉执行以 **Lucy 现行设计系统为准**：`webui/docs/design-system/` 设计基座、色系、组件原语与 `00-product-terminology-standard.md` 术语；本条静态页先行落地（`docs/user-guide/`），视觉精修与像素级统一随 REQ-0214 0.45 UX/UI 全量统一轨道收口。**品牌落地机制**：静态页经构建期占位注入（同一品牌配置源，离线 `file://` 直接打开时回退默认品牌 `lucy`），不出现第二套品牌写法 | 不引入第二套色板或脱离设计系统的自创组件；风险标注色块须满足可访问性对比度；如后续改为 WebUI 应用页，须过 `npm run lint:design-system` 与 `25-new-page-blueprint.md`；翻译防御按术语规范执行 |

## 核心流程（伪代码）

```text
# 真源：webui/server/mcp/tool-registry.ts（ToolRegistryEntry 字段：domain/toolClass/accessGrade/write?/conditional?）
QUERY_DOMAINS = new Set(["data", "context"])

function queryPersonaEntries(registry):
  return registry.filter(e => QUERY_DOMAINS.has(e.domain) && e.toolClass !== "ControlPlane")
  # 自然排除 governance/observe（gov_*/obs_*）；不得手列工具名

function buildCapabilityManifest(registry):
  entries = queryPersonaEntries(registry)
  legacy  = entries.flatMap(e => e.legacyAliases.map(a => a.alias).filter(a => a !== e.canonicalName))  # legacy alias 单列计数（去重同名项）
  assertNoOpsLeak(entries, legacy)                      # 硬校验：lucy-ops / gov_*/obs_* 混入即 fail
  return {
    toolCount: entries.length,                         # canonical
    legacyAliasCount: legacy.length,                   # 单列呈现（D1）
    conditionalCount: entries.filter(e => e.conditional).length,  # 计入总数并单列标注
    domainGroups: groupBy(entries, e => e.domain),
    skillCount: countNonOpsDirs("skills/"),            # 排除 skills/lucy-ops/
    wikiPackCount: countNonOpsDirs("wiki/"),           # 排除 wiki/lucy-ops/；禁止扫描 config/wiki/
    auditStatement: FIXED_STATEMENT                    # 定性声明，非计数
  }
  # 写入 docs/user-guide/assets/capability-manifest.json；lint 比对事实源

function annotateStepRisk(entry):
  if (!entry.write): return entry.toolClass === "DataPlane" ? "只读（数据行）" : "只读（元数据）"
  error "问数面存在写工具：先核对 registry，禁写卡片"   # 写态标签出现即 fail

function renderScenarioCard(scenario, registry):
  assert scenario.steps.length <= 6
  for step in scenario.steps:
    entry = resolveToQueryPersonaEntry(step.tool, registry)  # canonical 或 alias；越界即 fail
    step.riskBadge = annotateStepRisk(entry)
```

## 出口用例（设计期 SC，S3 后转 UAT 套件）

| 编号 | 用例 | 验收要点 |
|---|---|---|
| SC-01 | 门头数字准确 | 快照与 Tool Registry／`skills/`／`wiki/` 事实源一致（canonical 与 legacy 分列、限问数面、排除 `lucy-ops`）；**双篡改负例**：篡改 manifest 或生成 HTML 任一侧均触发 `lint:capability-manifest` fail |
| SC-02 | 场景卡步骤真实且不越界 | 卡片中全部工具名解析到问数面 canonical 集或其 alias（`gov_*`／`obs_*`／运维面出现即 fail）；每步风险标注可追溯到 registry 条目且只读态；步骤≤6 |
| SC-03 | 安全叙事不夸大 | 四级叙事逐条与 07/08/09 spec、REQ-0200 与 registry 实查核对（L3 预算续查、certified route 只读），无未实现承诺；明示服务端强制口径 |
| SC-04 | 自接入话术可复现且同源 | 展示页内嵌配置片段与 `buildMcpConfig`／`buildCodexMcpToml` 占位输出结构化 diff 为空；Claude Code 与 Cursor（`generic` HTTP 片段）各实测接入并跑通 `tools/list`；服务名随品牌占位派生 |
| SC-05 | 最小验证路径 5 分钟 | lean Docker demo 栈自 `/api/health` 200 后首个接入动作起、至首个 demo `lucy_query` 返回止 ≤5 分钟（不含构建与检出），含纯 MCP 路径 |

## 开放问题裁定记录（2026-12-22 委托人裁定 + 独立终审裁定）

| # | 开放问题 | 裁定 |
|---|---|---|
| 1 | 场景卡最终清单 | 对齐 Tool Registry 问数面派生口径（D2），只面向普通问数 MCP 用户；**不透露 `gov_*` 等运维/管理面能力清单**；卡片 4–6 张在 Task 2 内容生产时定稿 |
| 2 | 门头 legacy 计数口径 | **单列**：`canonical N · legacy alias M` 双组呈现（D1） |
| 3 | 视觉归属 | **纳入 REQ-0214 0.45 UX/UI 统一轨道**；本条静态页先按 Lucy 现行设计系统落地，版式对标阿里云域名 CLI 能力页，视觉精修随 REQ-0214 收口（D6） |
| 4 | whitelabel 品牌替换口径 | **确认（S2）**：沿用 REQ-0261 可配置品牌机制与 `mcpEndpoint.ts` 品牌化函数（`clientServerName(brandSlug)`），页面与话术不硬编码 Lucy 字样（默认回退 `lucy`） |
| 5 | `conditional` 条件启用工具计数口径（Gemini F-08 裁定） | **计入总数并单列标注**（如「含 N 个条件启用工具」）；场景卡仅引用其启用后的形态并在卡内注明启用条件 |
| 6 | UAT 套件立项时机（Gemini F-07 待裁定） | **S3 开发授权后立套件** `UAT-SUITE-REQ0304-CAPABILITY-SHOWCASE`；S2 阶段不立骨架 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| English | 中文主术语 | 说明 | 禁止混淆 |
|---|---|---|---|
| Business Skill | 业务 Skill | 经 Lucy 向 Agent 提供的受治理分析规程；本条页面计数与场景卡文案统一用此 | 技能、技巧 |
| 续查 | 续查／续问 | `data_session_continue`（legacy `lucy_continue_question`）在问询预算用尽后再开一档数据额度 | 口径追问（口径歧义由服务端 `caliber_binding` 拦截澄清） |
| 认证路径 | 认证路径／模板查询 | `data_template_run`（legacy `lucy_certified_route`）运行已发布模板的只读查询 | 写路径、受控写 |

- 校验门槛：`npm run lint:terminology` 纳入本条 CI 门禁；场景卡内容生产完成后对 `capabilities.html` 跑术语 lint。
