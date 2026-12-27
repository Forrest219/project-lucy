# IQC-v043 首轮隔离栈执行报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-18 |
| 结果槽 | `IQC-v043` |
| 规格 / 文档版 | [Spec](../../../../../../specs/lucy-20261209-inquiry-question-capture-spec.md) · [Suite](../../suite.md) v1.4 |
| 判定 | **BLOCKED**（strict=true，partial=false；必做 IQC-R0、IQC-01–12 共 13 项全部 BLOCKED，不得 PASS／PASS WITH GAP） |
| runId | `iqc-v043-20261218-f55b9b68-r1` |
| 候选镜像 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · digest `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` · commit `f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e`（v0.43.0／KTX 0.16.0） |
| 改前 Base | `project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14` · `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988` · commit `954e7d14b588faa990e0375dd75d1f38431320a5`（已冻结登记；**本轮未启动 Base 栈，未采集 Base oracle**） |
| 隔离 compose 项目 | `lucy-iqc-v043-iso-20261218`（WebUI 56118／MCP proxy 58118／MySQL 54118） |
| 隔离卷 | `lucy-iqc-v043-iso-20261218_lucy-demo-data`（lean 档，全新，结束后保留） |
| 真实宿主固定 | mcode cli 0.8.8（`/Users/zhangxingchen/.minimax-code/bin/mcode`，sha256 `b713c53f8ef65eac36cc03439b4284201fc422a9ef2a1fae6a9bd54c11be7656`；model `minimax/DeepSeek-Flash` variant `thinking`；configDigest `ed934f45f2228b1b41365e5b552dacc9ffe3195083209218d0584151b33e0d41`；instructionsDigest `458b2aea4826d64fd51f502e197ff77b40459c64c9194cfb3d0e710ec5b68d45`） |
| 依据 | [Q1–Q6 裁决记录](../../../../../../reviews/2026-12-18-req0218-req0220-closure-decisions.md) · [Q5 镜像冻结记录](../../../../../../reviews/2026-12-18-req0218-req0220-image-freeze.md) |

## 环境（实测）

- 候选与 Base 镜像均为 2026-12-18 冻结的 arm64 镜像，以 tag＋digest 双重固定；隔离栈仅覆盖 `lucy` 与 `lucy-data-init` 的镜像（compose override sha256 `c31ba20501489876f21a383cdf61ac844bb6787d2d7b593234f6b9153076ecee`）。
- 栈启动后 `/api/health` 与 `/api/readyz` 均 200；readyz 返回 `lucyVersion=0.43.0`、`gitSha=f55b9b68…`、`ktxRuntime.ready=true`。
- MCP `/mcp` 未鉴权 `ping` 返回 HTTP **401**（customer 模式需 bearer）；未绕过鉴权。
- 本机 Docker 为 OrbStack docker context；未触碰 `demo` 项目与共享卷。

## 官方流水线执行记录（均在本 run 目录落盘）

| 步骤 | 命令（在项目根目录执行） | 退出码 | 产物 |
|---|---|---|---|
| prepare 校验 | `node scripts/uat/iqc-fixtures.mjs check --phase prepare --manifest <run>/prepare-manifest.json --out <run>/prepare-check` | 0（ok=true） | `prepare-check/result.json` |
| seed | `node scripts/uat/iqc-fixtures.mjs seed --manifest <run>/prepare-manifest.json --out <run>/seed` | 0 | `seed/seed-metadata.json`（**仅 metadata，不真写库**） |
| oracle | `node scripts/uat/iqc-fixtures.mjs oracle --manifest <run>/prepare-manifest.json --out <run>/oracle/expected.json` | 0 | `oracle/expected.json`（sha256 `e161c7b0a26d3fb366b712f62106362e788d45714d4e134825f3b1ca674d3217`；oracleSha256 `0b735103cbfc9ff1d13c9972ce82f2728a06bfecee53f4f6ceee84e5df09fe77`） |
| resolved 校验 | `node scripts/uat/iqc-fixtures.mjs check --phase resolved --manifest <run>/run-manifest.resolved.json --out <run>/resolved-check` | 0 | `resolved-check/result.json` |
| 官方 runner | `node scripts/uat/iqc-suite-runner.mjs --profile v043 --manifest <run>/run-manifest.resolved.json --expected <run>/oracle/expected.json --case all --strict --out <run>/runner` | **2**（verdict **BLOCKED**） | `runner/result.json`、`runner/evidence-index.jsonl` |

关键指纹：`prepare-manifest.json` sha256 `50002085708bdbab5377c8095f981c4bbc329a61ee827858d3b9da822fdb53c7`；`run-manifest.resolved.json` sha256 `4c4ceded8f76e6d5538fb473c856acfa9d6926b36bebe8b27c929bb19b17d0f5`；caseSetDigest `6037556545cea3241d4c0a2dc49a152fa3d4454bfa2336506e84caad298e91b3`；fixtureDigest `3f3754c01420dca11e0a65804be7e7740ed62f905ff51210e34ef1a2fd350db9`。

