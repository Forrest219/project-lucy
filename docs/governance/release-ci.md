# Lucy Release CI

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Release CI |
| 文档类型 | Release / CI Spec |
| 版本 | v0.12（2027-01-01，REQ-0274 日常 PR 升级按风险执行） |
| 撰写日期 | 2026-06-22；2026-07-06；2026-09-02 v0.3 最终 digest 门禁与 Required checks；2026-10-29 v0.4 日常门禁钉 ubuntu-24.04、PR 取消并发，并修正 registry 与单架构口径；2026-10-29 v0.5 日常／发布／类型检查分层为三个 workflow，并修正 compose source bundle 的交付边界；2026-11-26 v0.6 日常 push 曾临时挂 `lucy-v0.35`；**2026-12-15 v0.7（REQ-0275）**：现行入口改为全 PR＋`main` push＋`workflow_dispatch`；`release/X.Y` 合并后手动调度日常 CI 并核 `head_sha`；旧产品线 push 触发仅作历史标识 |
| 适用范围 | GitHub Actions 日常门禁与 release gates、Docker image build、KTX upgrade compatibility |
| 分支职责正文 | [`DEVELOPMENT.md`「主干开发与发布分支（REQ-0275）」](DEVELOPMENT.md#trunk-and-release)；本文件只定义 CI 触发与门禁，不另写集成模型 |

## 1. CI Workflow

Workflow files:

| File | Lifecycle | Triggers（现行） |
|---|---|---|
| `.github/workflows/lucy-ci.yml` | 日常验证（daily verification，含 `webui-typecheck`、`event-loop-gate`、`webui-pr-smoke`） | 所有 pull request；push 到 `main`；`schedule`；`workflow_dispatch` |
| `.github/workflows/lucy-release.yml` | 客户发布 / 诊断 | 仅 `v*` tag；显式手动（需先选 mode） |

所有目标分支的 PR 都会触发日常 CI。维护线没有 push 自动验证，合并后选择对应分支手动运行 **Lucy CI**，核对 `head_sha`。不得选择有写权限的发布流程代替日常验证。旧产品线的临时 push 触发已移除。

**Lucy CI 的 MIP 选项**。PR 和主干推送执行[风险筛选](test-layers-and-release-gates.md)，评审发现未覆盖的高风险变更时，在下次 PR 同步前加 `mip-required` 标签，或对同一候选手动运行 Lucy CI 并勾选 `mip_required`。单独加标签不会触发新的工作流。维护线合并后的手动验证如涉及高风险变更也须勾选。未经实测的筛选结果不得当作性能证据。[增量复核](test-layers-and-release-gates.md#mip-增量复核)只适用于日常 PR。执行器、结构化判定、原始尝试和哨兵须相符。选中实测的 GitHub PR 轻量档使用[独立认可基线](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md)，须通过绝对与相对判定。缺失、不可比或仅有 SEED_ONLY 均阻断。正式发布和升级不接受增量结论替代原门禁。

### 日常 CI 分级（REQ-0274）

PR 与主干推送由 [ci-scope](../../scripts/gates/ci-scope.mjs) 比较基线与实际检出树。删除计入，重命名算两端，混合取最高档。异常路径、空差异、非常规文件、无有效基线和未识别改动走全量，差异读取失败阻断。定时、手动、PR 在同步前加 `ci-full` 标签均走全量。MIP 独立按上节判定。每类事件单独取消同组旧运行，主干推送不会取消定时全量。PR 仅加标签不会自动重跑。

| 档位 | 命中范围 | 在上一档基础上增加的验证 |
|---|---|---|
| docs | `docs/**/*.md`（SYSTEM_HANDBOOK.md 例外）、`docs/qa/uat/suite-faces.json`、`docs/governance/alignment-legacy.json`、根 README.md、CHANGELOG.md 和 AGENTS.md | 版本、台账、Spec、UAT、手册、凭据、安全、根依赖审计及 MIP 筛选 |
| ui | `webui/src` 普通 ts、tsx、css | 构建、WebUI 依赖审计、类型检查、Chromium、全部前端测试及 ACL 能力和版本路由回归 |
| runtime | 服务端明确列出的低风险模块、运行时读取的 `docs/SYSTEM_HANDBOOK.md` | 换用完整 Vitest，增加 Docker、双库、事件循环与无界面配置 |
| full | 共享权限、代理、依赖、迁移、部署、工作流及其余路径 | 工作流契约和根测试、K8s 静态检查、业务评估目录和 KTX 审计 |

`spec-checks`、Vitest 分片和 Docker 并行，双库仍依赖 Docker。保留所有 Job 和四个受保护名称，未选项只记录适用性，不宣称实测。查看 Actions 摘要中的选中与排除清单。聚合独立核验分档、各档全部分片回执及各检查关键步骤的执行结果（含 MIP 独立选择），再要求所有 Job 成功。分级错误时按[计划](../plans/lucy-20261216-ci-tiers-plan.md)回退。维护线按自身工作流执行。

**推送前**　面向 main 的分支执行 `npm run ci:preflight`，读取已提交的 HEAD 与本地 origin/main，报告分档、普通 PR 的升级适用性、决定档位的路径、版本状态转换和跨版本确认需求。命令不联网、不改引用。安装仓库钩子时，pre-push 对普通分支按实际待推提交与远端分支名给出相同提示。独立命令对待复核项返回非零，钩子只提示，避免阻碍发布评审分支。基线落后时预览共同祖先以来的差异，轮到该 PR 合并时再刷新基线。不得用本地预览替代远端合并树、审批或 MIP 核验。

**单测**　日常 CI 和覆盖校验共用 [Vitest 配置](../../webui/vitest.ci.config.ts)。full、runtime 将完整测试集分为四片，ui 仍使用三片，docs 仅保留三个免检回执。每个实跑分片保留 npm pretest 和单 worker。按历史耗时从长到短分配给当前预计总耗时最小的片，同权按路径排序。新文件仍参与分配。权重只用于调度，普通本地测试和发布流程继续使用原配置。

**升级适用性**　H3/H4 独立于上表。main 推送（含 docs）、定时、手动和强制全量均须实跑。普通 PR 仅在所有路径都可确认不影响升级时免检。免检范围为原 docs、ui 和 runtime 路径，以及 [ci-scope](../../scripts/gates/ci-scope.mjs) 明列的前端源码、单测、MCP 工具定义和问答业务模块、问答说明与 UAT 跑次记录。即使免检，原 full 仍保留四片、K8s 静态检查等其他选项。未知路径、空差异、异常文件、工作流、部署、镜像、启动、迁移、持久化和文件权限变更均要求升级。PR 改动跨出上述范围或评审有疑义时，下一次同步前加 ci-full。

保留严格必检作业 k8s-upgrade-gate。免检时该作业报告适用性，升级步骤为 skipped，不得当作升级通过。ci-required 用独立检出的 PR 合并树及基线复核分档、选中清单与实际回执，非 PR 一律要求升级回执成功。主干仅改文档也要额外等待升级。正式交付标准不变。

**升级执行**　仅日常默认双 UID 验证将建集群、导入旧镜像与当前版本构建并行。旧版归档只由 main 推送或定时冷构建在升级、回滚和证据检查通过后保存。按 UTC 周、linux/amd64、KTX 版本、基线文件和构建脚本隔离，按精确键恢复。校验旧版干净源树、提交与 KTX 标签、平台及归档镜像身份。未命中或校验失败从源码构建，定时任务强制冷构建。当前版始终重新构建和复核，任一导入失败均阻断。紧急回退可移除日常工作流的缓存步骤和 `K8S_GATE_PIPELINE` 开关，恢复双镜像一次导入。

### 日常 CI 用时与失败统计

按[日常 PR 复验与停止条件](DEVELOPMENT.md#daily-ci-review)处理失败。记录真实目标为 `main` 的 PR，按 `ci-scope` 输出分档。回放、主干推送、定时和手动任务分列。每次运行保留 PR、SHA、运行链接及尝试号，缺失分档或关联信息时单列待核。

- 每档积累至少 10 次首轮成功运行后再报告 P50 和 P90。时间从工作流创建算到聚合完成，包含排队。P50 目标为 docs ≤2 分钟、ui 和 runtime ≤10 分钟、full ≤15 分钟。样本不足时只列单次实测。
- 失败、取消和重跑单列。首个失败作业结束距工作流创建的时间反映反馈速度。按 PR 记录重跑次数及从首次提交检查到最终结果的总等待，不能用复验通过覆盖首次失败。区分调度等待、最慢分片、镜像构建与导入、升级回滚及汇总耗时。并行作业执行时间之和只用于估算 runner 用量。

### 发布工作流手动输入（`lucy-release.yml`）

| Input | Default | Purpose |
|---|---|---|
| `mode` | `diagnostics` | `diagnostics`（只读诊断，安全默认）/ `ktx-compat`（仅兼容验证）/ `customer-candidate`（进入有写权限的候选链） |
| `ktx_version` | `0.16.0` | Candidate bundled `@kaelio/ktx` version |
| `release_tag` | empty | Optional image/release tag for manual release package |

`release_tag` 经环境变量传入脚本，不直接插进 shell。

## 2. Required Gates

> ⚡ **Customer Image / Package Delivery Gate**: Any release involving Docker or K8s delivery to customers must follow [`docs/runbooks/customer-amd64-image-build-checklist.md`](../runbooks/customer-amd64-image-build-checklist.md)（及适用时 [`customer-v2-upgrade-release-checklist.md`](../runbooks/customer-v2-upgrade-release-checklist.md)）and pass G0–G8, K1–K6, and **H1–H5**. CI enforces **H1** (`k8s-static`)、**H3/H4**（真实 N-1 `k8s-upgrade-gate` on kind）、以及 release 路径上对**最终 registry digest** 的 G2/G4b/G8。H5 仍需在 lucy-test 或等价集群归档证据后才可发「可直接原地升级」包。交付事故经验见 [`docs/lessons/`](../lessons/README.md)（原 preflight 大清单已作废）。

| Job | Workflow | Commands / Coverage |
|---|---|---|
| `spec-and-webui` | daily / release | 日常汇总 ci-scope、spec-checks 和 vitest 所选分片。发布保留原全量 Spec、安全、单测和构建。发布显示名为 `release / spec-and-webui` |
| `spec-checks` · Future-version merge gate | daily | PR 到 `main` 新增／改动的目标版本 `major.minor` 高于 base `VERSION` 时默认失败，阻断 `spec-and-webui`；仅白名单账号对当前 head 的 `APPROVED` review（`commit_id` 等于 head）或 `APPROVED: future-version <head SHA>` 评论放行；白名单默认仓库所有者，组织仓库必须设置 `FUTURE_VERSION_APPROVERS`（[REQ-0331](../backlog/entries/REQ-0331-future-version-merge-gate.md)） |
| `mcp-inquiry-performance-pr` | daily | 始终纳入 `ci-required`，按 [MIP 分级验收](DEVELOPMENT.md#mip-分级验收)选择是否运行 PR 档。完整 nightly 和 release 独立运行。 |
| `workflow-contracts` | daily | actionlint（固定版本 + 校验和）；`npm run test:ci-workflow-contracts`（DAG / 权限 / 聚合反例 / root 测试登记）；`npm run test:root-contracts` |
| `business-eval-catalog` | daily | `npm run smoke:p0:business-eval` |
| `ktx-diff-audit` | daily | 固定上游 commit SHA 后 checkout upstream KTX 并运行 `npm run audit:ktx-diff`；**不是** Required check |
| `docker-smoke` | daily | `npm run smoke:p0:docker` |
| `k8s-static` | daily | **H1** — `npm run gate:k8s-static`（含 MCP URL 负例矩阵） |
| `k8s-upgrade-gate` | daily | 普通 PR 按升级适用性，其他事件必跑 **H3 + H4** — `npm run gate:k8s-kind-h3`（N-1 baseline ref ≠ HEAD；Pod `imageID`；UID 0 / 10001 fixtures；sentinel 保留） |
| `headless-config` | daily | `npm run smoke:p0:headless-config` |
| `demo-db-smoke` | daily | `npm run smoke:p0:demo`（原名 `demo-e2e`，仅数据库/演示冒烟） |
| `postgres-demo-db-smoke` | daily | `npm run smoke:p0:postgres-demo`（原名 `postgres-demo-e2e`） |
| `webui-typecheck` | daily | `tsc --noEmit --incremental false -p webui/tsconfig.json`；零基线达成后已并入日常 workflow 并纳入 `ci-required` |
| `event-loop-gate` | daily | `npm run gate:event-loop`（SC-13/SC-14 客户规模事件循环回归门禁）；纳入 `ci-required` |
| `webui-pr-smoke` | daily | Playwright Chromium `@pr-smoke`（含零 `pageerror` 与兜底错误页巡检）；纳入 `ci-required` |
| `ci-required` | daily | 先验证选择与分片回执，再聚合本 workflow 全部日常 job 的 `needs.*.result`；`if: always()`；**不解析测试总数**；任一依赖不是 `success` 即失败。**尚未**纳入分支保护 |
| `release-admission` | release | 只读分类，核对 ref、精确提交、接入摘要和有效审批。RC 及诊断不签发镜像写权限 |
| `customer-amd64-native` | release | 原生 amd64 单架构只读构建，核验身份和原有门禁，保留镜像归档、校验值和本地回执 |
| `customer-amd64-push` | release | 复核审批、归档、配置及门禁后才登录。仅推 candidate 标签，核对远端清单与拉回的配置 ID，再将相同摘要交给后续门禁 |
| `real-e2e` | release | tag/manual `mode=customer-candidate`；`[self-hosted, lucy-protected]` runner：同一 digest 部署到隔离单副本 K8s，执行 security / 浏览器 / 真实客户端并签名归档；无该 runner 即不可调度（BLOCKED，不退化为 headless） |
| `customer-release-readiness` | release | **Required check**：独立复验证据与签名归档；`npm run gate:customer-release` |
| `ktx-upgrade-compat` | release | manual `mode=ktx-compat` only; runs `npm run compat:ktx-upgrade` |
| `release-package` | release | tag/manual `mode=customer-candidate` only；依赖 `customer-release-readiness`；**只 promote 已测试的候选 digest**（`imagetools create`，不重建、不创建 builder）→ 对 `${IMAGE}@${DIGEST}` 复跑 G1/G2/G4b/G8 → 写 identity metadata；**禁止 gate 后再 build**；客户镜像只有 linux/amd64 单架构 |

日常 job 在 `lucy-ci.yml` 里跑；发布链在 `lucy-release.yml` 里**在同一个 SHA 上重跑**所需的日常与交付门禁，不从最近一次任意成功 run 推定通过，也不通过 `workflow_run` 跨信任边界启动发布。发布 workflow 里与日常 workflow 同名的 job 使用 `release / ` 前缀的显示名，两个 workflow 不会产生同名 check。

Hosted jobs use `ubuntu-24.04` and Node 22. 每个日常 job 都有 `timeout-minutes`。pull request 的新提交取消同一 PR 的旧 run；push 到 `main` 取消该 ref 上过时的 push run；pull request 与 push 互不取消；**发布运行不自动取消**。对 `release/*` 的手动日常 run 须单独核对，不与 PR 组互相取消冒充通过。

两个数据库冒烟在 runtime 和 full 档执行。入选后任一失败阻断聚合，四项分支保护绿灯不能替代聚合检查。

### Branch protection Required checks

2026-12-15 已读回 `main` 和 `release/0.42` 的严格保护。两线均要求 PR，以下四项绑定 GitHub Actions。

- `spec-and-webui`
- `docker-smoke`
- `k8s-static`
- `k8s-upgrade-gate`

这四个检查名由 `.github/workflows/lucy-ci.yml` 产出，job 名与检查名保持一致。PR 放行前另**人工核对** `ci-required`。

`ci-required` 已存在但**尚未**加入 Required checks；迁移需要另一次明确批准，且必须先并存、再移除旧四项，不得清空保护。

Add `demo-db-smoke` and `postgres-demo-db-smoke` after they pass on a pull request. Release paths additionally require the final digest gates inside `release-package` and `npm run gate:k8s-package` for an offline package.

Hosted runners do not satisfy `real-e2e`. That job stays on `[self-hosted, lucy-protected, linux, amd64]` and stays unschedulable until that runner exists. Do not replace it with a headless smoke to make a tag green.

### UAT 证据与私有文件检查（REQ-0277）

仓库钩子检查暂存区和待推送的每一笔提交。使用自定义钩子目录时，可用 `git -c core.hooksPath=.githooks commit` 和 `git -c core.hooksPath=.githooks push` 单次启用。首次推送前先更新 origin。日常 CI 在 `spec-checks` 内按 PR 的 base/head 或主干推送的 before/after 检查整个范围。手动和定时运行检查当前提交。可用 `node scripts/gates/evidence-redaction-gate.mjs --range origin/main HEAD` 复查，维护任务改用对应维护线。回归命令为 `npm run lint:evidence-redaction:test`。

- 新文件检查完整内容，已有文本检查新增行，改动的 gzip、tar 和 ZIP 在内存展开。tar 和 ZIP 需要 Python 3 标准库。工作流单文件输入及 tar、ZIP 成员总量上限各为 64 MiB，含 gzip 展开的累计上限为 256 MiB、8192 项和四层嵌套。无法读取或超限时先拆分、脱敏或移出仓库。
- 识别私有路径、常见密钥格式、命令行、认证头、连接串和凭据赋值。保留脱敏回执、指纹、变量引用和模板。单元测试中的短模拟赋值可用，仍检查提供商密钥、认证头和连接串。规则不能证明所有明文都已识别。Lucy CI 的六个上传步骤均在上传前单独检查对应产物，检查失败时禁止上传。其他工作流的产物仍需单独复核，禁止输出凭据或复制原始命中行。
- 拦截时只显示路径和类别。先处置泄露，再重新生成脱敏证据，确认中间提交也安全。已推送的历史按事故流程处理，禁止自行改写。

## 3. KTX Upgrade Compatibility

Local candidate check:

```bash
npm run compat:ktx-upgrade -- --candidate <ktx-version>
```

This injects:

```bash
KTX_VERSION=<ktx-version>
LUCY_EXPECTED_KTX_VERSION=<ktx-version>
```

into existing smoke gates. It does not edit source files.

The current compatibility surface is:

- Docker image can install candidate KTX npm package.
- `/api/health.data.bundledKtxVersion` reports the candidate version.
- KTX CLI can run `connection test`, `admin reindex`, `sl validate`, and `sl query --execute` against demo MySQL and demo PostgreSQL.
- Lucy MCP Proxy still exposes and forwards `sl_read_source`, `sl_query`, `wiki_search`, and `kx_catalog`.
- Business eval catalogs remain parseable.

## 4. Release Notes Artifact

For tag/manual release runs, `release-package` uploads:

- `lucy-release-artifacts`

The artifact contains:

- `lucy-docker-source-bundle.tar.gz`: Docker Compose **source bundle**. It is a source/reference bundle for review and customization — **not** a customer-deployable artifact. The single-host compose stack is a development/demo and upgrade-verification environment; the verified customer delivery form is the Helm Chart plus the linux/amd64 image (see [`AGENTS.md`](../../AGENTS.md)). A customer deployment package is assembled by the supplier packaging flow, which this workflow does not automate.
- `lucy-release-metadata.json`: Git commit, Docker image id, bundled KTX version, verified database matrix, required gates, and root/WebUI `npm audit --json` summaries with exit codes.
- `lucy-release-notes.md`: concise customer-facing release summary.
- `lucy-sbom.json`: local CycloneDX-lite runtime dependency inventory for the Lucy root package, WebUI package, base image, and bundled KTX runtime. Development-only dependencies marked `dev: true` in package-lock files are omitted; remaining npm components are labeled as `production`, `peer`, `optional`, or `bundled` from package-lock metadata.
- `lucy-customer-deployment-guide.md`, `lucy-deployment-docker.md`, `lucy-admin-guide.md`, `lucy-agent-integration-guide.md`, `lucy-security-guide.md`, `lucy-troubleshooting-guide.md`, `lucy-product-docs-index.md`, `lucy-version-matrix.md`, `lucy-test-layers-and-release-gates.md`, `lucy-test-cases.md`: customer-facing deployment, continuous configuration, security, integration, troubleshooting, compatibility, release gate, and test documentation copied from `docs/`.

StarRocks R1 P1 note:

- StarRocks is not added to the default verified database matrix until live certification evidence exists.
- StarRocks evidence uses `LUCY_R1_STARROCKS_EVIDENCE` and an explicit StarRocks target gate; missing StarRocks evidence must not fail the default Doris R1 release path.

## 5. Registry Publishing

Tag runs and manual `mode=customer-candidate` runs push one linux/amd64 image to GHCR with `GITHUB_TOKEN`. The image name is `ghcr.io/<namespace>/project-lucy`, where `<namespace>` is `vars.LUCY_IMAGE_NAMESPACE` or, when that variable is unset, the repository owner in lowercase. Pull requests、`main` push、以及对 `release/*` 的手动日常 CI **均不**推镜像；镜像写入须单独授权，且不得用预演冒充正式制品。

`packages: write` 只授予两个 job：`customer-amd64-push`（推 `candidate-` 标签）和 `release-package`（promote 已测试的 digest）。日常 workflow 与类型检查 workflow 一律 `contents: read`，没有任何 registry 写权限。

Leave `LUCY_IMAGE_NAMESPACE` unset unless the token can write that namespace. The old default `kaelio` is denied for this repository.

| Registry | Status | Notes |
|---|---|---|
| GHCR | tag and manual `mode=customer-candidate` | `packages: write` only on the candidate and promote jobs; namespace defaults to the repository owner |
| Private customer registry | not wired | Needs a customer credential and a `LUCY_IMAGE_REGISTRY` override |
| Docker Hub | not selected | Needs a namespace and token policy |
