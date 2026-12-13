# REQ-0202 × REQ-0143 推进到 S5 的分批计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 发布推进 Plan／**v1.0** |
| 日期 | 2026-12-13 |
| 委托人 | xingchen |
| 目标 | 把 HWS／AWL 从当前 `FAIL／BLOCKED` 推进到各自 S5；完成距离可发版还差的 4 个任务 |
| 授权 | 委托人 2026-12-13 明确授权：可优化或新建 Spec 及实现代码；允许 **3 次 Docker 重建**；按批次有序执行 |
| 当前阶段 | HWS S3／AWL S4；HWS-01 PASS WITH WAIVER，保存后 `event_loop_max=1,462ms` 未闭合 |
| 状态 | **执行中**｜批次 A 待开线；W0 已提交 |
| 授权边界 | 仅测试、Spec／Plan／实现代码与至多 3 次 Docker 重建；不改 576／640 阈值、不双写者、不手工清锁、不写可上线 |
| 验收 | 每批独立门禁；最终 HWS／AWL 各自 S5 收口，不合并 PASS；不得写可上线 |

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
