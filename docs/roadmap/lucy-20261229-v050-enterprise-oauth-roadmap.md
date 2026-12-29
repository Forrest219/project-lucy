# Lucy × Moz v0.50.0 企业 OAuth 执行范围与开发波次

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Roadmap / v1.0 · 2026-12-29 |
| 状态 | 委托人已确认 P0 核心主线及规划顺序。0.50 尚未开线，联合验收 NOT RUN |
| 授权边界 | 仅调整需求优先级、容量和计划。未新增开发、联调、UAT、部署或发布授权。保留各需求原阶段 |
| 适用域 | 产品取舍、架构 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · 治理面 §2 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AR-05 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](lucy-20261212-product-architecture-framework.md) · [统一架构 v1.0](../access-control/enterprise-oauth-architecture.md) · [设计终审](../reviews/2026-12-29-enterprise-oauth-final-review.md) |
| 范围依据 | [需求台已批准勘误](../backlog/README.md#scope-errata-20261228)更新[原范围单](../releases/v0.50.0-scope.md)的执行优先级与分母，保留原件和开线条件。按[版本合同 §2.1](../specs/lucy-20261118-version-axis-naming-spec.md)在允许修订时由版本负责人核销 |
| 两仓计划 | [Lucy REQ-0362](../plans/lucy-20261229-enterprise-oauth-plan.md) · [Moz 0.50 范围](https://github.com/Forrest219/project-moz/blob/main/docs/roadmap.md#enterprise-oauth) · [Moz SPEC-017 计划](https://github.com/Forrest219/project-moz/blob/main/docs/plans/2026-12-29-v050-enterprise-oauth-plan.md) |

## 产品取舍

任务：员工通过企业身份使用原有问数权限，Lucy 按授权同步加工状态，Moz 仅递交已经获准的制品。

取舍：优先安排三条授权路径和必需的加工前置，保留单组织部署、现有菜单及独立审批，增值模块默认关闭。高阶治理与旧入口退场各有条件。

可验证结果：纯 MCP 合法用户能继续问数，关闭模块时无外呼，未授权制品不能提交。三条路径均可独立撤权和恢复，回执丢失不产生第二份暂存。

<a id="scope"></a>
## 1. 版本范围与前置条件

| 优先级 | 范围及依赖 | 完成判据 |
|---|---|---|
| P0 核心主线 | [REQ-0362](../backlog/entries/REQ-0362-enterprise-oauth.md) 对应 [Moz US-058～060](https://github.com/Forrest219/project-moz/blob/main/docs/stories/v0.50.0.md) 和 [SPEC-017](https://github.com/Forrest219/project-moz/blob/main/docs/specs/spec-017-enterprise-oauth.md) | 员工 A、只读 B、送审 C、轮换与撤权均有正反证据。Lucy SC-01～26 和 Moz M01～09 交叉核对，三条故事各自验收 |
| P0 前置 I1 | [REQ-0248 移交](../plans/lucy-20261211-moz-handoff-export-plan.md) | 复验已落地的模块开关、能力握手和授权裁剪。沿用 G0 的 M0/I0/I1 界限，不能推及后续工作 |
| P0 前置 I2 | [REQ-0249 暂存](../plans/lucy-20261211-moz-publish-staging-and-acl-prefill-plan.md) | 先确认发布包与回执、REQ-0161 写锁和恢复边界。验幂等、行权预填和独立审批，供 C 使用 |
| P0 前置 I3 | [REQ-0250 新鲜度](../plans/lucy-20261211-moz-freshness-and-unified-journey-plan.md) | I1、I2 收口且物理水位与 SPI 合同冻结后实施。后台快照失权或过期时显示未知，供 B 使用 |
| P1 | [REQ-0265 高阶治理](../backlog/entries/REQ-0265-ops-skill-and-eval-domain-mcp.md) | 仅在有独立容量且完成自身确权、授权后并行，不占用 P0 人力 |
| 条件推进 | [REQ-0252 Phase 3](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) | 先验证 OAuth 双轨稳定、合法任务有替代路径，再核对 REQ-0262 兼容窗与旧别名、旧资源调用归零。存量目录维护按原计划，别名退场不授权停用静态凭据 |
| 弹性候选 | [REQ-0198 Phase 2](../backlog/entries/REQ-0198-governed-semantic-data-api.md) | 仅固化语义端点，另立 Spec，容量不足顺延。Phase 1 仍为 0.46 弹性目标，不自动转入 |

P0 依赖缺证时，记录未完成项及受影响通道。即使员工 A 已通过，也不能据此判定 B/C 或整条主线通过。前置项保留各自验收，联合用例按编号复用证据，不把同一用例在两仓重复计为成果。P1、条件项、弹性项不计入本主线验收分母。原远期方向未在本表升级的部分不新增交付承诺。

<a id="waves"></a>
## 2. 五波计划与交付顺序

W1～W5 是本次跨仓排期编号。I1～I3 是加工业务依赖，A/B/C 是授权通道。既有 G0 第一波授权不能按名称平移至 W1。0.50 开线前核对 0.44、0.45 主线收口、REQ-0252 注册与 REQ-0251 职责分授基线，并取得开线确认。各项运行工作分别取得开发授权，联合环境另获执行许可。

| 波次 | Lucy 身份 | Lucy 集成 | Moz | 联合验证 | 合计人日 | 工期（周） | 交付条件 |
|---|---:|---:|---:|---:|---:|---:|---|
| W1 基线与预检 | 3～5 | 3～4 | 3～5 | 2～3 | 11～17 | 0.75～1.25 | 对齐主体、资源、交接与恢复条件，保留旧路径基线 |
| W2 员工与加工基础 | 17～24 | 14～22 | 10～15 | 4～6 | 45～67 | 4.25～6 | A 单宿主试点与 I1/I2 并行，Moz 独立验证服务端与回传客户端 |
| W3 服务接入 | 9～14 | 13～20 | 10～15 | 3～5 | 35～54 | 3.25～5 | I3 就绪后先验 B，再开放 C。C 的资格与回执准备可与 B 并行 |
| W4 双轨迁移 | 3～5 | 2～3 | 4～6 | 4～6 | 13～20 | 1～1.5 | 分向轮换、撤权与恢复，未知结果暂停派发 |
| W5 真实环境验收 | 2～3 | 1～2 | 2～4 | 7～11 | 12～20 | 1.75～2.75 | 复验全部约定组合与专项性能，两仓分别留证 |
| 合计 | 34～51 | 33～51 | 29～45 | 20～31 | 116～178 | 11～16.5 | 达到功能合同判据后另行判断版本放行 |

<a id="capacity"></a>
## 3. 容量和外部依赖

- **排期假设**　以 Lucy `86af9177b`、Moz `bb424a2` 为基线。四岗各一人，每周各投入 4 个有效人日。同波按最忙岗位耗时计算，五波顺序相加。建议预留 **14～17 周**，未承诺开工或交付日期。优先保留 Lucy 两岗。若两岗由一人各投入 2 人日，重算为 19.75～29.75 周。
- **预算归属**　Lucy 67～102 人日中，OAuth 增量 45～68，加工前置 22～34（I1 复验 2～4、I2 12～18、I3 8～12）。Moz 29～45，联合验证 20～31。若加工已有单独预算，OAuth 含联合验证仅增 94～144 人日，依赖顺序不变。波次表与此处为同一批投入的两种拆分。未计 P1、退场、弹性候选、新建身份平台、客户审批等待、桥接代运营或整版发布。
- **外部交付**　企业 IAM 提供身份源、可按资源签发的授权服务器、客户端注册和可信事件。治理人员确认实名交接、完整历史、峰值人工预算与最晚交付时间。企业 IAM 或受托方签收桥接值班、许可、备份恢复和停用同步。缺少任一项就限制相关组合并重估等待时间，不以演练数值承诺客户时限。
- **共同退出条件**　按[联合用例](../qa/uat/suites/req0362-enterprise-oauth/cases.md)与[接入核对单](../runbooks/enterprise-oauth-onboarding.md)记录两仓提交、环境和脱敏关联号。至少一种自托管及一种企业托管身份源，每源两个真实宿主和站点登录，覆盖合格直连与桥接，真实验证 B/C。缺失关键组合就保留未通过记录，禁止以单端模拟或文档 CI 代替验收。
