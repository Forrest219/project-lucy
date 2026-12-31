# Lucy 客户镜像出包 SOP

发布任务从[定版、打标到客户下载链接](lucy-release.md)进入，默认只读，按当次授权分阶段执行。

定稿 main 可按[客户包快速流程](lucy-offline-fast-delivery.md)评估原包复用、前置回归、并行升级验收、云端双 Release 与独立 Latest。先确认授权范围和受保护环境，沿用下列门禁。

适用于同事、Codex、Claude Code、Cursor 和其他 Agent。由 [REQ-0269](../backlog/entries/REQ-0269-unified-delivery.md) 将 0.42 出包计划 v0.2 中的通用步骤提炼为长期流程。每批复制一份[执行 Checklist](lucy-customer-image-delivery-checklist.md)。技术判据仍以[镜像构建清单](customer-amd64-image-build-checklist.md)、[升级交付清单](customer-v2-upgrade-release-checklist.md)及 [K8s 契约](../../deploy/k8s/K8S_CONTRACT.md)为准。发现冲突先停止并记录，不能选择更宽松的路径。

## 唯一入口

在含本工具的目标提交上运行 `npm run delivery -- <步骤> <产品版本> <提交> <修订号>`。底层为 [delivery.py](../../scripts/release/delivery.py)，直接运行 `python3 -B scripts/release/delivery.py` 加相同参数也可以。旧提交与已启动的出包沿用其锁定计划，禁止将脚本临时复制进旧树改变构建输入。

| 输入 | 规则 |
|---|---|
| 产品版本 | 与 VERSION 和 Chart.appVersion 一致的 X.Y.Z。新增功能如 0.43.0，已发布产品修复如 0.42.1。Chart 版本和捆绑 KTX 从源码独立读取 |
| 提交 | 8–40 位十六进制，必须唯一且等于 HEAD。登记完整 SHA，镜像标签统一取前 8 位，冲突即停 |
| 修订号 | 上海日期 YYYYMMDD-rN，N 从 1 开始。既有标签、归档、目录或失败批次均不得覆盖。只重封包升 rN，镜像保持原日期及摘要 |

仅一条通用软件包流程。镜像 `project-lucy:customer-amd64-<版本>-<首次构建日期>-<短SHA>`、外层包 `lucy-k8s-integration-delivery-<修订号>.tar.gz`、独立 Chart `lucy-helm-v<YYMMDD>-rN.tgz` 沿用既有命名。固定字符串 integration 仅为历史文件名前缀。验证结果、发布授权和生产就绪状态另记，不引入环境后缀。

**同批只构建一次。** 指定一位操作人，先在交付台账占用修订号，核对两处远端 tag 与 Release、已有镜像和本地目录。其他同事按外层 SHA256、镜像摘要复核和使用该份制品。不同时间独立重建可能受系统软件源、工具版本、时间戳影响，不能用相同 Git SHA 或 tag 替代制品相等证明。已由 [CI](../../.github/workflows/lucy-release.yml) 验证的 digest 按[版本发布工作流](lucy-release-train-workflow.md)原样提升。不得再本地构建并沿用那份 CI 证据。

### 绑定主干的交付与合入互斥

发布负责人在 prepare 前查阅受保护的分支外操作记录及进行中的离线工作流，登记仓库、main 完整提交、操作人、批次与仍需的 repack／publish／verify／latest。先暂停所有合入并排空已批准的合入，重新读取 main 后再按原流程确认。操作人每步核对同一提交和跑次，保持原有审批和停止点。

完成后由同一负责人逐项登记完成、明确不适用或经批准终止的依据，再解除冻结。合入者在最终合入前复核同一记录与 tip。记录缺失、无法串行或 tip 漂移时停止，保留失败跑次，按原入口重新核准源和新批次。不要替换旧跑次的提交。需要回退时按已验收旧包及其原校验记录恢复。此项人工协同必须在投用前落实。

## 1. 计划与预检

仅在已确认的目标检出目录操作，先核实来源和远端可追溯性，不自动拉取或推送。使用干净隔离检出，禁止夹带忽略文件、私钥、凭据或同事 WIP。命令示例使用 Bash，变量由操作者明确提供，不能将历史示例当本次授权。

```bash
set -euo pipefail
: "${VERSION:?填产品版本}" "${COMMIT:?填已锁定提交}" "${REV:?填日期-rN}"
npm run delivery -- plan "$VERSION" "$COMMIT" "$REV"
npm run delivery -- preflight "$VERSION" "$COMMIT" "$REV"
```

`plan` 只读，不会访问 Docker、网络或列举既有制品。`preflight` 另查干净树、文档排除、帮助文件和工具是否在 PATH。另按清单确认原生 amd64 验收机、空间、Docker context、构建器与版本、当前 Latest、升级回退条件。macOS 使用 stock bash 3.2，需安装 Python 3.9+、Node/npm、Docker buildx、Helm、kubectl、sha256sum，按需准备 kind、openssl、gh。脚本检查不能代替人工环境核验。

