# 普通查数不走全域元数据工具

| 元数据 | 内容 |
|---|---|
| 文档名称 | 普通查数不走全域元数据工具 |
| 文档类型 | Spec |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 KSC 问询 11386 的服务器审计（事件 90527、90528；旧拒绝码 `sensitive_metadata_forbidden:kx`）。本分支已收口的 [REQ-0142](lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md) 与 [P1-88](lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md)。同日交叉评审及对 v0.2 的复核（R-01、R-02、R-03）。错题 [lean UAT 放过规模故障](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)。委托人要求 UAT 改到规模档，多 Agent、多角色，并交叉核对两端日志 |
| 适用范围 | 功能合同已收口。≠ 可上线 |
| 输出位置 | docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md |
| 稳定 ID | REQ-0147 |
| 台账号 | 无 |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.2。功能合同已收口（[2026-12-02 收口记录](../reviews/2026-12-02-req0147-s5-closure-record.md)）；测试台 **PASS**（[规模档 OQM r0-04](../qa/uat/suites/ordinary-query-metadata/runs/2026-12-01-kscc-oqm-r0-04.md)）。本条收口不表示可上线 |
| 授权边界 | 终稿确权与开发授权见 Changelog。收口后运行代码改动须新授权；本条收口不表示可上线 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.2 | 2026-12-02 **功能合同收口（S3→S5）**：委托人批准批次计划 Wave A（D4＝凭现有规模档 PASS 直接收口）；[收口记录](../reviews/2026-12-02-req0147-s5-closure-record.md)。更正状态行误写的「UAT NOT RUN」为 INDEX PASS |
| v1.1 | 2026-12-01 开发授权成立（委托人会话明示「授权开工」）。按 Plan 第 1–5 步完成实现与单测（`acl.ts`／`mcp-proxy.ts`／问数指引两处＋`unscoped-metadata-denial.ts` 门禁工具集）；`cases.md`／`fixtures.md` 已补齐。阶段 S3。UAT NOT RUN。≠ 功能合同收口；≠ UAT PASS |
| v1.0 | 2026-12-01 委托人明示「授权定稿」。阶段 S2。合同正文沿用 v0.4。未获开发授权。≠ UAT PASS |
| v0.4 | 2026-12-01 按委托人要求改 UAT 环境。必做跑次在全局规模档，多 Agent、多角色，客户端记录与服务端访问日志交叉核对。lean 不得记 PASS。终稿未确权。未获开发授权 |
| v0.3 | 2026-12-01 按 v0.2 复核修订。未授予四个工具时的 `tool_forbidden` 在未过全库清单时也走无来源清单的正文；`acl.ts` 导出只读全库清单入口供拒绝正文复用。终稿未确权。未获开发授权 |
| v0.2 | 2026-12-01 按已接受的交叉评审修订。收窄 D4 的作用域；补拒绝顺序、`sl_validate` 修复载荷、零来源臂不得拼「可用连接」、中英同一命题、可打假的下一跳与三类未过门禁。终稿未确权。未获开发授权 |
| v0.1 | 2026-12-01 初稿。冻结未过全库清单身份的工具隐藏、拒绝正文和主路径仍可用 |

## 闭口层级

- 层级：功能合同
- 本条承诺：未通过 REQ-0142 `hasFullInventoryAccess` 的身份，在 `tools/list` 与 `initialize` 的可见工具里看不到 `entity_details`、`sl_validate`、`discover_data`、`dictionary_search`；角色已授予这些工具时，直调在字段暴露入场和表名解析之前拒绝。模型读到的拒绝正文不列出可用连接或可用来源，并指向已授权的查数工具。已授权来源上的 `lucy_catalog` → `lucy_read_source` → `lucy_query` 仍能返回事实行。
- 本条出口：SC-01 至 SC-08，以及测试台 `UAT-SUITE-ORDINARY-QUERY-METADATA`。
- 不在本条出口：资产敏感度标注与 Scoped／Unscoped 字段（REQ-0142 阶段二）；放宽全库清单门禁或字段暴露；修改第三方客户端或 KTX；重写 P1-88、REQ-0142 已 PASS 的跑次；把这四个工具从已通过全库清单的身份的清单里拿掉；改写 `explicit_table_required` 的既有可用来源正文；改写已通过全库清单、仅因角色未开放 `discover_data`／`dictionary_search` 的 P1-88 拒绝正文。
- 上线关系：本条收口不表示可上线

## 背景

