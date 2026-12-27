# project-lucy Agent 开发入口

本仓库开发治理规则以 [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) 为总纲，专题正文分置如下（本文件只做入口与高频红线提示，不复述第二套口径）：

| 场景 | 唯一正文（SOT） |
|---|---|
| 日常开发红线、Plan Mode、分支与 CI、验证策略 | [`docs/governance/DEVELOPMENT.md`](docs/governance/DEVELOPMENT.md) |
| Spec 落盘、功能闭口与发布取证、MIP 分级验收、产品侧修复收口、三台账与阶段码、终稿确权（S2） | [`docs/governance/spec-and-ledger-governance.md`](docs/governance/spec-and-ledger-governance.md) |
| 首次拉取 Onboarding、本地 Docker demo 重建与镜像缓存 | [`docs/runbooks/onboarding.md`](docs/runbooks/onboarding.md) |
| 语义层（manifest/overlay）、KTX 依赖边界（含构建期补丁）、Claude Desktop / Skills | [`docs/governance/ktx-and-semantic-layer.md`](docs/governance/ktx-and-semantic-layer.md) |
| 客户镜像出包 SOP、制品解耦与引导密钥硬约束（**仅出包/交付任务用**） | [`docs/runbooks/lucy-customer-image-delivery-sop.md`](docs/runbooks/lucy-customer-image-delivery-sop.md) |

## 高频红线（每次会话默认生效）

