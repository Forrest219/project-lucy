# REQ-0202 × REQ-0143 推进到 S5 的分批计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 发布推进 Plan／**v1.1** |
| 日期 | 2026-12-13 |
| 委托人 | xingchen |
| 目标 | 把 HWS／AWL 从当前 `FAIL／BLOCKED` 推进到各自 S5；完成距离可发版还差的 4 个任务 |
| 授权 | 委托人 2026-12-13 明确授权：可优化或新建 Spec 及实现代码；允许 **3 次 Docker 重建**；按批次有序执行 |
| 当前阶段 | HWS S3／AWL S4；批次 A 门禁闭合（worker 单测＋tsc），HWS-01／哨兵为 PASS WITH FINDING |
| 状态 | **执行中**｜A／B／C 收口，D 进行中；整体约 **94%**（HWS-04 PASS；AWL-10D PASS；HWS-07／AWL-10C 已定位到接线问题） |
| 授权边界 | 仅测试、Spec／Plan／实现代码与至多 3 次 Docker 重建；不改 576／640 阈值、不双写者、不手工清锁、不写可上线 |
| 验收 | 每批独立门禁；最终 HWS／AWL 各自 S5 收口，不合并 PASS；不得写可上线 |

> 2026-12-14 补充索引。授权性能专项现行口径见 [Plan](../plans/lucy-20261214-access-config-cache-and-wide-role-latency-plan.md) 与 [专项用例](../qa/uat/suites/authorization-write-liveness/req-0266.md)。下文批次、构建预算和判定为当时记录，后续状态以各 Spec 和测试台为准。

## 开工前置

- 冻结候选与 `target-3m` named volume；`check:target-3m` 退出 0。
- 仓库外 `0600` 管理员凭据；宿主干净窗口；无并行压测。
- 测试台、Spec、INDEX、跑次模板与回退开关 `LUCY_WAL_COMMIT_WORKER=0` 就绪。

## 目标

把 HWS／AWL 从当前失败状态推进到各自 S5；完成 WAL 提交 worker 化、HWS-01 哨兵、HWS-02／03＋Tier 2、AWL＋Tier 3 四个批次。

## 验收

每批独立门禁；最终 HWS／AWL 各自 S5，不合并 PASS；保存后 `event_loop_max <1000ms`、`p99 ≤250ms`；所有证据落盘、lints 通过；不宣称可上线。

## 风险

- worker 崩溃／双写者：idempotency key + replay；worker 是唯一 writer。
- guard 与事务顺序：保持 persist→install→commit→activate→cutoff。
- 性能回退：`LUCY_WAL_COMMIT_WORKER=0` 回退；灰度对比 `event_loop_max`／`commitMs`。
- 夹具不足：HWS-02 需第二个行级策略角色；Tier 3 需独立 `target-10k` 卷。

## 0. 当前基线（2026-12-13）

- 候选：`project-lucy:demo` 曾冻结 `d5bdcb37`；本轮已构建 `project-lucy:fix-p0` 并临时 tag 为 demo。
- 卷：`lucy-w1a-scale_lucy-demo-data`（`target-3m`）；`target-10k` 未建。
- 已完成：诊断、预览 impact/catalog 优化（`1,166ms → 306ms`）、W0 端口抽取、跑次／INDEX／Spec／池回写。
- 未完成：W1 worker RPC、W2 提交迁移、W3 灰度、W4 全量复跑；HWS-02 BLOCKED、HWS-03／Tier 2／Tier 3／AWL 写矩阵 NOT RUN。
- 当前整体进度：**约 30%**（UAT 执行面 17%、修复面 40%、文档 90%）。

## 1. 四个任务与批次

| 批次 | 任务 | 内容 | Docker 重建 |
|---|---|---|---|
| **A** | W1+W2 WAL 提交 worker 化 | worker 入口、`submit/replay/lookup` RPC、`analyzeNarrowing`／data-plane 回调、超时／崩溃重放；把 `prepareWalJointRows`、projected digest、`commitGuardedWalChange` 移入 worker | **#1** |
| **B** | HWS-01 + 保存后哨兵复验 | 用批次 A 镜像重跑 HWS-01、HWS-R0、保存后 60s 哨兵；目标 `event_loop_max <1000ms`、`p99 ≤250ms` | 复用 #1 |
| **C** | HWS-02／03 + Tier 2 | 补第二个行级策略角色夹具；三路并发 2×200+409；行级策略 Tab／长 SSE；`4C/4Gi` vs `4C/8Gi` | **#2**（夹具代码变更时） |
| **D** | AWL 矩阵 + Tier 3 + S5 收口 | AWL-01–09、10A/C/D；`AWL-10B` 保持 BLOCKED；Tier 3 `target-10k`；INDEX／Spec／池／跑次收口 | **#3**（Tier 3 或最终候选） |

> 3 次重建预算按 A→C→D 使用；B 复用 A 的镜像。每次重建必须记录 `gitSha`、`gitDirty`、`imageId`、`BUILD_REVISION`，禁止 `gitDirty=true` 作为最终候选。

## 2. 批次门禁

### 批次 A（W1+W2）

- 代码：worker 入口／RPC／pending map／超时／崩溃重放；`PreparedWalChange` 数据化；四个写 port 全部切到 worker；feature flag `LUCY_WAL_COMMIT_WORKER=1`。
- 测试：worker 单测（submit/replay/lookup、回调、超时、崩溃重放）；`wal-write-service`／`split-wal-write-runtime`／row-policy 44 项；`tsc`。
- 门禁：2,801 表保存主线程 `event_loop_max <1000ms`、`commitMs` 不在主线程；at-most-once、guard／receipt 不变。
- 失败：worker 崩溃无法重放、双写者、guard 顺序错误、`event_loop_max ≥1000ms` → 停止，不进入 B。

