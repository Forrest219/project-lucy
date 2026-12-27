# Wave 2 P0 收口计划（基于 Wave 1 复核结果）


| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0（Wave 2 P0 收口执行计划） |
| 日期 | 2026-12-20 |
| 状态 | 已完成（Track 0/1/2/3 已按计划推进；仅文档、台账与隔离验证，不改运行代码） |
| 授权边界 | 仅授权文档修订、台账同步、隔离 Docker 验证与不改变运行代码的收口动作；未替委托人做 D1/D2 裁定（后经委托人确认方案 A），不改 `main` |
| 验收 | Track 0 死链修复；Track 1 REQ-0286／REQ-0212 经 D1/D2 修订后 URD-05/06 复验 PASS 并收口 S5；Track 2 LUCY-012～015 收口 S5/S5.func；Track 3 REQ-0292／REQ-0289／REQ-0288 Spec/Plan v0.x-draft 起草 |


> 创建日期：2026-12-20（Asia/Shanghai）
> 仓库路径：`/Users/forrest/GitHub/project-lucy`
> 基线分支：`uat/lucy-wave1-20261220` @ `6c186f44`（`main` 保持干净 @ `c4b60e02`）
> 前置依据：[Wave 1 交接计划](lucy-20261220-wave1-claude-code-handoff-plan.md) · [Wave 1 跑次报告](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md) · [Wave 1 回执](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/wave1-summary.md)

---

## 目标

基于 Wave 1 复核结果，推进 Wave 2 P0 收口：清理 Wave 1 遗留死链与台账、依委托人裁定推进 REQ-0286／REQ-0212 至 S5、核对并推进 LUCY-012～015 四个 FDE 合同，以及为 REQ-0292／REQ-0288／REQ-0289 起草 Wave 3 Spec/Plan。

## 开工前置

- Wave 1 报告、回执与证据已落盘（`docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/`）；
- 宿主运行 vitest 使用 Node `v24.14.1`（避免 `better-sqlite3` ABI 冲突）；
- 所有改动在独立分支完成，不直接修改 `main`；未授权运行代码不动；
- D1／D2 需委托人确认方案后再实施（不得替委托人裁定）。

## 验收

- Track 0：Wave 1 报告死链清零、台账同步；
- Track 1：REQ-0286／REQ-0212 在 D1/D2 方案 A 落地后仅重跑 URD-05／URD-06 全绿并收口 S5，保留 F-03／F-04 等非阻塞边界；
- Track 2：LUCY-012 收口 S5（G6 延期边界保留），LUCY-013／014／015 收口 S5.func（D5／O3／G6 边界保留）；
- Track 3：REQ-0292 Spec v0.2-draft＋Plan v0.2-draft、REQ-0289／REQ-0288 Spec v0.1-draft＋Plan v0.1-draft 落盘，并明确 S2／S3 前置与证据缺口。

## 完成定义

- 每项收口均有真实通过证据（单测／隔离 Docker UAT／落盘报告）且未虚标 S5；
- 三台账（Spec／Backlog／UAT INDEX）及镜像文档一致，门禁通过；
- 所有提交位于独立分支，清理证明齐全，不改 `main` 与未授权运行代码。

## 风险

- 将单测绿灯或诊断视图冒充 UAT PASS／S5；
- 未替委托人确认 D1/D2 即改运行代码；
- 证据不足时误下根因结论（REQ-0288）或误把分页 `complete=false` 当证明失败（REQ-0289）；
- 测试／构建环境 Node ABI、Docker 代理或镜像构建问题导致验证卡住。

## 0. Wave 1 当前状态快照

