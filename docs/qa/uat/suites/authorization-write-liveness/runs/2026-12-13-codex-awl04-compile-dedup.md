# 2026-12-13 AWL-04 编译去重与切片（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-04 并发编译 PASS；切片级 instrumentation 缺失** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；覆盖层 `rss-waiver`（928／1024） |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl04-compile-dedup.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl04-compile-dedup.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl04/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl04/report.json) |

## 结论

**PASS WITH GAP**：5 个并发相同 `preview-row-policy` 请求全部 **200**，5/5 成交；`compileRole` 共 **23** 次、`compileMs` 最大 **1,173ms**、服务端 `eventLoopP99Ms` 稳定 **190ms**；`OOMKilled=false`、`RestartCount=0`。切片预算常量为 `COMPILE_SLICE_MAX_MS=100`，但当前日志只有总 `compileMs` 与 `eventLoopP99Ms`，没有逐切片 `elapsedMs`，无法直接证明「单切片 ≤100ms」。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 5 个并发 preview | **5/5 200** | PASS |
| wall time | 3,541ms（p50 3,266ms／max 3,540ms） | — |
| `compileRole` 次数 | **23** | 记录 |
| `compileMs` 最大 | **1,173ms** | 记录 |
| `eventLoopP99Ms` | **190ms** | 略超 100ms 预算 |
| `OOMKilled` | **false** | PASS |
| `RestartCount` | 0 | PASS |
| 宽角色可保存 | HWS-01 已证 | PASS |

## GAP

- 缺少逐切片 `elapsedMs` instrumentation；无法区分「单切片超 100ms」与「多切片叠加」。
- 未按「内部 selector／源扫描／主体合并」三阶段分别计时。
- 未做多轮对照辨别 GC 波动。
- 未验证「可归因候选预算超限时回收且无受理」。