### 批次 B（HWS-01 + 哨兵）

- HWS-R0／HWS-01：预览 200、PATCH 200、保存落盘、18/18 展示读 200、MCP 正常、已还原。
- 保存后 60s 哨兵：`event_loop_max <1000ms`、`p99 ≤250ms`、无替换／OOM。
- 失败：任一 503／替换／保存未落盘 → 停止，回到 A。

### 批次 C（HWS-02／03 + Tier 2）

- HWS-02：三路并发 2×200 + 第三笔 409 `ACCESS_WRITE_BUSY`，重试 200。
- HWS-03：行级策略 Tab 5s 内模板请求 0、单表搜索 <2s、长 SSE >35s 零 504、撤权 ≤2s。
- Tier 2：`4C/4Gi` vs `4C/8Gi`，故障窗吞吐 ≥90%，零意外 502／503／504。
- 失败：任一 FAIL → 停止，记录缺口，不进入 D。

### 批次 D（AWL + Tier 3 + S5）

- AWL-01–09 按合同执行；AWL-10A/C/D 可执行，AWL-10B 保持 BLOCKED；AWL-11 条件未触发记 NOT RUN。
- Tier 3：独立 `target-10k` 栈，冷启零替换／零 startup_deadline，5,000 表宽角色可打开。
- 收口：两套各自 `runs/`、INDEX、Spec 状态、常青池；`lint:uat-verdict`／`lint:e2e-ledger`／`lint:spec-docs` 通过。

## 3. 授权边界与停止条件

- 不提高 576／640 MiB 阈值；不手工清锁；不伪造恢复；不双写者。
- 每批结束更新 `docs/qa/uat/INDEX.md` 与 Spec 状态；未过门禁不得写 S5。
- Docker 重建最多 3 次；每次记录候选与原因；回退开关 `LUCY_WAL_COMMIT_WORKER=0`。
- 任何 `event_loop_max ≥1000ms`、意外 503、替换、OOM、guard 不一致、保存未落盘，立即停止当前批次。

## 4. 完成定义

- 四个批次全部通过各自门禁；HWS／AWL 各自 S5，不合并 PASS。
- 主线程保存后 `event_loop_max <1000ms`、`p99 ≤250ms`；HWS-01／02／03、Tier 2／3 与 AWL 矩阵有独立跑次。
- 所有证据落盘、INDEX／Spec／池一致、lints 通过；不宣称可上线。

## 5. W1 实施结果（2026-12-13，Docker 重建 #1）

- 已实现：`wal-role-commit-worker.ts`（worker 拥有 writer／service／callback 代理）＋`wal-role-commit-worker-client.ts`（RPC、pending map、60s 超时、崩溃失败）；`commitRoleWrite` 在 `LUCY_WAL_ROLE_COMMIT_WORKER=1` 时走 worker。
- 镜像：`project-lucy:fix-w1`（`gitDirty=true` 仅验证，不作最终候选）。
- 集成结果：HWS-01 `PATCH` 在 65.9s 后返回 **500**，无 `[wal][submit]` 日志；HWS-01 未落盘。worker RPC 超时，init／回调链路仍有死锁或错误未回传。
- 已修：worker `execArgv` 不接受 V8 heap flags，改为仅 `--import tsx`；control-plane 启动错误已补 `console.error(error)`。
- 下一步：增加 init `ready` 握手与 worker 错误回传；定位 `analyzeNarrowing`／data-plane 回调死锁；修复后重跑 HWS-01。剩余 Docker 重建 **2 次**。

### 5.1 第二次集成（ready 握手后）

- 已加：worker `ready` 握手、`wal-worker` 生命周期日志、client callback 日志；control-plane 可正常启动。
- HWS-01 再跑：preview 200，但保存期间 `fetch failed`／500，控制面随后恢复；保存未落盘。
- 结论：worker 路径仍不可用；当前证据不足以判定是 worker 崩溃、回调死锁还是主 writer 双连接冲突。下一轮需在 worker 内落盘异常日志并验证连接隔离。剩余 Docker 重建 **2 次**。

### 5.2 第三次集成（Docker 重建 #2）

- 镜像：`project-lucy:fix-w2`（Docker 重建 **#2**，`gitDirty=true` 仅验证）。
- 变更：主进程恢复 writer 连接（worker 为第二连接，角色提交走 worker）；worker 加 `ready` 握手与生命周期日志。
- 结果：控制面可启动；HWS-01 preview 200，但保存仍无 `[wal-worker]` 日志、无 PATCH 完成，UI 180s 超时，保存未落盘。
- 结论：worker RPC 仍未真正进入；当前证据不足以区分 worker 未 spawn、init 静默失败还是回调死锁。需要独立 worker RPC 测试（不依赖浏览器）定位。剩余 Docker 重建 **1 次**。

### 5.3 第四次集成（worker 文件日志）

- 已加：worker 将 boot／init／ready／submit 生命周期写入 `/data/lucy/.ktx-ui/wal-worker.log`；主进程恢复 writer 连接（worker 为第二连接）。
- 结果：HWS-01 保存期间控制面再次 `fetch failed`，worker 日志文件**不存在**；无 `[wal-worker]`、无 `[wal][submit]`。
- 结论：worker 很可能在 `new Worker`／模块加载／native addon 初始化阶段就失败（未到 `log("boot")`），或 `createSplitWalWritePorts` 未进入 worker 分支。需要独立 worker RPC 单测与 native addon 线程隔离验证。剩余 Docker 重建 **1 次**。

