# Lucy 0.42.0 客户 amd64 镜像与公共 K8s 集成验证包

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan（客户交付出包） |
| 版本 / 日期 | v0.2 / 2026-12-14 |
| 授权边界 | 仅修订文档。正式生成镜像前须委托人确认，其他动作按明确授权范围执行 |
| 验收 | 见 A1–A7 与 R01–R10，制品和现场结论分列，逐项记录证据 |
| 状态 | S1｜计划已修订，**等待委托人确认正式生成镜像**。构建、封包、上传与现场验收均未执行 |
| 源码锁定 | `516be9f889ce30037a01b4900d47515c6228abe1`（`516be9f8`），不得随分支 tip 漂移 |
| 产品与 Chart | `VERSION=0.42.0`，Chart `version=0.2.10`、`appVersion=0.42.0` |
| 用途 | 受控真实服务器集成验证，`productionReady=false`。不开放生产推广，不切产品 `v0.42.0`，不更新任一仓库 Latest |
| 环境 | 本机 Apple Silicon + 既有 `lucy-amd64` builder，制品仅 `linux/amd64`。复用验证环境，不重灌已有卷 |
| 依据 | [amd64 出包清单](../runbooks/customer-amd64-image-build-checklist.md) · [待测包原则](../runbooks/customer-k8s-test-package-principles.md) · [升级交付清单](../runbooks/customer-v2-upgrade-release-checklist.md) · [瘦身验收](../../.cursor/skills/lucy-customer-k8s-delivery/references/slim-and-verify.md) · [体积事故](../lessons/2026-12-02-customer-image-docs-qa-bloat.md) |

## 目标与授权边界

基于锁定源码制作可追溯的单架构验证镜像和公共离线包，核对双 Release 制品，取得真实服务器升级、查询性能及回滚证据，供委托人决定是否推广。

**当前只授权修订计划。执行到第 3 步之前必须停止，向委托人报告全 SHA、拟用镜像 tag、平台、预检结果和未闭合项，取得针对本次正式生成镜像的明示确认。** 下列命令均为未来执行说明。计划获认可不代表获准构建、推送、封包、对外发布或操作服务器。

- 确认时记录授权原文、北京时间及所含动作。仅授权镜像时完成第 3 步的镜像检查和台账登记即停。封包、源码推送、公共仓上传、指定服务器操作分别按授权范围执行，可一次明确多项。第 7 步的登记贯穿全程。
- 仅客户通用软件包使用 `--public-release`。按 C01、C05 检查无密钥和私有附件，C20 仅在纯公共模式记 N/A。客户实例交付另走清单，首次管理员按实例签发或复用凭据并验 C20，已有管理员核实后不重开认领。私有材料不得进入 Git、inbox、构建上下文、日志或上传目录。
- 公共 GitHub Release 任何人均可下载。`--latest=false` 只控制默认推荐。若只允许指定测试人员获取，停在本地验收，改走已授权的受限交付渠道。
- [0.42 发布清单](../releases/v0.42.0-hezhou-regression-checklist.md)与[同版复验](../reviews/2026-12-14-v042-followup.md)仍有效。20 项中 12 项实测勾选，RG42-20 按实测及 APR-042-001～003 勾选。**RG42-02、05～09、13 共七项未闭合**。本计划安排补验，不新增豁免。保留万表首次 P99 违例、SQL Server 与 StarRocks 镜像实测暂缓、main 与 tag 正式检查未执行的记录。

## 制品身份

| 制品 | 2026-12-14 首次构建的拟定值 |
|---|---|
| 镜像 | `project-lucy:customer-amd64-0.42.0-20261214-516be9f8` |
| 包修订号 | `20261214-r1` |
| 外层包 | `inbox/customer-delivery-20261214-r1/lucy-k8s-integration-delivery-20261214-r1.tar.gz` |
| 独立 Helm 包 | `lucy-helm-v261214-r1.tgz`，保留 Chart 内部版本 |
| 短链 / 归档 tag | `20261214-r1` / `lucy-k8s-integration-20261214-r1` |
| 公共仓 | `Forrest219/lucy-customer-delivery`，两个 Release 均指定 `--latest=false` |

