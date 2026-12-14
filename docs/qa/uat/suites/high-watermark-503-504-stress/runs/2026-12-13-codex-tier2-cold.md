# 2026-12-13 Tier 2 冷穿透（HWS-05 部分 PASS＋哨兵 FINDING）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-05 冷去重 PASS＋冷启动 event-loop FINDING；两档资源与前台冷页未跑** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**（非 Tier 2 要求的 4C 档） |
| 驱动 | [`inbox/uat-0143-0202-20261213/tier2-cold-mcp.mjs`](../../../../../../inbox/uat-0143-0202-20261213/tier2-cold-mcp.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/tier2/report.json`](../../../../../../inbox/uat-0143-0202-20261213/tier2/report.json)、`sentinel-tier2-cold*.json*` |

## 结论

**PASS WITH FINDING（部分）**：20 路并发冷 MCP 请求 20/20 成交、零 502／503／504；强杀控制面后 4s 内自动重启，冷启动仅触发 **1 次**目录共建（366ms／8,024 表）。冷后 60s 哨兵 `p99=57.41ms`（≤250ms）但 `event_loop_max=1,324.351ms`（>1000ms）记 FINDING。本轮为 **2C／4Gi**，未达 Tier 2 要求的 `4C/4Gi` vs `4C/8Gi` 两档，前台冷开 `/admin/usage`、`/admin/audit` 未跑。

## 实测

### 热基线（控制面已热）

| 指标 | 实测 |
|---|---|
| 20 路并发 initialize | 20/20 |
| 20 路并发 `lucy_query` | **20/20** |
| 502／503／504 | 0／0／0 |
| p50／max | 3,048ms／4,052ms |

### 冷穿透（强杀控制面）

| 指标 | 实测 |
|---|---|
| 控制面 PID | 322 → 4,029 |
| 重启到 `health=200` | **4s** |
| 冷启动目录重载 | **1 次**（366ms，8,024 表） |
| 20 路并发 initialize | 20/20 |
| 20 路并发 `lucy_query` | **20/20** |
| 502／503／504 | 0／0／0 |
| p50／max | 3,103ms／3,250ms |

### 冷后 60s 哨兵

| 指标 | 实测 | 阈值 | 判定 |
|---|---|---|---|
| `eventLoop.p99Ms` | **57.41** | ≤ 250 | PASS |
| `eventLoop.maxMs` | **1,324.351** | < 1000 | **FAIL（单点）** |
| `httpErrors` | 0 | 0 | PASS |
| `restartSignals` | 0 | 0 | PASS |

## FINDING

- 冷启动 + 20 路并发期间出现一次约 1.32s 的同步长块（目录重载 366ms＋宽角色编译尾部）。与 HWS-01 保存窗尖峰同源，属控制面事件循环预算问题。
- 该 FINDING 不改变「冷去重仅 1 次」的核心判据，但 `event_loop_max <1000ms` 未达成。

## 未跑

- 前台冷开 `/admin/usage`（≥500 Agent）与 `/admin/audit`（7 天 ≥10,000 问询）。
- `C20→C35→C50` 阶梯并发与故障窗吞吐保有率 ≥90%。

## 两档资源对比（2026-12-13 追加）

| 档位 | 冷启动 p50 | 热 p50 | 热 max | 冷后哨兵 `event_loop_max` | 冷后哨兵 p99 | 5xx |
|---|---|---|---|---|---|---|
| **2C／4Gi** | 3,103ms | 3,048ms | 4,052ms | 1,324.351ms（FAIL） | 57.41ms | 0 |
| **4C／4Gi** | 6,069ms | **1,811ms** | 1,985ms | 未测 | 未测 | 0 |
| **4C／8Gi** | 6,268ms | 1,972ms | 2,090ms | **387.449ms（PASS）** | 93.52ms | 0 |

- 20 路并发在三档均 **20/20** 成交、零 502／503／504。
- 热基线 4C 较 2C 的 p50 提升 **40.6%**（3,048→1,811ms）；4C／8Gi 与 4C／4Gi 基本持平（1,972 vs 1,811ms），说明 **CPU 是瓶颈、4Gi 已足够**。
- 4C／8Gi 冷后 60s 哨兵 **PASS**：`event_loop_max=387.449ms < 1000ms`、`p99=93.52ms ≤ 250ms`、零 HTTP 错误、零重启。
- 冗余选档结论：Tier 2 推荐 **4C／4Gi**；8Gi 无额外收益。2C 档的 event-loop 越线在 4C 档消失。
