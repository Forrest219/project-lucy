# REQ-0133：大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0133` |
| 类型 | `需求`（冷启动性能、目录检索长尾与存储维护韧性） |
| 优先级 | `P0` |
| 阶段 | `S5.func`（镜像 Spec v1.0 的既有收口登记；首轮 **PASS WITH FINDINGS**。S5 证据缺口＝Phase A 快照命中、Phase C 慢盘实时清理、管理员诊断 HTTP 端点；`maxBytes` 失效已于 2026-12-12 复现，后由 `08d9ec20` 修复，[单测与待验项](../../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)分列，不把既有登记当作全合同已通过） |
| 目标版本 | `v0.43.0`（2026-12-12 配套修复／补证跟踪，见 [范围单](../../releases/v0.43.0-scope.md)） |
| 授权边界 | 2026-11-30 终稿确权与开发授权已获得；2026-12-12 仅登记 v0.43.0 配套跟踪，保留原 SC、阶段与边界，不重开全部 Phase、不新增 UAT 判定或扩大开发授权 |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；源于未来 3 个月 500+ Agent / 3,000+ 表 / 200 RLS 表 / 日均万级调用评估，补齐历史已复现但尚无对应修复项的三处单机长尾黑洞。
- 已核实依据：
  - `docs/lessons/2026-11-20-agent-summary-cold-compile-cost.md`：仅 71 Agent / 15,240 capabilities 冷编译即达 policy init 41.36s、displayReady 83.63s。
  - `docs/lessons/2026-11-23-roster-busy-and-mcp-latency.md`：独立 `lucy_catalog` 长尾曾达 77–87s，全量描述富化仍未拆分。
  - `webui/server/trace/evidence.ts:137-138`：`TRACE_MAX_ROWS = 500,000`、`TRACE_MAX_BYTES = 1 GiB`，万级日调用下数天即触顶，触发 `purgeTraceEvidence` 同步大事务删除与 `incremental_vacuum` 抖动。

## 既有合同方向（现行状态以 Spec 为准）

- **分期出口**：Phase A 冷启动／Phase B `lucy_catalog`／Phase C 追踪清理，各自独立 SC；禁止捆绑宣称整条收口。
- Phase A：双纪元策略编译指纹快照（原子写 + 内容校验和）+ 懒编译（MCP 单飞有界等待，超时返可重试错误且禁止空权限放行；WebUI 走 P1-75 `200 pending` 并登记原因码）；命中快照 `displayReady` ≤10s，未命中（冻结前 20% 活跃预热）相对改前基线 ≥40% 改善。
- Phase B：`lucy_catalog` 两层缓存防 OOM（共享 L1 仅认 `catalogEpoch`；可选有界 LRU L2 认 `(catalogEpoch, permissionGeneration, ...)`）；P95≤2s 为工程目标，升正式预算另走 P1-78 D13。
- Phase C：`purgeTraceEvidence` 小批量分片清理并让出事件循环（升 S2 核实 `auto_vacuum`）；仅在管理员鉴权诊断端点暴露事件循环、WAL、行数与缓存命中等指标。

## 受影响画像

- `P1 问数方 ↑`、`P3 运维方 ↑`（无 `↓` 项）。

## 非目标与边界

- 不修改 P1-78 现行冻结预算；不做审计日志异步写线程化／冷热分层（归未授权的 `REQ-0136`）；不改 KTX。

## v0.43.0 配套跟踪（2026-12-12）

- 沿用既有 S5.func 与首轮证据，仅对已复现 `maxBytes` 门禁失效作修复跟踪，并按原 SC 补 Phase A/C 与诊断端点缺证；不据此推定新跑次通过。
- 三条真实清理路径（维护 Worker、Proxy lazy purge、统一 retention）的提前淘汰区间／条数披露须与 [REQ-0219](REQ-0219-lucy-io-full-record.md) D12、[REQ-0220](REQ-0220-audit-inquiry-trace-upgrade.md) D9 对齐；本条不另发保留或日志合同。
- `maxBytes` 已复现事实、最低充分夹具与原慢盘门禁的分工见配对 Spec／Plan。
- 本版执行门 `G-043-CSCP-C`＝`CSCP-BYTES` 字节局部断言＋`CSCP-EVICT` 三真实入口淘汰披露＋原 SC-03／04／05，同候选通过后才放行 REQ-0219 清理／淘汰与 REQ-0220 完整性相关 UAT；保护行及未到期365天义务记录零误删。新增编号只是文档 gate，不是新产品 SC。
- Phase A SC-01 本版只复核已有证据与缺口留痕，不自动重开全部冷启动合同；不把历史 S5 证据缺口写成已消除。2026-12-12 本次补齐仅获文档授权，超出现有运行授权的修复须另列差集，相关 gate 保持 `BLOCKED`。

## 关联

- Spec：[docs/specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md](../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md)（S5.func｜v1.0，明确证据缺口） · [Plan](../../plans/lucy-20261130-cold-start-catalog-tail-and-trace-purge-plan.md)
- 测试台：[`UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE`](../../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)（首轮 PASS WITH FINDINGS；v0.43.0 修复／补证尚未执行；Phase A/B/C 独立记账）
- 相关：[P1-78](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [P1-47](../../specs/lucy-20261118-rebuild-probe-budget-spec.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
