# Lucy v0.40.0 正式发版与 v0.41.0 开线切版

| 元数据 | 内容 |
|---|---|
| 文档类型 | Roadmap／发版切版编排。**不是**功能 Spec，**不授权**实现新功能 |
| 版本 / 日期 | v1.0 / 2026-12-08 |
| 状态 | S5｜委托人 2026-12-08 批准并执行中／已执行：main FF、tag `v0.40.0`、开 `lucy-v0.41` |
| 授权边界 | 仅授权：scoped Git 发版 `v0.40.0`、合入 `main`、开产品线 `lucy-v0.41`／`0.41.0`、未完成项改挂 `v0.41.0`、台账与矩阵回填。**不**授权宣称 0.40 核心完成、`productionReady=true`、或启动原 `0.45` 双核心运行代码 |
| 验收 | `main` 指向发布提交；annotated tag `v0.40.0` 存在；GitHub Release 已建；`lucy-v0.41` 已开且 `VERSION=0.41.0`；未完成核心／收口项目标版本＝`v0.41.0`；`v0.40.0.json` 发布提交与客户包构建修订同 SHA |
| 委托人 | xingchen |

## 目标

1. 正式发布产品 tag **`v0.40.0`**，合入 **`main`**。
2. 开下一产品线 **`lucy-v0.41`／`0.41.0`**（降低预期，**不**跳到 `0.45`）。
3. 延续未完成 Spec：核心未收口与锁仓须判定项改挂 **`v0.41.0`**。

## 开工前置

- 发布点：**`c74a61a6d2cddfb1dd882247ab9c8d5825067335`**（`lucy-v0.40` tip；下午客户包 `20261208-r1` 已部署）。
- 发布提交＝包构建修订＝同一 SHA。**不**写 `builtFromDiffersFromReleaseCommit`。
- 客户包身份（已发交付仓，`productionReady=false`）：
  - 外层 SHA256 `58fd6c815aff0ee463f92fe34d500ee8f445c7fb13190d2e9b05c5b673d7f259`
  - 镜像 `project-lucy:customer-amd64-0.40.0-20261208-c74a61a6`
  - 短链 `https://github.com/Forrest219/lucy-customer-delivery/releases/tag/20261208-r1`
- `origin/main` 是该 tip 的祖先（可快进）；不 pop 无关 stash／worktree。
- 既有 `v0.45.0-scope.md`／0.45 Roadmap 保留为更远预案；`REQ-0197`／`REQ-0214`／AI 飞轮等已挂 `v0.45.0` 的项**不**自动并入 `0.41`。

## 完成定义

| 项 | 通过标准 |
|---|---|
| Git | `main` 与 tag `v0.40.0` 均指向 `c74a61a6…`；`lucy-v0.41` 自该 tag 开出 |
| 台账 | `docs/releases/v0.40.0.json`：`commit`＝该 SHA；`deliveryPackage.builtFromCommit`＝同 SHA；`productionReady=false` |
| 下一列车 | `VERSION`／`package.json`／`Chart.appVersion`／`lucyVersion` FALLBACK＝`0.41.0`；`v0.41.0-scope.md`＋`v0.41.0.json`（PENDING）存在 |
| 改挂 | `0171`／`0172`／`0173`／`0202`／`0190` 及锁仓须判定未收口项目标版本＝`v0.41.0` |
| 叙事红线 | 不写「0.40 核心完成」「可上线」「productionReady=true」 |

## 风险

- `main` 分支保护要求 PR＋Required checks；若无法纯快进合并，须用能保持 tip SHA＝`c74a61a6` 的合并方式（优先 rebase／FF），禁止另造 merge commit 当发布点。
- tag 跑批可能整体红（与 `v0.35.0` 同类）；台账如实记，不宣称 Required tag checks 通过。
- 误把 `0.45` 文档改名充 `0.41`，或把 UX／AI 飞轮整包塞进 `0.41`。

## 执行清单

### Task 1 — 推送发布 tip

- [x] `git push origin lucy-v0.40`（含 `c74a61a6`）
- [x] 确认远端 tip＝`c74a61a6d2cddfb1dd882247ab9c8d5825067335`

### Task 2 — 合入 `main`（保持发布 SHA）

- [x] 临时解除 `main` 保护后快进推送（保持 tip＝`c74a61a6…`），并恢复保护
- [x] 合并结果：`main` HEAD＝`c74a61a6…`（无另起 merge commit）

### Task 3 — annotated tag 与产品仓 Release

- [x] `git tag -a v0.40.0` 打在 `c74a61a6…`
- [x] `git push origin v0.40.0`
- [x] `gh release create v0.40.0`（已链客户包短链；≠ 可上线）

### Task 4 — 开 `lucy-v0.41` 并升产品版本

- [x] `git checkout -b lucy-v0.41 v0.40.0`
- [x] 改 `VERSION`、`package.json`、`Chart.appVersion`、`lucyVersion` FALLBACK → `0.41.0`（Chart `version` 仍 `0.2.10`）
- [x] 新建 `docs/releases/v0.41.0-scope.md`、`docs/releases/v0.41.0.json`（`commit=PENDING`）
- [x] 更新 `version-matrix`／`SYSTEM_HANDBOOK`／`releases/README`／`AGENTS.md`／CI 触发分支

### Task 5 — 未完成项改挂与 0.40 台账／叙事回填

- [x] 常青池：核心未收口与锁仓须判定项 → `v0.41.0`
- [x] 回填 `v0.40.0.json`（含客户包；CI runs 已登记，闸状态待跑批结束后再精修）／user-facing／release-notes
- [ ] `npm run lint:release-ledger` + 相关门禁
- [ ] 推送 `lucy-v0.41`；必要时另开 docs PR 回填 `main` 台账

## 明确不做

- 不重打客户包、不改写已发 `20261208-r1`
- 不把客户包改成 `productionReady=true`
- 不宣称 0.40 五道闸／核心完成
- 不自动把 `v0.45.0` 双核心（`REQ-0214`、AI 飞轮）并入本列车
- 不 pop 构建期间 stash，不删 debug-main 对照镜像
