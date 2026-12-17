# REQ-0247 行权限产品缺口对照实验（A/B/C/D）：隔离栈一手证据

| 元数据 | 内容 |
|---|---|
| 文档类型 | 现场对照实验报告（产品缺口一手证据；不是功能 Spec，不构成开发授权或上线放行） |
| 稳定 ID | `REQ-0247`（工单 P1-1） |
| 版本 / 日期 | v0.1 / 2026-12-16 |
| 环境 | 本机隔离 compose 栈：`deploy/compose/docker-compose.demo.yml` + `inbox/req-0247-rowperm-exp/docker-compose.exp.yml`（仅覆盖镜像 tag），项目名 `lucy-req0247-exp`，WebUI `55967`／MCP `58967`／MySQL `53967`；镜像 `project-lucy:req0247-exp` 自当前 main `e5043910` 构建；Lucy `0.43.0`，bundled KTX `0.16.0`；演示数据 `dataforai.superstore_orders`（MySQL，1,000 行；`region` 4 值：East／Southwest／Northeast／Central South） |
| 隔离边界 | 未触碰任何既有运行容器、共享 `project-lucy:demo` 镜像 tag、共享数据卷或生产 `8276`；实验结束已 `down -v` 删除全部容器／网络／卷，临时状态目录与实验镜像 tag 已清理 |
| 原始证据 | `inbox/req-0247-rowperm-exp/evidence/`（`environment.json`、`setup-*.json`、`expA-metadata-path.json`、`expA-control-no-row-policy.json`、`expB-probe-call-response.json`、`expB-audit-rows.json`、`expC-row-scope-question.json`、`expC2-freshness-denied.json`、`expD-admin-verification.json`、`expD2-role-draft-preview-with-pmv2.json`、`expD3-playground-live-smoke.json`、`audit-rows-final.json`；均为脱敏后原文，不含 Token/Cookie 明文） |
| 前序文档 | [调用方归属与 xuhan 校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md) · [现场取证报告 v1.1](2026-12-16-req0247-ktx-probe-leak-forensics.md) · [REQ-0247 正文](../backlog/entries/REQ-0247-ktx-probe-column-compiler-leak-fix.md) |

> 部门/事业部类比：演示数据没有「事业部」字段，本实验用 `region`（大区）作为行权限「部门」维度的同构替身：受限角色锁 `region = 'East'`，越界问句改为「西南大区呢？有这个区的数吗？」。其余工具链、路由、门禁与错误文案均为最新 main 真实现场。

## 0. 一句话结论

行权限拦截引擎本身按预期生效（强制谓词确实注入上游 KTX：`filters: ["(superstore_orders.region = 'East')", …]`），但**受限身份在运行期拿不到它查数所需的字段元数据，也看不到自己的行范围**：

