# project-lucy 开发治理（Development Governance）

> 本文档面向**在本仓库写代码 / 改配置的 agent**（Claude Code、Codex 等）。

## 双轨语境：先看这里

本仓库有**两套独立语境**，混读会导致 prompt 污染或规则错配。其中开发态语境拆成两个并行入口（本规则文档 + 角色库），所以下表列 3 行：

| 文件 | 语境 | 谁读 | 注入方式 |
|------|------|------|---------|
| Lucy MCP Proxy `initialize` instructions（内容来源 `webui/config/data-qa-instructions.md`） | **运行时**：数据问答规则 | 任何走 `:7879` 连接的客户端（Codex、Cursor、Claude Code 等） | MCP `initialize` 响应注入，见 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4 |
| `AGENTS.md` → 本文件 | **开发态**（规则）：代码 / 配置修改治理 | Claude Code、Codex 等 coding agent | agent 启动时读取 AGENTS.md |
| `docs/agent-pipeline.md` | **开发态**（流程）：可选的 vibe coding 完整交付流水线 | 同上，按需调用 | 同上 |

**规则**：两套语境只做单向引用，不互相复制内容。开发规则不得写入 `CLAUDE.md` 或 `webui/config/data-qa-instructions.md`；数据问答规则不得写入本文件。`CLAUDE.md` 现在只做指引（指向 `AGENTS.md` 和 proxy instructions 机制），不再承载数据问答规则正文。

### 专题治理文档导航（按需查阅）

本文件保留开发态核心红线、分支与 CI、验证策略；高容量专题正文拆至以下文档（各为唯一事实源）：

| 主题 | 唯一正文 |
|---|---|
| Spec 落盘清单、功能闭口与发布取证、MIP 分级验收、状态登记与三台账、终稿确权（S2） | [`spec-and-ledger-governance.md`](spec-and-ledger-governance.md) |
| 首次拉取 Onboarding、本地 Docker demo 重建与镜像依赖层缓存原则 | [`docs/runbooks/onboarding.md`](../runbooks/onboarding.md) |
| 语义层（manifest/overlay）、Claude Desktop 接入、KTX 依赖边界与构建期补丁、Skills 状态 | [`ktx-and-semantic-layer.md`](ktx-and-semantic-layer.md) |
| 客户镜像出包 SOP、制品解耦原则与引导密钥硬约束（仅出包/交付任务用） | [`docs/runbooks/lucy-customer-image-delivery-sop.md`](../runbooks/lucy-customer-image-delivery-sop.md) |

---

## 适用范围

- **适用**：修改 `webui/`、`ktx.yaml`、`semantic-layer/`、`skills/`、`.ktx/` 等仓库源码与配置的任何会话
- **不适用**：纯数据问答场景——那部分规则在 `webui/config/data-qa-instructions.md`（由 Lucy MCP Proxy 注入，见 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4），不要把本文档内容同步进去

## 第一性原理：主路径可用性优先（迭代／新功能）

> 触发：错题 [`docs/lessons/2026-11-16-source-ambiguity-gate-deadlock.md`](../lessons/2026-11-16-source-ambiguity-gate-deadlock.md)（P0-3 表级歧义门闩「拦得住」收口后，纯 MCP 主路径无逃生）。委托人 2026-11-16 批准写入本文件为**每一次迭代版本或功能分支开新功能时的第一性原理**。

**一句话：** 新功能可以增加约束，但**不得**把最终用户既有主路径变成无逃生的不可用，也不得以「安全／正确性已验」为借口降低真实可用体验。

### 强制含义

1. **用户主路径可用性 ≥ 「只证明新约束生效」。** Spec／UAT 若只验「拦住／拒绝／门禁触发」而不验「合法用户在部署实况下仍能完成原任务」，不得主张功能合同收口，更不得叙事为「用户已可用」。
2. **部署实况必须点名。** 开 Spec／开分支时写清目标客户端（至少含：纯 MCP＝Cursor／Claude／WorkBuddy 等；若依赖 WebUI／person／宿主 attestation，须写明，且不得默认「有宿主」）。缺宿主时的逃生或降级必须是合同的一部分，不能标成可选／BLOCKED 却仍收口。
3. **拒绝必须有可执行下一步。** 用户可见拒绝不得只有误导性故障文案（例如假「Schema 不可判定」）且无可引用重试／确认／钉选路径。
4. **功能合同收口 ≠ 用户可用 ≠ 可上线。** 「拦得住」PASS 不能单独结案；主路径成交或合同写明的 MCP 可达逃生未验通＝未完成。
5. **允许加硬门禁，禁止无逃生硬门禁。** 防误报／防越权仍然要做；但必须同时设计并验收放行／钉选／确认／降级之一，且该路径在声明的客户端上可达。kill switch／口头改问法／只改 instructions **不得**冒充本原则下的正式修复。

