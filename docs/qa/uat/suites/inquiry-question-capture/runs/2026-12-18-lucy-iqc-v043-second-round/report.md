# IQC-v043 第二轮隔离栈执行报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-18 |
| 结果槽 | `IQC-v043` |
| 规格 / 文档版 | [Spec](../../../../../../specs/lucy-20261209-inquiry-question-capture-spec.md) · [Suite](../../suite.md) v1.4 |
| 判定 | **BLOCKED**（strict=true，partial=false；IQC-R0 PASS、IQC-03 PASS，其余 11 项 BLOCKED；任一必做 BLOCKED 整套不得 PASS／PASS WITH GAP） |
| runId | `iqc-v043-20261218-f55b9b68-r2` |
| 候选镜像 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` · commit `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（v0.43.0／KTX 0.16.0） |
| 改前 Base | `project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14` · `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988` · commit `954e7d14b588faa990e0375dd75d1f38431320a5`（已冻结登记；**本轮未启动 Base 栈，未采集 Base oracle**） |
| 隔离 compose 项目 | `lucy-iqc-v043-iso-20261218`（WebUI 56118／MCP proxy 58118／MySQL 54118） |
| 隔离卷 | `lucy-iqc-v043-iso-20261218_lucy-demo-data`（lean 档，首轮保留后复用，结束后继续保留） |
| 真实宿主固定 | mcode cli 0.8.8（`/Users/zhangxingchen/.minimax-code/bin/mcode`，`minimax/DeepSeek-Flash` variant `thinking`）；Q4 适配分支 `feat/iqc-host-capture-mcode` 已本地 `--no-ff` 合入 main（merge commit `2e9549c4`，前置 `487ffcc8`） |
| 依据 | [Q1–Q6 裁决记录](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md) |

## 本轮变更（host-side UAT 夹具，未改产品运行代码与冻结镜像）

- `scripts/uat/iqc-driver-lib.mjs`（新增）：MCP 客户端（bearer／`x-lucy-turn-id`／`mcp-session-id`）、容器内 SQLite 只读/写、access.yaml 读写、health 等待与重启、私有 token 文件加载；明文 token 不进入证据。
- `scripts/uat/iqc-fixtures.mjs`：seed 改为真实 live provision（写隔离 `/data/lucy/webui/config/access.yaml` 的 10 个 `iqc_v043_*` 用户与 2 角色、重启待策略编译生效、逐身份 init＋tools/list 验证、写私有 token 文件）；保留 `IQC_ALLOW_METADATA_ONLY_SEED=1` 仅用于元数据单测，无容器时 live seed 必须 exit 2。
- `scripts/uat/iqc-live-cases.mjs`（新增）：live 用例驱动。可 live 的断言逐条实跑并记录；缺失夹具/基线/故障点的子断言登记稳定 reason code，不伪造 PASS。
- `scripts/uat/iqc-suite-runner.mjs`：接入 live driver（`--secrets-dir`／`--tokens-file` 或环境变量）；无 token 文件时保持旧的无鉴权 R0 探针行为（兼容单测）；live 驱动异常记 BLOCKED `live_driver_exception:*`。
- 单测：`node --test scripts/uat/__tests__/iqc-harness.test.mjs` 16/16 通过。

## 环境（实测）

- 隔离栈从保留卷启动，`/api/health` 与 `/api/readyz` 均 200；readyz 报告 `lucyVersion=0.43.0`、`gitSha=f55b9b68…`、`ktxRuntime.ready=true`、`policy.healthy=true`。
- 容器 `.Image` ＝候选冻结 digest `sha256:2d1eb4bc…`（R0 断言通过）。
- live seed：`seed-metadata.json` 记录 `live=true`、`restarted=false`（配置未变，10 身份已在首轮保留卷中生效）、10/10 身份 init/tools/list 均 200；`policyVersion=8b0e09b7…`、`configDigest=f289b6f8…`。
- MCP `/mcp` 未鉴权 `ping` 返回 HTTP 401（customer 模式需 bearer）；所有 live 用例均用私有 token 文件的 bearer 鉴权，未绕过鉴权。

## 官方流水线执行记录（均在本 run 目录落盘）

