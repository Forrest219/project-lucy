# 大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.1** |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.2。配对 Spec v1.0（功能合同已收口）；Phase A/B/C 全部落地；UAT-CSCP 首轮 **PASS WITH FINDINGS**（Phase B P95 13ms；[跑次](../qa/uat/suites/cold-start-catalog-trace-purge/runs/2026-11-30-kscc-cscp-first.md)；[收口](../reviews/2026-11-30-req0133-s5-closure-record.md)）；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md`](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) |
| 授权边界 | **开发授权已获得**（2026-11-30）。Phase A/B/C 独立验收；禁止捆绑宣称整条 S5 |
| 验收 | Spec SC-01（Phase A）、SC-02（Phase B）、SC-03–SC-05（Phase C） |

## 目标

按 Phase A/B/C 分别：A 显著缩短冷编译就绪窗口（命中快照 ≤10s；未命中活跃前 20% 预热改善 ≥40%）且权限等价；B 消除独立 `lucy_catalog` 全量富化长尾且零越权；C 追踪触顶分片清理不阻塞 readyz 且暴露诊断指标。

## 开工前置

- **Spec 终稿确权已取得**（2026-11-30，v1.0）。
- **开发授权已获得**（2026-11-30，委托人「授权」）——Phase A/B/C 运行代码实现进行中。
- `target-3m` 夹具可用（REQ-0138 已 S5）。
- `catalogEpoch` × `permissionGeneration` 正交语义引用 [REQ-0132 §2.4](../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md)；0132 未落地时 Phase A/B 内嵌同构递增事件表，合入时归并。
- 不改导航 IA；不改 KTX；不改 P1-78 冻结预算。

## 任务分解（Phase A）

1. **编译输入指纹化**：对 `access.yaml` 全文、活跃语义摘要／启用表索引、`catalogEpoch`＋`permissionGeneration`（或同构双代次）、快照格式版本号、编译器／索引算法版本号计算 SHA-256 指纹。漏项＝正确性缺陷。验收：SC-01(3)。
2. **安全快照复用与原子落盘**：编译后策略索引写入 `.ktx-ui/` 本地快照（含输入指纹 + 内容 SHA-256 校验和）；原子写（临时文件 + `fsync` + `rename`）；重启时指纹＋版本＋校验和全匹配才加载；失败 fail-closed 删除坏快照并回退全量编译。验收：SC-01(3)。
3. **非活跃 Agent 懒编译**：启动期优先编译最近活跃／显式预热 Agent（前 20%＝100 个）；其余按需首次访问时编译。MCP 首请求走单飞有界等待（2–5s），超时返可重试错误，**禁止**空权限放行；WebUI 管理读走 P1-75 `200 pending`（`policy_lazy_compiling`）并登记原因码进 P1-75 §2.5.1／附录 A。验收：SC-01(4)。
4. **`displayReady` 半热态可观测**：就绪探针在全量编译完成前变绿时，名册／统计可区分「已编译／编译中」。验收：SC-01(2)。

## 任务分解（Phase B）

5. **L1 共享表级语义富化缓存**：键 `(catalogEpoch, connectionId, schema, sourceName)`；上限 ≈ 启用表总数（~3,000）；不含 `agentId`/`permissionGeneration`；改 `access.yaml` 不清 L1。验收：SC-02。
6. **L2 有界 LRU 权限视图缓存**：键 `(catalogEpoch, permissionGeneration, roleId/agentId, filterHash)`；设硬上限（条目数／字节 LRU 淘汰）。验收：SC-02。
7. **按角色视图裁剪**：先按 Agent 授权与过滤条件收敛目标表集合，再按需读 L1；不先全量富化 3,000 表再过滤。缓存命中与未缓存对同一 Agent 返回 source 集合 100% 一致；撤权后零越权。验收：SC-02。

## 任务分解（Phase C）

8. **分片清理**：改造 `purgeTraceEvidence` 为有界批次（每次事务 ≤500–1,000 行或 ≤50 个 `trace_id`）；批次间 `setImmediate` 让出事件循环；配合 `PRAGMA incremental_vacuum(16–32)`。升实现时核实存量 `audit.sqlite` `auto_vacuum` 模式。验收：SC-03。
9. **保护语义不变**：严格保留 `reviewer_override`／`promoted`／`protectedTraceIds` 零误删。验收：SC-04。
10. **诊断指标端点**：仅在管理员鉴权端点暴露 `eventLoop.p99Ms`、`auditSqliteWalBytes`、`traceRowsCount`、`lastPurgeDurationMs`、`catalogCacheHitRate`。验收：SC-05。

## 文件地图（预估）

| 文件 | 职责 |
|---|---|
| `webui/server/proxy/`（策略编译与启动预热） | Phase A 快照与懒编译 |
| `webui/server/proxy/mcp-proxy.ts` | Phase B `lucy_catalog` L1/L2 缓存 |
| `webui/server/trace/evidence.ts` | Phase C 分片清理 |
| `webui/server/`（诊断端点） | Phase C 管理员鉴权指标 |

## 浏览器验证

- 本条纯服务端与诊断指标改动，不涉及 WebUI 页面布局变更；浏览器验证限于确认管理读路径在冷启动半热态下正确显示 `pending`（不伪装全员就绪）。
- 证据：
  - **单元／集成**：指纹等价性、快照损坏 fail-closed、L1/L2 缓存命中与越权对照、分片清理保护语义、诊断端点鉴权——待实现后登记。
  - **UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE**：NOT RUN（需 `target-3m` + 55 万追踪行 + 慢盘 `2C/2Gi`）。

## 验收

- Phase A 关闭 SC-01；Phase B 关闭 SC-02；Phase C 关闭 SC-03–SC-05。任一 Phase 通过 ≠ 整条收口。
- 快照校验失败 / 懒编译超时 → fail-closed；未编译 Agent 不得空权限放行。
- 不擅自新增或修改 P1-78 门禁；P95≤2s 为工程目标。
- 不得主张 UAT PASS／可上线。

## 完成定义

Spec 终稿确权（已）→ 开发授权（已）→ Phase A→B→C 逐 Phase → 各 Phase SC 全绿 → 全部 Phase 关闭后可提请功能合同收口（S5）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 快照指纹漏项导致权限错位 | SC-01(3) 等价性校验脚本逐 Agent 对照 |
| 懒编译超时被误判为空权限 | 单飞有界等待 + 明确可重试错误；禁止空权限放行 |
| L1/L2 缓存 OOM | L1 上限 ≈ 启用表数；L2 有界 LRU 硬上限 |
| 清理速率 < 写入速率 | 暴露积压／告警；彻底异步写归 REQ-0136 |
| `auto_vacuum=NONE` 使 `incremental_vacuum` 空操作 | 实现时核查并明确迁移或窗口外处理 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-11-30 | 随 Spec v1.0 终稿确权同步立项（Phase A/B/C 独立验收门）；开发授权已获得；实现进行中。 |
| v1.1 | 2026-11-30 | Phase A/B/C 全部落地。Phase A：`policy-snapshot.ts`（指纹＋原子写＋fail-closed 校验）、`policy-warmup.ts`（单飞懒编译＋前 20% 活跃预热）、`acl.ts` 快照水合与 pending Agent 门禁。Phase B：`catalog-cache.ts`（L1 共享富化 + L2 有界 LRU 权限视图）、`mcp-proxy.ts` `lucy_catalog` 接入缓存。Phase C：`evidence.ts` 分片清理（chunk 间让出事件循环＋保护语义零回退）、诊断指标。新增 42 用例全绿；tsc 0 错误。 |