实际构建日按北京时间确定。封包前查本地路径、远端两个 tag 和 Release，使用首个空闲 rN，上传前复查。冲突即升号并同步更新包内外名称、说明、摘要及链接，不覆盖旧资产。同一镜像重新封包保留已验 tag 和摘要。镜像 tag 已占用时不得覆盖或盲目重建。产品版本、Chart、KTX、镜像和包修订号分别登记。

## 开工前置

第 1、2 步仅用于准备与预检。构建、封包、上传和现场操作各自核对授权范围及前序证据。

### 1. 锁定干净源码

- [ ] 在 `/Users/forrest/.codex/worktrees/<name>/project-lucy` 下用 `git worktree add --detach <path> 516be9f889ce30037a01b4900d47515c6228abe1` 建隔离检出并关联当前会话。保留主工作区所有 WIP，不暂存或搬移无关文件。
- [ ] 进入该目录，核对 `git rev-parse HEAD` 全值、`git rev-parse --short HEAD` 为 `516be9f8`、`git status --porcelain` 为空。构建和封包前各查一次。核对 VERSION、Chart 与上表，记录与本地验证提交 `d4459f2e` 的差异。若实际运行输入变化则停下重新评审。
- [ ] 检查远端是否含锁定提交。若需推送，仅在明确授权后推送经确认的引用，核对远端可取回钉定 SHA，不带入后续无关提交。公共分发前记录源码可追溯证据。

### 2. 构建前预检与确认点

- [ ] 核实 Docker、buildx、Helm、kubectl、kind、Node、Python、sha256sum、shasum 及空间。上传阶段另核对 gh 登录、目标仓库和写权限。核实 `.dockerignore` 排除 docs/qa、docs/plans、docs/specs，保留 `docs/SYSTEM_HANDBOOK.md` 和 `docs/user-guide/`。
- [ ] G0 核实 `docker buildx inspect lucy-amd64` 支持 linux/amd64。禁止 `docker buildx create --use`、`FROM --platform=$BUILDPLATFORM`。脚本会在 inspect 失败时回退 default，发现缺失、回退或平台不符即停止。
- [ ] 审阅上版 `20261211-r2` 的包 SHA、镜像摘要、Chart、备份与回滚路径。按升级交付清单逐项登记 C01–C20 适用性和证据。
- [ ] **停止点：正式生成镜像的委托人确认记录 ______（当前待确认）。未确认不得运行下一步。**

## 3. 正式生成镜像与封包前门禁

以下 Bash 片段在同一干净检出中按阶段执行，变量跨阶段保留。确认日期、镜像 tag 与授权一致才可运行。

```bash
set -euo pipefail
SOURCE_SHA=516be9f889ce30037a01b4900d47515c6228abe1
test "$(git rev-parse HEAD)" = "$SOURCE_SHA"
test "$(git rev-parse --short HEAD)" = 516be9f8
test -z "$(git status --porcelain)"
BUILD_DATE=$(TZ=Asia/Shanghai date +%Y%m%d)
IMAGE="project-lucy:customer-amd64-0.42.0-${BUILD_DATE}-516be9f8"
docker buildx inspect lucy-amd64
BUILDER=lucy-amd64 BUILD_DATE="$BUILD_DATE" IMAGE="$IMAGE" \
  bash scripts/release/build-customer-amd64-image.sh
```

各门禁记录执行平台、命令、时间、退出码、实际镜像 ID、脱敏日志路径和 PASS / FAIL / BLOCKED / NOT RUN / N/A（理由）。失败即停，保留首轮结果。禁止复用历史 tar 替代失败构建。

