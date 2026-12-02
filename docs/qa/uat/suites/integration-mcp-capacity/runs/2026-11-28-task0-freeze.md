# Task 0 冻结表 — UAT-SUITE-INTEGRATION-MCP-CAP

| 项 | 值 | 冻结人／日期 |
|---|---|---|
| 硬件档 | Docker demo 默认（本机 Apple Silicon；compose lucy ≈ 2C2Gi 对齐档） | xingchen／2026-11-28（开发授权后 Task 0） |
| Auth HEAD | `38ad1c19fe92883082d802cd02d77751744d3666` | 同左 |
| T2 主并发 | **10** | 同左 |
| T2 加压档 | **20** | 同左 |
| T1 success／p95 | 开跑前由 UAT-IMC-R0／IMC-08 实测回填；OQ-A3 公式预注册如下 | 同左 |
| OQ-A3 成功率下限 | `max(95%, T1_success−2pp)`（T1 未测前按 **95%** 下限执行） | 同左 |
| OQ-A3 p95 上限 | `≤ 1.5 × T1_p95`（同硬件档；T1 回填后锁定） | 同左 |
| global／R／borrowMax | **48／36／12**（REQ-0122 D2 + OQ-R r4 初始假设；UAT 后可只收紧不放宽对外宣称） | 同左 |
| CANCEL_HOLD_MS | **5000**（REQ-0122 D5 默认） | 同左 |
| 最坏名额回收时延（含 hold） | **hold + 5s = 10s**（T4 等待下限） | 同左 |
| per-response／globalBudget | **64 MiB／400 MiB**（`67108864`／`419430400`；下界≈8×50MiB） | 同左 |
| sentinel p99ThresholdMs | **250** | 同左 |
| sentinel p99Consecutive | **3** | 同左 |
| sentinel maxEventLoopMs | **1000** | 同左 |
| T2 采样窗／时长 | sentinel 默认采样；主压 **≥60s** | 同左 |

## 上游出口普查（grep 模式集）

模式：`readUpstreamBody|pipeResponse|\.pipe\(|text/event-stream|passthroughBodyHeaders|handleSkillsPassthrough|handlePassthrough`

| 出口 | disposition |
|---|---|
| `readUpstreamBody`（握手／`forwardToKtxWithSession`／initialize／tools 缓冲） | **挂闸** → `UpstreamBodyBudget.readLimited` |
| `pipeResponse`（非缓冲 RPC／passthrough／skills passthrough） | **限量改造** → meter Transform；禁止无界 pipe 合规 |
| SSE `text/event-stream` 解码路径 | 仍先经 `readUpstreamBody`／缓冲闸；无额外裸 `.pipe(` 上游体直写 |
| 入站 `MAX_BODY_BYTES` | **书面豁免**（正交；只管入站请求） |

正式跑次（UAT-IMC-06）对本树重跑同一模式集，diff 须空或仅允许注释／调用签名增量且 disposition 不变。
