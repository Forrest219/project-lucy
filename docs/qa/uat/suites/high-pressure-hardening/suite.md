# UAT-SUITE-HIGH-PRESSURE-HARDENING — 高压稳定性加固验收套件

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-HIGH-PRESSURE-HARDENING` |
| 总账 ID | **REQ-0213**（跨套件对靶：`REQ-0171`／`0172`／`0202`／`0189`） |
| 目标 | 在 `lucy-v0.40` 各批候选上验证：重 POST 不自动重试、请求级截止、交互重活准入、同键合并、MCP 上游分道准入、写路径与冷启动水位，以及数据门控项的开工判据 |
| 合同回链 | [Spec](../../../../specs/lucy-20261207-high-pressure-hardening-spec.md) v0.1 `SC-01`–`SC-12`；[REQ-0213](../../../../backlog/entries/REQ-0213-high-pressure-hardening.md)；性能关联 [UAT-SUITE-MCP-INQUIRY-PERF](../mcp-inquiry-performance/suite.md)（`UAT-MIP`）；压测基线 [UAT-SUITE-HIGH-WATERMARK-503-504-STRESS](../high-watermark-503-504-stress/suite.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| 跑次归档 | [runs/README.md](runs/README.md)；当前 [2026-12-08-0dd5bb6a-b3-qw](runs/2026-12-08-0dd5bb6a-b3-qw/report.md)（B3 快赢，**PASS WITH FINDINGS**）；前次 [2026-12-07-621fa6aa-b2](runs/2026-12-07-621fa6aa-b2/report.md)；[2026-12-07-f83fa719-b1](runs/2026-12-07-f83fa719-b1/report.md) |

## 必做环境

- 隔离 Docker Compose（`split + WAL`），`target-3m`，`2C/4Gi`；`target-10k` 仅 `HPH-08`。夹具与启动命令复用 [HWS fixtures](../high-watermark-503-504-stress/fixtures.md)，**务必带 `--no-build`**，严禁污染日常 demo 主卷。
- 全程伴随 `node scripts/uat/stability-sentinel.mjs --mode=gate`。
- WebUI 用例须真实前台 Chrome `1920×1080`，浏览器耗时与 API 耗时分列；MCP 用例须真实公开 MCP 入口与独立已授权凭据。`lean` 档一律 `BLOCKED`。

## 批次与用例

| 批次 | 用例 | 属性 |
|---|---|---|
| 前置 | `HPH-R0` | 必做：镜像冻结、水位 `check=0`、哨兵起跑 |
| B1 | `HPH-01`～`HPH-04`、`HPH-11`、`HPH-12` | 必做 |
| B2 | `HPH-07`、`HPH-08` | 必做 |
| B3 | `HPH-06`、`HPH-09` | 必做 |
| B4 | `HPH-05`、`HPH-10` | 数据门控：不满足开工判据则判「不开工，附数据」，不算失败 |

## 边界

- 登记 ≠ 执行；本套件 `PASS` ≠ 功能合同收口 ≠ 可上线；不替代 `REQ-0171`／`0172`／`0202` 各自套件。
- 仅覆盖已确权批次；未跑批次在 `INDEX.md` 如实标缺口，不得标整套 `PASS`。
- 凭据与口令只通过仓库外 `0600` 私有文件或环境变量注入，严禁写入 `runs/` 或截图说明。