**画像维度：**「最终用户」不是一个整体。本文件把它拆成 4 个可定位画像（问数方／治理方／运维方／管理层）：受影响画像、体验判定（`↑`／`＝`／`↓`）与负向补偿门槛见 [`user-personas.md`](user-personas.md)。本条只保护**主路径可用性**，不替代画像判定；两者都要答。

### 开 Spec／开分支／写 UAT 时的检查（须能答「是」或显式记 GAP）

| # | 问题 |
|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在**同一部署实况**下可执行且纳入必做 UAT？ |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」，而不是只覆盖前者？ |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED，从而掩盖产品不可用？ |

`AGENTS.md` 与 Cursor 规则只**指向**本节，不另写第二套口径。

## 导航信息架构变更：委托人独立确认（强制）

> 触发：2026-11-22 委托人发现二级菜单出现未预期页签（如 `/admin/ops-steps`／P1-68）。功能合同收口或开发授权**不能**顺带批准导航可见面变更。委托人批准写入本文件为**全库强制规则**。

### 强制含义

1. **增删改一级分组、二级菜单项，或二级页内的分页 Tab**（会进入主导航、改侧栏结构、或改变页内主导分页／URL 可读结构者），**必须获得委托人的独立明示确认**，与终稿确权、开发授权、功能合同收口互不替代。
2. Spec／Plan／UAT **可以提案**导航变更（写清增删项、分组、路由、受影响画像），但**不得**在未获该独立确认前改运行导航或把它当成已批准交付面。
3. **一次确认只覆盖当次列出的导航变更清单**；同 Spec 后续再增删导航项须重新确认。

### 需要独立确认

| 变更类型 | 典型落点 |
|---|---|
| 一级分组增删／改名／重排 | `navGroups` 分组、`06-navigation-ia.md` 分组树 |
| 二级菜单项增删／改名／改 `to`／改分组归属 | `webui/src/app/navigation.ts`、主导航事实表 |
| 二级页内分页 Tab 增删／改名／改默认 Tab（进入 URL 或主导航可读结构） | 页面路由 Tab、IA 文档中的「页面内二级入口」 |

### 一般不必（仍须遵守术语／设计规范）

- 页内筛选、状态 pill、表格列、空／加载／错误态文案
- Drawer／Modal／页内链接（**不进**主导航）
- 兼容重定向、历史书签路由保留（主导航已移除或不展示）
- 仅实现已确认清单、不改变可见导航结构的代码修复

### 改代码前的检查（须能答「是」）

1. 本次 diff 是否触及上表「需要独立确认」任一类？若是 → 会话里是否已有委托人**针对该导航清单**的明示确认？
2. 若尚无确认 → **停手**：只允许在 Spec／Plan／IA 文档中提案，不得改 `navigation.ts`、主导航挂载、`06-navigation-ia.md` 事实表中的对应行，也不得把未确认项写进 `user-facing` 交付主张。
3. 确认后落地时，同批更新 [`webui/docs/06-navigation-ia.md`](../../webui/docs/06-navigation-ia.md) 与实现，并在 Spec／收口记录中写明确认日期与确认范围。

**与机器门禁的关系：** `lint:ia-boundary` 只校路由／边界一致性，**不**代替本条人工确认。门禁全绿 ≠ 导航变更已获批准。

## Docker 对齐：功能优先，默认不谈客户部署环境

开发和测试以**功能本身**为准（需求台总账、Spec 功能合同、测试台 UAT），运行与验证环境对齐 **Docker**（本机 compose / demo），不是客户用什么环境部署。

- **默认对齐功能 + Docker**：解释概念、排期、实现、验收、日常对话，都以功能合同与可观察行为为准；本地跑通与回归默认走 Docker demo / compose，不默认假设客户 K8s / Helm。
- **默认不关心客户部署环境**：除非用户或当前任务**明确**要求出包、发布取证、客户现场、Helm / K8s / 离线镜像等交付工作，否则不要把讨论、解释或验证默认导向客户拓扑、Helm Chart、K8s 契约或客户环境证据。
- **仓库里仍有交付章节与 runbook**：那是交付任务的事实源，不是日常开发/测试的默认上下文。看到 Helm、Chart、客户 amd64 等词，先按制品/路径名理解；不要自动展开成「我们必须关心客户怎么部署」。
- 与下文「证据等级门槛」一致：**客户环境证据不是功能合同收口的必要条件**；功能收口 ≠ 可上线 ≠ 客户现场已验。

### Compose 生命周期：会话结束必须 down

本机 Docker 环境一律通过 `docker compose -f deploy/compose/<file>.yml [override...]` 启动与关闭，显式指定项目名（`-p <name>` 或 compose 文件 `name:`），与 [`docs/runbooks/deployment-docker.md`](../runbooks/deployment-docker.md)「Compose project name」口径一致。**禁止**用裸 `docker run` 起长驻容器或留下无主容器。

