# Lucy 版本轴分工与命名规约 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.4，2026-12-27 |
| 台账号 | REQ-030-072（历史别名 P1-51）· [需求正文](../backlog/entries/REQ-030-072-version-axis-naming.md) · [Plan](../plans/lucy-20261118-version-axis-naming-plan.md) |
| 目标版本 | P0，随 [v0.45.0 预览](../releases/v0.45.0-scope.md) 跟踪。不入核心分母。原第二阶段已拆至 [REQ-0332](../backlog/entries/REQ-0332-version-axis-candidate-delivery.md) |
| 阶段 | S5 |
| 状态 | S5｜一期开线与 Preview 功能合同已收口。测试台 PASS WITH FINDINGS。原第二阶段已拆至 REQ-0332 |
| 收口范围 | 功能合同 PV-01–PV-12：开线、Preview 安装显示、双接口身份与预览发布拦截。不含 REQ-0332，不含发布取证与整版上线。[收口记录](../reviews/2026-12-27-req030-072-s5-closure-record.md) |
| 决策来源 | 2026-12-27 委托人同意分期并要求借鉴 Codex 优化套件，推进定稿。[终审](../reviews/2026-12-27-req030-072-phase1-final-review.md)。同日机制合入 [PR #270](https://github.com/Forrest219/project-lucy/pull/270)，计划登记 [PR #272](https://github.com/Forrest219/project-lucy/pull/272)，开线 [PR #273](https://github.com/Forrest219/project-lucy/pull/273)。同日委托人批准拆分：原第二阶段迁至 REQ-0332，暂缓开发。同日批准一期推进 S5 |
| 验收登记 | [UAT-SUITE-REQ030-072-VERSION-PREVIEW](../qa/uat/suites/req030-072-version-preview/suite.md)，PASS WITH FINDINGS · [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md) · [隔离实测](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md) · [CR](../reviews/2026-12-27-req030-072-phase1-cr.md)。lean，mip.exempt。仅构建与只读展示，风险变化时复判 |
| 夹具档 | lean。复用本套件专用 named volume，缺失时只初始化一次。选型见 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) |

## 版本沿革与分期

