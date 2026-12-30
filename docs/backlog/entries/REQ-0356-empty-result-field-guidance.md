# REQ-0356 空结果时按当前可见字段提示核对筛选维度

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0356 |
| 类型与优先级 | 体验优化，P2 建议，不入既有核心分母 |
| 阶段 | S5｜SC-02 委托人复核改判通过，功能合同已收口 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 配套文档 | [Spec](../../specs/lucy-20261229-empty-result-field-guidance-spec.md) · [Plan](../../plans/lucy-20261229-empty-result-field-guidance-plan.md) · [UAT](../../qa/uat/suites/req0356-empty-result-field-guidance/suite.md) · PASS · [跑次](../../qa/uat/suites/req0356-empty-result-field-guidance/runs/2026-12-30-codex-round3.md) |
| 批准边界 | 2026-12-29 委托人批准按 v0.45.1 统一范围启动开发并执行验收；2026-12-30 委托人复核 SC-02 原始答复后批准改判 PASS 并独立合入 `main`。仅限功能合同收口，未授权发布或变更客户环境。 |
| 适用域 | 消费侧纯 MCP 问数，沿用既有空结果建议及可见性裁决 |

## 来源与背景

- 任务：WPS Comate 用户拿渠道标识问最新采购折扣，需判断应查哪个维度。受控原件为 2026-12-29 KSC 问询 20525（LUCY-055 引导部分），见同案《现场复核》及 audit-20525.csv。限内网授权复核，仓内只留脱敏事实。
- 证据：18 次执行成功的查询中 10 次为空，累计 30.853 秒。相同检索词和映射来源，按内部名查为 0 行，改按外部名查得 41 行（188958、188989）。客户端记录的“公司／产品线／时间范围”未指向本次维度差异，与[现有通用提示](../../../webui/server/proxy/question-experience.ts)相符。未取得各轮完整回包，不能把全部空查或耗时归因于该提示。
- 决定：继续。同源同词换列得到 0／41 行。现有普通零行建议由固定文本组成，摘要只留前八项且不含值。由此只冻结有可见依据时的提示选择，不主张减少了几次调用。后续验证方式如下。保持来源、查询、权限、模型和字段描述一致，只对照通用提示与按可见字段核对维度的提示。若原响应已给出适用提示，或只补业务定义即可稳定恢复，则停止按平台缺口推进。此次未执行该对照。

## 任务与依据

[愿景](../../governance/vision.md) §1、§5、§6 与[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) §2–3（AR-05）要求保留外部 Agent 只读问数路径及原有权限。沿用 [REQ-030-018](../../specs/lucy-20261107-empty-result-next-step-guidance-spec.md) 的空结果分流和 [REQ-0290](REQ-0290-role-aware-first-question-guidance.md) 的可执行建议。两者已有通用过滤、期间和粒度检查。本条只跟踪如何避免举出当前来源没有的字段，并在已有可见语义支持时提示检查维度。

## 待验证的正反样例

- 可见来源有“内部编码”和“对外名称”时，用名称筛编码得 0 行。Lucy 提示核对本次字段，宿主能依据本轮已读的有效定义说明用途差异，自行改查可见名称并正常取得结果。保留原空结果，不默认改写或代发查询。
- 隐藏名称字段或缺乏可靠描述时，不暴露隐藏字段，不猜测取值或跨表关系。真正无记录时不声称数据缺失或没有生效价。行权限交集为空时保留专属提示，合法调整仍可查询。

业务侧渠道映射、合同与生效价定义由现场治理方核对，不在 Lucy 中写入特定渠道规则。无新工具、无权限扩张、无 WebUI 变更。

## 专题分工

与 [REQ-0359](REQ-0359-dimension-value-discovery.md) 共用可见字段用途。本条只在执行成功且 0 行时提示核对，不自动检索值。非空结果是否覆盖目标由 [REQ-0358](REQ-0358-nonempty-result-coverage.md) 判断。

[本条边界](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r356) · [联合验证 V3 及共用反例](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation) · [Comate 20525](REQ-0223-data-qa-regression-gate.md#comate-20525) · [KSCC LUCY-056](REQ-0223-data-qa-regression-gate.md#lucy-056) · [常青需求池](../README.md) · [台账勾连](../../governance/e2e-ledger.md)
