# DIAG-C20 — HWS-04 阶梯在 C20 失败

| 元数据 | 内容 |
|---|---|
| 文档名称 | DIAG-C20 HWS-04 C20 失败分流 |
| 文档类型 | Other |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent（主代理，承接 [X1](59325125-17c9-4737-b890-0dc437c59569) 报告） |
| 适用范围 | REQ-0213 快赢路径 QW-1；仅 harness／口径，不改产品代码 |

## 结论

**主因：harness 客户端 `AbortSignal.timeout(30_000)` 裁掉了并发排队长尾，不是数据面 502/503/504。**

| 观察 | 证据 |
|---|---|
| 两档 `dataPlane5xx=0` | `hws04-hph06-4c4g-a1.json` / `…4c8g-a1.json` |
| 失败形态以 `lucy_query` `TimeoutError` 为主 | 4C/8Gi `errorBreakdown`: 45× `lucy_query\|neterr\|\|TimeoutError` |
| C20 P95≈24–25s、P99≈29s | 紧贴 30s 客户端截止 |
| 单 Token 串行 30/30 | 合法主路径未伤 |
| 4C/4Gi ≈ 4C/8Gi | 非 CPU/内存档位问题；容器 CPU ~1%、RSS ~0.5 GiB |
| 上游串行迹象 | X1 日志：`sl_query` 同 session 约 1.5 s 一次一个（观察，非产品根因确认） |
| 少量 `KTX upstream unavailable` | 4C/8Gi wrong=3；非 5xx |

## 与合同硬判据对齐

HWS-04／HPH-06 硬门槛：数据面 `502/503/504=0`；故障窗有效吞吐保有率 ≥90%。  
原 harness 把 `netErrors>0`／`wrong>0` 当作阶梯失败且**不进入故障窗**，导致保有率无法取证——这是脚本过严，不是 Spec 要求「30s 内必须返回」。

## 处置（快赢已批准）

1. harness only：`mcpPost` 超时 **30s → 120s**（`run-hws04-hph06.mjs`）。
2. **只重跑 4C/4Gi**（8Gi 仅在 4C/4Gi 仍无通过阶时再上）。
3. 仍不改产品代码；若 120s 后仍无通过阶或保有率 <90%，再出产品侧 blocker，不假装 PASS。
4. 通过后接 HWS-05（快赢 QW-2）。

## 追加（X1，a2 复跑：4C/4Gi，timeout 120 s）

结果文件：`hws04-hph06-4c4g-a2.json`；sentinel：`sentinel-hws04-hph06-4c4g-a2*`；a1 原件未动。镜像 `sha256:09937de4…`，gitSha `0dd5bb6a`；load 起 6.29 / 最大 6.75（非 VOID，第 1 次尝试）。

| 项 | a1（30 s 超时） | a2（120 s 超时） |
|---|---|---|
| netErrors（客户端超时） | 42 | **0** |
| wrong | 6 | **16**（全为 `lucy_query` → `KTX upstream unavailable`，HTTP 200 JSON-RPC 错误） |
| dataPlane5xx | 0 | 0 |
| laneBusyRetryable | 0 | 0 |
| correct / calls | 188/236 | 235/251（93.63%） |
| P50 / P95 / P99 ms | 2377 / 23753 / 29145 | 2835 / 39951 / 51062 |
| 吞吐 /s | 1.31 | 1.72 |
| passed（harness 判据） | false | **false**（wrong>0） |
| 故障窗 / retentionPct | 未执行 | **未执行 / null** |
| 单 Token 30 次串行 | 30/30 | 30/30 |
| sentinel | PASS exit 0 | PASS exit 0 |
| OOM / RestartCount Δ | false / 0 | false / 0 |

**结论：harness 超时修复只消除了客户端超时（netErrors 42→0），但暴露出产品侧/上游真实错误，C20 仍不过。**

证据（容器内 `audit.sqlite` `access_log`，a2 起跑后窗口，只读）：

- `lucy_query` 共 90 行审计；其中 **16 行 `outcome=error`，`error_detail=upstream_unavailable:read ECONNRESET`，`error_category=upstream_failed`**，均耗时 avg 11.2 s / max 18.5 s —— 与 harness 的 16 个 wrong 数量一致。
- 即代理到 KTX 上游的 socket 在并发 `lucy_query` 下被对端 `ECONNRESET`，代理把它包装成 HTTP 200 + JSON-RPC `KTX upstream unavailable`（`mcp-proxy.ts` ~9400）。
- 前序窗口里另有 127 条 `upstream_unavailable:aborted`（≈30 s 客户端中止，属 a1/诊断运行的 30 s 超时产物）。
- 准入分道 `UPSTREAM_LANE_CAPS` 是**按 token**限额（query running=2 queue=4 waitMs=5000）；本负载每个 Token 只有 1 个在途请求，分道永不触发，所以 `laneBusyRetryable=0`；跨 Token 总并发没有限流，直接压到单一 KTX 上游，上游串行处理（~1.5–3 s/次）并偶发重置连接。
- 非 5xx、非 token/session 问题（`initialize`/`catalog`/`read_source` 基本全成功）、非主机负载（load ≤ 6.75）、非 CPU/内存（RSS ≈ 490 MiB）。

