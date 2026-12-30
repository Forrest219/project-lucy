# REQ-0362 企业 OIDC 与 MCP OAuth 授权 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | REQ-0362 |
| 台账号 | 无 |
| 目标版本 | v0.50.0 |
| 需求台 | [需求正文](../backlog/entries/REQ-0362-enterprise-oauth.md) · 0.50 核心规划 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3～8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · 治理面 §2 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AR-05 |
| 状态 | S2｜终稿已确权，设计冻结，未授权开发 |
| 独立终审 | [联合终审与处置](../reviews/2026-12-29-enterprise-oauth-final-review.md) · 2026-12-29 |
| 授权边界 | 2026-12-29 委托人仅授权推进 Spec 套件定稿。不含开发、环境联调、部署或发布。 |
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

## 授权后的顺序与退出条件

按[接入核对单](../runbooks/enterprise-oauth-onboarding.md)逐项签收。按统一合同核对首次绑定、逐项资格、双轨主体预算。迁移前登记旧授权清单、外部传播上限和恢复身份。不能证明等价时不退役原入口。按[架构 §3.4～3.8](../access-control/enterprise-oauth-architecture.md#timing)分别签收授权成本、桥接责任和停用上限。先验真实交接载体能传达版本化决定与权威对账回执，再评估自动派发。未签收的桥接组合保持禁用。

| 批次 | 工作与依赖 | 出口及失败处置 |
|---|---|---|
| 1 | 固定原站点、纯 MCP、加工开关与授权基线，验证配置预检和恢复 | SC-01、02、10。恢复失败不得启用 |
| 2 | 单个试点宿主验证 A，复核角色、会话预算和撤权 | SC-03～06、09、13～14、23。身份漂移则停用候选入口 |
| 3 | 与 Moz 分方向放量 B、C，先查状态再送审 | SC-07、08、15～17、19～20、22。异常只停故障方向，按原批次核对回执 |
| 4 | 扩展厂商与宿主矩阵，进行断网、密钥轮换、回退及性能复核 | SC-10～12、18、21、24～26。保留旧通道至存量任务均有可用路径 |

## 验收与完成定义

按[联合套件](../qa/uat/suites/req0362-enterprise-oauth/suite.md)记录双仓提交和脱敏结果。站点回归用真实前台浏览器分列导航、可操作、IdP 交互与 API 耗时。触及权限热路径按[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)核验。全部约定组合的正反例、恢复和审计各有证据，回填两仓台账后再判功能合同。未测组合不得宣称兼容。

## 风险

第三方 AS 能力和授权许可不一致，先做逐项预检。密钥轮换可能放大外部请求，须限频并合并取钥。若旧宿主或后台流程无法完成任务，保持原合法入口。若新制品需在无人授权时直接送审，或测得客户高峰窗口超预算，停止该产品迁移。合单不放宽逐项准入。回滚前核对绑定代次与撤销记录，禁用失效凭据。