2026-11-18 的 v0.1 至 v0.3 将产品号、候选号、构建修订与对外交付主键分开，已选定候选用 `rc.N`、交付用 `lucy-k8s-integration-YYYYMMDD-rN`、禁止人工给镜像候选起号。保留[完整 v0.3 设计、历史现场和 SC-01–13](https://github.com/Forrest219/project-lucy/blob/eb00bfe3b262aa063791fc5d0e478f2e08c71203/docs/specs/lucy-20261118-version-axis-naming-spec.md)。

v0.4 按[现行主干规则](../governance/DEVELOPMENT.md#trunk-and-release)替换旧分支和任务顺序。日常合入 main 只代表集成。第一阶段解决从开发目标到安装显示的差异，第二阶段接手候选、晋级和交付。原 SC 编号保留，第一阶段独立使用 PV 编号，旧稿的开线分支、自动定稿和交互豁免均失效。

v1.0 是一期终稿。其后主干已合入机制、登记待开线并完成 `0.45.0` 开线。v1.1 按 `origin/main@b352f3be7` 回写现行实现、投影清单、命令和现场身份，合同条款不因回写而放宽。v1.2 按委托人裁定冻结第二阶段。v1.3 按委托人批准把原第二阶段拆至 [REQ-0332](lucy-20261227-version-axis-candidate-delivery-spec.md)，本 Spec 只保留开线与 Preview 合同。`REQ-030-072` 与 `P1-51` 不改号。v1.4 登记开线后复验 PASS WITH FINDINGS，一期推进 S5。

## 闭口层级

- 层级：功能合同
- 本条承诺：开线一次，数字投影一致。日常 Docker 构建能辨认预览阶段与提交，既有数字接口兼容。接入 §4 保护的入口在发布写入前拦截错误目标和事件。
- 本条出口：PV-01 至 PV-12 逐项取证，含真实安装、版本页与合法用户可用性。
- 不在本条出口：自动 RC、正式晋级证据、客户交付、旧包追溯、全量发布回归、真实标签推送、Latest 或生产部署。上述候选与交付范围见 REQ-0332。
- 上线关系：本条收口不表示可上线。

## 1. 从安装现场追到版本源

### 1.0 开线前定位样本（历史）

2026-12-27 开线前核对 `origin/main@eb00bfe3b262aa063791fc5d0e478f2e08c71203`。自 `v0.44.2` 对应提交 `6f59e66d6` 后已有 228 个提交，根 `VERSION` 仍为 `0.44.2`。两个本机测试容器的 `/api/version` 分别报 `4ae148409` 和 `0f920acb8`，两个数字字段均为 `0.44.2`。这是定位样本，不指认某一客户安装。当时投影检查能在旧值一致时通过。

### 1.1 现行主干事实（as-built）

核对基线 `origin/main@b352f3be7c9f12ee522d8b5e0d7530ec00d8aab4`（合并 [PR #273](https://github.com/Forrest219/project-lucy/pull/273) 之后）。

| 事实 | 现值 |
|---|---|
| 根 `VERSION` 与投影 | `0.45.0`。清单见 [`version-projection.mjs`](../../scripts/release/version-projection.mjs) 的 `FIELD_DEFINITIONS` |
| 范围单 | [`v0.45.0-scope.md`](../releases/v0.45.0-scope.md) 开发目标线 `main`，开发目标版本 `0.45.0`，目标状态 `开发中` |
| 机器台账 | [`v0.45.0.json`](../releases/v0.45.0.json) 为开线占位：`commit=PENDING`，`releasedAt`／`deliveryPackage` 为 null |
| CHANGELOG | 唯一 `## 0.45.0`，含 `<!-- lucy:preview -->` 与「预览开发中，尚未发布。」 |
| 发布索引 | [`docs/releases/README.md`](../releases/README.md) 已链到 `v0.45.0-scope.md`，并写明开发中、预览构建、尚未发布 |
| 普通安装展示 | 已开线日常构建的 `displayVersion` 为 `0.45.0 Preview`，`releaseChannel=preview`，`candidateVersion=null` |
| 机制合入 | [PR #270](https://github.com/Forrest219/project-lucy/pull/270) 合入开线工具、Preview 身份、双接口、版本页与发布准入；合入时仍保留 `VERSION=0.44.2` |
| 计划与开线 | [PR #272](https://github.com/Forrest219/project-lucy/pull/272) 登记待开线；[PR #273](https://github.com/Forrest219/project-lucy/pull/273) 将产品号升到 `0.45.0` |

未重建的旧实例不会自动改号。旧镜像继续按其自身身份运行；只有按开线后源码重建的日常 Docker 安装才显示新数字与 Preview。

### 1.2 现行实现锚点

| 位置 | 现行行为 |
|---|---|
| [`version-open.mjs`](../../scripts/release/version-open.mjs)、[`version-projection.mjs`](../../scripts/release/version-projection.mjs) | `npm run version:open -- <X.Y.Z> --line <line> --base <sha> [--dry-run]` 只生成补丁；`--verify-applied` 复验已应用结果。不写调用者工作树，不提交、不打 tag、不推送 |
| [`version-target-check.mjs`](../../scripts/release/version-target-check.mjs)、[`lucy-ci.yml`](../../.github/workflows/lucy-ci.yml) | 日常 CI 在 `npm ci` 前从基线加载目标检查器及其治理／投影模块。`npm run lint:version` 仍只核数字投影；`npm run lint:version-target` 核目标转换 |
| [`upgrade-lucy.sh`](../../scripts/upgrade/upgrade-lucy.sh)、[`docker-compose.demo.yml`](../../deploy/compose/docker-compose.demo.yml)、[`Dockerfile`](../../Dockerfile) | 普通入口读仓库 `VERSION`，强制 `LUCY_RELEASE_CHANNEL=preview`，传入 40 位 SHA 与 dirty。宿主 `LUCY_VERSION` 与仓库不一致即失败 |
| [`lucy-build-revision.mjs`](../../scripts/release/lucy-build-revision.mjs)、[`Dockerfile`](../../Dockerfile) | 最终层在 `/app` chown 之后写入 root 持有的 `/usr/share/lucy/build/`：`VERSION`、`BUILD_REVISION`、`BUILD_INFO.json`。镜像标签 `io.lucy.build.schema=1` |
| [`lucy-version.ts`](../../webui/server/lucy-version.ts)、[`index.ts`](../../webui/server/index.ts) | 进程启动时冻结一份身份。`/api/version` 直接返回该快照；`/api/health` 在诊断数据之后覆盖同一快照。新格式存在时环境变量不能重标 |
| [`VersionInfo.tsx`](../../webui/src/pages/admin/VersionInfo.tsx)、[`lucyVersion.ts`](../../webui/src/lib/lucyVersion.ts) | 页面只消费 `/api/health`。数字与 Preview 分列。旧接口缺阶段时提示「阶段未记录」 |
| [`release-admission.mjs`](../../scripts/release/release-admission.mjs)、[`lucy-release.yml`](../../.github/workflows/lucy-release.yml) | 只读任务 `release-admission` 先分类。审批记录来自受保护仓库变量 `LUCY_RELEASE_APPROVAL_RECORDS`，不从待验 ref 自证。`vX.Y.Z-rc.N` 只读。写任务必须依赖准入成功且 `allowed_write=true` |

### 1.3 从 Codex 借鉴的规则

对照 openai/codex 的固定源码快照。以下是设计依据，不给 Lucy 增加上游运行依赖。

| 上游可核查的做法 | Lucy 的选择 |
|---|---|
| [开发树的 Cargo 版本](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/codex-rs/Cargo.toml#L183-L184)可用 0.0.0，[发布任务](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/workflows/rust-release.yml#L29-L68)校验标签与源码版本 | Lucy 要支持从 main 直接安装 Docker。每条线开线时写一次实际目标数字，每次构建另记来源和阶段。保留原数字接口，不引入 0.0.0 或第二套 alpha 编号 |
| [预发布分流](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/workflows/rust-release.yml#L1538-L1569)和[数字序比较](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/scripts/releases.py#L22-L57)分别处理预览资格和最新版本 | 一期在写入前区分日常 Preview、GitHub 预览标签和受控构建。安装提示无权改变发布指针 |
| [先发布平台依赖](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/workflows/rust-release.yml#L1724-L1744)，[最后更新预览入口](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/workflows/rust-release.yml#L1954-L2001)，[检查前进方向](https://github.com/openai/codex/blob/2a755237a77d340c532f0c107531beb5405f61b5/.github/scripts/npm_alpha_tag.py#L12-L44) | 二期才考虑可移动入口。按实际制品摘要复用已验收候选，先核对依赖与证据，再决定是否更新指针。相同源码也不能推断二进制相同 |

## 2. 第一阶段的版本事实

运行身份分三项。根 `VERSION` 给出产品号（X.Y.Z，三段非负十进制整数，除零外无前导零），构建入口给出阶段，源码快照给出完整提交与本地修改标志。正式发布、客户用途和 Latest 各需独立证据。现行主干已登记并开线 `0.45.0`：范围单目标状态为开发中，台账 `commit=PENDING`，CHANGELOG 保留预览标记。下文命令与展示示例使用该现行号；后续开线仍按同一合同替换目标号，不得把示例写成已发布。

### 2.1 目标、基线与允许的变更

发版负责人在受控的 `docs/releases/vX.Y.Z-scope.md` 头表登记三个唯一字段。开发目标线仅取 main 或 release/X.Y，开发目标版本须与文件名一致，目标状态取待开线、开发中、切版中、已结束。每线最多一条待开线和一条活动记录（开发中或切版中），保留全部结束记录。未标注的历史范围单不参与推导。首次用独立计划 PR 从已发版数字接入，接入标志由受保护基线的登记历史确定，禁止删标退回旧模式。未接入线沿用原检查并显式提示未接入，不能证明新目标。格式残缺、重复、不可证的基线或标签集一律阻断相关合入和制品准入。

比较已核准的目标线基线 B 与候选树 H。使用基线的检查器和白名单重算，不能由 H 自行放宽。按下表自上而下分类，变更按实际字段与文件内容判断，标题、分支命名和用户参数不能选择类别。

| 类别 | B → H 唯一允许的转换 | 不符合时 |
|---|---|---|
| 计划 | 单独增加或修正待开线三字段，必要时只增对应范围单索引行。仅有一条待开线时允许经复审将其改为已结束并标记撤销原因，保留记录 | 同批改产品号或业务、重复登记、跨线均拒绝。待开线本身不参与构建 |
| 开线 | B 已有唯一匹配待开线，无活动版本，上一版已完成或有明确终止记录。H 与 §2.2 渲染结果逐字相同，目标转开发中 | 拒绝同 PR 自证、已占用正式 tag 或发行记录、数字不递增和额外改动。维护线只升同 X.Y 补丁 |
| 切版准备或撤销 | 仅开发中 → 切版中，移除预览占位、审定同号变更段和发布说明，保留 PENDING。未打标签且审批已作废时可经复审逆转并恢复预览标识 | 切版中冻结产品变化，修复须先撤销。已有标签不得倒退 |
| 发布取证或结束 | 仅对应版本台账的实际提交、日期、跑次、门禁、交付、原因与说明字段及同号变更段、发布说明和范围单证据行。切版中有匹配 tag 与发布回执后转已结束。放弃活动版本须有独立终止记录，保留占号与失败事实 | 拒绝更改既有身份、删除失败证据或夹带产品变化。未结束前不开放下一版 |
| 纯文档 | 仅普通说明、评审、验收记录，不含上述保留区、构建输入、生成源、脚本或工作流 | 涉及保留区但不精确匹配转换即拒绝 |
| 其他及混合差异 | 按产品变更处理，仅在该线开发中且未打正式标签、数字及目标恒定、预览标记保留时允许。未来待开线不阻断本版开发 | 旧号已发而尚未开线时阻断，给出所需计划或开线 PR。紧急维护走独立维护线 |

- PR 按目标实际合并基线与拟合并树检查，确认合并父提交及分支 tip 一致。基线前移重跑，若启用合并队列须覆盖 merge_group。受保护分支 push 对比 before 和 after，拒绝缺对象、改史和未能复算的转换。定时、手动只核指定不可变提交的状态一致性，tag 按 §4。禁止只凭运行分支或最新 tag 猜目标。
- **旧交付保护**。[离线控制器](../../scripts/release/offline/control.py)复用也要求 main tip 不动。启用前由发布负责人清点仍依赖 main 的跑次。新 prepare 前先冻结 main 合入并记录源 SHA、跑次、负责人、尚需的操作，排空已放行的合入后复核 tip。冻结覆盖包括机制、计划、证据和文档的所有合入，直到所需 repack、publish、verify、latest 分别完成、明确不适用或获准终止。记录保存在分支外受保护的发布操作记录中，由同一负责人串行批准冻结与最终合入，合入前复核冻结记录和 tip，状态未知暂停。禁止绕过分支保护。无法落实互斥时不得接入或启动绑定 main 的批次。CI 快照本身不能保证互斥，意外前移时原控制器继续拒绝，禁止改写旧 SHA。
- 已安装实例和旧工作树不随计划变化。维护线有独立的 B 和 H，不随业务回流导入其版本提交。尚未接入的维护线不读取 main 目标。

### 2.2 开线工具与发布就绪

`npm run version:open -- 0.45.0 --line main --base <sha>` 只生成供审查的补丁，`--dry-run` 仅输出路径、摘要和检查结果。`--verify-applied` 对照原 B 复验已应用树。工具核对干净源、受保护远端 tip、完整标签与指定 B，禁止隐式拉取、提交、写 tag 或推送。补丁发布到进程私有存储（可用 `LUCY_VERSION_OPEN_STORE` 覆盖，默认在临时目录）。已应用的完整结果对照原 B 和预期树复验后返回零差异。部分应用、未知编辑或过期基线须停下重新生成。

1. **同一份字段清单用于渲染和 lint**。现行清单以 [`version-projection.mjs`](../../scripts/release/version-projection.mjs) 的 `FIELD_DEFINITIONS` 为准，覆盖 VERSION、根 package.json、package-lock.json 顶层与根包、Dockerfile、根 Compose、demo Compose、Vite 和服务端与客户端回退、Helm gate、Chart.appVersion、values 的 lucy.version 和 image.tag。demo 另核 Compose 默认号。split 读取仓库 `VERSION` 并强制 `preview`，宿主错号即失败。CI 另核受保护基线上的目标转换。逐字段解析，锚点缺失或重复失败。
2. **现行示例**。核对 `deploy/k8s/examples/instance.{install,upgrade}.{http,https}.example.json` 四份 values.lucy.version。Helm 的 values.local-test、values.customer.example、values.k3s-test 各自更新 lucy.version 和含产品号的 image.tag。同步 K8S_CONTRACT 当前行、Helm README 与 UPGRADE、Chart 当前说明、手册数字基线、版本矩阵和发布索引。Preview 说明另列。不得全仓替换、改 Chart.version、KTX、历史发行或包装例外。
3. **开线占位**。仅新建同号 `docs/releases/vX.Y.Z.json`，productVersion 为 X.Y.Z，releaseTag 为预期 vX.Y.Z，commit 为 PENDING，releasedAt、deliveryPackage 为 null，runs、gates 为空数组，noDeliveryReason 与 notes 说明开发中且无交付。CHANGELOG 更新本线当前数字，并按原分隔线新增唯一纯数字二级标题（如 `## 0.45.0`），正文含唯一 `<!-- lucy:preview -->` 及「预览开发中，尚未发布」。不得生成正式 notes 文件或伪造通过。
4. **发布预检**。日常 lint:release-consistency 允许该占位，当前版存在的 notes 仍须与变更段一致。对历史 notes 仅核对开线前后摘要不变，不追溯要求旧版全部同文。已接入线的 release:plan 除原检查外要求切版中、无预览标记、对应变更段和说明一致、工作树与标签查询均成功、§4 切版批准与当前 HEAD 一致。否则 BLOCKED 并列明缺项。预标签 PENDING 合法。READY 仅允许继续人工停止点，不授予写权限。
5. **生成与恢复**。以 B、目标、渲染器版本为键，在隔离私有目录生成完整补丁与前后树摘要，临时索引试应用、复验并落盘后，以同文件系统的独占原子发布为完成点。并发者只读核对既有完整输出。中断前的私有临时文件不参与后续选择，完成后中断复验复用。损坏或异内容冲突保留并停止。只在新建、独占的干净短分支工作树按 B 校验应用，不写调用者工作树。应用中断时保留现场，另开干净工作树再验完整差异，禁止自动覆盖、回滚他人编辑或全树 reset。

## 3. 构建、读取与展示

### 3.1 镜像与安装

宿主在 Docker 上下文外核对目标和源码，传入 VERSION、40 位小写 gitSha、gitDirty 和构建用途。[.dockerignore](../../.dockerignore) 已排除范围单。普通入口仅接受原始 0 或 1，缺值、非法值、Git 状态采集失败或构建期间源变化必须重取。允许本地修改，记录实际快照，不据此宣称可复现。受控源按批准 SHA 独立检出，校验源树、构建上下文及允许的生成输入，不信任传入的干净标志。构建参数、上下文 VERSION、前端注入值与最终镜像逐一对拍，缓存键覆盖全部身份字段。

| 入口 | 阶段与准入 |
|---|---|
| 已开线的普通 Docker、升级、demo、split 和非发布 CI | preview。自行检出 tag 重建也只算普通构建。旧源自建不可冒充新目标 |
| 受控正式或客户候选 | 合法记录写 unknown，展示数字与「阶段未记录」。一期不判断 Stable。另凭 §4 的受控证明决定能否复用 |
| 旧镜像或直接启动 | 无新格式迹象时沿用原数字与修订解析，阶段 unknown。安装侧仅为已登记的历史制品放行旧格式 |
| 新格式缺失或损坏 | 运行侧按下列优先级保守降级并启动时脱敏告警一次。安装、复用和交付拒绝 |

- 最终层在对 /app 的 chown 之后写入 `/usr/share/lucy/build/`，目录及祖先由 root 持有，UID 10001 无权写入、替换、删除或通过链接绕过。内含 VERSION、原格式 BUILD_REVISION 与 BUILD_INFO.json（仅 schemaVersion=1、productVersion、releaseChannel、gitSha、gitDirty 布尔值）。保留 /app/VERSION 与 /app/BUILD_REVISION 兼容副本，不作为新格式权威。镜像配置另声明 schema=1，构建回执独立记录预期格式、入口、源、平台、镜像 ID 及可得的摘要类型和值。镜像不内嵌自身摘要。
- 新目录存在时只读其正规文件。数字优先合法 VERSION，缺损再取合法构建记录数字，两者皆无则拒绝启动并明确诊断。修订以独立合法修订为准，缺损或不一致时隐藏不可证提交并沿用未知值。任一必需文件无效、字段冲突或 schema 未知均降为 unknown。环境变量与有效记录冲突只告警，不重标。若整目录被遮蔽，运行端仅能按旧格式降级，安装端仍按独立预期检出缺失，不能据此认可旧格式。
- 安装比对期望源、回执、镜像配置、实际 ID、挂载、两份兼容副本、权威文件和双接口。任何缺项、遮蔽、伪造、跳过健康验证或旧容器未重建均不得记安装成功。并发项目的镜像名、初始化服务与主服务引用、端口及卷按项目隔离，同项目引用同一镜像 ID。重启和复用数据卷不改变身份。

### 3.2 API 合同

保留 [REQ-0238](../../webui/server/__tests__/api-version-route.test.ts) 的公开只读 GET 和 [REQ-0262](../../webui/server/__tests__/req0262-wave-p1-contracts.test.ts) 双写语义。启动时冻结一份身份，`/api/version` 和 `/api/health` 的 data 同源，在诊断数据之后覆盖身份。请求不因本功能读文件、执行 Git 或联网。不改其他探针、health 判断、鉴权、缓存及响应包络。新格式权威目录存在时，`LUCY_VERSION`／`LUCY_RELEASE_CHANNEL` 与记录冲突只告警，不重标。仅旧格式回退才读取 `LUCY_VERSION` 或仓库 `VERSION`；服务端与前端回退现值均为 `0.45.0`。

| 字段 | 一期含义 |
|---|---|
| productVersion、lucyVersion | 必有且相等的纯数字三段字符串 |
| gitSha、gitDirty、bundledKtxVersion | 保留原类型和未知值约定。KTX 独立 |
| releaseChannel | preview 或 unknown |
| candidateVersion | 固定 null，不分配候选号 |
| displayVersion | preview 显示 `0.45.0 Preview`，unknown 仅数字。只作展示，不参与比较、选包或发布 |

禁止公开分支名、路径、操作者、客户名、仓库地址和原始错误。双接口之外的[问询成本记录](../../webui/server/proxy/question-cost-capture.ts)仍可能读环境变量，不作版本证据。一期不改问询路径。

### 3.3 用户看见什么

- 页面只消费原 health 请求。保留产品数字节点，旁列 Preview，读屏顺序为「产品版本 0.45.0 Preview」。只在三项新增字段齐备、与规范数字及阶段相符时显示预览。旧接口优先合法 productVersion，缺失才读 lucyVersion，提示「阶段未记录」。双键冲突保留合法主键并提示「版本信息不一致」。非法数字、部分新增字段、未知枚举、非空候选号或显示串冲突均不展示 Preview。主键非法时不引用前端回退，未取得可信数字时明确提示。
- 按[原页面合同](lucy-20261030-version-info-identity-spec.md) SC-05／06／08 保留 12 位短码、查看与复制完整 40 位、独立 KTX 行。页面继续隐藏 dirty，API 和运维证据保留。提交未知不允许复制。
- 同地址重新加载、重新进入或重试期间清除旧身份和复制反馈。失败仅显示错误与重试，不得把缓存标为当前。仅最近一次有效响应可恢复身份和复制，迟到请求不得覆盖。复制失败原位说明且可重试。

## 4. 发布入口边界

按[双通道约定](../roadmap/lucy-20261211-github-releases-dual-channel.md)，源码仓正式和预览的 annotated tag 与 GitHub Release 只由委托人 xingchen 决定并操作。流水线对 RC 只读，不影响委托人单独手动登记预览。

| 对象 | 示例 | 编号来源与用途 |
|---|---|---|
| 普通安装 | `0.45.0 Preview` ＋ SHA | 不起号，识别运行实例 |
| GitHub Pre-release | `v0.45.0-rc.2` | 委托人手工选号，记录源码切口，不替代 Latest |
| 镜像候选（REQ-0332，暂缓） | `0.45.0-rc.7` | 流水线分配，绑定制品摘要。不能沿用或反推 GitHub 的 N。本条不实现 |
| GitHub 正式版 | `v0.45.0` | 只代表正式源码发布，客户用途另验 |

**接入边界**。[GitHub 按事件关联的提交或 ref 选取工作流版本](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflows#workflow-triggers)。本节的零写保证只覆盖实际运行已审工作流与检查器的事件。每条线先记录首个接入提交、受信任的工作流和检查器内容摘要、仓库及允许来源。批准记录独立保存，不在待验 ref 中声明。提交须包含该线接入基线，实际加载的工作流及其依赖须与获准摘要相符。仅凭祖先关系不能放行回退过工作流的提交。

委托人在创建标签或调度前，按拟用的解引用提交核对上述清单。旧 ref、旧跑次重跑、撤回检查器或来源未知时停止操作，改在包含已审机制的提交重新核准，保留原标签。旧 ref 直接触发时可能执行旧写任务，不能承诺只读。投用前由仓库与制品管理员清点旧工作流的 token、密钥、包写权限和历史重跑路径，记录哪些入口已被外部权限边界阻断。不能隔离的历史入口不得作为支持路径，禁止对其打预览或手动调度。若要求仓库全历史零写，须先由目标仓库或制品侧拒绝旧身份并验证，单靠新 YAML 或人工清单不能提供此保证。

受保护的只读前置任务以真实事件、解引用后的提交、来源线和批准记录输出唯一类别、数字、SHA、用途与允许的目标名。缺失、歧义或参数冲突均拒绝。写任务必须显式依赖前置成功，禁止跳过、取消或 always 条件绕行。

| 事件与输入 | 允许动作 |
|---|---|
| PR、普通构建、workflow_dispatch 的 diagnostics 或 ktx-compat（含 tag ref） | 只读诊断或本地测试。手动 release_tag 无法提升权限 |
| 任意 vX.Y.Z-rc.N ref，N 为正整数 | 最多只读，手动候选拒绝。禁止登录发布仓库、推候选、晋级、出包、发布 Release 或移动 Latest |
| push 精确 vX.Y.Z | 只接受受保护正式 annotated 标签，解引用提交与批准的切版源、版本、线、目标名完全一致。已接入线另须满足 §2.2 的切版条件，标签创建后改验该标签精确指向，保留既有批准与门禁 |
| 手动 customer-candidate | 仅核准的受保护分支和实际提交，已接入线限活动版本。目标为空时生成 `customer-amd64-X.Y.Z-YYYYMMDD-<SHA前7位>`，非空须精确等于同一结果。日期取受控任务开始时 UTC 日，重试沿用原值。禁止 tag ref、裸数字、正式名、跨平台名、错日期或错 SHA |
| 其他 v*、未知输入、脏受控源、来源不可证 | 不签发发布写权限，不登录、不推送、不上传、不晋级 |

1. **批准来源**。切版准备合入后，发布负责人在分支外受保护的发布审批记录绑定仓库、线、版本、精确 40 位提交、动作、目标名、有效期与审批标识。手动候选单独审批。受信任检查器从受保护来源只读复核有效性，拒绝 PR 输入自证、撤销、过期和错用。禁止在提交内自填其自身 SHA。未接入线仍执行原切版预检，发布写入仍须满足事件和来源限制。
2. **先验后写**。只读阶段按受控快照构建并核验本地 ID、平台、格式、数字、修订、干净与预期 unknown。凭受保护跑次把校验结果与镜像归档摘要绑定。写任务复核审批和归档，恢复同一 ID 后才登录推送。按目标仓库解析远端清单摘要，核实平台清单引用的配置 ID 及拉回结果，记录各摘要类型。后续测试和晋级只用该不可变引用。认证前失败为零写，推送后失败保留失败证据且禁止后续晋级。内部只读测试报告与发布写入分别计数。
3. **复用**。CI 导入、直接客户构建、离线 prepare 与恢复、recheck、repack、打包、发布前复查均从受信任跑次或受控离线记录复取同一证明并核对实际制品。离线本地镜像记录配置 ID 与归档校验值，涉及仓库才要求相应清单摘要。不得混用摘要。仅凭 unknown、重标的 Preview、伪造环境或缺字段的旧跑次均不得新发。保留旧包按原证据只读核验与回滚，接入前清点在途批次。遵守既有客户交付停止点。一期不新增可移动指针或正式身份凭据。
4. **跨入口差异**。上表七位短码仅限 GitHub 手动候选。离线交付保留 [delivery.py](../../scripts/release/delivery.py) 的批次日期与八位短码，由批准的完整提交及修订重算。直接构建对指定入口重算完整目标名。离线调度逐步绑定模式、main 当前 SHA、批次、来源跑次与对应确认，保留原有指纹及 Latest 前值校验。repack 可按旧规则从失败跑次的成功候选恢复，要求新批次号和候选证明完整。所有入口核实完整 SHA，短码只用作名称。

## 核心流程（伪代码）

```text
classify(B, H, line):
    require trusted_base_and_complete_refs(B, line)
    require merge_allowed_by_release_freeze(line)
    kind = match_exact_transitions_or_product(B, H)
    if kind == open: require H == render(B, unique_pending(B, line))
    require allowed(kind, B, H, line) and projections_consistent(H)

open(B, target):
    if verified_complete_replay(B, target): return no_changes
    require clean_current(B) and approved_pending(B, target)
    patch = render_and_verify_in_private_index(B, target)
    if dry_run: return describe(patch)
    return publish_patch_once_or_compare(patch)

build(event, source):
    route = classify_before_write(event)
    if route == invalid: stop()
    if route == diagnostic: return read_only_checks()
    require verify_source_and_inputs(source, route)
    image = build_once(preview if ordinary(route) else unknown)
    verify_local_identity(image, expected_from_source)
    if controlled(route): require bound_proof_before_each_effect(image, route)

start():
    identity = freeze(resolve_once_with_legacy_fallback())
    version.data = identity
    health.data = overlay_identity_after_diagnostics(identity)
```

## 受影响画像

依据[四画像](../governance/user-personas.md)。版本提示不改变导航、权限、数据查询和报告入口。

| 画像 | 原体验 | 目标体验 | 判定 | 依据 | 补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 无需管理账号，报告可直接打开 | 继续按原身份使用 | 问数面＝，报告面＝ | PV-11，未改 Live Report 固定 URL | — |
| P2 治理方 | 现有角色可查版本 | 仍按原角色进入，语义与授权操作不变 | 语义口径面＝，权限授权面＝ | PV-08、11，未改语义编辑或 ACL | — |
| P3 运维方 | 旧数字无法说明阶段，获准后可直接准备交付 | 双接口可查，合入及交付新增冻结和证明复核 | 运行观察面↑，交付运维面↓，整体↓ | PV-03–07、10、12 | 有宿主时按 §2.1 结束或经批准终止旧批次，重取基线和审批走受控入口。错装切回已验镜像。PV-03、10、12 |
| P4 管理层 | 验收记录容易混淆预览与正式放行 | 可核对安装和发布依据，业务结果本身不变 | 口径质量面↑，业务结果面＝，整体＝ | PV-08、10，未变更指标计算或业务报告 | — |

P3 交付运维面因新增协调步骤按最差口径复核。判定不违反主路径可用性原则。已安装服务与普通预览不需要在线审批。受控交付保留明确的解冻、重新核准、合法手动候选与原镜像回退路径。实施前须把责任人、确认入口、记录位置和异常恢复写入发版与交付手册，现场不可达则停止投用，PV-03、10、12 不通过不得收口。

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: Preview（预览构建）、阶段未记录、版本信息不一致。已登记入 [术语标准](../../webui/docs/00-product-terminology-standard.md)。版本、标记、SHA、KTX 使用 notranslate 与 translate="no"，状态可读且不只靠颜色。

## Design System Compliance

### Referenced Specs

[页面规范](../../webui/docs/design-system/25-new-page-blueprint.md) 与[现有版本页](../../webui/src/pages/admin/VersionInfo.tsx)。

### What This Change Follows

沿用 PageHeader、现有身份块、只读状态和复制按钮。无导航、页签或编辑入口变化。

### Exceptions (If Any)

无组件规范例外。

### Follow-up Needed

术语已登记。设计系统检查与隔离前台实测见 [2026-12-27 隔离验收](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md)。开线后前台复验见 [2026-12-27 开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。

交互合同适用

## 交互合同

- 路由：/admin/version
- 基准页：/admin/tokens
- 一件事：识别运行版本及预览阶段，复制构建提交供排查
- 状态：首访：从系统设置进入并读取现有健康接口；空：无版本数据时说明未取得版本；加载：显示正在加载版本信息；错误：原位提示请求失败，清空旧身份和复制，提供重试；0 条：不适用：单实例无列表；成功：产品号旁展示 Preview 和实际提交；部分：阶段缺失或字段冲突时说明原因，保留可确认的信息
- 主动作：不做 primary，沿用次级复制与重试按钮，不做升级、发布或状态切换
- 决定信息：产品数字、预览或未知状态、构建提交、随包 KTX，缩写提交可查看及复制完整值
- 术语：产品版本、构建提交、随包 KTX 沿用既有术语，Preview、阶段未记录、版本信息不一致为本条新增
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，阶段未知时不同时出现 Preview 或正式版标识

## 元素清单

- E1｜/admin/version｜首访｜页头｜系统设置中仍可打开版本信息
- E2｜/admin/version｜空｜身份块｜说明未取得版本，无虚构默认号
- E3｜/admin/version｜加载｜身份块｜显示加载文本，无上次实例的标记
- E4｜/admin/version｜错误｜身份块｜显示错误原因，重试成功后消失
- E5｜/admin/version｜成功｜产品版本｜数字与 Preview 相邻，随包 KTX 独立
- E6｜/admin/version｜部分｜身份块｜缺阶段和字段矛盾分开说明，未知提交无复制按钮
- E7｜/admin/version｜主动作｜提交行｜可复制完整提交，反馈成功或失败，不复制后缀
- E8｜/admin/version｜决定信息｜提交行｜合法提交展示前十二位，悬停可核全值，不展示工作树状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 5. 第一阶段验收标准

| 编号 | 必须可复现的判据 |
|---|---|
| PV-01 | 用上一版全部投影一致、下一目标已确认的夹具，旧 lint 可过，新检查拒绝误作下一版。目标未批准、重复、缺基线、同 PR 自证、降级和跨线均拒绝。合法维护线补丁与主干互不干扰 |
| PV-02 | dry-run 无写入，实际模拟开线全投影一致，同号唯一 PENDING 和纯数字变更段。预览一致性通过但切版 BLOCKED，批准后切版可用，复跑零差异，无 tag、提交、外部写或历史变更。逐项破坏投影均被定位 |
| PV-03 | 并发生成、落盘前后崩溃、校验失败、并发编辑和基线前移可恢复或停在明确冲突，既有改动不丢，残缺状态不能通过 |
| PV-04 | 同一开线源经普通 demo、split 与 CI 本地构建，数字、阶段、SHA 对拍。旧层热缓存切换版本或提交仍刷新，缺 SHA、错号、采集失败及非法 dirty 被拒 |
| PV-05 | 两个不同提交安装均显示目标 Preview 且可区分。仅本地修改仍可用，但正式候选拒绝。容器重启、复用卷、宿主伪造环境不改变有效身份 |
| PV-06 | 双接口新增字段同值，两个数字相等，KTX 独立，旧客户端可读。诊断快照滞后、降级或并发轮询不改版本，启动后请求无额外 I/O，公开范围不扩大 |
| PV-07 | 旧文件缺失、新文件损坏、修订不符、非法通道、数字冲突和旧接口逐案验证 §3 的降级与拒绝，无正式版误报 |
| PV-08 | 真实预览安装前台验证 E1、E5、E7、E8，数字无 v，提交复制正确。新旧服务端兼容，保留翻译防御 |
| PV-09 | 前台复现 E2、E3、E4、E6 及重试、复制失败和刷新，记录导航、可用与 API 耗时，故障模拟单列 |
| PV-10 | §4 新旧工作流分别测试。接入后的 RC 及非法输入外部写计数为零，旧工作流保留可达风险与拒绝操作记录，合法正式和手动路径保留原门禁与同摘要晋级，导入和离线复用复查来源，不实际发布 |
| PV-11 | 无管理账号的合法纯 MCP 用户仍可完成一次只读问数。原有管理页访问、未授权拒绝、公开 GET 和探针行为均保持 |
| PV-12 | 旧实例留在旧号，新实例重建才更新。切回原镜像后数字、提交、阶段随镜像恢复，复用卷与业务数据不变。部署错误镜像时对拍失败 |

验收步骤见[用例](../qa/uat/suites/req030-072-version-preview/cases.md)，每项须同时满足本表与相应小节。隔离实测不能代替真实开线后的安装、回退与关键路径登记。开线后复验见 [2026-12-27 开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)，测试台 PASS WITH FINDINGS。

## 6. 已拆出范围

原第二阶段已迁至 [REQ-0332](lucy-20261227-version-axis-candidate-delivery-spec.md)，暂缓开发。本条不验收候选号、晋级、交付主键或私有化分叉。历史 v0.3 设计仍可从 REQ-0332 回看。
