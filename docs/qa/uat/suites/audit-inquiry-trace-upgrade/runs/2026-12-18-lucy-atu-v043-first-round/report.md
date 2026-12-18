# ATU-v043 首轮隔离栈执行报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-18 |
| 结果槽 | `ATU-v043` |
| 规格 / 套件 | [Spec](../../../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) · [Suite](../../suite.md) v1.3.2 |
| 判定 | **BLOCKED**（0.43 必做 15 项＝ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E 全部 BLOCKED；ATU-10 已移出本版，不计入亦不执行） |
| runId | `atu-v043-20261218-f55b9b68-r1` |
| 候选镜像 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` · commit `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（v0.43.0／KTX 0.16.0） |
| 改前 Base | `project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651` · `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3` · commit `cdca3651794ff2c2c7f34adbfc78cc33eed8def6`（已冻结登记；**本轮未启动 Base 栈，未生成 Leg 改前记录与 Base 首屏／CSV 哈希**） |
| 隔离 compose 项目 | `lucy-atu-v043-iso-20261218`（WebUI 56120／MCP proxy 58120／MySQL 54120；`2C/4Gi`，compose override ＋customer-stability 叠加） |
| 隔离卷 | `lucy-atu-v043-iso-20261218_lucy-demo-data`（scale 档，由既有 `lucy-w1a-scale_lucy-demo-data` `cp -a` 克隆；结束后保留） |
| 真实浏览器 | 前台 Chrome `159.0.8154.107`，headed 1920×1080 |
| 依据 | [Q1–Q6 裁决记录](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md) |

## 环境与 scale 档实测

- 三份 compose 输入：`deploy/compose/docker-compose.demo.yml`（sha256 `bf49a5ec91e66ad5572f6218efd0c607ccc83501d2ed0933b75910868203af0c`）、`deploy/compose/docker-compose.customer-stability.yml`（sha256 `e942ec985b000690ac653bc6a4fe5f0d9c92a3a25f452ea583c58bdabd74a2b4`）、镜像 override（sha256 `c31ba20501489876f21a383cdf61ac844bb6787d2d7b593234f6b9153076ecee`，归档于 `compose/`）。
- 实测容器 HostConfig：Memory `4294967296`（4Gi）、NanoCpus `2000000000`（2C）；`/api/health` 与 `/api/readyz` 均 200，readyz 报告 `lucyVersion=0.43.0`、`gitSha=f55b9b68…`、`ktxRuntime.ready=true`。
- 既有 scale 卷克隆后 MySQL 表数为 0，执行 `bash scripts/uat/seed-large-schema-fixtures.sh mysql` 补齐（1201 表，含 `w_1000`）；复跑 `check-uat-scale-baseline.mjs` **退出 0**：审计全历史 1,010,722 PASS、30 天 195,694 WARN，角色 224／Agent 563／Wiki 501／Skill 128；2 项 Hive 检查 SKIPPED（无 Hive 服务）。**未抬 target-10k**。
- 隔离卷内 7 天 `inferred_turns` = **19,773**（≥10,000）；全量 `inferred_turns` = 165,415；`access_log` = 1,011,571；`conversation_turns` = 365（查询时间 2026-12-18T07:29:28Z，见 `environment/inferred-turns-7d.json`）。
- MCP `/mcp` 未鉴权 `ping` 返回 HTTP **401**（customer 模式需 bearer）；未绕过鉴权。
- 为使前台浏览器可访问 WebUI，本轮仅在**隔离 clone 卷**内把旧 `admins.yaml` 与安全库改名备份，经 `POST /api/auth/bootstrap` 创建 owner `atuadmin` 后登录；管理员口令只存本机私有临时目录，未写入文档。源卷 `lucy-w1a-scale_lucy-demo-data` 未写入。

## 官方流水线尝试记录

| 步骤 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| prepare 校验 | `node scripts/uat/atu-fixtures.mjs check --phase prepare --manifest <run>/prepare-manifest.json --out <run>/prepare-check` | 0 | `prepare-check/check-prepare.json`：`verdict=READY`、`prepareManifestSha256=96df63bab4f3d40a7413dc230ab5ac03ef8d1ecf7c0f765d1694a0ab26c32788`、errors=[] |
| oracle | `node scripts/uat/atu-fixtures.mjs oracle --manifest <run>/prepare-manifest.json --out <out>` | **2** | stderr：`oracle requires --expected <expected.json>` |
| seed | `node scripts/uat/atu-fixtures.mjs seed --manifest <run>/prepare-manifest.json --out <out>` | **2** | stderr：`seed requires --expected <expected.json>` |
| runner | `node scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <run>/prepare-manifest.json --case all --strict --out <out>` | **2** | stderr：`--expected <expected.json> is required` |

`environment/pipeline-attempts/` 保存上述三次尝试的 stdout／stderr／exit 原样文件。**本轮未生成 `expected.json`、未生成 resolved manifest、未生成 `caseEvidencePath`，也未伪造这些文件。**

