# REQ-0208：大表查询护栏与按数据源故障隔离 Spec（Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0208 大表查询护栏与按数据源故障隔离 Spec（Phase 1） |
| 文档类型 / 版本 | 产品功能合同（稳定性与隔离加固）／**v1.0** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心稳定性） |
| 功能编号 / 优先级 | **REQ-0208**（原 `REQ-0175`）／**P0** |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS WITH GAP 已收口（2026-12-12；[跑次](../qa/uat/suites/large-table-query-guard/runs/2026-12-12-ksxc-uat/report.md) · [收口记录](../reviews/2026-12-12-req0149-req0208-s5-closure-record.md)；LTG-05 触发臂 BLOCKED、`data.next_step` 缺口见 Findings；目标列车 v0.42.0。≠ 可上线） |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P1-3 大表超时 129 次、P2-3 上游连接 `aborted` 81 次）＋ 2026-12-03 架构盘点 |
| 关联合同 | [P1-82 MCP 数据面执行舱壁](lucy-20261124-mcp-data-plane-isolation-ha-spec.md) · [REQ-0119 交互保留槽与明细背压](lucy-20261127-integration-mcp-capacity-backpressure-spec.md) · [REQ-0222 Doris 外部 Hive 分区披露](lucy-20261209-doris-external-hive-partition-guard-spec.md) |
| 需求正文 | [REQ-0208](../backlog/entries/REQ-0208-mcp-workload-source-isolation.md) |
| 配套 Plan | [lucy-20261211-large-table-query-guard-and-source-isolation-plan.md](../plans/lucy-20261211-large-table-query-guard-and-source-isolation-plan.md) |
| 评审记录 | [2026-12-11 REQ-0149／REQ-0208 终稿确权评审](../reviews/2026-12-11-req0149-req0208-final-review.md)（含 Codex CLI 第 1–3 轮 R1–R14／N1–N7；第 3 轮后订正未经复核） · [开发授权申请](../reviews/2026-12-11-req0149-req0208-authorization-request.md) |

## 交互合同豁免

- 原因：本条为 MCP 查询代理前置过滤护栏与按数据连接维度的并发舱壁／熔断隔离，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不新增 MCP 工具。
- 不改变：既有 `lucy_query`、`lucy_read_source`、`lucy_explain_query` 工具名与既有字段语义不变；`lucy_read_source` 仅新增可选 `queryGuard` 字段，未配置时响应与既有快照一致；命中大表拦截或单源舱壁/熔断时返回结构化拒绝/退避信封。

## 闭口层级

