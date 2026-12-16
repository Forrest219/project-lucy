# 代号泄漏快速止血与未公开接口抢救 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.0 |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP ADR-04 · MCP Phase 1 · AR-04 · ADJ-001 · ADJ-002 |
| 稳定 ID | REQ-0260 |
| 日期 | 2026-12-16 |
| 目标版本 | v0.43.0 |
| 本次优化计划版本 | v0.43.0 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与未公开接口抢救；遵循术语标准 §2.7 可见性定级原则。P0 指显性可见性定级，列车容量归属 `v0.43.0`「同列车非核心」，不占核心止血槽位） |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-16 委托人授权收口；UAT Build 2 PASS，SC-01–SC-08 全绿，`mip exempt`）；≠ 可上线；≠ 发布取证 |
| 台账号 | 无 |
| 授权边界 | 功能合同已收口（S5）；本条收口不表示可上线。 |
| 测试套件 | [UAT-SUITE-CODENAME-STOP-BLEEDING](../qa/uat/suites/codename-stop-bleeding/suite.md) · PASS（[Build 2](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat-build2/report.md) · [首轮底账](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat/report.md)） |
| 需求正文 | [REQ-0260](../backlog/entries/REQ-0260-codename-leak-quick-stop-bleeding.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-codename-stop-bleeding-plan.md) |
| 关联套件 | [REQ-0242 指标只读 MCP 发现](lucy-20261211-metric-binding-mcp-spec.md) · [REQ-0254 接入 Skill](lucy-20261212-lucy-connect-skill-onboarding-spec.md) · [v0.43 品牌配置补全](lucy-20261212-configurable-system-branding-v2-spec.md) · [v0.45 非 MCP 契约去代号](lucy-20261212-system-contracts-decodenaming-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：v0.43.0 冻结新增代号，清理帮助中心与 MCP 指引自称，保护存量协议与合法问数，复验指标兼容性并完成接入包解耦。
- 本条出口：SC-01–SC-08，覆盖冻名门禁正负控、`/help` 机器与页面入口去 `"Project Lucy"`、MCP `initialize` 指令正文系统自称中性化、存量纯 MCP 问数主路径零回归及指标兼容与接入包解耦核对。
- 不在本条出口：已发布存量 MCP 工具（`lucy_query`、`lucy_catalog` 等）重命名、全站 6 处白标联动补全与 WebUI 客户端配置片段生成器 `setupAssistant.ts`（归 `v0.43.0` `REQ-0261`）、Eval YAML／HTTP 头／内置 Role ID 迁移（归 `v0.45.0` `REQ-0262`）、接入包身份名 `lucy-connect`（`release.json` `name`）与 `~/.config/lucy-connect` 状态目录（包身份名归 `REQ-0262` Wave P0，状态目录归 `REQ-0262` Wave P2）、MCP `initialize` `serverInfo.name` 中性化（`lucy-mcp-proxy` → `semantic-mcp-gateway`，架构 ADR-04 归 `v0.45.0` `REQ-0252`）与 Phase 1 工具注册表内部收口（归 `REQ-0252`）以及整候选跨模块发布取证。**客户端生成器边界声明**：WebUI 配置片段生成器（`setupAssistant.ts`，归 `REQ-0261` SC-05）与客户端接入包 CLI（`client-skills/lucy-connect`，归本条 SC-07 / `REQ-0254` SC-21）是两个独立生成器；接入包 CLI 支持显式 `--server-name` 优先，未传时保持 `lucy-<profile>` 占位兼容，两者均不得因服务端品牌变更静默改写用户本地既有宿主登记。
- 上线关系：本条收口不表示可上线。

## 1. 背景与 v0.43.0 止血边界

`Project Lucy` 是内部研发代号，此前在迭代中被误写入两类位置：① 应由客户品牌配置驱动的展示面；② 与系统名称无关的功能与协议契约。

0.42 冻结范围时已将本项顺延。0.43 沿用指标规范名，接入包仍须在公开分发前通过 SC-07。存量协议迁移继续独立推进。

本次覆盖以下四项。

| 止血项 | 现状问题 | `v0.43.0` 目标行为 | 风险与兼容性 |
|---|---|---|---|
| **1. 冻名静态门禁** | 无机器门禁拦截，新需求仍惯性新增 `lucy_*` 工具名与字段 | 建立基线白名单静态门禁：新增基线外 `lucy_*` MCP 工具、`lucy_*` YAML 协议顶层键、`X-Lucy-*` HTTP 头或用户可见 `"Project Lucy"` 直接失败 | 存量白名单精确冻结（只减不增），零运行时影响 |
| **2. `/help` 立项代号清理** | `docs/SYSTEM_HANDBOOK.md`（`/help` 手册事实源）标题与正文、`webui/server/help-pages.ts` 机器索引导语、`help.ts` 标题回退值均裸露 `"Project Lucy"` | 彻底移除 `"Project Lucy"` 立项前缀：手册正文 H1 改中性标题，页头与索引导语消费当前生效品牌标题（品牌不可读时回退中性「系统使用与运维手册」） | 零路由／章节锚点变更，`/help` 匿名与登录访问保持一致 |
| **3. MCP 运行时指令自称中性化** | `webui/config/data-qa-instructions.md`、`webui/server/proxy/` 指令拼装与标题（含 `# Lucy Data QA Runtime Instructions`、`Use the Lucy MCP Proxy tool surface` 等）及可见工具 `description` 写死 `"Lucy"` 系自称 | 将指令全文（含标题与回退文案）与可见工具 `description` 中的系统自称统一改为中性词 **`"服务端"` / `"MCP 网关"`**；`0.42` 现行已发布工具标识符（如 `lucy_query`、`lucy_read_source`）与协议键在文本中**原样保留**，确保与 `tools/list` 一致 | 零工具调用变化，消除系统提示词中的内部项目自称 |
| **4. 指标兼容与接入包解耦** | REQ-0242 已通过 S5，REQ-0254 SC-21 待实施 | 保留指标规范名和仅供调用的旧别名。以清单归属和外部摘要验证接入包，支持自定义服务名 | SC-06 定向回归，SC-07 验证原目录升级与非所属目录保护 |

## 2. 冻名门禁与运行时止血契约

### 2.1 冻名静态门禁（`lint:codename-freeze`）

1. **扫描范围与防自触发受控排除**：`webui/src/`、`webui/server/`、`webui/config/`、`client-skills/`、`scripts/` 与 `/help` 手册事实源 `docs/SYSTEM_HANDBOOK.md`。排除 `*.test.*`、`*.spec.*` 与必须保留代号讨论自由的治理与规范文档（`docs/governance/`、`docs/specs/`、`docs/plans/`、`docs/backlog/`、`docs/reviews/`、`webui/docs/`）；**精确受控排除仅限门禁自身实现文件 `scripts/gates/lint-codename-freeze.mjs` 与基线清单 `webui/config/codename-freeze-baseline.json` 两处路径**（门禁自身使用分段字面量／正则构造且不得借宽泛目录排除绕过；单测须正反验证真实仓库零自触发，且 `scripts/` 下其他文件注入 `"Project Lucy"` 或新增别名仍必败）。TS／JS 仅扫描字符串字面量与模板字符串（注释不参与判定），Markdown／YAML／HTML 全文视为内容。
2. **冻结基线、对比基准与动态集合语义**：
   - 基线单列 `webui/config/codename-freeze-baseline.json`（分组：`listedTools`／`callOnlyAliases`／`headers`／`protocolKeys`／`uriSchemes`），是门禁的唯一清单输入；初始基线随本条实施 PR 经人工逐条核对后入库 `main`。
   - **只减不增的客观对比基准**：后续 PR 门禁通过 `git show <baseRef>:webui/config/codename-freeze-baseline.json`（对比目标分支 `origin/main` 或 CI `base_sha`）计算集合差；任意分组中 `candidate - base` 非空（含新增条目或“删旧+增新”式重命名）即失败；仅允许删减（并发合并取目标分支最新基线为基准）。
   - **动态 `tools/list` 矩阵对齐语义**：测试 harness 单测构造覆盖全权限角色、受限只读角色及 `LUCY_METRICS_MCP_ENABLED=0/1` 的可控能力矩阵，分别断言：① 任一受限会话 `tools/list` 中的 `lucy_*` 工具必须是 `BASELINE.listedTools` 的**子集**（不要求受限会话等于全局全集）；② 全能力矩阵下各会话暴露 `lucy_*` 工具的**并集**必须与 `BASELINE.listedTools` **完全相等**（发现未登记工具报越界，发现基线多余条目报 STALE）；③ `callOnlyAliases` 严禁出现在任何会话的 `tools/list`，且通过定向 `tools/call` 路径断言其仍可识别（不再存在则报 STALE）。`REQ-0252` Phase 1 ToolRegistry 落地后，门禁切换为从注册表同源派生。
3. **拦截规则**：
   - **R-FREEZE-01（立项全称清零）**：扫描范围内出现大小写不敏感的 `"Project Lucy"` 立即失败（零基线豁免）。已知存量泄漏点须随本条一并清零：`docs/SYSTEM_HANDBOOK.md` 标题与正文首段、`webui/server/help.ts` 标题回退值、`webui/server/help-pages.ts` 机器索引导语、`scripts/smoke/fast-smoke.mjs` 帮助文本、`scripts/eval/eval-runner.mjs` USAGE 文本、`scripts/smoke/p1-agent-e2e.mjs` Agent 提示词。
   - **R-FREEZE-02（MCP 工具名与调用别名冻结）**：工具注册声明与运行时 `tools/list` 能力矩阵并集中的 MCP 工具名匹配 `/^lucy_/i` 且不在基线 `listedTools` 中，立即失败；新增未在 `callOnlyAliases` 登记的 `lucy_*` 调用别名同样拦截。`lucy_metric_search` 与 `lucy_metric_read` 仅允许登记在 `callOnlyAliases`（禁止出现在任何 `tools/list` 暴露集）。
   - **R-FREEZE-03（HTTP 头与协议顶层键冻结）**：新增匹配 `/^x-lucy-/i` 的 HTTP Header 常量，或匹配 `/^lucy_[a-z0-9_]+$/i` 的显式协议 Schema 顶层键且不在基线 `headers`／`protocolKeys` 中，立即失败。**边界唯一**：本规则仅扫描显式协议 Schema 顶层键与 HTTP Header 常量，**不扫描也不把业务配置中的 Role ID／连接 ID 等嵌套业务值混入 `protocolKeys`**（该类嵌套业务标识的去代号迁移归 `v0.45.0` `REQ-0262`）。
   - **R-FREEZE-04（URI scheme 冻结）**：新增 `lucy-*` MCP Resource URI scheme 或等价 URI 前缀且不在基线 `uriSchemes` 中，立即失败。
4. **基线保鲜（STALE 判定来源）**：`listedTools` 与 `callOnlyAliases` 的 STALE 以能力矩阵运行时单测为来源；`headers`、`protocolKeys`、`uriSchemes` 的 STALE 以代码静态提取集合为来源——基线中任意条目在对应提取集合中已不存在时门禁报 STALE 并要求删除，禁止保留僵尸条目。
5. **扫描边界**：本条只冻结内部立项代号（`lucy_` 工具名／头／键／scheme 与 `"Project Lucy"` 文案）；`kx_*`／`sl_*` 等客户与上游前缀的新增冻结归架构 §6.1 命名规范与 `REQ-0252` 准入评审，不并入本条扫描范围；存量协议值 `serverInfo.name`（`lucy-mcp-proxy`）按 ADR-04 原样冻结、中性化归 `REQ-0252`。

### 2.2 `/help` 与运行时 `initialize` 指令去代号规则

1. **`/help` 机器可读索引与回退标题**：
   - 机器可读端点为现行 `/api/help/llms.txt`、`/api/help/llms-full.txt`、`/api/help/nav`、`/api/help/handbook`、`/api/help/pages/:pageId` 与 `/api/help/search`（不新增端点）；`/help` 页面、`docs/SYSTEM_HANDBOOK.md` 正文及上述全部端点响应不得含 `"Project Lucy"`。
   - 手册正文 H1 与 `help.ts` 缺标题回退改为中性 `系统使用与运维手册`；`/help` 页头标题与机器索引导语遵循与 [REQ-0261 §2.1.1](lucy-20261212-configurable-system-branding-v2-spec.md#211-品牌配置受控读取状态表与-req-0260-统一) 完全一致的 6 态 `readBrandingState(projectRoot)` 规则：**`missing`（文件缺失）与 `valid_empty`（文件有效无覆盖）统一消费默认占位 `Lucy WebUI`**（与侧栏、登录页、`<title>` 一致，且默认值不落盘）；`valid_override` 消费生效自定义品牌；**仅当 `corrupted`（格式损坏）或 `unreadable`（路径不可读／IO 异常）时，不沿用陈旧缓存并安全回退中性标题 `系统使用与运维手册`**（保持 200 可达与 break-glass 排障可用）；文件修复后经缓存刷新（`recovered_after_refresh`）立即恢复生效品牌。禁止把品牌标题拼进手册正文 H1，避免出现「Lucy WebUI 系统使用与运维手册」式重复。
2. **MCP `initialize` `instructions` 散文中性化**：
   - 完整动态指引、1 秒截止基础回退指引（`data-qa-instructions.md` / `staticCoreRuleLines`）、`integration` 极简指引、指令标题（含 `# Lucy Data QA Runtime Instructions` 类标题）与角色感知加载失败回退文案中，凡描述平台自身的主语与自称（`Lucy`／`Lucy MCP Proxy`／`Lucy Proxy`／`Lucy 不推断追问`），统一改为中性表述 `"MCP 网关"` 或 `"服务端"`。
   - 会话内可见工具的 `description` 同步去自称（如 `through Lucy`、`Lucy guardrails`、`governed Lucy domain skill`），改为 `MCP 网关`／`服务端` 中性表述；工具入参示例与错误回执中的协议字段不改名；`serverInfo.name`（`lucy-mcp-proxy`）按 ADR-04 归 `REQ-0252` 中性化，本项原样冻结不改。
   - **主路径保护红线**：在 `REQ-0252`（`v0.45.0`）会话级 profile 协商落地前，本项指引中引用的**存量已上线工具名**（如 `lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_continue_question`）严禁被文本误替换为尚未实现的 `data_*` 名字；当 `LUCY_METRICS_MCP_ENABLED=1` 且指标工具可见时，指引仅引用已验证的规范名 `metric_search` / `metric_get`。

## 核心流程（伪代码）

```text
runCodenameFreezeGate(workspace, baseRef):
  # 权威细节以 §2.1 为准；本伪代码展示核心门禁与防自触发主路径
  BASELINE = readCodenameFreezeBaseline(workspace)  # webui/config/codename-freeze-baseline.json（精确受控排除之一）
  # fail-closed 读取目标分支基线：仅当目标分支尚不存在基线文件（首次建基线 PR）时允许跳过差集；任何 git 读取错误或后续基准缺失均失败退出
  baseLookup = readBaselineFromGitOrClassify(baseRef, "webui/config/codename-freeze-baseline.json")
  if baseLookup.status == "error":
    fail("R-FREEZE-BASE: failed to read base baseline from " + baseRef)
  if baseLookup.status == "found":
    for group in ["listedTools", "callOnlyAliases", "headers", "protocolKeys", "uriSchemes"]:
      if setDiff(BASELINE[group], baseLookup.data[group]) is non-empty:
        fail("R-FREEZE-BASE: baseline must be monotonically shrinking (add/rename forbidden)")
  # baseLookup.status == "absent_initial_bootstrap" 仅允许在首次建立基线时放行
  for file in collectRuntimeAndHandbookFiles(workspace, controlledExclude=["scripts/gates/lint-codename-freeze.mjs", "webui/config/codename-freeze-baseline.json"]):
    if containsCaseInsensitive(file, "Project Lucy"):
      fail("R-FREEZE-01: internal codename 'Project Lucy' leaked to runtime/handbook")
  for tool in extractDeclaredMcpToolNames(workspace):
    if tool.startsWith("lucy_") and tool not in BASELINE.listedTools:
      fail("R-FREEZE-02: new lucy_* tool exposed in tools/list is forbidden")
  for alias in extractDeclaredCallOnlyAliases(workspace):
    if alias.startsWith("lucy_") and alias not in BASELINE.callOnlyAliases:
      fail("R-FREEZE-02: new lucy_* call-only alias is forbidden")
  for header in extractProtocolHeaderConstants(workspace):
    if header.startsWith("x-lucy-") and header not in BASELINE.headers:
      fail("R-FREEZE-03: new X-Lucy-* header is forbidden")
  for key in extractSchemaTopLevelProtocolKeys(workspace): # 仅协议 Schema 顶层键，不含业务 Role/连接 ID
    if key.startsWith("lucy_") and key not in BASELINE.protocolKeys:
      fail("R-FREEZE-03: new lucy_* schema protocol key is forbidden")
  for uri in extractResourceUriSchemes(workspace):
    if uri.startsWith("lucy-") and uri not in BASELINE.uriSchemes:
      fail("R-FREEZE-04: new lucy-* URI scheme is forbidden")
  # test-harness 能力矩阵单测（全权限 / 受限只读 / 指标开关 0·1）：
  # 1) 任一会话 listedTools(session) ∩ /^lucy_/ ⊆ BASELINE.listedTools
  # 2) ⋃ listedTools(matrix) ∩ /^lucy_/ == BASELINE.listedTools（零漏登、零僵尸）
  # 3) BASELINE.callOnlyAliases ∩ ⋃ listedTools(matrix) == ∅，且定向 tools/call 均仍可识别
  assert verifyCapabilityMatrixAndStaleEntries(BASELINE, workspace)
  return pass

renderHelpHandbookH1(markdown):
  # 手册正文 H1：保持中性标题，绝不随品牌配置变化（SC-05）
  heading = extractFirstH1(markdown)
  return stripForbiddenPrefix(heading, "Project Lucy") ?? NEUTRAL_HANDBOOK_TITLE

renderHelpPageHeaderTitle(projectRoot):
  # 页头标题与机器索引导语：与 REQ-0261 §2.1.1 统一 6 态受控读取（SC-02／SC-05）
  state = readBrandingState(projectRoot) # missing | valid_empty | valid_override | corrupted | unreadable
  if state.kind in ["missing", "valid_empty", "valid_override"]:
    return effectiveProductTitle(state.config) + " · 系统使用与运维手册"
  # corrupted / unreadable: never reuse stale cache, degrade cleanly to neutral title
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
| P3 运维方 | 新特性持续引入 `lucy_*` 协议债务，增加后续版本升级兼容负担 | 静态冻名门禁在开发与 CI 期前置拦截新代号债务；`/help` 标题清除立项代号并在品牌文件损坏／不可读时回退中性标题仍 200 可达，部署脚本与 `LUCY_*` 环境变量保持兼容 | ↑ | SC-01、SC-02、SC-05、SC-08；不改 `LUCY_*` 运维环境变量 |
| P4 管理层 | 对外演示或交付材料（如 `/help` 索引）暴露内部立项代号 `"Project Lucy"`，损害产品专业度 | 内部立项全称清零，且未公开新接口提前统一至企业级中性命名 | ↑ | SC-01、SC-02、SC-06 |

## 夹具与验证边界

- 最低充分档：`lean`；选型只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。优先复用本机已有 Docker named volume，不触发 `target-3m`／`target-10k` 重灌。
- 容器生命周期：使用 `docker compose -f deploy/compose/<file>.yml -p <project>` 显式项目名管理；一次性验证用 `run --rm`，验证会话结束执行 `docker compose down` 保留卷。
- 验证分层：Day-0 先验纯 MCP 握手与一笔合法 `lucy_catalog` → `lucy_read_source` → `lucy_query` 查数成交，以及前台真实浏览器打开 `/help`（记录导航至主内容就绪耗时，与 `/api/help/*` 接口耗时分列）；Day-0 同时覆盖 `branding.yaml` 缺失与损坏两种负控下 `/help` 与 `/api/help/*` 仍 200 可达，匿名与登录态分列取证。

- [四组用例](../qa/uat/suites/codename-stop-bleeding/cases.md)覆盖 SC-01–08。环境就绪后首轮 5–10 分钟，计入功能验证 30 分钟目标。仅文案、描述与接入包改动不单建规模夹具、不做长稳。冻名与文案按 [MIP 分级验收](../governance/DEVELOPMENT.md#mip-分级验收)免独立 MIP，算法或并发变化按 [Plan](../plans/lucy-20261212-codename-stop-bleeding-plan.md#验收)追加专项。
- Help 须在取生效标题前保留 6 态受控读取状态（与 `REQ-0261` §2.1.1 统一：`missing`/`valid_empty` 消费默认占位 `Lucy WebUI`，`valid_override` 消费自定义品牌，`corrupted`/`unreadable` 禁止沿用旧缓存并回退中性标题，`recovered_after_refresh` 立即恢复）。现有 `loadBrandingConfig` 将 `ENOENT` 与路径异常折叠为空配置，实现时须区分 `missing` 与 `corrupted`/`unreadable`。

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
| SC-01 | `lint:codename-freeze` 门禁生效：注入模拟的新增 `lucy_foo` 工具、新增未登记 `lucy_foo_alias` 调用别名、`X-Lucy-Foo` 响应头、`lucy_foo_version` 协议顶层键、`lucy-*` URI scheme 或运行时／`scripts/`（门禁自身受控路径除外）的 `"Project Lucy"` 字符串时均以非零退出码拦截；正反单测证明门禁在真实仓库零自触发且不借宽泛排除绕过；通过对比目标分支基线校验 `candidate - base == ∅`（只减不增、禁重命名换项）且无僵尸条目；在覆盖全权限／受限只读／指标开关 0·1 的能力矩阵单测中，任一受限会话 `tools/list` 为 `listedTools` 子集、全矩阵并集等于 `listedTools`、`callOnlyAliases` 仅可直调不进 `tools/list`；新增命令已登记 `docs/governance/test-layers-and-release-gates.md`。 | 单测 + 静态门禁 |
| SC-02 | 匿名与登录态访问 `/help` 页面及 `/api/help/llms.txt`／`llms-full.txt`／`nav`／`handbook`／`search` 机器端点时，返回内容与页面标题均不含 `"Project Lucy"`；当 `branding.yaml` 处于 `corrupted` 或 `unreadable` 状态时，不沿用陈旧缓存，`/help` 与全部 `/api/help/*` 端点仍返回 200 并使用中性回退标题，不阻断 break-glass 排障。 | 接口单测 + 前台浏览器（含计时） |
| SC-03 | MCP `initialize` 在完整动态指引、1 秒截止基础回退指引、`integration` 极简指引与角色感知加载失败回退四条路径下，输出的 `instructions`（含标题）均无 `Lucy`／`Project Lucy` 系统自称（已替换为中性 `"服务端"`／`"MCP 网关"`）；会话内可见工具 `description` 同样无自称，`lucy_*` 冻结工具标识符与协议键除外。 | Proxy 单测 |
| SC-04 | 主路径可用性正控：在 0.43 候选默认配置下，分别覆盖全权限角色、受限只读角色及可选指标开关（开／关），纯 MCP 客户端握手后按指令调用存量 `lucy_catalog` → `lucy_read_source` → `lucy_query` 完成授权事实查询并校验真值成交；每次会话指令中引用的工具名均 100% 属于当次会话 `tools/list` 可见集合，无悬空或越权工具名。 | Docker 纯 MCP 集成验证 |
| SC-05 | 完整验证与 `REQ-0261` §2.1.1 统一的 6 态品牌读取：已配置自定义品牌 `productTitle`（`valid_override`）时，`/help` 页头标题与机器索引导语展示自定义品牌名且手册正文 H1 保持中性；`branding.yaml` 缺失（`missing`）或有效无覆盖（`valid_empty`）时统一使用默认占位 `Lucy WebUI`；`corrupted`／`unreadable` 时不沿用上一品牌并回退中性标题且不报错；修复刷新（`recovered_after_refresh`）后立即恢复生效品牌。 | 单测 + 前台浏览器 |
| SC-06 | 联动 `REQ-0242` 兼容回归：当 `LUCY_METRICS_MCP_ENABLED=1` 且存在已认证指标时，`tools/list` 与运行时指引只暴露规范名 `metric_search`、`metric_get`（不列出 `lucy_metric_*`）；`tools/call` 直调旧名 `lucy_metric_search`／`lucy_metric_read` 走同一套同源 ACL 与轻元数据预算兼容返回，关闭开关或无已认证指标时规范名与旧名直调均被拒绝（不返回 200 空列表）；`acl.ts` 侧车清单、用量分类与未知工具拒绝指引同批更新，不因改名漏计或误引用旧名。 | Docker MCP 正负控＋Proxy 单测（与 REQ-0242 SC-14 同源） |
| SC-07 | 联动 `REQ-0254` 公开分发前核对（独立于 `REQ-0261` WebUI 配置片段生成器）：客户端接入包安装在非 `lucy-connect` 命名的受控目录（凭 `release.json` 清单归属 `packageKind` 标识＋供应方外部转交 `manifestSha256` 校验成交）且传入显式 `--server-name` 时可正常完成登记、升级、诊断与精确移除；未传 `--server-name` 时保持默认 `lucy-<profile>` 占位兼容，既有 profile 与 `lucy-connect` 原目录升级不受影响，不因服务端品牌变更静默改写已有宿主登记。摘要错误或非所属非空目录须拒绝写入，保留原文件及其他登记。 | CLI 单测＋隔离集成（与 REQ-0254 SC-21 同源） |
| SC-08 | `lint:spec-docs`、`lint:terminology`、`lint:ia-boundary` 全绿通过。 | 文档与术语门禁 |

## 4. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0-s5 | 2026-12-16 | 正式 Docker UAT 首轮（`d509b3d1`）暴露 `OBS-01`（`chmod 000` 公开 `/api/branding` 陈旧缓存），修复（`135ce323`）后 Build 2 局部复验 B02+B05 307/307 PASS、C04 回归 22/22 PASS、清理通过；叠加首轮 A01/A03/A08/C06/D07 全绿，SC-01–SC-08 全部通过（`mip exempt`）。委托人授权收口至 S5（≠ 可上线） |
| v1.0 | 2026-12-16 | 按已确权 v1.0 合同实施冻名门禁、Help 6 态标题、MCP 指引与工具描述中性化、指标别名与接入包解耦定向回归；本地工程检查通过。正式 UAT NOT RUN，阶段记 S4.1 |
| v0.4-draft | 2026-12-16 | 按 Codex CLI 终审意见修订 B1（与 `REQ-0261` §2.1.1 统一 6 态受控品牌读取表，`missing`/`valid_empty` 消费默认占位 `Lucy WebUI`，仅 `corrupted`/`unreadable` 回退中性标题且不沿用旧缓存）、B3（补齐目标分支基线对比、`tools/list` 能力矩阵子集/并集语义、门禁自身精确防自触发路径及协议顶层键边界）、B5（拆清 `lucy-connect` CLI 与 `REQ-0261` WebUI 配置片段两个独立生成器，删除错链）、并收紧 P3 画像与 SC-04 受限角色矩阵；仅文档修订，维持 S1，未改运行代码 |
| v0.3-draft | 2026-12-14 | 更新 0.43 依赖与品牌回退判据，登记 lean 四组用例、证据复用和性能触发条件。仅文档修订。 |
| v0.2.1-draft | 2026-12-13 | 终稿确权前评审修正（委托人复核意见，三条均属实）：伪代码清除 `toolRegistry.listedTools()` 残留、改为基线 JSON 驱动并把 headers／protocolKeys 拆为独立循环（对齐 §2.1 第 2 条与 ADJ-002）；`renderHelpEntryTitle` 拆为「手册正文 H1（中性）」与「页头／索引导语标题（品牌驱动）」两个输出（对齐 SC-05）；R-FREEZE-02 措辞去除「注册表声明」；R-FREEZE-03 补顶层键限定与存量合法键盘点防误拦说明。仅文档修订，不改运行代码、未执行 UAT |
| v0.2-draft | 2026-12-12 | 套件对抗审阅修订：冻名门禁补 `docs/SYSTEM_HANDBOOK.md` 扫描、`scripts` 存量泄漏清理清单、URI scheme 规则（R-FREEZE-04）与基线 JSON＋测试 harness 对齐（0.42 不实现 `REQ-0252` ToolRegistry，注册表收口归 Phase 1）；SC-02 端点改按现行 `/api/help/*` 路由并补品牌负控；SC-03 扩到指令标题／回退文案与可见工具 `description` 自称清零；SC-06 补用量分类与未知工具指引；SC-07 信任锚更正为清单归属＋外部摘要并登记包身份残留去向；对齐架构 v0.7：`serverInfo` 与注册表收口按 ADR-04 归 `REQ-0252`，`kx_*`／`sl_*` 新增冻结归 L4 命名规范；仅文档修订，不改运行代码、未执行 UAT |
| v0.1-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 快速止血与未公开接口抢救范围起草功能 Spec；仅文档落盘，未改运行代码、未执行 UAT |