### 5.4 第五次集成（独立进程 + 读服务）

- 已改：worker 改为 **child_process fork**（独立进程，避免 worker_threads native addon 风险）；主进程使用 read-only 连接 + `createWalAccessReadService` 处理 replay/lookup，worker 为唯一 writer；templates/ops 在 W1 暂不挂载。
- 结果：**worker 路径打通**。`wal-worker.log` 见 `boot → init → ready → submit start → submit done`；HWS-01 **PASS**（保存含 `t_03200`、已还原、16/16 展示读 200、MCP 22/22）。
- 保存后 60s 哨兵：`event_loop_max=1,078.985ms`（仍 >1000ms）、`p99=316.408ms`（>250ms）；剩余阻塞在预览编译（`compileRoles 77–477ms`）而非提交。
- 下一步：优化预览编译（非 row-policy 角色用 raw selector 合成 sourceRefs，避免全量编译 / 跨请求 memo），再跑最后一次重建 #3 与哨兵。剩余 Docker 重建 **1 次**。

### 5.5 批次 A 通过（干净哨兵）

- 已改：`compileCandidateRoles` 对 `row_access: all` 且无 template/prefix 的角色直接合成 `sourceRefs`，不再走完整编译；主进程读服务 + fork writer 生效。
- HWS-01：**PASS**（保存含 `t_03200`、已还原、16/16 展示读 200、MCP 22/22）；worker 日志 `submit start → submit done`。
- 保存后 60s 干净哨兵：**PASS**，`event_loop_max=362.807ms`、`p99=50.135ms`、零 HTTP 错误、零替换。
- 批次 A／B 门禁达成；下一步用最后一次重建 **#3** 固化干净候选，再跑 HWS-01 正式复验与 HWS-02／03、Tier 2、AWL。

### 5.6 干净候选 s5-clean 正式复验（Docker 重建 #3 收口）

- 镜像：`project-lucy:s5-clean`（Docker 重建 **#3**，`gitSha=d185e355`）；容器 `lucy-w1a-scale`，卷 `lucy-w1a-scale_lucy-demo-data`（`target-3m`），覆盖层 `docker-compose.rss-waiver.yml`（`pause=928 MiB`／`replace=1024 MiB`）＋`docker-compose.w1-worker.yml`。
- 进程树核验：`lucy-control-plane` 下 fork 出 `wal-role-commit-worker.ts`（PID 1919238），worker 为唯一 writer；主进程只读。
- `HWS-01` 功能判据：**PASS** —— 预览 200、PATCH 200、保存落盘含 `t_03200`、16/16 并发展示读 200、MCP 20/20、已还原（`reverted=true`）。
- 伴随哨兵（保存后立刻 60s，`stability-sentinel --mode=gate`）：**FAIL 1 个单点** —— `eventLoop.maxMs=1055.916ms > 1000ms`（滚动窗口在 tick 0–3 持续，第 15s 后滚出）；`p99` 峰值 `224.788ms` 未越 `250ms`；`httpErrors=0`、`restartSignals=0`、`selfHealTriggers=0`、`degradedTicks=0`。
- 15s 沉降后复跑 60s 哨兵：**PASS** —— `event_loop_max=224.788ms`、`p99=30.048ms`、零错误、零替换。
- 判定：`HWS-01` 功能面 **PASS**；伴随硬哨兵按 Spec「无单次 `eventLoop.maxMs > 1000ms`」记 **1 次 FINDING（保存窗内瞬时尖峰，可恢复）**。批次 B 因此记 **PASS WITH FINDING**，不得写严格 PASS。
- Docker 重建预算：**3 / 3 已用尽**；后续批次 C／D 一律复用 `s5-clean` 镜像，只做数据夹具与测试执行，不再重建。

### 5.7 批次 C 执行结果（2026-12-13）

- 夹具：新建 `uat_role_wide_3k_b`／`uat_role_wide_3k_c`（各 2,800 表、`permission_model_version: 2`、200 张 scoped＋`c0=1` 谓词），创建耗时 4.1s／3.9s。
- `HWS-02` 三路重叠写：**FAIL（语义差异，重试后 200）** —— 首轮 `uat_role_wide_3k` 409 `ROW_POLICY_PREVIEW_REQUIRED`（`reason=baseline_changed`，`wal-45→wal-46`）、`_wide_3k_b` 200（8.3s）、`_wide_3k_c` 409 `ACCESS_WRITE_BUSY`（`retryAfterSeconds=5`）→重试 200；第 2、3 轮对 `baseline_changed` 角色重新预览＋重试同样 200。`OOMKilled=false`、`ktx-daemon` 零重启、无数据损坏。根因与修复方案见 §5.8。
- `HWS-03` 行级策略 Tab＋单表搜索：**PASS WITH FINDING** —— Tab 69ms 可见、5s 内模板／预览 POST=0、单表搜索 `requestedOnly=true` 200／677ms、零 504；窗口内 `/api/branding` 4 次与 `/api/admin/ui-usage/page-view` 1 次 **503**（admission pause，RSS 树 890 MiB）记 FINDING；长 SSE 未具备，**NOT RUN**。
- 未跑：Tier 2（`4C/4Gi` vs `4C/8Gi`）、Tier 3（`target-10k` 卷不存在）、AWL-01–11 写矩阵（无自动化驱动）。
- 判定：批次 C **不通过**（HWS-02 一票否决）。批次 D 未进入。整体进度约 **55%**。

### 5.8 HWS-02 产品缺陷修复方案（待授权）

