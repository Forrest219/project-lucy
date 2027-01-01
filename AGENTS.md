# project-lucy Agent 开发入口

发布任务从[定版、打标到客户下载链接](docs/runbooks/lucy-release.md)进入，默认只读，按当次授权分阶段执行。

本仓库开发治理规则以 [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) 为总纲，专题正文分置如下（本文件只做入口与高频红线提示，不复述第二套口径）：

| 场景 | 唯一正文（SOT） |
|---|---|
| 日常开发红线、Plan Mode、分支与 CI、验证策略 | [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) |
| Spec 落盘、功能闭口与发布取证、MIP 分级验收、产品侧修复收口、三台账与阶段码、终稿确权（S2） | [`docs/governance/spec-and-ledger-governance.md`](docs/governance/spec-and-ledger-governance.md) |
| 首次拉取 Onboarding、本地 Docker demo 重建与镜像缓存 | [`docs/runbooks/onboarding.md`](docs/runbooks/onboarding.md) |
| 语义层（manifest/overlay）、KTX 依赖边界（含构建期补丁）、Claude Desktop / Skills | [`docs/governance/ktx-and-semantic-layer.md`](docs/governance/ktx-and-semantic-layer.md) |
| 客户镜像出包 SOP、制品解耦与引导密钥硬约束（**仅出包/交付任务用**） | [`docs/runbooks/lucy-customer-image-delivery-sop.md`](docs/runbooks/lucy-customer-image-delivery-sop.md) |

## 开工先按改动选择依据

