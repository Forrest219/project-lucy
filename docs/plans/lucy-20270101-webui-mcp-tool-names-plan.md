# WebUI 统一 MCP 工具名称与历史检索 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.5 |
| 稳定 ID | REQ-0378 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | v0.46.0 |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0378-webui-mcp-tool-names.md) · P1 · [0.46 非核心优化](../backlog/README.md#req0378-scope) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AUTH-03 · 治理面 §2 · AR-02 · AR-05 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [14 筛选](../../webui/docs/design-system/14-components-filter-input.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) · [21 文档站](../../webui/docs/design-system/21-patterns-docs-site.md) |
| 状态 | S3｜开发授权已获得（2027-01-01），实现完成，UAT PASS（候选 `b49260bc7` 隔离 Docker `lean` `2C/4Gi` + 纯 MCP + 前台 Chrome 14 路由全过，PR #368 待合入，≠ 功能合同收口，≠ 可上线） |
| 授权边界 | 委托人 2027-01-01 授权开发 REQ-0378（PR 暂不合并，UAT 与发布另行推进）。 |
| 验收 | [UAT-SUITE-REQ0378-WEBUI-MCP-TOOL-NAMES](../qa/uat/suites/req0378-webui-mcp-tool-names/suite.md) · SC-01～SC-13，**PASS**（[2027-01-01 跑次](../qa/uat/suites/req0378-webui-mcp-tool-names/runs/2027-01-01-req0378-lean-docker-browser.md)）。 |
| 配对 Spec | [功能合同与产品取舍](../specs/lucy-20270101-webui-mcp-tool-names-spec.md) |
| 拆出项 | [REQ-0389](lucy-20270101-role-save-lossless-authorization-intent-plan.md) · [REQ-0390](lucy-20270101-credential-last-mcp-call-attribution-plan.md) · [REQ-0397](lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) |
| 核对基线 | 主干 `4b583cec1`，现场调研 v0.45.1 `5ac67d73`。主干 `access_log` 有 `endpoint_id`、无 `channel` 列。下列为待实施路径。 |

## 目标

继承[配对 Spec](../specs/lucy-20270101-webui-mcp-tool-names-spec.md#产品取舍)的取舍。让运维方用客户端名称（默认规范名或旧名）追到具体事件，并在各页看到同一名称体系。保持原始证据、旧配置、原客户端和原 Token 可用，不改授权与保存行为。

## 产品取舍

任务：运维方从纯 MCP 客户端提供的名称查证历史事件。

取舍：继承 Spec。先完成查询兼容与显示统一，保留原证据和原权限裁决，不批迁历史数据或改动客户端。角色写入、凭据统计、快照口径拆至 REQ-0389～0391，不在本 Plan 内实施。

可验证结果：同一时间窗双名查得相同事件集，实际请求名可单独核实。同一表单同一操作的保存载荷与升级前逐字节相同。

## 开工前置

1. 当前为 S2（2027-01-01 委托人明示确权）。复核现行总纲、注册表与 [REQ-0252 原合同](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) §4。运行实施另需委托人另发开发授权（且 S3 开发授权前须完成交互六问逐项评定）。未授权不改代码、配置、库表或线上数据。
2. 按 Spec §一、二复核四个可空 MCP 字段、来源判定（`endpoint_id`，0198 `channel` 合入后统一改用）、三种检索模式（`capability`、`request`、`record`）。无直接证据的请求名保持为空。若不支持安全回退，退回设计。
3. 在目标提交复核所有渲染工具名的路由，不固定名称总数。交互六问逐项评，新增可见入口先补元素。无导航或 Tab 改动。
4. 获授权后先登记 UAT 套件、来源、夹具和用例，绑定测试台。以相同版本基线、角色、数据和时窗记录修复前失败。未登记或缺前置时保留未执行，不能引用上次调研代替候选验收。

## 源码依据与实施顺序

下列行号引用主干快照。先写能复现现象的测试，再按批次改动。各批次交付差异、首败、修复后结果和回退检查，任一批次未过不得以其他页面通过替代。

| 批次及依赖 | 核对入口（相对 webui/） | 预期工作和退出条件 |
|---|---|---|
| A　契约与基线 | `server/mcp/tool-registry.ts:96–132,964–987`、`server/mcp/tool-profile.ts:376–403`、`server/admin/mcp-tools.ts:49–74,111–134` | 收集唯一身份、历史别名、动作限制、未识别与旧清单样本。设计只读同源投影，检查歧义、不可列出与仅可调用情形。生成可复跑的事件真值。SC-01、03、06、07 |
| B　请求证据，依赖 A | `server/proxy/mcp-proxy.ts:9720–9745` 在分派前已处理指标别名，目录和一般工具另走分支 | 在最早变换前保留原名，核对成功、拒绝、取消、失败的所有审计出口。先扩读兼容，再增量写入。旧库、旧读者和缺字段分支通过，历史行无变化。SC-02、03、10、11 |
| C　日志与监控，依赖 A、B | `server/admin/audit.ts:364`、`audit-inquiry-trace-query-core.ts:811,1420,1464,1748,4118`、`reconciliation-execution-core.ts:139` 有单值比较或按原值分桶。`server/ops/call-monitor-aggregate.ts:113–126,216` 先逐名累积再截取 | 在 SQL、轻量投影、工作线程、回退读取与导出共用过滤定义。能力合并先于截断，固定同一读快照核对调用、问询和分面。权限及资源上限不变。SC-01～05、08、12、13 |
| D　角色与 Agent 显示，依赖 A | `src/components/RoleToolGrants.tsx:15–41`、`src/lib/rolePermissionDraft.ts:294–305,714`、`src/pages/admin/RoleList.tsx:250–260`、`RoleDetail.tsx:604,1532,1634,1842–1843`、`AgentDetail.tsx:1656,1768,1825,1842` | 分离原授权与显示分组。显示分组不进入保存载荷。同步标签、选择器标注、计数、摘要与资源卡的显示。保存载荷与升级前逐字节相同。SC-06 |
| E　跨页联调，依赖 C、D | `src/pages/admin/Audit.tsx:1356,1772,2623,3562`、`src/pages/ops/CallMonitor.tsx:363,386,452`、`McpPlayground.tsx:83–88`、`AuditReconciliation.tsx:370`、`src/components/ObjectDetailDrawer.tsx:419,554`、`src/pages/eval/SecurityCandidates.tsx:145` | 统一可见名称与复制内容。覆盖 URL、失败行、故事线、调试预填、接入首页和手册。检查权限预览未变成业务调用。完成逐页证据。SC-01～13 |

## 评审修订与验收对应

首轮意见中保留在本条的 F03～F06，与第二轮 R2-04（旧端识别部分）、R2-05（显示部分）、R2-06（通道来源）。F01、F02、R2-01～03、R3-01～05 随各自需求拆出，见下节。

| 意见及批次 | 必查源码 | 实施与退出证据 |
|---|---|---|
| F03 · A、B、C | `server/ops/call-monitor-aggregate.ts:43–56,91–98`、`src/pages/ops/CallMonitor.tsx:133–166,386` | 按 `endpoint_id` 判 MCP，复用历史端点回退和分类顺序。联查问询重建、MCP SLO、综合审计与导出。保留加入 REST 前后的同窗差异表。SC-03、05、12 |
| F04 · B | `server/proxy/audit.ts:1764–1798`、`server/proxy/audit-projection-sql.ts:5`、`server/proxy/ingress-reconcile.ts:626–633`、`server/admin/audit-inquiry-trace-query-core.ts:165–178` | 先适配旧列集合、读缓存和投影，再增列并联通两种写者。逐个中断写入、恢复、重放与再升级，核实同一事件无重复、无覆盖、无伪造。SC-02、03、10、11 |
| F05 · C、E | `server/admin/audit-inquiry-trace-read.ts:216–220,337–338`、`server/admin/audit.ts:275–287,6484–6501`、`src/pages/admin/Audit.tsx:2595–2610,2685–2694,2938–2969,3036–3049`、`src/pages/admin/AuditReconciliation.tsx:90–107` | 贯通三种模式、URL、白名单、过滤哈希、计数、读令牌及导出游标。分别记录普通导出、完整导出、对账和旧接口支持范围。提交同一水印的 ID 差集和冲突负控。SC-01、04、08、13 |
| F06、R2-05 · D、E | `src/app/App.tsx:604`、`src/pages/admin/AdminAccounts.tsx:467`、`src/components/admin/DutyPanel.tsx:240`、`server/auth/duty-routes.ts:26`、`src/components/RolePermissionReviewDrawer.tsx:101,114–115`、`src/app/App.tsx:590–592`、`src/pages/admin/RoleList.tsx:673`、`AgentList.tsx:616–624`、`AgentDetail.tsx:348–364`（后二者同目录） | 复扫 14 条路由及共享组件，区分规范显示、原配置取证与协议原文。所有者和非所有者分别验证。`agentSnapshotRoleDraft.tools` 是角色 ID，不得改写。SC-06、09 |
| R2-04（旧端识别）· C、E | `server/admin/audit.ts:4790–4810,5534–5544,5569–5571`、`src/pages/admin/Audit.tsx:2620–2638,3915–3925` | 新版模式查询前取服务端能力声明并核对回显。未声明、缺项或不一致不得当作命中。SC-04、08、13 |
| R2-06 · A、C | 主干 `access_log` 现状（`endpoint_id`，无 `channel`） | 不依赖 0198 拆分合同合入。若合入后已有 `channel`，统一改用其 COALESCE 口径，不并行定义第二套判据。SC-12 |

## 拆出项对应

下列内容及对应反例已移入新需求，本条不实施。

| 原编号 | 内容 | 去向 |
|---|---|---|
| F01、F02、R2-01、R2-02、R3-01、R3-02、V01～V04 | 角色三种写入入口、意图确认、有效授权来源、候选降级、撤权判据 | [REQ-0389](lucy-20270101-role-save-lossless-authorization-intent-plan.md) |
| R2-03、R3-03、R3-05、V05、V07 | 凭据最近 MCP 工具调用、前缀归属碰撞、两页联验 | [REQ-0390](lucy-20270101-credential-last-mcp-call-attribution-plan.md) |
| R3-04、V06、R2-04（无工具条件部分） | 排行下钻快照、独立鉴权失败合并口径 | [REQ-0397](lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) |

### 执行依赖与反例

1. **A 冻结基线。** 以独立清单交叉核对注册表全部规范名和别名，标出仅调用、受限分派、条件能力及未分类原键。单独核查 `connection_list`、`entity_details`、指标两项、模板两路和控制面发布。先取服务端权威配置和映射版本，再生成只读投影。
2. **B 验证留痕。** 未增列、仅通道列、仅名称列及完整库分别覆盖。以 `server/admin/routes/audit-test-reconcile.ts:1–22,117–155` 的隔离测试入口手工补建。比较正常首写后重放与元数据先行后重放，核实首笔不变。测试开关不带入生产，不把手工补建记作生产自动恢复。
3. **C 验证检索与 401 排除。** 主干 `4b583cec1` 问题验证已证实 Trace 路径（`audit-inquiry-trace-query-core.ts:3643`）未自动排除 `tool` 筛选下的 401，故本条新版三个工具模式必须显式传入并强制校验 `includeAuthFailures=0` 及冲突拒绝（通用调用专属筛选的 Trace 对齐归 REQ-0397）。旧路由和无工具条件与升级前基线对照。构造旧端忽略参数仍返回 200 的反例，校验实际回显后再消费，不能用扩大范围的重查或完整导出替代。
4. **D 验证显示不入载荷。** 用同一旧名、规范名、混合与未知项的角色，分别在升级前后执行打开、取消、改备注并保存，抓取请求载荷逐字节比较。含名称恰为 `lucy_query` 的角色 ID 的 Agent 字段验证原文。
5. **E 核对真实入口。** 从列表跟随 `?mode=copy`，确认 `/new` 仍为新建。保存原协议清单、原始配置差异与用户输入对照。补查候选提交新增入口，未核销不得宣称完整覆盖。

### 追加验证的阻断边界

按[开发总纲](../governance/DEVELOPMENT.md)及[最小充分验收范围](../governance/spec-and-ledger-governance.md#acceptance-scope)执行。下列结果在后续授权的 UAT 中分列，不合并或冲销旧失败。

| 受影响承诺 | 仅靠正常样本无法证明的风险 | 最小追加与阻断范围 |
|---|---|---|
| SC-10、11 历史证据 | 正常新库不能证明旧读者兼容、事务中断或补建不会伪造原名 | 仅在本条库副本和两种实际写者的提交边界验证局部中断、幂等及新旧读写者交替。缺证阻断对应兼容项，整版升级演练归版本取证。 |
| SC-12 通道隔离 | 混库夹具能验归类 | 本地混库四类端点即可，不要求 0198 真实写入证据。 |

REQ-0378 不要求 REQ-0198 全套 UAT，也不依赖其联验。合入前核对主干是否已有 `channel` 迁移，若有则按其合同对齐。

### 页面字段取证

SC-09 在授权后登记 UAT 时逐项覆盖 E1～126，逐行填写路由、实际组件、响应或草稿字段、展示类型、元素编号、SC、预期与实际、截图和请求依据。以下为起始样例。一个控件展示多类值时分行记录，证据中隐藏凭据。

| 路由和组件 | 字段及展示类型 | 关联验收 |
|---|---|---|
| `/admin/audit` · Audit | `mcp_capability_id` 对应规范主名，`mcp_requested_name` 仅在有证据时展示实际请求，`tool` 保留记录值 | E1～9，SC-02、03、09 |
| `/ops/calls` · CallMonitor | 排行显示规范名，单笔失败保留实际请求证据，下钻携带时窗、模式与来源 | E10～18，SC-05、09 |
| `/admin/roles/:roleId` · RoleDetail | 标签与摘要显示规范名，原键保留，保存载荷不变 | E55～63，SC-06、09 |
| `/admin/agents/:userId` · AgentDetail | `agentSnapshotRoleDraft.tools` 为角色 ID，不改写 | E73～81，SC-06、09 |

## 验收

**来源与夹具。** SC-01 源自[实际任务与对照](../backlog/entries/REQ-0378-webui-mcp-tool-names.md#可复验的现场对照)。其余按合同、升级、故障与对抗场景分列。最低 2C/4Gi，[lean](../qa/uat/scale-baseline.md) 复用隔离具名卷。用显式项目名和仓内 Compose 文件，临时任务用 `run --rm`，结束 `down` 保留卷。不得借客户环境或给原身份扩权。

- 日志真值由夹具清单独立给出事件 ID、问询 ID、时间、结果、请求值、执行值及预期集合，不调用待测映射生成期望。按现场比例构造 181、43、45 条旧行并加窗外和他人记录。另起混合窗口放入新旧调用、子视图、失败事件和同问询重复调用，跨至少两页。现场数据只用于复建条件，合成记录不冒充现场原件。
- 权限基准在旧版先冻结角色字面值、草稿哈希、两种会话的清单和真实调用准拒结果，升级后只比较“未变”。本条不验证授权改造，无权请求不得访问目标数据。
- **Day-0** 先做约 5～10 分钟快验。旧 Token 在无 WebUI 账号的纯 MCP 客户端完成找表、读定义、查数。查两种名称取同一历史事件，精确模式区分新请求。旧角色只打开并取消，核对草稿哈希和负控。失败先修复复验，再做整组。
- **完整回归** A/B 查请求与审计、C 查整窗集合及聚合、D 查显示与载荷、E 查跨页与回退。默认及 `X-MCP-Tool-Profile: legacy` 分开执行，同一原凭据分别建会话，至少一条真实纯 MCP 客户端路径加协议对照。保留首次失败，不以切换模式的成功冲销原失败。
- **性能** 普通 MCP 复用真实调用做 `mip local`，分列次数、耗时、错误及合法恢复。首屏、列表和导出关注查询计划、预算、分页上界和取消。若共享审计写入、ACL 热路径或缓存有影响，局部计时无法排除其他请求退化，按 `mip linked` 比较受影响的问数、拒绝和审计写入场景，缺证阻断相应 SC。长窗和排行只复用或补跑 REQ-0314、0328 的受影响场景。整版 MIP、系统级演练及升级回退归版本取证。

## 浏览器验证

- 路由：/admin/audit、/ops/calls、/admin/audit-reconciliation、/admin/access-map、/admin/roles、/admin/roles/new、/admin/roles/:roleId、/admin/agents、/admin/agents/:userId、/admin/mcp-playground、/eval/security-candidates、/start、/help/:pageId、/admin/accounts
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39、E40、E41、E42、E43、E44、E45、E46、E47、E48、E49、E50、E51、E52、E53、E54、E55、E56、E57、E58、E59、E60、E61、E62、E63、E64、E65、E66、E67、E68、E69、E70、E71、E72、E73、E74、E75、E76、E77、E78、E79、E80、E81、E82、E83、E84、E85、E86、E87、E88、E89、E90、E91、E92、E93、E94、E95、E96、E97、E98、E99、E100、E101、E102、E103、E104、E105、E106、E107、E108、E109、E110、E111、E112、E113、E114、E115、E116、E117、E118、E119、E120、E121、E122、E123、E124、E125、E126
- 证据：未执行

## 取证方法

真实前台浏览器逐页记录导航开始至主内容可交互、触发筛选至结果稳定和各 API 请求耗时，分列呈现。保留截图、对照请求、事件集合差异及首败。按元素编号逐一对应，新增项先修订清单。含公开页与帮助，不默认测移动端。按页面差异跑设计系统、术语、导航及对应回归。本条 14 条路由 `1440×900` 真实前台 Chrome 分列计时与截图已落盘于 UAT 跑次报告 [2027-01-01 跑次（PASS）](../qa/uat/suites/req0378-webui-mcp-tool-names/runs/2027-01-01-req0378-lean-docker-browser.md)（上方「证据」字段仅对应独立 `docs/ui-ux-feedback/` 复盘档）。

## 风险与回退

| 风险 | 停止条件与应对 |
|---|---|
| 旧名多义导致误并 | 无可信唯一映射时保留原值精确读取。任一未授权动作放行、正常查询失效即停止。 |
| 新增审计字段与旧读者冲突 | 先在旧库副本演练。按写入、展示和读取依赖逆序退回兼容版本。保留可空数据和证据，不以删除列、清库或重发 Token 作为回退。旧版读取失败则阻断交付。 |
| 合并后漏页、统计或性能退化 | 冻结窗口逐 ID 对账。无法完成时明确失败并保留原值精确读取。新旧版本双向读写、重启及再升级均须无损。 |
| 显示统一带出保存漂移 | 保存载荷任一字节与升级前不同即停止，回退显示层改动，不动保存路径。 |

## 完成定义

本次交付已完成批次 A–E 实现、单测、组件回归、门禁校验以及隔离 Docker `lean` `2C/4Gi` + 纯 MCP + 真实前台 Chrome `1440×900` 全量 UAT（Day-0、SC-01～13、14 条路由 `E1–E126` 均 PASS，详见 [2027-01-01 跑次报告](../qa/uat/suites/req0378-webui-mcp-tool-names/runs/2027-01-01-req0378-lean-docker-browser.md)）；PR #368 待审阅合入，尚未推进功能合同收口（S5），≠ 可上线。

## 修订记录

2027-01-01 · v0.5 按 MECE 聚焦工具名称统一。角色写入拆至 REQ-0389，凭据最近业务使用与碰撞拆至 REQ-0390，快照与 Trace 鉴权失败口径拆至 REQ-0397（三项均已完成主干 `4b583cec1` 问题验证）。去除对 0198 联验和未合入 `channel` 列的依赖。SC 由 17 条精简为 13 条，同步注明未触发导航 IA 独立确认。同日获委托人明示确权推进至 S2（仍未授权开发）。

2027-01-01 · v0.4 按 R3-01～R3-06 绑定 V01～V07 和逐组件取证。

2027-01-01 · v0.3 按 R2-01～R2-06 明确原件保存、特殊授权、同源最近记录、鉴权失败、真实页面入口及 0198 拆分依赖。

2027-01-01 · v0.2 纳入 v0.46.0 优化，补齐 F01–F06 的源码入口、依赖、反例和验收。v0.1 为首评基线。
