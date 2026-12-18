# ATU-v043 第二轮隔离栈执行报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-18 |
| 结果槽 | `ATU-v043` |
| 规格 / 套件 | [Spec](../../../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) · [Suite](../../suite.md) v1.3.2 |
| 判定 | **BLOCKED**（0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E 全部 BLOCKED；ATU-10 已移出本版，不计入亦不执行） |
| runId | `atu-v043-20261218-f55b9b68-r2` |
| 候选镜像 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` · commit `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（v0.43.0／KTX 0.16.0） |
| 改前 Base | `project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651` · `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3` · commit `cdca3651794ff2c2c7f34adbfc78cc33eed8def6`（已冻结登记；**本轮未启动 Base 栈，未生成 Leg 改前记录与 Base 首屏／CSV 哈希**） |
| 隔离 compose 项目 | `lucy-atu-v043-iso-20261218`（WebUI 56120／MCP proxy 58120／MySQL 54120；`2C/4Gi`，compose override ＋customer-stability 叠加） |
| 隔离卷 | `lucy-atu-v043-iso-20261218_lucy-demo-data`（scale 档，来自首轮保留卷；结束后保留） |
| 真实浏览器 | 前台 Chrome `159.0.8154.107`，headed 1920×1080 |
| 依据 | [Q1–Q6 裁决记录](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md) |

## 本轮变更（host-side UAT 夹具，未改产品运行代码与冻结镜像）

- `scripts/uat/atu-fixtures.mjs`：`ATU_SPEC_VERSION=v1.3.2`；`ATU_CASE_SET` 精确 15 项（ATU-10 移出）；新增 `ATU_DEFERRED_043_CASES=["ATU-10"]`、`ATU_NON_EXIT_SCENARIO_IDS`（PERF-* 非 0.43 出口）；`ATU_REQUIRED_SCENARIO_IDS` 降为 113 项；`validateResolvedManifest`／`validateExpectedManifest` 要求 15 项并禁含 ATU-10、要求 excludedCases 声明 ATU-10。
- `scripts/uat/atu-suite-runner.mjs`：`parseSelectedCases` 显式拒绝 ATU-10（v0.44／独立任务）；result 增加 `deferredCases:["ATU-10"]`。
- `scripts/uat/atu-seed.mjs`：PERF 组标 `exitScope:"non_043_debug"` 注释与夹具说明。
- 单测：`node --test scripts/uat/__tests__/atu-harness.test.mjs scripts/uat/__tests__/atu-seed.test.mjs` 9/9 通过；`node --test scripts/uat/__tests__/iqc-harness.test.mjs` 16/16 通过。单测仅作夹具自检，不代填用例证据。

## 环境与 scale 档实测

- 三份 compose 输入同冻结记录；实测容器镜像 digest ＝候选 `sha256:2d1eb4bc…`，HostConfig Memory `4294967296`（4Gi）、NanoCpus `2000000000`（2C）；`/api/health` 与 `/api/readyz` 均 200，readyz 报告 `lucyVersion=0.43.0`、`gitSha=f55b9b68…`、`ktxRuntime.ready=true`。
- 保留卷复起后 MySQL 夹具表为 0（首轮 MySQL 数据不在 named volume 中）；执行 `bash scripts/uat/seed-large-schema-fixtures.sh mysql` **exit 0** 补齐（1201 表，含 `w_1000`）后复跑 `node scripts/uat/check-uat-scale-baseline.mjs` **exit 0** PASS：审计全历史 1,010,726 PASS、30 天 195,602 WARN，角色 224／Agent 563／Wiki 501／Skill 128；2 项 Hive 检查 SKIPPED（无 Hive 服务）。**未抬 target-10k**。
- 隔离卷 7 天 `inferred_turns` = **19,586**（≥10,000）；全量 `inferred_turns` = 165,416；`conversation_turns` = 365；`access_log` = 1,011,573（查询时间 2026-12-18T08:05:13Z，见 `environment/inferred-turns-7d.json`）。
- MCP `/mcp` 未鉴权 `ping` 返回 HTTP **401**；未绕过鉴权。

## 官方流水线尝试记录

| 步骤 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| prepare 校验 | `node scripts/uat/atu-fixtures.mjs check --phase prepare --manifest <run>/prepare-manifest.json --out <run>/prepare-check` | 0 | `prepare-check/check-prepare.json`：`verdict=READY`、`prepareManifestSha256=6f4193c2e0a3771c4ac881b9a95d159e46a1d933b974487dd41db5ed18ddcc6b`、errors=[] |
| oracle | `node scripts/uat/atu-fixtures.mjs oracle --manifest <run>/prepare-manifest.json --out <out>` | **2** | stderr：`oracle requires --expected <expected.json>` |
| seed | `node scripts/uat/atu-fixtures.mjs seed --manifest <run>/prepare-manifest.json --out <out>` | **2** | stderr：`seed requires --expected <expected.json>` |
| runner | `node scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <run>/prepare-manifest.json --case all --strict --out <out>` | **2** | stderr：`--expected <expected.json> is required` |

`environment/pipeline-attempts/` 保存三次尝试的 stdout／stderr／exit 原样文件。**本轮仍未生成 `expected.json`、resolved manifest、`caseEvidencePath`，也未伪造这些文件。**

