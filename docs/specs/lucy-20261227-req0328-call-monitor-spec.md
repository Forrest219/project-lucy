# REQ-0328 调用监控长窗口隔离与可用性回归 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | Spec |
| 稳定 ID | REQ-0328 |
| 版本 | v1.0 |
| 阶段 | S5 |
| 状态 | S5｜开发授权已获得，功能合同已收口（隔离 Docker UAT PASS，发布另验） |
| 目标版本 | 待排期 |
| 关联 | [需求](../backlog/entries/REQ-0328-call-monitor.md) · [Spec](../specs/lucy-20261227-req0328-call-monitor-spec.md) · [Plan](../plans/lucy-20261227-req0328-call-monitor-plan.md) · [UAT](../qa/uat/suites/req0328-call-monitor/suite.md) |
| 验收 | [UAT-SUITE-REQ0328-CALL-MONITOR](../qa/uat/suites/req0328-call-monitor/suite.md) · CM-01–06 · [PASS](../qa/uat/suites/req0328-call-monitor/runs/2026-12-27-docker/report.md) |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AUTH-11 |
| 架构对齐说明 | 沿用管理读鉴权，复用审计分类与时间桶，失败显式返回，隔离并发读取，不改变写入和发布协议。 |
| 授权边界 | 2026-12-27 已批准专项，独立终审通过，仅实施本合同内的修复和隔离测试。 |
| 独立终审 | [S2 通过与专项授权](../reviews/2026-12-27-req0328-s2.md) |
| 更新 | 2026-12-27 |

## 闭口层级

- 层级：功能合同
- 本条承诺：维护用户选择调用监控时间窗时仍能访问其他页面，看到完整统计或明确失败。
- 本条出口：CM-01–06 均有隔离实测证据，独立复核权限、分类、性能与进程连续性。
- 不在本条出口：导航、上游 KTX、审计写入、数据库迁移、历史生产归因、云端切换及全站性能签发。
- 上线关系：本条收口不表示可上线。

## 用户画像

| 画像 | 变化 | 验收 |
|---|---|---|
| P1 问数方 | ↑ 长查询不占用服务主线程，纯 MCP 鉴权、审计写入与问数路径不改 | CM-01、04 |
| P2 治理方 | → 统计口径、权限不变 | CM-01、02 |
| P3 运维方 | ↑ 可查长窗口，失败后可重试 | CM-03、05 |
| P4 管理层 | → 不截断、不改变 KPI | CM-02、06 |

## 合同

1. 保持 GET /api/ops/call-monitor 现有鉴权、参数及 JSON。保留 1h/24h/7d/30d、上海自然时间桶、旧 hours 与 slowMs、SLO、同秒排序、最近条数、Default Usage 过滤与精确分位。单一读快照。不得以 LIMIT、近似、跨身份缓存、跳过大行或另写一套分类降载。
2. 查询及计算移出主线程，独立只读连接，不迁移或写库。流式遍历，限制常驻明细和并发，返回仅有聚合与现有有限展示行。精确分位可保留数值向量。资源、任务、等待时间均有界，不能把超时负载遗留给下一次请求。小窗、大窗均无同步全表兜底。
3. 异常、超时、饱和均给出明确、脱敏的非成功响应，断开、退出、超时均释放资源，允许后续合法请求恢复。保留原有拒绝路径。不得把错误改写为全零成功或调整 Watchdog。
4. 独立夹具覆盖 24h 458 条、7d 至少 66,706 条、30d 更多。长查询同时验证三探针 200 及业务成功，单次 1800 ms，持续采样须与长窗口真实重叠。实际 WebUI 代次、启动标识稳定，无 5xx、非计划退出与伪绿。API、前台各场景上限 20 秒，逐项记录。环境不全标 BLOCKED，首败保留。

## 有界执行与性能反例

最多 2 个并发读槽，无队列。从请求进入读逻辑到返回的总预算 15 秒。取消或截止时先结束响应等待，丢弃迟到结果。槽位留到实际退出，终止未完成不能复用。每槽老生代至多 256 MiB，精确耗时向量至多 300 万个数值，工具基数 10 万，投影单行及返回各至多 4 MiB。超过即明确失败，不能截断或返回部分统计。须验证缺库不建库、缺 worker 和恢复，核对真实部署加载路径。

用相同 66,706 行合成夹具对照旧版和候选。真实调用期间进程内 10 ms 心跳每轮最大额外延迟须低于 100 ms，保留旧同步负控。另测长窗与合法纯 MCP 问数、管理读同窗，核对真值与耗时，缺真值标阻断。MIP 为 local。

## 核心流程（伪代码）

```text
authorizeExistingRoute()
freezeWindowAndThresholds()
reserveBoundedReadOrReject()
try:
    snapshot = worker.readOnlyStreamAndAggregate()
    return existingEnvelope(snapshot)
finally:
    settleClientByDeadlineAndDropLateResults()
    terminateAndReleasePermitOnlyOnExit()
```
