# MCP P0／P1 Spec 套件优化记录

日期：2026-12-12。设计依据：[MCP能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) v0.5-draft §1.3–1.6／§3，以及[OPS Read／CUD能力图](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)。

委托人已批准此前Before／After建议，授权优化P0、P1套件，指定这些功能计划作为0.45上线，本次不做落地实现、不做UAT。此次完成 **29组Spec／Plan（58份文档）：6组新建、23组修订或增量关联**，逐份标记`本次优化计划版本 = v0.45.0`。该字段是计划标签，不是上线结论；本记录不扩大发布范围或替代各Spec头部现值。

## 版本与授权边界

- 新建0251／0252／0253／0200／0205／0174均为S1草案；既有S0／S1／S3／S4／S5及已收口切片保持原意，不因文档优化进阶或倒退。
- 0240–0242的0.42基础范围及MC-G差异保留；0218–0220基础目标由其原合同及独立迁车记录裁定，本任务不调整基础列车。本次职责／协议／诊断增量标签为0.45。现有实现、旧UAT和历史失败只能说明各自原范围，不能覆盖新增SC。
- 本轮只改设计、Spec／Plan及必要索引／需求现值镜像；不运行产品、不启动Docker、不生成数据、不执行测试或UAT。静态文档检查单独记录，不记为功能通过。
- 新功能终稿确权、运行开发授权、功能合同收口、UAT结果、上线放行分别按治理办理。当前缺失的测试台新增勾连须在后续执行前登记，本轮不虚构套件／跑次或改写历史判定。

## Before／After与合同清单

下表SC为新增或强化的后续验收设计，全部未在本轮执行。编号按各Spec解释，不跨Spec合并。P1-A／B／C是阅读分组，不是一张超过容量的施工切片；未来开工须按依赖另切每片≤5，且全局S4容量仅警报不阻断。

