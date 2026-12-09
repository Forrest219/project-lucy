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

## 2026-12-09 补充证据（现场单次串行 `-32003`）

- 来源：[现场报告交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) §5。客户 `v0.40.0` 单进程实例上，`hive-1` 带度量与分段的**单次串行**查询返回 `KTX upstream unavailable (-32003, upstream_unavailable)`，同一轮 `hive-jd` 带度量查询成功。
- 与本条原范围的差别：本条原记录的是 9 路并发探针下的 `-32003`；客户这次按取证流水看是单次串行调用。**这只能说明同一错误族在非并发场景也出现过，不足以据此确认是连接级归因或重试语义问题**，不扩大本条范围；取得上游日志与连接状态后，再与 [REQ-0208](REQ-0208-mcp-workload-source-isolation.md)、[REQ-0213](REQ-0213-high-pressure-hardening.md) 一并判定归属。
- 未复现：lab 中未碰到该错误。要定性须客户提供该次调用前后的 KTX 上游日志与 `hive-1` 连接状态。
- 2026-12-09 第二次现场回报：同一表 `hive-1.dm_user_register_retain_d` 的带度量查询，两次独立串行调用均在约 120 秒（A4 为 120683 ms）后返回 `-32003`，更像上游超时而非并发。仍无上游日志，不定因；外部错误只写 `upstream_unavailable`，看不出是超时。证据见底稿 §8 F8。
- 2026-12-09 逐表探查：`hive-jd` 带度量 `count` 聚合（限 5 行、带 `dt` 过滤）约 33 秒后返回 `errCode = 2, detailMessage = Timeout`（Doris 上游报文透传），而 15:59 同表带分组聚合曾 4.9 秒成功；其余 5 张表聚合均 1.5–4.7 秒成功。外部 Hive 表聚合耗时不稳，见底稿 §10 H2。
- 不改变本条非目标：不放宽并发上限，不修改 `@kaelio/ktx` 上游源码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 来源需求：[REQ-0192](REQ-0192-mcp-query-limit-user-autonomy.md) · [Spec](../../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [收口记录](../../reviews/2026-12-08-req0192-s5-closure-record.md)
- 相关需求：[REQ-0213](REQ-0213-high-pressure-hardening.md)（高压稳定性加固） · [REQ-0119](../../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md)（SC-06 字节背压）
- 关联套件：[UAT-SUITE-MCP-QUERY-LIMIT-AUTONOMY](../../qa/uat/suites/mcp-query-limit-user-autonomy/suite.md)
