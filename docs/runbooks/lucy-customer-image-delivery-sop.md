# Lucy 客户镜像出包 SOP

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

## 运行内容边界与 G5

只交付启动、服务、运维、升级必需的代码、依赖、客户模板和帮助资源。安装说明、Chart 和交付校验文件由外层包承载。运行目录禁止整仓复制。禁止靠后续层删除、在容器里手工清理或只抽查 docs 来放行。

1. 维护者按锁文件安装 WebUI 依赖后，从仓库根运行 `node scripts/release/runtime-files.mjs`。入口、进程、动态导入、帮助或模板变化时用 `--write` 生成[逐文件清单](../../scripts/release/runtime-files.txt)，逐项审查差异再连同源码提交。新增运行路径须说明用途并补验证。出包人不得临时扩表。
2. Dockerfile 的 build 阶段构建前端并移除开发依赖。runtime 从公共基础层开始，独立复制 supervisor、KTX、离线 Python、生产依赖、编译资源和清单内文件。模板映射到 /app/project-template。保留 tsx、服务端导入的共享模块、数据问答指引、系统手册和用户指南。测试注入和夹具在开发源码中解析，交付包使用只保留正常行为的模块映射。需注入故障的 UAT 在隔离源码环境执行。
3. [G5](../../scripts/gates/image_purity.py) 对 Docker save 单镜像归档逐层核验 config、diff ID 和路径，处理 whiteout，再核最终必需文件。清单输入比对内容摘要。动态文件限构建标识、前端产物和锁文件生产依赖。第三方包内部文件以依赖包为边界，系统目录检查已知研发路径。G5 不代替依赖审计、敏感信息检查、G4d 和实际运行验收。无法解析、缺清单或发现违规即停。
4. build 生成 `build/g5.json`，含镜像身份、每层大小、应用文件清单、违规和缺失项。package 对实际导出的 tar 重扫，生成 `<外层包>.g5.json`。verify 复算包内镜像 tar 摘要并比对报告及交付清单。报告仅内部留存，禁止随客户资产上传。复用同样重扫。历史包缺 G5 时不得手填 PASS 绕过。

独立复核已授权的本地镜像或已导出的镜像 tar 时，在对应提交运行以下命令。第一条仅临时导出扫描，结束自动清除临时 tar。

```bash
python3 -B scripts/gates/image_purity.py --image "$IMAGE" --report inbox/g5-local.json
python3 -B scripts/gates/image_purity.py --archive "$IMAGE_TAR" --report inbox/g5-archive.json
# 对获准运行的本地镜像执行断网冒烟。项目使用 tmpfs，不发布端口，结束自动 down。
bash scripts/gates/image-runtime-smoke.sh "$IMAGE"
```

## 1. 计划与预检

仅在已确认的目标检出目录操作，先核实来源和远端可追溯性，不自动拉取或推送。使用干净隔离检出，禁止夹带忽略文件、私钥、凭据或同事 WIP。命令示例使用 Bash，变量由操作者明确提供，不能将历史示例当本次授权。

```bash
set -euo pipefail
: "${VERSION:?填产品版本}" "${COMMIT:?填已锁定提交}" "${REV:?填日期-rN}"
npm run delivery -- plan "$VERSION" "$COMMIT" "$REV"
npm run delivery -- preflight "$VERSION" "$COMMIT" "$REV"
```

`plan` 只读，不会访问 Docker、网络或列举既有制品。`preflight` 另查干净树、文档排除、帮助文件和工具是否在 PATH。另按清单确认原生 amd64 验收机、空间、Docker context、构建器与版本、当前 Latest、升级回退条件。Mac 使用 stock bash 3.2，需安装 Python 3.9+、Node/npm、Docker buildx、Helm、kubectl、sha256sum，按需准备 kind、openssl、gh。脚本检查不能代替人工环境核验。

**停止点**：报告全 SHA、tag、修订、目标平台、构建器、已知风险和拟执行动作，等待委托人明确同意正式生成镜像。记录原文、操作者、时间和授权范围。确认参数只用于防止误操作，不能代替授权。不得将构建授权扩展为封包、推送、上传或服务器操作授权。

## 2. 构建与封包

仅在对应动作获准后分段执行。`FULL_SHA` 取已确认的计划全值，禁止运行时重新选取分支 tip。一次失败即停，保留失败回执。

```bash
: "${FULL_SHA:?填委托人确认的40位提交}"
npm run delivery -- build "$VERSION" "$FULL_SHA" "$REV" --confirm "build:$FULL_SHA:$REV"
```

- 调用[原构建脚本](../../scripts/release/build-customer-amd64-image.sh)，指定 `BUILDER=lucy-amd64`、linux/amd64、镜像名、日期与捆绑 KTX。已占用 tag 或输出目录即停。核实上下文和实际 builder，回退 default 的跑次作废。旧脚本收尾会切回 default，隔离构建机勿与其他构建共享会话。禁止 `docker buildx create --use` 及 `FROM --platform=$BUILDPLATFORM`。
- 输出根目录为 `inbox/delivery/<修订号>/`。`plan.json`、`image.log`、`image.json`、`gates.json` 仅供内部核验。根据本轮真实证据逐项填写 gates.json 的 evidence，例如 `"G2": "PASS evidence/G2-elf.log"`。仅填写已有成功回执的项，保留原始日志。工具检查必填项、引用格式、源码及镜像绑定，证据内容和审批由复核人独立核对。G5 必须通过并核实机器回执。G5b 保留原仓库冒烟，未跑须说明，CI 仍按工作流执行。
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
