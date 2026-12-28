# REQ-0333 Spec：审计问询追踪月窗（720h）时间预算与 Worker 8 秒超时残留 503

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 功能合同 Spec（审计问询追踪性能与可用性修复） |
| 稳定 ID | `REQ-0333` |
| 台账号 | 无 |
| 版本 | `v1.1` |
| 阶段 | S5 |
| 状态 | S5｜v1.1 功能合同已收口（2026-12-28 隔离 Docker 2C/4Gi r10 5/5 PASS：scale 720h trace/legacy×interactive/all 矩阵、真实 499 取消臂、负控 503 合同、同进程栈 200k 行 720h 冷 928ms/暖 198ms（覆盖索引计划）与 97 采样 sentinel PASS；腾讯云真实 4.5GB 审计库 720h 实测 200；≠ 可上线） |
| 优先级 | P0（待排期，不入既有核心分母） |
| 目标版本 | 待排期 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 关联 Backlog | [REQ-0333](../backlog/entries/REQ-0333-audit-trace-month-window-timeout.md) |
| 关联 Plan | [REQ-0333 Plan](../plans/lucy-20261227-req0333-audit-trace-month-window-timeout-plan.md) |
| 关联 UAT | [`UAT-SUITE-REQ0333-AUDIT-TRACE-MONTH-WINDOW`](../qa/uat/suites/req0333-audit-trace-month-window/suite.md) |
| 规划路线图 | [2026-12-27 502/503 稳定性收口总纲](../roadmap/lucy-20261227-502-503-stability-closure-program.md) |
| 来源证据 | [REQ-0327 write-paths 报告](../qa/uat/suites/req0327-tencent-daily-qa/runs/2026-12-27/write-paths/report.md) |
| 收口记录 | [UAT 进展与 S5 功能合同收口记录](../reviews/2026-12-28-req0333-uat-progress-record.md) |
| 更新日期 | 2026-12-28 |

## 闭口层级

- 层级：功能合同
- 本条承诺：`GET /api/admin/audit/turns`（`traceSchema=1`）的 31 天 / 720h 月窗在受控 `site-scale` 夹具上冷/暖读不触发 `AUDIT_TRACE_READ_TIMEOUT`（8 秒 Worker 超时），并保持现有授权、过滤、分页、总数精确与错误码合同。
- 本条出口：`SC-01`–`SC-04` 具备源码级根因取证、单元/集成探针、隔离 Docker `lean`/`scale` 实栈证据与 [UAT 套件](../qa/uat/suites/req0333-audit-trace-month-window/suite.md) `PASS`。
- 不在本条出口：不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 排队限流合同；不放宽 3 秒排队或 8 秒 Worker 截止；不改 MCP 问询执行；不对历史生产 126 条 503 做逐条归因；不包含前端页面改版。
- 上线关系：本条收口不表示可上线。

## 问题定义与源码取证锚点

| 编号 | 测试发现与量化证据 | 根因锚点（main `b352f3be7` 及分支复核） |
| --- | --- | --- |
| R-01 | `write-paths` 隔离对照：main 月窗冷读 7953ms 成功、暖读 8053ms `AUDIT_TRACE_READ_TIMEOUT`；事件循环最大延迟 9ms；旧版 126 条 503 中 94 条 3.0–3.3 秒、28 条 ≥8 秒 | `webui/server/admin/audit-trace-read-worker-client.ts:85-87` 默认 8000ms Worker 截止与终止；`webui/server/admin/audit-inquiry-trace-read.ts:1104-1148` 区分 `AUDIT_QUERY_BUSY` / `AUDIT_TRACE_READ_TIMEOUT` / 过载 |
| R-02 | 失败当次已完成 49 次读累计约 7023ms + 1 次读 895ms + 事件批 64ms；顺序对照指向月窗慢调用统计与总数聚合 | `webui/server/admin/audit-inquiry-trace-query-core.ts:995-1000` 慢调用统计；REQ-0314 已将分页前 20000 历史操作预取改为按页提取（旧 core 2397–2407） |
| R-03 | 聚合缓存已存在但月窗暖读仍超时，需核实缓存键覆盖、失效与单次请求内重复读取 | `audit-inquiry-trace-query-core.ts` 聚合缓存与 Worker 单次请求执行路径 |
| R-04 | 8 秒超时发生时许可释放与下轮恢复尚需同窗证据；499 客户端取消不得记成 503 | `webui/server/runtime/heavy-work-capacity.ts`；`audit-trace-read-worker-client.ts` 终止与释放路径 |

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 审计大查询由 Worker 隔离，主线程基本不受影响；但调度器/容量争用可能间接影响 | 不变；不引入主线程同步开销 | `＝` | `SC-04`；事件循环/探针数据 | — |
| P2 治理方 | 选择 30 天月窗审计追踪时耗时 8 秒以上直接收到 503，无法看完整记录 | 月窗冷/暖读在预算内返回精确总数与分页 | `↑` | `SC-01`、`SC-02` | — |
| P3 运维方 | 8 秒 Worker 超时与 3 秒排队失败混在一起，难以定位容量 vs 查询耗时 | 保留原错误码分列，探针可复核耗时与许可回收 | `↑` | `SC-03`、`SC-04` | — |
| P4 管理层 | 审计可用性影响历史追溯效率，口径不变 | 口径与页面不变，查询更稳定 | `＝` | 未改统计口径/导航 | — |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（仅管理端审计追踪接口在 Worker 内的查询/聚合耗时优化，不改变既有路由、视觉、按钮反馈与响应字段结构）
- 不改变：`/admin/audit` 页面路由、筛选/分页交互、返回 JSON 字段与权限语义

