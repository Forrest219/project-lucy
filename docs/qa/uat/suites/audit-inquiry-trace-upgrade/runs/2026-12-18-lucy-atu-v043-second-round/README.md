# ATU-v043 第二轮隔离栈记录（2026-12-18）

判定：**BLOCKED**（0.43 必做 15 项全部 BLOCKED；ATU-10 已移出本版）。完整报告见 [report.md](report.md)。

| 字段 | 值 |
|---|---|
| 结果槽 | `ATU-v043`（v1.3.2；必做 15 项） |
| runId | `atu-v043-20261218-f55b9b68-r2` |
| 候选镜像 | `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（`v0.43.0` @ `f55b9b68`） |
| 改前 Base 镜像 | `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`（`v0.42.3` @ `cdca3651`，本轮未启动） |
| 隔离 compose | `lucy-atu-v043-iso-20261218`（56120／58120／54120，2C/4Gi，scale 档，卷保留） |
| scale 实测 | `check-uat-scale-baseline.mjs` exit 0；7 天 `inferred_turns` = 19,586（≥10,000）；未抬 target-10k |
| 浏览器实测 | Chrome 159.0.8154.107 前台 1920×1080；`overallPass=false`（抽屉步骤失败） |
| 执行器同步 | `atu-fixtures.mjs`／`atu-suite-runner.mjs` 已按 v1.3.2 同步为 15 项（ATU-10 列为 excluded／deferred），单测通过 |
| 清理 | 已 `down`（不加 `-v`），卷 `lucy-atu-v043-iso-20261218_lucy-demo-data` 保留 |

## 目录导览

- `report.md`：正式登记报告（scale 实测、流水线尝试、逐案阻塞、浏览器实测、诚实边界、清理回执）。
- `prepare-manifest.json` + `prepare-check/check-prepare.json`：prepare 阶段官方校验 READY。
- `environment/pipeline-attempts/`：oracle／seed／runner 因 `expected.json` 未交付退出 2 的原样记录。
- `browser/`：真实前台 Chrome 证据与截图（`overallPass=false`，不是用例级证据）。
- `environment/`：容器与卷检查、HTTP／MCP 探测、scale 检查输出、`scale-seed.txt`、7 天 `inferred_turns` 统计、Chrome 版本、清理回执。