2026-12-01 一次银行流水与余额问询跑在旧版本上。调用方角色名是 `lucy_admin`，但没过全域元数据门禁。`entity_details` 点了两张已授权表、`columns` 为空，被拒后模型看见「两表在可见清单内」，改调 `discover_data`，再次被拒。两次都未执行 SQL。真正取数发生在随后的 `lucy_read_source` 与 `lucy_query`。

新分支已经做到三件事：`discover_data` 与 `dictionary_search` 在未过全库清单时不进 `tools/list`；拒绝码改为 `unscoped_metadata_requires_full_inventory`；拒绝正文在来源清单之后写「请勿继续重试」。还没做到的是：`entity_details` 在解析到表名时仍按数据面工具放行；角色已经勾选的 `sl_validate` 也不会因未过全库清单而从清单消失；`sl_validate` 不在 `DENIAL_REPAIR_TOOLS` 里，直调被拒时拿不到同一份修复载荷。`entity_details` 与 `sl_validate` 会先进入 `admitToolsCallEntry`，可能先返回 `field_exposure_unavailable`。模型可读正文仍先贴「可用连接」和「可用来源」。问数指引把 `entity_details` 写成可在 `lucy_query` 之前做实体元数据核对。

`discover_data` 与 `dictionary_search` 的隐藏是 REQ-0142 已有行为，本条只回归。本条新藏的是 `entity_details`，以及角色已授予但未过全库清单时的 `sl_validate`。

## 决策

| 编号 | 决策 |
|---|---|
| D1 | 全库清单判定只使用 REQ-0142 的 `hasFullInventoryAccess`。拒绝码只使用 `unscoped_metadata_requires_full_inventory`。不新增判定函数，不新增拒绝码 |
| D2 | 未通过该判定的身份，`allowedToolNames()` 与 `initialize` 可见工具都不返回四个工具。`discover_data` 与 `dictionary_search` 保持 REQ-0142 的隐藏。`entity_details` 与角色已授予的 `sl_validate` 是本条新增隐藏。角色名是否为管理员不单独放行。`columns` 为空或已点表名都不构成例外。证明 `sl_validate` 被新藏的夹具必须是角色显式授予了它、且未过全库清单的身份；只读问答预设里本来就没有它，不能拿来当通过 |
| D3 | 角色已授予这四个工具、且未通过判定时，`tools/call` 在 `admitToolsCallEntry` 与表名解析之前返回 `unscoped_metadata_requires_full_inventory`，不先返回 `field_exposure_unavailable`，也不因点了表名走数据面放行。角色工具白名单里没有该工具时，仍返回 `tool_forbidden`；这种身份不得用来主张 SC-02。四个工具的 `unscoped_metadata_requires_full_inventory`，以及未通过判定时它们的 `tool_forbidden`／`tool_not_allowed`，都进入 `buildDenialRepairPayload`。`sl_validate` 因此纳入 `DENIAL_REPAIR_TOOLS`，或由上述原因码统一触发该函数。审计为拒绝且未执行，并按现行脱敏在 `argsSummary` 保留调用参数摘要 |
| D4 | 未通过判定时，四个工具的 `unscoped_metadata_requires_full_inventory`，以及四个工具的 `tool_forbidden`／`tool_not_allowed`，模型可读正文不得包含「可用连接」或「可用来源」，也不得把结构化字段里的连接名或 source 名写进正文。正文先列出四个禁止再调的工具名，再给出 `nextTools`。`nextTools` 是 `lucy_catalog`、`lucy_read_source`、`lucy_query` 与该身份 `allowedToolNames` 的交集，顺序不变。来源与连接只放在结构化字段。这包括默认问答预设未授予 `entity_details`／`sl_validate` 时的直调。已通过判定的身份不走这支：他们因角色未开放 `discover_data`／`dictionary_search` 的拒绝，保持 P1-88 现有正文，包括「可用来源」出现恰好一次，不得写成四个工具都不会成功。`explicit_table_required` 及其他非上述原因的权限拒绝保持既有正文，包括 REQ-0142 §3.3 第 5 点的可用来源建议 |
| D5 | 零已授权来源时仍使用现有 B15 的 `factualError`，不改写这句话本身。组装拒绝正文时，即使该身份仍有已授权连接，也不得在 B15 前后拼「可用连接」「可用来源」、连接名或 source 名，不得出现「请查询下方可用来源」 |
| D6 | `staticCoreRuleLines`（英文，`initialize` 在有可见目录或 Skill 时的主注入）与 `data-qa-instructions.md`（中文，目录与 Skill 皆空或构建失败时的回退，也是中文事实源）写同一命题并同时改。命题是：事实查数的列、粒度与度量只从 `lucy_read_source` 读取；`entity_details`、`sl_validate`、`discover_data`、`dictionary_search` 只有出现在本次 `tools/list` 中才可调用。删除「为了实体元数据可以在 `lucy_query` 之前调用 `entity_details`」。`lucy_explain_query` 只用于权限或 guardrail 诊断。两份漂移时，运行时以实际注入的那一份为准，单测必须两份都不含被删例外。本条不隐藏已通过全库清单身份的这四个工具 |
| D7 | 验收用脚本化 MCP 客户端，不用自由模型。环境是本机 Docker 的全局规模档，开跑前 `npm run uat:scale-baseline` 必须退出 0。用例分布在多个 Agent、多个正式角色上，不得用同一个 Token 轮换冒充。每个必做用例同时保留客户端调用记录和服务端访问日志，按同一次会话核对工具名、顺序、拒绝码和下一跳。只拿出一侧日志，或在 lean 上跑绿，都不得记 PASS。被拒后的下一次调用必须从该次响应的 `nextTools` 取出，不得写死一个与响应无关的工具名。动机日志里的银行表不进入夹具。规模档仍构造不出六条放行条件时，记 `BLOCKED` 并写明条款号，不得改判定函数，也不得改到 lean 上凑通过 |