## 功能合同与设计要求

1. **精确性不变**：不改变 `GET /api/admin/audit/turns` 的参数、授权、行分类、时间窗口语义、总行数与分页契约；不得静默 LIMIT、近似计数、漏行或跳过大窗；不得把失败返回成全零成功。
2. **不放宽预算**：保持现有 3 秒排队预算与 8 秒 Worker 执行截止；仅通过减少无效扫描、聚合缓存/复用、SQL/索引优化或事务读一致性优化在预算内完成。不得把超时反馈误写为成功。
3. **可证明的根因与边界**：先在隔离 `site-scale` 夹具上采集每条 SQL/Worker 读操作耗时与计划，再确定修复点；结果必须对 `--inject-event-lag` 负控仍诚实地返回 `AUDIT_TRACE_READ_TIMEOUT`；超时/取消后许可必须释放并允许后续合法请求恢复。
4. **并发与取消**：并发两个 720h 请求不得导致许可泄漏或互相长期阻塞；客户端取消 499 不得记为已收到 503；单次请求内不重复扫描同一聚合。
5. **与既有需求边界**：不修改 `REQ-0317` `UGCG-04` 的 `/api/admin/audit` 503 负控合同；不修改 `REQ-0319` 重载 503 合同；不修改 `REQ-0327` 的维护写闸与现场判绿规则。

## 核心流程（伪代码）

```text
request GET /api/admin/audit/turns?traceSchema=1&hours=720
  -> authorize + window validation (unchanged)
  -> worker job (8s deadline unchanged, 3s queue budget unchanged)
      -> identify month-window aggregates needed by total/paging/slow-call stats
      -> reuse the same consolidated read/snapshot (no duplicate scans)
      -> execute bounded SQL/indexed reads within remaining worker budget
      -> return exact rows + exact total + next page token
  -> release permit on success/timeout/cancel (499 not recorded as 503)
```

## 验收标准（SC-01–SC-04）

| 编号 | 验收场景 | 必过条件 | 对应 UAT / 自动化 |
| --- | --- | --- | --- |
| `SC-01` | 720h 月窗（traceSchema=1，interactive/all）冷/暖读 | `--site-scale --profile-sql --day --month` 与 `--daily-month` 矩阵在隔离 `scale` 夹具上全部 HTTP 200、精确总数与首页/次页键一致；基线无 `AUDIT_TRACE_READ_TIMEOUT`/`503`；目标冷/暖 p95 ≤5 秒 | `UAT-0333-01` · `req0314-turns-probe` |
| `SC-02` | 既有窗口与合同不回退 | 24h/7d/day/legacy/facets/空页/受限身份与 `AUDIT_QUERY_BUSY` 合同不变；不把 720h 等大窗改成拒绝或静默截断 | `UAT-0333-02` · 现有 REQ-0314/0301 回归 |
| `SC-03` | Worker 超时、取消与许可回收 | `--inject-event-lag` 仍返回 `AUDIT_TRACE_READ_TIMEOUT`；超时/取消后许可清零、下一请求恢复；499 不计为已收到 503；无静默重试 | `UAT-0333-03` · `heavy-work-capacity` 单测 |
| `SC-04` | 进程连续性与主线程保护 | 720h 查询期间三探针持续 200、无 `confirmed_stall`/非计划替换；事件循环最大延迟满足 scale 基线；证据含首败与摘要 SHA-256 | `UAT-0333-04` · 隔离 Docker `scale` |

## 夹具与验证边界

- 隔离 Docker `scale`（**2C/4Gi**，仓库统一 UAT 门禁档；历史 2C/2Gi 跑次仍有效，新正式门禁按 2C/4Gi 取证），合成库使用 `evaluation` 兼容 `req0314-turns-probe --site-scale` 规模（≥40 万 calls / 45 万 turns / 82 万 events）；`lean` 可用于快验，`scale` 为主证据。
- `req0314-turns-probe.mjs --daily-month` 必须跑 trace/legacy × interactive/all 四组冷/暖；`--inject-event-lag` 单独运行作为负控；所有命令与 SHA-256 写入 `runs/`。
- 环境不足记 `BLOCKED`，不得以本机高负载结果宣称性能通过；保留首败与重试记录。

## 开放问题与取舍裁定

| 编号 | 问题 | 裁定结论 |
| --- | --- | --- |
| `OQ-01` | 能否把 Worker 8 秒截止调大或把排队 3 秒放宽？ | **否**。保持现合同，避免掩盖慢查询与影响其他管理读；只优化查询与聚合复用。 |
| `OQ-02` | 月窗结果能否返回部分数据并标记 `totalExact:false`？ | **仅作为最后手段且必须显式标记，不得静默**；首选在预算内返回精确结果，不改变默认契约。若实施需另行 Spec 评审。 |
| `OQ-03` | 聚合缓存是否可跨身份复用？ | **否**。缓存键必须包含身份/权限与窗口条件，禁止跨身份复用或泄露行数。 |

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and [`docs/governance/arch-decisions.md`](../governance/arch-decisions.md).
New terms: none (reuses `turns`、`traceSchema`、`AUDIT_QUERY_BUSY`、`AUDIT_TRACE_READ_TIMEOUT`).