- `lucy_read_source`（官方推荐的字段/口径读取工具）在 `row_access: scoped` 源上被 `row_policy_requires_wrapped_tool` 拒绝，错误文案还自相矛盾地说「可用来源：superstore_orders。请改用当前角色已授权的来源：superstore_orders」；
- 被隐藏/拒绝的 `discover_data`、`entity_details` 拒绝文案把 Agent 导回 `下一跳：lucy_catalog → lucy_read_source → lucy_query`，而 `lucy_read_source` 在受限身份下恰好被拒 → **形成元数据死循环**；`lucy_catalog` 只给来源名与描述，不给列/度量，也不提示「该表有行权限限制」；对照组（无行权限角色）`lucy_read_source` 正常返回完整 YAML，证明断点只在行权限源；
- 越界问数 `region = Southwest` 在按维度的查询里返回 `scope_intersection_empty` 并说明与行权限范围无交集，但建议的 `next_tools` 正是同样被拒的 `lucy_read_source`／`lucy_freshness`；不带维度的聚合查询则返回单行 `[[null]]` 且不触发 `scope_intersection_empty`；`answer_verifiability` 只声明「行权限注入 1 条强制过滤（值已省略）」，没有专门的「我的行范围是什么」自查输出（值仅间接出现在 `sql` 文本里）；
- 管理员配置后的静态预览（`preview-row-policy`、`authorization-summary`、`row-policy/views`）能看到每角色/每 Agent 的 `rowGrant` 与 `finalRows`，但 `mcp-playground/acl-preview` 只答 allow/deny、不显示最终注入谓词（越界 `lucy_query` 直接答 allowed），且 `row_policy_requires_wrapped_tool` / `unscoped_metadata_requires_full_inventory` 在管理台标签为「未识别裁决原因」；`authorization-summary` 仍把运行期必拒的 `lucy_read_source`／`lucy_freshness`／`entity_details`／`sl_validate` 列成已授予能力；`live-smoke` 要求 Bearer Token 且只允许 `tools/list` — **管理员要验证「受限角色真跑一次越界查询会怎样」只能签发 PAT + curl（或外部 MCP 客户端）**；
- 最新 main 的 REQ-0259 失败解释把 `__probe__` 上游错误对 Agent 统一包装成中文通用反馈「失败原因尚未确认…请重试同一请求（保持相同请求条件）」并附 trace id，**不再把 `Available:` 全量列清单返回给 Agent**；审计 `decision_reason` 仍记 `upstream_error`，`error_detail` 只存 `[external_text bytes=333 sha256=…]` 占位；`__probe__` 探针请求依然被注入 `forced_filters` 并到达 KTX 校验；完整 `Available:` 文本仍出现在容器内 KTX MCP server 日志。

## 1. 实验布置

- 受限角色 `exp_sales_east`：`permission_model_version: 2`；`connections: ["demo-mysql"]`；`tableSelectors` 仅 `dataforai.superstore_orders`，`row_access: scoped`，`row_policy.predicates: [{field: region, op: eq, value: East}]`；`tools` 显式授予 `connection_list, lucy_catalog, lucy_read_source, lucy_query, lucy_explain_query, lucy_freshness, discover_data, entity_details, dictionary_search, sl_validate, lucy_begin_question, wiki_search, wiki_read`。
- 受限 Agent `exp_east` + 实验专用 PAT `exp-east-pat`（仅存在于临时状态，证据文件已脱敏）。
- 无行权限对照组 `exp_sales_all`／Agent `exp_all`：工具集完全相同，仅 `row_access: all`。
- 所有调用经隔离 MCP 端点 `http://127.0.0.1:58967/mcp`（JSON-RPC `initialize` → `tools/list` → `tools/call`）；审计取自容器内 `/data/lucy/.ktx-ui/audit.sqlite` 只读查询。

## 2. 实验 A：受限角色元数据路径

| 调用 | 结果 | 关键原文/字段 |
|---|---|---|
| `tools/list` | 200，**10 个工具** | `connection_list, wiki_search, wiki_read, lucy_catalog, lucy_read_source, lucy_query, lucy_explain_query, lucy_freshness, lucy_begin_question, lucy_continue_question`。角色 `allow.tools` 里的 `discover_data / entity_details / dictionary_search / sl_validate` **未出现在 tools/list** |
| `lucy_catalog` | 200 | 仅 `connections:["demo-mysql"]`、`sources:[{sourceName:"superstore_orders", table:"dataforai.superstore_orders", description:"Demo 超市订单 ODS 明细表"}]` 与 examples；**无列/度量信息，无任何行权限限制提示** |
| `lucy_read_source` | 200，`isError: true` | `data.reason = "row_policy_requires_wrapped_tool"`；文案：「可用连接：demo-mysql。 可用来源：superstore_orders。 请改用当前角色已授权的来源：superstore_orders。」+ REQ-0259 通用授权反馈「请向负责人员说明本次问询所需的访问权限范围…」；**不提示行权限，也不给替代路径** |
| `lucy_explain_query`（范围内/越界过滤） | 200 | `allowed:true`，`forcedPredicateAst.forcedFilters = or:[{and:[{field:"superstore_orders.region", op:"eq", value:"East"}]}]`，`note` 说明本地诊断、行策略由 Proxy 自动强制；越界过滤 `Southwest` 同样 `allowed:true` 且强制谓词仍只显示 East；无上游执行 |
| `discover_data` / `entity_details` / `dictionary_search` / `sl_validate` 直调 | 200，`isError: true` | `data.reason = "unscoped_metadata_requires_full_inventory"`；文案：「不要调用 entity_details、sl_validate、discover_data、dictionary_search。当前身份下这些工具不会成功，不影响已授权数据源查询。**下一跳：lucy_catalog → lucy_read_source → lucy_query。**」+ REQ-0259 通用权限反馈 |

