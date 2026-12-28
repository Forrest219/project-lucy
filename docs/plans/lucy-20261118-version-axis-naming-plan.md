# Lucy 版本轴分工与命名规约 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.4，2026-12-27 |
| 台账号 | REQ-030-072（P1-51）· [正文](../backlog/entries/REQ-030-072-version-axis-naming.md) · [配对 Spec](../specs/lucy-20261118-version-axis-naming-spec.md) |
| 状态 | S5｜一期开线与 Preview 功能合同已收口。测试台 PASS WITH FINDINGS。原第二阶段已拆至 REQ-0332 |
| 授权边界 | 机制已由 [PR #270](https://github.com/Forrest219/project-lucy/pull/270) 合入。计划登记与 0.45.0 开线已分别由 [PR #272](https://github.com/Forrest219/project-lucy/pull/272)、[PR #273](https://github.com/Forrest219/project-lucy/pull/273) 合入主干。打标签、发布与交付仍分别确认。原第二阶段已拆至 REQ-0332，本 Plan 不授权其开发 |
| 验收 | [UAT-SUITE-REQ030-072-VERSION-PREVIEW](../qa/uat/suites/req030-072-version-preview/suite.md) · PV-01 至 PV-12，PASS WITH FINDINGS · [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md) · [隔离实测](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md) · [CR](../reviews/2026-12-27-req030-072-phase1-cr.md)。[终审](../reviews/2026-12-27-req030-072-phase1-final-review.md) · [收口](../reviews/2026-12-27-req030-072-s5-closure-record.md) |
| 目标版本 | P0，随 v0.45.0 预览跟踪。非核心。原第二阶段见 REQ-0332 |
| 夹具与性能 | lean，复用专用隔离卷，缺失时只初始化一次。mip.exempt，实施前与合入前按实际变更复核 |

## 1. 目标与依赖

让已完成开线的日常 Docker 安装显示目标数字与 Preview。只改变构建及只读身份展示，不改询问执行链路。验收必须分清「机制已具备」「已在目标线开线」「运行实例已更新」。

现行主干已完成前两步：机制由 PR #270 合入，0.45.0 由 PR #272／#273 开线。第三步已由 [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md) 登记。隔离跑次不能单独结案。

v0.4 取代[旧计划](https://github.com/Forrest219/project-lucy/blob/eb00bfe3b262aa063791fc5d0e478f2e08c71203/docs/plans/lucy-20261118-version-axis-naming-plan.md)的 0.30 施工顺序。本条不等待候选分配器，也不将其纳入开线命令。目标基线为 main，另用临时维护线做隔离对照，不创建真实维护分支。v1.1 按现行实现回写任务结果与剩余验收，不新开施工范围。v1.2 登记第二阶段冻结。v1.3 将原第二阶段拆至 REQ-0332。v1.4 登记开线后复验并推进一期 S5。

## 2. 开工前置

机制施工前置已满足并完成。后续只剩真实开线后复验登记。原第二阶段已拆至 REQ-0332。下列条目保留为当时开工条件与现行复验边界。

1. **设计复核**。以 Spec §1 的源码和 Codex 对照为起点，复核最新主干、投影、交付入口、REQ-0238、REQ-0262 及旧页面合同。若审批来源、冻结机制或允许的候选入口与现场不符，先修订合同再投用。禁止用可编辑参数代替受保护记录。v1.1 复核基线为 `origin/main@b352f3be7`。
2. **授权**。独立终审与开发授权分开。机制、计划登记和 0.45.0 开线已合入主干。打标签、实际发布、客户制品和 Latest 仍各自另行确认。原第二阶段见 REQ-0332，本 Plan 不授权其开发。
3. **现场前置**。复验以当时最新 origin/main 开独立工作树。核对目标线、已发布 tag、历史台账、现有制品身份与基线测试。记录实际源 SHA、平台、Compose 项目、隔离端口与卷。现行目标号是 `0.45.0`，不再把该号写成未登记示例。
4. **运行边界**。仅使用隔离本机 Compose，显式项目名和 `deploy/compose/` 下文件，一次任务用 run --rm，结束 down 保留卷。禁止清卷、覆盖共享 demo 标签或复用其他任务运行容器。发布路径以临时仓库和拦截外部写的测试替身验证，不使用真实发布凭据。

## 3. 第一阶段任务与交付顺序

T1–T6 与 T7 的机制、计划登记和 0.45.0 开线已落地。任务编号保留为实施记录。开线后安装、回退与关键路径复验已登记。

### T1 基线与测试先行

**落地**：夹具、旧 lint 对照与目标检查负例已合入主干。隔离验收覆盖了计划、开线和同 PR 自证分类。开线后按现行 `0.45.0` 复验已登记，不再把开线前 `0.44.2` 当作现行产品号。

- 建立最小 Git 夹具。旧提交、正式标签与台账一致，后续提交已变更代码却仍为旧数字。模拟 main、已接入和未接入的 release/X.Y、PR 合并提交及浅克隆缺对象。
- 先复现旧投影检查通过、目标错位，再增加目标检查失败用例。锁定旧版双键、公开 GET、诊断快照、提交复制、旧版隐藏 dirty、客户候选合法路径及错误 tag 拒绝。
- 产出为基线对照和预期失败清单。不可将测试替身输出当作真实安装结果。

### T2 目标解析、开线工具及恢复

**落地**：`npm run version:open`、`lint:version-target` 与私有补丁存储已合入。PR #273 已在真实主干完成 `0.45.0` 开线。开线后复跑零差异已登记。故障注入仍以隔离证据为主，真实保护分支与冻结窗口见跑次 Finding。

- 复用[版本治理](../../scripts/release/lucy-version-governance.mjs)的数字解析。实现 Spec §2.1 的 B/H 分类表。分别测试未接入、首次登记、待开线、开发中、切版中、已结束和撤销。保留区按字段精确匹配，无法证明文档豁免的按产品变更处理。机器字段不能被候选分支自证。
- 新增 `npm run version:open -- <X.Y.Z> --line <line> --base <sha> [--dry-run]`，默认仅产出独立补丁；`--verify-applied` 复验已应用树。共享 §2.2 的渲染和 lint 清单，覆盖四份实例 JSON、三份 Helm 示例、手册数字行、CHANGELOG、[占位台账](../../scripts/release/release-ledger.mjs)和历史负控。
- 私有临时索引复验后独占发布补丁。注入生成中断、完成后中断、竞争、损坏、应用失败、第三方编辑和重复执行。验原工作树始终不变，任何不完整输出不能消费。另在一次性干净工作树校验应用。
- 扩展 [release-consistency](../../scripts/release/release-consistency.mjs) 与 [release-runner](../../scripts/release/release-runner.mjs)，预览一致性与正式切版预检各自设正负例。冻结批准在准备 PR 之后绑定源，不把 PENDING 作为唯一判据。

### T3 Docker 构建身份与安装核验

**落地**：权威目录 `/usr/share/lucy/build/`、普通入口强制 `preview`、宿主错号失败已合入。开线后主干提交的安装、热缓存与回退见 [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。

- 核对 Dockerfile、.dockerignore、根 Compose、[demo](../../deploy/compose/docker-compose.demo.yml)、[普通升级](../../scripts/upgrade/upgrade-lucy.sh)、[split](../../scripts/demo/upgrade-demo-split.sh)、CI 和现有离线出包入口。逐入口登记产品号、SHA、dirty、构建用途的取值与默认值。demo 及 split 补足显式传参，构建阶段对拍上下文 VERSION，不接受不同的宿主覆盖。
- 检查 [H3 的 N 与 N−1](../../scripts/gates/k8s-kind-h3-gate.sh) 构建调用。分别从各自源码树取 VERSION、SHA、状态，拒绝状态采集失败。旧格式按原约定验，不给旧镜像补造新身份。N−1 已采用新格式时同样显式传参。
- 在升级、split、[p0-smoke](../../scripts/gates/p0-smoke.mjs) 和[修订写入器](../../scripts/release/lucy-build-revision.mjs)入口检查原值，禁止提前将异常转成干净。构建前对拍 VERSION 和前端值，最终 chown 后在独立 root 目录写三文件，保留兼容副本。输出 schema 标签与独立构建回执，验证应用 UID 不能替换。
- 普通入口仅 preview。受控入口以已批提交的隔离快照构建，显式写 unknown，保留原摘要晋级。不得用调用参数直接取得受控资格。

- 安装核验比较预期源、最终镜像 ID、实际容器引用、文件和接口。发现本地标签漂移、旧容器未重建或卷遮蔽时明确报出差异，阻断验收，禁止修改运行中的版本记录。为测试入口提供隔离的镜像名与 Compose 项目，保留缓存和卷。
- 验证普通开发构建可含本地变更，受控候选使用真实源状态检查，不能只相信用户传入的 dirty=0。无法证明来源则停止候选步骤。

### T4 双接口与旧镜像

**落地**：启动时冻结一份公开身份；`/api/health` 在诊断数据之后覆盖该快照，`/api/version` 直接返回同一快照。`candidateVersion` 固定为 null。服务端与前端回退现值为 `0.45.0`。开线后双接口复验已登记。

- 在 [服务端解析器](../../webui/server/lucy-version.ts) 与 [进程身份初始化](../../webui/server/index.ts) 统一新旧解析，新增字段只在公开白名单里投影。健康响应合并诊断数据后以进程快照为准，版本路由直接返回同一快照。禁止请求路径重新读盘或访问注册表。
- 测试 api-version-route、lucy-version、req0262-wave-p1-contracts、memory-probe-diagnostics 及响应白名单。缺字段、旧快照、非法数据、伪造环境、降级、公开 GET 正例及 POST、相似路由负例均须覆盖。同步现行接口说明与示例，不放宽其他探针断言。

### T5 版本页、帮助和兼容

**落地**：版本页只消费 `/api/health`。Preview、阶段未记录、版本信息不一致已登记。开线后前台截图与分列计时见 [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。

- 在 [VersionInfo](../../webui/src/pages/admin/VersionInfo.tsx)、[数字格式化](../../webui/src/lib/lucyVersion.ts)、[提交格式化](../../webui/src/lib/lucyRevision.ts) 实现 E1–E8。保留产品数字节点，另放状态文本。未取得数据和错误均不猜版本。复制使用原始合法 SHA，不复制后缀。
- 维持[原页面合同](../specs/lucy-20261030-version-info-identity-spec.md)隐藏 dirty。锁住旧接口、双键冲突、合法与非法 SHA、KTX、复制反馈和翻译防御。对同址重装、旧缓存、刷新失败、迟到响应、重试和复制动作测状态互斥。

- 同步术语、手册、版本矩阵与帮助。区分产品版本、预览阶段、构建来源和正式放行，无导航或权限变更。

### T6 CI 与发布写入前置检查

**落地**：日常 CI 在安装依赖前加载基线目标检查器。发布工作流先跑只读 `release-admission`，写任务依赖 `allowed_write=true`。审批记录来自 `LUCY_RELEASE_APPROVAL_RECORDS`。旧 ref、真实审批变量与仓库写权限隔离见开线后跑次 Finding，不得据此宣称全历史零写。

- [日常 CI](../../.github/workflows/lucy-ci.yml) 运行版本投影与目标比对，覆盖仅改范围单、构建脚本、版本和台账的差异。纳入受影响检查与聚合判定，不能因路径筛选跳过关键校验。PR、push、定时与手动分别按 Spec §2.1 取源。当前 push 仅 main，维护线接入时补等价校验。若启用合并队列须接入对应事件。基线变化按最终合并树复核。
- 建立 Spec §4 分线接入清单和标签／调度前复核步骤。对照历史工作流和已接入工作流的任务可达图，记录旧入口的写权限风险和实际隔离范围，不能将旧 ref 列作已保护。
- [发布工作流](../../.github/workflows/lucy-release.yml) 先由只读任务分类，再按允许列表控制 customer-amd64-native、real-e2e、mcp-inquiry-performance-release、customer-release-readiness、release-package 及所有可能写包的入口。检查 dependencies、if、always 和手动输入，避免上游跳过时下游误跑。签发写权限、登录、推镜像之前必须已有允许判定。保留手工 diagnostics 和兼容性检查的只读语义。
- 将 customer-amd64-native 的构建和本地核验拆到只读前置任务。传递受保护的镜像归档及证明，只在通过的写任务恢复、验 ID、登录、推送。校验 registry 清单至配置的关联，再按不可变引用测试与晋级。同步 §4 事件表、手动目标约束和已有工作流合同断言。
- 同一准入检查覆盖 scripts/release 下的 build-customer-amd64-image.sh、delivery.py 导入、offline/control.py、prepare.py、recheck.sh 及复用、验证、发布路径，覆盖 verify-customer-image 与 [打包](../../scripts/gates/build-k8s-delivery-package.sh)。旧包按原证据只读验证和回滚，不能凭旧证明新发。
- 使用离线事件夹具断言已接入工作流的 rc.N、错误数字、污染输入或未识别事件均不能触达发布写入。允许的正式和手动候选仍须经过既有门禁，不放宽正式 tag 正则，不重建已验收的 digest。区分内部测试报告与外部制品写入。
- 同步 [命令与 CI 映射](../governance/test-layers-and-release-gates.md)、[发版流程](../runbooks/lucy-release-train-workflow.md)、[双通道说明](../roadmap/lucy-20261211-github-releases-dual-channel.md)及现有脚本测试。补交付 SOP 中冻结、解冻、复核和异常恢复的责任人与入口。涉及发布行为的调整须明确纳入授权范围。

### T7 投用顺序与首次开线

0. **合入前**。机制合入前须落实 Spec §2.1 的旧批次清点、冻结和串行复核。保护配置与旧 ref 隔离未在真实仓库完成实证，不得据此宣称发布写路径已全面投用。
1. **机制验证**。T1–T6 已在隔离仓库模拟完整开线，并完成 [隔离验收](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md)。机制 PR #270 合入时保留 `VERSION=0.44.2`。
2. **登记计划**。PR #272 已在范围单登记开发目标线 `main`、开发目标版本 `0.45.0` 与待开线状态。
3. **独立版本 PR**。PR #273 已将产品号升到 `0.45.0`，范围单目标状态转为开发中，并写入 PENDING 台账与 CHANGELOG 预览占位。无标签、无自动发布。
4. **真实安装验证**。已用主干 `b352f3be7` 重建并登记 [开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。未重建的旧实例保持旧身份。

## 4. 验收与证据

隔离验收已按[用例](../qa/uat/suites/req030-072-version-preview/cases.md)执行 PV-01 至 PV-12，报告见 [2026-12-27 隔离验收](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md)。该跑次明确：真实仓库当时仍为 `0.44.2`。主干现已开线 `0.45.0`，开线后复验见 [2026-12-27 开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。下表保留取证映射。

| Spec | 任务 | 验证与须留证据 |
|---|---|---|
| PV-01 | T1、T2、T6 | 旧 lint 绿但新目标失败的同一提交，主干与维护线的允许／拒绝表和基线 SHA |
| PV-02 | T2、T7 | dry-run 与实际路径、各投影逐项负例、PENDING 台账、第二次零差异、历史文件摘要 |
| PV-03 | T2 | 并发及原子发布前后故障注入，补丁与树摘要、并发外部编辑保留、过期基线拒绝 |
| PV-04 | T3、T7 | demo、split、CI 本地镜像，热缓存换号换提交，版本和修订文件与构建参数对照 |
| PV-05 | T3、T4 | 两个提交、一个本地变更、伪造环境及重启，镜像 ID、容器 ID 和双接口快照 |
| PV-06 | T4 | 双键等值与类型、旧客户端、并发及滞后诊断、无新增请求 I/O、公开路径正反例 |
| PV-07 | T3–T5 | 缺失、损坏与冲突矩阵，脱敏诊断、制品校验失败及旧镜像仍可用证据 |
| PV-08 | T5、T7 | E1、E5、E7、E8 前台截图、复制值与计时，真实预览与旧后端分别记录 |
| PV-09 | T5 | E2、E3、E4、E6 前台故障与恢复截图、错误反馈、计时，注明模拟方式 |
| PV-10 | T6 | 各事件任务可达图、模拟外部写计数、合法路径摘要相等及错误输入首个拒绝点 |
| PV-11 | T4–T6 | 合法纯 MCP 只读问数、无额外管理登录、原管理页权限与探针访问矩阵，留脱敏回执 |
| PV-12 | T3、T7 | 旧版→预览→原镜像回切，记录各次镜像引用、接口、卷及业务样本一致性，错装负例 |

实施后运行 `npm run lint:version`、`lint:version:test`、`lint:version-target`、`lint:version-target:test`、`lint:release-ledger`、`lint:release-ledger:test`、`lint:release-consistency`、`lint:release-consistency:test`、release-runner 正反例、`gate:k8s-static`、对应工作流契约和前后端定向测试、WebUI 构建与 `lint:design-system`。追加新增工具、镜像、事件分流的正负用例。不得仅凭 lint 代替安装。

## 浏览器验证

- 路由：/admin/version
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：docs/reviews/2026-12-27-req030-072-browser.md

## 5. 完成定义

- 使用真实前台桌面浏览器，从系统设置导航与直接刷新各取样。逐项记录导航起点、primaryReady（身份块可读且适用按钮可用，失败场景为错误可读）、health 与 version 各自 API 耗时。version 独立探测，不给页面新增请求。保留路由、视口、实际提交、截图、复制结果、异常恢复与分项判定。开线后前台证据见 [2026-12-27 开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)。
- PV-01 至 PV-12 逐项有可复核证据。模拟、CI 与真实实例分列；测试台跑次、索引、需求池、开发台和勾连表按实际状态同步。本条验收不代表已发布或可上线。测试台 PASS WITH FINDINGS。
- 原第二阶段已拆至 REQ-0332。本条不写分配器、晋级凭据或交付仓。现行代码中 `candidateVersion` 固定为 null，仓库无 `CANDIDATE_VERSION`、`docs/releases/candidates/` 或交付仓 `DELIVERY_INDEX`。

## 6. 风险与回退

| 风险 | 处置 |
|---|---|
| 错把计划当实际身份 | 页面只认当前服务端，开线检查对比受保护基线。计划改动不会重标旧制品 |
| 版本文件部分写入或冲突 | 仅复用完整补丁，冲突停写，禁止覆盖并发变更。合并前废弃有问题的差异，合并后经纠正 PR 整组修复 |
| 误伤维护、旧客户端或客户候选 | 保留兼容与合法路径对照，分支独立。出错时停用受影响的制品路径，修正分流后再验证，不绕过原门禁 |
| 展示回归或误报正式版 | 保留旧数字字段，阶段不可信时不作正式推断。必要时回退展示变更并复验双接口 |
| 错装或需回滚 | 仅在隔离测试项目切回已记录旧镜像，复用原卷，不移动已发 tag 或改写已发台账。生产回退另行授权 |
