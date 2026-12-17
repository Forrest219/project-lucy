# project-lucy Agent 开发入口

本仓库的开发治理规则只以 [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) 为正文。本文件不复述第二套口径。功能闭口、发布取证、状态登记、**产品线执行总账（SOT）**、**版本列车 Spec 容量**（切片 ≤5／全局 S4.* ≤3，只警报不阻断）、**端到端三台账**和新 Spec 的文件名，都见该文件「功能闭口与发布取证」。

**MIP 执行范围**见 [DEVELOPMENT.md「MIP 分级验收」](docs/governance/DEVELOPMENT.md#mip-分级验收)。起草、评审和执行 Spec／Plan／UAT 时按该节判定。

日常修复的验收、收口汇报及客户侧证据的适用范围，见 [DEVELOPMENT.md「产品侧修复收口」](docs/governance/DEVELOPMENT.md#产品侧修复收口)。

**第一性原理（强制）**：**主路径可用性优先**——迭代／新功能可以加约束，但不得把最终用户既有主路径变成无逃生的不可用；验收须同时覆盖「约束生效」与「合法用户仍可用」（含纯 MCP）。正文只在 DEVELOPMENT「第一性原理：主路径可用性优先」，本文件不另写第二套。

**用户画像（强制）**：评审任何新功能 Spec 前，先看 [`docs/governance/user-personas.md`](docs/governance/user-personas.md)——4 画像（问数方／治理方／运维方／管理层）＋ `↑／＝／↓` 体验判定。新功能 Spec 必含「受影响画像」小节；判为 `↓` 必须写补偿路径并挂验收编号，否则不得收口。

**Docker 对齐（强制）**：开发与测试以**功能**为主（总账 / Spec / UAT），环境与验证路径对齐 **Docker**（本机 compose / demo），**默认不关心客户部署环境**。除非用户或当前任务明确要求出包、发布取证或客户现场交付，否则不要把解释、排期、实现或验证默认导向 Helm / K8s / 客户拓扑。正文见 DEVELOPMENT「Docker 对齐：功能优先，默认不谈客户部署环境」。

**Compose 生命周期（强制）**：本机 Docker 环境一律通过 `docker compose -f deploy/compose/<file>.yml` 启动与关闭，显式指定项目名；一次性 / UAT 容器用 `docker compose run --rm`，功能会话结束必须 `docker compose down`（保留 named volume），确认弃用数据才 `down -v`；禁止裸 `docker run` 起长驻容器或留下无主容器。正文见 DEVELOPMENT「Compose 生命周期：会话结束必须 down」。

**夹具档与复用（强制）**：日常默认 **lean**；规模按套件选**最低充分档**（lean／scale／target-3m／target-10k）。万表压测底座先 `check`、优先复用本机 Docker／OrbStack named volume；**仅资源限额 FAIL 不得重灌数据**；小批量专属夹具可自建。水位选型 SOT＝[`docs/qa/uat/scale-baseline.md` §0](docs/qa/uat/scale-baseline.md#0-环境档位选型leanscale)；正文见 DEVELOPMENT「夹具档与复用」。勿默认 `seed-target-10k`／`ensure:target-10k`。

**导航 IA 变更（强制）**：增删改一级分组、二级菜单项或二级页内分页 Tab，必须获得委托人针对当次清单的**独立明示确认**；终稿确权／开发授权／功能合同收口均不代替。Spec／Plan 可提案，未确认前不得改运行导航。正文只在 DEVELOPMENT「导航信息架构变更：委托人独立确认」，本文件不另写第二套。

**WebUI 新建／改版页（强制入口）**：必须遵循 [`webui/docs/design-system/25-new-page-blueprint.md`](webui/docs/design-system/25-new-page-blueprint.md)，优先复用 [`webui/src/components/ui/`](webui/src/components/ui/) 原语，并通过 `npm run lint:design-system`（`REQ-0123`／Batch A）。规范正文在 design-system 目录；本文件不复述。

**主干与维护线**　请先看 [DEVELOPMENT 的分支与工作区规则](docs/governance/DEVELOPMENT.md#trunk-and-release)。`lucy-v0.42`、`lucy-v0.43` 已永久封存。开工与提交前核对工作目录、当前分支及 PR 目标，勿在其他写入任务的目录里切分支。

**需求台（常青需求池 SOT）**＝[`docs/backlog/README.md`](docs/backlog/README.md)（归档见 [`docs/backlog/archive.md`](docs/backlog/archive.md)；版本范围见 [发布台账](docs/releases/README.md) 中对应的范围单；原 0.30 清单池与需求池已只读冻结）；**开发台**＝各 Spec 头部「阶段／状态」；**测试台**＝[`docs/qa/uat/INDEX.md`](docs/qa/uat/INDEX.md)；勾连／基准线追评＝[`docs/governance/e2e-ledger.md`](docs/governance/e2e-ledger.md)。**0.40 核心 check**见 [`docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md`](docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md)（三核＝架构×万表×连接；五闸；四波；B 水位＋4 类连接 `verified`）；0.30 可信度方向见 [`docs/plans/lucy-20261107-lucy-0-30-core-direction.md`](docs/plans/lucy-20261107-lucy-0-30-core-direction.md)。**先入需求池再动手／再叙事**；主张 UAT 须挂测试台。**功能合同收口 ≠ UAT PASS ≠ 可上线**；**波次 1 收口 ≠ 0.40 核心完成**。中间态出口或 `user-facing` 定稿前做差集补录（见 DEVELOPMENT）。**P0 立项 ≠ 开发授权**。**终稿确权**＝Codex CLI 终审，或无 Codex 时委托人明示确权。未授权条目禁止改运行代码。

功能的现行状态只以 Spec 头部「状态」行为准；常青需求池「阶段」列是其**阶段码同码镜像**（`lint:inventory-stage`），不再要求在总账中抄写整句现状。改状态时按 DEVELOPMENT 改完现值镜像。历史变更行、复核快照和实施笔记不是现值。已作废的「未执行且不排期」和「不可交付 UAT」不得抄回。机器检查是 `lint:spec-docs` 的 `stale-status`；三台勾连可选 `node scripts/uat/check-e2e-ledger.mjs`。
数据问答运行时指导走 Lucy MCP Proxy 的 `initialize` instructions 注入（内容来源 [`webui/config/data-qa-instructions.md`](webui/config/data-qa-instructions.md)，机制见 [`webui/docs/07-mcp-auth-proxy-spec.md`](webui/docs/07-mcp-auth-proxy-spec.md) §4.4），不再由 [`CLAUDE.md`](CLAUDE.md) 承载——`CLAUDE.md` 现在只做指引，不得再写入数据问答规则正文；如发现回归，请改回纯引用。

Vibe coding 双核角色协作（thinker / builder）的可选完整交付流水线见 [`docs/agent-pipeline.md`](docs/agent-pipeline.md)，按需调用，非必经流程。

**错题本（发现入口）**：已核实事故／问题／经验的登记在 [`docs/lessons/`](docs/lessons/README.md)。口语别名含「事故清单」「问题清单」「经验清单」「复盘清单」——先打开该目录索引，不要默认当成交付 runbook 勾选表。登记 ≠ 开发授权；落位细则见 DEVELOPMENT「Spec 落位规则」。客户 amd64 出包操作 SOT 仍是 [`docs/runbooks/customer-amd64-image-build-checklist.md`](docs/runbooks/customer-amd64-image-build-checklist.md)（原 `customer-delivery-preflight-checklist` 已作废，仅留重定向 stub）。

## 环境与交付背景（仅出包／交付任务时用；日常功能工作对齐 Docker）

**出包统一入口（人工及所有 Agent）**：先读[客户镜像出包 SOP](docs/runbooks/lucy-customer-image-delivery-sop.md)，复制[执行清单](docs/runbooks/lucy-customer-image-delivery-checklist.md)。使用 `npm run delivery -- plan <版本> <提交> <修订号>`，按授权分步执行。正式生成镜像前停下等委托人确认，上传、部署、Latest 均不自动执行。

> 日常开发/测试对齐 **Docker**（compose / demo）与功能合同，不是本节默认话题。本节是**交付任务**的硬约束事实源；只有明确做 amd64 出包、K8s 安装升级、客户现场验收时才按本节执行。

| 环境 | 硬件 / 平台 | 用途 |
|---|---|---|
| 开发环境 | Apple Silicon Mac（arm64）+ Docker Desktop | 本地开发、demo、冒烟验证、出客户镜像包 |
| 客户环境 | amd64（x86_64）服务器；部署方式按客户环境确定 | 最终交付与运行；当前已验证的正式交付形态为 Kubernetes |

由此派生的硬约束（**交付任务适用**）：

- **客户镜像是 linux/amd64 单架构**，但构建发生在 arm64 Mac 上：允许 `lucy-amd64` builder + QEMU 跨架构构建，**必须**完整过 G1–G4 硬门禁（ELF 架构门禁不得以元数据代替），禁止 `FROM --platform=$BUILDPLATFORM`，禁止 `docker buildx create --use`（会污染本机 demo 默认 builder）。口径见 [`docs/specs/lucy-customer-amd64-offline-delivery-spec.md`](docs/specs/lucy-customer-amd64-offline-delivery-spec.md) v0.3+ 与 [`docs/runbooks/customer-amd64-image-build-checklist.md`](docs/runbooks/customer-amd64-image-build-checklist.md)。
- **本地脚本必须兼容 stock macOS bash 3.2**（`readarray` / `mapfile` / 负数数组下标均不可用），相关回归门禁见 `scripts/upgrade/upgrade-lucy.test.mjs`。
- 单机 compose 栈（`deploy/compose/`）是开发/演示与升级验证环境，**不是**已完成客户验收的交付形态；当前正式客户交付以 [`deploy/k8s/helm/lucy/`](deploy/k8s/helm/lucy/) Chart + amd64 镜像为准（契约见 `deploy/k8s/K8S_CONTRACT.md`）。新增 Docker 或其他客户交付形态前，必须另行补齐交付契约及安装、升级、备份恢复、引导密钥和验收门禁。

## 部署方式与版本制品解耦（全局原则）

- **部署方式按客户环境选择，不把 Helm、Docker 或 Kubernetes 绑定为 Lucy 产品本身的统一前置条件。** Kubernetes 技术上也不强制使用 Helm；可以采用纯 Manifest、Kustomize 等方式，但只有经过对应交付验证的路径才能声明为受支持。当前已验证的标准 Kubernetes 交付路径使用 Helm CLI。
- **产品版本与部署制品版本解耦。** 同一批产品能力无论通过 Docker、Helm Chart、纯 Manifest 或其他方式交付，都使用同一个 Lucy 产品版本；不得按部署渠道分叉产品版本线或让同一代码在不同渠道使用不同产品版本。
- **各类制品独立编号。** Lucy 产品版本、容器镜像标签、Helm Chart 包版本、交付包修订号和捆绑 KTX 版本互不推导。只修改 Chart 而镜像摘要不变时，可以只递增 Chart 版本，不天然要求产品升版。
- **同一产品版本可以发布一种或多种交付制品。** 发版台账必须按制品分别记录版本、摘要、支持状态和门禁结果；未发布的制品须说明原因。任何一种部署路径通过验收，都不能推定其他路径已经通过。
- 新增部署方式属于交付范围扩展，不得夹在无关的产品版本修正中默认完成；必须先明确支持边界并完成对应验证。

## 客户部署包与引导密钥（每次出包强制遵守）

- 面向首次创建管理员的客户生成部署包时，必须在供应方同次出包中同步生成或复用 `webui-bootstrap-token`，配齐实例签发状态、凭据元数据和使用说明；不得把生成、补齐或手工改绑密钥的工作留给部署人员。
- 同一逻辑实例重出包、版本升级或部署重试复用原密钥；不同实例分别签发；已有管理员不新发密钥、不重开认领。
- 密钥必须与部署入口实际读取的值一致。私有附件缺失、绑定不符或复用验证未通过，均视为客户部署交付未完成，禁止发出声称可部署的客户包。
- 通用镜像和公共软件包仍不含密钥；客户私有附件与软件包成套交付，不能把同一密钥随公共包分发给多个客户。私有附件保存在 Git、inbox、构建上下文和公共上传目录之外，目录 0700、文件 0600，不打印密钥内容。
- 出包前必须执行 [客户升级交付 Checklist](docs/runbooks/customer-v2-upgrade-release-checklist.md) 的 C01、C05、C20 及其他适用项。自动化尚未覆盖的步骤由供应方在同次出包补齐并验证，不得降级为部署人员补密钥。

具体原则和实现见 [出包时配套生成引导密钥](docs/plans/2026-10-20-build-time-bootstrap-credential-plan.md)。标准出包入口已自动生成/复用私有附件并执行 C20 门禁；自动化未覆盖的新场景仍由供应方在同次出包补齐并验证。

## KTX 依赖边界与开发优先级

KTX 是 Lucy 引用的上游依赖。本仓库只使用 KTX 提供的 CLI、接口和配置约定，
不修改 KTX 源码。功能开发、缺陷修复、兼容适配和体验优化均以 Lucy 为实施主体；
遇到 KTX 相关问题时，优先在 Lucy 的代理层、适配层、配置或文档中解决。

例外（构建期补丁）：Lucy 镜像构建时可以用 `scripts/runtime/patch-ktx-*` 修改**镜像内已安装的** `@kaelio/ktx` 制品（不是修改 KTX 源码仓库），前提是：代理层／适配层无法解决；补丁幂等、带标记；锚点缺失、命中数不为 1 或 KTX 版本不在受支持列表时**构建失败**；有单测并登记 `root-test-registry.json`；并行向上游提 PR，合入后撤补丁。已有补丁见 `scripts/runtime/patch-ktx-*`（含 REQ-0227 中文检索归一化）。

需要了解 KTX 时，直接查阅以下资料，避免重复搜索：

- [KTX 源码仓库](https://github.com/Kaelio/ktx)
- [KTX Quickstart](https://docs.kaelio.com/ktx/docs/getting-started/quickstart)

## 浏览器测试约束

正式治理见 [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) 的「验证策略：浏览器测试约束」；测试台细则见 [`docs/qa/uat/CONVENTIONS.md`](docs/qa/uat/CONVENTIONS.md)「WebUI：浏览器＋计时强制」。

简要规则：

- **WebUI 用户可见面**：开发验证与 UAT **必须**真实前台浏览器＋即时计时（与 API 耗时分列）；禁止只验后端 HTTP 却主张页面／WebUI 已通过。
- **非 WebUI**（纯 MCP／后端／脚本等）：默认不强制浏览器测试。
- Lucy 默认不做移动窄屏测试；除非用户、任务说明或已批准计划明确要求。

## 全系统术语规范

所有 WebUI、API 用户可见错误、Toast、Modal、Drawer、测试断言、Spec、Plan、Runbook 的术语必须遵守
[`webui/docs/00-product-terminology-standard.md`](webui/docs/00-product-terminology-standard.md)。

新模块新增产品概念时，必须先补充术语标准或在功能 Spec 的 `Terminology Compliance`
小节登记，再写 UI 文案、API 用户可见错误或测试断言。专业英文术语、数据库对象名、
文件名、路径和 URL 的 DOM 节点必须按标准添加浏览器翻译防御。

## 临时文件落位

默认临时文件、一次性审计输出、过程性报告落在仓库根目录 [`inbox/`](inbox/)。
`inbox/` 定位为 tmp 文件夹，进程结束后可随时删除。

项目本身的正式 spec、代码、配置、运行时上下文不属于此约定；这些文件仍按
[`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) 的落位规则维护。