**对照（无行权限 `exp_all`，同一工具集）**：`tools/list` 同样只列 10 个工具（全域元数据工具被隐藏与行权限无关）；`lucy_read_source` **成功返回完整 YAML**（5,589 字符，含 `columns` 列清单）；`discover_data`／`entity_details` 仍被 `unscoped_metadata_requires_full_inventory` 拒绝；不带过滤的 `lucy_query` 返回 4 个大区（Central South / East / Northeast / Southwest）。

**A 组结论**：受限身份的「正常元数据路径」不畅通：

1. `lucy_catalog` 可用但不给列定义；唯一官方的 schema 读取工具 `lucy_read_source` 在 scoped 源被 `row_policy_requires_wrapped_tool` 关闭；
2. 全域元数据工具（`discover_data` / `entity_details`）被全库清单门禁隐藏，其拒绝文案把 Agent 指向被拒的 `lucy_read_source` → 死循环；
3. `lucy_read_source` 的拒绝文案把「来源已被授权」与「请改用已授权来源」写在同一句，且不说明是行权限拦截（`权限拒绝 / 向负责人员说明访问权限范围` 也不指向任何可用工具）；
4. 唯一能确认「该表有行权限」的是 `lucy_explain_query`（返回 `forcedPredicateAst` 与 `finalRowsNonTrue:true`），但它不是元数据工具，`catalog`/`read_source` 都不提示存在行限制，也没有任何工具直接返回「本表的行范围是什么」。

## 3. 实验 B：`__probe__` 探针回执与审计（最新 main，含 REQ-0259）

四种形态（均来自受限角色 `exp_east`，会话 `initialize` 后）：

| 标签 | `lucy_query` 入参 | MCP 结果文本（完整） | `data.reason` | 审计 `dec` |
|---|---|---|---|---|
| B1 | `measures:["total_sales"], dimensions:[{field:"superstore_orders.__probe__"}]` | 「本次问询未能完成，失败原因尚未确认。本次问询已执行，但受影响部分未返回数据结果。下一步：请重试同一请求（保持相同请求条件）；若再次失败，请将追踪编号交给负责人员。（追踪编号：trace_529d16df-…）」 | 无（`feedback.category="unknown"`，`recovery={owner:"operations", action:"retry_same_request", phase:"executing", executionStatus:"failed"}`） | `upstream_error` |
| B2 | `measures:["count(superstore_orders.__probe__)"]` | 同 B1 通用反馈（trace_8b894140-…） | 无（同 B1） | `upstream_error` |
| B3 | `measures:[{expr:"count(superstore_orders.__probe__)", name:"probe_cnt"}]` | 「可用连接：demo-mysql。 可用来源：superstore_orders。 请改用当前角色已授权的来源：superstore_orders。」+ 通用授权反馈 | `invalid_arguments`，`failureDimension:"权限拒绝"` | `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`（`outcome=denied`） |
| B4 | `filters:[{field:"__probe__", op:"eq", value:"x"}]` | 同 B1 通用反馈（trace_c3f61e88-…） | 无（同 B1） | `upstream_error` |

审计库原文（`access_log`，`user_id=exp_east`）：

