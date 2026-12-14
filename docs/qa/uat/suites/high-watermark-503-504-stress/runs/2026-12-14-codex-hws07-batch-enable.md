# 2026-12-14 HWS-07 批量启用 2,800 表（FAIL：受控重载窗 2 次 503）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-07 FAIL**（写路径 200／无 504；同窗纯 MCP 出现 2 次 503 `EXECUTION_RUNTIME_RELOADING`） |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 补丁 | REQ-0260 impact 归属／别名解析（工作树 `8dd6423e`，`docker cp` 载入） |
| 环境 | `lucy-w1a-scale`；**单进程可写栈**（`demo.yml`＋`customer-stability.yml`，2C／4Gi）；`target-3m` 卷（目录 8,004 表／已启用 8,000） |
| 驱动 | [`inbox/uat-0143-0202-20261213/hws07-batch-enable.mjs`](../../../../../../inbox/uat-0143-0202-20261213/hws07-batch-enable.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws07/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws07/report.json) |
| 前序 | [2026-12-13 Tier 3](2026-12-13-codex-hws06-hws07-tier3.md)（HWS-07 因 split 只读 BLOCKED） |

## 结论

**FAIL**：写路径本身达标，但「同窗纯 MCP 成功率 100%、零 503」未达成。

| 判据 | 实测 | 判定 |
|---|---|---|
| 批量启用有进度／回执并最终 200 落盘 | 禁批 dry 492ms／commit 3,180ms；启批 dry 460ms／commit 3,037ms，均 200 | **PASS** |
| 单次 HTTP 不撞 60s 网关 504 | 最大 3,180ms，零 504 | **PASS** |
| 只触发受控单次生效 | 1 次执行运行时重载（ktx PID 6074→12,106），`OOMKilled=false` | PASS |
| 同窗纯 MCP 成功率 100%、零 503 | **6/8 成功；2 次 503 `EXECUTION_RUNTIME_RELOADING`** | **FAIL** |

## 写路径实测

| 阶段 | 实测（2C／4Gi 单进程） |
|---|---|
| 读结构 | 56 次分片（每片 ≤50 表），合计 6,057ms |
| 禁批 dry-run | 492ms |
| 禁批落盘 | 3,180ms |
| 启批 dry-run | 460ms |
| 启批落盘 | 3,037ms |
| 回读已启用 | 8,000（已还原） |

## FINDING

- 批量启用落盘会触发执行运行时重载；重载窗内合法纯 MCP 请求被拒绝为 **503 `EXECUTION_RUNTIME_RELOADING`**（8 次采样中 2 次，p95 1,579ms）。
- 这是「写窗阻塞数据面」的同族问题（HWS-01 展示读窗、HWS-03 admission pause 的同源面）；SC-07 要求零 503，故本用例判 **FAIL**。
- `ktx-daemon` 为受控重启（非崩溃、非 OOM），写路径回执完整。

## GAP

- 环境为**单进程可写栈**（split 只读栈无法执行写 API）；split＋WAL 下的同形复验待正式候选。
- 批量规模 2,800 表（案例区间 2,000–5,000 内）。
- 本跑次通过临时 Agent Token 驱动（跑后已撤销）；正式候选仍需第 4 次镜像重建。
