# IQC-v043 首轮隔离栈记录（2026-12-18）

判定：**BLOCKED**（strict；IQC-R0 与 IQC-01–12 全部 BLOCKED，不得 PASS）。完整报告见 [report.md](report.md)。

| 字段 | 值 |
|---|---|
| 结果槽 | `IQC-v043`（规格 v1.4） |
| runId | `iqc-v043-20261218-f55b9b68-r1` |
| 候选镜像 | `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（`v0.43.0` @ `f55b9b68`） |
| 改前 Base 镜像 | `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`（`954e7d14`，本轮未启动） |
| 隔离 compose | `lucy-iqc-v043-iso-20261218`（56118／58118／54118，lean 档，卷保留） |
| 真实宿主固定 | mcode cli 0.8.8（`minimax/DeepSeek-Flash` thinking） |
| 清理 | 已 `down`（不加 `-v`），卷 `lucy-iqc-v043-iso-20261218_lucy-demo-data` 保留 |

## 目录导览

- `report.md`：正式登记报告（逐案结果、阻塞原因、清理回执）。
- `prepare-manifest.json` → `prepare-check/` → `seed/` → `oracle/` → `run-manifest.resolved.json` → `resolved-check/` → `runner/`：官方流水线按序落盘；`runner/result.json` 为 verdict=BLOCKED 原样输出。
- `compose/docker-compose.image-override.yml`：隔离栈镜像覆盖（只改 `lucy`／`lucy-data-init`）。
- `environment/`：容器检查、健康探测、MCP 未鉴权 401 探针、mcode 版本、卷清单、`cleanup.txt` 与 `post-cleanup.txt`。
