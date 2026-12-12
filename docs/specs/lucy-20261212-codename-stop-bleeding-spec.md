# 代号泄漏快速止血与未公开接口抢救 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.2.1-draft |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP ADR-04 · MCP Phase 1 · AR-04 · ADJ-001 · ADJ-002 |
| 稳定 ID | REQ-0260 |
| 日期 | 2026-12-12 |
| 目标版本 | v0.42.0 |
| 本次优化计划版本 | v0.42.0 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与未公开接口抢救；遵循术语标准 §2.7 可见性定级原则。P0 指显性可见性定级，列车容量归属 `v0.42.0`「同列车非核心」，不占核心止血槽位） |
| 阶段 | S1 |
| 状态 | S1｜草案；委托人 2026-12-12 批准快速止血与未公开接口抢救纳入 v0.42.0 并授权起草套件；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 台账号 | 无 |
| 授权边界 | 仅授权起草与联动优化 Spec／Plan 文档；未获运行代码修改授权，禁止在获开发授权前修改运行时代码或执行 UAT |
| 需求正文 | [REQ-0260](../backlog/entries/REQ-0260-codename-leak-quick-stop-bleeding.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-codename-stop-bleeding-plan.md) |
| 关联套件 | [REQ-0242 指标只读 MCP 发现](lucy-20261211-metric-binding-mcp-spec.md) · [REQ-0254 接入 Skill](lucy-20261212-lucy-connect-skill-onboarding-spec.md) · [v0.43 品牌配置补全](lucy-20261212-configurable-system-branding-v2-spec.md) · [v0.45 非 MCP 契约去代号](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `v0.42.0` 不破坏任何已发布存量 MCP 工具与配置主路径的前提下，通过工程门禁冻结新增 `lucy_` 协议标识与 `"Project Lucy"` 用户可见文案，清除 `/help` 与运行时 `initialize` 指令正文中的内部立项代号自称，并协同完成 `v0.42.0` 两个尚未对外公开敞口（指标 MCP 工具名与客户端接入包目录锁）的去代号抢救。
- 本条出口：SC-01–SC-08，覆盖冻名门禁正负控、`/help` 机器与页面入口去 `"Project Lucy"`、MCP `initialize` 指令正文系统自称中性化、存量纯 MCP 问数主路径零回归及两项未公开敞口联动契约核对。
- 不在本条出口：已发布存量 MCP 工具（`lucy_query`、`lucy_catalog` 等）重命名、全站 6 处白标联动补全（归 `v0.43.0` `REQ-0261`）、Eval YAML／HTTP 头／内置 Role ID 迁移（归 `v0.45.0` `REQ-0262`）、接入包身份名 `lucy-connect`（`release.json` `name`）与 `~/.config/lucy-connect` 状态目录及默认 `serverName` 占位 `lucy-<profile>`（`serverName` 品牌派生归 `REQ-0261` SC-05；包身份名归 `REQ-0262` Wave P0，状态目录归 `REQ-0262` Wave P2）、MCP `initialize` `serverInfo.name` 中性化（`lucy-mcp-proxy` → `semantic-mcp-gateway`，架构 ADR-04 归 `v0.45.0` `REQ-0252`）与 Phase 1 工具注册表内部收口（归 `REQ-0252`）以及整候选跨模块发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 背景与 v0.42.0 止血边界

`Project Lucy` 是内部研发代号，此前在迭代中被误写入两类位置：① 应由客户品牌配置驱动的展示面；② 与系统名称无关的功能与协议契约。

由于 `v0.42.0` 已处于收口窗口，若在 `0.42` 强行动存量已上线协议（如 `lucy_query`、`access.yaml` 内置角色、`X-Lucy-*` 响应头），会引入不必要的主路径回归风险；但若对**可以直接零风险止血的文案泄漏**和**尚未正式对外敞开的新增接口**放任不管，它们一旦随 `0.42` 对外固化，将立刻变成 `0.45` 协议迁移的新增历史包袱。

因此，本条严格锁定 `v0.42.0` 的「**快速止血 + 未公开敞口抢救**」四项范围：

| 止血项 | 现状问题 | `v0.42.0` 目标行为 | 风险与兼容性 |
|---|---|---|---|
| **1. 冻名静态门禁** | 无机器门禁拦截，新需求仍惯性新增 `lucy_*` 工具名与字段 | 建立基线白名单静态门禁：新增基线外 `lucy_*` MCP 工具、`lucy_*` YAML 协议顶层键、`X-Lucy-*` HTTP 头或用户可见 `"Project Lucy"` 直接失败 | 存量白名单精确冻结（只减不增），零运行时影响 |
| **2. `/help` 立项代号清理** | `docs/SYSTEM_HANDBOOK.md`（`/help` 手册事实源）标题与正文、`webui/server/help-pages.ts` 机器索引导语、`help.ts` 标题回退值均裸露 `"Project Lucy"` | 彻底移除 `"Project Lucy"` 立项前缀：手册正文 H1 改中性标题，页头与索引导语消费当前生效品牌标题（品牌不可读时回退中性「系统使用与运维手册」） | 零路由／章节锚点变更，`/help` 匿名与登录访问保持一致 |
| **3. MCP 运行时指令自称中性化** | `webui/config/data-qa-instructions.md`、`webui/server/proxy/` 指令拼装与标题（含 `# Lucy Data QA Runtime Instructions`、`Use the Lucy MCP Proxy tool surface` 等）及可见工具 `description` 写死 `"Lucy"` 系自称 | 将指令全文（含标题与回退文案）与可见工具 `description` 中的系统自称统一改为中性词 **`"服务端"` / `"MCP 网关"`**；`0.42` 现行已发布工具标识符（如 `lucy_query`、`lucy_read_source`）与协议键在文本中**原样保留**，确保与 `tools/list` 一致 | 零工具调用变化，消除系统提示词中的内部项目自称 |
| **4. 两个未公开敞口联动抢救** | ① `REQ-0242`（`LUCY_METRICS_MCP_ENABLED` 默认 `0`）新增 `lucy_metric_search`／`read`；② `REQ-0254`（公共下载未发）强制校验目录名 `=== 'lucy-connect'` 且写死 `lucy-<profile>` | 联动修订各自 `v0.42.0` 合同：① 指标工具规范暴露主名改为 `metric_search`／`metric_get`（`lucy_metric_*` 仅保留 `tools/call` 兼容别名，不进 `tools/list`）；② 接入包改为凭 `release.json` 清单归属标识（`packageKind`）＋供应方外部转交 `manifestSha256` 校验归属，替代目录名死锁，并支持 `--server-name` 参数化（默认回退 `lucy-<profile>` 占位） | 趁未公开敞开前零存量破坏切断新债务；具体实施与专项 UAT 仍在 `REQ-0242`／`REQ-0254` 闭环 |

## 2. 冻名门禁与运行时止血契约

### 2.1 冻名静态门禁（`lint:codename-freeze`）

1. **扫描范围**：`webui/src/`、`webui/server/`、`webui/config/`、`client-skills/`、`scripts/` 与 `/help` 手册事实源 `docs/SYSTEM_HANDBOOK.md`。排除 `*.test.*`、`*.spec.*` 与必须保留代号讨论自由的治理与规范文档（`docs/governance/`、`docs/specs/`、`docs/plans/`、`docs/backlog/`、`docs/reviews/`、`webui/docs/`）；TS／JS 仅扫描字符串字面量与模板字符串（注释不参与判定），Markdown／YAML／HTML 全文视为内容。
2. **冻结基线与对齐方式**：基线单列 `webui/config/codename-freeze-baseline.json`（分组：`listedTools`／`callOnlyAliases`／`headers`／`protocolKeys`／`uriSchemes`），是门禁的唯一清单输入；由盘点脚本从现行散点常量与真实 `tools/list` 生成并人工核对。基线与运行时实际暴露集的对齐用单测在测试 harness 中断言（不改运行时结构）；`REQ-0252` Phase 1 ToolRegistry 落地后，门禁切换为从注册表同源派生（衔接条款）。`v0.42` 明确不实现 `REQ-0252` 注册表、不迁移 `startsWith("lucy_")` 分支、不从 `acl.ts`／`metric-tools.ts`／`mcp-proxy.ts` 等散点常量各自反推清单。
3. **拦截规则**：
   - **R-FREEZE-01（立项全称清零）**：扫描范围内出现大小写不敏感的 `"Project Lucy"` 立即失败（零基线豁免）。已知存量泄漏点须随本条一并清零：`docs/SYSTEM_HANDBOOK.md` 标题与正文首段、`webui/server/help.ts` 标题回退值、`webui/server/help-pages.ts` 机器索引导语、`scripts/smoke/fast-smoke.mjs` 帮助文本、`scripts/eval/eval-runner.mjs` USAGE 文本、`scripts/smoke/p1-agent-e2e.mjs` Agent 提示词。
   - **R-FREEZE-02（MCP 工具名冻结）**：工具注册声明与运行时 `tools/list` 实际暴露集中的 MCP 工具名匹配 `/^lucy_/i` 且不在基线 `listedTools` 中，立即失败。`lucy_metric_search` 与 `lucy_metric_read` 仅允许登记在基线 `callOnlyAliases`（禁止出现在默认 `tools/list` 暴露集）；`callOnlyAliases` 与 `listedTools` 同样只减不增。
   - **R-FREEZE-03（HTTP 头与协议键冻结）**：新增匹配 `/^x-lucy-/i` 的 HTTP Header 常量，或匹配 `/^lucy_[a-z0-9_]+$/i` 的 YAML／JSON Schema 协议顶层键且不在基线 `headers`／`protocolKeys` 中，立即失败。扫描只判协议 Schema 顶层键与显式协议常量，不下钻业务配置的普通嵌套键；`webui/config/` 下合法存量 `lucy_*` 协议键与 Role／连接 ID 等嵌套协议值，必须在基线盘点时一次性纳入 `protocolKeys`，禁止把存量业务／角色配置键误拦成违规。
   - **R-FREEZE-04（URI scheme 冻结）**：新增 `lucy-*` MCP Resource URI scheme 或等价 URI 前缀且不在基线 `uriSchemes` 中，立即失败。
4. **只减不增与基线保鲜**：基线在后续 `v0.45.0` 退场时只能删减条目；任何 PR 尝试向基线新增条目由门禁单测拒绝；基线条目在代码中不再存在时门禁报 STALE 并要求删除，禁止保留僵尸条目。
5. **扫描边界**：本条只冻结内部立项代号（`lucy_` 工具名／头／键／scheme 与 `"Project Lucy"` 文案）；`kx_*`／`sl_*` 等客户与上游前缀的新增冻结归架构 §6.1 命名规范与 `REQ-0252` 准入评审，不并入本条扫描范围；存量协议值 `serverInfo.name`（`lucy-mcp-proxy`）按 ADR-04 原样冻结、中性化归 `REQ-0252`。

### 2.2 `/help` 与运行时 `initialize` 指令去代号规则

1. **`/help` 机器可读索引与回退标题**：
   - 机器可读端点为现行 `/api/help/llms.txt`、`/api/help/llms-full.txt`、`/api/help/nav`、`/api/help/handbook`、`/api/help/pages/:pageId` 与 `/api/help/search`（不新增端点）；`/help` 页面、`docs/SYSTEM_HANDBOOK.md` 正文及上述全部端点响应不得含 `"Project Lucy"`。
   - 手册正文 H1 与 `help.ts` 缺标题回退改为中性 `系统使用与运维手册`；`/help` 页头标题与机器索引导语拼接当前 `loadBrandingConfigCached()` 的生效产品标题（默认占位常量 `Lucy WebUI`，客户已自定义品牌时直接呈现客户品牌），品牌文件缺失或损坏时全捕获并回退中性标题，绝不使 `/help` 与任一 `/api/help/*` 端点因品牌异常返回 500（保持登录故障 break-glass 可达）。禁止把品牌标题拼进手册正文 H1，避免出现「Lucy WebUI 系统使用与运维手册」式重复。
2. **MCP `initialize` `instructions` 散文中性化**：
   - 完整动态指引、1 秒截止基础回退指引（`data-qa-instructions.md` / `staticCoreRuleLines`）、`integration` 极简指引、指令标题（含 `# Lucy Data QA Runtime Instructions` 类标题）与角色感知加载失败回退文案中，凡描述平台自身的主语与自称（`Lucy`／`Lucy MCP Proxy`／`Lucy Proxy`／`Lucy 不推断追问`），统一改为中性表述 `"MCP 网关"` 或 `"服务端"`。
   - 会话内可见工具的 `description` 同步去自称（如 `through Lucy`、`Lucy guardrails`、`governed Lucy domain skill`），改为 `MCP 网关`／`服务端` 中性表述；工具入参示例与错误回执中的协议字段不改名；`serverInfo.name`（`lucy-mcp-proxy`）按 ADR-04 归 `REQ-0252` 中性化，`0.42` 原样冻结不改。
   - **主路径保护红线**：在 `REQ-0252`（`v0.45.0`）会话级 profile 协商落地前，`0.42` 指引中引用的**存量已上线工具名**（如 `lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_continue_question`）严禁被文本误替换为尚未实现的 `data_*` 名字；当 `LUCY_METRICS_MCP_ENABLED=1` 且指标工具可见时，指引仅引用抢救后的规范名 `metric_search` / `metric_get`。

## 核心流程（伪代码）

```text
runCodenameFreezeGate(workspace):
  BASELINE = readCodenameFreezeBaseline()  # webui/config/codename-freeze-baseline.json — the gate's sole list input (ADJ-002: no ToolRegistry in 0.42)
  for file in collectRuntimeAndHandbookFiles(workspace):
    if containsCaseInsensitive(file, "Project Lucy"):
      fail("R-FREEZE-01: internal codename 'Project Lucy' leaked to runtime/handbook")
  for tool in extractDeclaredMcpToolNames(workspace):
    if tool.startsWith("lucy_") and tool not in BASELINE.listedTools:
      fail("R-FREEZE-02: new lucy_* tool exposed in tools/list is forbidden")
  for header in extractProtocolHeaderConstants(workspace):
    if header.startsWith("x-lucy-") and header not in BASELINE.headers:
      fail("R-FREEZE-03: new X-Lucy-* header is forbidden")
  for key in extractSchemaTopLevelProtocolKeys(workspace):
    if key.startsWith("lucy_") and key not in BASELINE.protocolKeys:
      fail("R-FREEZE-03: new lucy_* schema protocol key is forbidden")
  for uri in extractResourceUriSchemes(workspace):
    if uri.startsWith("lucy-") and uri not in BASELINE.uriSchemes:
      fail("R-FREEZE-04: new lucy-* URI scheme is forbidden")
  # test-harness only: the frozen baseline must still match the real runtime tools/list
  assert baselineMatchesRuntimeToolsList(BASELINE, runtimeToolsListSnapshot)
  assert baselineHasNoStaleEntries(BASELINE, workspace)
  return pass

renderHelpHandbookH1(markdown):
  # 手册正文 H1：保持中性标题，绝不随品牌配置变化（SC-05）
  heading = extractFirstH1(markdown)
  return stripForbiddenPrefix(heading, "Project Lucy") ?? NEUTRAL_HANDBOOK_TITLE

renderHelpPageHeaderTitle(projectRoot):
  # 页头标题与机器索引导语：消费当前生效品牌标题，品牌不可读时回退中性标题（SC-02／SC-05）
  brandTitle = tryLoadEffectiveBrandingTitle(projectRoot) # never throws on IO error
  if brandTitle:
    return brandTitle + " · 系统使用与运维手册"
  return "系统使用与运维手册"

buildMcpInitializeInstructions(sessionIdentity, visibleTools):
  prose = loadNeutralizedCoreRules() # system self-references use "服务端" / "MCP 网关"
  assert noLucySelfReference(prose)  # zero "Lucy"/"Project Lucy" self-references outside frozen tool identifiers
  # Keep exact tool identifiers matching visibleTools so pure-MCP agents never call nonexistent tools
  if "metric_search" in visibleTools:
    prose = appendOptionalMetricGuidance(prose, ["metric_search", "metric_get"])
  return assembleRoleAwareScope(prose, sessionIdentity, visibleTools)
```

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|---|
| P1 问数方 | 问数面：Agent 握手指令含内部代号自称，开启指标灰度或接入包时面临新旧名称二次迁移；报告面：未触碰 | 问数面：存量纯 MCP 查数主路径 100% 保持不变，新增指标发现与客户端接入一次到位免受二次改名折腾；报告面：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-03、SC-04、SC-06、SC-07；无负向体验 |
| P2 治理方 | 查阅 `/help` 机器索引看到内部立项代号 `"Project Lucy"`，已配白标实例仍露馅立项名 | `/help` 立项代号清零并尊重当前品牌标题，治理配置与语义发布流程零额外负担 | ↑ | SC-02、SC-05；不增删导航与配置步骤 |
| P3 运维方 | 新特性持续引入 `lucy_*` 协议债务，增加后续版本升级兼容负担 | 静态冻名门禁在开发与 CI 期前置拦截新代号债务，部署脚本、环境变量与故障 break-glass `/help` 均不受影响 | ↑ | SC-01、SC-02、SC-08；不改 `LUCY_*` 运维环境变量 |
| P4 管理层 | 对外演示或交付材料（如 `/help` 索引）暴露内部立项代号 `"Project Lucy"`，损害产品专业度 | 内部立项全称清零，且未公开新接口提前统一至企业级中性命名 | ↑ | SC-01、SC-02、SC-06 |

## 夹具与验证边界

- 最低充分档：`lean`；选型只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。优先复用本机已有 Docker named volume，不触发 `target-3m`／`target-10k` 重灌。
- 容器生命周期：使用 `docker compose -f deploy/compose/<file>.yml -p <project>` 显式项目名管理；一次性验证用 `run --rm`，验证会话结束执行 `docker compose down` 保留卷。
- 验证分层：Day-0 先验纯 MCP 握手与一笔合法 `lucy_catalog` → `lucy_read_source` → `lucy_query` 查数成交，以及前台真实浏览器打开 `/help`（记录导航至主内容就绪耗时，与 `/api/help/*` 接口耗时分列）；Day-0 同时覆盖 `branding.yaml` 缺失与损坏两种负控下 `/help` 与 `/api/help/*` 仍 200 可达，匿名与登录态分列取证。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md` (including §2.7 品牌与功能协议解耦规范与冻名令).

New terms:
- None（本条仅清除内部立项代号 `"Project Lucy"` 并落地冻名门禁；运行时系统自称使用既有通用中文「服务端」「MCP 网关」，指标发现规范工具名 `metric_search`／`metric_get` 在 `REQ-0242` 同步登记）。

所有进入 WebUI 的英文技术标识（`MCP`、`Schema Manifest`、工具名、路径与 URL）继续严格保持 `translate="no"` 与 `notranslate`。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows

- [ ] `/help` 页面仅清理服务端输出与回退文案中的 `"Project Lucy"` 立项前缀，复用现有帮助中心布局、排版与共享组件，不新建自定义样式类。
- [ ] 不增删改任何一级分组、二级菜单项或页内分页 Tab。
- [ ] 技术术语与代码标识继续保持浏览器翻译防御；落地验证包含真实前台浏览器打开 `/help` 并与 API 耗时分列记录。

### Exceptions (If Any)

- 无。本条无新增视觉模式。

### Follow-up Needed

- 全站其余 6 处白标联动（浏览器 `<title>`、SMTP 邮件正文、业务页提示词等）由 `v0.43.0` [REQ-0261](lucy-20261212-configurable-system-branding-v2-spec.md) 统一承接。

## 交互合同

- 路由：/help
- 基准页：/skills
- 一件事：匿名或已登录用户打开帮助中心阅读系统手册与机器可读索引时，页面与索引标题不再暴露内部立项代号 Project Lucy，且文档检索与章节阅读保持完整可达。
- 状态：首访：正常展示去除了 Project Lucy 立项前缀的帮助中心首页与章节目录；空：不适用：帮助中心内置随包文档目录，正常构建不存在空手册集合；加载：异步读取章节正文时展示既有加载提示，不闪现 Project Lucy 字样；错误：品牌配置不可读时平滑回退中性手册标题而不报错，章节不存在时面板内明确提示原因并提供返回手册首页入口；0 条：关键词搜索无匹配时在面板内说明无匹配结果并提供清空搜索入口；成功：章节正文、机器索引入口与代码示例正常渲染且无 Project Lucy 立项代号残留；部分：不适用：单篇帮助章节读取为整体成功或错误，无部分字段拼接态。
- 主动作：保持帮助中心既有搜索与目录阅读结构，页头不新增 primary 主按钮；不做导航菜单增删或改写技术代码示例中的真实命令参数。
- 决定信息：帮助中心主标题、机器可读索引导语与回退标题均不含 Project Lucy，且未登录 break-glass 访问仍返回 200 可读内容。
- 术语：遵守术语标准 §2.7 冻名令，无新增界面概念，既有英文专业词已登记并保持翻译防御。
- 台账：无新台账
- 状态维度：文档加载状态与品牌标题回退彼此独立，同一状态维度不得互相否定。

## 元素清单

- E1｜/help｜首访｜帮助中心首页标题与导语区｜展示生效品牌或中性手册标题，不含 Project Lucy 立项前缀
- E2｜/help｜加载｜章节正文异步加载区域｜加载态平稳过渡，不出现 Project Lucy 占位闪烁
- E3｜/help｜错误｜异常回退与未知章节提示区｜品牌读取异常时回退中性标题仍可阅读，未知章节明确写明原因并可返回首页
- E4｜/help｜0 条｜帮助搜索零结果面板｜写明未找到匹配文档并提供清空搜索操作
- E5｜/help｜成功｜手册正文与机器可读索引区｜章节内容、代码块翻译防御及机器索引说明均无 Project Lucy 残留
- E6｜/help｜主动作｜帮助页头与搜索交互区｜保持既有阅读与搜索交互，不新增额外主按钮，不阻塞匿名救急访问
- E7｜/help｜决定信息｜页头主标题与索引摘要｜用户与编码工具读取到的系统手册标识一致且无内部立项代号泄露

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 3. 验收与完成定义（SC-01–SC-08）

| ID | 验收标准（可证伪断言） | 验证形态 |
|---|---|---|
| SC-01 | `lint:codename-freeze` 门禁生效：注入模拟的新增 `lucy_foo` 工具、`X-Lucy-Foo` 响应头、`lucy_foo_version` 协议键、`lucy-*` URI scheme 或运行时 `"Project Lucy"` 字符串时门禁以非零退出码拦截；§2.1 列明的存量泄漏点清零后当前基线全绿通过，冻结基线 `webui/config/codename-freeze-baseline.json` 只减不增且无僵尸条目，并在测试 harness 单测中与运行时真实 `tools/list` 暴露集断言对齐（0.42 不实现 `REQ-0252` ToolRegistry，Phase 1 落地后切换为注册表同源派生）；新增命令已登记 `docs/governance/test-layers-and-release-gates.md`。 | 单测 + 静态门禁 |
| SC-02 | 匿名与登录态访问 `/help` 页面及 `/api/help/llms.txt`／`llms-full.txt`／`nav`／`handbook`／`search` 机器端点时，返回内容与页面标题均不含 `"Project Lucy"`；当 `branding.yaml` 缺失或损坏时，`/help` 与全部 `/api/help/*` 端点仍返回 200 并使用中性回退标题，不阻断 break-glass 排障。 | 接口单测 + 前台浏览器（含计时） |
| SC-03 | MCP `initialize` 在完整动态指引、1 秒截止基础回退指引、`integration` 极简指引与角色感知加载失败回退四条路径下，输出的 `instructions`（含标题）均无 `Lucy`／`Project Lucy` 系统自称（已替换为中性 `"服务端"`／`"MCP 网关"`）；会话内可见工具 `description` 同样无自称，`lucy_*` 冻结工具标识符与协议键除外。 | Proxy 单测 |
| SC-04 | 主路径可用性正控：在 `0.42` 默认配置下，纯 MCP 客户端握手后按指令调用存量 `lucy_catalog` → `lucy_read_source` → `lucy_query` 完成授权事实查询并校验真值成交；指令中引用的存量工具名与本次会话 `tools/list` 100% 对齐，无悬空未上线工具名。 | Docker 纯 MCP 集成验证 |
| SC-05 | 已配置自定义品牌 `productTitle`（如 `"星辰数据平台"`）时，`/help` 页头标题与机器索引导语展示自定义品牌名且手册正文 H1 保持中性；未配置覆盖值时使用默认占位 `Lucy WebUI`；`branding.yaml` 不可读时回退中性标题且不报错。 | 单测 + 前台浏览器 |
| SC-06 | 联动 `REQ-0242` 抢救核对：当 `LUCY_METRICS_MCP_ENABLED=1` 且存在已认证指标时，`tools/list` 与运行时指引只暴露规范名 `metric_search`、`metric_get`（不列出 `lucy_metric_*`）；`tools/call` 直调旧名 `lucy_metric_search`／`lucy_metric_read` 走同一套同源 ACL 与轻元数据预算兼容返回，关闭开关或无已认证指标时规范名与旧名直调均被拒绝（不返回 200 空列表）；`acl.ts` 侧车清单、用量分类与未知工具拒绝指引同批更新，不因改名漏计或误引用旧名。 | 联动 Proxy 单测（与 REQ-0242 SC-14 同源） |
| SC-07 | 联动 `REQ-0254` 抢救核对：客户端接入包安装在非 `lucy-connect` 命名的受控目录（凭 `release.json` 清单归属 `packageKind` 标识＋供应方外部转交 `manifestSha256` 校验成交）且传入自定义 `--server-name` 时可正常完成登记、升级、诊断与精确移除；未传 `--server-name` 时保持默认 `lucy-<profile>` 占位兼容，既有 profile 与 `lucy-connect` 原目录升级不受影响。 | 联动 CLI 单测（与 REQ-0254 SC-21 同源） |
| SC-08 | `lint:spec-docs`、`lint:terminology`、`lint:ia-boundary` 全绿通过。 | 文档与术语门禁 |

## 4. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2.1-draft | 2026-12-13 | 终稿确权前评审修正（委托人复核意见，三条均属实）：伪代码清除 `toolRegistry.listedTools()` 残留、改为基线 JSON 驱动并把 headers／protocolKeys 拆为独立循环（对齐 §2.1 第 2 条与 ADJ-002）；`renderHelpEntryTitle` 拆为「手册正文 H1（中性）」与「页头／索引导语标题（品牌驱动）」两个输出（对齐 SC-05）；R-FREEZE-02 措辞去除「注册表声明」；R-FREEZE-03 补顶层键限定与存量合法键盘点防误拦说明。仅文档修订，不改运行代码、未执行 UAT |
| v0.2-draft | 2026-12-12 | 套件对抗审阅修订：冻名门禁补 `docs/SYSTEM_HANDBOOK.md` 扫描、`scripts` 存量泄漏清理清单、URI scheme 规则（R-FREEZE-04）与基线 JSON＋测试 harness 对齐（0.42 不实现 `REQ-0252` ToolRegistry，注册表收口归 Phase 1）；SC-02 端点改按现行 `/api/help/*` 路由并补品牌负控；SC-03 扩到指令标题／回退文案与可见工具 `description` 自称清零；SC-06 补用量分类与未知工具指引；SC-07 信任锚更正为清单归属＋外部摘要并登记包身份残留去向；对齐架构 v0.7：`serverInfo` 与注册表收口按 ADR-04 归 `REQ-0252`，`kx_*`／`sl_*` 新增冻结归 L4 命名规范；仅文档修订，不改运行代码、未执行 UAT |
| v0.1-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 快速止血与未公开接口抢救范围起草功能 Spec；仅文档落盘，未改运行代码、未执行 UAT |