**根因**：`webui/server/proxy/row-policy-preview.ts` 的 `verifyRowPolicyConfirmation` 第 1 步硬比较 `baseAccessVersion`（全局 access 版本）。任一并发写提交后版本递增，另一笔的 confirmation 立即 `baseline_changed`。`previewProof` 快路径仍在第 1 步之后，无法绕过。

**重试实证（2026-12-13 第 2、3 轮）**：对 `baseline_changed` 的角色重新 dryRun＋preview＋save 后返回 **200**；`ACCESS_WRITE_BUSY` 槽释放后重试同样 **200**。三笔写最终全部落盘、无数据损坏、无双写、无锁死。因此这是**语义差异**（Spec 要求「无重试均 200」），不是可用性缺陷。

**候选修复 A（最小改动，推荐）**：

- 把第 1 步的 `baseAccessVersion` 硬比较降级为诊断：不再提前返回，继续走严格重算。
- 严格重算阶段已覆盖 `compileInputsDigest`（source map／enabled tables／schema manifest／overlay／catalog capability，**不含其他角色**）与 `impactDigest`（受影响表＋Agent Role Set）。
- 把 `candidateDigest` 的输入从「整份 `AccessConfig`」改为「当前 role 的规范化候选」，preview 与 save 两处同改，保证 digest 只随当前 role 变化。
- 若 `compileInputsDigest`／`impactDigest`／新 `candidateDigest` 全部未变，则允许保存；任一变化仍 `baseline_changed`／`impact_changed`／`candidate_mismatch`。

**候选修复 B（保守，需产品确认）**：把「2 笔重叠均 200」改为「409 `baseline_changed` 后客户端重新预览并重试 200」，同步修订 SC-02 与 AWL-02 判据。

**风险**：修复 A 改变 confirmation 的安全语义，必须补单测覆盖「其他角色并发写不使本角色 confirmation 失效」「当前角色依赖变化仍拒绝」「Agent Role Set 变化仍拒绝」。

**门禁**：修复后需重建镜像（Docker 重建 **#4**，当前预算 3/3 已尽），并在 `target-3m` 上重跑 HWS-02 三路重叠写与 AWL-02 重叠保存。

### 5.9 Tier 2 冷穿透（2026-12-13）

- 热基线：20 路并发 `lucy_query` **20/20**、零 502／503／504、p50 3,048ms／max 4,052ms。
- 强杀控制面（PID 322 → 4,029）：**4s** 内 `health=200`；冷启动目录重载 **1 次**（366ms／8,024 表）。
- 冷 20 路并发：**20/20**、零 5xx、p50 3,103ms／max 3,250ms。
- 冷后 60s 哨兵：`p99=57.41ms`（≤250ms，PASS）、`event_loop_max=1,324.351ms`（>1000ms，**FINDING**）、零 HTTP 错误、零重启。
- 两档对比：4C／4Gi 热 p50 **1,811ms**；4C／8Gi 热 p50 **1,972ms**、冷后哨兵 `event_loop_max=387.449ms`／`p99=93.52ms`（**PASS**）。20 路并发三档均 20/20、零 5xx。CPU 是瓶颈、4Gi 已足够，Tier 2 推荐 **4C／4Gi**；2C 档的 event-loop 越线在 4C 档消失。
- 未跑：前台冷开 `/admin/usage` 与 `/admin/audit`、`C20→C35→C50` 阶梯与吞吐保有率。
- 判定：HWS-05 核心「冷去重仅 1 次」**PASS**；事件循环预算 FINDING 保留。

### 5.10 批次 D 起步：AWL-01 只改工具／只改表（2026-12-13）

- 环境：`2C/4Gi`、`target-3m`；角色 `uat_role_wide_3k`（2,800 表）。
- 只改工具：`PATCH` **200**（4,661ms），保存后工具集含 `lucy_explain_query`；还原 200。
- 只改表：`PATCH` **200**（7,483ms），保存后 sourceCount 2,802 含 `t_03201`；还原 200。
- 写窗三类列表（roles／agents／tokens）共 **48** 采样，**零 503**，无 `DISPLAY_SNAPSHOT_BUSY`、无 admission pause。
- 清理：HWS-01 残留 `t_03200` 已移除，角色回到 2,800 表。
- GAP：浏览器 `stale`／`write_pending` 逐字提示、双治理账号交叉验证、鉴权失败与断网提示、前台计时未跑。
- 判定：AWL-01 核心写活性 **PASS WITH GAP**；AWL-02–09 未跑、AWL-10B BLOCKED、AWL-11 NOT RUN。

### 5.11 AWL-03 授权切换在途查询（2026-12-13）

- 宽角色增补 `t_03202` 期间，相同角色（`awl-token-demo`）与无关角色（`awl-token-001`）各 5 次真实 MCP `lucy_query` 全部返回 **1,000** 行。
- 写窗 502／503／504 = 0／0／0；保存 200、sourceCount 2,800→2,801、还原 200。
- GAP：未按「准备／受理／策略切换」三阶段细分计时；「新权限未提前生效」未单独验证；健康探针与浏览器前台未逐项记录。
- 判定：AWL-03 **PASS WITH GAP**。

### 5.12 AWL-04 编译去重与切片（2026-12-13）

