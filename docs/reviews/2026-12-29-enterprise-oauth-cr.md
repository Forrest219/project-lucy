# REQ-0362 × SPEC-017 企业身份接入首轮独立 CR

| 项目 | 记录 |
|---|---|
| 日期与范围 | 2026-12-29 · v0.50.0 核心规划 · Lucy `6ea011815`、Moz `48c7c17` 上的本地 v0.1 草案 |
| 方法 | 修订前冻结统一架构、Lucy Spec／Plan／套件、Moz 故事和 Spec。Codex CLI `review` 以独立只读、无记忆会话审阅冻结文本。作者对照现行合同、源码与官方规范修订到 v0.2 |
| 结论 | v0.1 需修订。独立审阅提出 4 项 P1、4 项 P2。下表均已修订文档，待复审。未独立复核修订稿，未确权、未授权开发、未实测 |
| 入口 | [统一架构](../access-control/enterprise-oauth-architecture.md) · [Lucy Spec](../specs/lucy-20261229-enterprise-oauth-spec.md) · [Plan](../plans/lucy-20261229-enterprise-oauth-plan.md) · [Moz 处置](https://github.com/Forrest219/project-moz/blob/main/docs/reviews/2026-12-29-spec-017-enterprise-oauth-cr.md) · [联合用例](../qa/uat/suites/req0362-enterprise-oauth/cases.md) |

## 独立意见与作者处置

位置引用冻结稿原行号。编号用于关联修订与验收，不代表实测通过。

| 编号 | 程度与位置 | 原问题与影响 | v0.2 修订及复验 |
|---|---|---|---|
| CR-01 | P1 · Lucy §1 L51 | 同人在不同应用的 sub 可能不同，预绑定没有可信起点 | [独立核验](../specs/lucy-20261229-enterprise-oauth-spec.md#bind)，零权限核验后人工确认并重新取票，纯 MCP 无站点前置。SC-02、03、13 |
| CR-02 | P1 · Moz §3 L35–36 | 产品获准无法证明该次送审有资格 | [逐批资格提案](../specs/lucy-20261229-enterprise-oauth-spec.md#batch)与写入点重验，同产品两个批次独立裁决。SC-08、16 |
| CR-03 | P1 · Lucy §4 L80 | 外部停用后桥接方可能仍可续签，短令牌无法给出总上限 | [分段计时](../access-control/enterprise-oauth-architecture.md#timing)并明确无界时不得宣称满足时限。SC-09、18 |
| CR-04 | P1 · 架构 §3 L54 | 换源与普通轮换的先后顺序互相矛盾，撤销后无恢复身份 | [统一切换点](../access-control/enterprise-oauth-architecture.md#cutover)，分开密钥、身份、紧急停用。SC-10、17、18 |
| CR-05 | P2 · 架构 §3 L51 | 统一要求 OIDC Discovery 会误拒合法服务 AS | [逐通道预检](../access-control/enterprise-oauth-architecture.md#profiles)，覆盖仅 OAuth 元数据与仅人员登录。SC-01、14 |
| CR-06 | P2 · 夹具 L7 | 人员与服务同时无权，无法区分裁决方 | [交叉范围](../qa/uat/suites/req0362-enterprise-oauth/fixtures.md)，分离后台同步和员工查询，检验发送前撤权。SC-07、15 |
| CR-07 | P2 · US-058 L11 | 将次日加工完成时间当作数据覆盖时间也可能过验 | 三个不同时间及缺水位反例。SC-07、M01 |
| CR-08 | P2 · US-060 L31–34 | 只验查询轮换，缺少回执不明时换送审身份的处理 | 按原键核对，明确双方责任与禁止重发条件。SC-08、17、M03、M04 |

## 补充合同核对

- 对照[架构框架 v1.0](../roadmap/lucy-20261212-product-architecture-framework.md) §1、[架构裁定](../governance/arch-decisions.md) ADJ-004／005、MCP 总纲 v0.10 草案、权限总纲 v1.0、治理面 v1.1。沿用工具命名与会话协商，不新增工具。按 AUTH-07 处理首次控制面写权，按 AUTH-08 校验交付时权限。保持 [F3／F4](../access-control/adr-post-p15-roadmap-freeze.md) 边界，身份声明不生成角色或行策略。
- [站点校验](../../webui/server/auth/oidc-client.ts) 当前依赖显式端点。发现、候选核验和双轨均为拟议能力。按 [MCP 授权](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)区分资源发现与 AS 发现。[OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html) 的登录断言不能替代 [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068.html) 的访问令牌。
- [REQ-0250 §2](../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) 约定后台同步。SC-15 用两层授权分别取证，员工提问不得同步回源。新旧入口同时存在时，主体预算不能随宿主或授权变化重置。
- [接入核对单](../runbooks/enterprise-oauth-onboarding.md) 补足网络位置、责任人、存量低频任务、预检与真实试用的区别。回退保留撤权水位。

## 画像五问与结论

1. 触及 P1 问数、P2 权限授权、P3 交付运维与运行观察、P4 业务结果，依据为两端授权入口、送审和水位展示。
2. [Spec 四行画像](../specs/lucy-20261229-enterprise-oauth-spec.md) 逐面比较。P1 减少手工配置，P2 增加核验，P3 增加接入工作并改善定位，P4 保留事实口径。
3. P2 用受控核验及差异单补偿，见 SC-13、16。P3 在私有化和纯 MCP 部署保留原通道与恢复身份，见 SC-10、17、18。
4. 按最差子面，P2、P3 均为下降。P3 触发产品级复核。可选接入且旧路径保留时设计可继续。无法恢复或旧任务失去入口时停止切换。
5. 企业 IT 与独立审批分别归入 P3 与 P2。报告、语义口径、管理质量口径无新增授权入口。未发现需新增的画像。

## 仍待终审

确认首次核验与批次资格的管理载体、逐批预登记对无人值守调度的成本、桥接运维责任、存量凭据归属、快照有效窗口与企业停用上限。无客户 IdP、宿主或服务联调证据。保持 S1，不能按本记录开工。
