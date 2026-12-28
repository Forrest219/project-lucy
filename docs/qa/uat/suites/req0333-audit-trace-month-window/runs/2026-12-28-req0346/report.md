# REQ-0346 审计大库窗口隔离复验

2026-12-28，工程验证 **PASS**。沿用 [REQ-0333 原用例](../../cases.md) 的 R0、01～04，5/5。[Spec](../../../../../../specs/lucy-20261228-req0346-audit-window-spec.md) · [Plan](../../../../../../plans/lucy-20261228-req0346-audit-window-plan.md) · [逐项摘要](summary.json) · [联合判定](../../../mcp-inquiry-performance/runs/2026-12-28-req0345/report.md)。

## SC-01 与 SC-02

[首败](../../../mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)在 150 秒内未静稳，峰值 201.589 ms。补充单路及并发出现非注入 503。旧脚本只留最后一帧，探针缺少统一的 Compose 隔离与实际资源核对。运行时峰值含当前与上一段 60 秒统计，启动尖峰会继续影响快照。一次隔离对照的初始峰值 588.251 ms，113,989 ms 后降至 61.637 ms。可证启动与测量需要分开，无法据此定位旧 503 的单一原因，也不能认定为主干存量。

驱动通过 `-p` 锁定专用项目，拒绝在用项目，旧卷要求显式同名复用，探针采用 `run --rm`。旧版子进程未传 Compose 环境，初次隔离只完成 2/5，已修复。后续复用时一次主机侧健康等待超时，未进入测量，失败日志 SHA-256 为 `223b636765471f8417f8214a64af39a74ce45b36818b7356bd9f794395f40686`。保留同卷换端口后完成以下独立跑次，不将超时归因于端口。无其他本专项宿主测程并行，结束已 down，具名卷保留。

## SC-03 与 SC-04

驱动 `0e62f0a83`，产品镜像 `bf1c8f982`，二者的产品目录仅差 Worker 测试断言。隔离 SQLite 栈与一次性探针各 2C/4Gi，预检命中 200,410 条 30 日夹具记录，无需重灌。站点档 470,641 calls、454,959 inferred、820,698 events。[静稳序列](quiescence.json)第 6 次达到要求，等待 5,039 ms，p99 为 34.144 ms，最大值 143.655 ms。

| 用例 | 实测 | 判定 |
|---|---|---|
| R0 | 健康、容量与防误放检查 | PASS |
| 01 | [单路](probe-site-scale-month.jsonl) 14/14、[日汇总](probe-daily-month.jsonl) 8/8。同进程 720h 命中覆盖索引，冷 1,142 ms、暖 360 ms，总计均为 151,441，精确且无截断 | PASS |
| 02 | [单路及双并发](probe-site-scale-pair.jsonl) 42/42，许可泄漏 0。24h 和 720h 均 200。容器内三个回归文件 25/25 | PASS |
| 03 | [注入超时](probe-inject-event-lag.jsonl)按预期退出 1，503、AUDIT_TRACE_READ_TIMEOUT、Retry-After 3，后续 200。[客户端取消](probe-cancel.jsonl)在响应前断开，无 HTTP 状态，许可清零，后续 200。499 由新 Worker 单测另证，未把空状态改写为 499 | PASS |
| 04 | 驱动记录 179,719 ms，[哨兵](sentinel-summary.json)起止相差 179,625 ms，[171 次采样](sentinel.jsonl)三接口均 200，连续性通过，最大事件循环延迟 391.119 ms，违规 0 | PASS |

64 个正常探针响应全部有效。trace 月窗冷、暖最大 1,879 / 1,857 ms，独立探针事件循环最高 38 ms。独立复核发现初稿将整组峰值误列为双并发。按配对探针第 23 行，旧同步分支 interactive 单路冷读达 4,847 ms，事件循环峰值 4,837 ms。第 25、29 行双并发冷读最长 378 ms，事件循环峰值 368 ms。原驱动在 trace 主线程及栈哨兵执行 1,000 ms 门槛，旧分支执行响应、精确性与时间合同，单列停顿（[原 R10](../2026-12-28-local-docker-2c4gi-r10/report.md)亦单列）。旧分支停顿值得继续排查，未证明所有读路径均无退化。未调整阈值、权限、数据量或产品代码。

independent_final 另核公开归档，确认 5/5 及分母。171 次 readyz.dataStatus 均为 degraded，最大采样间隔 1,410 ms。该状态未触发原门槛，不能宣称服务全程无降级。

归档探针仅取 JSON 行，哨兵剔除无关健康快照，原件摘要与导出件分开。原始哨兵 SHA-256 为 `024d7a4384ffaff6ff5d3be5f3f28db63cd638a3fe78c9bf089959fa87a75ef2`，容器 Vitest 日志为 `6d39577052389f34822c13e01a25a23fc9a9521b6393677a9222b00e3b0f6b2d`。工程回归 `node --test scripts/e2e/__tests__/req0333-window.test.mjs` 4/4，新 Worker 测试 9/9。独立复核 independent_final 针对缺样、许可、首尾覆盖和采样间隔的阻断在第三轮清零。