| 文档分组／需求 | Before | After | Spec／Plan与增量SC |
|---|---|---|---|
| P0／REQ-0251（新） | 仅角色设计，无WebUI职责隔离合同 | 两职责包显式分授、兼岗与独立业务读取；Owner治理可达；旧实例预检迁移与激活恢复 | [Spec](../specs/lucy-20261212-ops-duty-separation-spec.md)／[Plan](../plans/lucy-20261212-ops-duty-separation-plan.md)；SC-01–10 |
| P0／REQ-0252（新） | 清单分散，名字绑定授权与幂等 | 单一注册表、完整action/view授权、三档预算；稳定操作身份、旧计划兼容与崩溃重放 | [Spec](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)／[Plan](../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md)；SC-01–09 |
| P0／REQ-0253（新） | 0241全部普通写仅Admin | 普通草稿／导入按域对象分授；高影响生命周期、来源元数据、预演与持久恢复单列 | [Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md)／[Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md)；SC-01–08 |
| P0／REQ-0200（新） | 无权工具可先泄露业务参数诊断 | 工具通道先拒绝；合法缺参及action/对象授权顺序明确，保留unknown与绝对禁止语义 | [Spec](../specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md)／[Plan](../plans/lucy-20261212-mcp-tool-auth-guard-order-consistency-plan.md)；SC-01–09 |
| P0／REQ-0205（新） | 现行工具面与旧六项校验漂移 | 冻结R1＋现行完整精确profile，独立gold，三个证据消费者一致 | [Spec](../specs/lucy-20261212-mcp-contract-profile-validation-spec.md)／[Plan](../plans/lucy-20261212-mcp-contract-profile-validation-plan.md)；SC-01–10 |
| P1-A／REQ-0175 | 工具波次未充分限定对象与维护任务 | 精确key／目录段、正文与ACL分授；差异维护与失败重放闭环 | [Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md)／[Plan](../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md)；SC-13–17 |
| P1-A／REQ-0176 | 发布依赖叙述过期，保存与生效易混 | 刷新L25-11现值但不解锁W-B；资产、责任人、提交、采用与业务复验分列 | [Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md)／[Plan](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md)；SC-11–14 |
| P1-A／REQ-0177 | 窄包委托与高危发权边界不完整 | 持久委托创建／撤销、受托上限、独立读影响面；高危转Owner可信WebUI | [Spec](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md)／[Plan](../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md)；SC-15–19 |
| P1-A／REQ-0178 | 通用凭据管理易扩大维护权限 | 明确目标和动作委托；高危MCP拒绝、Owner路径对照、明文一次交付与脱敏重放 | [Spec](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md)／[Plan](../plans/lucy-20261203-ops-config-assistant-credentials-plan.md)；SC-13–17 |
| P1-A／REQ-0182 | 以四子项工具面描述完整助手 | 明确必要维护清单及四子条各自承诺；不扩伞形范围 | [Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md)／[Plan](../plans/lucy-20261203-ops-full-config-assistant-program-plan.md)；引用四子条，无独立SC |
| P1-A／REQ-0179 | 身份说明不足以解释职责与可用动作 | 三条instructions一致披露当前身份与实际范围，不新增whoami或强制登录 | [Spec](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md)／[Plan](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md)；SC-11–14 |
| P1-B／REQ-0180 | 首次作者金样可能被当每次全套必做 | 按任务列必要资产与确认成本；旧新工具profile映射；作者产物与业务确认分开 | [Spec](../specs/lucy-20261203-customer-authoring-skills-spec.md)／[Plan](../plans/lucy-20261203-customer-authoring-skills-plan.md)；SC-17–20 |
| P1-B／REQ-0218 | 原话与续问合同已有，增量须守隐私与参与度 | 最小采集、敏感读取分授，保留active/inactive及合法开题／续问 | [Spec](../specs/lucy-20261209-inquiry-question-capture-spec.md)／[Plan](../plans/lucy-20261209-inquiry-question-capture-plan.md)；SC-13–15 |
| P1-B／REQ-030-098 | 默认上下文已落代码，效果仍须对照 | 按实际任务采用口径，普通事实题无强制知识调用，保留既有证据边界 | [Spec](../specs/lucy-20261123-default-business-context-adoption-spec.md)／[Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md)；SC-09–11 |
| P1-B／REQ-030-099 | 已有NO-GO与暂停新跑次 | 冻结同身份同任务的正确性、步骤、调用／上下文与耗时口径；暂停不解除 | [Spec](../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md)／[Plan](../plans/lucy-20261123-mcp-inquiry-performance-baseline-plan.md)；SC-16–18 |
| P1-B／REQ-030-017 | 解释可能混淆权限／缺数／结构／运行原因 | 原因与责任路径可核对，零上游零事实行，合法重试可达 | [Spec](../specs/lucy-20261107-explain-diagnostic-shape-contract-spec.md)／[Plan](../plans/lucy-20261107-explain-diagnostic-shape-contract-plan.md)；SC-09–11 |
| P1-B／REQ-030-028 | 静态语义时间易被误当物理水位 | 主动探测按授权与超时，未知如实披露，不成为普通问数强制前置 | [Spec](../specs/lucy-20261109-physical-freshness-contract-spec.md)／[Plan](../plans/lucy-20261109-physical-freshness-contract-plan.md)；SC-12–14 |
| P1-B／REQ-0128 | query-bind故障需区分结构漂移与运行失败 | 同码关联、明确责任和恢复路径，不顺带解除开发前置 | [Spec](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md)／[Plan](../plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md)；SC-08–10 |
| P1-C／REQ-0228 | S5仅A1/A2/B，不代表动作面完成 | 后继健康、技术诊断、敏感库存和主动动作分授；peek不隐含执行 | [Spec](../specs/lucy-20261209-ops-observability-control-surface-spec.md)／[Plan](../plans/lucy-20261209-ops-observability-control-surface-plan.md)；SC-15–18 |
| P1-C／REQ-0219 | 0.41窄范围S5，既有后续增量待验 | 后继敏感留痕读取独立、真实终态与缺证明确，不存结果单元格 | [Spec](../specs/lucy-20261209-lucy-io-full-record-spec.md)／[Plan](../plans/lucy-20261209-lucy-io-full-record-plan.md)；SC-23–26 |
| P1-C／REQ-0220 | 审计展示合同不等于完整追责 | 技术健康与业务原文分授；身份、变更、终态及证据边界可核对 | [Spec](../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md)／[Plan](../plans/lucy-20261209-audit-inquiry-trace-upgrade-plan.md)；SC-14–17 |
| P1-C／REQ-0230 | 治理来源错数观察，影响版本未复核 | 同代快照与独立真值、失败不冒充零，纯MCP有恢复下一步 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md)／[Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md)；SC-10–13 |
| P1-C／REQ-0171 | 已有scoped收口，后继故障面未全覆盖 | 沿原权威与共同提交，受影响范围关闭、无关合法请求同窗成交 | [Spec](../specs/lucy-20261202-control-data-plane-decoupling-spec.md)／[Plan](../plans/lucy-20261202-control-data-plane-decoupling-plan.md)；SC-16–19 |
| P1-C／REQ-0143 | 已有窄修与历史FAIL，未验不等于通过 | 业务活性、原凭据和恢复对照；健康200不代替业务可用 | [Spec](../specs/lucy-20261201-authorization-write-liveness-spec.md)／[Plan](../plans/lucy-20261201-authorization-write-liveness-plan.md)；SC-10–13 |
| P1-C／REQ-030-073 | 局部兼容合同不能证明每次升级可靠 | 按候选／制品／支持路径取证；账号、Token、持久化和业务恢复逐项核对 | [Spec](../specs/lucy-20261118-customer-upgrade-reliability-gate-spec.md)／[Plan](../plans/lucy-20261118-customer-upgrade-reliability-gate-plan.md)；SC-19–22 |
| P1-C／REQ-0174（新） | 无整实例一致性恢复独立合同 | 一致恢复点、独立卷、安全状态新鲜度与原合法MCP恢复；不重新认领、不触发HA | [Spec](../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md)／[Plan](../plans/lucy-20261212-instance-consistent-backup-recovery-plan.md)；SC-01–08 |
| P0-关联基线／REQ-0240 | 0.42基础S3，原存储差异未闭合 | 保留0.42与MC-G差异，挂0253后继职责合同；不称现有逐文件替换为事务 | [Spec](../specs/lucy-20261211-metric-catalog-schema-spec.md)／[Plan](../plans/lucy-20261211-metric-catalog-schema-plan.md)；基线原SC；增量见0253 |
| P0-关联基线／REQ-0241 | 0.42基础S3，Admin-only写与新分工不同 | 保留基础授权和Excel差异；普通维护分授独立归0253，不直接改现有权限 | [Spec](../specs/lucy-20261211-metric-webui-form-spec.md)／[Plan](../plans/lucy-20261211-metric-webui-form-plan.md)；基线原SC；增量见0253 |
| P0-关联基线／REQ-0242 | 0.42基础S3，巡检与MCP同源ACL已有 | 保留Agent ACL与非阻断轻路径；后继维护／诊断scope归0253 | [Spec](../specs/lucy-20261211-metric-binding-mcp-spec.md)／[Plan](../plans/lucy-20261211-metric-binding-mcp-plan.md)；基线原SC；增量见0253 |