## 逐案结果（runner/result.json 原样登记）

| Case | 状态 | 原因 |
|---|---|---|
| IQC-R0 | BLOCKED | `mcp runtime returned HTTP 401 during R0 probe`（reachable=true、status=401、elapsedMs=13.02；未绕过鉴权） |
| IQC-01 | BLOCKED | `identity_matrix_fixture_missing:IQC-01` |
| IQC-02 | BLOCKED | `journey_file_and_active_begin_fixture_missing:IQC-02` |
| IQC-03 | BLOCKED | `inquiry_capture_fixture_missing:IQC-03` |
| IQC-04 | BLOCKED | `upstream_observation_and_row_policy_fixture_missing:IQC-04` |
| IQC-05 | BLOCKED | `budget_fixture_missing:IQC-05` |
| IQC-06 | BLOCKED | `session_fixture_missing:IQC-06` |
| IQC-07 | BLOCKED | `concurrency_and_restart_fixture_missing:IQC-07` |
| IQC-08 | BLOCKED | `live_fixture_driver_missing` |
| IQC-09 | BLOCKED | `journey_and_retention_fixture_missing:IQC-09` |
| IQC-10 | BLOCKED | `identity_and_watermark_fixture_missing:IQC-10` |
| IQC-11 | BLOCKED | `performance_baseline_missing:IQC-11` |
| IQC-12 | BLOCKED | `host_fixture_missing:IQC-12` |

## 阻塞原因与诚实边界

- **IQC-R0**：官方探针在 customer 模式下访问 `/mcp` 未携带 bearer，得到 HTTP 401。执行器／探针的鉴权方式与客户模式不匹配是待裁决的缺口；本轮不绕过鉴权、不把 401 写成可达通过。
- **IQC-01–12 固定 BLOCKED**：`iqc-suite-runner.mjs` 对必做用例缺少 live fixture driver，且 `iqc-fixtures seed` 只产出 `seed-metadata.json`（不真写库）；`expected.json` 为声明式期望，未产生实际环境夹具。
- **身份矩阵未 provision**：`prepare-manifest.json` 中 ID-A／I／U／B／D／AD／N／F／G／P 十项均为 `provisioned:false`；未在栈中创建对应角色、Agent、Token、参与度与权限指纹。
- **IQC-12 真实宿主未执行**：Q4 mcode 宿主适配位于未合入分支 `feat/iqc-host-capture-mcode`（`b713…` smoke 证据仅作适配 smoke，不是 UAT 证据）；fixtures 要求正式跑次前合入并复核。`host_fixture_missing` 如实记 BLOCKED。
- **改前 Base 未启动**：Q5 已冻结 IQC Base 镜像 digests，但本轮未启动 Base 栈，因此没有 Base oracle 采样（Spec 要求的改前对照未取得）。
- **未真写库、未做接口/浏览器替代**：本报告不含任何 PASS；未用 Code Review、单测或 API 探针冒充用例通过。按套件纪律，必做项 BLOCKED 时整套不得 PASS／PASS WITH GAP。
- **敏感信息**：bootstrap token、管理员口令等仅存 `/private/tmp/lucy-uat-20261218/`（0700/0600），未写入本目录或任何可跟踪文件。

## 清理回执

- 执行 `docker compose -p lucy-iqc-v043-iso-20261218 -f deploy/compose/docker-compose.demo.yml -f <override> down`（**未加 `-v`**），exit 0；容器 `lucy`、`demo-db`、`lucy-data-init` 与网络已移除（见 `environment/cleanup.txt`）。
- 卷 `lucy-iqc-v043-iso-20261218_lucy-demo-data` **保留**；既有 `lucy-w1a-scale_lucy-demo-data` 与共享 `demo` 卷未触碰（见 `environment/post-cleanup.txt`）。

## 证据索引

- `prepare-manifest.json` · `prepare-check/` · `seed/` · `oracle/` · `run-manifest.resolved.json` · `resolved-check/` · `runner/`
- `compose/docker-compose.image-override.yml`（sha256 `c31ba20501489876f21a383cdf61ac844bb6787d2d7b593234f6b9153076ecee`）
- `environment/`：`docker-inspect-iqc.json` · `docker-ps-iqc.jsonl` · `http-probes-pre-cleanup.txt` · `mcp-unauth-probe-pre-cleanup.txt` · `readyz-iqc.json` · `mcode-version.txt` · `isolated-volumes.txt` · `cleanup.txt` · `post-cleanup.txt`
- 目录清单：`README.md`（本目录导览）。