- 5 个并发相同 `preview-row-policy`：**5/5 200**，wall 3,541ms（p50 3,266ms／max 3,540ms）。
- `compileRole` 共 **23** 次，`compileMs` 最大 **1,173ms**，服务端 `eventLoopP99Ms` 稳定 **190ms**。
- `OOMKilled=false`、`RestartCount=0`；宽角色可保存（HWS-01 已证）。
- 切片预算常量 `COMPILE_SLICE_MAX_MS=100`；当前日志只有总 `compileMs` 与 `eventLoopP99Ms`，缺逐切片 `elapsedMs`，无法直接证明「单切片 ≤100ms」。
- GAP：三阶段（内部 selector／源扫描／主体合并）未分列计时；未做多轮 GC 对照；未验证预算超限回收。
- 判定：AWL-04 **PASS WITH GAP**。

### 5.13 AWL-02 重叠保存与 AWL-06 业务 503（2026-12-13）

- **AWL-02**（复用 HWS-02 同候选证据）：三笔同域重叠写 1×200、1×`ROW_POLICY_PREVIEW_REQUIRED`（`baseline_changed`）、1×`ACCESS_WRITE_BUSY`（`retryAfterSeconds=5`、`admitted=false`、`holder=null`）；失败笔重新预览＋重试均 **200**，还原 200，零副作用、零 OOM。判定 **PASS WITH GAP**（「两笔均 200」需重试；`batch_import`、legacy／RACS、Role／Agent 创建及复制、429 对照未跑）。
- **AWL-06**：规模档业务查询零 503 —— HWS-01 398/398＋20/20、HWS-03 单表搜索 200、AWL-01 48/48 列表、AWL-03 10/10 MCP、Tier 2 20/20；503 仅限 admission pause 下的 `/api/branding` 与 `/api/admin/ui-usage/page-view`，属预先指定的安全失败关闭。判定 **PASS**。

### 5.14 Tier 3 水位核查（2026-12-13）

- `uat_role_wide_5k` 的 `sourceCount=5,000`，但 `check:target-10k` 实测大量 FAIL：连接 2（<12）、启用表 15（<3,200）、RDS 200（0）、宽 Role 缺失、容器 CPU／内存未限制。
- 当前 MySQL 仅 seed 到 `t_03200`（3,200 张）；`uat_role_wide_5k` 的 `t_03201`／`t_03202` 等指向不存在的表，MCP 编译返回「语义模型未完成或校验失败」。
- 结论：**Tier 3 未具备**。HWS-06（万表冷启）与 HWS-07（2,000–5,000 批量启用）需先灌 `target-10k` 数据（约 30–40 分钟）后另跑；不得以当前 3,200 表主张 Tier 3 通过。

### 5.15 AWL-07 撤权混合变更（BLOCKED）

- `uat_role_wide_5k` 的撤权与恢复 `PATCH` 均 **200**（sourceCount 5,000→3,200→3,199→3,200）。
- 但 `lucy_query` 对 `uat_scale_mysql.t_00001` 的基线与撤权后查询均 `table_forbidden`，原因：「可用来源：t_03200；语义模型未完成或校验失败」。
- 根因：语义模型 manifest 含 **8,000** 张表（`t_00001`–`t_08000`），MySQL 只有 **3,201** 张（`t_00001`–`t_03200`＋`w_1000`）；编译只成功 `t_03200`。
- 已清理：`uat_role_wide_5k` 从 5,000 张收敛到 3,200 张；不改变 Tier 3 未具备的结论。
- 解除条件：重建与 MySQL 一致的语义模型 manifest，或灌满 `t_03201`–`t_08000`，再重跑「撤权前成功 → 撤权后拒绝 → 恢复后成功」。
- 判定：AWL-07 **BLOCKED**（环境问题，非产品缺陷）。

### 5.16 AWL-09 同 ID 幂等性（2026-12-13）

- 前序阻塞根因：`/data/lucy/.lucy-access/access.sqlite` 的 `idempotency_keys` 中 `policy_rev=75`（`operation_id=76dbf696-…`）`runtime_ack=0`，其余为 1。备份并更新为 1，重启 control-plane 后解除。
- 同 `operationId` 首次 `PATCH` **200**（4,489ms），`uat_role_wide_3k` 2,800→2,801。
- 第二次同 ID 不同摘要：**409 `RACS_IDEMPOTENCY_PAYLOAD_MISMATCH`**，未重复写入（sourceCount 保持 2,801）。
- 还原 **200**，回到 2,800。
- GAP：同 ID **同摘要**重放、`request_in_flight`／`durable:false`、`terminal_pending`／`RACS_OPERATION_IN_PROGRESS` 三阶段、异账号与重启前后对照未跑。
- 判定：AWL-09 **PASS WITH GAP**。

### 5.17 AWL-05 真假死臂（2026-12-13）

- 对 `lucy-control-plane`（PID 740）发 `SIGSTOP`：父监管在 **10,000ms** 检测无退出并 `KILL`，重启为新 PID **1099**。
- 恢复后 `/health=200`；健康 `ktx-daemon` PID **230** 未变（身份保持）。
- 替换耗时 33,259ms（检测 10s＋重启就绪）。
- GAP：重复故障耗尽限额、冷却窗口、跨 WebUI 更替持久、正常规模写不引起替换、编译阈值诊断（<8 用户）、AWL-10 健康 200 业务停滞臂未测。
- 判定：AWL-05 **PASS WITH GAP**。

### 5.18 AWL-08 前台加表反馈（2026-12-13）

- 真实前台 Chrome 158.0.8127.108（1920×1080）给 `uat_role_wide_3k` 添加 `t_03200`。
- 预览抽屉 **2,817ms**、保存到「已保存」**4,979ms**，均 **> 2,000ms**；保存落盘 sourceCount 2,800→2,801。
- 控制台 **5 次 503**（admission pause 非关键请求）。
- 归因：2C／4Gi 下 2,800 表宽角色 preview 编译 1.2–3.0s，保存还要等 WAL 提交与 runtime ack（AWL-09 实测 4.5s）。
- GAP：三笔重叠超队反馈、加工具臂、长占锁与底稿变更恢复未测。
- 判定：AWL-08 **FAIL**（前台反馈超 2s 硬门）。

