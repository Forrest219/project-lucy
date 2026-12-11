# REQ-0208 大表查询护栏与按数据源故障隔离 Plan（Phase 1）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0208**（P0，目标列车 **`v0.42.0`**） |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-06`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) · [需求正文](../backlog/entries/REQ-0208-mcp-workload-source-isolation.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) |

## 目标

落地通用大表查询前置护栏（D1–D2）与单实例按数据连接维度的并发舱壁及短期熔断退避（D3–D4），在不触碰 WebUI 导航与 KTX 源码的前提下收敛生产大表超时（P1-3）与单源 `aborted` 扩散（P2-3）。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2），确认默认单连接并发上限比例与熔断默认阈值（5 次 / 60s / 冷却 15s）。
2. 委托人明示 `REQ-0208` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`。

## 实施步骤（未开工）

### Task 1：大表 `query_guard` Schema 解析与 `lucy_read_source` 透出（D1）— 映射 `SC-01`

- 文件：`webui/server/semantic-layer.ts`、`webui/server/proxy/mcp-proxy.ts`。
- 改动：支持解析 overlay YAML 中的 `query_guard`（`mode`、`required_filter_columns`、`recommended_window_hint`），并对非法配置 fail-closed 报错；在 `lucy_read_source` 响应中透出摘要。
- 单测：覆盖 `off`/`warn`/`require` 解析、缺省兼容性及 `lucy_read_source` 快照。

### Task 2：`lucy_query` 前置过滤拦截与审计（D2）— 映射 `SC-02`／`SC-03`

- 文件：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/audit-trace-span.ts`。
- 改动：在转发 KTX 编译前提取归一化过滤列集合（兼容短名与 `table.col` 限定名），`require` 未命中时零上游执行并返回 `missing_required_filter`；`warn` 放行并附提示；登记审计原因码。
- 单测：覆盖 `require` 零上游调用、带过滤放行、`warn` 放行与审计字段。

### Task 3：按数据连接并发舱壁与短期熔断器（D3–D4）— 映射 `SC-04`／`SC-05`

- 文件：新增 `webui/server/proxy/source-isolation.ts`，接入 `webui/server/proxy/mcp-proxy.ts` 与 `audit-trace-span.ts`。
- 改动：实现 `ConnectionBulkhead`（每连接独立槽位与 `finally` 释放）和 `ConnectionCircuitBreaker`（仅对上游超时与 `aborted` 计错，支持 `closed` → `open` → `half_open` 转换）；接入配置项与审计原因码 `source_bulkhead_saturated`／`source_circuit_open`。
- 单测：覆盖双源同窗隔离（源 A 慢/断，源 B 正常）、半开探测恢复、业务错不触发熔断、槽位零泄漏。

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
| 嵌套在既有 P1-82 舱壁内产生死锁或计数漂移 | 严格按「先连接熔断 → 再连接舱壁 → 再全局/Agent 舱壁」单向顺序获取，并逆序在 `finally` 释放 |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为 MCP 数据面代理逻辑与 overlay 元数据合同。