- B1（id 26）：`outcome=error`, `decision_reason=upstream_error`, `error_detail=[external_text bytes=333 sha256=f4f9467f…]`；`args_summary` 含 `filters:{kind:"list",count:1,items:[{kind:"expression",length:35}]}`（无独立 `forced_filters` 键）。
- B2（id 27）：`outcome=error`, `decision_reason=upstream_error`, `error_detail=[external_text bytes=333 sha256=c525b7b5…]`；`args_summary` **含 `forced_filters:{"or":[{"and":[{"field":"superstore_orders.region","op":"eq","value":"East"}]}]}`**。
- B3（id 28）：`outcome=denied`, `decision_reason=invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`, `error_detail=` 同串。
- B4（id 29）：`outcome=error`, `decision_reason=upstream_error`, `error_detail=[external_text bytes=333 sha256=8ae14b65…]`；`args_summary` 的 `filters.items` 含强制表达式 + `{field:"superstore_orders.__probe__", op:"eq", valueCount:1}`。

容器内 KTX MCP server 日志（`tool.start` / `tool.end`）显示：

- 上游 `sl_query` 参数中强制谓词已生效：`filters:["(superstore_orders.region = 'East')", …]`（B1/B2/B4 均注入；即使探针字段非法也到达 KTX 源校验）；
- `tool.end` 的原始 `err.message` 仍为：`Column '__probe__' does not exist in source 'superstore_orders'. Available: batch_id, category, city, country_region, created_at, customer_id, customer_name, discount, is_deleted, order_count, order_date, order_id, order_year, postal_code, product_id, product_name, profit, profit_margin, province, quantity, region, row_hash, row_id, sales, segment, ship_date, ship_mode, source_file, source_row_number, source_sheet, source_system, sub_category, total_profit, total_sales, updated_at`（35 项全量列清单）。

**B 组结论**：

1. 最新 main 的 MCP 工具回执**不再吐出 `Available:` 全量列**（被 REQ-0259 反馈层包装成通用中文「失败原因尚未确认…请重试同一请求」），但该恢复指引对「字段名写错/占位字段」不可操作，也不提示改用 `lucy_catalog`/`lucy_read_source`/`lucy_explain_query`，Agent 拿不到任何纠偏信号（且 `retry_same_request` 必然重复失败）；完整 `Available:` 仍留在 KTX 日志，仅取证/运维可见。
2. 审计 `decision_reason` 对真实到达 KTX 的探针仍记 `upstream_error`（未区分「调用方非法字段」与「上游故障」）；`error_detail` 只剩 `[external_text bytes=333 sha256=…]` 占位，无法在审计里看到列清单，也无法与 KTX 日志文本直接比对（字节数/哈希均与日志 err.message 不相同：日志 485 字节，审计占位 333 字节）。
3. 行权限强制谓词在探针请求上照常注入（`forced_filters` 出现在 B2 `args_summary`；B1/B4 以 `filters` 表达式体现；KTX 参数日志均见 `(superstore_orders.region = 'East')`）。
4. B3 是另一种错位：`measures[].expr` 在 scoped 源被行权限形状校验拒绝（`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`），但失败分类为「权限拒绝」、文案还说「请改用当前角色已授权的来源」，而该来源正是被拒对象 — 表达形状错误被包装成权限错误。

## 4. 实验 C：越界部门问数体验（锁 East 问 Southwest）