- 层级：功能合同
- 本条承诺：① 支持在 `ktx.yaml` 连接级声明大表必选过滤列（时间列/分区列）与护栏模式（`warn`／`require`），在 `require` 模式下对缺失必选过滤条件的 `lucy_query` 零上游执行并返回可自愈的结构化指引；② 在既有单实例 MCP 数据面连接级容量作用域上增加按连接覆写与上游连续失败/中断短期熔断退避，保证慢源或故障源（源 A）不耗尽全局槽位、不拖垮健康源（源 B）。
- 本条出口：SC-01–SC-06（单测＋并发压测自动化＋隔离 Docker 实测）。
- 不在本条出口：独立多进程 worker 拆分（按 Phase 1 实测另定 Phase 2）；跨副本状态外置与接管（归 REQ-0139）；WebUI 新增配置页面或导航调整；自动修改客户上游数据库资源队列。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`missing_required_filter`** | 本条新增稳定机器码：当目标大表配置了 `query_guard.mode: require` 且 `lucy_query` 未对任一声明的必选过滤列（如时间/分区列）施加有效谓词时，代理层零上游执行并返回该码与推荐过滤字段 |
| **`source_bulkhead_saturated`** | 审计／指标别名（**不是**新增客户端错误码）：目标数据连接的在途查询数达到单连接并发上限时，客户端仍收到既有 `question_budget_concurrency_exceeded`，并携带 `capacityScope=connection`、`sourceConnectionId` 与 `retryAfterMs` |
| **`source_circuit_open`** | 本条新增稳定机器码：目标数据连接在滑动窗口内连续触发超时或连接中断（`aborted`）达到熔断阈值后，进入短期半开/退避保护态，避免雪崩重试 |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 大表无过滤条件查数不再白等 30s+ 超时并烧光问询预算，而是秒级获得缺失过滤字段与示例提示；且源 A 故障期间查询源 B 延迟与成功率不受影响 | 当某表开启 `require` 护栏且业务确实需要全表汇总时，通过 `warn` 档或显式宽时间区间条件放行，不锁死合法需求 |
| P2 治理方 | `＝` | 可在既有 `ktx.yaml` 连接配置中为高危大表声明 `query_guard`（默认关闭/`warn`，渐进启用 `require`），无需学习新控制台页面 | 不适用 |
| P3 运维方 | `↑` | 上游 SQL Server/StarRocks 慢查与 `aborted` 风暴不再演变为全局 503/超时；审计日志清晰区分 `missing_required_filter`、`source_bulkhead_saturated` 与 `source_circuit_open` | 不适用 |
| P4 管理层 | `↑` | 生产工单中占总失败 7.6%+ 的大表超时（129 次）与连接中断（81 次）可被前置收敛，显著降低问数失败率与上游数仓负载冲击 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **零误伤既有配置**：`query_guard` 默认不启用（未配置的表行为 100% 不变）；单连接并发上限**沿用**既有 `LUCY_MCP_CONNECTION_MAX_INFLIGHT` 默认值（32），只有显式配置 `mcp_capacity.max_inflight` 才改变该连接行为；加载时仍强制 `agent < connection <= global`，保证单健康源正常并发不受限，同时单慢源无法独占 100% 全局槽位。
2. **前置拦截优于上游硬扛**：无时间/分区条件的亿级大表扫描在代理层毫秒级拦截，零上游 SQL 执行，不消耗上游连接池与问询时间预算。
3. **快速释放与明确归因**：超时或上游 `aborted` 时通过 `AbortController` 立即释放本连接占用槽位；若上游底层驱动无法确认取消完成，槽位在有界宽限后回收并记入该源失败计数，防止僵尸占用。

## 1. 现状问题（生产工单实测）

1. **大表全表扫描超时（P1-3）**：2026-12-11 工单记录大表查询超时 129 次，单表 `bidw.hs_order_item_dtl_all` 达 74 次。`REQ-0222` 一期仅在 Doris 外部 Hive 分区表上披露分区信息（不拦截），对 SQL Server / StarRocks / Doris 内部大表缺乏通用的必选过滤列护栏，AI 经常不带 `dt`/`cost_month`/`order_date` 直接查大表，触发上游超时并连带消耗问询预算。
2. **单源故障放大（P2-3）**：上游 SQL Server 连接 `aborted` 81 次（`hs_gpu_model_bill_income_dtl` 占 44 次）。`P1-82` 已有 `connection` 作用域，但只有全局默认上限、没有按连接覆写，也没有短期熔断退避：单个故障或慢 SQL Server 连接的堆积与重试仍可能持续占用共享数据面执行槽。

