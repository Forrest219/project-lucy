# REQ-0289 · L 档正式分档校准（首败记录）

2026-12-25（上海） · [Plan §2.1](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) · [校准工具](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [分档校准模块](../../webui/server/admin/reconciliation-budget-calibration.ts)

## 结论：**FAIL（首败）— L 档候选预算未通过，停该档**

- 本轮首次执行 5 min 空载 + 5 min 共载正式分档校准；按 Plan §2.1 逐样本与分项推导规则，推导值 **560 MiB** 超过 L 档候选上限 **384 MiB**（`withinCeiling=false`，notes=`exceeds_plan_ceiling_stop_tier`）。
- 按终稿要求保留首败、不把预留压低到恰好通过；L 档候选预算未获验证，**阻断 SC-04d / 候选启用**，需退回方案与校准方法评审后重跑；S 档尚未校准。

## 环境与命令

- 隔离容器：`docker compose -f inbox/calibration-compose.yml -p lucy-req0289-calib run --rm calibrate-l`（一次性容器，`--rm` 清场；结束后已 down/无残留）。
- 镜像 `project-lucy:uat-v0442-2a8feae9`（Node v22.23.5），`cpus: 2`、`mem_limit: 4g`；容器内 `/sys/fs/cgroup/memory.max=4294967296`、`memory.current` 可读（`source=cgroup`）。
- 窗口：空载 `idleMs=300000`、共载 `coLoadMs=300000`、采样间隔 1000 ms；报告 `req0289-budget-calibration/v1` 原始 JSON 与 meta 落 `inbox/reconciliation-calibration-L-formal.json` / `-meta.json`（临时目录，可复现）。
- 共载 harness（同容器内实跑）：常驻辅助 64 MiB；周期辅助 64 MiB / 20 s（持 600 ms，15 次）；对账单页预留 `reserveReconciliationMemory()`（实际登记 384 MiB 预留）+ 160 MiB 负载子进程 / 4 s（持 1300 ms，74 次）；**reserve denied=0**。

## 结果

| 项 | 空载 | 共载 |
|---|---|---|
| 样本数 | 283 | 282 |
| tree RSS 峰值 | 75.4 MB（46.0–75.4） | 462.6 MB |
| tree RSS P95 | 75.4 MB | 379.3 MB |
| container memory.current 峰值 | 286.8 MB（min 28.8 MB） | 493.7 MB（峰值 517,709,824 B） |
| 在途预留峰值 | 0 | 384 MiB |

分项推导（当前校准模块口径）：`peakDelta = coLoad container peak − idle container min = 488,914,944 B（466.27 MiB）`；×1.2 向上取整 = **560 MiB**；`max(staticWorst 384, 560) = 560 MiB > ceiling 384 MiB` → **FAIL**。

## 边界与后续

- 空载 `memory.current` 在窗口内从 28.8 MB 漂移到 158 MB（峰值 286.8 MB），与进程树 RSS 46–75 MB 不一致，说明空闲基线含页缓存/预热波动；当前推导以 `idle min` 作基线会把共载峰值全部归因到对账任务。返工时需区分「任务增量」与「共载基线（常驻辅助+周期任务）」，并复核按分项（old generation/其他 V8/SQLite/原生/临时/IPC/主线程）度量口径。
- 本轮 harness 为隔离校准用代表负载，不等同真实候选 Worker A/B；在任何口径修订或实现优化后须重新从首页跑完整 5+5 min，不得沿用本轮首败后的改标结果宣称通过。
- 本轮仅执行 L 档；S 档未校准。未执行任何 SC-04a–d/F01–F13 UAT，不改变测试台历史 FAIL 与 P0–01 开放状态。
