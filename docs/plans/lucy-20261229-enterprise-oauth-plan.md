# REQ-0362 企业 OIDC 与 MCP OAuth 授权 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | REQ-0362 |
| 台账号 | 无 |
| 目标版本 | v0.50.0 |
| 需求台 | [需求正文](../backlog/entries/REQ-0362-enterprise-oauth.md) · [0.50 P0 核心主线](../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md) · [Moz 计划](https://github.com/Forrest219/project-moz/blob/main/docs/plans/2026-12-29-v050-enterprise-oauth-plan.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3～8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · 治理面 §2 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AR-05 |
| 状态 | S2｜终稿已确权，设计冻结，未授权开发 |
| 独立终审 | [联合终审与处置](../reviews/2026-12-29-enterprise-oauth-final-review.md) · 2026-12-29 |
| 授权边界 | 2026-12-29 委托人授权定稿及后续范围与实施计划更新。五波排期沿用 v1.0 功能合同。不含开发、环境联调、部署或发布。 |
| 验收夹具 | [lean](../qa/uat/suites/req0362-enterprise-oauth/fixtures.md) · 复用已有卷，小批量自建隔离数据 |
| 独立评审 | [第二轮 CR 与处置](../reviews/2026-12-29-enterprise-oauth-cr2.md) · [首轮 CR 与处置](../reviews/2026-12-29-enterprise-oauth-cr.md) · [接入核对单](../runbooks/enterprise-oauth-onboarding.md) |
| 联合合同 | [统一架构](../access-control/enterprise-oauth-architecture.md) · [Moz SPEC-017](https://github.com/Forrest219/project-moz/blob/main/docs/specs/spec-017-enterprise-oauth.md) |
| 配对 Spec | [Spec](../specs/lucy-20261229-enterprise-oauth-spec.md) |
| 验收 | [SC-01～26](../qa/uat/suites/req0362-enterprise-oauth/suite.md) · NOT RUN |

## 目标

使受支持宿主通过企业登录完成原有问数，在保留权限与恢复路径的前提下独立轮换双向服务身份。交付证据按身份源、宿主、接入模式分列。

## 产品取舍

任务：让员工通过企业身份问数，运维独立轮换加工状态查询和回传凭据。

取舍：复用现有权限、站点界面与导航，新增受控的认证入口，推迟组织同步和旧通道退场。

可验证结果：员工看见原授权数据且不需站点账户，查询身份不能送审，回传重试不产生第二份暂存。

## 开工前置

当前止于设计。后续必须分别获得两仓开发授权，并在开工前核对基线和批准范围。执行验收前锁定被测 IdP 与宿主版本、责任人、资源地址和授权上限、外部停用时限、证据保留与桥接运维成本。

<a id="waves"></a>
## 授权后的五波实施与退出条件

按[0.50 执行范围与容量](../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md#waves)和 [Moz W1～W5](https://github.com/Forrest219/project-moz/blob/main/docs/plans/2026-12-29-v050-enterprise-oauth-plan.md#waves)同步。原四批功能判据保留，将双轨迁移与最终矩阵验收分开。下表编号均指本项[联合用例](../qa/uat/suites/req0362-enterprise-oauth/cases.md)，加工前置另验各自合同。阶段取证可复用，最终须逐项复核。

| 波次 | Lucy 实施顺序 | 跨仓出口及失败处置 |
|---|---|---|
| W1 基线与预检 | 身份岗核对站点、纯 MCP、外部地址、配置修订、绑定、预算与本地恢复。集成岗核对加工开关、原回传、交接历史和负责方 | SC-01、02、10。与 Moz 对齐 B/C 样本、授权上限和关联号。缺可信来源、运营签收或恢复身份，禁止启用依赖组合 |
| W2 员工与加工基础 | 身份岗先在一个宿主试验 A（10～14 人日），再验代理会话、预算、发送前现权与审计（7～10）。集成岗并行核验 I1，按 I2 合同完成暂存、幂等、行权预填及独立审批 | SC-03～06、09、13～14、23。未绑定不得取数，合法纯 MCP 和旧入口仍可用。Moz 准备 B/C 服务。A 可单独验证，不能代替 I1/I2 收口 |
| W3 服务接入 | I1、I2 收口后实施 I3。集成岗接入 B 后台授权同步（5～8 人日）。身份岗可并行准备 C 的逐项资格、修订与对账（9～14）。先验 B，再放量 C | B 对应 US-058、SC-07、15。C 对应 US-059、SC-08、16～17、19～20、22。先验实名交接、错批拒绝和原批恢复。超出授权人力或交付窗口则停止该产品迁移 |
| W4 分向迁移 | 按[接入核对单](../runbooks/enterprise-oauth-onboarding.md)演练 A/B/C 分向切换、转移未决队列、双轨预算、撤权和回退。旧通道等价覆盖前保留 | US-060、SC-09～12、17～18、21～22、24～26。分列员工全部入口和服务链的时限。共享依赖故障只停受影响路径，不以自动切回旧凭据恢复 |
| W5 真实环境验收 | 扩展到两类身份源，每源两个真实宿主，逐源验证站点。覆盖直连与桥接、真实 B/C、浏览器分段计时及专项 MIP | SC-01～26 对照 M01～09，按组合记录版本、两仓提交和证据。缺组合或失败未闭环时不得签收整条主线 |

W1～W5 仅表示排期。REQ-0248 的 G0 第一波授权仅限原边界，REQ-0249、REQ-0250、REQ-0362 与 Moz SPEC-017 须分别获准。I1～I3 的 22～34 人日只计入加工前置。Lucy OAuth 增量 45～68 人日，包含 W1 的 6～9、W4 的 5～8 和 W5 的 3～5 人日。

## 验收与完成定义

按[联合套件](../qa/uat/suites/req0362-enterprise-oauth/suite.md)记录双仓提交和脱敏结果。站点回归用真实前台浏览器分列导航、可操作、IdP 交互与 API 耗时。触及权限热路径按[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)核验。全部约定组合的正反例、恢复和审计各有证据，回填两仓台账后再判功能合同。未测组合不得宣称兼容。

## 风险

第三方 AS 能力和授权许可不一致，先做逐项预检。密钥轮换可能放大外部请求，须限频并合并取钥。若旧宿主或后台流程无法完成任务，保持原合法入口。若新制品需在无人授权时直接送审，或测得客户高峰窗口超预算，停止该产品迁移。合单不放宽逐项准入。回滚前核对绑定代次与撤销记录，禁用失效凭据。
