# REQ-0343 建模协议去代号与防回退

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0343 |
| 阶段 | S5｜2026-12-28 [功能合同收口](../../reviews/2026-12-28-req0343-implementation-review.md) · [独立终审通过](../../reviews/2026-12-28-req0343-neutral-modeling-review.md) |
| 优先级 | P1，跨版本工程治理，不入核心分母，目标版本 — |
| 授权边界 | 2026-12-28 委托人授权双端开发、存量兼容迁移、联调分支整改、双端联调及故障回退演练，不含客户环境切换或发布 |
| 关联 | [Spec](../../specs/lucy-20261228-neutral-modeling-spec.md) · [Plan](../../plans/lucy-20261228-neutral-modeling-plan.md) · project-moz SPEC-012 |

## 来源与背景

- 任务。委托人要求检查建模交接、发布重试能否独立于项目代号，避免再次发生工具改名兼容问题。
- 证据。Moz `322c388` 合成发布的工具名为 `gov_staging_submit`，仅替换幂等键前缀即在发送前报回执标识错误。只改交接版本也被拒。[本端版本常量](../../../webui/server/modules/data-modeling/config.ts)与两份 JSON Schema 固定 v1。原始工具名中性仍不能消除报文依赖。无生产事故频率主张。
- 决定。继续。先拦新增，再按双端协商迁移。现有 [REQ-0260](REQ-0260-codename-leak-quick-stop-bleeding.md) 针对本端冻名，[REQ-0262](REQ-0262-system-functional-contracts-decodenaming.md) 处理系统内部契约，本条单独验收跨仓协议兼容与去重。

沿用 [交接](REQ-0248-moz-handoff-export.md)、[暂存](REQ-0249-moz-publish-staging-and-acl-prefill.md)、[新鲜度](REQ-0250-moz-freshness-and-unified-journey.md) 的权限和原有排期。不得凭本条修改这些需求的阶段。