| 步骤 | 命令（项目根目录） | 退出码 | 产物 |
|---|---|---|---|
| prepare 校验 | `node scripts/uat/iqc-fixtures.mjs check --phase prepare --manifest <run>/prepare-manifest.json --out <run>/prepare-check` | 0 | `prepare-check/result.json` |
| live seed | `IQC_SECRETS_DIR=/private/tmp/lucy-uat-20261218/iqc/secrets node scripts/uat/iqc-fixtures.mjs seed --manifest <run>/prepare-manifest.json --out <run>/seed` | 0 | `seed/seed-metadata.json`（live=true，10 身份 provision） |
| oracle | `node scripts/uat/iqc-fixtures.mjs oracle --manifest <run>/prepare-manifest.json --out <run>/oracle/expected.json` | 0 | `oracle/expected.json`（sha256 `58a67f7e…`；oracleSha256 `9e1ac80f…`） |
| resolved 校验 | `node scripts/uat/iqc-fixtures.mjs check --phase resolved --manifest <run>/run-manifest.resolved.json --out <run>/resolved-check` | 0 | `resolved-check/result.json` |
| 官方 runner | `IQC_SECRETS_DIR=… node scripts/uat/iqc-suite-runner.mjs --profile v043 --manifest <run>/run-manifest.resolved.json --expected <run>/oracle/expected.json --case all --strict --out <run>/runner` | **2**（verdict **BLOCKED**） | `runner/result.json`（sha256 `5564a7b6…`）、`runner/evidence-index.jsonl` |

关键指纹：`prepare-manifest.json` sha256 `c169f43f5ab6d4836f8a13b244dde47b2760dc1a74e3416a599b260a6df4bc00`；`run-manifest.resolved.json` sha256 `08a652feb5f50b0abae72a85999e529223001bdbae61a793d1f79a5f7c2b90b3`；caseSetDigest `6037556545cea3241d4c0a2dc49a152fa3d4454bfa2336506e84caad298e91b3`；fixtureDigest `3f3754c01420dca11e0a65804be7e7740ed62f905ff51210e34ef1a2fd350db9`。resolved manifest 中 10 身份 `provisioned:true`（来自 live seed 回执）；oracle expected 仍按 prepare 生成（identities `provisioned:false` 为声明值）。

## 逐案结果（runner/result.json 原样登记）

| Case | 状态 | 原因 | live 检查 |
|---|---|---|---|
| IQC-R0 | **PASS** | — | 13 项：容器镜像 digest 与候选一致、容器运行、health/ktx/policy ready、10 身份 init＋tools/list 全 200 |
| IQC-01 | BLOCKED | `browse_only_identity_fixture_not_constructible:ID-B(lucy_catalog_hidden_by_allowedToolNames)` | 8 项实跑通过：ID-I 列出/调用仅登记 begin、新增 1 行 `capture_path=begin` 来源 `reported`、关联键与行一致、缺 `intentSummary` 参数错误、ID-B 不列 begin 且调用被拒、其余身份 tools/list 已记录；缺 ID-D/ID-AD deny_tools、ID-U unknown、ID-A active 绑定 oracle、ID-N 未绑定令牌、ID-F 翻转及 K 作用域/预算夹具 |
| IQC-02 | BLOCKED | `journey_file_fixture_missing:J(permission_on_off_journeys,gate_oracle)` | 16 项实跑通过：ID-I 首个带 `question` 的 `lucy_query` 新增 1 行 `capture_path=param`、随后 3 次不带 `question` 调用同挂该行、调用流水/登记请求/trace/容器日志/其他问询行对唯一标记与 `question`/`followUp` 键 0 命中；缺 J 旅程文件与 ID-A active begin 绑定/故障/D9 夹具 |
| IQC-03 | **PASS** | — | 9 项实跑通过：首条 `new`；同文本未声明归并不新增；请求 ID 重发不新增且仍返回 A；不同文本新增 `unspecified` 且前序/前序问询 ID 快照正确；重发 B 仍归 A；同请求 ID 不同内容按新请求处理；`followUp=true` 新增 `follow_up`；当前问询最后活动回填 31 分钟后同文本新增 |
| IQC-04 | BLOCKED | `upstream_observation_and_row_policy_fixture_missing:IQC-04` | 0（夹具 U/R 未交付） |
| IQC-05 | BLOCKED | `budget_fixture_missing:IQC-05` | 0（夹具 B 未交付，含 stable/legacy 两作用域） |
| IQC-06 | BLOCKED | `budget_baseline_fixture_missing:IQC-06` | 8 项实跑通过：同身份同会话合法关联键 `confirmed`；跨身份/跨会话/伪造 `x-lucy-session-id` 均 `conflict` 且不挂他人问询并照常执行；无会话 ID 记 `session_missing` 且照常执行；过期（25h 回填）与已删除关联键均 `conflict`；缺预算对比基线 |
| IQC-07 | BLOCKED | `proxy_restart_flow_not_driven:IQC-07` | 5 项实跑通过：5 个并发同文本只生成 1 条；2 个并发不同文本各 1 条且前序无交叉（事务串行下第二条为 `unspecified` 链到第一条）；回填满 24h 后不带 `question` 不再挂到该问询；无会话 ID 两次同文本各成一条且均标 `session_missing`；缺 Proxy 重启流程驱动 |
| IQC-08 | BLOCKED | `baseline_comparison_missing:IQC-08` | 0（改前镜像对比未执行） |
| IQC-09 | BLOCKED | `journey_privacy_retention_fixture_missing:J(privacy_off_instance,journey_gate,8001_source_name),T(365d_retention_backfill)` | 16 项实跑通过：Q 全部样本经参数路径逐字存储（换行/连续空格/引号/反斜杠/NFC）；8,001 码点经参数与 begin 均成功并保存前 8,000 码点、记截断与原始长度；凭据清洗命中 3/2 且邮箱与手机号原样；缺隐私关闭实例、旅程闸门与 365 天保留清理夹具 |
| IQC-10 | BLOCKED | `legacy_row_and_watermark_fixture_missing:IQC-10(legacy_null_rows,ATU-02_03_watermark,probe_sequence_source_fixture)` | 5 项实跑通过：ID-G 调用 `integration` 且问询 base/current 均 `integration`；ID-P 调用 `probe`、问询 base 保持 `interactive` 而 current 升为 `probe`；客户端自报 `probe-client` 不改类别；缺旧行 NULL、水位与五种序列来源夹具 |
| IQC-11 | BLOCKED | `performance_baseline_missing:IQC-11` | 0（M 产品专项测程与改前测程未交付） |
| IQC-12 | BLOCKED | `host_fixture_missing:IQC-12` | 0（Q4 适配已合入且单测通过，但 Base 臂与正式 mcode 宿主跑次未执行） |