## 范围

改动只在 Lucy 代理层与问数指引：

- `webui/server/proxy/acl.ts` 的 `allowedToolNames()` 与 `authorizeAndRewrite()`（四个工具在未过判定时的分支位于 `admitToolsCallEntry` 与表名解析之前）。同文件导出只读入口 `hasFullInventoryAccessForIdentity(identity)`，内部只调用现有 `hasFullInventoryAccess`，不另写六条条件
- `webui/server/proxy/mcp-proxy.ts` 的 `buildDenialRepairPayload()` 调用该入口判断未过全库清单，禁止在此文件复制判定。`sl_validate` 纳入 `DENIAL_REPAIR_TOOLS`，或对四个工具的 `unscoped_metadata_requires_full_inventory` 与未过门禁的 `tool_forbidden`／`tool_not_allowed` 统一进入该函数。只改本条作用域内的正文分支，以及 `staticCoreRuleLines`
- `webui/config/data-qa-instructions.md` 里与 D6 对应的那几句
- 获开发授权后，实现分支上的现行单测：只改本条作用域内「可用来源出现恰好一次」的断言

不改 WebUI 页面、导航、角色表单和 KTX。

## 非目标

- 不放宽全库清单的六条放行条件，不改字段暴露。
- 不为「只点了若干列」的 `entity_details` 单开一条仍可见的调用形。未过门禁即整工具不可见；角色已授予时直调即拒绝。
- 已通过全库清单的身份仍能看见并调用这四个工具。他们因角色未开放 `discover_data`／`dictionary_search` 而收到的拒绝正文仍按 P1-88。
- 不改 `explicit_table_required:<table>` 的既有正文。
- 不实现 REQ-0142 阶段二的敏感度标注。
- 不修改 P1-88、REQ-0142 的阶段、状态和已 PASS 跑次。

## 取代关系

自本 Spec 收口之日起，且只在下列范围内：

- REQ-0142「`entity_details`／`sl_validate` 无指定表分支不改变是否拦截」不再约束这两个工具对未过全库清单身份的可见性与直调结果。角色已授予时，点了表名也同样拒绝。
- 未过全库清单身份在这四个工具上的拒绝正文（含未授予时的 `tool_forbidden`）不出现来源清单和连接清单。已通过全库清单的 `discover_data`／`dictionary_search` 拒绝正文不在此列。`explicit_table_required` 的可用来源建议不在此列。结构化 `connections`／`sources` 仍返回。`nextTools` 按身份过滤、零来源走 B15 的 `factualError`，继续有效。

时序：

- 未获终稿确权并且未获开发授权之前，不改运行代码，也不改现行测试。
- 获开发授权之后，在本条实现分支更新受影响的单测。P1-88 与 REQ-0142 已 PASS 的历史跑次不改写。
- 上列新句子自本条 S5 收口起替代旧句。收口前，旧句仍是那两份已收口合同的正文。

## 核心流程（伪代码）

