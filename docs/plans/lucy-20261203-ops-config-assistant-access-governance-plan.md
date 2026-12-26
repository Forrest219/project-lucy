# 配置助手 C2：授权面 MCP Plan

| 元数据 | 内容 |
|---|---|
| 版本 | v0.4 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 本轮文档授权 | 委托人批准 0.45 第二批套件补齐缺口并终稿确权；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
| 撰写日期 | 2026-12-03（v0.4 修订：2026-12-25） |
| 状态 | S2｜终稿已确权（v0.4，2026-12-25 二轮源码级独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0177-s2-independent-review.md)）；设计冻结，未获开发授权；UAT：NOT RUN。 |
| 授权边界 | 2026-12-25 已完成 S2 终稿确权（设计冻结）；未获 S3 运行开发授权；后续实施与 UAT 均须另行授权 |
| 验收 | [Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) SC-01–19；[UAT-SUITE-OPS-CA-ACCESS](../qa/uat/suites/ops-config-assistant-access-governance/suite.md)；当前 NOT RUN |
| 关联 Spec | [授权面 Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) |

## 目标

纯 MCP 在明确委托上限内维护窄包授权角色／行策略；宽包与 `allow.ops` 的 MCP 提交拒绝并给所有者既有 WebUI 路径；覆盖追加读范围后原 Token 成交。

## 开工前置（开发授权后）

终稿确权（已完成 S2 v0.4）；委托人 S3 开发授权；Docker lean；窄包／宽包夹具；已有问数 Token 热读对照。须先待 `REQ-0251` 落地 `admins-store.ts` 根级 `duty_policy`/`mcp_delegations` 保留、统一 `digest`/CAS 及 `mcp-delegations` 保留 ID 黑名单；并同步改造 `all-enabled-wide-package.ts`（补齐手工 `tableSelectors` 宽包检测）、`routes/row-policy.ts`（补齐模板 CRUD Owner 门禁）、`roles.ts`/`ops-grants.ts`/`acl.ts`（`allow.ops` 双轨规范名与 `actions` 白名单）及 `tool-registry.ts`（登记 `gov_role_read`/`gov_row_policy_read`/`gov_role_apply`/`gov_row_policy_apply`）；不得先开放 MCP 再补权威记录。

## 实施步骤（开发授权后）

| 步骤 | 范围 | 验证 |
|---|---|---|
| 1 | 独立只读影响面；`lucy_ops_role_apply` 仅预览／提交；完整委托上限与窄／宽门禁 | SC-01–06、08 |
| 2 | `lucy_ops_row_policy_apply` | SC-07 |
| 3 | （可选）对象 ACL | SC-12 |
| 4 | WebUI／问数回归；UAT | SC-09–14 |

## 浏览器验证

不适用：本轮无新增 WebUI 交互实施；豁免仅指不改现有页面，后续既定 SC 的浏览器回归仍必做，本次不执行浏览器或 UAT。SC-10 须真实前台浏览器＋即时计时，页面与 API 耗时分列；缺证不得 PASS（见套件环境节）。

## 验收

SC-01–SC-19 证据齐全。**MIP：** 本套件范围不含问数暖态热路径；MCP 功能收口不依赖 UAT-MIP（见 suite-faces 豁免）。若未来主张问数暖态性能，须另挂 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 与可比基线（[baselines](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本套件仍 NOT RUN。

## 风险

| 风险 | 缓解 |
|---|---|
| 宽包静默写入 | SC-03、SC-04 |
| 并集笛卡尔放大 | SC-06 对照 0170 |

## 完成定义

SC-01–SC-19 证据齐全。本条收口不表示可上线。

## v0.45.0／P1-A：文档差集与后续实施设计

以 [Spec §8](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md)（v0.4）为新增权威合同。当前阶段为 **S2 终稿已确权**、UAT `NOT RUN`（原 S0 历史阶段已自 2026-12-25 晋升活跃池主表）；未获 S3 运行开发授权，不能先开放写能力后补权限上限。

| 核心用户／总纲映射 | Before → After／计划承接 |
|---|---|
| 数据部门 Ops；OPS-02、STORY-03／04 | 只判断窄宽、工具混读写 → 独立只读影响面、服务端委托上限、日常窄包工单闭环 |
| Explorer；EXP-04、STORY-02／07 | 追加范围后仍需技术猜测 → 原Token读回新增合法范围，范围外仍拒绝 |
| 系统运维；STORY-01／06 | 同站点档即被推定可管ACL → 技术职责不默认读写敏感授权 |
| CIO；CIO-01／03 | Admin例外易变高危MCP → 宽包／allow.ops交所有者既有WebUI，助手不可自扩权 |

### 增量步骤（独立开发授权后）

| 步骤 | 设计落点 | 后续验收 |
|---|---|---|
| C1 | 按 Spec §8.2.1／0251 冻结同文件委托：真实 issuer account_uid、显式受托 Agent、可选受托账户、完整 capability/action/view＋scope／可授元组上限／有效期／revision；不另建权限源。固定 Owner 创建／撤销路由进入可信治理支路，空 duty 首位 Owner 可建立委托，业务路由不能自选旁路 | SC-15／16；0251 权威激活合同 |
| C2 | 先设计 Owner 预演／提交／撤销、同代次持久化与运行确认，再由具有完整 ops grant 的受托 Agent 做普通窄包预演／提交；两条权威同时满足。绑定影响Agent与版本并锁内复核；高危拒绝，撤销／故障不复活委托 | SC-16–18；0251 恢复合同 |
| C3 | 原消费者查询、跨元组负控、分人／兼岗／Explorer和首次获写恢复不退化 | SC-19、原SC-06／10／11 |

最低充分档 **lean**，复用named volume，专属A/T1、B/T2及交叉负控、窄／宽包、共享Role多Agent夹具；水位引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。后续Day-0先普通追加与越界拒绝后合法成交，再补竞态／故障恢复。既有角色页SC-10真实前台浏览器＋即时计时，与API分列；增量用例后续挂测试台，本次不执行。

Owner 委托增量与 REQ-0251 使用同一交互／权威设计：未来先以真实前台 `/admin/accounts` 完成空 duty Owner 创建委托及撤销并计时，再以无 WebUI 会话的受托 Agent 纯 MCP 正向维护；覆盖无 ops grant、有 grant 无委托、伪造 UID／Agent 映射及撤销旧预演负控。可选 subject_account_uid 缺省不阻断合法 Explorer。页面／API 耗时分列；本次不改测试台、不创建委托、不执行浏览器或 UAT。

风险补充：以请求自报委托或任意SQL谓词猜测上限会导致权限放大，SC-16必须负控；委托撤回／引用Agent变化须让旧预演失效，SC-18证明。功能完成仍须原SC-01–14与增量SC-15–19真实证据，文档校验不能替代。