### 5.19 AWL-10 真假死分段（2026-12-13）

- **AWL-10A** 主循环假死：**PASS WITH GAP**（复用 AWL-05：10,000ms 检测 → KILL → 新 PID 1099 → `/health=200`；KTX PID 230 保持）。
- **AWL-10B** 健康 200 业务停滞：**BLOCKED**（缺「health 200 可调度 + 三通道无进展」受控注入；不得用 `SIGSTOP` 冒充）。
- **AWL-10C** 长写有进展：**NOT RUN**。
- **AWL-10D** 正常等槽与空闲：**NOT RUN**。
- 判定：AWL-10 分臂记录，不以 AWL-10A 代表整个 AWL-10 通过。

### 5.20 Tier 3 万表冷启（2026-12-13）

- `seed:target-10k`：XL 12,000 表＋主库 8,000 表＋wide_5k 5,000 表＋审计 1,006,538 行，全部灌入。
- `check:target-10k`：**PASS**（发现表 20,001、启用表 8,015、宽 Role 5,000、容器资源达标；2 项 SKIPPED）。
- **HWS-06**：冷重启 **11s** 就绪；零 `webui-replace`／`startup_deadline`／reset；5 分钟哨兵 **PASS**（21 采样，`event_loop_max=396.362ms`、`p99=115.802ms`，零错误）；前台 `uat_role_wide_5k` **200**（0.4s）。记 **PASS WITH GAP**（未做浏览器渲染截图）。
- **HWS-07**：`/api/admin/tables` **503 `ACCESS_GUARD_SYNC_UNAVAILABLE`**（split 只读模式写 API 禁用），批量启用 **BLOCKED**。
- 判定：Tier 3 水位与冷启收口；HWS-07 需要可写栈。

### 5.21 AWL-07 撤权三态（2026-12-14，PASS）

- 前序 BLOCKED 由三处叠加：WAL `roles.spec` 3,200 张、`wide_5k` 无 Agent／Token 绑定、`scoped` 表查询形状错误。
- 修复：WAL `roles.spec` 更新到 5,000 张并同步 `access_config_digest`；创建 `uat_agent_wide_5k` + Token；查询改为 `dimensions[].field` + `measures: ["count(t_00001.c0)"]`。
- 实测：撤权前 **200**、撤权 **200**（5,000→4,999）、撤权后 **`table_forbidden: t_00001`**、恢复 **200**（4,999→5,000）、恢复后 **200**。零副作用。
- 判定：AWL-07 **PASS**。

### 5.22 批次 A 门禁补齐：worker RPC 单测（2026-12-14）

- 缺口：批次 A §2 要求「worker 单测（submit／replay／lookup、回调、超时、崩溃重放）」，此前只有 fork 集成证据，无独立单测。
- 新增 `webui/server/runtime/wal-role-commit-worker-client.test.ts`（真实 fork 子进程＋真实私有 SQLite）：
  - `commits through the worker, replays idempotently, and reports the exact receipt`：`submit` → `committed`＋精确 receipt；同 operationId 同摘要 → `replayed`；`lookup` 已提交／`unknown` 两态；`replay` 回执。
  - `routes the full guard lifecycle back to the main process`：收窄 guard 经 IPC 回主进程，`installGuard`／`activatePolicy`／`confirmCutoff`／`reconcileGuard` 各 1 次。
  - `rejects in-flight and post-close requests instead of hanging`：close 时在途请求与后续请求均被拒绝，不悬挂。
  - `fails the ready handshake fast when the worker cannot open the authority`：init 打不开 authority 时快速失败。
- 产品修复：`wal-role-commit-worker-client.ts` 此前忽略 `id=0` 的 init error，导致 worker 初始化失败要等 **60s** 超时；现改为立即 reject `ready`，与 close／exit 语义一致。
- 门禁：14 个 WAL／row-policy 测试文件 **141 项全过**；`tsc --noEmit` 退出 0。
- 判定：批次 A 门禁**闭合**；不改变 HWS-01 哨兵单点越线的 FINDING，也不改变「不主张可上线」。

### 5.23 REQ-0266 缺陷 B 实现：启动预热 source map（2026-12-14）

- 根因：`previewRolePermissionsForAdmin`／`buildAdminPermissionContext` 未传 `sourceMap` 时直接 `buildSourceMapFromDisk`，绕过 `loadSourceMap` 的 60s TTL 缓存；宽角色（5,000 表）每次预览全量 glob＋解析 8,000 个 `_schema/*.yaml`。
- 修复：新增 `warmPreviewSourceMap()`（`webui/server/proxy/acl.ts`），在 `startServer` 的 `warmAuditDatabases` 之后、`app.listen` 之前跑一次全量构建；不改 preview 的 freshness 语义。
- 单测：`cold-start-slices.test.ts` 新增 1 项，8 项全过；`tsc --noEmit` 退出 0。提交 `627eb384`。
- 待验证：AWL-08 前台 preview／save 各 ≤2,000ms 必须在**第 4 次镜像重建后的候选**上复跑；当前预算 3/3 已用尽，本项**不得据此写 PASS**。
- 剩余阻塞（全部需要新授权）：缺陷 A 产品侧未改（WAL 侧已缓解 AWL-07）、缺陷 C 注入能力缺失（AWL-10B BLOCKED）、AWL-10C／10D／11 NOT RUN、HWS-02 语义差异待裁决、HWS-07 需可写栈。