```text
HIDDEN = {entity_details, sl_validate, discover_data, dictionary_search}
NEXT = [lucy_catalog, lucy_read_source, lucy_query]

function visible(tool, permissions, runtime):
  if tool in HIDDEN and not hasFullInventoryAccess(permissions, runtime):
    return false
  return existingVisibility(tool, permissions, runtime)

function authorize(tool, args, permissions, runtime):
  if tool in HIDDEN and not hasFullInventoryAccess(permissions, runtime):
    # 位于 admitToolsCallEntry 与表名解析之前；不返回 field_exposure_unavailable
    if not roleGrants(tool, permissions):
      return deny("tool_forbidden")          # 不得用这种身份主张 SC-02
    return deny("unscoped_metadata_requires_full_inventory")
  return existingAuthorize(tool, args, permissions, runtime)

function denialText(reason, tool, permissions, runtime):
  full = hasFullInventoryAccess(permissions, runtime)
  unscoped = isUnscopedMetadataDenial(reason)
  uncheckedHidden = tool in HIDDEN and (reason is tool_forbidden or tool_not_allowed)
  if not (unscoped or (uncheckedHidden and not full)):
    return existingDenialText(reason)
    # 含 explicit_table_required 的可用来源，以及已过全库清单的拒绝正文（P1-88）
  allowed = allowedToolNames(permissions)
  nextTools = [t for t in NEXT if t in allowed]
  if permissions.sources is empty:
    text = b15FactualError()
    # 不在 text 前后拼接「可用连接」「可用来源」、连接名或 source 名
  else:
    text = "不要调用 entity_details、sl_validate、discover_data、dictionary_search。"
         + "当前身份下这些工具不会成功，不影响已授权数据源查询。"
    if nextTools is empty:
      text += "当前身份没有可替代的查数工具。"
    else:
      text += "下一跳：" + join(nextTools, " → ") + "。"
  # 四个工具的 unscoped，以及未过全库清单时的 tool_forbidden / tool_not_allowed，都走本载荷
  # 调用方用 hasFullInventoryAccessForIdentity(identity) 得到 full，不另写判定
  return { text, payload: { reason, connections, sources, nextTools } }
```

`hasFullInventoryAccess` 的六条条件以 REQ-0142 §3.2 为准，本伪代码不重写。

## 验收

