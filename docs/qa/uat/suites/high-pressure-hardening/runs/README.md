# 跑次归档 — UAT-SUITE-HIGH-PRESSURE-HARDENING

每批候选执行本套件，在此目录新建独立跑次文件 `YYYY-MM-DD-<executor>-<tag>.md`（禁止覆盖历史跑次），并在 [`INDEX.md`](../../../INDEX.md) 更新最近跑次指针与总判定。

## 跑次历史

| 日期 | 跑次文件 | `gitSha` / 镜像摘要 | 覆盖批次 | 资源档 | 哨兵退出码 | 判定 |
|---|---|---|---|---|---:|---|
| 2026-12-08 | [2026-12-08-0dd5bb6a-b3-qw/report.md](2026-12-08-0dd5bb6a-b3-qw/report.md) | `0dd5bb6a`（`gitDirty=false`）／`sha256:09937de4…` | B3 快赢＋B1/B2 引用＋B4 不开工 | `target-3m` · `2C/4Gi`（HWS-04 临时 `4C/4Gi`） | 分项见报告（fork A 强杀豁免；pages `event_loop_max` FINDING） | **PASS WITH FINDINGS** |
| 2026-12-07 | [2026-12-07-621fa6aa-b2/report.md](2026-12-07-621fa6aa-b2/report.md) | `621fa6aa`（`gitDirty=false`）／`sha256:fb3e65f6…` | B2：`HPH-07`／`HPH-08`＋`HWS-01`／`HWS-02`／`HWS-06` | `target-3m` 与 `target-10k` · `2C/4Gi` | `HWS-01`／`HWS-02`／`HPH-07` 通过轮为 `0`；`HWS-06` 哨兵 `0`，脚本总判定 FAIL | **NOT PASS** |
| 2026-12-07 | [2026-12-07-f83fa719-b1/report.md](2026-12-07-f83fa719-b1/report.md) | `f83fa719`（`gitDirty=false`）／`sha256:c1fa8017…` | B1 全 6 项（`HPH-01/02/03/04/11/12`）＋`HPH-R0`＋`HWS-01/03` | `target-3m` · `2C/4Gi` | B1 分项全 `0`（写前对照 `HWS-01`=`1`） | **NOT PASS**（B1 覆盖 8/8 PASS；`HWS-01` 写前峰值 612.25 MiB） |

---

## 新建跑次模板

```markdown
# YYYY-MM-DD — 高压稳定性加固验收（<tag>）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-HIGH-PRESSURE-HARDENING` / **REQ-0213** |
| 日期 / 执行人 | YYYY-MM-DD / <name> |
| 候选构建 | `gitSha=<sha>`（`gitDirty=<0|1>`）｜`imageId=<sha256:...>` |
| 覆盖批次 | B1（／B2／B3／B4） |
| 伴随哨兵 | `stability-sentinel --mode=gate` 退出码 = `<0|1>`；`summary.json` = `inbox/...` |
| 关联 MIP | [UAT-SUITE-MCP-INQUIRY-PERF](../../mcp-inquiry-performance/suite.md)（`UAT-MIP`） |
| 总判定 | **PASS** / **PASS WITH GAP** / **NOT PASS** / **FAIL** / **BLOCKED**（≠ 功能合同收口；≠ 可上线） |

## WebUI 计时索引（前台 Chrome 1920×1080）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---:|---:|
| HPH-01 行级策略页失败态 | 前台 | <ms> ms | <ms> ms |

## 用例结果明细

| 用例 | 水位 / 资源档 | 结果 | 约束生效臂 | 合法单用户臂 | 关键观测 |
|---|---|---|---|---|---|
| HPH-R0 | `target-3m` · `2C/4Gi` | | — | — | `check:target-3m` exit= |
| HPH-01 | `target-3m` · `2C/4Gi` | | | | 请求数、失败态 ms |
```