## 2. 关键设计裁决（D1–D4）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 通用大表查询护栏元数据** | 护栏配置落在 **`ktx.yaml` 连接级 `query_guard`**（与既有 `partition_guard` 同层，KTX 已容忍该 Lucy 私有键），支持连接默认与按源覆写：`{ mode: "off" \| "warn" \| "require", required_filter_columns: string[], recommended_window_hint?: string, sources?: Record<string, { mode?: ..., required_filter_columns?: ..., recommended_window_hint?: ... }> }`。`lucy_read_source` 在返回源元数据时透出 `queryGuard: { mode, requiredFilterColumns, recommendedWindowHint? }`（源级 > 连接级 > `off`），让 Agent 在拼查询前即知晓必选过滤列。**不**把新字段写进语义 overlay：overlay 由上游 KTX 解析，未知顶层键的兼容性未验证，不能作为 Phase 1 的前置假设。 | 未配置时默认 `off`；`required_filter_columns` 中任一列在显式 `filters`（含范围/等值/IN）中出现即视为满足（OR 语义）；不阻断纯元数据工具；配置写入必须走既有 `ktx.yaml` 写锁与展示屏障，非法配置（`mode` 非法、非字符串数组、负上限、`connectionLimit <= agent`）fail-closed 拒绝保存，不静默降级。 |
| **D2 代理层零上游执行拦截与自愈指引** | `lucy_query` 在转发 KTX 编译前，按**原始用户 filters**（行策略／明细改写／强制过滤之前，与 `partitionScan` 同口径）检查目标源 `query_guard`。执行顺序固定为 **guard → 连接熔断 → 单次 `McpExecutionCapacity.tryAcquire`（内部按 token→agent→connection→global 原子检查，单租约一次性获取／释放）**：`require` 且未命中任一必选列时，直接返回拒绝信封：`denyReason: "missing_required_filter"`、`retryable: true`，携带 `requiredFilterColumns`、`recommendedWindowHint`、`source`，**零上游执行、零槽位消耗**，且不计入上游失败熔断；该拒绝路径必须对称退账问询预算——`lucy_query` 主池使用既有 `questionBudget.refundQueryAdmission(activeBudgetTicket)`，仅 `lucy_read_source` 元数据池使用 `refundMetaAdmission`。`warn` 放行查询，只在响应 `_meta.lucy.queryGuard` 与 `data.next_step` 附带建议，不改写结果数据。 | 仅校验显式 `filters`；复用 `partition-guard` 的 `field/op/value(s)` 归一化（支持 `table.col` 与短名、大小写不敏感、`in`），无法可靠解析的表达式／字符串一律视为未命中（保守拒绝而不是误放行）；对带度量聚合与无度量明细均生效；拦截写入审计 `decisionReason = "missing_required_filter"`。该护栏只证明“过滤列存在”，不证明过滤具有选择性，P4 收益表述不得超出此边界。**不得**把 `tryAcquire` 拆成分阶段获取再逆序释放：那会新增第二套释放路径并破坏 P1-82 原子性；`capacityScope` 归因以 `tryAcquire` 返回的首个饱和作用域为准。 |
| **D3 按数据连接并发舱壁（复用既有 P1-82 协调器）** | **不新增第二套 `ConnectionBulkhead`**。`McpExecutionCapacity` 已有 `connection` 作用域（`LUCY_MCP_CONNECTION_MAX_INFLIGHT`，默认 32，且强制 `agent < connection <= global`），`lucy_query` 已把 `connectionId` 传入。本条只做两件事：① 在 `ktx.yaml` 连接级增加 `mcp_capacity.max_inflight` 覆写，`tryAcquire` 读取 `connectionLimits.get(id) ?? limits.connection`；**刷新机制写死为**：代理启动加载一次 + `fs.watch(ktx.yaml)` 变更刷新；watcher 不可用时退化为 **5s TTL 的 mtime stat**（只 stat，不解析；每请求不得同步读盘），最大生效延迟 5s；② 保持对外稳定拒绝码为 `question_budget_concurrency_exceeded`，新增 `capacityScope=connection` 与 `sourceConnectionId` 字段；`source_bulkhead_saturated` 仅作为审计／指标别名，不新增客户端错误码。 | 单一事实源：不得再实现第二套连接计数、第二个环境变量或第二套释放路径；`agent < connectionLimit <= global` 在加载时校验，非法配置 fail-closed 拒绝保存；`finally` 释放由现有 lease 保证，异常／超时不得泄漏计数。UAT 必须在写配置后等待 ≤5s 再断言覆写生效；`max_inflight` 必须 > agent（默认 16），否则用例本身不成立。 |
| **D4 按连接短期熔断与中断退避** | 新增按 `connectionId` 隔离的短期熔断器（独立模块，置于现有容量协调器之前）：**先收敛单一错误分类函数**（输入：HTTP 状态、JSON-RPC error、`AbortError`／`ECONNRESET`／`socket hang up`、Lucy `upstream_inactivity_timeout`／`hive_jdbc_timeout`），仅统计上游超时与连接 `aborted`/网络断开，不统计业务参数错误、ACL 拒绝、`missing_required_filter`：60s 滑动窗口内连续失败 ≥ 5 次（可配）进入 `open`（默认冷却 15s），期间新请求快速返回 `source_circuit_open`（`retryable: true`, `retryAfterMs`）；冷却后进入 `half_open`，同一连接只放行 1 个探测请求，**收到完整上游响应（无超时／中断／传输错误）即视为成功**，成功关闭、失败再冷却。 | 熔断状态严格按 `connectionId` 隔离；状态表必须有界（建议 LRU ≤ 256 个连接、TTL 10 分钟），未知／随机 `connectionId` 不得无限增长内存；半开探测必须单飞；状态转换记结构化日志与审计原因码，不泄露连接凭据；源 A `open` 时源 B 零影响。分类函数必须有矩阵单测（timeout／aborted／业务错／ACL／护栏拒绝五类），不得散落正则。 |

