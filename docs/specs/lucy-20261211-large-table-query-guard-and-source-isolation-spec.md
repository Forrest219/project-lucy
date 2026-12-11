# REQ-0208：大表查询护栏与按数据源故障隔离 Spec（Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0208 大表查询护栏与按数据源故障隔离 Spec（Phase 1） |
| 文档类型 / 版本 | 产品功能合同（稳定性与隔离加固）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心稳定性） |
| 功能编号 / 优先级 | **REQ-0208**（原 `REQ-0175`）／**P0** |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权；禁止改运行代码；目标列车 v0.42.0） |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P1-3 大表超时 129 次、P2-3 上游连接 `aborted` 81 次）＋ 2026-12-03 架构盘点 |
| 关联合同 | [P1-82 MCP 数据面执行舱壁](lucy-20261124-mcp-data-plane-isolation-ha-spec.md) · [REQ-0119 交互保留槽与明细背压](lucy-20261127-integration-mcp-capacity-backpressure-spec.md) · [REQ-0222 Doris 外部 Hive 分区披露](lucy-20261209-doris-external-hive-partition-guard-spec.md) |
| 需求正文 | [REQ-0208](../backlog/entries/REQ-0208-mcp-workload-source-isolation.md) |
| 配套 Plan | [lucy-20261211-large-table-query-guard-and-source-isolation-plan.md](../plans/lucy-20261211-large-table-query-guard-and-source-isolation-plan.md) |

## 交互合同豁免

- 原因：本条为 MCP 查询代理前置过滤护栏与按数据连接维度的并发舱壁／熔断隔离，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不新增 MCP 工具。
- 不改变：既有 `lucy_query`、`lucy_read_source`、`lucy_explain_query` 工具名与成功返回结构不变，仅在命中大表拦截或单源舱壁/熔断时返回结构化拒绝/退避信封。

## 闭口层级

- 层级：功能合同
- 本条承诺：① 支持在语义 overlay／连接配置中声明大表必选过滤列（时间列/分区列）与护栏模式（`warn`／`require`），在 `require` 模式下对缺失必选过滤条件的 `lucy_query` 零上游执行并返回可自愈的结构化指引；② 在单实例 MCP 数据面引入按数据连接维度的并发舱壁（per-connection concurrency cap）与上游连续失败/中断短期熔断退避，保证慢源或故障源（源 A）不耗尽全局槽位、不拖垮健康源（源 B）。
- 本条出口：SC-01–SC-06（单测＋并发压测自动化＋隔离 Docker 实测）。
- 不在本条出口：独立多进程 worker 拆分（按 Phase 1 实测另定 Phase 2）；跨副本状态外置与接管（归 REQ-0139）；WebUI 新增配置页面或导航调整；自动修改客户上游数据库资源队列。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`missing_required_filter`** | 本条新增稳定机器码：当目标大表配置了 `query_guard.mode: require` 且 `lucy_query` 未对任一声明的必选过滤列（如时间/分区列）施加有效谓词时，代理层零上游执行并返回该码与推荐过滤字段 |
| **`source_bulkhead_saturated`** | 本条新增稳定机器码：目标数据连接的在途查询数达到单连接并发上限（per-connection cap）时，新请求快速失败并携带 `retryAfterMs`，保护其他健康连接不受挤压 |
| **`source_circuit_open`** | 本条新增稳定机器码：目标数据连接在滑动窗口内连续触发超时或连接中断（`aborted`）达到熔断阈值后，进入短期半开/退避保护态，避免雪崩重试 |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 大表无过滤条件查数不再白等 30s+ 超时并烧光问询预算，而是秒级获得缺失过滤字段与示例提示；且源 A 故障期间查询源 B 延迟与成功率不受影响 | 当某表开启 `require` 护栏且业务确实需要全表汇总时，通过 `warn` 档或显式宽时间区间条件放行，不锁死合法需求 |
| P2 治理方 | `＝` | 可在既有语义 overlay YAML 中为高危大表声明 `query_guard`（默认关闭/`warn`，渐进启用 `require`），无需学习新控制台页面 | 不适用 |
| P3 运维方 | `↑` | 上游 SQL Server/StarRocks 慢查与 `aborted` 风暴不再演变为全局 503/超时；审计日志清晰区分 `missing_required_filter`、`source_bulkhead_saturated` 与 `source_circuit_open` | 不适用 |
| P4 管理层 | `↑` | 生产工单中占总失败 7.6%+ 的大表超时（129 次）与连接中断（81 次）可被前置收敛，显著降低问数失败率与上游数仓负载冲击 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **零误伤既有配置**：`query_guard` 默认不启用（未配置的表行为 100% 不变）；单连接并发上限默认取全局槽位的安全比例（如 `min(defaultPerConnCap, floor(globalCap * 0.5))`），保证单健康源正常并发不受限，同时单慢源无法独占 100% 全局槽位。
2. **前置拦截优于上游硬扛**：无时间/分区条件的亿级大表扫描在代理层毫秒级拦截，零上游 SQL 执行，不消耗上游连接池与问询时间预算。
3. **快速释放与明确归因**：超时或上游 `aborted` 时通过 `AbortController` 立即释放本连接占用槽位；若上游底层驱动无法确认取消完成，槽位在有界宽限后回收并记入该源失败计数，防止僵尸占用。

