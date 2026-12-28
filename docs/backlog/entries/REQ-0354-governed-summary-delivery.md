# REQ-0354 受限来源的获准汇总与托管看板授权衔接

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0354 |
| 类型 | 概念 · 跨版本候选 |
| 优先级 | P1（建议，待裁定，不入既有核心分母） |
| 阶段 | S0｜待证，无独立 Spec |
| 目标版本 | — |
| 授权边界 | 2026-12-29 仅登记路线图建议，未立项、未排期、未授权开发 |

## 来源与背景

- 任务　业务负责人想通过固定入口查看已批准的汇总，增长角色不能由此获取变现底价、受限明细或越权地区数据。
- 证据　[LUS-002](https://github.com/Forrest219/project-lucy/blob/c98d46c0401baddd0d2832feb3c33724164f00f4/docs/stories/LUS-002-growth-monetization-platform.md) §2.4 区分查看人群。[REQ-0304](../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) 的首期合同明确排除行级受限表引入与按查看人显示不同数据，[REQ-0249](../../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) 的行策略建议仍需审批。现有合同未证明可直接交付此场景。
- 决定　待证。先比较独立获准、不可反推明细的汇总快照与现有 MCP 查询。如果两条路径已能满足任务，则沿用现有合同。无法证明安全时停止分发，另行评估。

## 复核条件与边界

同一授权范围、同一快照的结果可复核。查看权撤销后不再分发，仍有源查询权者可继续原 MCP 查询。

不更改 REQ-0304 首期排除项，不批准行级受限表复制、自由脚本或新增导航。

[常青需求池](../README.md) · [跨版本路线图](../../roadmap/lucy-20261229-daily-analysis-and-growth-roadmap.md#proposals) · [愿景](../../governance/vision.md) §1、§5、§6 · [架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) AR-02、AR-05、AR-06