| 项 | 状态 | 备注 |
|---|---|---|
| `LUCY-036`（`REQ-0282`） | **`S5`** | 已在 `main` 收口 |
| `REQ-0278`（`LUCY-022` 关联） | **`S5`** | Wave 1 核验已打通并对齐正文头部（`bde4136e`） |
| `LUCY-012`～`015`（4 个 FDE Spec） | **`S4.1`**（`LUCY-012` 保留 G6 延期） | 4 套回归单测 `28/28 PASS`（Node `v24.14.1`，`60d2ed73`）；待 Docker UAT / 终态确认 |
| `LUCY-027`（`REQ-0286` + `REQ-0212`） | **`S4.1`** | `URD-R0`、`01`–`04`、`07`（99/99 单测）PASS；`URD-05`、`URD-06` FAIL（需裁定 F-01/F-02） |
| `LUCY-031`（`REQ-0292`） | **`S0`** | 已入池（`568964c2`），唯一未合入代码修复的 P0 |
| `LUCY-021`（正式对账 409） | 代码已合入 | `fa2d060c`（PR #122），关联 `REQ-0289` 仍 `S0` |

---

## 1. 强约束（延续 `AGENTS.md`）

1. **不要直接修改或提交到 `main`**；所有改动在独立分支完成，复核后经 PR 合入。
2. **不得修改或删除原始现场证据文件**（Nutstore `20-现场故障与取证/` 及仓库历史 `runs/`）。
3. **不得在无真实通过证据时标记 `S5` / `已关闭`**。
4. **宿主运行环境注意**：跑 vitest 请显式使用 Node `v24.14.1`（`PATH=/Users/forrest/.local/node-current/bin:$PATH`），避免宿主默认 Node 22 的 `better-sqlite3` ABI 冲突。

---

## 2. 执行轨道（分 4 条，按依赖推进）

### Track 0：立刻清理与台账同步（无阻塞）

1. **修复 `report.md` 死链（1 处）**：
   - 文件：`docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md`
   - 问题：引用了不存在的 `[urd-02-ui.json](evidence/urd-02-ui.json)`。
   - 动作：改为指向实际存在的 `evidence/urd-02.json`（或补回 `urd-02-ui.json` 若仍在本地未提交）。
2. **同步 Nutstore 问题台账**（`30-交付与经验/问题台账/BUG-TRACKER.md` 与 `.csv`）：
   - `LUCY-022`：将关联项 `REQ-0278` 的标注由 `S3` 更新为 `S5`（保持主状态不变直到 SQL 条件整体验收）。
   - `LUCY-031`：挂接 `REQ-0292`（`S0`，commit `568964c2`）。
   - `LUCY-012`～`015`：补充 `2026-12-20` 四套 FDE 回归 `28/28 PASS`（Node `v24.14.1`，`60d2ed73`），标记阶段 `S4.1`。
   - `LUCY-027`：补充 `2026-12-20` lean Docker UAT 结论（`URD-R0/01-04/07 PASS`，`URD-05/06 FAIL`，待 F-01/F-02 裁定）。
3. **Wave 1 文档分支收口**：死链修复并复核后，可将 `uat/lucy-wave1-20261220` 提 PR 合入 `main`。

### Track 1：`LUCY-027`（`REQ-0286` + `REQ-0212`）冲刺 `S5`（依赖 2 项裁定）

先请委托人确认以下 **2 个裁定**（推荐方案已标出）：

| 裁定项 | 现象 | 方案 A（推荐，最小改动） | 方案 B（改代码） |
|---|---|---|---|
| **D1 / `F-01`（`URD-05`）** | `baseline.json` 不可读时返回 `protected_blocked` + `inspect_integrity_error`（`state_io_error`），已 fail-closed 无同步按钮 | 修订 Spec `SC-05` 与 `URD-05` 用例断言，接受 `protected_blocked` + `inspect_integrity_error` | 修改运行时代码为输出 `degraded_unverified`，同步调整单测与前端卡片 |
| **D2 / `F-02`（`URD-06`）** | 产品站点角色仅 `owner｜operator`（`viewer` 返回 `400 ADMIN_ROLE_INVALID`） | 将 `URD-06` 对齐现有角色模型（未登录 `401` 零写入 + `owner`/`operator` 零自动 POST）；如需 `viewer` 只读角色则单立新 REQ | 新增 `viewer` 只读站点角色（涉及 auth、API 鉴权与 WebUI） |