| 门禁 | 验收及证据 |
|---|---|
| G0–G2 | 核对构建日志实际 builder、`--platform linux/amd64`、TARGETPLATFORM、TARGETARCH。G1 inspect 为 linux/amd64。G2 用 `assert-image-elf-arch.sh` 验 node、tini 为 x86-64，须同时通过 |
| G3、G4、G4b | 入口冒烟、KTX 版本与锁定依赖一致、内置 Python 可执行、断网 KTX 与 Python / sl validate 通过 |
| G4c、G4d | 镜像 LUCY_VERSION 与产品一致，BUILD_REVISION 为全 SHA，无 dirty，不通过运行时环境变量冒充构建身份 |
| G5、G6 | G5 推荐 `npm run smoke:p0:docker`，未跑注明原因。G6 按清单运行 `npm run smoke:p0:headless-config -- --root customer-config.example --require-secret-files`，8/8 通过，敏感文件仅在隔离测试环境提供 |
| G8、H1 | G8 验 UID 10001、空卷 Git 初始化与 KTX runtime 路径。H1 单独执行 `npm run gate:k8s-static`，通用与 K3s 检查均通过 |
| H3、H4 | 正式封包前在隔离 amd64 kind 集群用 `npm run gate:k8s-kind-h3` 验 0.41.1 旧 PVC 原地升级及回滚。使用已核验的 N-1 镜像及匹配 Chart，设置 `K8S_GATE_SKIP_BUILD=1`、`K8S_GATE_N1_REF`、`K8S_GATE_N1_CHART`、`K8S_GATE_IMAGE_REPO` 和两版 `K8S_GATE_IMAGE_N1_TAG`、`K8S_GATE_IMAGE_N_TAG`，`K8S_GATE_SKIP_H4=0`。核对两个 config ID、uid0 与 uid10001 夹具、升级和回滚后数据及权限，保留 H3/H4 报告 |

**QEMU 分支**。构建脚本若在 KTX 执行时报 signal 11，记录失败点，正常流程停止。G1/G2 通过仅允许保留待测镜像，不能推定后续门禁通过。按[待测包原则](../runbooks/customer-k8s-test-package-principles.md)在授权的原生 amd64 环境核对同一制品身份，补跑 G3、G4、G4b 全部功能项、G4c、G4d、G8 及遗漏项。架构错、制品身份不一致或原生失败即阻断。不得仅凭披露跳过记录放行公共包。

## 4. 封公共离线包并生成独立 Helm 包

仅在封包已获授权且前置门禁满足后执行。以下示例假定核定修订为 r1。`IMAGE` 取第 3 步实际验收值。独立 Chart 从最终外层包解出后制作，避免混入工作区后续变更。

```bash
test "$(git rev-parse HEAD)" = "$SOURCE_SHA"
test -z "$(git status --porcelain)"
PACKAGE_DATE=$(TZ=Asia/Shanghai date +%Y%m%d)
REV=r1
SUFFIX="${PACKAGE_DATE}-${REV}"
OUT="$PWD/inbox/customer-delivery-$SUFFIX"
BASE="lucy-k8s-integration-delivery-$SUFFIX"
TAR="$OUT/$BASE.tar.gz"
HELM_FILE="lucy-helm-v${PACKAGE_DATE#20}-$REV.tgz"
mkdir -p inbox
mkdir "$OUT"
bash scripts/gates/build-k8s-delivery-package.sh \
  --image-tag "$IMAGE" --output "$TAR" \
  --version-suffix "$SUFFIX" --public-release
mkdir "$OUT/check"
tar -xzf "$TAR" -C "$OUT/check"
PKG="$OUT/check/$BASE"
helm lint "$PKG/helm/lucy"
helm package "$PKG/helm/lucy" --destination "$OUT"
mv "$OUT/lucy-0.2.10.tgz" "$OUT/$HELM_FILE"
(cd "$OUT" && shasum -a 256 "$HELM_FILE" > "$HELM_FILE.sha256")
```

- [ ] K6 由脚本检查目录、最终 tar、重载镜像和包内入口。保留 `.sha256`、`.verification.json`、BUILD-INFO 和原始 RELEASE_NOTES。C01/C05 核查公共包及旁路无私有材料。
- [ ] `--skip-ktx-exec` 仅供获准的 Mac 待测封包，不能修复第 3 步构建失败。该参数保留重载后 G1/G2，但跳过 K6-5 中的 G3、G4、G4b、G8 执行块。逐项标为待补证，向授权原生验收环境传递同一份归档及 SHA，不得用跳过结果通过第 5 步。

## 5. 上传前严格验收