- **一次性 / UAT 容器**：临时命令用 `docker compose run --rm`；验证套件结束后立即 `docker compose ... down`，不留运行中或 Exited 残留。worktree 专属夹具环境（如 `.worktrees/<branch>/deploy/compose/`）在功能收口或 worktree 删除前必须一并 `down` 并清理专属 named volume。
- **会话结束收口**：每次功能验证会话结束（切任务、下班、`orbctl stop` 前）执行 `docker compose ... down`（保留 named volume）；仅在确认弃用数据时才 `down -v`。
- **巡检**：不确定是否有遗留时用 `docker compose ls -a` 与 `docker compose -p <name> ps -a` 检查；不要只 `docker compose stop`——容器会残留为 Exited 状态，容易遗忘。
## 夹具档与复用（最低充分档；万表先 check）

UAT／压测造数水位以 [`docs/qa/uat/scale-baseline.md`](../qa/uat/scale-baseline.md) **§0** 为唯一选型 SOT（lean／scale／target-3m／target-10k）。本仓库其余文档与 Agent 规则只放短指针，不维护第二套数字。

- **最低充分档**：套件／Spec 未要求规模前置 → 默认 lean；合同只要 scale／`target-3m` 时**禁止**默认 `ensure:target-10k`。
- **小批量专属夹具**（几十～百表、特定 Role／RLS）可按套件自建、测后清理；**大规模压测底座**（`target-3m`／`target-10k`）默认复用本机 Docker／OrbStack named volume。
- **先 check、再决定是否 ensure**：跑 `check:target-10k`（等）前确认 `DOCKER_CONTEXT` 与容器名（非默认栈设 `UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER`）。**仅资源行 FAIL**（未挂 2C／4Gi）→ 挂限额 overlay 重建容器并**保留原卷**，严禁因此重灌；**仅数据水位缺口**才 ensure。细则见 scale-baseline §0.3。
- 新功能 Spec／配对 Plan／UAT fixtures 须声明最低充分夹具档与复用策略（落盘清单第 23 条）。引导 Plan：[`lucy-20261209-fixture-tier-reuse-guidance-plan.md`](../plans/lucy-20261209-fixture-tier-reuse-guidance-plan.md)。

<a id="trunk-and-release"></a>

## 主干开发与发布分支（REQ-0275）

[切换计划](../plans/lucy-20261215-trunk-release-cutover-plan.md) A2 要求先核实建线提交与保护，再用真实 PR 验证必检。当前 0.42 维护线从已推送标签 `v0.42.3` 的提交 `cdca3651794ff2c2c7f34adbfc78cc33eed8def6` 建立。后续维护线按需从经核准的提交切出，创建前核对同名分支、标签、范围差异及保护规则。不得覆盖已有引用。

| 任务 | 起点与 PR 目标 | 完成条件 |
|---|---|---|
| 新功能、日常修复、治理 | 从最新 `origin/main` 开单任务短分支，PR 回到 `main` | 主干是唯一日常集成入口。未就绪工作独立保留，继续遵守开发授权、主路径和验收要求。 |
| 稳定修复与证据 | 从对应 `origin/release/X.Y` 开短分支，PR 回到同一维护线 | 常规修复先合主干。整提交用 `git cherry-pick -x`，部分移植在 PR 写明来源完整 SHA、取舍、测试与目标提交。遇冲突停下复核。 |
| 紧急修复 | 必要时先向维护线提 PR | 另提主干 PR，登记两端提交。主干已修或不适用时给出验证证据，未对账不得关闭。版本号提交不随业务修复回流。 |
| 永久封存的旧分支 | `lucy-v0.42`、`lucy-v0.43` 只供查阅历史和对照差异，保留原工作区 | 人员、Agent 和自动化均不得在旧分支继续开发、提 PR、合并、推进验收或发布。禁止整线回并、重写历史或代清现场。 |

