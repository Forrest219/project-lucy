# REQ-0208 大表查询护栏与按数据源故障隔离 Plan（Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0208**（P0，目标列车 **`v0.42.0`**） |
| 状态 | S5｜UAT PASS WITH GAP 已收口（2026-12-12；[跑次](../qa/uat/suites/large-table-query-guard/runs/2026-12-12-ksxc-uat/report.md) · [收口记录](../reviews/2026-12-12-req0149-req0208-s5-closure-record.md)；LTG-05 触发臂 BLOCKED） |
| 授权边界 | 开发授权已获得（2026-12-12），实现与 UAT 已收口；`S5` ≠ 可上线 ≠ 发布取证 |
| 验收 | Spec `SC-01`–`SC-06`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [需求正文](../backlog/entries/REQ-0208-mcp-workload-source-isolation.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) · [终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md) · [开发授权申请](../reviews/2026-12-11-req0149-req0208-authorization-request.md) |

## 目标

落地通用大表查询前置护栏（D1–D2）与单实例按数据连接维度的并发舱壁及短期熔断退避（D3–D4），在不触碰 WebUI 导航与 KTX 源码的前提下收敛生产大表超时（P1-3）与单源 `aborted` 扩散（P2-3）。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2），确认 `mcp_capacity.max_inflight` 覆写语义与熔断默认阈值（5 次 / 60s / 冷却 15s）；评审记录见 [2026-12-11 终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md)。
2. 委托人明示 `REQ-0208` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`。

## 实施步骤（未开工）

### Task 1：大表 `query_guard` 配置解析与 `lucy_read_source` 透出（D1）— 映射 `SC-01`

- 文件：`webui/server/project.ts`（`ktx.yaml` 连接配置读／写）、`webui/server/proxy/partition-guard.ts`（同层模式解析参照）、`webui/server/proxy/mcp-proxy.ts`。
- 改动：在 `ktx.yaml` 连接级解析 `query_guard`（连接默认＋按源覆写：`mode`、`required_filter_columns`、`recommended_window_hint`），非法配置（`mode` 非法、非字符串数组、负上限、`connectionLimit <= agent`）fail-closed 拒绝保存；在 `lucy_read_source` 响应中透出 `queryGuard: {mode, requiredFilterColumns, recommendedWindowHint?}`（源级 > 连接级 > off）。**不**改语义 overlay 的顶层 schema。
- 单测：覆盖 `off`/`warn`/`require` 解析、源级覆盖、缺省兼容性、非法配置拒绝及 `lucy_read_source` 快照。

### Task 2：`lucy_query` 前置过滤拦截与审计（D2）— 映射 `SC-02`／`SC-03`

- 文件：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/partition-guard.ts`、`webui/server/proxy/audit-trace-span.ts`。
- 改动：在转发 KTX 编译前，对**原始用户 filters**（行策略／明细改写之前）做归一化列提取（复用 `partition-guard` 的 `field/op/value(s)` 解析）。执行顺序固定为 **guard → 连接熔断 → 单次 `McpExecutionCapacity.tryAcquire`（内部 token→agent→connection→global 原子检查，单租约一次性获取／释放）**；`require` 未命中时零上游执行、零槽位消耗并返回 `missing_required_filter`，同时对称退账问询预算——`lucy_query` 主池用 `refundQueryAdmission(activeBudgetTicket)`，仅 `lucy_read_source` 元数据池用 `refundMetaAdmission`；`warn` 只写 `_meta.lucy.queryGuard`／`data.next_step`，不改结果；登记审计原因码；不可解析 filters 保守拒绝。
- 单测：覆盖 `require` 零上游调用、零槽位、预算不扣、带过滤放行、`warn` 结果逐字节不变、字符串／表达式保守拒绝、guard 拒绝不触发熔断与审计字段。

### Task 3：连接级容量覆写与短期熔断器（D3–D4）— 映射 `SC-04`／`SC-05`

- 文件：`webui/server/runtime/mcp-execution-capacity.ts`（扩展 `connectionLimits`）、`webui/server/proxy/mcp-proxy.ts`、新增 `webui/server/proxy/connection-circuit-breaker.ts`、`audit-trace-span.ts`。
- 改动：**不新增第二套舱壁**；在既有 `McpExecutionCapacity` 上增加 `connectionLimits` 覆写（`ktx.yaml` 连接级 `mcp_capacity.max_inflight`），保持 `agent < connectionLimit <= global`；刷新机制写死为「代理启动加载一次 + `fs.watch(ktx.yaml)` 变更刷新；watcher 不可用时退化为 5s TTL 的 mtime stat（只 stat，不解析；每请求不得同步读盘），最大生效延迟 5s」。对外稳定码沿用 `question_budget_concurrency_exceeded`，补 `capacityScope=connection`／`sourceConnectionId`。新增有界（LRU ≤ 256、TTL 10 分钟）按连接熔断器；先收敛单一上游错误分类函数（timeout／aborted／业务错／ACL／护栏拒绝五类），仅对上游超时与 `aborted` 计错，支持 `closed` → `open` → `half_open` 单飞探测，收到完整上游响应即判成功；登记审计别名 `source_bulkhead_saturated`／`source_circuit_open`。
- 单测：覆盖双源同窗隔离（源 A 慢/断，源 B 正常）、连接级覆写生效（≤5s）、`max_inflight <= agent` 拒绝、半开单飞恢复、错误分类矩阵五类、随机 `connectionId` 下状态表有界、槽位零泄漏。

### Task 4：全量回归与隔离 Docker `lean` 验证 — 映射 `SC-06`

- 跑 `P1-82`、`REQ-0119`、`REQ-0222` 相关 vitest；在隔离 Docker `lean` 栈完成双源故障注入与大表护栏端到端验证。

## 验收

`SC-01`–`SC-06` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 过滤列存在 SQL 表达式或别名导致误拦截 | 首期采用保守列名归一化匹配（支持 `col` 与 `table.col`）；`query_guard` 默认 `off`，客户先以 `warn` 灰度观察再切 `require` |
| 熔断阈值过敏感导致偶发慢查触发整源熔断 | 仅统计明确的上游超时与连接 `aborted`，不统计业务 SQL 错或 ACL 拒绝；冷却仅 15s 且支持单请求半开探测快速恢复 |
| 嵌套在既有 P1-82 舱壁内产生死锁或计数漂移 | 严格按「guard → 连接熔断 → 单次 `tryAcquire` → 单租约释放」获取；`tryAcquire` 内部按 token→agent→connection→global 原子检查，**不得**拆成分阶段获取或逆序释放（会新增第二套释放路径并破坏 P1-82 原子性） |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为 MCP 数据面代理逻辑与 overlay 元数据合同。