## 阻塞原因与诚实边界

- **可 live 的断言已全部实跑**：本轮没有 FAIL；R0 与 IQC-03 的全部断言 live 通过。其余 11 项各自的原因码均来自未交付的夹具/基线/故障点，而不是执行失败。
- **ID-B 仅浏览身份未能按夹具定义构造**：角色已授予 `lucy_catalog` 与 `wiki_search`，但当前产品 ACL（`allowedToolNames` 对无 wildcardTables/capabilities 的角色隐藏 `lucy_catalog`）下 `tools/list` 仅返回 `wiki_search`。本轮将其登记为未证夹具（BLOCKED）并保留观测，不臆测为 FAIL（未启动改前 Base 对照，无法判定是否回归）。
- **冻结镜像缺少专用故障点**：预算状态读取失败、`active` begin 插入失败等 IQC 专用故障点不在冻结镜像的 `audit-test-faults` 中；本轮不修改产品运行代码、不重打镜像，相关子断言按缺失记 BLOCKED。
- **改前 Base 未启动**：Q5 已冻结 IQC Base 镜像 digest，但本轮未启动 Base 栈，无 Base oracle（ID-A 绑定、ID-F 翻转、ID-AD/ID-U 改前对照、IQC-08 对比、IQC-12 基线均缺）。
- **未用替代物冒充**：本报告未把 Code Review、单测、接口探针或首轮记录写成用例 PASS；任一必做 BLOCKED 时整套不得 PASS／PASS WITH GAP。
- **敏感信息**：bootstrap token、管理员口令与 10 身份 bearer token 仅存 `/private/tmp/lucy-uat-20261218/`（0700/0600）；本目录、报告与 manifest 只含 token 标签/哈希前缀或引用，不含明文。

## 清理回执

- 执行 `docker compose -p lucy-iqc-v043-iso-20261218 -f deploy/compose/docker-compose.demo.yml -f <override> down`（**未加 `-v`**），exit 0；容器 `lucy`、`demo-db`、`lucy-data-init` 与网络已移除（见 `environment/cleanup.txt`）。
- 卷 `lucy-iqc-v043-iso-20261218_lucy-demo-data` **保留**；既有 `lucy-w1a-scale_lucy-demo-data` 未触碰（见 `environment/post-cleanup.txt`）。

## 证据索引

- `prepare-manifest.json` · `prepare-check/` · `seed/` · `oracle/` · `run-manifest.resolved.json` · `resolved-check/` · `runner/`
- `compose/docker-compose.image-override.yml`（sha256 `c31ba205…`，与冻结登记一致）
- `environment/`：`docker-inspect-iqc.json` · `docker-ps-iqc.jsonl` · `health-iqc.json` · `readyz-iqc.json` · `http-probes-pre-cleanup.txt` · `mcp-unauth-probe-pre-cleanup.txt` · `mcode-version.txt` · `isolated-volumes.txt` · `cleanup.txt` · `post-cleanup.txt`