| 调用 | 结果 | 披露情况 |
|---|---|---|
| `lucy_begin_question`「西南大区呢？有这个区的数吗？」 | 200 `{"ok":true,"correlationKey":"lucy_rec_…","inquiryNo":6,"note":"Question registered without opening a budget window."}` | 无任何行范围提示 |
| `lucy_query`（dimensions region + filter region=Southwest） | 200，`rows:[]`、`totalRows:0`；`next_step.kind="scope_intersection_empty"` | 有明确披露：「本次查询返回 0 行：**当前的等值过滤与该角色的行权限范围没有交集**，或同一字段的多个等值条件互相矛盾。」建议「移除或调整与行权限范围冲突的等值过滤条件…」；但 `next_tools:["lucy_read_source","lucy_freshness"]` **两者在本角色下均被 `row_policy_requires_wrapped_tool` 拒绝**；`answer_verifiability.caliber.systemConstraints=[{kind:"row_policy", summary:"行权限注入 1 条强制过滤（值已省略）", omitted:true}]`；`sql` 字段实际含 `WHERE (superstore_orders.region = 'East') AND superstore_orders.region = 'Southwest'` |
| `lucy_query`（不加 filter，按 region 分组） | 200，`rows:[["East","550670.8159"]]`、`totalRows:1` | 仅 `systemConstraints` 声明「行权限注入 1 条强制过滤（值已省略）」；没有「你的可见范围是 East」的显式字段（值只出现在 `sql` 文本的 `WHERE (…region = 'East')`） |
| `lucy_query`（只查 measure `total_sales` + filter Southwest，无维度） | 200，`rows:[[null]]`、`totalRows:1` | **无 `next_step`、无 `scope_intersection_empty`**；仅 `systemConstraints` 提示存在行权限强制过滤；`sql` 同样含 East AND Southwest。按结果形态看是一条 `null` 汇总行，容易被解读为「没数据」而非「无权限交集」 |
| `lucy_explain_query`（同上 filter） | 200 | `forcedPredicateAst` 显示 East，`allowed:true`、`wouldDeny:false` — 只有主动调用该诊断工具才能清楚看到强制谓词 |
| `lucy_freshness` | 200，`isError:true` | `reason=row_policy_requires_wrapped_tool`，无来源指引（进一步证实 `scope_intersection_empty.next_tools` 推荐了死路） |

**C 组结论**：

1. 带维度的等值越界查询**有**行权限交集披露（`scope_intersection_empty`，比「静默 0 行」好），但不带维度的聚合越界查询（最接近「边缘云事业部呢？有这个部门的数吗？」这种只要一个数的问法）不是空行而是 `[[null]]`，**不触发任何 `next_step`**，只剩一条省略取值的 `systemConstraints` 提醒；
2. 被披露的「行范围取值」只在 `sql` 文本里间接可见，`answer_verifiability.caliber.systemConstraints` 明确 `omitted:true`；Agent/用户没有「我的行范围是什么」的自查出口（除非主动 `lucy_explain_query`，而它按文档定位是诊断工具，不是常规前置 dry-run）；
3. `scope_intersection_empty` 给出的两个 `next_tools`（`lucy_read_source`、`lucy_freshness`）在本角色下都被 `row_policy_requires_wrapped_tool` 拒绝 → 建议动作不可执行，Agent 容易继续用 `lucy_query` 试字段（即生产里看到的 `__probe__` 行为）。

## 5. 实验 D：管理员配后验证路径（仅管理端 API，不签业务 PAT）

实际调用与观察（owner 管理员会话；`expD-admin-verification.json`、`expD2-…json`、`expD3-…json`）：

