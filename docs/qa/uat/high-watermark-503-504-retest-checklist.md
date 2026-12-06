# 重定向：503／504 历史故障 × 高水位复测清单已升级为正式 UAT 套件

> 本清单已按委托人 2026-12-06 授权升级为可复用、带 `runs/` 历史归档与配对 Spec 的正式 UAT 套件；**正文唯一真源已迁至下方套件目录，本文件不再重复维护内容**：

- **正式 UAT 套件入口**：[`UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`](suites/high-watermark-503-504-stress/suite.md)（`REQ-0202`）
- **用例与硬红线（`HWS-R0`、`HWS-01`–`HWS-07`）**：[`cases.md`](suites/high-watermark-503-504-stress/cases.md)
- **环境与启动命令（`split + WAL` / `target-3m` / `4C·4Gi` vs `4C·8Gi` / `target-10k`）**：[`fixtures.md`](suites/high-watermark-503-504-stress/fixtures.md)
- **每次更新跑次归档与复制模板**：[`runs/README.md`](suites/high-watermark-503-504-stress/runs/README.md)
- **配对压测基准 Spec**：[`lucy-20261206-high-watermark-503-504-stress-suite-spec.md`](../../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)
