# 0.42.3 候选：Hive 维护线收敛到 v0.42.2 底座

| 字段 | 内容 |
|---|---|
| 文档类型 | 工程治理批次实施 Plan |
| 版本 / 日期 | v0.2 / 2026-12-15 |
| 需求 | [REQ-0270](../backlog/entries/REQ-0270-hive-detail-execution.md) · [REQ-0271](../backlog/entries/REQ-0271-hive-grain-disclosure.md) · [REQ-0272](../backlog/entries/REQ-0272-visible-source-discovery.md) · [REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；发布切线协同 [REQ-0275](../backlog/entries/REQ-0275-trunk-release-cutover.md) |
| 范围单 | [v0.42.3-scope.md](../releases/v0.42.3-scope.md) |
| 状态 | S1｜P1 已结束，P2 联合复验 FAIL。另批推送 v0.42.3，已从该标签建立维护线。[结果与未通过项](../reviews/2026-12-15-req0275-cutover.md) |
| 授权边界 | 2026-12-15 委托人批准 P0 差集、合并预演与文档更新。已批准 P1 独立工作区收敛 Hive、最小 CI 发布修复、G5 基础及工程检查与 Day-0。P2–P3、切线操作、客户镜像、标签、Latest 及交付分别授权。禁止并回已占用的 `0.42.1`／`0.42.2`，禁止移动或覆盖既有 tag |
| 验收 | A1–A7；产品项以 Hive 联合套件与适用 hezhou 清单为准。每项独立留证。UAT／门禁通过 ≠ 可上线，除非另批客户包与 `productionReady`。 |
| 夹具档 | 默认 `lean`；复用已有 Hive／hd-1214 相关卷，禁止无故抬到 `target-10k` |

## 目标

把当前 `lucy-v0.42` 上的 **Hive 分区／明细查数维护工作** 收敛成正式产品补丁 **`0.42.3`**：

1. **底座**锁定已 tag 的 `v0.42.2`（`483ed45f`，含 G8 root 清理等工程修复）。
2. **内容**从 `lucy-v0.42` **挑入／合入** Hive 相关实现与必要依赖（不以分支 tip 原样改名）。
3. **身份**升到 `0.42.3`（`VERSION` 与全部投影、范围单、机器台账一致）。
4. 在同一干净候选 SHA 上完成工程检查与 Hive 联合复验；通过后再谈客户 amd64 包与标签。

**不在本计划自动完成：** 改 GitHub Latest、宣称 `productionReady=true`、现场部署、整包合入 REQ-0269 出包 SOP 之外的无关在途 PR、0.43 功能。

与 [主干切线计划](lucy-20261215-trunk-release-cutover-plan.md) 的关系：本计划负责 **候选内容收敛与 Hive 验收**；切线计划负责 `release/0.42` 保护、工作区隔离与标签／Release 通道。可并行准备，**打 tag 前两者的冻结 SHA 必须一致或可证明等价**。

## 审批单与停止点

| 批次 | 建议授权 | 停止点 |
|---|---|---|
| **P0 已完成** | 批准本计划与修订后的 `v0.42.3` 范围（含 Hive）；允许独立工作区做只读差集、合并预演、文档升版草案 | 交出候选策略、必拣提交清单、冲突面与风险；**不**改正式分支 |
| **P1** | 在独立分支／worktree 从 `v0.42.2` 收敛出候选 `R0`（含冲突解决、`VERSION=0.42.3`、台账占位）；跑工程检查与 Day-0 Hive 复验 | 提交完整 SHA、`T..R0`／`B..R0` 文件差、失败项；未过不得升为 tag 候选 |
| **P2** | 补齐联合 UAT 缺口／适用 hezhou 项；锁定候选 `R`；按需构建 **隔离** 客户 amd64 验证镜像（默认 `productionReady=false`） | 镜像摘要、门禁、UAT 证据；未批不得推正式 tag |
| **P3** | 委托人决定是否推 `v0.42.3`、是否发 GitHub Release、是否出可交付客户包 | 未确认写入副作用不得推标签；默认保持原 Latest |

## 开工前置

开工时刷新远端引用，记录时间与完整 SHA；相对下表漂移则重算差集。

| 对象 | 冻结观察（2026-12-15） | 处置 |
|---|---|---|
| 底座 T | `v0.42.2` = `main` = `483ed45f21d042639c1d3cb364571e1be3eccf4b` | 比较与合并的唯一工程起点 |
| 原料 H | `lucy-v0.42` tip `ef6114478f496082adc234a324a873844a45a4eb`，`VERSION=0.42.1` | **原料**，不是候选身份；相对 main 超前 5／落后 7 |
| 已占用号 | tag `v0.42.0`／`v0.42.1`／`v0.42.2` | 禁止重贴内容；Hive 不得并回 `.1` |
| Hive 状态 | REQ-0270／0271／0272／0212 为 **S4.1**；[2026-12-14-0421](../qa/uat/suites/hive-detail-recovery/runs/2026-12-14-0421/report.md) **FAIL** | 收敛后必须在新 SHA 重验；旧证据不可直接宣称通过 |
| 冲突面 | `lucy-v0.42`↔`main` 预演双方均改：`VERSION`、`Dockerfile`、`package.json`、Helm／values、`CHANGELOG`、releases／matrix 索引、若干 version fallback 等 | 版本投影一律以 **0.42.3** 重写；G8 脚本以 **main／0.42.2** 为准 |
| 工作区 | 当前目录可能仍有未提交的 0.42.3 文档增量 | 只移植本任务文档；禁止整文件覆盖他人在途工作 |

**必拣／必核提交（原料侧，merge 提交除外）：**

| SHA | 摘要 | 纳入策略 |
|---|---|---|
| `888a5fda` | Hive 可见源发现、明细诊断、发布恢复 | **必拣**（产品核心） |
| `ef611447` | 0.42.1 维护候选、grain 解析隔离、Hive UAT FAIL 留证 | **必核**：代码／清单修复拣入；失败报告保留为历史，不写成通过 |
| `7a0a223f` | REQ-0269 运行阶段白名单与 G5 纯度 | **按需**：与客户 amd64 出包强相关则拣入；扩大出包 SOP 整包须另批 |

**底座侧必保留（已在 T，不得丢失）：**

| SHA | 摘要 |
|---|---|
| `6dc90dcb`／`3ccb2550` | G8 root 容器清理（0.42.2） |
| `ac8a9530`／`51973628` 等 | 0.42.1 tag 线的 G8 临时目录与 CI 重复触发修复、台账投影 |

## P0 结论与差集

**选择性移植，分开复核 CI 与 G5。** A1 范围已核对，以下为 P0 冻结记录。下列「必拣」指进入相应路径时不可缺的最小集合，P1 批准实施其中的基础项。P0 未创建 R0、B 或 R。未经切线计划独立授权，不操作 main、分支保护或 release/0.42。

2026-12-15 14:44（上海）用 `git ls-remote` 核对。T、H 与上表一致，`v0.42.1` 解引用为 `467003e6d1dbcb0fc268a4821e63872b731cab8f`，无远端 `release/0.42` 或 `v0.42.3`。GitHub Latest 为 `v0.42.0`。源分支的 `0.42.1` 只描述本地版本投影。P1 开始及冻结前均重查。

| 来源 | 固定提交 | 只取以下用途 |
|---|---|---|
| Hive 主体 | `888a5fda599e502840e467b227efdbe0217fc5a7` | 四项产品实现、测试及对应合同和证据。父提交为下行 G5 |
| G5 | `7a0a223f45845a15008970be8b89719db2336d2c` | 下列 G5 子集，另审运行行为 |
| REQ-0274 探针 | `57bdfe6129893e80c77e85741f0ee268b7d5fb10` | 摘要冒烟与测试 |
| REQ-0274 取镜 | `3d77b4fac7b18692824ad5f0410dc2f11f360ef7` | 仓库与摘要匹配、性能栈绑定及测试 |
| [隔离预演 #234](https://github.com/Forrest219/project-lucy/actions/runs/49477953011) | `3d4e8f90d208c39ce5ff521fede4f7218b7c86ad` | 仅对照专用 Dockerfile 和接线。全程 11 分 49 秒，原生任务 3 分 35 秒。未含 Hive、未跑正式性能与 E2E，不移用镜像或通过结论 |

### 合并预演和顺序

- 共同祖先 `23a3d39f286de2fcaa38b47815e79975481595be`。`git rev-list --left-right --count T...H` 为 7／5，`git diff T H` 涉及 270 个文件。独立对象目录执行 `git merge-tree --write-tree --name-only T H`，22 个双方改动文件中有 21 个文本冲突。`docs/backlog/README.md` 自动合并仍须逐行复核 REQ-0235 和 Hive 四项。
- 用 T 初始化隔离临时索引，按 G5 基础 18 个路径 → `888a5fda` 的 `webui/` 49 个路径 → H 的 6 个修正路径 → CI 的 6 个实现及探针测试路径，逐批执行 `git apply --cached`。四批均可应用，合计 75 个不同路径。与 H 对比，WebUI 只剩 3 个版本投影不同。此试验仅验证补丁上下文，未拼装工作流、Dockerfile、台账或完整候选。完整 T..R0 仍须逐文件审查。
- H 的 6 个路径为 `webui/server/hive/grain-display.ts`、`webui/server/proxy/detail-grain.ts`、`webui/server/proxy/normalize-detail-grain.ts`、`scripts/release/runtime-files.txt` 及 `scripts/release/lucy-version-governance.mjs`、`scripts/release/lucy-version-governance.test.mjs`。前 3 个保留粒度解析隔离。后 2 个只取唯一 Current 行和实际 Chart 版本校验，T 的正则仍写死 `0.2.8`，实际 Chart 为 `0.2.10`。保留既有镜像版本和 SHA 检查。旧 FAIL 报告随历史归档保留。
- 若未批准 G5，先在 T 上逐段移植 Hive，保留 T 的测试钩子解析，不引入孤立的 `#lucy-hook/` 或运行清单。G5 获批时先恢复钩子映射，再叠加 Hive 在 `webui/server/index.ts`、`webui/server/proxy/mcp-proxy.ts` 的改动，最后重算清单。禁止整树覆盖或直接合入两个 merge 提交。

| 21 个冲突文件的处理 | 路径（花括号列出同目录文件） |
|---|---|
| 版本统一为 0.42.3，独立保留 G5 构建选择 | `VERSION`、`Dockerfile`、`docker-compose.yml`、`package.json`、`package-lock.json`、`webui/{server/lucy-version.ts,src/lib/lucyVersion.ts,vite.config.ts}` |
| 只改产品投影，Chart 不随产品号递增 | `deploy/k8s/K8S_CONTRACT.md`、`deploy/k8s/helm/lucy/{Chart.yaml,values.yaml,examples/values.customer.example.yaml,examples/values.k3s-test.yaml,examples/values.local-test.yaml}`、`scripts/gates/helm-lucy-gate.sh` |
| 在 T 上逐段整合现值及历史 | `CHANGELOG.md`、`docs/SYSTEM_HANDBOOK.md`、`docs/governance/version-matrix.md`、`docs/releases/README.md` |
| 完整保留 T 的历史，H 的 Hive 范围改挂 .3 | `docs/releases/v0.42.1-scope.md`、`docs/releases/v0.42.1.json` |

### CI 发布修复最小清单

建议将以下 **9 个路径** 单列为候选身份修复。保留 T 的内联构建、日常源码冒烟和检查依赖。不得直接 cherry-pick 整个优化提交。

| 来源 | 路径 | 取舍与失败条件 |
|---|---|---|
| `57bdfe61`，3 个 | `deploy/compose/docker-compose.candidate-amd64-probe.yml`、`scripts/gates/verify-candidate-runtime.mjs`、`scripts/gates/verify-candidate-runtime.test.mjs` | 固定 linux/amd64，临时 Compose 项目只用 repository@sha256，禁止构建与改拉 tag。核对运行容器实际使用的镜像 ID、健康接口版本及 SHA、MCP 可达性与 KTX，失败和超时也清理 |
| `3d77b4fa`，3 个 | `scripts/gates/bind-candidate-image.mjs`、`scripts/uat/lib/mcp-inquiry-performance-docker.mjs`、`scripts/uat/mcp-inquiry-performance-uat.mjs` | 复用上行的引用解析和身份检查。先验仓库、摘要、平台、提交与 KTX，再独立拉取并比对配置 ID，仅给本机 Compose 设置别名。正式性能栈禁重建，含复用栈在内，装载前后均验容器镜像 ID |
| 两提交，1 个 | `.github/workflows/lucy-release.yml` | 仅改下列构建取摘要、候选探针和性能任务接线。复用 T 的 `write-candidate-identity.mjs` 与 `record-gate-result.mjs`，不改签名结构 |
| 两提交，2 个 | `scripts/gates/customer-release-workflow.test.mjs`、`scripts/gates/root-test-registry.json` | 从两提交拣探针接线与取镜错配测试，补充拒绝重建测试。登记新增探针测试。保留 T 的内联工作流断言，去除对未引入的摘要提示、预演、分片脚本的依赖 |

1. [T 的构建步骤](https://github.com/Forrest219/project-lucy/blob/483ed45f/.github/workflows/lucy-release.yml#L393-L427) 取 `RepoDigests[0]`。仅移植 `3d77b4fa` 的 `scripts/gates/build-native-candidate.sh` 中**按完整仓库名唯一匹配**及格式校验的片段，保留 T 的三个输出。空、歧义、非 sha256 均失败。
2. [T 第 476–477 行](https://github.com/Forrest219/project-lucy/blob/483ed45f/.github/workflows/lucy-release.yml#L472-L483) 的候选二次源码构建改为门禁后的同摘要探针。交叉检查 ref 与 digest，记录 `candidate-runtime` 退出码和摘要，失败阻断后续，始终保留证据。保留第 201 行独立源码冒烟。
3. [T 第 688–704 行](https://github.com/Forrest219/project-lucy/blob/483ed45f/.github/workflows/lucy-release.yml#L688-L704) 从身份 JSON 读取不存在的仓库名，还将 pull 输出拼入镜像 ID。改用 `needs.customer-amd64-native.outputs` 的 `image_repository`、`image_digest`、`image_ref`，与 `release/candidate-identity.json`、`release/image-config-id.txt` 交叉核对。性能矩阵继续绑定同一摘要，禁止从 tag 或本机源码回退。

新增命令的职责和 CI 对应项随 P1 在 `docs/governance/test-layers-and-release-gates.md`、`docs/governance/release-ci.md` 同步。文档单列，不计入 9 个实现和测试路径。

**不纳入** #83、`lucy-ci.yml`、Vitest 分片、并行化、整个 `rehearsal` 模式、共用构建／门禁脚本重构、摘要提示和 Runner 工具。保留 T 的权限、受保护 E2E、原有门禁与晋级依赖。T 的手动模式选择 tag 仍有写入风险，诊断只用分支。若需隔离实跑，先另审临时验证入口，禁止用 `customer-candidate` 或预览 tag 试跑。

### G5 最小清单及条件

**G5 单列复核。** 目标包含正式 tag 时须在冻结 R 之前确定构建配方，tag 会触发真实候选写入。若未批 G5 运行时改动，Hive 工程收敛可继续，客户镜像保持阻塞。仅 Git 标签的隔离方案按切线计划另审。下表前四行共 18 个基础路径，来源为 `7a0a223f`。这些文件缺少构建入口与工作流接线时不能单独交付。

| 范围 | 最小路径 | 必保留的行为 |
|---|---|---|
| 清单和复制，4 个 | `scripts/release/runtime-files.mjs`、`scripts/release/runtime-files.txt`、`scripts/release/runtime_files.py`、`scripts/release/webui-runtime.json` | 用实际依赖图、种子和帮助文件生成清单。逐文件复制，运行时映射到无副作用的生产钩子 |
| 依赖及钩子隔离，10 个 | `webui/package.json`、`webui/package-lock.json`、`webui/server/runtime/production-hooks.ts`，以及 `webui/server/` 下 `admin/access-config.ts`、`index.ts`、`proxy/audit.ts`、`proxy/mcp-proxy.ts`、`security/ledger.ts`、`security/projector.ts`、`security/response-commit.ts` | 只拣依赖分类、`tsx` 生产依赖和 `#lucy-hook/*` 映射／导入。开发测试仍能注入，客户镜像不含测试路由和故障控制。逐段保留 Hive 业务逻辑 |
| 扫描器及负例，2 个 | `scripts/gates/image_purity.py`、`scripts/gates/test_image_purity.py` | 复用 T 已有 `scripts/deploy/image_identity.py`。逐层检查内容、缺失、层摘要、whiteout 和归档身份，禁止只验最终文件列表 |
| 发布判定，2 个 | `scripts/e2e/verify-evidence.mjs`、`scripts/e2e/__tests__/evidence-verifier.test.mjs` | `g5-image-purity` 加入必验集合。缺证、失败或摘要不符均须阻断 |

**Hive 清单必须重算。** `7a0a223f` 和预演分支的 `runtime-files.txt` 都只有 579 行。H 在 `ef611447` 扩至 587 行，P0 在 H 上执行 `node scripts/release/runtime-files.mjs` 一致。新增 8 个路径均在 `webui/server/` 下：

- `detail-publication-guidance.ts`、`hive/grain-display.ts`。
- `proxy/detail-eligibility.ts`、`proxy/detail-execution-diagnostics.ts`、`proxy/mcp-detail-publication-guidance.ts`、`proxy/mcp-grain-disclosure.ts`、`proxy/normalize-detail-grain.ts`、`proxy/raw-detail-unavailable-rpc.ts`。

P1 合完 Hive、安装锁定依赖后，在独立候选中执行 `node scripts/release/runtime-files.mjs --write`，人工核差后无参数复查。上述八项逐一核对并验证路径实际存在，禁止直接复制旧清单或仅凭行数通过。

**基础文件之外的接线按目标分开审批。**

| 目标 | 必拣片段及停止点 |
|---|---|
| 原生候选与晋级 | 建议取 `7a0a223f:Dockerfile` 的白名单多阶段配方，按 `3d4e8f90:scripts/release/Dockerfile.g5` 的独立路径落位，产品投影改为 `0.42.3`，保留 T 的根 Dockerfile 给日常冒烟。复用 CI 表的 `.github/workflows/lucy-release.yml` 与 `scripts/gates/customer-release-workflow.test.mjs`，显式选择该配方，安装 WebUI 依赖后校验清单，候选与晋级后按同摘要分别跑 G5，记录候选结果并内部保存报告。扩展上述版本校验与测试覆盖两份配方，G8 继续用 T 原文件 |
| P2 客户验证镜像 | `7a0a223f:scripts/release/build-customer-amd64-image.sh` 增加 G5，且须将从根 Dockerfile 生成构建文件的步骤对齐同一 G5 配方。`scripts/gates/image-runtime-smoke.sh` 和 `deploy/compose/docker-compose.image-purity.yml` 配套验证无网启动、帮助、钩子关闭和合法 MCP。先核对[出包 SOP](../runbooks/lucy-customer-image-delivery-sop.md) 与[执行清单](../runbooks/lucy-customer-image-delivery-checklist.md)，用 `npm run delivery -- plan <版本> <完整提交> <修订号>`，正式生成前另批 |
| P3 客户交付包 | 本轮不拣整包工具。若获批出包，另审 `7a0a223f` 的 `scripts/release/delivery.py`、`scripts/release/delivery.test.mjs`、`scripts/gates/build-k8s-delivery-package.sh`、`scripts/gates/verify-k8s-package.sh` 和对应 SOP。核对构建回执、实际内层 tar 重扫、包内摘要和复用验证。仅有镜像 G5 不得放行客户包 |

**尚未验证的组合风险。** `deploy/compose/docker-compose.demo.yml` 的性能栈要求 `/app/examples/docker-demo/project-template`，G5 配方仅带 `/app/project-template`。#234 只验证了性能取镜。正式矩阵前须验证 `lucy-data-init` 和 `lucy` 均使用候选，实跑隔离 seed、健康、鉴权和合法查询。若模板缺失，单列复核仅供测试栈使用的只读夹具挂载，禁止把演示数据写入客户镜像、临时重建或放宽 G5。另须核对正式 Registry 拉取权限。

### P1 验收交接和台账草案

- 工程负责人提交分组文件差、来源 SHA 与去重结果。先跑版本、台账、文档检查，再跑 actionlint、`npm run test:ci-workflow-contracts`、`npm run test:root-contracts`、`npm run test:e2e-harness`。补充仓库为空／摘要多义、提交或配置 ID 错配、容器被替换、探针失败与清理的负例。G5 路径另跑 `python3 -B scripts/gates/test_image_purity.py` 和清单检查。实际镜像验证留到 P2 授权后。任何未跑项单列。
- Hive 验收负责人按 [0421 报告](../qa/uat/suites/hive-detail-recovery/runs/2026-12-14-0421/report.md) 补齐 DS／GR／PG 矩阵、干净写窗、发布中纯 MCP、EX-01 的 270 次交错及长压、回调审计、同候选 UAT-MIP 和适用 hezhou 项。合法用户主路径与越权拒绝分别取证。
- 发布负责人复核受保护 Runner 标签和调度权限、正式性能基线与豁免。P0 远端可见 Runner 为 0，仓库仅两份 SEED_ONLY，未见 `LATEST.json` 或 D22 豁免。正式发布仍阻塞。切线计划的 B 指公共改动经核准后的基线，B 未锁定时不虚填 `B..R0`。若 B 与 T 不同，补齐 `T..B`、`B..R0` 和 `T..R0`，冻结后有变动重锁并重验。

P0 在临时目录用 `collectLedgerErrors` 校验以下占位结构，通过正例并拒绝缺少无包原因的反例。下表只预留 `docs/releases/v0.42.3.json` 字段，P1 升版时创建。不得修改历史补丁 JSON 或将旧跑次填入本版。

| 字段 | 候选前取值 |
|---|---|
| `productVersion`、`releaseTag`、`commit` | `0.42.3`、`v0.42.3`、`PENDING`。标签字段为预期名 |
| `releasedAt`、`runs` | 尚未发布时用 `null`、`[]`。取得真实日期与跑次后按发布证据回填 |
| `deliveryPackage`、`noDeliveryReason` | 前者为 `null`，后者为非空说明，明确尚无获批客户包。不填制品摘要或虚构交付记录 |
| `gates`、`notes` | 分列 Hive／hezhou、工程、tag、原生候选、正式性能、真实 E2E、readiness、晋级及客户交付。未跑写 `notExecuted` 和原因。保留已知失败，说明 T、H 及未放行边界 |

## 执行顺序

### 第一步　范围与身份对齐（文档，P0 已完成）

1. 修订 [v0.42.3-scope.md](../releases/v0.42.3-scope.md)：固定起点仍为 `v0.42.2`；**显式纳入** Hive 四项；写明原料分支与「禁止并回 0.42.1」；REQ-0275 切线可并行但不替代 Hive 验收。
2. 更新 `docs/releases/README.md`／版本矩阵中与「0.42.2 仅预留／Hive 不进 0.42.3」冲突的叙述（执行期按 main 现值重写，禁止用旧维护线整页覆盖）。
3. 预留 `docs/releases/v0.42.3.json` 草稿字段表（`commit=PENDING`，无制品不填 digest）。

### 第二步　独立工作区收敛（P1）

1. 从干净 `v0.42.2` 建任务分支（建议名不含虚假版本承诺，如 `integrate/hive-to-042-base`），独立 worktree。
2. 按 P0 清单分组移植，仅执行本批次获批的文件与片段。冲突按以下原则解决。
   - **G8／CI 门禁脚本**沿用 T。G8 清理脚本逐字保持，仅叠加经批准的 CI 身份修复和 G5 接线。
   - **Hive／明细 WebUI 与 server**从原料逐段提取并核对测试钩子边界。
   - **VERSION 与一切投影**：统一到 `0.42.3`（含 `package.json`、Dockerfile `ARG`、Helm `appVersion`／`lucy.version`、WebUI fallback）；
   - **CHANGELOG／releases 索引**：重写为「0.42.3 = Hive 收敛 + 继承 0.42.2 工程修复」，保留 `.1`／`.2` tag 历史事实。
3. 跑 `npm run lint:version`、`npm run lint:release-ledger`、`npm run lint:spec-suite`、定向门禁与相关单测。
4. 锁定 `R0` 完整 SHA；导出 `T..R0` 全文件列表供复核。

### 第三步　Day-0 与联合复验（P1→P2）

1. **夹具**：`lean`；优先复用 hd-1214／hive-detail-recovery 已有卷；Compose 使用独立项目名与端口。
2. **Day-0（第一梯队）**：对照 [hive-detail-recovery](../qa/uat/suites/hive-detail-recovery/suite.md) 核心臂——可见源／隐藏恢复、粒度披露、发布引导主路径、纯 MCP 合法明细、已知故障注入后恢复；触及 WebUI 的用真实浏览器并分列计时。
3. **第二梯队**：0421 报告中未闭合的矩阵、长压、适用 [hezhou 47＋20](../releases/v0.42.0-hezhou-regression-checklist.md) 项；取消／跳过／缺失不得记通过。
4. 任一必做项失败：修在同一候选线，重锁 SHA，旧证据保留并标注作废范围。

### 第四步　客户验证镜像（仅 P2 授权后）

1. 按上表客户验证镜像路径和出包 SOP 分步执行，构建入口调用 `scripts/release/build-customer-amd64-image.sh`，linux/amd64 候选标签携带 `0.42.3` 与 git short SHA。
2. 客户镜像必须完成 G1–G5、G8 及适用 SOP 门禁，在隔离环境记录镜像摘要与配置 ID。
3. 默认台账 `productionReady=false`；**不**代替正式 tag 跑批。

### 第五步　发布通道（P3，协同切线计划）

1. 候选 `R` 与 `release/0.42`（若已切）头一致或可证明仅含已批内容。
2. 委托人确认写入副作用后，方可推 annotated tag `v0.42.3`；独立 PR 回填台账与矩阵。
3. Latest／客户交付包另批；失败保留红灯事实，禁止回写为成功。

## 验收

| 编号 | 通过条件 | 不通过 |
|---|---|---|
| A1 范围 | `v0.42.3-scope` 显式含 Hive；禁止并回 `.1`；起点为 `v0.42.2` | 停在 P0 |
| A2 收敛 | 存在基于 T 的候选分支；G8 修复仍在；Hive 必拣内容在；`lint:version` 绿；工作区干净 | 不得进入产品复验 |
| A3 身份 | 全投影为 `0.42.3`；`v0.42.3.json` 占位合法；与 tag `v0.42.1`／`.2` 无同名异实 | 不得标候选 R |
| A4 Day-0 | 联合套件第一梯队在 **同一 SHA** 留证通过或逐项批准例外 | 不得申请客户包／tag |
| A5 联合／清单 | 0421 缺口与适用 hezhou 项有结论（通过／失败／批准例外） | 冻结发布 |
| A6 镜像 | 若授权构建：amd64 门禁与 digest 入台账；`productionReady` 诚实 | 不得交付 |
| A7 发布 | 仅 P3 后：远端 tag→R、跑批与台账一致 | 保持未发布 |

工程最低命令：`npm run lint:version`、`npm run lint:release-ledger`、`npm run lint:spec-suite`，以及所改门禁的定向回归。产品验收不得用工程绿代替。

## 完成定义

- 方向与范围文档已与委托人批准结论一致。
- 候选 `R`（或执行中止时的最终 `R0`）SHA、差集、证据路径写入 `docs/reviews/` 或测试台 runs，并可追溯到本计划版本。
- 若发布：`v0.42.3` 台账回填完成；若未发布：明确阻塞项与下一步责任人。
- 旧 `lucy-v0.42` 不再作为集成目标；残留工作有去向说明。

## 风险与回退

| 风险 | 缓解／回退 |
|---|---|
| 版本投影冲突导致误标 `.1` | 合并后先跑 `lint:version`；发现 `.1`／`.2` 投影残留即停 |
| 丢掉 G8 root 修复 | 验收清单强制 diff `g8-image-k8s-contract-gate.sh` 对 T |
| Hive 复验再现 FAIL | 保持 S4.x；可拆「仅工程 0.42.3」与「Hive 跟随补丁」但须重新批范围——默认不拆 |
| 与切线计划争用 main | 收敛在独立分支；合入 main／release 按 P1／P3 窗口串行 |
| 同名异实／错误交付 | 禁止向 `0.42.1`／`0.42.2` 回填功能；客户包注明 builtFromCommit |
| 误用 dirty／叠加镜像 | 正式结论只认干净树构建；叠加镜像仅限隔离调试 |

回退：P1 前删除任务分支即可；P2 后保留失败证据；P3 后禁止挪 tag，只允许新补丁号。