| 管理端能力 | 实测 | 结论/缺口 |
|---|---|---|
| `GET /api/admin/row-policy/views/tables?restricted=true` | 200；返回 `superstore_orders` 条目：`roleCount:3, agentCount:2, restricted:true, effectiveRowGrant:{kind:"all"}, grantStatus:"all"` | 表格级聚合只看得到「有人受限」，跨角色并集使 `effectiveRowGrant` 仍为 `all`（含 `demo_readonly`/`lucy_admin` 的 all 授权），容易被误读成全表无行限制 |
| `GET /api/admin/row-policy/views/table?...` | 200；按角色列出：`exp_sales_east: rowAccess=scoped, inlinePredicates=[{field:region, op:eq, value:East}], rowGrant={kind:"scoped", predicates:[…East]}`；`effectiveRowGrant:{kind:"all"}` | **静态配置可核对**：能精确看到每个 Role 的谓词与规范化 `rowGrant` |
| `GET /api/admin/row-policy/templates` | 200，`templates:[]` | 模板读模型可用（本实验未用模板） |
| `GET /api/admin/authorization-summary/role/exp_sales_east`／`/agent/exp_east` | 200；`headline.scopedTableCount:1`；`capabilities` 共 6 个：`entity_details, lucy_explain_query, lucy_freshness, lucy_query, lucy_read_source, sl_validate`，每个 `rowGrant`/`finalRows` 都是 scoped East | **能验「配置上被授予什么」**；但把运行期必拒的 `lucy_read_source`/`lucy_freshness`/`entity_details`/`sl_validate` 也列成 granted 能力，**摘要与运行期 `check()` 判定不一致** |
| `GET /api/admin/roles/exp_sales_east` | 200；`data.role` 只有 `{description, allow}`，**无 `permission_model_version` 字段** | 把 `data.role` 原样回传给 `POST /api/admin/roles/_preview` 或 `authorization-summary/role/:id/preview` 会 400 `INVALID_ROLE: permission_model_version 1 forbids scoped/row_policy (v1_scoped_forbidden)`；手工补 `permission_model_version: 2` 后两者恢复 200（可返回 `candidateDigest` 与草稿 `rowGrant`）— 角色读模型/写预览回环存在字段缺口 |
| `POST /api/admin/roles/preview-row-policy`（committed role） | 200；`confirmation.affectedAgentIds=["demo_agent","exp_east"]`；`finalRowsByAgent` 中 `exp_east: scoped East`、`demo_agent: all`；返回 `previewProof` 等五摘要 | **能静态验「保存前最终行约束」**，但只对配置/影响面，不执行查询 |
| `POST /api/admin/mcp-playground/acl-preview`（`lucy_read_source`） | 200；`allowed:false, decisionReason:"row_policy_requires_wrapped_tool"`，**`decisionReasonLabel:"未识别裁决原因"`**；remediation 只给「编辑 Role 表范围」 | 管理员能看到被拒但看不到人话原因；且 `effectivePermissions.tools` 列出了运行期 `tools/list` 实际隐藏的 `discover_data`/`entity_details`/`dictionary_search`/`sl_validate`（管理端视图与运行期可见工具不一致） |
| `acl-preview`（`lucy_query` 越界过滤 `region=Southwest`） | 200；**`allowed:true, decisionReason:"allowed"`**；响应不含 `forced_filters`／最终谓词（只有 role/连接/表摘要） | 越界查询在 ACL 预览里直接显示「允许执行」，管理员无法从该端点看到「会被强制注入 region=East」或「结果必为空」 |
| `acl-preview`（`lucy_explain_query` 越界、`discover_data`） | 前者 allowed；后者 `allowed:false, reason:"unscoped_metadata_requires_full_inventory"`，同样 `decisionReasonLabel:"未识别裁决原因"` | 同上的标签/信息缺口 |
| `POST /api/admin/mcp-playground/live-smoke` 无 Token | 400 `bad_request 缺少 Bearer Token` | 受控试调不能匿名/仅凭管理员会话运行 |
| `live-smoke` 带 Token + `tools/list` | 本机隔离端口映射下 502 `upstream_error fetch failed`（容器内访问 advertised 的 `127.0.0.1:58967` 主机端口不可达；这是本实验 compose override 的副作用，非产品主结论） | 带 Token 的 `tools/list` 试调路径存在但在该端口映射下不可用；**仅 `tools/list`**：`tool:"lucy_query"` 或 `method:"tools/call"` 均 400「受控试调仅允许 tools/list」（源码同约束） |
| `GET /api/admin/mcp-tools` | 200；列全局工具与 `globalDenied` 标记（`sl_query`/`sl_read_source` globalDenied true 等） | 不是按 Agent 的有效权限；不能替代运行期验证 |

**D 组结论**：管理员当前能验到 **静态配置层**（每角色/每 Agent 的 `rowGrant`/`finalRows`、保存前预览确认、影响面、snapshot 摘要），但验不到 **运行期行为层**：