## 逐案结果（0.43 必做 15 项全部 BLOCKED）

| Case | 状态 | 阻塞依据 |
|---|---|---|
| ATU-R0 | BLOCKED | 无 resolved manifest（`expected.json` 未交付，runner 退出 2） |
| ATU-01 | BLOCKED | 128 个场景计划未交付 `expected.json`；5 类身份未 provision；live fixture driver 缺失 |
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
| ATU-D | BLOCKED | `Dto` 契约工件待实现；现有 runner 的 `contract.caseIds` 仍为 16 项旧实现，尚未按 v1.3.2 同步为 15 项出口 |
| ATU-E | BLOCKED | E1–E20 元素证据依赖 `caseEvidencePath` 与 resolved manifest，均未产出 |

## 阻塞原因与诚实边界

- **`expected.json` 未交付**：`atu-fixtures`／`atu-suite-runner` 要求 `--expected`（128 个 `ATU_REQUIRED_SCENARIO_IDS` 的输入／动作与可对照期望）。本轮不伪造 expected，也不手写 resolved manifest，因此官方流水线无法进入 seed／oracle／runner 实质阶段。
- **resolved manifest 必填材料未取得**：`environment.serviceContainerIds`／`volumes`／`scaleCheckArtifact`（本轮已具备可归档材料）、`browser` 元数据、`baseline` 采样（首屏与 `turnsSha256`／`callsSha256`，未启动 Base）、`fixtures`（seed plan／expected／object bindings）、`preparedArtifacts` 等未全部就绪，且 `resolvedInputs` 未填。
- **身份矩阵未 provision**：`auditReader`／`noAuditReader`／`interactiveMcp`／`integrationMcp`／`probeMcp` 五类身份仅以 `not_provisioned_first_round` 记录，未创建角色／Token／权限指纹。
- **执行器版本未同步**：当前工作区的 `atu-suite-runner.mjs` 仍为 v1.3.1 的 16 项 `ATU_CASE_SET`（含 ATU-10），`check --phase resolved` 与 `--case all` 尚未按 v1.3.2 改为 15 项；suite 文档已注明该同步属后续执行阶段工作。本轮未改执行器代码。
- **浏览器证据不等于用例通过**：`atu-browser-evidence.mjs` 实跑退出 0 但 `overallPass=false`。它只覆盖 4 个粗步骤（不是 ATU 用例级判据），且抽屉步骤失败，不能计入任何 case 的 PASS：
  - `initialLoad` pass（首屏加载 5796 ms，导航链接 29 个）
  - `turnsAllList` pass（3 ms，行数 1）
  - `callsTab` pass（38 ms，行数 1）
  - `turnDrawerAndNoTableFlicker` **fail**（15338 ms，`drawerHasTraceContent=false`）
  - `consoleErrors`／`pageErrors`／`failedRequests` 均为空
- **无 Base 对照**：ATU-09 Leg 改前记录、首屏与 CSV Base 哈希均未生成；Q5 冻结的 Base 镜像仅登记未启动。
- **无逐案外部证据**：`outputSlots.caseEvidencePath` 计划文件未产出，runner 即使具备 expected 也会将非 R0 用例判 BLOCKED。
- **未用替代物冒充**：本报告不含任何 PASS；未以 CR、单测、API 探针、历史非验收参考跑次（2026-12-17 subset-real／Wave 3 checkpoint）代填本槽。
- **敏感信息**：bootstrap token 与管理员口令仅存 `/private/tmp/lucy-uat-20261218/`（0700/0600），未进入本目录或任何可跟踪文件。

## 清理回执

- 执行 `docker compose -p lucy-atu-v043-iso-20261218 -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -f <override> down`（**未加 `-v`**），exit 0；容器 `lucy`、`demo-db`、`lucy-data-init` 与网络已移除（见 `environment/cleanup.txt`）。
- 卷 `lucy-atu-v043-iso-20261218_lucy-demo-data` **保留**；既有 `lucy-w1a-scale_lucy-demo-data` 未删除、未修改（见 `environment/post-cleanup.txt`）。

## 证据索引

- `prepare-manifest.json`（sha256 `96df63bab4f3d40a7413dc230ab5ac03ef8d1ecf7c0f765d1694a0ab26c32788`）· `prepare-check/check-prepare.json`
- `browser/atu-v043-browser-evidence.json` · `atu-01-turns-list.png` · `atu-02-turn-drawer.png`
- `compose/docker-compose.image-override.yml`
- `environment/`：`docker-inspect-atu.json` · `docker-ps.jsonl` · `http-probes.txt` · `mcp-unauth-probe.txt` · `readyz-atu.json` · `scale-check.txt`（sha256 `b4be04d46350c613a8765173c921b0797cab032d921f980fc5b3cc34350aa6ff`） · `inferred-turns-7d.json` · `chrome-version.txt` · `isolated-volumes.txt` · `pipeline-attempts/` · `cleanup.txt` · `post-cleanup.txt`
- 目录导览：`README.md`。
