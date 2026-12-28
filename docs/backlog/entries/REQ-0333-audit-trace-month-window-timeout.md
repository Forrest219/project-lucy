# REQ-0333：审计问询追踪月窗（720h）时间预算与 Worker 8 秒超时残留 503

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0333` |
| 类型 | 缺陷修复 |
| 阶段 | `S4.1`（UAT 进行中；2026-12-28 本地 2C/4Gi r1 5/5 PASS + 腾讯云第 1 轮实测 720h 200；第 3 轮复核指出 SC-01/03/04 证据缺口待补） |
| 优先级 | P0（待排期，不入既有核心分母） |
| 目标版本 | 待排期 |
| 领域 | 管理端审计问询追踪 / Worker 时间预算 / 大窗口稳定性 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| Spec | [REQ-0333 Spec](../../specs/lucy-20261227-req0333-audit-trace-month-window-timeout-spec.md)（v1.1，S4.1） |
| Plan | [REQ-0333 Plan](../../plans/lucy-20261227-req0333-audit-trace-month-window-timeout-plan.md)（v1.1，S4.1） |
| UAT 套件 | [`UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW`](../../qa/uat/suites/req0333-audit-trace-month-window/suite.md) |
| 规划路线图 | [2026-12-27 502/503 稳定性收口总纲](../../roadmap/lucy-20261227-502-503-stability-closure-program.md) |
| 来源证据 | [REQ-0327 write-paths 报告](../../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/write-paths/report.md) |
| 验证记录 | [UAT 进展与 S5 证据缺口记录](../../reviews/2026-12-28-req0333-uat-progress-record.md) |
| 创建日期 | 2026-12-27 |

## 背景与测试发现

1. **腾讯云旧版审计 503**：`/api/admin/audit/turns` 在 13:01:50–14:17:02 出现 126 次 503，其中 94 次 3.0–3.3 秒（排队），28 次 ≥8 秒（Worker 执行超时），4 次其它；旧版存在分页前 20000 历史操作预取等放大路径。
2. **main 残留**：REQ-0314/0301 已将历史操作预取改为按页提取；但 `write-paths` 报告在 `--site-scale --profile-sql --day --month` 隔离对照中，main 月窗冷读 7953ms 成功、暖读 8053ms 返回 `AUDIT_TRACE_READ_TIMEOUT`（Worker 8 秒终止），事件循环最大延迟 9ms。顺序对照指向月窗慢调用统计等聚合读取，但尚未直接捕获失败当次 SQL。
3. **合同空白**：REQ-0314 的 S5 出口覆盖 5 万行熔断去除、分页与全站大窗口治理；REQ-0301 覆盖 Worker 化。两者均未对 31 天 / 720h 月窗时间预算作出闭口承诺，也无未关闭需求承载该残差。

## 范围界定

- **纳入**：`GET /api/admin/audit/turns`（`traceSchema=1`）31 天 / 720h 窗口在 `site-scale` 合成库（≈47 万 calls / 45.5 万 turns / 82 万 events）上的冷/暖读时间预算；月窗聚合/慢调用统计与主列表在 Worker 的耗时点；保持 8 秒 Worker deadline 与 3 秒排队预算不放宽。
- **不纳入**：MCP 问询链路、权限模型、`/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 合同、REQ-0319 重载 503、客户端前端大改版、历史生产 126 条 503 的逐一归因。

## 预期收益

- 720h 月窗在无资源争用和受控争用下不再触发 `AUDIT_TRACE_READ_TIMEOUT`；总行数、分页键与权限结果保持精确。
- 审计追踪可用性不再依赖用户缩小窗口或反复重试；504/503 风暴中的管理面尾延迟收口。
- 以可复核探针与隔离 Docker 证据形成新 S5 收口记录，避免把 REQ-0314/0301 的旧收口当成月窗时间预算已满足。