**旧线在途任务**　自 2026-12-16 起，旧分支内的开工指引仅作历史记录。进入旧工作区时停止写入，按上表从现行基线另建独立工作区。仅拆分已授权的差异，替代 PR 经复核后再处置原 PR。封存不改变产品版本计划、功能授权或已有验收结论。见[封存提交与保护规则](../reviews/2026-12-15-req0275-cutover.md#legacy-branch-archive)。

**同机并行**　每个写入任务使用独立 Git worktree。先查 `git worktree list`、`git status -sb` 和远端目标，提交前复查暂存差异。独立分配 Compose 项目名、端口、镜像标签和可写卷。按上文生命周期清场，不影响其他项目。

**合并与验证**　两线均须 PR，先同步基线，管理员同样受保护，禁止强推和删除。四项严格必检为 `spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`。合并前另查 `ci-required` 聚合结果与选中清单。按[日常 CI 分级](release-ci.md#日常-ci-分级req-0274)记录的免检项不计实测，作业取消、跳过和缺失均不能作通过。多个 PR 并行时按合并顺序同步基线，避免主干每次前移就批量刷新所有分支。维护线合并后，在冻结的维护分支手动调度 **Lucy CI**，核对 `head_sha` 与合并提交一致。触发条件见 [CI 合同](release-ci.md)。

<a id="daily-ci-review"></a>
**日常 PR 的 CI 复验与停止条件**

适用于所有提交人和 Agent。检查范围按[日常 CI 分级](release-ci.md#日常-ci-分级req-0274)确定。下列次数约束日常 PR 的远端操作，主干推送、定时回归、维护线合并后复验和正式发布各自按原合同执行。

1. **推送前集中验证。** 核对目标分支、基线和实际差异。一次完成相关本地测试与必要的类型、治理检查，记录未执行项。按待合并顺序同步，避免为同一问题连续推送试探性提交。
2. **每个 PR 一轮完整检查，最多一次针对性复验。** 首轮跑全该档选中项和独立 MIP 判定。先找最早失败的作业，分清原始失败与连带失败的汇总。保存 PR、基线、提交 SHA、运行链接、尝试号、档位及失败证据，再决定是否复验。
   - 有明确外部故障或偶发失败证据时，在同一 SHA 只重跑失败项及其依赖汇总。先确认其余作业已结束，保留首次失败记录。
   - 需要修复时，先用本地回归验证，再集中推送修复。新 SHA 必须按实际差异重新执行完整适用范围，不能沿用旧回执。手动补验也计入复验，不能用空提交、切换 SHA 或重复调度重置次数。
3. **复验仍失败就暂停。** 尤其是原失败已通过、另一个无关用例失败时，停止推送、重跑和合并。列出两轮失败差异、可复现条件、未验证风险和下一步，复盘后再确定后续处理范围。独立的 CI 缺陷另行跟踪，不在业务 PR 中持续追加无关修复。没有证据时保留原因未明，禁止为获得绿灯放宽全局阈值、跳过断言或降低保护。
4. **按最终提交放行。** 确认基线仍有效、四项保护与 `ci-required` 均成功，选择、分片与 MIP 回执一致。区分实跑、免检和 `SEED_ONLY`。PR 通过不代替业务 UAT、正式性能验收和发布授权。

**版本与发布**　日常 PR 不改产品版本。开发线及维护线各自通过独立版本提交同步数字版本与投影。验收绑定最终提交及镜像摘要，证据回填不得移动标签。推标签前须单独确认具体标签、提交与工作流的镜像写入。预览标签同样可能触发写入。GitHub Release、Latest、交付与部署分别确认。预览、版本倒退或现值未知时禁止更新 Latest。遵守[双通道规则](../roadmap/lucy-20261211-github-releases-dual-channel.md)和[发版流程](../runbooks/lucy-release-train-workflow.md)。

<a id="release-train-gate"></a>

### PR 发版列车门禁（Release Train Gate）

用于在 `main` 上区分当前版本与后续版本（如 `v0.44.0` 与 `v0.45.0`／`v0.50.0`）的并行 `feat/*` 分支，防止未到窗口的功能被误合入 `main`。与[发版台账](../releases/README.md)（发版后事实追溯）形成「合入前拦截＋发版后留痕」闭环。

1. **当前开放列车单一事实源**：仓库内 `.github/release-train.json` 声明 `main` 当前状态（门禁运行时优先读取实时 `origin/main` 的配置与 `scripts/gates/release-train-gate.mjs` 权威脚本，仅首次引入 bootstrap 阶段回退 PR head，防止 PR 自绕过及手动 Re-run 读到过期状态）：
   - `openTrain`：当前 `main` 允许合入的目标版本（如 `"v0.44.0"`）；切出 `release/X.Y` 或打完当期 tag 后切换为下一版本（如 `"v0.45.0"`）。日常开发期 `openTrain` 领先仓库根 `VERSION`（仍为上一已发版本）属正常设计，日常 PR 仍不改 `VERSION`。
   - `freezeMode`：`true` 时进入封板冻结期，仅放行当期带 `release-blocker` 标签的修复；**未来版本（含 `flag-gated`）在冻结期一律阻断**。
   - `allowFlaggedFutureTrains`：`true` 时允许带默认关闭 Feature Flag 的未来版本 PR 在非冻结期经审批豁免提前合入。
   - `allowDocsOnly`：`true` 时仅修改纯文档白名单（`docs/**/*.md`、`docs/qa/uat/suite-faces.json`、`README.md`、`AGENTS.md`，**显式排除运行时读取的 `docs/SYSTEM_HANDBOOK.md`** 及非常规文件／软链接，口径与 `scripts/gates/ci-scope.mjs` 对齐）的 PR 免于版本拦截。
2. **PR 标签契约（指向 `main` 的 PR 适用）**：
   - **目标列车（必选，互斥）**：每个非纯文档 PR 必须且只能带 1 个 `train:vX.Y.Z` 标签（与对应 `docs/releases/vX.Y.Z-scope.md` 对齐；非纯文档的 `chore/*`、`ci/*` 等工程 PR 默认归入当前 `openTrain`）；缺标签或多标签一律拦截。若对应 `docs/releases/vX.Y.Z-scope.md` 不存在，门禁会输出 warning 提示复核拼写。
   - **`hold`（人工急刹）**：只要存在（含别名 `do-not-merge`），无论目标版本或是否纯文档一律阻断合并。
   - **`release-blocker`（冻结期放行）**：仅在 `freezeMode: true` 时用于放行当期阻塞修复。
   - **`flag-gated`（未来版本豁免）**：仅适用于非冻结期下 `PR 版本 > openTrain` 且功能默认关闭、无破坏性变更／无公共契约改动的 PR，须在 PR 正文显式声明默认关闭的 `Flag: <key>=false`（或 `off`／`0`）。
3. **门禁判定顺序（Required Check `release-train-gate`，实现位于 `scripts/gates/release-train-gate.mjs`）**：
   - 含 `hold`／`do-not-merge` → 拦截；
   - **控制面隔离**：若 PR 改动了控制面文件（`.github/CODEOWNERS`、`.github/release-train.json`、`.github/workflows/release-train-gate.yml`、`scripts/gates/release-train-gate.mjs`）且混改了业务／应用代码（控制面配套测试与纯文档除外）→ 拦截，须拆为独立控制面 PR；
   - 仅改动纯文档白名单（排除 `docs/SYSTEM_HANDBOOK.md` 与非常规文件）且 `allowDocsOnly: true` → 放行；
   - 缺少或多个 `train:*` 标签 → 拦截；
   - `PR 版本 < openTrain`（过去版本）→ 拦截（提示改投 `release/X.Y` 或更新标签）；
   - `PR 版本 == openTrain`：`freezeMode: false` 放行，`freezeMode: true` 仅含 `release-blocker` 放行；
   - `PR 版本 > openTrain`：`freezeMode: true` 一律拦截；否则同时满足 `allowFlaggedFutureTrains: true`＋含 `flag-gated` 标签＋PR 正文含默认关闭 `Flag: <key>=false` 声明 → 放行，否则拦截。
4. **Agent 与权限边界（强制）**：
   - Agent 创建指向 `main` 的 PR 时，须先核对所属 `docs/releases/vX.Y.Z-scope.md` 并附带对应 `train:vX.Y.Z` 标签；不确定归属时挂 `hold` 并向委托人确认，不得擅自归入当期列车。
   - **禁止** Agent 自主修改 `.github/release-train.json`、自主修改门禁工作流或 `scripts/gates/release-train-gate.mjs`、自主添加 `flag-gated`／`release-blocker` 或移除 `hold` 标签；上述动作仅由委托人确认后执行。
   - *单人仓库说明*：当前仓库仅单一管理员且 `required_approving_review_count = 0`，`.github/CODEOWNERS` 现阶段为归属标识与复核提醒（软约束），待增补协作者启用审批门后升级为 GitHub 强制审批拦截。
5. **开闸与切线动作**：
   - **直接从 `main` 发版**：封板前将 `freezeMode` 设为 `true` → 打完当期 tag 并补齐 `docs/releases/vX.Y.Z.json` 台账 → 提独立控制面 PR 将 `openTrain` 切换至下一版本并将 `freezeMode` 改回 `false`。
   - **冻结期解冻／切列车 PR 的标签要求**：当 `origin/main` 处于 `freezeMode: true` 时，由于门禁以 `origin/main` 现值判定，提交「解冻或切换 `openTrain`」的控制面 PR 须同时附带当期 **`train:<当前openTrain>`＋`release-blocker`** 标签才能合并；合并后，先前被拦截的在途 PR 点击 **Re-run**（或更新分支）即可按最新 `origin/main` 状态重评。
   - **切 `release/X.Y` 并行回归**：自核准提交切出 `release/X.Y` 后，立即将 `main` 的 `openTrain` 切换至下一版本以放行后续版本 PR；当期修复进 `release/X.Y` 后按上表 `git cherry-pick -x` 回 `main`。

## 强制流程：Plan Mode

以下改动，必须先输出计划（Claude Code 用 Plan Mode / EnterPlanMode，Codex 用等价的"先列步骤"机制），经人工确认后才能落地：

- 新功能、架构调整、跨文件改动
- semantic-layer / 数据库 schema 相关变更
- 修改 `skills/`、`CLAUDE.md`、`AGENTS.md`、`ktx.yaml`、`webui/config/access.yaml`、`webui/config/data-qa-instructions.md`、`webui/docs/07-mcp-auth-proxy-spec.md` 等治理类文件
- 任何会影响 KTX 数据问答运行时行为或 Lucy MCP Proxy 鉴权/指导内容的改动

例外（无需先出计划，可直接执行，范围保持窄）：

- 单文件内的 typo / 注释 / 格式修正
- 已经在被批准的计划范围内的后续小步执行

## 验证策略：浏览器测试约束

### WebUI 变更／WebUI UAT（强制）

凡触及 **WebUI 用户可见面**（页面、路由、列表／表单／抽屉、导航、Toast、复制／下载反馈、名册／统计展示等）的开发验证或测试台主张，**不得只验后端 HTTP／API**。必须同时具备：

1. **真实浏览器**（前台可视会话；禁止仅后台标签／无焦点页冒充合同计时）。
2. **即时计时**：至少记录导航→关键内容可见（或合同中的 `primaryReady`／等价里程碑）的端到端时延；与同场景 API 耗时分列，**不得**用 API p95 代替页面体感。
3. 证据进 Plan「浏览器验证」、UAT `runs/` 或约定的 reviews／ui-ux 槽；INDEX／Spec 状态句不得把「仅 API smoke／HTTP 压测」写成 WebUI 已验。

只跑 `/api/...`、vitest、CR 或脚本造数压测而声称「Roles／Agent 页／WebUI 已通过」视为**严重验证缺口**，测试台最多 `PASS WITH GAP`／`BLOCKED`（须写明缺浏览器＋计时），不得记整套 WebUI PASS，更不得功能收口。细则与判定见 [`docs/qa/uat/CONVENTIONS.md`](../qa/uat/CONVENTIONS.md)「WebUI：浏览器＋计时强制」。

### 非 WebUI 任务（默认）

纯 MCP／后端／脚本／镜像／无用户可见面的任务，默认不强制浏览器测试；仅当用户、任务说明、已批准 Plan 或交付标准明确要求时才做。

Lucy 项目默认不做移动窄屏测试。除非用户、当前任务说明或已批准计划明确要求移动端、窄屏、响应式断点验证，不要主动执行 mobile viewport、narrow viewport 或 mobile emulation 相关测试。

现有 E2E 套件与 release gate 仍是浏览器／E2E 执行时的事实源。触发交互合同的 Plan 必须把当次浏览器验证（含计时）写入「浏览器验证」；WebUI 变更即使未触发交互合同四段式，仍适用上一节强制条款。

## 部署拓扑与并发一致性边界

Lucy 当前只支持**单实例、单副本**部署，不支持多个 WebUI / MCP Proxy 进程或多个容器副本共享同一份可写配置。

- 配置写入的一致性保证以**单进程内并发**为边界；Token 创建、吊销等写操作可以使用进程内串行化实现。
- 功能设计、Code Review 和 UAT 不得把分布式锁、跨进程锁、多副本事务或跨副本一致性作为当前版本的强制验收项或发布阻断项。
- 多进程、PM2 cluster、多容器副本、共享可写配置卷及其他多写者拓扑均属于当前不支持的部署方式。
- 若未来正式引入多副本能力，必须先新增对应架构 Spec，明确配置事实源、锁或事务机制、冲突处理、故障恢复和跨副本验收门禁；在该 Spec 生效前，不得宣称 Lucy 支持分布式部署。

## 红线（Off-Limits）

- `.ktx/secrets/` 下的密码/密钥文件：禁止读取内容后输出、禁止提交到 git
- `ktx.yaml` 中的数据库连接信息：改动前必须先确认，不能静默修改
- 生产数据库（Aliyun RDS MySQL）：只读查询，禁止 DDL/DML 写操作
- **主导航／二级菜单／页内分页 Tab 的增删改**：无委托人针对当次导航清单的独立明示确认前，禁止改运行导航或主张为已批准交付面（正文见「导航信息架构变更：委托人独立确认」）

## 产品架构框架与迭代对齐

MCP能力体系总纲、权限与授权体系总纲及治理面统一架构合同共同构成产品迭代roadmap的架构框架。正文分工、批准范围、共同接口与跨域差集流程只在[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)维护。新增或调整跨域能力的roadmap／Spec在评审时引用相应规则、正文所有者及正反验收；不得以新草稿覆盖已确权合同，也不得将总纲发布视为实现或开发授权。第一性原理、四画像、三台账及导航独立确认仍由本文件相应条款持有。

## Spec 落位规则

- 仓库级 spec / 治理 / 跨模块产品视图落在 `docs/`，作为本仓库的事实来源
- **新的产品功能 Spec** 只落 `docs/specs/lucy-YYYYMMDD-<slug>-spec.md`。`webui/docs/` 已有的数字流水号 Spec 保持原路径，不再新增 `NNN-*-spec.md`，也不与 `docs/specs/` 各写一份。文件名与闭口层级见下方「功能闭口与发布取证」
- **访问权限（Access Control）域档案**落在 [`docs/access-control/`](../access-control/README.md)：域设计 / ADR / UAT / 本域 WO；Proxy/Admin 编号实现 Spec 仍就近留在 `webui/docs/`（如 `07`/`14`/`15`），由域 README 交叉引用。这些是已封板的存量路径，不作为新编号的先例
- 子模块自带的架构 / API / 数据模型等实现细节允许放在 `<module>/docs/`（当前实例：`webui/docs/01–06`），并在 `docs/governance/project-overview.md` 注册索引
- `webui` 的 M0–M5 开发已由 Codex 串行完成，对应工单包 `webui/docs/codex/` 作为执行历史归档保留，不再领取；后续若新增工单仍遵循「就近放 `<module>/docs/`」原则
- 个人分析 / 协作笔记不进本仓库，按既有约定放 Obsidian
- **临时文件落位**：一次性审计输出、过程性报告与临时文件默认落在仓库根目录 `inbox/`（定位为 tmp 文件夹，不提交正式产物，进程结束后可随时删除）
- **错题本**落 [`docs/lessons/`](../lessons/README.md)：已核实错误的复盘与举一反三；按周可增。登记 ≠ 开发授权，也不替代 Spec／发布取证。**发现别名**（Agent／口语）：事故清单、问题清单、经验清单、复盘清单 → 均指本目录，不是交付 runbook 勾选表；`AGENTS.md` 有同句发现入口
- eval cases（YAML，agent 测）与 quiz HTML（人类测）的设计原则、命名约定、数据获取路径见 `docs/governance/eval-quiz-conventions.md`；新增 dataset 的 eval/quiz 前必读

## 功能闭口与发布取证

> 本节及以下 Spec 伪代码规格、新增 Spec / Plan 落盘清单与 Review 要求的唯一规则正文已拆至 [`spec-and-ledger-governance.md`](spec-and-ledger-governance.md)（保持单一事实源，下述标题仅为兼容全仓历史锚点保留的短指针）。

### MIP 分级验收

唯一规则正文见 [`spec-and-ledger-governance.md`「MIP 分级验收」](spec-and-ledger-governance.md#mip-分级验收)。

### 产品侧修复收口

唯一规则正文见 [`spec-and-ledger-governance.md`「产品侧修复收口」](spec-and-ledger-governance.md#产品侧修复收口)。

### 修复后验证分层：Day-0 与长周期（强制）

唯一规则正文见 [`spec-and-ledger-governance.md`「修复后验证分层：Day-0 与长周期（强制）」](spec-and-ledger-governance.md#修复后验证分层day-0-与长周期强制)。

### 版本列车 Spec 容量（只警报、不阻断）

唯一规则正文见 [`spec-and-ledger-governance.md`「版本列车 Spec 容量（只警报、不阻断）」](spec-and-ledger-governance.md#版本列车-spec-容量只警报不阻断)。

## 新增 Spec / Plan 的落盘清单

唯一清单（第 1–24 条）、形态门禁分流与 Review 要求（含终稿确权 S2 口径）见 [`spec-and-ledger-governance.md`「新增 Spec / Plan 的落盘清单」](spec-and-ledger-governance.md#新增-spec--plan-的落盘清单)。

### 交互合同

- 落盘清单一行：触发、豁免、文法以本 Spec 为准；机器门禁是 `lint:spec-docs`。
- 唯一能让 lint 取消 grandfather 的状态短语是「开发授权已获得」。其他说法不取消跳过，也不构成通过本门禁。
- 请求开发授权时，六问只适用于触发且没有有效豁免的 Spec。只有这些 Spec 才确认 Q1–Q6 全为「通过」。有效豁免不写六问，授权人只核对豁免两行。这一步不是 lint。
- grandfather 文件若要在授权前就接受检查，作者写标记行；否则等状态口令出现。发版走查仍是后置兜底。
- **WebUI 变更**：无论是否触发交互合同，验证都必须含真实浏览器＋即时计时（见「验证策略：浏览器测试约束」）；触发的 Plan 还须把当次写入「浏览器验证」。
- **非 WebUI** 且未触发交互合同：默认不做浏览器测试。
- 触发且没有有效豁免时，合同里的每条路由有一份元素清单。列是编号、路由、元素、区域、期望。当次结果只写在浏览器证据里，并且恰好覆盖清单编号。新发现先补进行，再记结果。清单不写 DOM、`class=` 和间距像素。没有这份合同的旧页面，不在本轮补清单。

## 全系统术语规范

Lucy 的系统级术语事实源是
[`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。
所有 WebUI、API 用户可见错误、Toast、Modal、Drawer、表格列名、导航、测试断言、
Spec、Plan、Runbook 和交付文档都必须遵守该标准。

### 新模块必填 Terminology Compliance

每个新增或重大更新的功能 Spec 必须包含以下小节：

```md
## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None
```

如果引入新概念，必须先在 `webui/docs/00-product-terminology-standard.md` 登记或在该小节说明新增术语、UI 主术语和禁止文案。

### 开发与 Review 要求

- 新增 UI 文案前先查术语标准，不得临时自造译名。
- 不得把 `Schema` 翻译成“架构 / 模式”，不得把 `Manifest` 翻译成“舱单 / 清单”，不得把 `Package` 翻译成“报价包”。
- 专业英文术语、数据库对象名、文件名、路径和 URL 的 DOM 节点必须添加 `translate="no"` 和 `notranslate`。
- Code Review 必须检查术语一致性、禁用词和浏览器翻译防御。
- WebUI 变更提交前运行 `cd webui && npm run lint:terminology`；根目录也可运行 `npm run lint:terminology`。

## WebUI UI/UX 标准总入口

WebUI 的 UI/UX 约束分散在下表几处；**各自只有一份正文**，本节只做导航和硬规则，不复述内容。

| 约束 | 事实源（正文） | 机器检查 |
|---|---|---|
| 视觉与交互规范（颜色、网格、字体、按钮、数据网格、指标卡、Toast、筛选输入、浮层、页面布局、空／加载／错误态） | [`webui/docs/design-system/README.md`](../../webui/docs/design-system/README.md) | `lint:spec-docs` 规则 `ds-shape`（形态）、`ds-ref`（引用章节存在）、`ds-index`／`ds-meta`（章节入 README、头部有版本与日期）、「新模式」引用规则 |
| 设计规范缺口与临时决策 | [`webui/docs/design-system/99-governance.md`](../../webui/docs/design-system/99-governance.md) | `lint:spec-docs` 规则 `ds-td-expiry`（每条须有「升级期限：YYYY-MM-DD」且未过期） |
| 术语与浏览器翻译防御 | [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) | `lint:terminology` |
| 信息架构边界（结构事实） | [`webui/docs/06-navigation-ia.md`](../../webui/docs/06-navigation-ia.md) | `lint:ia-boundary` |
| 导航 IA 变更批准（增删改一级／二级／页内分页 Tab） | 本文件「导航信息架构变更：委托人独立确认」 | 无（人工；与 `lint:ia-boundary` 分工） |
| 受控输入与 IME | [`14-components-filter-input.md`](../../webui/docs/design-system/14-components-filter-input.md) | `lint:url-driven-input` |
| UI 交互合同 | [交互合同门禁 Spec](../specs/lucy-20261107-ui-interaction-contract-gate-spec.md) | 见该 Spec |
| 发版前界面检查 | [`docs/runbooks/webui-release-ux-checklist.md`](../runbooks/webui-release-ux-checklist.md) · [发版 UX 评审 Spec](../specs/lucy-20261030-webui-release-ux-review-spec.md) | `release-ux-invariants.test.ts` |
| 页面级问题与验收事实 | [`docs/ui-ux-feedback/README.md`](../ui-ux-feedback/README.md) | 无 |
| 浏览器测试边界（WebUI 强制含计时；非 WebUI 默认不测） | 本文件「验证策略：浏览器测试约束」 | 无 |

强约束如下：

- 涉及 UI 视觉或交互的改动，必须先对照对应章节（Foundations / Components / Patterns / Governance）。
- 新增视觉模式（如新按钮分层、新网格策略、新颜色语义）必须先补规范再落代码。
- PR / 交付说明必须包含 `Design System Compliance` 小节，至少写明“引用章节 + 本次遵循点”。
- 若需求超出已定义章节，先在 `webui/docs/design-system/99-governance.md` 记录临时决策，再在后续迭代升级为正式规范；临时决策对应 Spec 收口后，应升格为正式章节并归档，不得长期悬挂。
- 设计规范的现行版本以各章头部「版本」为准；改规范正文时同步更新该章版本与日期。
- 未经 Spec 登记，不得新增与既有章节并列的另一套组件类名族。
- 未经委托人针对当次清单的独立确认，不得增删改一级分组、二级菜单项或二级页内分页 Tab（见「导航信息架构变更：委托人独立确认」）。

## Onboarding 与本地 Docker demo 重建

首次拉取本仓库的配置步骤、KTX CLI 安装、常见环境问题与本机 Docker demo 重建细则见 [`docs/runbooks/onboarding.md`](../runbooks/onboarding.md)。

### 本地 Docker demo 重建

唯一规则正文（数据保留、host-native、实时日志、300 秒预算、真实 ready 核对与镜像依赖层缓存原则）见 [`docs/runbooks/onboarding.md`「本地 Docker demo 重建」](../runbooks/onboarding.md#本地-docker-demo-重建)，操作步骤见 [`docs/runbooks/deployment-docker.md`](../runbooks/deployment-docker.md#local-demo-rebuild)。

## 语义层、KTX 依赖边界与客户端接入

语义层（`semantic-layer/`）manifest/overlay 分层与 reindex 流程、Claude Desktop / 云端接入、上游 KTX 依赖边界（含构建期补丁例外）与 Skills 当前状态见 [`ktx-and-semantic-layer.md`](ktx-and-semantic-layer.md)。

## 语境分工（详细说明）

双轨设计概览见文档开头"双轨语境"表。本节补充维护约定：

- 两套语境只做单行引用，不整段复制对方内容。
- 新增开发规则 → 只写本文件；不写入 `CLAUDE.md` 或 `webui/config/data-qa-instructions.md`。
- 新增数据问答规则（口径、表路由、Gotcha）→ 只写 `webui/config/data-qa-instructions.md`（由 Lucy MCP Proxy 注入，见 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4）；不写入本文件或 `CLAUDE.md`。
- 修改 `CLAUDE.md`、`AGENTS.md`、`webui/config/data-qa-instructions.md`、`webui/config/access.yaml`、`webui/docs/07-mcp-auth-proxy-spec.md` 均属于治理类文件变更，需走 Plan Mode（见上方"强制流程"）。