## 1. 现状问题（生产工单实测）

1. **大表全表扫描超时（P1-3）**：2026-12-11 工单记录大表查询超时 129 次，单表 `bidw.hs_order_item_dtl_all` 达 74 次。`REQ-0222` 一期仅在 Doris 外部 Hive 分区表上披露分区信息（不拦截），对 SQL Server / StarRocks / Doris 内部大表缺乏通用的必选过滤列护栏，AI 经常不带 `dt`/`cost_month`/`order_date` 直接查大表，触发上游超时并连带消耗问询预算。
2. **单源故障放大（P2-3）**：上游 SQL Server 连接 `aborted` 81 次（`hs_gpu_model_bill_income_dtl` 占 44 次）。当前 `P1-82` 与 `REQ-0119` 按 Agent 与工作负载分槽，但未按 `connection` 维度隔离：单个故障或慢 SQL Server 连接的堆积与重试会持续占用共享数据面执行槽，且缺乏按连接的短期熔断退避。

## 2. 关键设计裁决（D1–D4）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 通用大表查询护栏元数据** | 在语义 overlay 源定义中支持可选字段 `query_guard`：`{ mode: "off" \| "warn" \| "require", required_filter_columns: string[], recommended_window_hint?: string }`。同时 `lucy_read_source` 在返回源元数据时透出 `queryGuard` 摘要，让 Agent 在拼查询前即知晓必选过滤列。 | 未配置时默认 `off`；`required_filter_columns` 中任一列在 `filters`（含范围/等值/IN）中出现即视为满足（OR 语义，支持 `dt` 或 `cost_month` 任选其一）；不阻断纯元数据工具。 |
| **D2 代理层零上游执行拦截与自愈指引** | `lucy_query` 在转发 KTX 编译前检查目标源的 `query_guard`：若 `mode === "require"` 且未命中任一 `required_filter_columns`，直接返回拒绝信封：`denyReason: "missing_required_filter"`、`retryable: true`，携带 `requiredFilterColumns` 与 `recommendedWindowHint`，**零上游执行**，且不计入上游失败熔断。若 `mode === "warn"`，放行查询并在响应提示中附带过滤建议。 | 仅校验显式 `filters` 中的列名（大小写归一化，支持限定名 `table.col` 与短名 `col`）；对带度量聚合与无度量明细均生效；命中拦截写入审计 `decisionReason = "missing_required_filter"`。 |
| **D3 按数据连接并发舱壁（Per-Connection Bulkhead）** | 在 MCP 数据面执行器中新增 `ConnectionBulkhead`：每个 `connection` 拥有独立的在途并发计数与上限（默认 `LUCY_PER_CONNECTION_MAX_CONCURRENCY`，缺省为 `max(2, floor(globalMax * 0.5))`，支持在 `ktx.yaml`/连接配置中按连接覆写）。超限时立即拒绝并返回 `source_bulkhead_saturated`（`retryable: true`, `retryAfterMs`），不阻塞其他健康连接。 | 位于 `P1-82` 全局/Agent 舱壁之内（先检连接舱壁再占全局槽，避免被拒请求浪费全局槽）；`finally` 块保证异常/超时必释放计数。 |
| **D4 按连接短期熔断与中断退避** | 为每个 `connection` 维护滑动窗口故障计数器（仅统计上游超时与连接 `aborted`/网络断开，不统计业务参数错误或 ACL 拒绝）：若 60s 内连续失败 ≥ 5 次（可配），该连接进入 `open` 态（默认冷却 15s），期间新请求快速返回 `source_circuit_open`（`retryable: true`, `retryAfterMs`）；冷却期满进入 `half_open`，放行 1 个探测请求，成功则关闭熔断，失败则再冷却一轮。 | 熔断状态按 `connection` 严格隔离，源 A `open` 时源 B 零影响；熔断状态转换记结构化日志与审计原因码，不泄露连接凭据。 |