- 没有「以某 Agent 身份执行一次 `lucy_query`／`lucy_explain_query`／越界边界查询并看到返回形态」的管理端 API；
- `acl-preview` 只回答 allow/deny 且不返回注入谓词，还把越界 `lucy_query` 判成允许；`live-smoke` 需要 Bearer Token 且仅接受 `tools/list`；
- 要验证「锁 East 后问 Southwest 会怎样 / 元数据工具是否被拒 / `__probe__` 会返回什么」，当前唯一路径就是**签发临时 PAT + 写 curl 或外部 MCP 客户端**（与生产 `xuhan` 用 8 个 `verify-*` 令牌 + curl 的行为一一对应）；
- 管理台自身存在多处「配置视图 ↔ 运行期判定」不一致：`authorization-summary` 把运行期必拒的 4 个工具列为 granted、`acl-preview` 的 `effectivePermissions.tools` 列出自 `tools/list` 隐藏的工具、`row_policy_requires_wrapped_tool` 与 `unscoped_metadata_requires_full_inventory` 的 `decisionReasonLabel` 为「未识别裁决原因」、角色 GET 响应缺少 `permission_model_version` 导致读→预览回环 400。

## 6. 产品缺口证据汇总（对应三个结构性问题）

| 结构性问题 | 本实验一手证据 | 证据文件 |
|---|---|---|
| 1. 缺「行权限配后一键验证/仿真」 | D：静态预览可用，但无「以 Agent 身份运行查询/仿真边界」API；`acl-preview` 越界查询答 allowed 且无谓词；`live-smoke` 限 `tools/list` 且要 Token；要验运行期只能发 PAT+curl。C：聚合越界返回 `[[null]]` 不触发 `scope_intersection_empty`，配置者若不真跑一遍很难发现。 | `expD-admin-verification.json`, `expD2-…json`, `expD3-…json`, `expC-row-scope-question.json` |
| 2. 受限用户/Agent 对「自己能看哪些表、被锁在什么行范围」缺乏自查 | A：`tools/list` 隐藏全域元数据工具；`lucy_catalog` 无列/度量和行限制提示；`lucy_read_source` 在 scoped 源被 `row_policy_requires_wrapped_tool` 拒绝且文案自相矛盾；`discover_data/entity_details` 的拒绝文案把 Agent 导回被拒的 `lucy_read_source`（死循环）；对照组证明仅行权限导致断点。C：`scope_intersection_empty.next_tools` 推荐的两个工具均被同一门禁拒绝；行范围值在 `systemConstraints` 被 `omitted:true`，只在 `sql` 中泄露；无「我的行范围」工具。B：Agent 拿到的探针回执是「失败原因尚未确认…请重试同一请求」，没有纠偏到元数据工具的指引。 | `expA-metadata-path.json`, `expA-control-no-row-policy.json`, `expB-probe-call-response.json`, `expC-row-scope-question.json`, `expC2-freshness-denied.json` |
| 3. 令牌用途隔离与签发审计可追溯 | 本轮 A–D 未单独做令牌签发审计实验；但 D 证明「管理员无运行期验证入口 → 只能签发临时 PAT + curl」是临时令牌/验证脚本激增的直接诱因；`rowperm-verify-20261118` 的令牌与签发人问题仍按[调用方归属与 xuhan 校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)推进。 | 见校对清单 |
| 附加：错误归类与可操作恢复 | B：`__probe__` 触发 KTX 源校验错误在审计仍记 `upstream_error`；MCP 回执被 REQ-0259 归为 `category:"unknown"`、`action:"retry_same_request"`，对确定性字段错误是误导；`measures[].expr` 在 scoped 源被拒（`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`）却以「权限拒绝 / 请改用已授权来源」表述。 | `expB-probe-call-response.json`, `expB-audit-rows.json`, `audit-rows-final.json` |

## 7. 代码定位（审阅用）

