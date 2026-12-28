# REQ-0353 实收、原预测与外推估值的可核对披露

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0353 |
| 类型 | 概念 · 跨版本候选 |
| 优先级 | P1（建议，待裁定，不入既有核心分母） |
| 阶段 | S0｜待证，无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-29 仅登记路线图建议，未立项、未排期、未授权开发 |

## 来源与背景

- 任务　增长分析师在晨会问能否调价，需要知道一句回报结论基于哪个窗口、快照和估值版本。
- 证据　[LUS-002](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/stories/LUS-002-growth-monetization-platform.md) §3.1 的同一批次存在三种合理结果。[REQ-0242](../../specs/lucy-20261211-metric-binding-mcp-spec.md) 提供指标发现，[REQ-0198](../../specs/lucy-20261206-governed-semantic-data-api-spec.md) 负责语义消费。尚未证明用现有指标定义和已发布成品不能说明三者，样例未做联合实测。
- 决定　待证。先在纯 MCP 对照原成品与补全口径的成品。若不新增产品行为即可稳定解释三种数值和数据缺口，则复用现有配置，停止扩展。

## 复核条件与边界

获准角色能区分窗口实收、原预测和外推，跨会话可核对时点与出处。会员缺批时可查已知分项，暂停综合判断。只改模拟参数不改变历史实收。

模型计算和版本生产由 Moz 负责。本项不建立模型运行环境，不代替指标评测。

[常青需求池](../README.md) · [跨版本路线图](../../roadmap/lucy-20261229-daily-analysis-and-growth-roadmap.md#proposals) · [愿景](../../governance/vision.md) §1、§5、§6 · [架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) AR-02、AR-05、AR-06