从[开发总纲的触发规则](docs/governance/DEVELOPMENT.md#core-standards)进入。产品与版本取舍查[愿景 §1、§5、§6](docs/governance/vision.md)，能力、授权和执行查[架构框架](docs/roadmap/lucy-20261212-product-architecture-framework.md)，所有可见面含公开页查[设计系统](webui/docs/design-system/README.md)。按[登记与退回规则](docs/governance/spec-and-ledger-governance.md#alignment)写明适用域、依据、批准边界与正反验收，普通 PR 也须可追溯。

## 高频红线（每次会话默认生效）

- **[数据比对必须使用确定性脚本](docs/governance/DEVELOPMENT.md#data-comparison)**。禁止用大模型比对数据或裁定正确性。用独立真值和预先约定的容差复算，保留逐项证据。
- **[先验证问题，再扩大投入](docs/governance/DEVELOPMENT.md#problem-validation)**。提出产品缺口或因测试失败追加改造前，按[问题验证手册](docs/runbooks/lucy-problem-validation/SKILL.md)核对任务、证据和决定。已有有效证据直接复用。
- **主路径可用性优先（第一性原理）**：迭代／新功能可以加约束，但不得把最终用户既有主路径变成无逃生的不可用；验收须同时覆盖「约束生效」与「合法用户仍可用」（含纯 MCP）。新功能 Spec 必含 [`docs/governance/user-personas.md`](docs/governance/user-personas.md) 4 画像判定，判 `↓` 须有补偿路径与验收编号。
- **Docker 对齐 & Compose 生命周期**：日常开发与测试以功能合同为主，环境对齐本机 Docker（compose / demo），默认不谈客户 K8s / Helm。一律用 `docker compose -f deploy/compose/<file>.yml` 启停并显式指定项目名；一次性 / UAT 用 `run --rm`，会话结束必须 `down`（保留 named volume），禁止裸 `docker run`。
- **[新 Spec 的验收范围](docs/governance/spec-and-ledger-governance.md#acceptance-scope)**。普通功能验证本条承诺及直接相关的拒绝与恢复，普通 MCP 默认 `mip local`。追加故障演练、专项 MIP 或跨 Spec 联验须说明必要性和阻断边界，Plan 与 UAT 同步。
- **新 Spec 的测试基线**：普通功能默认 `2C/4Gi`、`lean` 小夹具，不继承历史低配或 `target-3m` 压测。仅性能、容量或特定压力场景按需提高资源。起草时按[选型与示例](docs/qa/uat/scale-baseline.md#new-contracts)分列资源、夹具和复用策略。大卷先 `check`，仅资源不符不得重灌。
- **导航 IA 变更（委托人独立确认）**：增删改一级分组、二级菜单项或二级页内分页 Tab，必须获委托人针对当次清单的独立明示确认；终稿确权／开发授权／功能收口均不代替。
- **WebUI 新建／改版与浏览器验证**：新建／改版页遵循 [`webui/docs/design-system/25-new-page-blueprint.md`](webui/docs/design-system/25-new-page-blueprint.md) 并过 `npm --prefix webui run lint:design-system`。触及 WebUI 用户可见面必须真实前台浏览器＋即时计时（与 API 耗时分列）；非 WebUI 默认不测浏览器；默认不做移动窄屏测试。
- **术语规范**：全系统遵守 [`webui/docs/00-product-terminology-standard.md`](webui/docs/00-product-terminology-standard.md)，专业术语与对象名 DOM 须加翻译防御。
- **主干与维护线**：见 [`DEVELOPMENT.md`「主干开发与发布分支」](docs/governance/DEVELOPMENT.md#trunk-and-release)。`lucy-v0.42`、`lucy-v0.43` 已永久封存。开工与提交前核对 worktree、当前分支与 PR 目标。
- **三台账、阶段码与授权边界**：**需求台（常青需求池 SOT）**＝[`docs/backlog/README.md`](docs/backlog/README.md)（归档见 [`archive.md`](docs/backlog/archive.md)；版本范围见 [`docs/releases/README.md`](docs/releases/README.md)）；**开发台**＝Spec 头部「阶段／状态」；**测试台**＝[`docs/qa/uat/INDEX.md`](docs/qa/uat/INDEX.md)；勾连＝[`docs/governance/e2e-ledger.md`](docs/governance/e2e-ledger.md)（`npm run lint:e2e-ledger`）。**先入需求池再动手／再叙事**；**P0 立项 ≠ 终稿确权 ≠ 开发授权**；**终稿确权（S2）**＝完成独立终审（阻断项清零或闭合，结论落 `docs/reviews/` 并回链 Spec／Plan；不强制 Codex CLI，可用其他独立评审工具或委托人明示确权）；未授权条目禁止改运行代码。**功能合同收口 ≠ UAT PASS ≠ 可上线**。改状态须同批改完现值镜像（常青需求池「阶段」列仅做阶段码同码镜像 `lint:inventory-stage`）；已作废的「未执行且不排期」「不可交付 UAT」不得抄回（`lint:spec-docs`）。

## 其他固定入口

- **双轨语境**：数据问答运行时指导走 Lucy MCP Proxy `initialize` instructions（[`webui/config/data-qa-instructions.md`](webui/config/data-qa-instructions.md)，见 [`07-mcp-auth-proxy-spec.md`](webui/docs/07-mcp-auth-proxy-spec.md) §4.4）；[`CLAUDE.md`](CLAUDE.md) 仅做指引，不得写入数据问答规则正文。
- **错题本**：[`docs/lessons/README.md`](docs/lessons/README.md)（口语别名：事故清单／问题清单／经验清单／复盘清单；登记 ≠ 开发授权）。
- **KTX 上游边界**：只引用不改 KTX 源码，问题优先在 Lucy 代理／适配层解决；构建期补丁例外与参考资料见 [`ktx-and-semantic-layer.md`](docs/governance/ktx-and-semantic-layer.md)。
- **客户镜像出包（仅交付任务适用）**：统一入口 `npm run delivery -- plan <版本> <提交> <修订号>`，先读 [`lucy-customer-image-delivery-sop.md`](docs/runbooks/lucy-customer-image-delivery-sop.md) 与 [执行清单](docs/runbooks/lucy-customer-image-delivery-checklist.md)；正式生成镜像前须停下等委托人确认，上传、部署、Latest 均不自动执行。
- **可选协作流水线与临时文件**：双核交付流水线见 [`docs/agent-pipeline.md`](docs/agent-pipeline.md)（按需调用）；一次性临时文件与过程报告落 [`inbox/`](inbox/)（tmp 目录，可随时清理）。
