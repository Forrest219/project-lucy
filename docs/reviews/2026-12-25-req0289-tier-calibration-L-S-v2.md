# REQ-0289 · L/S 档分档校准（评审后口径 v2 · 重跑首败）

2026-12-25（上海） · [前次 L 档首败](2026-12-25-req0289-tier-calibration-L.md) · [Plan §2.1](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) · [校准模块 v2](../../webui/server/admin/reconciliation-budget-calibration.ts)

## 结论：**L 档 FAIL、S 档 FAIL（均停档）**

按评审后口径（`req0289-budget-calibration/v2`：共载按 `reservedBytes` 拆分页活跃/辅助基线、基线取 P50、任务增量取树 RSS 与容器 current 的峰值增量较大者 ×1.2 向上取整到 MiB、静态最坏兜底、独立容器门核对）重跑 5 min 空载 + 5 min 共载：
- **L 档**：推算 **401 MiB > 384 MiB 上限**（`withinCeiling=false`，`exceeds_plan_ceiling_stop_tier`）；容器门 `C+P95+R≤0.75M` 通过（余量 2,473,549,824 B）。
- **S 档**：推算 **222 MiB > 192 MiB 上限**（`withinCeiling=false`）；容器门通过（余量 1,208,381,440 B）。

两档候选预算均未通过，按终稿保留首败、不压低预留；**阻断 SC-04d / 候选启用**，退回方案与预算向量评审。

## 环境

- 两档各用独立 compose 项目与容器（并发运行，独立 cgroup）：`lucy-req0289-calib`（L：2 vCPU/4 GiB，`memory.max=4294967296`）、`lucy-req0289-calib-s`（S：2 vCPU/2 GiB，`memory.max=2147483648`，`LUCY_CONTROL_PLANE_DETACHED=1`）；镜像 `project-lucy:uat-v0442-2a8feae9`（Node v22.23.5）；`run --rm` 后均已 `down` 清场。
- 窗口各 300000 ms，间隔 1000 ms；样本数 L 空载 295 / 共载 295，S 空载 296 / 共载 293。共载 harness：L 常驻 64 MiB + 周期 64 MiB/20 s + 对账页预留 384 MiB + 160 MiB 负载/4 s（75 次，denied=0）；S 常驻 24 MiB + 周期 24 MiB/20 s + 对账页预留 192 MiB + 60 MiB 负载/4 s（75 次，denied=0）。
- 原始报告：`inbox/reconciliation-calibration-{L,S}-formal.json` 及 `-meta.json`（临时目录，可复现）。

## 数据与推导

| 项 | L 档（4 GiB / 预留 384） | S 档（2 GiB / 预留 192） |
|---|---|---|
| 页活跃 / 辅助基线样本 | 104 / 191 | 100 / 193 |
| 辅助基线树 RSS P50 | 190,078,976 B | 150,917,120 B |
| 页活跃树 RSS 峰值 | 512,700,416 B | 326,017,024 B |
| 树 RSS 任务增量 | 322,621,440 B | 175,099,904 B |
| 容器基线 current P50 | 131,973,120 B | 82,178,048 B |
| 页活跃容器 current 峰值 | 482,312,192 B | 275,820,544 B |
| 容器 current 任务增量 | 350,339,072 B | 193,642,496 B |
| 峰值增量取大（MiB） | 334.11 | 184.67 |
| ×1.2 向上取整（MiB） | 401 | 222 |
| 静态最坏（MiB） | 384 | 192 |
| 推导预留（MiB） | **401 > 384 → FAIL** | **222 > 192 → FAIL** |
| 容器门（基线 P95 + R ≤ 0.75M） | 通过（余量 2.36 GiB） | 通过（余量 1.15 GiB） |

## 说明与后续

- 失败方向在「任务增量×1.2」：两档容器 current 增量均高于树 RSS 增量，导致推导超出各自候选上限；容器门尚有大量余量，说明不是容器总门限问题，而是单任务预留向量/负载增量与候选上限不匹配（或 harness 的页负载/采样口径仍需评审）。
- 本轮为修订口径后的重跑首败，不覆盖 v1 L 档首败记录；不从本轮结果中挑可过的读数宣称通过。
- 返工选项：① 按实测分项重新推导并评审预算向量（需 Spec/Plan 修订裁定）；② 降低真实 Worker 内存增量（缓存/缓冲/负载）；③ 评审校准 harness 的页负载规模与容器 current 口径后重新完整 5+5 min 跑两档。在此之前不启用分档准入，SC-04a–d/F01–F13 不执行，测试台保持历史 FAIL。
