# IQC-v043 第二轮隔离栈记录（2026-12-18）

判定：**BLOCKED**（strict；live driver 已接入，IQC-R0 与 IQC-03 live PASS，其余 11 项 BLOCKED 并列稳定原因，不得整套 PASS）。完整报告见 [report.md](report.md)。

| 字段 | 值 |
|---|---|
| 结果槽 | `IQC-v043`（规格 v1.4） |
| runId | `iqc-v043-20261218-f55b9b68-r2` |
| 候选镜像 | `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（`v0.43.0` @ `f55b9b68`） |
| 改前 Base 镜像 | `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`（`954e7d14`，本轮未启动） |
| 隔离 compose | `lucy-iqc-v043-iso-20261218`（56118／58118／54118，lean 档，卷保留） |
| 真实宿主固定 | mcode cli 0.8.8（`minimax/DeepSeek-Flash` thinking）；Q4 分支已合入 main `2e9549c4` |
| 实名身份种子 | live seed exit 0，10/10 身份 provision（token 仅存 `/private/tmp/lucy-uat-20261218/iqc/secrets/identity-tokens.json`, 0600） |
| 清理 | 已 `down`（不加 `-v`），卷 `lucy-iqc-v043-iso-20261218_lucy-demo-data` 保留 |

## 目录导览

- `report.md`：正式登记报告（逐案结果、live 断言记录、阻塞原因、诚实边界、清理回执）。
- `prepare-manifest.json` → `prepare-check/` → `seed/` → `oracle/` → `run-manifest.resolved.json` → `resolved-check/` → `runner/`。
- `compose/docker-compose.image-override.yml`：隔离栈镜像覆盖（sha256 与冻结记录一致）。
- `environment/`：容器 inspect／ps、health／readyz、MCP 未鉴权探针、mcode 版本、卷清单、`cleanup.txt` 与 `post-cleanup.txt`。
- 产出脚本（main 工作区，未提交）：`scripts/uat/iqc-driver-lib.mjs`、`scripts/uat/iqc-live-cases.mjs`，修改 `scripts/uat/iqc-fixtures.mjs`（live seed）与 `scripts/uat/iqc-suite-runner.mjs`（接入 live driver）。