分类：**产品侧（SC-06 上游准入：跨 Token 总并发无上限 + 上游 KTX 连接重置）+ 上游容量**，不是 harness 单独可修。按指令：**不改产品代码，不跑 4C/8Gi，不进 HWS-05，停止并报阻塞。**

可选后续（需委托人决定，未执行）：(1) 把 `ECONNRESET`→`KTX upstream unavailable`（HTTP 200）按 Spec 口径视为"可接受降级"并改 harness 判据只对 5xx/错误答案计失败；(2) 产品侧加跨 Token 的 `lucy_query` 全局并发上限或对 ECONNRESET 的可重试 busy 语义；(3) 降低 harness 档位（如 C10/C15）求出"最高达标档"。

环境异常记录：12:25 前后 `~/.docker/config.json` 的 `currentContext` 被外部改为 `orbstack`（空环境），本 runner 未改动；X1 仅用 `DOCKER_CONTEXT=desktop-linux` 环境变量访问原栈，栈完好。

## 主代理裁定（快赢续跑，2026-12-08）

委托人已批准快赢路径；**不选 (2) 产品改码**（会拖出快赢）。在 (1) 与 (3) 之间选 **(3) 摸高**：harness 阶梯改为 `C10→C15→C20→C35→C50`，在 4C/4Gi 求出最高 `wrong=0 && netErrors=0 && 5xx=0` 档并跑故障窗取 `retentionPct`。C20 若仍因 `ECONNRESET` 不过，整套以 **PASS WITH FINDINGS** 记跨 Token 上游重置／无全局 query 上限（SC-06 缺口），不假装 C50 已达标。Docker context 已由主代理切回 `desktop-linux`。

## 追加（X1，a3/a4：4C/4Gi，STEPS=[10,15,20,35,50]，timeout 120 s）

- `a3`（`hws04-hph06-4c4g-a3.json`）：主机 load1 最大 **14.04 → VOID**（起始 6.58 达标，运行中被外部负载冲高）。留档不作判定；C10 当时 wrong=2。
- `a4`（`hws04-hph06-4c4g-a4.json`，a3 的 VOID 重试 1；sentinel `*-a4*`）：load 起 6.86 / 最大 8.18，非 VOID。

**a4 结果：C10 即未通过**（harness 步骤判据 wrong=0 且 netErrors=0）。

| C10 | 数值 |
|---|---|
| calls / correct | 194 / 189（97.4%） |
| wrong | 5：`lucy_query` 2 + `lucy_read_source` 3，均 HTTP 200 + `KTX upstream unavailable` |
| netErrors / 5xx / laneBusy | 0 / 0 / 0 |
| P50 / P95 / P99 ms | 2719 / 20395 / 24917 |
| 吞吐 /s | 1.53 |
| 单 Token 30 次串行 | 30/30 |
| sentinel / OOM / Restart | PASS exit 0 / false / 0 |
| 故障窗、retentionPct | 未执行 / null（无通过阶） |

审计取证（`audit.sqlite` `access_log`，a4 窗口）：5 行全是 `upstream_unavailable:read ECONNRESET`（`upstream_failed`），`lucy_query` ×2、`lucy_read_source` ×3，耗时集中在 **约 7 s（6.8–7.3 s）**。a2 的 16 次 ECONNRESET 平均 11 s、最大 18 s。即：**降到 C10 并发仍然会有 KTX 上游连接被重置**，不是并发过高专属；失败率 ≈ 2–6%，随并发上升（C10 ≈2.6% → C20 ≈6%）。

按指令（C10 干净失败 → STOP）：未跑故障窗、4C/8Gi、HWS-05，未改产品代码。HPH-06 目前**无法合同可判**：`dataPlane5xx=0`、单 Token 100%、sentinel 绿均成立，但没有通过阶，故障窗保有率无数据；不得以 sentinel 绿冒充 PASS。

遗留判断供主代理裁定：失败全部是代理→KTX 的 `ECONNRESET`（HTTP 200 JSON-RPC 错误，非 5xx）。若要继续，唯一不改产品的路径是改判据口径（选项 1，已被否决）或另立产品侧缺陷（KTX 上游连接复位/客户端未重试）。

## 委托人裁定 A（2026-12-08）

改判据续跑：阶梯／故障窗**只**把数据面 `502/503/504`、错误事实（缺 `10000` 等）、客户端 `neterr` 当步骤失败；`KTX upstream unavailable`／`ECONNRESET` 归类为 `upstreamDegraded`（FINDING），不挡爬阶与故障窗。收口时 HPH-06 = **PASS WITH FINDINGS**（跨 Token 上游重置／无全局 query 上限仍记缺口）。harness 已改；下一跑次 `4c4g-a5`。