- [ ] **G7** 在原生 amd64 上对最终 tar 执行 `bash scripts/gates/verify-k8s-package.sh --tar "$TAR" --outer-sha256 "$TAR.sha256"`，禁用全部跳过选项。重载后对照清单重跑 G1–G4、G4b 全项、G4c、G4d、G8，手工补齐 K6 未覆盖的功能及版本验证。身份必须与构建记录一致。
- [ ] `image/image-identity.json`、BUILD-INFO、说明与归档解析结果逐项对应。config ID 与重载后的 Docker image ID 对比，平台 manifest 和 index 摘要各自核对，不混用。离线 values 使用 `pullPolicy: Never`，digest 留空。
- [ ] 镜像内无 `/app/docs/qa`，handbook 与 user-guide 可读，记录 docs 体积。`wc -c < "$TAR"` 必须小于 2147483648。预估 1.04–1.07 GiB，仅作偏差诊断。与上版实际字节数对比。
- [ ] 在输出目录分别用 `shasum -a 256 -c` 校验两份旁路文件。独立 tgz 解到新空目录，核对 Chart 元数据、依赖、values、模板和说明。用同一 release 名、namespace 和离线 values 分别对包内目录与独立 tgz 运行 `helm template` 并比较结果。仅允许可解释的 Helm 元数据序列化差异；内容或渲染差异阻断。
- [ ] 准备脱敏的发布说明、与 `20261211-r2` 的差异清单、必填 values 说明。列出 `productionReady=false`、七项未闭合检查、三项 MySQL 处置和所有跳过项。逐项检查资产白名单，禁止整目录上传。验收失败停传，需重封时使用新修订号。

## 6. 双 Release 上传（须明确授权公开分发）

- [ ] 记录 `Forrest219/lucy-customer-delivery` 当前 Latest。复查两个 tag 与 Release 均未占用、资产清单及校验值已冻结。若无法确认原状态，停止上传。
- [ ] 归档 `lucy-k8s-integration-<suffix>` 和短链 `<suffix>` **都显式使用 `--latest=false`**。使用 `gh release create` 的 `--repo` 指定公共仓，不在产品仓创建 tag。两处上传相同的外层包、独立 Helm 包、各自 SHA256、说明、差异清单和必填 values。不得覆盖历史 tag、替换已发资产或上传客户私有附件。
- [ ] 分别回读两个 Release，复核资产名和字节数，下载到隔离目录重新计算 SHA256，与本地及旁路一致。检查原 Latest 保持不变。一处失败即记部分发布，停止分发并核对已存在的资产，禁止盲目重传。
- [ ] 中文回报两个实际 URL、制品身份、体积与上版差异、已知限制。真实服务器通过后，公共仓 Latest、产品 Git tag 和产品 Latest 仍须各自满足门禁并获得授权。

## 7. 制品台账与证据（必做）

每个阶段完成、受阻或中止都更新[0.42 发布台账](../releases/v0.42.0.json)及关联的脱敏验收记录。若正式发布字段尚不适用，保留 `commit=PENDING` 和未执行状态，在台账 notes 链接独立制品记录。后续文档提交不得回写镜像中的 BUILD_REVISION。

| 记录对象 | 最少记录内容 |
|---|---|
| 源码与镜像 | 完整 SHA、干净树证明、构建日期和平台、builder、tag、config ID、平台 manifest digest、index digest、捆绑 KTX 版本 |
| 交付资产 | 外层包和 Helm 文件名、版本、字节数、SHA256、两个实际 Release 地址、上传前后 Latest、未上传原因 |
| 验收与决策 | 每项门禁平台、时间、结论及证据链接，C01/C05/C20 适用性、例外编号、`productionReady=false`、服务器验收状态、负责人及 Hotfix 去向 |

记录后执行 `npm run lint:version`、`npm run lint:release-ledger` 并检查链接和脱敏结果。制品登记、正式发布、生产就绪分别判定。

## 8. 真实服务器验收

仅在获得目标环境、变更窗口和操作范围授权后开始。优先使用隔离服务器或恢复自备份的测试实例。限定测试账号、只读数据范围和并发上限。开始前记录镜像、Chart、values、数据快照、回滚负责人及约定性能阈值；确认备份可恢复、旧版制品可取。未取得现场资料或权限的项目记 BLOCKED。

