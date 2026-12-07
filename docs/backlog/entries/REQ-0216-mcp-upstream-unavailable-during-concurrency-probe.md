# REQ-0216：MCP 并发预算探针期间 KTX 上游返回 `-32003 upstream_unavailable`（9 路并发 8 进 7 败）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0216` |
| 类型 | `事故修复`（MCP 并发探针下的上游可用性） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0`（登记占位；无独立 Spec） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。REQ-0192 r4 收口附加 Finding；未获开发授权；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-08，REQ-0192 r4 干净候选复验（[r4 报告](../../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md)）。`concurrencyGuardrail` 本身 pass：9 路并发探针中，1 笔因超过 `maxConcurrentQueries=8` 命中预期内的 `question_budget_concurrency_exceeded`（interactive `responses[1]`、integration `responses[7]`），其余 8 笔进入上游 KTX，其中 7 笔返回 `-32003 KTX upstream unavailable`，仅 1 笔成功——进入上游的请求失败率 87.5%，双档一致。
- 证据：[interactive-r4-evidence.json](../../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/evidence/interactive-r4-evidence.json)／[integration-r4-evidence.json](../../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/evidence/integration-r4-evidence.json) 的 `checkDetails.concurrencyGuardrail`：`probeCount=9`、`maxConcurrentQueries=8`、`upstream_unavailable` 各 7 笔。
- 影响：不挡 REQ-0192 S5，也不是分档合同缺陷；但两档探针使用同一条轻量 4 行聚合查询（`superstore_orders` 按 `region` 聚合），interactive 档同样 7/8 失败，问题应归因到并发下的上游可用性与重试语义，而不是 integration 大查询体量。

## 期望方向（非实现承诺）

- 判定 `-32003` 是并发探针本身触发的上游过载，还是 KTX 连接池／超时／重试配置不足；若是前者，明确探针并发口径与生产口径的差异；若是后者，评估连接池、重试与背压参数。
- 与 `REQ-0213` 高压稳定性加固、`REQ-0119` SC-06 字节背压口径对齐，避免重复立项。

## 非目标与边界

- 不改 REQ-0192 分档合同；不放宽并发上限；不修改 `@kaelio/ktx` 上游源码；不以本条阻挡 REQ-0192 S5。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 来源需求：[REQ-0192](REQ-0192-mcp-query-limit-user-autonomy.md) · [Spec](../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [收口记录](../../reviews/2026-12-08-req0192-s5-closure-record.md)
- 相关需求：[REQ-0213](REQ-0213-high-pressure-hardening.md)（高压稳定性加固） · [REQ-0119](../../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md)（SC-06 字节背压）
- 关联套件：[UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY](../../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md)
