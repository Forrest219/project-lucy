# REQ-0362 × SPEC-017 企业 OAuth 第二轮独立 CR

| 项目 | 记录 |
|---|---|
| 日期与范围 | 2026-12-29 · v0.50.0 核心规划 · Lucy `6ea011815` 与 Moz `48c7c17` 的本地 v0.2 设计套件 |
| 方法 | 修改前冻结两仓统一架构、需求、Spec、Plan、故事、验收、核对单与首轮记录。Codex CLI review 独立只读、无记忆会话逐项复核。冻结输入 SHA-256 为 `a6702f818701f0d87e9bd9d4be72783921d36be419f1741dcc1606b92f27d5da` |
| 结论 | v0.2 仍需修订。首轮八项中三项设计闭环、两项部分闭环、三项未完整闭环。第二轮四项 P1、四项 P2 均已写入 v0.3，尚待复审。保持 S1，非终审，未获开发和联调授权 |
| 入口 | [首轮 CR](2026-12-29-enterprise-oauth-cr.md) · [统一架构](../access-control/enterprise-oauth-architecture.md) · [Spec](../specs/lucy-20261229-enterprise-oauth-spec.md) · [Plan](../plans/lucy-20261229-enterprise-oauth-plan.md) · [Moz 侧处置](https://github.com/Forrest219/project-moz/blob/main/docs/reviews/2026-12-29-spec-017-enterprise-oauth-cr2.md) |

## 1. 独立复核只针对 v0.2

| 首轮编号 | 判定 | 冻结稿依据与剩余问题 |
|---|---|---|
| CR-01 | 部分闭环 | 无映射时允许核验，SC-13 尚未说明标准宿主如何唯一关联核验任务 |
| CR-02 | 未完整闭环 | SC-16 能判定送审资格，尚无批准及撤销交接，也未核算等待 |
| CR-03 | 未完整闭环 | SC-18 已区分签发与资源拒绝，未分验员工全部凭据及服务注册 |
| CR-04 | 部分闭环 | 架构顺序已统一，SC-11 的签名换钥与 SC-17 的 C 切换未覆盖双向服务换钥与身份切换 |
| CR-05 | 设计闭环 | 通道发现矩阵、SC-14 与 M05 一致 |
| CR-06 | 设计闭环 | 交叉范围夹具、SC-15 与 M01 分离员工和服务裁决 |
| CR-07 | 设计闭环 | US-058、SC-07 与 M01 区分水位、运行与检查时间，含缺失反例 |
| CR-08 | 未完整闭环 | SC-17 能区分结果，原发送身份失效后仍缺可信补关联和未落批证明 |

## 2. 第二轮意见与作者修订

行号为 v0.2 原位置。以下动作均为设计修订。[联合用例](../qa/uat/suites/req0362-enterprise-oauth/cases.md)与[现场核对单](../runbooks/enterprise-oauth-onboarding.md)承接后续验证。

| 编号 | 等级与位置 | 修订及判据 |
|---|---|---|
| R2-01 | P1 · Lucy Spec L69 | [交接](../access-control/enterprise-oauth-architecture.md#exchange)以 Lucy 现值为准，Moz 分行确认修订。撤销即生效，重批不换业务键。SC-19、M06 |
| R2-02 | P1 · US-059 L21–24 | [人工成本](../access-control/enterprise-oauth-architecture.md#cost)按冻结制品而非调度次数计。获准后自动投递，未授权新版本等待。SC-20、M06 |
| R2-03 | P1 · SC-18 L24 | [停用计时](../access-control/enterprise-oauth-architecture.md#timing)分开 OAuth 与全入口关闭，存量凭据和站点会话不清零不能签收。SC-21、M08 |
| R2-04 | P1 · SPEC-017 L41–43 | [权威对账](../access-control/enterprise-oauth-architecture.md#reconcile)按写入截点、历史完整性、原业务键与核对回执分别处理四类结果。SC-22、M07 |
| R2-05 | P2 · Lucy Spec L58–60 | [一次性核验](../specs/lucy-20261229-enterprise-oauth-spec.md#bind)以实名工单和独立事件核对，反验并发错配、重用和不支持的宿主。SC-23 |
| R2-06 | P2 · SC-09 L15 | B 和 C 分别停用注册，复测既发票、过期缓存及另一方向。SC-24、M08 |
| R2-07 | P2 · SC-17 L23 | 同主体换钥、更换身份、提交前后失败和恢复身份按 B/C 分列。SC-25、M08 |
| R2-08 | P2 · 核对单 L43–47 | [桥接运营责任](../access-control/enterprise-oauth-architecture.md#bridge)按上游、桥接和资源拆分，缺签收禁用该组合，旧备份追平撤权后才可恢复。SC-26、M09 |

## 3. 评审边界与决策

- **授权成本**。按 Moz 既有版本及内容去重复核，合单仅减少固定操作。合成例的 35、15、405 人工分钟用于核算检查，不能当作客户收益。需实测高峰交付、值班空档及对账恢复。
- **撤权与运营**。15 分钟只作演练卡。需确认实际企业上限、全凭据归属、快照有效期与各链传播证明。客户指定桥接运营方并签收成本与恢复责任后才可启用该组合。无责任方不影响合格直连单独评估。
- **既有治理**。沿用首轮复核的架构框架、AUTH-07/08、AR-05 及 ADJ-004/005。P1 问数方沿用纯 MCP 与旧入口，P2 权限授权面增加逐项核验，P3 交付运维面增加值班与恢复负担，P4 事实口径不变。按最差子面判 P2、P3 下降。P3 产品级复核要求保留存量合法路径及独立恢复人，见 SC-19～26。缺补偿不得迁移。无新增画像、菜单或运行变更。
- **终审前置**。确认是否接受逐项授权和受控交接载体，证明两端可保存完整历史、获取可信事件与对账回执。确认客户签收的运营人与阈值。文档门禁和算例复算均不能替代真实环境验收。
