# REQ-030-108／P1-87 门禁速赢四项 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261130-gate-quick-wins-p187-spec.md`](../specs/lucy-20261130-gate-quick-wins-p187-spec.md) |
| Plan | [`docs/plans/lucy-20261130-gate-quick-wins-p187-plan.md`](../plans/lucy-20261130-gate-quick-wins-p187-plan.md) |
| 台账号 | **REQ-030-108**／P1-87 |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-04 关闭**（本机实现＋单测证据）。委托人通过「执行 S3／S4→S5 多 Agent 计划」明示推进本条实现与收口。本条收口**不表示可上线**；Q1 接通后 CI 全绿另账 |
| 授权链 | Spec／Plan 草案（wave1-108-draft）→ 计划执行授权（2026-11-30）→ Q1–Q4 落地 |

## 一、SC 证据

| SC | Q | 证据 |
|---|---|---|
| SC-01 | Q1 | [`.github/workflows/lucy-ci.yml`](../../.github/workflows/lucy-ci.yml)：`push` 含 `lucy-v0.35`；新增 `schedule: cron: "17 16 * * *"` |
| SC-02 | Q2 | 正式锚点目录改 [`docs/qa/perf-baselines/formal/`](../qa/perf-baselines/formal/)；`seed-release-perf-formal.mjs` 写入该路径；`release-perf-baseline.mts` 默认 `--previous`→`docs/qa/perf-baselines/formal/LATEST/report.json`（存在时） |
| SC-03 | Q3 | `upgrade-lucy.sh` 未设 `LUCY_MCP_COMPAT` 时 `export LUCY_MCP_COMPAT=1`；显式 `0` 醒目 SKIPPED；`upgrade-lucy.test.mjs` 断言默认开启与逃生文案 |
| SC-04 | Q4 | `PRESERVE_REL_PATHS` 增补 `security.sqlite`／wiki／semantic-layer／skills；snapshot 对 sqlite 记 `rows:`；`diffPreserveSnapshots` 表数回退判 shrink；单测覆盖 |

## 二、验证命令

```text
node --test scripts/upgrade/upgrade-lucy.test.mjs   # 23 pass（含 Q3／Q4 增量）
```

## 三、边界

- ≠ 可上线；≠ P1-86 镜像候选 L0／L1／L2 全量门禁
- ≠ 宣称 Actions schedule 已在远端跑过（需 push 后观察）
- 正式 `LATEST/report.json` 若尚未晋升，默认 previous 解析为空，须后续 `formal-seed` 补锚点（路径与默认解析已就位）