**停止点**：报告全 SHA、tag、修订、目标平台、构建器、已知风险和拟执行动作，等待委托人明确同意正式生成镜像。记录原文、操作者、时间和授权范围。确认参数只用于防止误操作，不能代替授权。不得将构建授权扩展为封包、推送、上传或服务器操作授权。

## 2. 构建与封包

仅在对应动作获准后分段执行。`FULL_SHA` 取已确认的计划全值，禁止运行时重新选取分支 tip。一次失败即停，保留失败回执。

```bash
: "${FULL_SHA:?填委托人确认的40位提交}"
npm run delivery -- build "$VERSION" "$FULL_SHA" "$REV" --confirm "build:$FULL_SHA:$REV"
```

- 调用[原构建脚本](../../scripts/release/build-customer-amd64-image.sh)，指定 `BUILDER=lucy-amd64`、linux/amd64、镜像名、日期与捆绑 KTX。已占用 tag 或输出目录即停。核实上下文和实际 builder，回退 default 的跑次作废。旧脚本收尾会切回 default，隔离构建机勿与其他构建共享会话。禁止 `docker buildx create --use` 及 `FROM --platform=$BUILDPLATFORM`。
- 输出根目录为 `inbox/delivery/<修订号>/`。`plan.json`、`image.log`、`image.json`、`gates.json` 仅供内部核验。根据本轮真实证据逐项填写 gates.json 的 evidence，例如 `"G2": "PASS evidence/G2-elf.log"`。仅填写已有成功回执的项，保留原始日志。工具检查必填项、引用格式、源码及镜像绑定，证据内容和审批由复核人独立核对。G5 推荐执行，未跑须说明。
- 所有必需门禁均通过，且封包获准后才执行下一段。QEMU signal 11 或缺原生执行证据时按[原生补证原则](customer-k8s-test-package-principles.md)记录并停止，不能把失败标为成功；统一入口不接受 skip 参数。不可借旧包或以手工伪造回执续跑。

```bash
npm run delivery -- package "$VERSION" "$FULL_SHA" "$REV" --confirm "package:$FULL_SHA:$REV"
npm run delivery -- verify "$VERSION" "$FULL_SHA" "$REV"
```

- `package` 固定调用[公共离线封包脚本](../../scripts/gates/build-k8s-delivery-package.sh)的 `--public-release`，按 H1、K6、最终归档回归执行。从成品中取已同步离线 values 的 Chart，单独 lint、打包和对比渲染。输出两个压缩包、各自 .sha256、最终归档 .verification.json 与 `delivery-manifest.json`。封包成功不代表 G7 完整或已获发布许可。
- `verify` 离线复核本地留存的校验文件、归档报告、BUILD-INFO、源码与镜像身份、门禁记录摘要及交付清单。需保留同批内部记录。它不运行服务器验收，也不证明同目录下所有文件未被一同更换。交接时通过独立台账核对可信 SHA256。外部接收方使用[归档校验器](../../scripts/gates/verify-k8s-package.sh)与已公布摘要。
- 仅重封同一源码与已验镜像时，使用新 REV，在 plan、preflight、package、verify 四个命令末尾都加 `--reuse <原始构建修订号>`，**不执行 build**。原始目录和镜像必须在位，复核原证据并对实际制品重跑适用门禁。新包另验 K6/G7。脚本按原始 tag 取镜像，校验 Docker ID，核对 config、manifest 与 index 各自的摘要，不得把 config ID 填进 Helm digest。若源提交改变则重新评审适用证据。
- 保留同一制品的内部证据快照，禁止依赖可随时清理的 inbox 作唯一存档。失败输出不得手工改成成功状态。修复原因后使用新修订号。镜像名冲突时先核对原镜像和记录，不得覆盖。

## 3. 验收、发布与交接

按[执行清单](lucy-customer-image-delivery-checklist.md)完成 G7、帮助白名单、完整性、密钥隔离和回滚检查。有未通过项时保留实际结果并按适用门禁停止。`productionReady=false` 为默认记录。**此入口没有发布、部署或切换 Latest 的子命令。**

公开分发须独立授权。公共仓 `Forrest219/lucy-customer-delivery` 的归档和短链两个 Release 都显式使用 `--latest=false`，上传前后核对原 Latest。关闭 Latest 仍然公开可下载。只允许受限访问时不得上传公共仓。禁止直接上传输出目录。私有实例附件按 C01、C05、C20 单独配套，始终与公共软件包隔离。

制品生成后即在 [docs/releases](../releases/) 对应版本记录完整 SHA、镜像 tag 和分层摘要、Chart 版本、包修订、文件大小及 SHA256、已执行门禁与实际链接。未执行或受阻也记录原因。不得把交付记录写成产品正式切版。服务器验证使用同一份制品，出现错误先按已批准预案停止扩量、恢复服务，再决定 Hotfix。

