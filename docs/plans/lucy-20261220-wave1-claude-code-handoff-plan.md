# Wave 1 沙箱外执行交接计划（Claude Code）

> 创建日期：2026-12-20（Asia/Shanghai）
> 仓库路径：`/Users/forrest/GitHub/project-lucy`
> 基线：`main` @ `c4b60e02e49a599321c2ab157fd7be438f375e6a`（`VERSION: 0.43.0`）
> 当前分支：`docs/lucy031-req0292-stale-execution` @ `bde4136e`
> 交接原因：Gemini 侧受 macOS 沙箱限制，无法访问 `/Applications/OrbStack.app`、`docker`、`node`、`npm` 与 `claude`；由 Claude Code 在宿主机执行单测与隔离 Docker UAT，并将结果落盘回交。

---

## 0. 已完成前置（请勿重复修改）

- **`REQ-0292`（`LUCY-031`）已登记入池**（commit `568964c2`）：
  - `docs/backlog/entries/REQ-0292-semantic-execution-stale-recovery-and-sn-hidden.md`
  - `docs/backlog/README.md`
- **`REQ-0278`（`LUCY-022` 关联阻塞）已核验为 `S5`**（commit `bde4136e`）：
  - `webui/server/proxy/acl.ts:6481-6485` 已对 `row_access: scoped` 源放行 `lucy_read_source`
  - `docs/backlog/entries/REQ-0278-row-policy-scoped-metadata-main-path.md` 头部残留 `S3` 已同步为 `S5`

## 1. 强约束（必须遵守）

1. **不要直接修改或提交到 `main`**；请在独立分支（或基于当前分支新建 worktree/branch）操作。
2. **不得修改或删除任何原始现场证据文件**（含 Nutstore `20-现场故障与取证/` 及仓库既有 `runs/` 历史报告）。
3. **不得伪造通过结论**：仅当命令真实退出码为 0 且断言全通过时，才能将对应 Spec / 报告标记为 `PASS` 或 `S5`。
4. **不要动未授权的业务代码**：本计划聚焦「测试验证 + UAT 跑次报告 + Spec 阶段收口」。若发现真实缺陷，记录复现步骤与报错原文，停下回报。

---

## 2. 执行步骤

### Task 0：环境自检

```bash
cd /Users/forrest/GitHub/project-lucy
git status -s
git branch --show-current
git rev-parse HEAD
node -v && npm -v
docker info | head -n 20
```

- 预期：`node`/`npm` 可用；若 `docker info` 报 daemon 未启动，先提示启动 OrbStack，继续完成 Task A（不阻塞单测）。

### Task A（对应 Agent A）：补跑 `LUCY-012`～`LUCY-015` 四个 FDE 回归单测

```bash
cd /Users/forrest/GitHub/project-lucy/webui
npx vitest run \
  server/__tests__/audit-export-n26.test.ts \
  server/__tests__/external-catalog-ec14-17.test.ts \
  server/__tests__/inferred-turn-sc11-16.test.ts \
  server/__tests__/large-schema-ls19-24.test.ts
```

- **记录要求**：完整保存每个测试文件的通过数/失败数/跳过数、耗时与当前 HEAD SHA。
- **通过后的动作**（仅在对应单测全绿时执行，在分支 `docs/fde-3b1c62af-s5-closure` 或独立 commit 提交）：
  1. `docs/specs/lucy-20261020-v2p5-audit-increment-spec.md`（`LUCY-012`）：在状态行补充 `2026-12-20` 回归验证结果；保留「G6 正式完整导出延期、≠ 可上线」既有边界。
  2. `docs/specs/lucy-20261113-external-catalog-column-read-spec.md`（`LUCY-013`）：如 `external-catalog-ec14-17.test.ts` 全绿，评估并将头部阶段由 `S1` 更新（保留 D5 边界说明与 G6 延期边界）。
  3. `docs/specs/lucy-20261117-inferred-turn-rebuild-yield-spec.md`（`LUCY-014`）：如 `inferred-turn-sc11-16.test.ts` 全绿，更新头部阶段与验证记录（保留 O3 未授权边界）。
  4. `docs/specs/lucy-20261115-large-schema-ingestion-spec.md`（`LUCY-015`）：如 `large-schema-ls19-24.test.ts` 全绿，更新头部阶段与验证记录（保留 D5 边界说明）。

### Task B（对应 Agent B）：执行 `LUCY-027`（`REQ-0286` + `REQ-0212`）隔离 Docker UAT

前提：`docker info` 正常（OrbStack 已运行）。

1. 按套件要求准备隔离 `lean` 栈：
   - 套件说明：`docs/qa/uat/suites/upgrade-restart-detail-readiness/suite.md`（`URD-R0`～`URD-07`）
   - 若同目录下已有 `cases.md` / `fixtures.md`，严格按用例执行。
2. 重点覆盖：
   - `URD-R0`：记录镜像摘要、完整 SHA、`gitDirty`、KTX 版本与初始基线代次
   - `URD-01`：升级/重启后只读自检产出准确状态，零自动写入、纯明细仍 fail-closed
   - `URD-02`：零变更重索引（`updated=0`）推进代次并显式标注「已重新确认代次；无内容变更」，原纯明细恢复成交
   - `URD-03`：`verificationCheckedAt` 刷新与 `reloadFinishedAt` 不伪造语义
   - `URD-04`：`runtime-status` / `publish-authority` / WebUI 三端口径一致
   - `URD-05`：脱敏与读取异常 fail-closed
   - `URD-06`：权限隔离与页面加载零自动 POST
   - `URD-07`：`REQ-0212` / `REQ-0225` / `REQ-0235` 回归臂与清理证明（不要用 `down -v` 误删持久化数据，按仓库惯例仅 `down --remove-orphans`）
3. 落盘跑次报告：
   - `docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md`
   - 若全部 PASS，再把 `docs/backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md` 和 `REQ-0212-detail-query-needs-sync-index-guidance.md` 的状态与报告链接回填（否则保持 `S4.1` 并列出失败/阻塞点）。

### Task C：产出简明回执供 Gemini 更新台账

执行完毕后，请输出（或写入 `docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/wave1-summary.md`）：

1. 实际执行的分支名、commit SHA、`git status -s`
2. Task A 四个单测文件的精确通过/失败/跳过数字与退出码
3. Task B 每个用例（`URD-R0`～`URD-07`）的 `PASS / FAIL / BLOCKED` 结论及清理命令结果
4. 如修改了任何 Spec/Backlog 文件，列出改动路径与新 commit SHA
5. 遇到的任何失败或环境阻塞原话