- **主路径可用性优先（第一性原理）**：迭代／新功能可以加约束，但不得把最终用户既有主路径变成无逃生的不可用；验收须同时覆盖「约束生效」与「合法用户仍可用」（含纯 MCP）。新功能 Spec 必含 [`docs/governance/user-personas.md`](docs/governance/user-personas.md) 4 画像判定，判 `↓` 须有补偿路径与验收编号。
- **Docker 对齐 & Compose 生命周期**：日常开发与测试以功能合同为主，环境对齐本机 Docker（compose / demo），默认不谈客户 K8s / Helm。一律用 `docker compose -f deploy/compose/<file>.yml` 启停并显式指定项目名；一次性 / UAT 用 `run --rm`，会话结束必须 `down`（保留 named volume），禁止裸 `docker run`。
- **夹具档与复用**：默认 **lean**，按套件选最低充分档（[`docs/qa/uat/scale-baseline.md` §0](docs/qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；万表压测先 `check`、复用 named volume，仅资源限额 FAIL 不得重灌数据，勿默认 `ensure:target-10k`。
- **导航 IA 变更（委托人独立确认）**：增删改一级分组、二级菜单项或二级页内分页 Tab，必须获委托人针对当次清单的独立明示确认；终稿确权／开发授权／功能收口均不代替。
- **WebUI 新建／改版与浏览器验证**：新建／改版页遵循 [`webui/docs/design-system/25-new-page-blueprint.md`](webui/docs/design-system/25-new-page-blueprint.md) 并过 `npm run lint:design-system`。触及 WebUI 用户可见面必须真实前台浏览器＋即时计时（与 API 耗时分列）；非 WebUI 默认不测浏览器；默认不做移动窄屏测试。
- **术语规范**：全系统遵守 [`webui/docs/00-product-terminology-standard.md`](webui/docs/00-product-terminology-standard.md)，专业术语与对象名 DOM 须加翻译防御。
- **主干与维护线**：见 [`DEVELOPMENT.md`「主干开发与发布分支」](docs/governance/DEVELOPMENT.md#trunk-and-release)。`lucy-v0.42`、`lucy-v0.43` 已永久封存。开工与提交前核对 worktree、当前分支与 PR 目标。
- **三台账、阶段码与授权边界**：**需求台（常青需求池 SOT）**＝[`docs/backlog/README.md`](docs/backlog/README.md)（归档见 [`archive.md`](docs/backlog/archive.md)；版本范围见 [`docs/releases/README.md`](docs/releases/README.md)）；**开发台**＝Spec 头部「阶段／状态」；**测试台**＝[`docs/qa/uat/INDEX.md`](docs/qa/uat/INDEX.md)；勾连＝[`docs/governance/e2e-ledger.md`](docs/governance/e2e-ledger.md)（`npm run lint:e2e-ledger`）。**先入需求池再动手／再叙事**；**P0 立项 ≠ 终稿确权 ≠ 开发授权**；**终稿确权（S2）**＝完成独立终审（阻断项清零或闭合，结论落 `docs/reviews/` 并回链 Spec／Plan；不强制 Codex CLI，可用其他独立评审工具或委托人明示确权）；未授权条目禁止改运行代码。**功能合同收口 ≠ UAT PASS ≠ 可上线**。改状态须同批改完现值镜像（常青需求池「阶段」列仅做阶段码同码镜像 `lint:inventory-stage`）；已作废的「未执行且不排期」「不可交付 UAT」不得抄回（`lint:spec-docs`）。

<a id="local-worktrees"></a>
## 本机工作树、活跃任务与验收证据

以下步骤适用于配置了 `lucy-wt` 的这台 Mac。接手任务先用 `git -c core.quotePath=false worktree list --porcelain` 和 `git status -sb` 核对路径、分支、锁和已有改动。

1. **创建**。每个写入任务使用独立 worktree。新建时用 `lucy-wt <name> -b <new-branch> <start-point>`，已有分支用 `lucy-wt <name> <branch>`。新树统一放在 `/Volumes/HK外接硬盘/worktrees/project-lucy-inbox/<name>`，存量 `inbox/wt-*` 保持原位。盘离线、卷校验失败或工具不可用时停止新建并报告，禁止回退到内盘或对离线登记执行 `git worktree prune`。
2. **保护**。开始写入前，外接盘工作树用 `lucy-wt --hold <name>` 加锁（传目录名）。存量本地树用 `git worktree lock --reason "<任务号>" "<路径>"`，也可在树根创建 `.lucy-keep` 或 `inbox/.lucy-keep`。跨会话、等待 PR、CI、UAT 或人工确认时持续保留，交接时说明路径、保护方式和未完项。已有锁或标记先核对归属，禁止覆盖或解除其他任务的保护。
3. **留证**。正式验收材料按合同脱敏后随提交保留。需留存但不入库的日志、截图、计时和首败记录，在解锁前另存到工作树外的私有目录 `~/Library/Application Support/clean-safe-caches/archives/`，按任务和候选 SHA 分开，记录来源、文件清单和 SHA-256，回读核验。不得打包凭据或上传本地原始包。`inbox/` 不能作为唯一副本。
4. **收尾**。任务及约定的合并后检查结束、证据已验证且无人继续使用时，才用 `lucy-wt --release <name>` 解除本任务的工具锁。原生锁用 `git worktree unlock "<路径>"`，标记只移除本任务创建的那一份。清理前用 `lucy-wt --dry-run` 核对判定。归档失败、归属不明或仍有待交接改动时保留现场并报告，不得用 `git worktree remove --force` 或直接删目录绕过保护。

定时任务每 15 分钟检查一次。满足合并、干净、无占用等条件并连续静默至少 24 小时后，先将符合条件的忽略文件归档为 ZIP，下一轮复核通过后才可移除工作树。自动归档不能代替交付前留证。详见本机 `~/Library/Application Support/clean-safe-caches/README.md`。

## 其他固定入口

- **双轨语境**：数据问答运行时指导走 Lucy MCP Proxy `initialize` instructions（[`webui/config/data-qa-instructions.md`](webui/config/data-qa-instructions.md)，见 [`07-mcp-auth-proxy-spec.md`](webui/docs/07-mcp-auth-proxy-spec.md) §4.4）；[`CLAUDE.md`](CLAUDE.md) 仅做指引，不得写入数据问答规则正文。
- **错题本**：[`docs/lessons/README.md`](docs/lessons/README.md)（口语别名：事故清单／问题清单／经验清单／复盘清单；登记 ≠ 开发授权）。
- **KTX 上游边界**：只引用不改 KTX 源码，问题优先在 Lucy 代理／适配层解决；构建期补丁例外与参考资料见 [`ktx-and-semantic-layer.md`](docs/governance/ktx-and-semantic-layer.md)。
- **客户镜像出包（仅交付任务适用）**：统一入口 `npm run delivery -- plan <版本> <提交> <修订号>`，先读 [`lucy-customer-image-delivery-sop.md`](docs/runbooks/lucy-customer-image-delivery-sop.md) 与 [执行清单](docs/runbooks/lucy-customer-image-delivery-checklist.md)；正式生成镜像前须停下等委托人确认，上传、部署、Latest 均不自动执行。
- **可选协作流水线与临时文件**：双核交付流水线见 [`docs/agent-pipeline.md`](docs/agent-pipeline.md)（按需调用）；一次性临时文件与过程报告落 [`inbox/`](inbox/)。仅可清理本任务不再需要的临时文件，验收证据按[本机工作树约定](#local-worktrees)留存。