## 4. 环境、制品解耦与引导密钥硬约束

> 日常开发/测试对齐 **Docker**（compose / demo）与功能合同，不以本节为默认上下文；本节仅在明确执行 amd64 出包、K8s 安装升级或客户现场交付任务时适用（原载于 `AGENTS.md`，现统一归口本 SOP 为唯一正文）。

### 开发与客户环境约束

| 环境 | 硬件 / 平台 | 用途 |
|---|---|---|
| 开发环境 | 本地 Docker 环境（arm64 或 amd64） | 本地开发、demo、冒烟验证、出客户镜像包 |
| 客户环境 | amd64（x86_64）服务器；部署方式按客户环境确定 | 最终交付与运行；当前已验证的正式交付形态为 Kubernetes |

- **客户镜像是 linux/amd64 单架构**，在 arm64 主机上允许 `lucy-amd64` builder + QEMU 跨架构构建，**必须**完整过 G1–G4 硬门禁（ELF 架构门禁不得以元数据代替），禁止 `FROM --platform=$BUILDPLATFORM`，禁止 `docker buildx create --use`（会污染本机 demo 默认 builder）。口径见 [`lucy-customer-amd64-offline-delivery-spec.md`](../specs/lucy-customer-amd64-offline-delivery-spec.md) v0.3+ 与 [`customer-amd64-image-build-checklist.md`](customer-amd64-image-build-checklist.md)。
- **本地脚本必须兼容 stock macOS bash 3.2**（`readarray` / `mapfile` / 负数数组下标均不可用），回归门禁见 `scripts/upgrade/upgrade-lucy.test.mjs`。
- 单机 compose 栈（`deploy/compose/`）是开发/演示与升级验证环境，**不是**已完成客户验收的交付形态；当前正式客户交付以 [`deploy/k8s/helm/lucy/`](../../deploy/k8s/helm/lucy/) Chart + amd64 镜像为准（契约见 [`deploy/k8s/K8S_CONTRACT.md`](../../deploy/k8s/K8S_CONTRACT.md)）。新增 Docker 或其他客户交付形态前，必须另行补齐交付契约及安装、升级、备份恢复、引导密钥和验收门禁。

### 部署方式与版本制品解耦（全局原则）

- **部署方式按客户环境选择，不把 Helm、Docker 或 Kubernetes 绑定为 Lucy 产品本身的统一前置条件。** Kubernetes 技术上也不强制使用 Helm；可以采用纯 Manifest、Kustomize 等方式，但只有经过对应交付验证的路径才能声明为受支持。当前已验证的标准 Kubernetes 交付路径使用 Helm CLI。
- **产品版本与部署制品版本解耦。** 同一批产品能力无论通过 Docker、Helm Chart、纯 Manifest 或其他方式交付，都使用同一个 Lucy 产品版本；不得按部署渠道分叉产品版本线或让同一代码在不同渠道使用不同产品版本。
- **各类制品独立编号。** Lucy 产品版本、容器镜像标签、Helm Chart 包版本、交付包修订号和捆绑 KTX 版本互不推导。只修改 Chart 而镜像摘要不变时，可以只递增 Chart 版本，不天然要求产品升版。
- **同一产品版本可以发布一种或多种交付制品。** 发版台账必须按制品分别记录版本、摘要、支持状态和门禁结果；未发布的制品须说明原因。任何一种部署路径通过验收，都不能推定其他路径已经通过。
- 新增部署方式属于交付范围扩展，不得夹在无关的产品版本修正中默认完成；必须先明确支持边界并完成对应验证。

### 客户部署包与引导密钥（每次出包强制遵守）

- 面向首次创建管理员的客户生成部署包时，必须在供应方同次出包中同步生成或复用 `webui-bootstrap-token`，配齐实例签发状态、凭据元数据和使用说明；不得把生成、补齐或手工改绑密钥的工作留给部署人员。
- 同一逻辑实例重出包、版本升级或部署重试复用原密钥；不同实例分别签发；已有管理员不新发密钥、不重开认领。
- 密钥必须与部署入口实际读取的值一致。私有附件缺失、绑定不符或复用验证未通过，均视为客户部署交付未完成，禁止发出声称可部署的客户包。
- 通用镜像和公共软件包仍不含密钥；客户私有附件与软件包成套交付，不能把同一密钥随公共包分发给多个客户。私有附件保存在 Git、inbox、构建上下文和公共上传目录之外，目录 0700、文件 0600，不打印密钥内容。
- 出包前必须执行 [客户升级交付 Checklist](customer-v2-upgrade-release-checklist.md) 的 C01、C05、C20 及其他适用项。自动化尚未覆盖的步骤由供应方在同次出包补齐并验证，不得降级为部署人员补密钥。具体实现见 [出包时配套生成引导密钥](../plans/2026-10-20-build-time-bootstrap-credential-plan.md)。