| 编号 | 操作 | 通过条件与证据 |
|---|---|---|
| R01 | 在原生 amd64 导入同一归档并断网启动 | 核对节点实际镜像身份、ELF、KTX 离线运行及就绪探针。复核第 5 步报告，现场镜像与报告绑定一致 |
| R02 | 记录旧版基线并从 0.41.1 原地升级 | 先采集 R04、R07 的旧版对照和备份，再用同一 PVC 升级。保留前后版本、事件、探针、数据哨兵 |
| R03 | 核对用户、权限、配置和语义资产 | 原管理员可登录且不重开认领，合法纯 MCP 可用，越权访问拒绝。按 RG42-02 对照列序、类型、NULL、粒度、分区和映射差异 |
| R04 | 逐项复验历史 DQC | 分别执行 221380 内页库存、221381 视频库存、207929 注册 ODS、212700 点击 ODS。每项新会话首笔加两次独立重发，保留首次失败。对照同快照独立 SQL，核实非空日期计数、分区裁剪、文件数、扫描量、缓存和并发。原日期脱敏时记录替代条件与可比性，不能据此自动关闭 RG42-05～09 |
| R05 | 按[冻结清单](../releases/v0.42.0-hezhou-regression-checklist.md)逐题核验适用来源与六类明细取全 | 核对列头、分区、NULL、重复次数、全量多重集、续取及 complete。RG42-13 优先在隔离夹具用已配置的真实不支持类型验证拒绝及合法预览，缺夹具时保留阻断，不在现场造故障 |
| R06 | 真实 Agent 普通问数、S1/S3 追问及跨表场景 | 在同一身份下验证来源发现、上下文、可发现的恢复步骤及答复与真值。不得用定参脚本替代 |
| R07 | 同环境对比 0.41.1 和 0.42.0 | 同参数、同快照、相同资源和负载，分别记录冷暖缓存与受控并发。分列数据库执行、MCP 往返和用户等待耗时，记录错误、超时、查询 ID。无可比基线不能判定无退化 |
| R08 | 按事先约定的观察窗口持续运行 | 记录资源、重启、OOM、503/504、事件循环 P99 和合法请求正确率。复核万表首轮违例，不调宽既有门槛。缺少约定窗口或数据不得判通过 |
| R09 | 在可恢复副本演练回滚 | 验证旧镜像、Chart、配置和数据恢复路径，复核登录、权限及 MCP 查询，记录恢复耗时与数据一致性。禁止未经授权回滚生产 |
| R10 | 逐项归因并决策 | 每项留 PASS / FAIL / BLOCKED、脱敏证据、影响、负责人、复验条件。Lucy 缺陷进入 0.42.1 候选，外部依赖另记，未归因问题保持开放。更新第 7 步台账并提交放行建议 |

**停止扩量条件**：数据错误、漏行或重复累计、越权、合法主路径不可用、明显性能退化、持续超时或异常重启。立即停止新增流量，保留脱敏现场，通知负责人。影响在用服务时按已授权恢复方案优先恢复 0.41.1，核对数据、权限与主路径后再处理 Hotfix。未验证回滚能力不得扩大使用范围。

## 风险与处置

发现源码漂移、工作树污染或 builder 回退，停止并重新核对标的。平台、校验值、密钥隔离或原生门禁不合格时禁止分发。包体超限时回查帮助白名单和过程文档排除规则，按新修订号重封并复验。双 Release 仅部分成功时保留已发布记录，禁止自动提升 Latest。现场异常按第 8 步停止扩量和恢复。

## 验收与完成定义

| 里程碑 | 完成条件 |
|---|---|
| A1–A3 镜像 | 源码身份锁定，构建确认可追溯，架构、版本与运行门禁有证据。仅生成待测镜像时列出所有未完成项 |
| A4–A5 本地制品 | 第 4、5 步通过，体积、帮助、密钥隔离、重载、独立 Helm 与校验值全部可核验 |
| A6–A7 公共分发 | 上传获授权，双 Release 资产一致，Latest 未改变，`productionReady=false`，台账和中文回报齐全 |
| 现场验收与产品放行 | R01–R10 逐项留证并复核七项未闭合门禁。正式放行另按产品清单、有效审批与 main/tag 检查判定。公共包上架不自动触发生产推广 |

## 修订记录

- v0.2（2026-12-14）：明确集成验证边界、指定 builder、补齐架构与原生执行及升级回滚门禁、独立生成 Helm 包、双 Release 禁止更新 Latest、强制登记台账，增加 R01–R10。保留 `516be9f8` 和正式生成镜像前的确认点。
- v0.1（2026-12-14）：初稿。