## 四类用户的正面回应

| 核心用户与故事 | 本次合同如何回应 | 后续必须同时证明 |
|---|---|---|
| CIO张三：IT能否维护但不看业务？兼岗能否授权？ | 0251分授两职责与业务读取；0177／0178定义有限委托和高危Owner路径；0219／0220区分敏感审计与技术证据 | 越界拒绝、撤权生效；同人明确组合后合法任务成交。宿主root／DB特权与第三方模型数据流是独立边界 |
| 系统运维李四：如何升级、恢复和判断真实可用？ | 0228细化技术健康与动作；0171／0143核对业务活性；030-073与0174设计候选升级和独立卷恢复 | 健康与真实业务分列、原凭据可用、已撤Token不复活、未知有恢复路径；当前不承诺多副本HA或固定SLA |
| 数据Ops王五：我到底要维护多少？能自己处理哪些？ | 0175–0178／0182列必要资产与责任人；0180按任务选择材料；0253委托普通指标维护，认证等单列 | 差异、保存、运行采用和业务复验可核对；普通维护无需每次找CIO；无关资产与原问数不受阻 |
| Explorer赵六：少折腾了什么，错误后能否继续？ | 0252守旧客户端与续查；030-098／099用任务结果与成本衡量；Explain／freshness／0128给可信原因和下一步 | 合法纯MCP路径继续完成，必要澄清后续问；拒绝、缺数与运行错误不混淆；不强制每题先查知识或指标 |

## 依赖与尚未推进的范围

1. P0先冻结0251职责权威、0252稳定能力／操作合同；0200与0205分别约束门禁顺序和独立验证。0253、0177／0178消费这些共同合同，不新建第二份身份、权限或操作事实源。
2. 指标后继实现须先兑现0240–0242相关MC-G差异，尤其跨域存储原子性；不能把当前两次rename当作已实现事务。0176保留原发布前置，030-099继续NO-GO及暂停新跑次，0128原开发前置不解除。
3. 0174在终稿前须落实独立可信安全基线和现有合法Owner恢复入口；备份自身摘要不能证明撤权新鲜度，不能重新开放bootstrap。当前S1不掩盖这些待决前提。
4. 0181作者工具包扩展、0199数据修剪仍是候选需求，暂无独立Spec；本次未将它们或质量飞轮0243、Data API、Moz、附件、0139多副本HA扩成新施工范围。沿各自既有排期与授权，不作本轮完成项。

## 设计交叉审阅与静态检查

本轮由并行审阅交叉核对各组，并回写具体合同：Owner空职责时可授予；capability/action/view不可拆元组；策略落盘后按pending_runtime真实恢复；旧新别名共享幂等认领且schema升级不换操作键；受限委托有可创建／撤销路径；高危凭据仍经OwnerWebUI；指标完整状态转移、元数据范围、删除后回执及存储中断恢复明确。

静态检查结果（2026-12-12）：

| 检查 | 结果与边界 |
|---|---|
| 58份Spec／Plan逐文件`--file`严格检查 | 全部通过；不靠既有基线豁免放行本批形态 |
| v0.45.0标签覆盖 | 58／58；旧基础目标独立保留 |
| 本批合同、总纲及本记录的相对文件链接 | 文件目标均存在；不是浏览器或链接锚点验收 |
| `npm run lint:spec-docs` | 通过，872文件；仓库存量1034项基线豁免未增加 |
| `npm run lint:spec` | 通过；保留原有两项警告：paired_quiz缺失、demo_readonly的permission_model_version迁移窗口 |
| `npm run lint:terminology` | 通过，1414文件 |
| `npm run lint:ia-boundary` | 通过 |
| 本批合同及相关索引`git diff --check` | 通过 |

检查只证明文档形态、文件引用与术语一致性，不产生功能、性能、安全或UAT通过结论。原测试台、历史失败和本次新增验收待执行事实保持；没有运行实现、功能测试或UAT跑次。