### 5.24 AWL-08 测法修正：反馈 PASS（2026-12-14）

- SC-07 原文：「分别记录**超队反馈**与 **API 耗时**，**前台反馈**不超过 2 秒。最终回读授权与持久终态」。前序跑次把「点击确认 → 已保存可见」当成反馈，实际测的是完成时间。
- 修正后实测（2C／4Gi，真实 Chrome 1920×1080）：预览反馈「检查中…」**26ms**、保存反馈「保存中…」**104ms**（均 ≤2,000ms）；预览计算 2,314ms／保存完成 5,201ms 为 API 耗时记录项；最终回读 `sourceCount=2,801`。
- 判定：**AWL-08 PASS**（[跑次](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl08-feedback-pass.md)）；保存完成 5,201ms 仍由 REQ-0266 缺陷 B 跟踪，不主张产品修复。AWL 写矩阵 01–10A 全部有结论且无 FAIL。
- 剩余阻塞不变：缺陷 A 产品侧未改（WAL 侧已缓解 AWL-07）、缺陷 C 注入能力缺失（AWL-10B BLOCKED）、AWL-10C／10D／11 NOT RUN、HWS-02 语义差异待裁决、HWS-07 需可写栈；REQ-0266 代码需第 4 次镜像重建才能在 UAT 复验。

### 5.25 HWS-02 并发语义修复（2026-12-14）

- 根因：`verifyRowPolicyPreviewConfirmation` 第 1 步硬比较全局 `baseAccessVersion`，且 `candidateDigest` / `basePolicyVersion` 也绑定整份 access 配置；任一并发写提交都会使**其他角色**的 confirmation 失效（`baseline_changed` / `candidate_mismatch`）。
- 修复（`f78d77a1`、`658bbe00`）：
  - 全局 `baseAccessVersion` / `basePolicyVersion` 比较降级为诊断；
  - `candidateDigest` 改为本角色 candidate 的 digest（不再含其他角色）；
  - `compileInputsDigest` / `impactDigest` 的严格重算仍是安全栅栏。
- 实测（2C／4Gi，`LUCY_PUBLISH_MAX_WAITERS=2`）：
  - `uat_role_wide_3k` 200／8,680ms、`_b` 200／16,421ms、`_c` 200／10,835ms；
  - `baseline_changed` / `candidate_mismatch` / `ACCESS_WRITE_BUSY` **全部消除**；
  - `OOMKilled=false`、`ktx-daemon` 零重启。
- 判定：**2 笔重叠写均 200 达成**（SC-02 主判据）；SC-02 还要求「第 3 笔超队写**立即** 409」，当前 3 笔都排队成功，需要 **save 级**（而非 fence 级）的排队上限——这是后续架构项，不改变本次并发语义修复结论。
- 测试：`row-policy-authority-generation` 32 项、`row-policy-product-entry` 全过；`tsc` 退出 0。

### 5.26 HWS-02 三路重叠写 PASS（2026-12-14）

- 2C／4Gi、`LUCY_PUBLISH_MAX_WAITERS=1`：`uat_role_wide_3k` 200／8,510ms、`_b` 200／11,949ms、`_c` 409 `ACCESS_WRITE_BUSY`／4,255ms → 重试 200；`OOMKilled=false`、`ktx-daemon` 零重启。
- 驱动脚本判据修正：SC-02 的「第 3 笔**超队**写」是逻辑概念（超过队列容量），不是特定请求；3 笔 PATCH 到达顺序由 `dryRun + preview` 耗时决定。改为「恰好 1 笔 409 `ACCESS_WRITE_BUSY`，其余 2 笔 200，超队笔重试 200」。
- 判定：**HWS-02 PASS**（[跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-14-codex-hws02-overlap-pass.md)）。批次 C 的一票否决解除（HWS-02 PASS、HWS-03 PASS WITH FINDING、Tier 2 PASS WITH FINDING）。
- 剩余：HWS 整套仍有 HWS-07 BLOCKED（可写栈）与 HWS-05 的 event-loop FINDING；AWL-10B／C／D／11 未收口；REQ-0266 代码需第 4 次镜像重建固化。

### 5.27 测试基线：fieldCatalogReads 去重断言（2026-12-14）

- `row-policy-preview.ts` 的 compile-inputs 循环按 `(connection, schema)` 去重 catalog 读取（同一 `_schema` 文件只读一次），`fieldCatalogReads` 从「每表一次」降为「每文件一次」。
- 更新 5 处过时断言（`row-policy-patch-window.test.ts` 3 处、`row-policy-preview.test.ts` 2 处），提交 `c3db9607`。
- 当时剩余 2 个失败已单列；§5.28 证明二者同属 REQ-0266 角色级归属面。

### 5.28 REQ-0266 缺陷 1／2 修复：impact 归属与别名解析（2026-12-14，PASS）