## 追加（X1，fork A：a5 崩溃 / a6 有效，4C/4Gi，STEPS=[10,15,20,35,50]，timeout 120 s）

- `a5`：跑到故障窗时 harness 崩溃（`docker exec … kill` 失败：镜像无 `kill` 可执行文件，退出码 127；未执行 kill，控制面未受损；未写出结果 JSON；残留 `sentinel-*-a5.jsonl`、`load-*-a5.tsv`、`run-*-a5.log`）。load 最大 7.85，非 VOID。
- harness 修复（仅脚本）：kill 改为 `docker exec … sh -c "kill -9 <pid>"`（sh 内建 kill）；每步后写 `<out>.partial`。
- `a6`（`hws04-hph06-4c4g-a6.json`；sentinel `*-a6*`）：load 起 6.31 / 最大 9.06，非 VOID。

| 步 | calls | ok | wrong | netErr | upstreamDegraded | 5xx | P50/P95/P99 ms | 吞吐/s | passed |
|---|---|---|---|---|---|---|---|---|---|
| C10 | 199 | 193 | 0 | 0 | 6 | 0 | 2806/21569/29755 | 1.46 | ✔ |
| C15 | 186 | 183 | 0 | 0 | 3 | 0 | 6065/31038/40659 | 1.40 | ✔ |
| C20 | 230 | 226 | 0 | 0 | 4 | 0 | 5675/38555/45190 | 1.68 | ✔ |
| C35 | 261 | 257 | **3** | 0 | 1 | 0 | 3120/60729/66324 | 1.69 | ✘（`lucy_query` 200 + 通用 error ×3） |
| 故障窗@C20 | 242 | 226 | 0 | 0 | 16 | 0 | 5016/32020 | 1.73 | retentionPct **102.98**（基线 1.68/s） |

- `highestPassingStep=C20`；`dataPlane5xx=0`（全程）；单 Token 30/30；kill 一次：pid 5405→6997，恢复 5.87 s；故障窗期间控制面压测 290 次 preview + 420 次 agents 列表（200×608；status 0×102 为 kill 期间连接失败，属控制面）；OOM=false，容器 RestartCount Δ0；峰值树 RSS 655.2 MiB。
- **哨兵 gate = FAIL（exit 1）**，9 条违规，逐条归因：
  1. `04:53:43`/`04:53:46` http_availability + `04:53:48` unexpected_restart（uptime 475→4 s）：**非本测试注入**。supervisor 日志：`RSS REPLACE lucy-control-plane: tree RSS 656 MiB >= 640 MiB`（软门控自愈，T2b/SC-12 设计行为），发生在 C35 高并发时，约 4–5 s 控制面不可用；与 C35 的 3 个 wrong 时间窗吻合（推测，未逐条对时）。
  2. `04:56:02`–`04:56:08`：login_availability + http_availability + unexpected_restart（138→4 s）：**HWS-04 规定的那一次强杀**，预期内。
  3. `event_loop_p99` 连续 3 轮 > 250 ms（264 ms @04:55:56、270 ms @04:56:14；maxObservedP99 305.7 ms，连续超限最长 56 轮）：均落在故障窗控制面压测期间。
- 判定：合同数字项（5xx=0、保有率 ≥90%、单 Token=1、OOM=0）均达标，**但按"sentinel exit 0"口径 a6 未过**。未跑 4C/8Gi、未跑 HWS-05，等主代理裁定是否对"预期内强杀引起的哨兵违规"豁免，以及 C35 的 RSS REPLACE 自愈 + `event_loop_p99` 是否记 FINDING（建议：RSS REPLACE 是 4Gi 档下 C35 的上限信号，最高达标档 C20 本身无该事件——C20 前三步均无哨兵违规；哨兵 summary 的首条违规时间为 04:53:43Z，即 C35 阶内；jsonl 里的 `status_degraded` 标记为非违规计数 degradedTicks=224）。

## 主代理裁定（延续 A，2026-12-08）

HPH-06／a6 记 **PASS WITH FINDINGS**：

| 项 | 处理 |
|---|---|
| 合同硬数字 | `highestPassingStep=C20`，`retentionPct=102.98≥90`，`dataPlane5xx=0`，单 Token 30/30，OOM=0 → **过** |
| 故障窗强杀导致的 sentinel 违规 | **豁免**（用例规定注入，不得反证失败） |
| C35 RSS REPLACE（656≥640） | **FINDING**（最高达标档停在 C20；C35 本已因 wrong 未过阶） |
| 故障窗期 event_loop_p99 超限 | **FINDING**（控制面压测窗） |
| `upstreamDegraded` 计数 | **FINDING**（叉口 A 已定） |

不重跑 a6。**放行 HWS-05**（2C/4Gi，既有负载门）。