## 3. 核心流程（伪代码）

```text
// D1 & D2 — lucy_query 前置大表护栏
function checkLargeTableGuard(sourceMeta, queryArgs):
  guard = sourceMeta.queryGuard
  if !guard || guard.mode == "off" || guard.requiredFilterColumns.isEmpty():
    return { action: "allow" }
  presentCols = extractNormalizedFilterColumns(queryArgs.filters)
  satisfied   = guard.requiredFilterColumns.some(col => presentCols.has(normalize(col)))
  if satisfied:
    return { action: "allow" }
  if guard.mode == "warn":
    return { action: "allow", warning: formatGuardHint(guard) }
  // mode == "require" -> 零上游执行
  recordAudit(reason = "missing_required_filter", source = sourceMeta.name)
  return {
    action: "deny",
    denyReason: "missing_required_filter",
    retryable: true,
    requiredFilterColumns: guard.requiredFilterColumns,
    hint: guard.recommendedWindowHint
  }

// D3 & D4 — 按连接熔断与并发舱壁
function executeWithSourceIsolation(connectionName, fn):
  cb = circuitBreakerFor(connectionName)
  if !cb.allowRequest():
    recordAudit(reason = "source_circuit_open", connection = connectionName)
    return reject("source_circuit_open", retryable = true, retryAfterMs = cb.retryAfterMs())

  slot = connectionBulkhead.tryAcquire(connectionName)
  if !slot:
    recordAudit(reason = "source_bulkhead_saturated", connection = connectionName)
    return reject("source_bulkhead_saturated", retryable = true, retryAfterMs = 2000)

  try:
    result = await fn()
    if isUpstreamTimeoutOrAborted(result):
      cb.recordFailure()
    else:
      cb.recordSuccess()
    return result
  catch err:
    if isUpstreamTimeoutOrAborted(err):
      cb.recordFailure()
    throw err
  finally:
    slot.release()
```

## 4. 验收标准（SC-01–SC-06）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | `query_guard` 元数据透出：配置了 `query_guard` 的表经 `lucy_read_source` 返回 `queryGuard` 字段；未配置的表默认 `off` 且响应完全兼容既有快照。 | 单测 |
| **SC-02** | `require` 模式零上游拦截：对 `mode: require` 且声明 `required_filter_columns: ["dt", "cost_month"]` 的表发起无过滤 `lucy_query`，代理直接返回 `missing_required_filter`、`retryable: true` 与提示，上游 KTX 调用次数 = 0；补上 `dt` 过滤后正常执行。 | 单测＋隔离 Docker 实测 |
| **SC-03** | `warn` 模式非阻断：`mode: warn` 下无过滤查询正常放行并返回提示，不改变结果数据。 | 单测 |
| **SC-04** | 按连接并发舱壁隔离（源 A 慢不拖垮源 B）：同窗向慢源 A 并发发送超出其单连接上限的查询，超限请求快速返回 `source_bulkhead_saturated`；与此同时向健康源 B 发送合法查询，100% 成功且 p95 延迟无显著劣化；源 A 结束后槽位 100% 归还（计数回 0）。 | 并发集成测试＋隔离 Docker 实测 |
| **SC-05** | 按连接短期熔断与半开恢复：源 A 连续 5 次触发超时/连接 `aborted` 后进入 `source_circuit_open`（第 6 次毫秒级拒绝、不打上游）；同窗源 B 不受影响；冷却期满后放行 1 个探测请求，成功即恢复正常。参数错误/ACL 拒绝不得触发熔断。 | 单测＋集成测试 |
| **SC-06** | 既有 `P1-82`、`REQ-0119`、`REQ-0222` 回归测试全绿，审计原因码正确归类。 | 既有 vitest 回归 |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（隔离 Docker `lean` 栈配合双数据源模拟慢源/故障源与大表 overlay 配置即可完整验证舱壁、熔断与前置拦截；不依赖万表目录规模）。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-11 初稿：将原 S0 概念条目 REQ-0208 具象化为 Phase 1 功能合同，承接生产工单 P1-3（大表超时护栏）与 P2-3（上游 `aborted` 按源隔离与熔断），定档 `v0.42.0`。 |
