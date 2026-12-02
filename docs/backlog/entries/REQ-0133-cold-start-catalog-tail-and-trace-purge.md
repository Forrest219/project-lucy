# REQ-0133：大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0133` |
| 类型 | `需求`（冷启动性能、目录检索长尾与存储维护韧性） |
| 优先级 | `P0` |
| 阶段 | `S1`（Spec **v0.3-draft** 已吸收交叉审阅修订并冻结 Phase A/B/C；终稿未确权；未获开发授权） |
| 目标版本 | `—`（可调；待排入最近发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；源于未来 3 个月 500+ Agent / 3,000+ 表 / 200 RLS 表 / 日均万级调用评估，补齐历史已复现但尚无对应修复项的三处单机长尾黑洞。
- 已核实依据：
  - `docs/lessons/2026-11-20-agent-summary-cold-compile-cost.md`：仅 71 Agent / 15,240 capabilities 冷编译即达 policy init 41.36s、displayReady 83.63s。
  - `docs/lessons/2026-11-23-roster-busy-and-mcp-latency.md`：独立 `lucy_catalog` 长尾曾达 77–87s，全量描述富化仍未拆分。
  - `webui/server/trace/evidence.ts:137-138`：`TRACE_MAX_ROWS = 500,000`、`TRACE_MAX_BYTES = 1 GiB`，万级日调用下数天即触顶，触发 `purgeTraceEvidence` 同步大事务删除与 `incremental_vacuum` 抖动。

## 期望方向（非实现承诺）

- **分期出口**：Phase A 冷启动／Phase B `lucy_catalog`／Phase C 追踪清理，各自独立 SC；禁止捆绑宣称整条收口。
- Phase A：双纪元策略编译指纹快照（原子写 + 内容校验和）+ 懒编译（MCP 单飞有界等待，超时返可重试错误且禁止空权限放行；WebUI 走 P1-75 `200 pending` 并登记原因码）；命中快照 `displayReady` ≤10s，未命中（冻结前 20% 活跃预热）相对改前基线 ≥40% 改善。
- Phase B：`lucy_catalog` 两层缓存防 OOM（共享 L1 仅认 `catalogEpoch`；可选有界 LRU L2 认 `(catalogEpoch, permissionGeneration, ...)`）；P95≤2s 为工程目标，升正式预算另走 P1-78 D13。
- Phase C：`purgeTraceEvidence` 小批量分片清理并让出事件循环（升 S2 核实 `auto_vacuum`）；仅在管理员鉴权诊断端点暴露事件循环、WAL、行数与缓存命中等指标。

## 受影响画像

- `P1 问数方 ↑`、`P3 运维方 ↑`（无 `↓` 项）。

## 非目标与边界

- 不修改 P1-78 现行冻结预算；不做审计日志异步写线程化（归 `REQ-0136`）；不改 KTX；未获开发授权前不改运行代码。

## 关联

- Spec：[docs/specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md](../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md)（S1｜v0.3-draft）
- 测试台：[`UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE`](../../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)（v0.3，NOT RUN；Phase A/B/C 独立记账）
- 相关：[P1-78](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [P1-47](../../specs/lucy-20261118-rebuild-probe-budget-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