## 3. 核心流程（伪代码）

```text
// D1 & D2 — lucy_query 前置大表护栏
function checkLargeTableGuard(connectionId, sourceName, originalUserFilters):
  guard = resolveQueryGuard(connectionId, sourceName)   // ktx.yaml 源级 > 连接级 > off
  if !guard || guard.mode == "off" || guard.requiredFilterColumns.isEmpty():
    return { action: "allow" }
  presentCols = extractNormalizedFilterColumns(originalUserFilters)  // 行策略/明细改写之前
  satisfied   = guard.requiredFilterColumns.some(col => presentCols.has(normalize(col)))
  if satisfied:
    return { action: "allow" }
  if guard.mode == "warn":
    return { action: "allow", warning: formatGuardHint(guard) }   // 只写 _meta.lucy / next_step，不改结果
  // mode == "require" -> 零上游执行
  recordAudit(reason = "missing_required_filter", connection = connectionId, source = sourceName)
  return {
    action: "deny",
    denyReason: "missing_required_filter",
    retryable: true,
    source: sourceName,
    requiredFilterColumns: guard.requiredFilterColumns,
    hint: guard.recommendedWindowHint
  }

// D3 & D4 — 复用既有容量协调器；只在其前面加按连接熔断
function executeWithSourceIsolation(connectionName, fn):
  cb = circuitBreakerFor(connectionName)
  if !cb.allowRequest():
    recordAudit(reason = "source_circuit_open", connection = connectionName)
    return reject("source_circuit_open", retryable = true, retryAfterMs = cb.retryAfterMs())

  // 不在本模块另建连接计数器：既有 McpExecutionCapacity 已经按 connection 作用域准入
  slot = getMcpExecutionCapacity().tryAcquire({
    agentId, tokenKey, connectionId: connectionName, enforceToken: true, workloadClass
  })
  if !slot.allowed:
    recordAudit(reason = "source_bulkhead_saturated", connection = connectionName,
                capacityScope = slot.scope)
    return reject("question_budget_concurrency_exceeded", retryable = true,
                  retryAfterMs = slot.retryAfterMs,
                  capacityScope = slot.scope,
                  sourceConnectionId = connectionName)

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
| **SC-01** | `query_guard` 元数据透出：在 `ktx.yaml` 连接级与源级配置 `query_guard` 的表经 `lucy_read_source` 返回 `queryGuard: {mode, requiredFilterColumns, recommendedWindowHint?}`（源级覆盖连接级）；未配置的表默认 `off` 且既有字段与响应快照兼容；非法配置（`mode` 非法、`required_filter_columns` 非字符串数组、负上限、`connectionLimit <= agent`）保存时 fail-closed 拒绝。 | 单测 |
| **SC-02** | `require` 模式零上游拦截：对 `mode: require` 且声明 `required_filter_columns: ["dt", "cost_month"]` 的表发起无过滤 `lucy_query`，代理在 guard 阶段直接返回 `missing_required_filter`、`retryable: true`、`source` 与提示，上游 KTX 调用次数 = 0、连接／全局槽位计数不增加、问询预算不扣；补上 `dt` 过滤后正常执行；字符串／不可解析 filters 按保守拒绝处理；guard 拒绝不触发熔断。 | 单测＋隔离 Docker 实测 |
| **SC-03** | `warn` 模式非阻断：`mode: warn` 下无过滤查询正常放行，只在 `_meta.lucy.queryGuard` 与 `data.next_step` 返回提示，结果数据与既有快照逐字节一致。 | 单测 |
| **SC-04** | 按连接并发舱壁隔离（源 A 慢不拖垮源 B）：显式设置 `LUCY_MCP_AGENT_MAX_INFLIGHT=1` 且源 A `mcp_capacity.max_inflight=2`（满足 `agent < connectionLimit`）；使用 **3 个独立 MCP 身份** A1／A2／A3：A1、A2 各向源 A 发 1 条查询占满 connection=2，再由 **A3** 发第 3 条（A3 的 agent 槽尚未占用），确认快速返回既有 `question_budget_concurrency_exceeded` 且 `capacityScope=connection`／`sourceConnectionId=A` 正确；随后 A3 向健康源 B 发送合法查询（被拒探测不占槽），100% 成功且 p95 延迟无显著劣化；源 A 结束后槽位 100% 归还（计数回 0）；写配置后 ≤5s 内覆写生效；`max_inflight <= agent` 时保存被拒绝；不得出现第二套连接计数或重复扣减。**探测必须由具备 agent 余量的身份发出**：`agent < connection` 不变量下，A1／A2 已各自占满 agent 槽，由它们发第 3 条只会命中 `capacityScope=agent`，不可能命中 connection。 | 并发集成测试＋隔离 Docker 实测 |
| **SC-05** | 按连接短期熔断与半开恢复：源 A 连续 5 次触发超时/连接 `aborted` 后进入 `source_circuit_open`（第 6 次毫秒级拒绝、不打上游）；同窗源 B 不受影响；冷却期满后同一连接只放行 1 个探测请求，收到完整上游响应即恢复正常；参数错误/ACL 拒绝/`missing_required_filter` 不得触发熔断；随机 `connectionId` 洪泛下状态表有界；错误分类矩阵五类（timeout／aborted／业务错／ACL／护栏拒绝）单测全绿。 | 单测＋集成测试 |
| **SC-06** | 既有 `P1-82`、`REQ-0119`、`REQ-0222` 回归测试全绿，审计原因码正确归类。 | 既有 vitest 回归 |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（隔离 Docker `lean` 栈配合双数据源模拟慢源/故障源与大表 overlay 配置即可完整验证舱壁、熔断与前置拦截；不依赖万表目录规模）。

## Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-12 终稿确权：Codex CLI 第 4 轮定向复核通过（N1 CLOSED，无 BLOCKER/HIGH），阶段 S1 → S2。未获开发授权。 |
| v0.4-draft | 2026-12-11 Codex CLI 第 2 轮复核修订（N1–N7）：SC-04 的 connection-scope 探测改由具备 agent 余量的 A3 发出（A1／A2 已占满 agent 槽，探测只能命中 agent scope）；D2 统一 guard→熔断→单次 `tryAcquire` 与 `refundQueryAdmission` 退账；D3 写死刷新机制；D4 修正 open 模式鉴权与 `not_failed → still_gated` 依赖链；UAT 同步 3 身份编舞与 7 类现场。终稿待确权；未获开发授权。 |
| v0.3-draft | 2026-12-11 Codex CLI 第 1 轮对抗性评审修订（R5–R14）：D1 明确 `queryGuard` 字段结构与非法配置 fail-closed；D2 固定 guard→熔断→舱壁顺序、拒绝路径预算退账；D3 写死 `fs.watch`＋5s TTL stat 刷新机制与 `max_inflight > agent` 约束；D4 收敛单一错误分类函数、定义半开成功判据；SC-01–SC-05 与 UAT LTG-04 同步。终稿待确权；未获开发授权。 |
| v0.2-draft | 2026-12-11 终稿确权评审修订：D1 护栏配置从语义 overlay 移到 `ktx.yaml` 连接级（规避 KTX 未知键兼容风险）；D2 明确原始用户 filters 口径与保守解析；D3 改为复用既有 `McpExecutionCapacity` 的 `connection` 作用域，不新增第二套舱壁／环境变量／错误码；D4 增加有界状态与单飞半开；SC-01–SC-05 同步。终稿待委托人确权；未获开发授权。 |
| v0.1-draft | 2026-12-11 初稿：将原 S0 概念条目 REQ-0208 具象化为 Phase 1 功能合同，承接生产工单 P1-3（大表超时护栏）与 P2-3（上游 `aborted` 按源隔离与熔断），定档 `v0.42.0`。 |