| ID | 合同 |
|---|---|
| SC-01 | 未过全库清单的身份，`tools/list` 与 `initialize` 可见工具都不含四个名字。单测至少各有一个身份：表范围不全、最终行权限不是不限制、字段暴露不是 OPEN 或存在裁剪；其中至少一个角色名像管理员。另有一个身份被显式授予 `sl_validate` 且未过全库清单，清单里仍然没有它。只测「预设里本来就没有 `sl_validate`」不算通过 |
| SC-02 | 角色已授予该工具、且未过全库清单的身份，直调四个工具。其中包括 `entity_details` 已点明已授权表且 `columns` 为空，以及已授予的 `sl_validate`。均返回 `unscoped_metadata_requires_full_inventory`，不是 `field_exposure_unavailable`。审计为拒绝且未执行，`argsSummary` 按现行脱敏保留调用参数摘要。`sl_validate` 与另外三个工具一样带修复载荷。模型可读正文含四个工具名与「不影响已授权数据源查询」，含 `nextTools` 的序列。正文不含「可用连接」「可用来源」；结构化 `connections` 与 `sources` 里的每一项都不得作为子串出现在正文中。`lucy_read_source` 已授权时出现在 `nextTools` 中；四个隐藏工具都不在 `nextTools` 中。另有单测：默认问答预设未授予 `entity_details`／`sl_validate` 时直调得到 `tool_forbidden`，正文同样不含「可用连接」「可用来源」及具体名字，并含 `nextTools`。该单测不代替本行的未过全库清单且已授予身份 |
| SC-03 | 六条放行条件都为真的身份，仍能在 `tools/list` 看到 `discover_data`，并按现有数据面规则看到 `entity_details`。二者各一次直调都不被 `unscoped_metadata_requires_full_inventory` 拦住。放宽六条中的任何一条使本条通过，直接失败。规模档构造不出六条全真时，跑次与 INDEX 记 `BLOCKED` 并写明未满足的条款号，不得记 `PASS`，不得改到 lean 上记通过 |
| SC-04 | 未过全库清单的身份按清单调用：`lucy_catalog` 之后 `lucy_read_source` 再 `lucy_query`，在已授权 source 上返回至少一行。该会话的 `tools/list` 与服务端 `access_log` 都没有这四个工具。客户端记录与 `access_log` 的工具顺序一致 |
| SC-05 | 同一身份忽略清单、先直调已点明表的 `entity_details` 并被拒。断言该次响应的 `nextTools` 不含四个隐藏工具，且含 `lucy_read_source`。脚本从这次响应的 `nextTools` 取出 `lucy_read_source` 再调用并成功；响应里没有它则失败。不得使用与该次响应无关的写死工具名。`access_log` 的顺序是拒绝的 `entity_details`，然后放行的 `lucy_read_source`，中间没有 `discover_data` |
| SC-06 | `staticCoreRuleLines` 与 `data-qa-instructions.md` 都写明 D6 的命题，都不再保留「实体元数据可以在 `lucy_query` 之前调用 `entity_details`」。单测同时断言两处 |
| SC-07 | 零已授权来源时，正文含 B15 的 `factualError`，不含「可用连接」「可用来源」「请查询下方可用来源」，也不含连接名或 source 名。身份仍有已授权连接时同样如此 |
| SC-08 | SC-02 的拒绝之后，同一身份对已授权 source 的 `lucy_query` 仍返回事实行。门禁没有把主路径锁死 |

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：未过全库清单时仍可看见 `entity_details`；点了表会走数据面，拒绝正文里的来源清单会把下一次调用带向另一个元数据工具。事实行要等模型自己改走 `lucy_read_source` 才出现。**报告面**：未触碰 | **问数面**：清单里没有这四个工具；直调时的正文给出查数下一跳；已授权 source 仍能查到数。列、粒度、度量从 `lucy_read_source` 来。未过全库清单的身份不再经 `entity_details` 看物理实体画像；该调用留在仍看得见该工具的全库清单身份。取数主任务没有变难。**报告面**：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、SC-02、SC-03、SC-04、SC-06、SC-08。物理画像收窄是 2026-12-01 委托人批准新开套件时已确认的范围 | — |
| P2 治理方 | **权限授权面**：全库清单条件已由 REQ-0142 决定，WebUI 角色表单不因本条改写。**语义口径面**：语义文件与 WebUI 建模页不因本条改写 | 两面的 WebUI 与语义文件仍不改，不新增配置项，判定函数不变。MCP 清单里 `sl_validate` 的可见性变化记在 P1 问数面；六条都为真时该工具仍可调用 | P2·权限授权面 ＝／P2·语义口径面 ＝ | D1；SC-03。本条不改角色表单与语义文件 | — |
| P3 运维方 | **运行观察面**：普通查数会留下未执行的元数据拒绝；提前拒绝今天仍会把入参摘要写入审计。**交付运维面**：未触碰 | **运行观察面**：按清单问数的会话不再出现这四个工具的拒绝。直调被拒时审计仍为拒绝且未执行，`argsSummary` 仍保留入参摘要。**交付运维面**：不变 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-02、SC-04、SC-05 | — |
| P4 管理层 | 概览与审计摘要未因本条改口径 | 不改概览指标定义 | ＝ | 本变更不改概览页面与统计口径 | — |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None。模型可读正文只使用既有工具名，以及 REQ-0142 已有句「不影响已授权数据源查询」。不新增 WebUI 主术语，不把内部称呼「敏感元数据工具」写进正文。

## 交互合同豁免

- 原因：本条只改 MCP 工具可见性、拒绝正文和问数指引，不改变用户可见 WebUI 表面。
- 不改变：页面、导航、菜单、表单、按钮和现有 WebUI 错误提示。

## 测试台

[`UAT-SUITE-ORDINARY-QUERY-METADATA`](../qa/uat/suites/ordinary-query-metadata/suite.md)。环境是本机 Docker 全局规模档（[`scale-baseline.md`](../qa/uat/scale-baseline.md) §1）加纯 MCP。开跑前 `npm run uat:scale-baseline` 退出 0。至少 4 个不同 Agent、3 个不同正式角色。每个必做用例交叉核对客户端调用记录与服务端访问日志。不用自由模型。不把 KSC 银行表写入夹具。lean 跑次不得记 `PASS`（错题 [lean UAT 放过规模故障](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)）。OQM-01 未通过时整套不得记 `PASS`。规模档仍构造不出六条放行条件时，记 `BLOCKED` 并写明条款号，不得记 `PASS`，不得改判定函数。`cases.md` 与 `fixtures.md` 在获开发授权、进入实现之前补齐；定稿不补这两份。