- **非阻塞伴生项（另立/记录，不挡 `REQ-0286` 收口）**：
  - `F-03`：`/api/health` 与 `/api/admin/mcp-runtime/status` 既有本地绝对路径字段（`contentLayout.*`、`config.projectRoot`）脱敏评估。
  - `F-04`：demo 模板 `superstore_orders` 的派生列 `order_year` 未在 `_schema/dataforai.yaml` 声明导致纯明细编译失败，另开小 PR 修复模板夹具。
- **验证出口**：D1/D2 裁定并落地后，仅需重跑 `URD-05` 与 `URD-06`（lean Docker），全绿后即可将 `REQ-0286`、`REQ-0212` 推进至 **`S5`**。

### Track 2：`LUCY-012`～`015` 推进至 `S5`（可与 Track 1 并行）

当前四项均已完成代码合入与 `2026-12-20` 回归单测 `28/28 PASS`：

1. 核对每个 Spec 的剩余出口项：
   - `LUCY-012`（`lucy-20261020-v2p5-audit-increment-spec.md`）：保留 G6 正式完整导出延期边界，确认现有 `N26` 合同是否具备 scoped `S5` 收口条件。
   - `LUCY-013`（`REQ-030-041`，Doris→Hive 单表读字段）：保留 D5 边界，补最小隔离验证或引用既有真实 Doris→Hive 证据收口 `S5.func`。
   - `LUCY-014`（`REQ-030-059`，推断问询补算让出事件循环）：保留 O3 未授权边界，确认 SC-11–16 证据完整后推进 `S5.func`。
   - `LUCY-015`（`REQ-030-055`，大 Schema 接入）：保留 D5 边界，确认 LS-19–30 证据完整后推进 `S5.func`。
2. 遵循「宁缺勿虚」原则：每条推进 `S5` / `S5.func` 须在 Spec 头部与 `docs/backlog/README.md` 同步写明证据路径与保留边界。

### Track 3：推进剩余未合入/未闭环 P0

1. **`REQ-0292`（`LUCY-031`，唯一未合入代码修复的 P0）**：
   - 分支：`docs/req0292-stale-execution-spec`
   - 起草 **Spec v0.1-draft + Plan v0.1-draft**：
     - 明确 `ktx.yaml` digest 重建与装载确认路径（优先评估复用 `settleSemanticExecution` / `retrySemanticExecution`，提供受控管理端 HTTP 端点或已验证 SOP）；
     - 诊断输出显式列出「卡住的 source/release、等待的 digest、当前 runtime digest、是否因 Manifest-only 误写触发」；
     - 装载确认后冒烟验证 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）。
   - 未获终稿确权与开发授权前**不改业务代码**。
2. **`REQ-0288`（P0，`hive-jd` `upstream_error`，`S0`）& `LUCY-021`（`REQ-0289`，正式对账可解释，`S0`）**：
   - 核对已有取证样本，按需排入 Wave 3 Spec 起草。

---

## 3. 交给 Claude Code 的执行指令（Track 0 + Track 2 核查）

```text
请按 /Users/forrest/GitHub/project-lucy/docs/plans/lucy-20261220-wave2-p0-closure-plan.md 执行：
1. Track 0 第 1 项：修复 report.md 中缺失的 evidence/urd-02-ui.json 死链（指向实际存在的 evidence/urd-02.json，或补回未提交的 json 文件）并提交到当前分支 uat/lucy-wave1-20261220；
2. 暂不要替委托人做 D1/D2 裁定，也不要修改 main 分支或未授权业务代码；
3. 完成后汇报：新 commit SHA、git status -s，以及 Track 1 的 D1/D2 确认清单（如有需要）。
```
