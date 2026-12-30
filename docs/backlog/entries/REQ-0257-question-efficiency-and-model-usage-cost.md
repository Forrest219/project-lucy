# REQ-0257：企业 Agent 数据消费采集底座（含问询成本）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条需求正文；规范以配对Spec为准 |
| 稳定 ID | REQ-0257 |
| 类型 / 优先级 | 需求 / P1（0.43同列车非核心：数据基础） |
| 阶段 | S5（终稿确权且开发授权已获得；采集底座已实现，QCF-v043 14/14 PASS） |
| 目标版本 | v0.43.0 |
| 文档修订 | 2026-12-16，S5 验收收口；规范合同仍为 v1.0，QCF-v043 独立 Docker lean 验收 14/14 PASS |
| 来源 | 委托人先提出时间/token成本，明确本期不做看板；随后提供OpenRouter State of AI 2026参考，要求Lucy 0.43具备未来企业内部Agent数据消费报告的数据基础，形成持续优化循环 |
| 授权边界 | 2026-12-16 获运行开发与 S5 推进授权，已完成采集底座实现与独立隔离 Docker lean QCF-v043 验收（14/14 PASS）；不改原Trace历史S5合同或扩张新出口 |

## 本期范围

规范事实源为[问询成本采集底座Spec](../../specs/lucy-20261212-question-cost-capture-foundation-spec.md)，施工分解见[配对Plan](../../plans/lucy-20261212-question-cost-capture-foundation-plan.md)。

- **采集/埋点**：Lucy可见的入口/工具/内部尝试、指定边界UTF-8字节、既有本地耗时、可信事件时问询及作用域关联。复用已有Buffer/编码结果，不重复复制/序列化大载荷，不增加问数门禁。
- **可选模型用量底座**：统一内部typed writer与有界白名单存储；仅单次模型调用的final usage，带producer/model/schema、可信context与revision幂等。没有生产producer就保持未知，不制造0-token记录。
- **轻加工**：字段校验、标准化、去重、关联，按同来源/同口径/同集合进行count/sum/min/max及有效/缺失计数；入口和内部attempt分开，真实重试成本保留，重复重放不多算。
- **企业消费关联**：可信消费者/可得应用用途、完整命名空间的typed资产引用、实际观察动作、当次可得版本/运行引用及覆盖。资源和版本只在真实解析/执行观察点取得，缺失不回查当前配置补造；同调用多资产不重复计算或分摊成本。
- **迁移与留存**：nullable增量迁移、不猜回填旧行；随父调用/问询生命周期清理，可选usage表明确未关联记录保留锚点、修订不续命；缺失/重建占位不按有效0统计。

## 明确不做

不做WebUI/看板/报告渲染/排行/告警、p50/p95分析、价格或费用换算、自动预算/扣费/限流、复杂OLAP/多年汇总归档、Agent行为或任务语义分类器。无新HTTP/MCP工具、模型网关、宿主适配器、用户最终答复起止或正文采集；不改既有导航和usage KPI。完整问答耗时、企业全部Agent活动、模型总消耗及公司总成本在缺来源时仍不可算。

输入/输出字节不是模型token，准备响应不代表送达或模型消费；累计调用耗时不是用户完整等待。现有页面Token多指访问凭证，不能用于推算模型消耗。上述口径以及缺失、重试和并发的精确规则只在Spec维护。

## 验收与交接

- 原SC-01–10保留，新增SC-11–13；精确QCF-R0/01–13和[QCF-v043测试槽](../../qa/uat/suites/question-cost-capture-foundation/suite.md)已在独立隔离 Docker lean 栈完成全量验收并归档 [PASS 报告](../../qa/uat/suites/question-cost-capture-foundation/runs/2026-12-16-qcf-v043-s5.md)（14/14 PASS，exit 0）；数据金样不能冒充生产模型适配或报告已产出。
- [0.43范围](../../releases/v0.43.0-scope.md)与[统筹Plan v1.1](../../plans/lucy-20261212-trace-development-handoff-plan.md)登记新增独立Spec及后端owner；六条Spec容量6/5仅软提醒，不将新出口塞进原SC。
- 原REQ-0218/0219/0220、REQ-0133和P1-36的阶段/SC/历史证据不变。0257的设计与测试合同独立复核，原五条终审不自动覆盖本条。
- 原43文件交接与早期0257 v0.1二十文件草案包均保持冻结；本次[企业消费增量包](../../reviews/evidence/2026-12-12-trace-agent-consumption-handoff/)在最初43文件包上完整提供0257最新版，替代而不叠加v0.1草案包。[本轮复核](../../reviews/2026-12-12-enterprise-agent-consumption-foundation-review.md)不代替CLI确权、实现或UAT。
- [报告问题与底座映射](../../design/2026-12-12-enterprise-agent-data-consumption-report-foundation.md)解释产品方向；字段/SC以本Spec为唯一事实源。本期明细365天内可复算，多年历史另需长期汇总/归档，不对已过期或未观测数据补0。

<a id="lucy-056"></a>

## 来源与背景 · 2026-12-29 LUCY-056

- 任务：治理方要识别定位渠道消耗了多少查询，区分发现、事实取数和断连补查。见[脱敏会话](REQ-0223-data-qa-regression-gate.md#lucy-056)。
- 证据：21 次调用中，首轮 9 次、追问 1 次、提供来源后 11 次。第 6–8 次仅探查三个维度就返回 1,080 行。行数可核，宿主模型用量、可节省金额和各次数据库耗时无法由此得出。
- 决定：继续作为分轮成本样例。对照[受限维度检索](REQ-0359-dimension-value-discovery.md)时只比较同口径可见计数，重试另列，未采集用量保留未知。不新增采集字段或变更原验收。

## 设计过程与关联

2026-12-12先作S0现状核对，随后进入S1并形成v0.1采集/轻加工草案，会话内R2关闭计时/窗口/溢出/清理四项问题。当前v0.2按企业Agent数据消费报告目标补消费者、资产、动作、版本和覆盖；保持S1，原内部复核不自动覆盖新差集，CLI披露授权仍未取得。

- [常青需求池](../README.md) · [原问询采集](REQ-0218-inquiry-question-capture.md) · [完整留痕](REQ-0219-lucy-io-full-record.md) · [追踪读面](REQ-0220-audit-inquiry-trace-upgrade.md)
- [既有审计计量边界](../../specs/lucy-20261019-audit-trust-and-admin-investigation-spec.md) · [体感仪表盘后续方向](../../specs/lucy-20261107-stored-user-experience-dashboard-alerts-spec.md)（不在本期）