## 逐案结果（0.43 必做 15 项全部 BLOCKED）

| Case | 状态 | 阻塞依据 |
|---|---|---|
| ATU-R0 | BLOCKED | 无 resolved manifest（`expected.json` 未交付，runner 退出 2） |
| ATU-01 | BLOCKED | 128 场景计划未交付 `expected.json`；5 类身份未 provision；live fixture driver 缺失 |
| ATU-02 | BLOCKED | 同上；无 resolved manifest |
| ATU-03 | BLOCKED | 同上；`Sh` 结果形态场景计划未交付 |
| ATU-04 | BLOCKED | 同上 |
| ATU-05 | BLOCKED | 同上；`Dto` 契约工件待实现，`STEP-*`／`Ff` 场景驱动未验证 |
| ATU-06 | BLOCKED | 同上 |
| ATU-07 | BLOCKED | 同上 |
| ATU-08 | BLOCKED | 同上 |
| ATU-09 | BLOCKED | 同上；无 Base 栈与 Leg 改前记录 |
| ATU-11 | BLOCKED | 同上；`Gap`／`Exp`／`Em`／`Tr`／`Dl` 基建未验证；`READONLY-MCP` 场景驱动缺失 |
| ATU-12 | BLOCKED | 同上 |
| ATU-13 | BLOCKED | 同上；深链接与错误／空态夹具未验证 |
| ATU-D | BLOCKED | `Dto` 契约工件待实现；runner 已按 v1.3.2 同步为 15 项并将 ATU-10 列为 deferred／excluded，但契约工件与场景执行仍缺 |
| ATU-E | BLOCKED | E1–E20 元素证据依赖 `caseEvidencePath` 与 resolved manifest，均未产出 |

## 阻塞原因与诚实边界

- **`expected.json` 仍未交付**：`atu-fixtures`／`atu-suite-runner` 要求 `--expected`（113 个 0.43 必做场景＋非出口 PERF 调试场景的输入／动作与期望）。本轮不伪造 expected，也不手写 resolved manifest，官方流水线仍无法进入 seed／oracle／runner 实质阶段。
- **resolved manifest 必填材料未取得**：`environment.serviceContainerIds`／`volumes`／`scaleCheckArtifact`、`browser` 元数据、`baseline` 采样、`fixtures`、`preparedArtifacts`、`resolvedInputs` 等未全部就绪。
- **身份矩阵未 provision**：`auditReader`／`noAuditReader`／`interactiveMcp`／`integrationMcp`／`probeMcp` 五类身份未创建角色／Token／权限指纹。
- **执行器已同步但无 live 用例证据**：`atu-suite-runner.mjs` 与 `atu-fixtures.mjs` 现为 v1.3.2 15 项（ATU-10 拒绝并记 `deferredCases`）；单测 9/9 通过仅证明夹具与判定器代码正确，不计入任何 ATU 用例 PASS。
- **浏览器证据不等于用例通过**：`atu-browser-evidence.mjs` 实跑退出 0 但 `overallPass=false`。它只覆盖 4 个粗步骤（不是 ATU 用例级判据），抽屉步骤失败：
  - `initialLoad` pass（首屏加载 5963 ms，导航链接 29 个）
  - `turnsAllList` pass（3 ms，行数 1）
  - `callsTab` pass（43 ms，行数 1）
  - `turnDrawerAndNoTableFlicker` **fail**（15343 ms，`drawerHasTraceContent=false`）
  - `consoleErrors`／`pageErrors`／`failedRequests` 均为空
- **无 Base 对照与逐案外部证据**：ATU-09 Leg 改前记录、首屏与 CSV Base 哈希未生成；`outputSlots.caseEvidencePath` 计划文件未产出。
- **未用替代物冒充**：本报告不含任何 PASS；未以 CR、单测、API 探针或 12-17 非验收参考跑次代填本槽。
- **敏感信息**：bootstrap token 与管理员口令仅存 `/private/tmp/lucy-uat-20261218/`（0700/0600），未进入本目录或任何可跟踪文件。

## 清理回执

- 执行 `docker compose -p lucy-atu-v043-iso-20261218 -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -f <override> down`（**未加 `-v`**），exit 0；容器 `lucy`、`demo-db`、`lucy-data-init` 与网络已移除（见 `environment/cleanup.txt`）。
- 卷 `lucy-atu-v043-iso-20261218_lucy-demo-data` **保留**；既有 `lucy-w1a-scale_lucy-demo-data` 未删除、未修改（见 `environment/post-cleanup.txt`）。

## 证据索引

- `prepare-manifest.json` · `prepare-check/` · `environment/pipeline-attempts/` · `browser/`
- `compose/docker-compose.image-override.yml`（sha256 `c31ba205…`）
- `environment/`：`docker-inspect-atu.json` · `docker-ps.jsonl` · `health-atu.json` · `readyz-atu.json` · `http-probes.txt` · `mcp-unauth-probe.txt` · `scale-seed.txt` · `scale-check.txt` · `scale-check.exit.txt` · `inferred-turns-7d.json` · `chrome-version.txt` · `isolated-volumes.txt` · `cleanup.txt` · `post-cleanup.txt`