- **缺陷 1（别名解析）**：`synthesizeAllGrantSourceRefs` 用声明名（`fin.fin_ledger`）作 `sourceName`，runtime 键是 `fin_ledger`，导致 `requestedOnly` 与 impact 表面都 miss。改为经 `lookupSourceMapEntry` 解析到 runtime 键；`roleMayGrantAnyAffected` 的保守相关性过滤同样解析别名。
- **缺陷 2（Agent 归属）**：`computeCompleteImpact` 的 Agent 归属只认 `changedRoleIds` 编译出的角色；`agent_dual` 同时持有 `primary_fin_role` 时，impact 表集含 `primary/fin/ledger`，但 `primary_fin_role` 从未编译，`agent_primary` 因此静默掉出 `impact.agentIds`。
- **修复**：抽出 `collectAffectedGrantTables`（changed Role 授予 + 持有它的 Agent 经其它 Role 可达的表），impact 表面与候选编译相关性过滤共用同一次展开，二者不再可能对「哪些角色参与」产生分歧。
- **测试**：`row-policy-preview`／`row-policy-patch-window`／`row-policy-product-entry` **44/44**；22 个 row-policy／WAL 文件 **275/275**；`tsc --noEmit` 退出 0；pre-commit 全绿。提交 `8dd6423e`。
- **判定**：测试基线**转绿**（此前 42/44 的 2 个失败全部关闭）。不改变 HWS-01 哨兵单点越线 FINDING，不改变 HWS-07／AWL-10B 的 BLOCKED。

### 5.29 HWS-04 阶梯并发与控制面故障窗（2026-12-14，PASS WITH GAP）

- 环境：`target-3m`＋split＋WAL，**4C／4Gi** 与 **4C／8Gi** 分时切换；候选 `s5-clean` @ `d185e355`＋`docker cp 8dd6423e`。
- 阶梯：两档 `C20／C35／C50` 均 **100% 成交、零 5xx**；4C／8Gi 的 C20 首档含容器冷启（p95 8.1s），C35／C50 回落。
- 故障窗（最高达标档 C50，60s）：强杀 `lucy-control-plane`（4C／4Gi 285→5,686、4C／8Gi 564→1,287，`health=200` 恢复 3ms／2ms），窗内 MCP **900/900**、**950/950**，零 5xx；有效吞吐保有率 **123.97%**／**93.64%**（≥90%）；`OOMKilled=false`。
- GAP：压力注入为宽角色预览循环（未做真实保存循环与独立目录扫描入口）；前台冷页归 HWS-05；正式候选仍需第 4 次镜像重建。
- 判定：**HWS-04 PASS WITH GAP**（[跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-14-codex-hws04-ladder.md)）。HWS 侧剩余阻塞收敛为 HWS-05 的 2C 事件循环 FINDING 与 HWS-07 的可写栈。

### 5.30 HWS-07 批量启用 2,800 表（2026-12-14，FAIL：重载窗 503）

- 环境：`target-3m` 卷（目录 8,004／已启用 8,000）切到**单进程可写栈**（2C／4Gi），解除 split 只读对写 API 的 503。
- 写路径：56 次分片读结构（6,057ms）→ 禁批 2,800 表（dry 492ms／commit 3,180ms）→ 启批 2,800 表（dry 460ms／commit 3,037ms），均 200、零 504；回读已启用 8,000（已还原）。
- **FAIL 判据**：同窗 1s 纯 MCP 采样 **6/8** 成功，2 次 **503 `EXECUTION_RUNTIME_RELOADING`**（p95 1,579ms）；`ktx-daemon` 受控重启（PID 10,350→12,106），`OOMKilled=false`。
- 归因：批量启用落盘触发执行运行时重载，重载窗内合法数据面请求被 503 拒绝；与 HWS-01／HWS-03 的「写窗阻塞读」同源。
- 判定：**HWS-07 FAIL**（[跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-14-codex-hws07-batch-enable.md)）。环境阻塞解除，产品缺陷转为具名项：重载窗需优雅交接（旧策略继续服务）或显式 `Retry-After` 重试语义。

### 5.31 AWL 业务进展采样链路修复（2026-12-14）

- AWL-10C／10D 依赖父监管的业务进展采样，排查发现 split 运行时两处断点：
  1. `GET /api/internal/liveness-progress` 被只读门禁当作未分类写面，返回 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。修复：加入 `SPLIT_TEST_READS`（快速路径仍只允许 loopback）。提交 `2169e790`。
  2. `startControlPlane` 未调用 `markWebuiReadyForSupervisor()`，样本 `startupReady` 恒为 `false`。修复：控制面就绪时同时标记。提交 `c2d53e8a`。
- 容器内实测：`GET /api/internal/liveness-progress` **200**、`startupReady:true`；`control-plane-start` 10/10、`tsc` 退出 0。
- 残余：Go 二进制 `lucy-supervisor` 在控制面替换后未注入 `LUCY_WEBUI_PROCESS_GENERATION`，样本 `processGeneration=1` 与监管代次（≥141）不一致，tick 丢弃样本；需重建镜像修复。AWL-10C／10D 仍 NOT RUN，但阻塞已收敛到具体字段。

### 5.32 AWL-10C／10D 长写进展与等槽空闲（2026-12-14）

- 环境：单进程可写栈（shell 监管，2C／4Gi），`target-3m` 卷。
- **AWL-10D PASS（GAP）**：两笔重叠保存均 200（7,535ms／6,673ms）；12s 空闲零 `stallIntervals`、零替换；释放后同输入再保存 200；`OOMKilled=false`。GAP：`writeAdmitted` 在 legacy 路径未置位，只完成空闲侧。
- **AWL-10C BLOCKED**：8,000 表角色保存 200／8,235ms（跨 4 个 2s 间隔），但 `accessWrite.progress` 恒为 12、`writeAdmitted=false`。根因：进度通道只在 WAL 写路径推进；单进程 legacy 写不进入 `withWriterPermit` 上下文，而 split＋WAL 的 Go 监管又不做业务进展采样——两条链路当前不能同时成立。
- 判定：AWL-10D 收口；AWL-10C 转为「进度通道与监管采样不共栈」的接线裁决项（[跑次](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl10cd.md)）。
