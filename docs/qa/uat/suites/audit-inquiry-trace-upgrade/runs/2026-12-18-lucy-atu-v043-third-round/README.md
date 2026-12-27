# ATU-v043 第三轮隔离栈记录（2026-12-18）

判定：**BLOCKED**（0.43 必做 15 项全部 BLOCKED；ATU-10 已移出本版）。完整报告见 [report.md](report.md)。

| 字段 | 值 |
|---|---|
| 结果槽 | `ATU-v043`（v1.3.2；必做 15 项） |
| runId | `atu-v043-20261218-f55b9b68-r3` |
| 候选镜像 | `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（`v0.43.0` @ `f55b9b68`） |
| 改前 Base 镜像 | `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`（`v0.42.3` @ `cdca3651`，Base 采样已在隔离卷冻结） |
| 隔离 compose | `lucy-atu-v043-iso-20261218`（56120／58120／54120，2C/4Gi，scale 档，卷保留） |
| 冻结链 | `expected.json`（117 场景＝113 必做＋4 非出口 PERF）＋ resolved manifest 已补齐并独立审计 **46/46 AUDIT_PASS**（≠ UAT PASS）；官方 seed 实写 185 行；15 项必做 runner `--case all --strict` verdict=`BLOCKED`（exit 2） |
| scale 实测 | `check-uat-scale-baseline.mjs` exit 0；7 天 `inferred_turns` = 18,394（≥10,000）；未抬 target-10k |
| 浏览器实测 | Chrome 159.0.8154.107 前台 1920×1080；4 个粗步骤 `overallPass=true`（非用例级证据） |
| 清理 | 官方 cleanup CLI 回执 CLEANED（不实际删行，G11）；实际清理移除 185 行、删除临时管理员、还原 `access.yaml`、`down`（不加 `-v`）保留卷 `lucy-atu-v043-iso-20261218_lucy-demo-data` |

## 目录导览

- `report.md`：正式登记报告（冻结哈希、环境与 scale 实测、官方流水线记录、逐案阻塞、G1–G11 夹具缺口、诚实边界、清理回执）。
- `expected.json`：117 场景（113 必做＋4 非出口 PERF）＋ 15 caseIds ＋ deferredCases `["ATU-10"]`；所有 null 字段带 `nullReasons`（sha256 `6f15727e…`）。
- `fixture/scenario-plan.prewritten.json`：seed 前预写计划（sha256 `566d0f33…`）；`fixture-output/`：官方 seed 六份回传产物。
- `prepare-manifest.json` + `prepare-check/`：prepare 阶段官方校验 READY（`6e478145…`）。
- `oracle/` + `preflight/`：resolved manifest（`14be635e…`）与 resolved 阶段校验 READY。
- `audit/`：独立审计脚本与 `AUDIT_PASS` 46/46 结果（`expected-resolved-audit.json`／`.md`）。
- `case-evidence.json` + `runner/`：诚实 case-evidence（15 案例与 E1–E20 全 BLOCKED）与严格 runner 结果（exit 2、BLOCKED）。
- `cleanup/`：官方回执、实际清理结果、临时管理员删除、`access.yaml` 还原、`down` 输出与保留卷清单。
- `environment/`：容器与卷检查、health／readyz、身份验证、scale 检查与播种、7 天 `inferred_turns`；`browser/`：4 粗步骤前台 Chrome 证据；`baseline/`：改前 Base 采样与 CSV 哈希；`logs/`：各步骤 stdout／stderr。