- `row_policy_requires_wrapped_tool` 判定：`webui/server/proxy/acl.ts:6089-6096`（`ROW_POLICY_UNWRAPPED_TOOLS` 包含 `lucy_read_source` 等；命中即拒绝）
- 全域元数据隐藏/拒绝与「下一跳：lucy_catalog → lucy_read_source → lucy_query」：`webui/server/proxy/mcp-proxy.ts:8449-8530`、`webui/server/proxy/unscoped-metadata-denial.ts:1-24`
- `measures[].expr` scoped 拒绝原因：`webui/server/proxy/row-policy.ts:626`（`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`）
- 审计 `error_detail` 外部文本占位：`webui/server/proxy/audit-privacy.ts:310-324`（`[external_text bytes=N sha256=H]`）
- `scope_intersection_empty` 与 `systemConstraints(omitted:true)` 来源：`expC-row-scope-question.json` 原文（`mcp-proxy` 响应投影）
- 管理端预览/摘要/调试入口：
  - `POST /api/admin/roles/preview-row-policy`：`webui/server/admin/row-policy-routes.ts:148+`
  - `GET/POST /api/admin/authorization-summary/{role,agent}/…`：`webui/server/admin/routes/authorization-summary.ts:64-210`
  - `GET /api/admin/row-policy/views/{tables,table}`：`webui/server/admin/routes/row-policy.ts:938-995`
  - `POST /api/admin/mcp-playground/{acl-preview,live-smoke}`：`webui/server/admin/mcp-playground.ts:30-190`（`live-smoke` 仅 `tools/list`；`acl-preview` 不返回 `forcedFilters`）
  - `GET /api/admin/roles/:roleId` 响应 `data.role` 无 `permission_model_version`（`webui/server/admin/roles.ts:3984+` 读模型；写预览要求 v2 角色带该字段）

## 8. 证据边界与未验证项

- 本实验用 MySQL Demo 数据的 `region` 同构替代「部门/事业部」；未复刻生产 `salesops_internet` 角色的全部表/权限/行策略，也未接真实生产数据。
- 仅测试单个 scoped 表选择器；未覆盖多 Role 并集/交集、Agent 个人 constraints、模板引用（`row_policy_templates`）与 KTX 上游强制谓词未证明（`upstreamForcedPredicateProven`）等分支。
- 未测试 `wiki_search`/`wiki_read` 对受限角色的内容可见性（实验未涉及）。
- 实验镜像自当前 main `e5043910`（含 REQ-0259 反馈层）；生产 8276 当前运行版本为 `0.40.0 / 29b41837`，生产上 `Available:` 是否仍直接回灌取决于该版本反馈层；本报告 B 组结论限定在最新 main。
- 本机隔离栈的 `live-smoke` `tools/list` 返回 502 是「容器内访问主机发布端口」的端口映射副作用，不代表所有部署形态都 502；其「仅允许 tools/list」限制由源码与 400 响应共同证实。
- 证据文件保留原文但已脱敏（Token/Cookie 未写入；管理员口令与 Cookie 仅存在于已清理的临时目录）。

## 9. 复现方式（摘要）

1. 构建当前 main 隔离镜像：`docker build --build-arg LUCY_GIT_SHA=$(git rev-parse HEAD) --build-arg LUCY_GIT_DIRTY=true -t project-lucy:req0247-exp .`
2. 启动独立项目（不碰共享 tag/卷）：
   `LUCY_DEMO_WEBUI_HOST_PORT=55967 LUCY_DEMO_PROXY_HOST_PORT=58967 LUCY_DEMO_MYSQL_HOST_PORT=53967 LUCY_PUBLIC_MCP_URL=http://127.0.0.1:58967/mcp docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/req-0247-rowperm-exp/docker-compose.exp.yml -p lucy-req0247-exp up -d --no-build`
3. 引导 owner（`POST /api/auth/bootstrap`，`x-lucy-bootstrap-token` 取自 `deploy/compose/secrets/webui-bootstrap-token`），创建 `exp_sales_east`（preview→confirmation→保存）、`exp_east`、签发 30 天 PAT `exp-east-pat`。
4. 依次执行 `expA.mjs` / `control.mjs` / `expB.mjs` / `expC.mjs` / `expD.mjs`（脚本位于 `inbox/req-0247-rowperm-exp/`，不入库），审计只读查询容器内 `/data/lucy/.ktx-ui/audit.sqlite`。
5. 清理：`docker compose … -p lucy-req0247-exp down -v`；删除临时状态目录与 `project-lucy:req0247-exp` 镜像 tag。
