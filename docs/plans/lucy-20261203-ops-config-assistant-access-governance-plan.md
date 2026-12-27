# 配置助手 C2：授权面 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.4 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 原 S2 文档授权 | 委托人批准 0.45 第二批套件补齐缺口并终稿确权；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（v0.4 修订：2026-12-25） |
| 状态 | S5｜v0.4。单体授权角色与静态行策略通过[同镜像验收](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-lean/report.md)。UAT PASS |
| 授权边界 | 2026-12-25 已获开发授权，2026-12-27 获批继续开发和隔离验收。单体授权角色与静态行策略通过[同镜像验收](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-lean/report.md) |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) SC-01–19；[UAT-SUITE-OPS-CA-ACCESS](../qa/uat/suites/ops-config-assistant-access-governance/suite.md)；当前 NOT RUN |
| 关联 Spec | [授权面 Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) |

## 目标

纯 MCP 在明确委托上限内维护窄包授权角色／行策略；宽包与 `allow.ops` 的 MCP 提交拒绝并给所有者既有 WebUI 路径；覆盖追加读范围后原 Token 成交。

## 受托 MCP 启用前置

Wave-1 已补强手工全表宽包判定、行模板管理、保留标识与顶层字段保留。启用前须有 REQ-0251 的统一写网关、关联权威及策略代次确认，登记四项规范工具及兼容名，落实逐动作授权和 §8.2.1 委托创建／撤销。用 Docker lean 验窄包、宽包和已有 Token 热读。

## 实施步骤

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 独立只读影响面；`gov_role_apply` 仅预览／提交；完整委托上限与窄／宽门禁 | SC-01–06、08 |
| 2 | `gov_row_policy_apply` | SC-07 |
| 3 | （可选）对象 ACL | SC-12 |
| 4 | WebUI／问数回归；UAT | SC-09–14 |

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14
- 证据：docs/reviews/2026-12-27-req0177-browser.md

## 验收

收口要求 SC-01–SC-19 证据齐全。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 宽包静默写入 | SC-03、SC-04 |
| 并集笛卡尔放大 | SC-06 对照 0170 |

## 完成定义

收口要求 SC-01–SC-19 证据齐全。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

以 [Spec §8](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md)（v0.4）为新增权威合同。当前为 S5，单体文件权限 UAT PASS。未具备委托、运行确认及相应治理入口前，不开放受托写操作。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| 数据部门 Ops；OPS-02、STORY-03／04 | 只判断窄宽、工具混读写 → 独立只读影响面、服务端委托上限、日常窄包工单闭环 |
| Explorer；EXP-04、STORY-02／07 | 追加范围后仍需技术猜测 → 原Token读回新增合法范围，范围外仍拒绝 |
| 系统运维；STORY-01／06 | 同站点档即被推定可管ACL → 技术职责不默认读写敏感授权 |
| CIO；CIO-01／03 | Admin例外易变高危MCP → 宽包／allow.ops交所有者既有WebUI，助手不可自扩权 |

### 增量步骤（受托能力待实施）

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| C1 | 按 Spec §8.2.1／0251 冻结同文件委托：真实 issuer account_uid、显式受托 Agent、可选受托账户、完整 capability/action/view＋scope／可授元组上限／有效期／revision；不另建权限源。固定 Owner 创建／撤销路由进入可信治理支路，空 duty 首位 Owner 可建立委托，业务路由不能自选旁路 | SC-15／16；0251 权威激活合同 |
| C2 | 先设计 Owner 预演／提交／撤销、同代次持久化与运行确认，再由具有完整 ops grant 的受托 Agent 做普通窄包预演／提交；两条权威同时满足。绑定影响Agent与版本并锁内复核；高危拒绝，撤销／故障不复活委托 | SC-16–18；0251 恢复合同 |
| C3 | 原消费者查询、跨元组负控、分人／兼岗／Explorer和首次获写恢复不退化 | SC-19、原SC-06／10／11 |

最低充分档 **lean**，复用named volume，专属A/T1、B/T2及交叉负控、窄／宽包、共享Role多Agent夹具；水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先普通追加与越界拒绝后合法成交，再补竞态／故障恢复。既有角色页SC-10真实前台浏览器＋即时计时，与API分列；增量用例随套件映射，本次不执行。

Owner 委托增量与 REQ-0251 使用同一交互／权威设计：本轮先以真实前台 `/admin/accounts` 完成空 duty Owner 创建委托并计时，再以无 WebUI 会话的受托 Agent 纯 MCP 正向维护，最后由 Owner 撤销并计时；覆盖无 ops grant、有 grant 无委托、伪造 UID／Agent 映射及撤销旧预演负控。仅明确核验无绑定时可省略 subject_account_uid。页面／API 耗时分列；详见表头同镜像验收。

风险补充：以请求自报委托或任意SQL谓词猜测上限会导致权限放大，SC-16必须负控；委托撤回／引用Agent变化须让旧预演失效，SC-18证明。功能完成仍须原SC-01–14与增量SC-15–19真实证据，文档校验不能替代。

## 2026-12-27 评估补遗 · 待验证步骤

- CAA-15／16 先核普通只读身份，再由所有者从无委托开始完成角色与 Agent 准备、关联核验、创建委托、运行确认和一次普通任务。缺少工具授权、委托或合适对象时分别核对可执行下一步。
- CAA-16／18 分别覆盖明确无绑定、有效绑定、未知、已失效。对新增绑定、改绑、解绑、同名重建与停用逐项验证旧预演不能提交、旧委托不能复活。由所有者明确重建后再验合法成交，期间无关问数不受影响。
- CAA-17／19 将高危 MCP 拒绝与所有者 WebUI 合法成交配对记录。保留兼岗和分人操作、真实首授与扩权、撤销后原身份问数对照。按 0251 Phase 2 联验委托入口，不阻断 Phase 1 本体。
