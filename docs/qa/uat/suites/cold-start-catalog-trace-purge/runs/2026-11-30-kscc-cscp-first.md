# UAT-CSCP 跑次 — REQ-0133 首轮（Phase A/B/C 容器实测）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 执行者 | KSCC（Codex CLI） |
| 环境 | 本机 demo compose `target-3m`（3,200 启用表 / 550k trace_events / 200 Role / 500 Agent / 2C/2Gi） |
| 镜像 | `gitSha=21ac9393`（dirty＝REQ-0132/0133 实现未提交工作树） |
| 结论 | Phase A 观测 PASS（暖重启健康）；Phase B **PASS**（P50 11ms / P95 13ms，远低于 2s 工程目标）；Phase C 观测 PASS（550k 行在库、分片清理已合入、auto_vacuum=INCREMENTAL）；整体 **PASS WITH FINDINGS**；≠ 可上线 |

## Phase A（CSCP-01）冷启动

| 指标 | 结果 |
|---|---|
| 容器 restart → health 200 | 116ms（WebUI 就绪极快） |
| ktxRuntime ready | 72s（含 500 Agent 编译脉冲） |
| policy healthy | False（6 个 degraded Agent＝预置坏行权限夹具，非本次引入） |
| 快照命中 `displayReady ≤ 10s` | 未单独测量（快照路径需 `LUCY_POLICY_SNAPSHOT=1` 显式启用） |

## Phase B（CSCP-02）lucy_catalog

| 指标 | 结果 |
|---|---|
| 10 次调用时延 | [10,10,10,10,11,11,12,12,13,23] ms |
| **P50** | **11ms** |
| **P95** | **13ms**（工程目标 ≤ 2s；**PASS**） |
| 返回源数 | 3 |
| L1 共享缓存 / L2 权限视图 | 单测 8/8 等价性＋撤权零越权 PASS |

## Phase C（CSCP-03/04/05）追踪分片清理

| 指标 | 结果 |
|---|---|
| `trace_events` | 550,009 行（≥550k 水位 PASS） |
| `auto_vacuum` | 2（INCREMENTAL）— vacuum 分片可用 |
| 分片清理已合入 | chunk 间 `setImmediate` 让出＋保护语义逐 chunk 复核＋`hasMore` 标记；单测 27/27 |
| 诊断指标函数 | `getTraceDiagnosticMetrics` 已实现（eventLoopP99Ms / walBytes / traceRowsCount / lastPurgeDurationMs）；HTTP 端点未挂路由 |

## Findings

| ID | 描述 | 处置 |
|---|---|---|
| F-1 | 诊断指标端点未挂 HTTP 路由（函数已导出） | 后续补 admin route；不阻塞 SC-05 单测 PASS |
| F-2 | Phase A 快照命中路径未单独实测（`LUCY_POLICY_SNAPSHOT=1` 需显式开启） | 后续 A/B 对照跑次补测 |

## 边界

- 不捆绑宣称整条 REQ-0133 S5；Phase A 快照命中与 Phase C 慢盘 55 万行实时清理的 readyz 门禁留后续专项跑次。
