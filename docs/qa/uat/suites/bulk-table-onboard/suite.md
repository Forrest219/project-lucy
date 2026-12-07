# UAT-SUITE-BULK-TABLE-ONBOARD — 大批量选表导入／启用写韧性

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-BULK-TABLE-ONBOARD` |
| 总账 ID | **REQ-0162** |
| 目标 | 一次勾选 2000／5000 表：分批读结构、Manifest 末次 reload、启用表一次落盘可成交；写窗展示读零 `DISPLAY_SNAPSHOT_BUSY`；同窗 MCP 可用；可取消续跑 |
| 合同回链 | [Spec](../../../../specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md) SC-01–SC-08；[Plan](../../../../plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| 跑次 | [2026-12-07-cursor-bto-r2](runs/2026-12-07-cursor-bto-r2/report.md)｜测试台 **PASS**（隔离 `target-10k` 2C/4Gi，`gitDirty=false`，前台 Chromium 1920×1080 分列计时；`BTO-R0`＋`BTO-01`–`BTO-08` 全 9 项 PASS；[收口记录](../../../../reviews/2026-12-07-req0162-s5-closure-record.md)。仅覆盖 2k–5k 现行合同；≠ B 档 ≥8k 升档合同闭环；≠ 可上线）｜[2026-12-06-cursor-bto-r1](runs/2026-12-06-cursor-bto-r1/report.md)｜历史 **FAIL**（BTO-01 读结构超时风暴；BTO-02 BLOCKED；R0／03–08 有绿证），根因已在 r2 前修复并复验覆盖

## 必做环境

- 本机 Docker **规模档**（`uat:scale-baseline` 退出 0）或隔离 **target-3m**。
- BTO-01 须 ≥2000 可选表；BTO-02 须 ≥5000 可选表（缺水位＝`BLOCKED`，不得 lean 冒充 PASS）。
- 真实前台 Chrome 1920×1080；浏览器与接口耗时分列。
- BTO-07 含已授权 MCP 问数。

## 必做／可选

| 必做 | 可选 |
|---|---|
| BTO-R0、BTO-01…08 | BTO-09（target-3m 更严哨兵） |

## 边界

- 本套件 ≠ 功能合同收口 ≠ 可上线。
- 禁止把启用表拆成 N 次完整 PUT 当作通过路径。
- lean／缩表冒充不得 PASS。
