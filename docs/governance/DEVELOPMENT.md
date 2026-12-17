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
- **错题本**落 [`docs/lessons/`](../lessons/README.md)：已核实错误的复盘与举一反三；按周可增。登记 ≠ 开发授权，也不替代 Spec／发布取证。**发现别名**（Agent／口语）：事故清单、问题清单、经验清单、复盘清单 → 均指本目录，不是交付 runbook 勾选表；`AGENTS.md` 有同句发现入口
- eval cases（YAML，agent 测）与 quiz HTML（人类测）的设计原则、命名约定、数据获取路径见 `docs/governance/eval-quiz-conventions.md`；新增 dataset 的 eval/quiz 前必读

## 功能闭口与发布取证

本节是功能闭口、发布取证和状态登记的唯一规则正文。`AGENTS.md` 与 `.cursor/rules/lucy-status-registration.mdc` 只指向本节，不另写一套口径。两处与本节冲突时，以本节为准，并在同一次改动里把指针改回。

本节是仓库级设计原则。功能合同和发布取证回答两个不同的问题，出口不能写在同一条 Spec 里。

| 层级 | 证明什么 | 不证明什么 |
|---|---|---|
| 功能合同 | 这一条用户可观察的承诺，在它自己的接口上成立 | 这些承诺叠在目标拓扑上仍能一起成立。功能收口不能当成可以上线 |
| 发布取证 | 这一批已收口的承诺，在这次跑到的系统路径上没有互相拆掉。它是兜底，用来抓住组合、时序、拓扑和环境编排才会露出的问题 | 每个模块的合同都成立。没跑到的分支、失败关闭、并发和权限边角仍然可以是错的 |

功能合同的出口使用能打假这条承诺的检查。事务边界、失败关闭、持久化这类只有在真实进程里才成立的不变量，留在功能合同里。证明这些不变量所需的真实进程检查和局部故障注入也留在功能合同里，例如写入失败不能返回成功、事务中途失败不能留下半份数据。用于验证候选版本整体表现的整库旅程、Agent 路径、跨模块或系统级故障演练及其证据等级要求，归发布取证。

发布取证失败时，只打回被证伪的那一条功能合同，不把整批已收口的模块重新打开。发布取证必须有主人和触发点：这一批已收口功能组成候选。把发布取证写成功能合同的出口，并标注「未执行且不排期」或「不可交付 UAT」，已作废，不得当作现值。这种句子出现在 Spec、Plan、登记册、概览、索引或审阅记录时，作废标记必须紧贴这句：紧挨引号前写「不再写」或「不构成功能阻断」，或紧挨引号后写「已作废」「不再写」「不得当作现值」或「不构成功能阻断」。同一行别处的「作废」不算，「未作废」也不算。`lint:spec-docs` 的 `stale-status` 检查这一条，并且不走基线豁免。索引包括 `docs/README.md` 与 `docs/plans/README.md`。

上线只发生在第三件事：这一批模块都已按自己的合同收口，并且这次兜底跑在目标拓扑上、证据等级也够。

### MIP 分级验收

2026-12-15 委托人确认，适用于新建、在途及复验合同。功能按 Spec 验收，系统问询性能按版本验收。仅涉及 MCP 工具或使用纯 MCP 验收，不自动触发独立 UAT-MIP。以下规则取代旧的逐项强制关联要求，保留已有失败和明确承诺的性能指标。

| 实际影响 | 功能收口所需证据 |
|---|---|
| 文档、文案、帮助、界面和管理配置，未改变问询执行行为 | 免独立 MIP。照常验证受影响入口。WebUI 仍做前台浏览器及 API 分列计时 |
| 普通 MCP 功能、协议兼容、局部正确性修复、诊断或提示 | 默认局部对照。随功能用例记录真实 MCP 耗时、成功与错误、调用次数和可比对照。无需另备 MIP 身份、规模卷、Agent 或已接受的全局基线 |
| 核心链路调整 | 开工和合入前按实际差异复核。影响共享缓存、调度／并发、执行引擎、权限热路径，或有跨请求放大风险时，必须执行受影响场景的 [MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。其他局部改动写明范围，按上一行执行 |
| 问询性能优化、明确的问询性能承诺 | 强制专项 MIP。优化须同夹具单变量 `optimization-ab`，按合同保留样本、分位、预算、基线和负控。PR 小样本不能替代专项 |

- **开发与复核**。作者在套件登记风险依据，评审按实际 diff 复核，混合变更取最高风险。普通项无需单独申请豁免。按 [UAT 约定](../qa/uat/CONVENTIONS.md)在同环境、同身份、同数据下对照改前与候选。新增或原来错误的路径用等价合法请求作对照，原失败另列。首败、超时、拒绝与合法恢复均保留。功能本身需要的真实宿主、权限和故障验证照做。
- **阻断范围**。功能错误、合同超限或发现明显回退须定位，修复并复测后才能收口。疑及共享路径则升级专项。局部必做证据缺失仍阻断该项。普通项不因系统 MIP 缺环境、缺基线、零尝试或未跑而阻断。高风险缺适用实测仍阻断，禁止见红后改档规避。记录与判定分列，历史 FAIL、BLOCKED、NOT RUN 不自动改判。
- **同文件的局部分支**。按可达路径判风险。仅在独立复核确认原路径的授权、预算、调度、缓存、I/O、拒绝和恢复行为未变，且有命中与未命中对照时，才将共享代理文件中的局部新增分支按普通项处理。仅命中文案等低风险改动沿用原筛选。共享机制、混合风险、明确承诺、强制标记和无法验证的高风险差异继续专项。机器复核入口见 [CI 映射](test-layers-and-release-gates.md#mip-增量复核)。
- **存量归因**。原跑次与候选增量分别登记。主干 A 与候选 B 同指纹、同场景同指标同因越线，反序 B→A 一致，满足 D6 且无 D8 新增回退、无新增错误、无未解释哨兵或真值缺口，方可提交独立复核。确认与本次改动无关且无直接合同违约后，独立登记问题、负责人、复验触发点和发布影响，仅解除该项对普通修复的阻断。其他场景和共享变更继续实测。单侧越线、新增退化或安全与正确性问题仍阻断。无法可信核验则维持原判。不得据此跳过必检、抹去首败或替代正式基线。
- **持续检查**。日常 CI 仅对高风险变更启动 PR 档，自动筛选范围和人工补触发见 [CI 映射](test-layers-and-release-gates.md)。每日由性能套件负责人集中跑 nightly，按场景定位回退、回挂责任变更，避免无关 Spec 等待。
- **发布与升级**。版本负责人在候选冻结后统一跑完整 release，升级按原合同跑 PRE／POST。只有同一候选摘要、相同配置、环境、身份、题库、客户端／模型且覆盖所需场景、档位和样本的真实跑次，才能按 runId 共享。指纹或覆盖变化补验，不能跨候选借绿。发布门禁、基线与 D22 具名例外沿用 [P1-78](../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md)，局部对照、PR 或 nightly 均不能放行发布。

### 产品侧修复收口

产品侧修复收口须同时满足以下条件。

1. **修复 Spec 已按功能合同收口。** Spec 写清受影响的用户场景、修复后可观察的行为和对应验收项。
2. **模拟用户场景的 UAT 已执行。** 默认在 Docker demo／compose 中，通过受影响用户的实际入口执行用例。涉及约束或门禁时，同时验证约束生效与合法用户仍可完成主路径，覆盖受影响的纯 MCP 入口。涉及 WebUI 用户可见面时，执行前台浏览器验证并记录计时。测试台 INDEX 须能定位套件和 `runs/` 跑次证据。
3. **UAT 结果为 `PASS` 或 `PASS WITH GAP`。** `PASS` 表示验收项全部通过。`PASS WITH GAP` 用于必做项全部通过、仍有可选项未覆盖的情况，须在跑次中写清具体用例、未覆盖的场景及原因，并在 INDEX 的判定中注明。必做项失败或尚未验证时，产品侧修复仍未收口。

日常修复按上述条件报告产品侧结论。无需索取客户侧证据，也不得在状态汇报或收口结论中把「客户侧证据仍缺」列为待办或阻塞。仅在任务明确要求发布取证或客户交付，且对应验收项确实需要客户环境时，才报告具体缺失的现场证据及其影响。

### 修复后验证分层：Day-0 与长周期（强制）

这是**优先级排列**，不是「两种都可以先开」的并列选项。修复进可跑环境（含 `demo:upgrade`／镜像重建让修复生效）之后：**第一梯队＝Day-0**；**长时间、高频／大批量验证默认第二梯队**，须等 Day-0 绿（或显式记 GAP 并获委托人同意改序）后再开。不得一上来就开数十分钟～小时级 soak／全量高压，从而把「第一笔就应暴露的失败」推迟到夜间才发现。错题举一反三见 [`docs/lessons/2026-12-01-fix-day0-probe-deferred-to-night.md`](../lessons/2026-12-01-fix-day0-probe-deferred-to-night.md)。

| 梯队 | 层 | 目的 | 数据／环境 | 墙钟与体量 | 何时 | 不通过 |
|---|---|---|---|---|---|---|
| **第一** | **Day-0（强制）** | 当次修复与已知主路径症状是否「第一笔就坏」 | 优先保留 **压测／scale 水位**（已有则保留；无则 lean 并记 GAP） | 约 **5～10 分钟**；少动作、真入口 | 修复进栈后立刻；进入第二梯队之前 | **阻断**：不得只留给长周期 |
| **第二** | **长周期（排期）** | 高压下是否仍稳、尾部与争用 | 同规模或加重 | **长时间＋高频／大批量**（如 3×10 分钟、1 小时 soak、全量套件） | **仅** Day-0 之后的夜间／专用窗 | 记 FAIL／GAP；**不代替** Day-0 |

**Day-0 怎么验（口径强制）：**

1. **按用例核心逻辑做有针对性的快速验证。** 每个相关用例只打其核心断言与主路径动作，不扩成全套件、不凑无关覆盖。墙钟靠「收敛动作」，不是靠缩小到证明不了问题的玩具数据。
2. **高度还原案发现场。** 触发条件、入口、角色／Agent 绑定形态、目录或名册量级、资源档（UAT 门禁如 2C/4Gi；客户 Helm 默认仍可能为 2C/2Gi）与错题／客户／当次事故记录对齐；WebUI 可见面须真实前台浏览器。不得用「只打健康检查／只打无关 API／lean 冒充规模现场」代替案发现场复现。
3. **合同收口 ≠ 症状收口。** Spec／INDEX 绿不能代替「与本次修复同族的已知回归探针」；错题本或客户已登记的主路径症状，相关修复后须纳入当次 Day-0。
4. **授权写必做子集。** 凡触及访问治理、角色／Agent 授权写、发布协调或展示快照，或错题已登记授权写 503 族：Day-0 须在**干净写窗**（无并行长跑占发布协调锁，或显式记录争用）下完成至少一笔「加表或加 MCP 工具并确认保存」，并确认写路径未把运行时打死（如 ktx mcp 被杀）。MCP 工具授权与加表同属该子集。

**第一梯队**回答：案发现场下核心逻辑是否第一时间成立。**第二梯队**（长时间高频）回答：高压下是否仍稳——需要，但排在后面。

### 证据等级门槛：本机 ＋ CI 即可

功能合同的自动化验收证据以**本机自动化**（单元／组件／接口测试、真实进程内自动化）与 **CI job** 两级为准。用户场景 UAT 按上文「产品侧修复收口」执行和登记。

**客户环境证据不是功能合同收口的必要条件。** 只有客户目标服务、真实升级、真实备份恢复、现场实例或真实身份源才能取得的结论，归**发布取证**与**交付**层。在功能合同里，这类项按「不在本条出口」登记，或在验收矩阵里逐条记 `blocked` 并写明阻塞原因——**两者都不构成把整条 Spec 挂成未收口的理由**。

反向约束同样成立：

- 只有客户环境才能证明的承诺，**不得用 mock 或本地替身冒充通过**（例如「同一候选镜像向客户目标 SMTP 完成投递」「客户目标身份源兼容验收」）。
- 本条收口**不表示**客户现场已验证；也不得因为本条收口而放宽发布取证层的判据。
- 证据等级要逐条标注，不得把不同等级混写；「本机跑通」不得写成「客户环境通过」。

### 状态登记只有一份现值

一条功能的现行状态只有一个事实源：该功能 Spec 头部的「状态」行。配对 Plan 的「状态」行、`docs/README.md` 与 `docs/plans/README.md` 里这条的索引、登记册里这条的现行状态段、`docs/governance/project-overview.md` §9 里这条的现行行，都是这份状态的镜像。**常青需求池（`docs/backlog/README.md`／`archive.md`）的「阶段」列仅做阶段码同码镜像（`lint:inventory-stage`），不再要求抄写整句状态散文**；其余现值镜像仍与事实源保持一致。

改状态、写收口记录或写实施笔记时，同一次改动里改完上面全部已有镜像。没有索引行就不新造；有索引行就必须改。历史变更行（建议书的 `v1.x 变更`、概览的 `v1.x 更新`）不改写当天发生了什么，需要留痕时另加一条新版本记录。审阅记录的标题不是现行状态。复核快照和实施笔记也不是现行状态。

历史行里若还有一句现在时，声称某个已经作废的状态仍然有效，必须把「已作废，不得当作现值」紧贴该句。不标的现在时句子会被抄回现值。这是缺陷，不是「历史行不回改」的豁免。登录次数，以及 L25-09 曾写的「未执行且不排期」已作废，都是这个缺陷。

同一文件里，头部「状态」、验收行和文末检查点互相矛盾时，以头部「状态」为准，并在同一次改动里改齐。实施笔记已经写「完成」，状态行仍写「待实施」「可交付开发」或「未验收」，这次登记没有完成。

独占维护某几处登记，不能成为少写一处的理由。发现镜像过期，就在这次改动里改正。改之前先读 Spec 头部，不要用另一份文档的旧状态行当事实源。

#### 状态措辞用中文

Spec 与 Plan 头部「状态」行禁止使用下列**英文状态词**。匹配须同时满足：
（1）大小写敏感；（2）词边界（匹配处左右两侧皆非 `[A-Za-z]`）；（3）**显式版本段排除**——
版本号豁免不得只靠（1）或（2）。表头写「状态」，不写 `Status`。扫描面是头部元数据表（前 60 行）；
正文引用英文词不受本条约束。缺「状态」行不归本条，归 `lint:spec-docs` 的 `metadata` 规则。

禁用状态词（硬门禁；`lint:spec-docs` 规则 `status-vocab`；PR CI 独立入口 `npm run lint:status-vocab`，
与全量门禁同一实现、同一份词表）：
`Implemented`、`Approved for planning`、`Superseded`、`Draft`、`Ready for Review`。

推荐状态词（软约束；lint 不强制；近义中文不改写存量）。阶段码对照官方表见
[`docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`](../specs/lucy-20261122-spec-status-funnel-gate-spec.md)
§3.1（S4 一对多）：

| 状态词 | 阶段码（软） | 含义 |
|---|---|---|
| 草稿占位 | S0 | 未入活跃主表（草稿区孵化）或活跃主表内尚无独立功能 Spec 的占位条目，不入活跃分母，禁改运行代码 |
| 草案 | S1 | 已入活跃主表且已有独立 Spec（或范围单伞形总册），设计未定稿、终稿未确权，未获开发授权 |
| 终稿已确权 | S2 | 文档级闸门通过，设计冻结 |
| 开发授权已获得 | S3 | 允许改运行代码（与 lint 授权口令同句） |
| UAT 进行中 | S4 / S4.1 | 代码已交付，测试台待测（`NOT RUN`）或部分阻塞（`BLOCKED`） |
| UAT FAIL 返工 | S4 / S4.2 | 测试台实测 `FAIL` / `NOT PASS`，修缺陷后回 `S4.1` 复验 |
| UAT PASS 已收口 | S5（≡S5.func） | 产品需求具备测试台 `PASS`／`PASS WITH GAP`／`PASS WITH FINDINGS`＋落盘跑次证据（纯工程门禁具备单测出口记录）后，由流程直接补齐收口记录推进至 `S5` |
| 发版门禁（存量） | S5.rel | 历史发布取证收口子态；新口径剥离单需求漏斗，归入 **Release Gate** |
| 延期 | S5.defer | 委托人裁定延至后续产品线（终态带） |
| 结案不做 | S5.wont | 委托人裁定不做（终态带） |
| 被取代 | S5.superseded | 被后继 Spec 取代（终态带） |

说明：「已实现」「待验收」「功能合同收口」（缺「已」）「未授权实现」等近义为存量常见写法；本条不拦、
不强制迁移。状态行授权口令近义统一（须含「开发授权已获得」）属独立工作，不在本条出口。

匹配规则（硬门禁实现约束；唯一实现为 `scripts/lint-spec-docs.mjs`，禁止第二份词表拷贝）：
版本段 `/[vV]?\d[\w.]*-draft\b/` 命中的子串先从单元格剔除、不参与禁用词扫描；`Approved for planning`、
`Ready for Review` 按整短语匹配；表头 `Status` 由规则独立扫描前 60 行表格行判定，不经 `statusCell()`。

#### 开发台漏斗阶段码

Spec 头部须恰好一行「阶段」元数据；单元格去掉空白与全部 `*` 后整格等于阶段码（大小写敏感）：
`S0` `S1` `S2` `S3` `S4` `S4.1` `S4.2` `S5` `S5.func` `S5.rel` `S5.defer` `S5.wont` `S5.superseded`
（严格演进顺序：`S0 → S1 → S2 → S3 → S4.1 ↔ S4.2 → S5`；裸 `S5`≡`S5.func`；**顶层 `X_*` 已取消**）。字典与全部裁定（D1–D18、文法、伪代码）以
[`docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`](../specs/lucy-20261122-spec-status-funnel-gate-spec.md)
为准；阶段码 ↔ 推荐中文的映射以该 Spec §3.1 为准，本条不另拷词表。UAT／可上线不是阶段；
「收口范围」行仅 `S5`／`S5.func` 可写。

**漏斗主轴、证据强绑定与发版门禁（2026-12-06 委托人拍板：`S` 阶段为核心监控看板，须严格与事实进度一致且有支撑材料）**

1. **严格有序主进度（`S0 → S1 → S2 → S3 → S4.1 ↔ S4.2 → S5`）**：`S0` 为草稿区孵化与无独立 Spec 占位（不入活跃完成率分母，禁改运行代码；范围单伞形总册由子项 Spec 承载者保留 `S1`）；`S1` 为活跃主表内已有独立 Spec 起草审阅；`S2` 为终稿已确权待授权；`S3` 为授权开发中；`S4` 在看板投影层拆为 **`S4.1`（UAT 进行中：待测 `NOT RUN`／环境阻塞 `BLOCKED`）** 与 **`S4.2`（UAT FAIL 返工：测试台 `FAIL`/`NOT PASS`，修缺陷后回 `S4.1` 复验）**；不设 `S4.3`，测试台一旦实测通过即在同次流程内直接补齐收口记录推进至 `S5`（若偶有滞后，由 `pm:gaps` 报 `GAP-S4-CLOSURE` 提醒）。Spec 头部可保持写 `S4`，由 `pm:gaps` 按测试台 `INDEX.md` 实时联表派生，也可显式写 `S4.1`/`S4.2`。
2. **`S5` 准入硬门槛（测试台 `PASS` 支撑）与三台账分工**：三台账分工禁止的是「开发台代写测试结论」，**不是**允许无测试证据直接标 `S5`。产品需求从 `S4` 晋级 `S5`（兼容存量 `S5.func`），**必须以测试台 `docs/qa/uat/INDEX.md` 对应必做套件实测通过（`PASS`／`PASS WITH GAP`／`PASS WITH FINDINGS`）且有 `runs/` 落盘证据为前置准入条件**（纯工程门禁／无产品运行时改动的文档项须有对应单测或出口记录）。状态字段只需如实记录工程事实与证据，不再反复追加「≠ 可上线」类冗余免责语（上线时机由委托人与客户决策）。对历史已标 `S5` 但测试台为 `FAIL`/`BLOCKED` 的存量异常项，`pm:gaps` 在漏斗中显式披露 **`S5` 证据缺口**，不得隐瞒。延期 → `S5.defer`；结案不做 → `S5.wont`；被取代 → `S5.superseded`。原 `S5.rel` 整包发版门禁项剥离出单需求漏斗，归入 **Release Gate（发版总门禁清单）**（存量 `S5.rel` 文档与 D8 约束向后兼容）。
3. **口语**：对单条需求说「`S4.1` UAT 进行中 / `S4.2` FAIL 返工 / `S5` UAT PASS 已收口」；对发版锁仓前整包回归说「过 Release Gate（发版总门禁）」。
4. **总账完成率分列**：`S0` 不计入活跃完成率分母；`S5`（含存量 `S5.func`）与 `Release Gate`（原 `S5.rel` 桶）分开统计；`pm:gaps` 同步拆出 `S5` 中「UAT 有证」「工程/无套件」「证据缺口（红/阻塞）」三项实数，**禁止**把未过 UAT 的项冒充已验证通过。
5. **登记纪律**：仅在满足 `S5` 支撑材料门槛后把阶段改成 `S5`／`S5.func`；未收口却写 `S5`／`S5.func`／`S5.rel` 视为登记缺陷（门禁见漏斗 Spec D4／D8／D8b）。另注意区分常青池「暂缓开发」（保留在活跃表、维持现行 S 码、目标版本置 `—`）与 `S5.defer`（已退出并沉降归档池），口径见 [`docs/backlog/README.md`](../backlog/README.md) 授权边界。

机器门禁＝`lint:spec-docs` 规则 `status-funnel`（PR CI 独立入口 `npm run lint:status-funnel`，同一实现）。
grandfather＝`docs/governance/spec-status-funnel-grandfather.json`：名单内 Spec 的状态行不含
「开发授权已获得」、且正文无标记行「状态漏斗门禁：纳入检查」时本规则直接通过；口令或标记行取消跳过。
Spec 自身「状态」行若带 `阶段:<CODE>` 或 `<CODE>｜` 前缀，须与自身「阶段」格一致；Plan「状态」行去首尾空白与前导 `*` 后，须以 `阶段:<CODE>`／`<CODE>｜`／`<CODE>。` 开头镜像 Spec 阶段码。
`S5`／`S5.func` 的状态行不得含「未收口」显式短语表（含 `≠功能已收口`、`实现进行中` 等，见 Spec D4）；`S5.rel` 不得含在途短语（见 Spec D8b）；`S0`／`S1`／`S2` 的状态行
不得含「开发授权已获得」；`S3`／`S4`／`S4.1`／`S4.2` 的状态行不得含「终稿未确权／未获开发授权／开发未授权」；状态行首个「阶段:」之后不得把 `可上线`／`UAT PASS`／`测试台PASS` 当作阶段码，
「≠」-前缀否定式（DEVELOPMENT 标准写法）放行。

**常青需求池阶段 ↔ Spec 阶段（P1-73 v1.3 修订）**：常青需求池（`docs/backlog/README.md` 与 `docs/backlog/archive.md`）「阶段」列须为合法阶段码（`CODE` 或 `CODE｜` 开头）；有主 Spec（链接文案 `Spec`／`主 Spec`）时，须与 Spec「阶段」格**同码**，不再要求在总账中抄写整句现状。机器门禁＝规则 `inventory-stage`（`npm run lint:inventory-stage`，PR CI 同跑）。无主 Spec 的行仍须带合法阶段码。历史回填脚本 `npm run mig:funnel-inventory` 已归档为 0.30 一次性脚本。完成率分列规则见上条第 4 点与 [`docs/backlog/README.md`](../backlog/README.md)「收口分列」。

### 产品线执行总账（SOT）

全仓库采用**常青需求池（跨版本唯一工作项全集）＋版本范围视图（按发版列车勾选）**的解耦结构。常青需求池是「有哪些新功能、对旧功能的修复／事故修复、概念探索、尚未开发／冻结／结案不做」的**唯一跟进 SOT**。对话纪要、中间态盘点、`user-facing` 草稿、发布说明**都不是**这份全集的替代品；它们只能引用需求池稳定 ID，或触发下面的差集补录。

| 角色 | 文件 | 回答什么 |
|---|---|---|
| **常青需求池（SOT）** | [`docs/backlog/README.md`](../backlog/README.md)（活跃池）＋ [`docs/backlog/archive.md`](../backlog/archive.md)（`S5.defer`／`S5.wont`／`S5.superseded` 归档） | 跨版本工作项**全集**、稳定 ID（新项自 `REQ-0113` 起递增）、类型、阶段与目标版本 |
| **需求正文** | 新需求一需求一文件落 [`docs/backlog/entries/`](../backlog/entries/_template.md)；存量 `REQ-030-*` 锚定在只读冻结的 [`lucy-20261102-lucy-0-30-0-requirement-pool-plan.md`](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md) | 缺口来源与需求正文；与常青池稳定 ID 双向可追 |
| **版本发版视图** | `docs/releases/v<major>.<minor>.0-scope.md`（现行 [`docs/releases/v0.35.0-scope.md`](../releases/v0.35.0-scope.md)） | 当前版本计划交付哪些稳定 ID（不复制需求正文与详细状态）；开新版本只需新建 scope 视图，不再克隆整本总账 |
| **单条功能合同现值** | 该功能 Spec 头部「阶段／状态」行 | 这一条承诺现在到哪一步（见上一小节）；常青需求池「阶段」列只做**阶段码同码镜像**，池级历史交给 git 与 Spec Changelog |

下一版本开线时，仅新建 `docs/releases/v<X>.<Y>.0-scope.md` 并在常青需求池标记 `目标版本`，不复制总账。未挂目标版本的想法先入常青需求池（`目标版本=—`），不得无行改运行代码。

**强制入账（先入账，再动手／再叙事）：**

1. 新功能、对旧功能的修复、事故修复、尚未开发项、委托人结案不做——**都必须在总账有行**（并回写需求池 REQ）。禁止「旁路落地」却无总账行。
2. **「不入核心分母／不挡 P0／不进产品闭口判据」只是总账行上的属性**，用来区分成败判据；**绝不是**「可以不入账」或「终审／agent 可以当不存在」。
3. **入账 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。总账有行只证明工作项被跟踪；改运行代码仍须该条授权规则（产品线清单池／Spec 头部）允许。

**兜底：差集探查与补录**

日常纪律仍是先入账。另外固定**至少一个**探查点，防止漏网：

| 时机（主门，至少择一执行；建议两者都做） | 动作 |
|---|---|
| 中间态出口（或等价「可站得住的增量出口」）出门前 | 用事实面减总账，差集当日补录 |
| `user-facing`／发版用户叙事定稿出门前 | 同上；叙事句须挂总账清单 ID（或显式「工程向不入叙事」且仍在总账） |

事实面至少包括：本产品线已收口 Spec、中间态／收口盘点标 CLOSED 的项、`user-facing`／Fixes 已写句、本分支已合入且用户／运维可观察的修复。

口令：

- **事实有、总账无 → 当日补行**（可标「不入核心分母」），再出门。
- **总账有、事实无却已主张交付 → 改跟进状态或撤回主张**，禁止假装已交付。

`AGENTS.md`、产品线 Cursor 规则只指向本节与现行总账路径，不另写第二套 SOT 口径。

### 版本列车 Spec 容量（只警报、不阻断）

> 触发：0.40 列车挂车与 S4 并行面过大导致升级严重滞后。委托人 2026-12-08 批准写入本文件为**发版切片装载纪律**；机器侧仅 `pm:gaps` 黄灯，**不做阻断**。

每个发版切片（常青池「目标版本」精确串，如 `v0.40.0`／`v0.40.1`，各对应一份 `docs/releases/<version>-scope.md`）与全局 S4 并行面，遵守下列**目标水位**：

| 水位 | 目标 | 计数分母 | 不计 |
|---|---|---|---|
| **列车切片容量** | 同一切片 ≤ **5** | 目标版本＝该切片，且常青池「关联文档」经 `inventoryPrimarySpecRels` 判定有独立功能 Spec（链接文案 `Spec`／`主 Spec`，目标 `docs/specs/*-spec.md`）；按稳定 ID 计 1（同 ID 的 `S4.1`／`S4.2` 不重复计） | 无独立 Spec（含伞形总册）、工程门禁出口、概念／`S0`、目标版本 `—` |
| **全局 S4 并行** | 全仓合计 ≤ **3** | 有独立 Spec，且开发台阶段（Spec「阶段」优先，否则池「漏斗阶段」前缀）为 `S4`／`S4.1`／`S4.2` | `S1`–`S3`、`S5*`、无独立 Spec |

**超限处置（人侧建议，非机器硬拦）：**

1. 列车切片 > 5：优先把已挂条目推到 `S5`，或显式解绑目标版本；需要续航时新建同主版本下一 patch 范围单（例 `v0.40.0` → `v0.40.1`）再挂车，**不建议**在同一切片无限加车。
2. 全局 S4.* > 3：优先收口或降回，再扩大并行验收面。

**只警报、不阻断（底线）：** 超限由 `npm run pm:gaps` 发出 `GAP-TRAIN-CAPACITY`／`GAP-S4-WIP`（**仅 YELLOW**）。不得升 RED；不得因此让 `pm:gaps:check`／CI／hooks 失败；不得在流程上硬拦挂车、开发授权或进入 S4。容量纪律 **≠** 功能合同收口 **≠** 核心完成 **≠** 可上线。存量已超限的切片（如现行 `v0.40.0`）仅黄灯提醒，不强制回溯重切。

### 端到端三台账（需求台／开发台／测试台）

产品线执行总账回答「全集有哪些行」。端到端交付还缺两台：**开发台**（单条合同到哪）与**测试台**（客户场景 UAT 是否复现过）。三台**各一个 SOT**，用指针勾连，**禁止**把另一台的结论抄成自己的状态句。

| 台 | 唯一真实来源（SOT） | 回答什么 | 明确不回答 |
|---|---|---|---|
| **需求台** | 常青需求池（[`docs/backlog/README.md`](../backlog/README.md)）＋需求正文（`entries/` 与冻结 0.30 需求池）＋版本视图（`docs/releases/v*-scope.md`） | 要不要做、稳定 ID、类型、优先级、核心分母、目标版本 | 单条 Spec 合同是否收口；UAT 是否绿 |
| **开发台** | 该功能 Spec 头部「状态」行（镜像规则见「状态登记只有一份现值」） | 功能合同／实现／CR 到哪一步 | 「已 UAT」「可上线」 |
| **测试台** | [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md)（套件＋最近跑次；树根 [`docs/qa/uat/`](../qa/uat/README.md) 为**唯一** UAT SOT；旧 `docs/uat/` 仅归档） | 哪套 UAT、最近结果 PASS／PASS WITH GAP／FAIL／SKIPPED | 改写 Spec 合同状态；代替发布取证整包；用 `docs/uat/` 历史稿冒充现行 PASS |

**勾连图（只链 ID，不复制状态）：** 总账清单 ID／REQ → Spec 文件名 → UAT Suite ID。现行产品线勾连表与缺口见 [`docs/governance/e2e-ledger.md`](e2e-ledger.md)。

**强制：**

1. 主张「客户场景已复现／UAT 已过」时，必须能指向测试台 INDEX 的套件行与 `runs/`；不得用功能合同收口或 live-e2e 聊天记录冒充。
2. 新开客户场景复现套件：先在测试台建 suite，再在 `e2e-ledger.md` 挂总账 ID；总账 Spec／Plan 列可回链 Suite，**不得**在「跟进状态」里写 UAT 判定句代替 INDEX。
3. 发布取证仍是另一层（见本节「功能闭口与发布取证」）；测试台绿灯 ≠ 发布取证通过 ≠ 可上线。
4. **测试台第一性原则**（细则 [`docs/qa/uat/CONVENTIONS.md`](../qa/uat/CONVENTIONS.md)）：交叉验证／对抗性测试必须**全真模拟构建并执行用例**；**禁止**用 Code Review 冒充 UAT。若环境或凭据导致无法全真，须向**委托人独立授权**后才可降级；未授权不得主张已验证。

**兜底（测试台／勾连）：**

| 时机 | 动作 |
|---|---|
| 中间态出口或 `user-facing` 定稿出门前 | 除总账差集外：对「已主张用户／运维可观察修复」核对 `e2e-ledger.md`；无 UAT 套件则标 `UAT: not_registered` 或当日补套件，禁止假装已测 |
| 日常与发布 CI | `npm run lint:spec-suite` 调用 `npm run lint:e2e-ledger`。勾连表按稳定 ID 核对需求台活跃／归档条目、主 Spec、INDEX 同一套件行及其跑次链接。 |

口令：

- **总账有交付主张、测试台无套件 → `not_registered`，不得写 UAT PASS**
- **测试台 PASS、开发台未收口 → 允许（复现可先于合同收口），但不得倒推「合同已收口」**
- **两边结果分叉 → 各以本台 SOT 为准，在 `e2e-ledger.md` 缺口表记分叉，禁止静默改 cases 期望**

### 新 Spec 只有一个身份

新的产品 Spec 与 Plan 共用同一个编号 `lucy-YYYYMMDD-<slug>`。Spec 文件名是 `lucy-YYYYMMDD-<slug>-spec.md`，Plan 文件名是 `lucy-YYYYMMDD-<slug>-plan.md`。日期和 slug 必须相同，只换 `-spec` / `-plan` 后缀。`slug` 只使用小写字母、数字和连字符。版本写在头部元数据，不写进文件名。机器只拒绝 `v<数字>p<数字>` 这种版本段，例如 `v0p25`、`v2p5`。`v8` 这类技术专名可以留在 slug 里。其余像产品版本这样的写法由评审核对。文档之间用这个文件名互相引用。

台账号只出现在元数据中。功能挂在某本登记册上时写该号，没有就写「无」。不把台账号或 WebUI 流水号当作 Spec 的名字，也不为同一功能另派第二套编号。

`webui/docs/` 里已有的数字流水号 Spec 保持原路径，含子目录里已有的文件。此后不在任何 `<module>/docs/`（含子目录）新增一位及以上数字开头的 `*-spec.md`。模块内部、不构成产品承诺的实现笔记仍可放在 `<module>/docs/`，但不得使用新的数字流水号 Spec 文件名。

验收编号在本 Spec 内从 `SC-01` 起。不把其他 Spec 的验收编号写进本条出口。

### 必填小节

每份新的功能 Spec 包含：

```md
## 闭口层级

- 层级：功能合同
- 本条承诺：一句话，一条用户可观察的承诺
- 本条出口：能打假这条承诺的检查
- 不在本条出口：整库旅程、Agent 路径、跨模块或系统级故障演练、证据等级
- 上线关系：本条收口不表示可上线
```

发布取证 Spec 使用同一小节。「层级」写「发布取证」，「不在本条出口」写各模块自己的合同，「上线关系」写「本条通过不表示各模块无问题」。

「是不是刚好一条承诺」由评审判断。`lint:spec-docs` 检查闭口层级是否存在、层级取值、上线关系，以及 `stale-status`。

存量 Spec 与 Plan 不改名、不补写本小节。2026-10-30 引入本规则时，已跟踪且不符合的文件按「该文件 + 该规则」写入 [`docs/governance/spec-plan-doc-baseline.json`](spec-plan-doc-baseline.json)。此后基线只减不增。`stale-status` 不进入这份豁免：基线里即使有同名条目，裸写已作废状态仍然阻塞。未跟踪的在途草稿不适用形态基线豁免，`git add` 或提交时必须合规。

## Spec 内容规格：重要功能必含伪代码

**落位规则管「放哪里」；本节管「写什么」。** 术语必填见下方「Terminology Compliance」；本节约束**有决策 / 状态 / 管线**的重要功能 Spec。

### 触发条件（必须写）

新增或重大更新的功能 Spec，若包含下列任一语义，必须包含**可直接指导实现与验收**的核心流程伪代码（或等价 Normative 步骤 / 代数）：

- 权限 / ACL / 编译 / 裁决 / deny 码路径
- 多步状态机、门禁、发布 / 生效 / 索引管线
- 跨模块数据流、匹配 / 归一化 / digest / 合并算法
- 其他「分支顺序决定正确性」的核心行为（实现者不能只靠散文猜）

### 豁免（可不写）

- 纯文案、术语、IA 标签、视觉 polish、单字段改名
- 无分支的布局 / 间距 / 颜色调整
- 仅引用既有 Spec 算法且本 Spec **不改变**该流程语义（须在正文显式指向权威小节）

不确定时：**偏重要则写**；Review 可要求补齐后再批 Gate B / 开工。

### 必填小节形态

每个命中触发条件的 Spec 必须包含以下小节之一（标题固定，便于扫读）：

```md
## 核心流程（伪代码）
```

或英文 Spec：

```md
## Core Algorithm
```

内容要求：

- 使用 `text` / `ts` 代码块、编号步骤，或已有的 Normative 代数（如 AC-P1 `FinalRows` / DNF）；**禁止**只有「系统应当正确处理」类空话
- 覆盖主成功路径与关键失败 / deny / 降级分支的**顺序**
- 足以让实现者写出代码、让验收写出断言；细节类型签名可指向 API / Data Model 小节，但控制流不得省略
- 与 Acceptance / SC-\* 可对上：伪代码里出现的关键分支应能映射到至少一条验收项

参考（已有写法，非穷尽）：`webui/docs/99-access-control-p1-row-policy-spec.md`、`webui/docs/100-access-control-p15-agent-constraints-spec.md`、`webui/docs/13-business-wiki-ux-refactor.md`（Wiki Auto-Match Algorithm）、`webui/docs/62-trace-evidence-kernel-spec.md`。

### Review 要求

- Spec / Gate B 评审必须检查：命中触发条件时是否存在上述小节，且伪代码可执行地描述控制流
- WO「必含章节」列表（若该域使用）应包含「核心流程（伪代码）/ Core Algorithm」；**不替代**本文件为本规则的事实源
- **不**要求立刻用 `lint:spec` 机械检测伪代码质量；稳定后再考虑弱 warn（例如仅检查小节标题是否存在）

## 新增 Spec / Plan 的落盘清单

**本节是「落盘一份新 Spec / Plan 要做完哪几件事」的唯一清单。** 规则分散在多个文件里，逐个读容易漏，故在此集中列出，并注明每条的出处。**清单本身可作为交付物的一节**（审阅者直接查），但**不得替代**被引用的文件为事实源。

### 为什么有这一节

既有机器门禁（`lint:spec` / `lint:terminology` / `lint:ia-boundary`）只覆盖**机器可判定项**（路由 / API / 术语 / 元数据），**几乎不覆盖文档形态**。门禁全绿**不等于**文档合规。2026-10-29 实测：一份按规范写就的 Spec／Plan 仍有两处形态不合规（Design System 小节未用规定模板、新增 lint 命令未在测试门禁文档登记），而当时三个机器门禁**全部全绿**。

### 落盘清单（逐条勾销）

| # | 要求 | 出处 | 机器门禁 |
|---|---|---|---|
| 1 | **Spec 落 `docs/specs/`、功能／批次实施 Plan 落 `docs/plans/`、非施工治理／方向／Roadmap Checklist／Taskboard／作战进度板落 `docs/roadmap/`**。Spec 与 Plan 共用编号 `lucy-YYYYMMDD-<slug>`，文件名分别为 `lucy-YYYYMMDD-<slug>-spec.md` 与 `lucy-YYYYMMDD-<slug>-plan.md`（**不得把版本号写入文件名**）；优先用脚手架 `npm run new:plan -- <slug>` / `npm run new:roadmap -- <slug>` 生成 | 本文件「Spec 落位规则」与「功能闭口与发布取证」 | `lint:spec-docs`（规则 `filename`） |
| 2 | **Spec 含「核心流程（伪代码）」/「Core Algorithm」**，或**显式写明伪代码豁免** | 本文件「Spec 内容规格」 | `lint:spec-docs`（规则 `pseudocode`） |
| 3 | **Spec 头部元数据含「文档类型 / 版本」与「状态」**；**Plan 头部含「状态」「授权边界」「验收」**；**Roadmap 文档头部含「状态」「授权边界」** | 本文件「Spec 内容规格」 | `lint:spec-docs`（规则 `metadata`） |
| 4 | **Plan 含 目标 / 开工前置 / 验收 / 完成定义 / 风险 五类小节**（措辞可不同，按语义匹配；`docs/roadmap/` 豁免五段施工小节） | 本文件「强制流程：Plan Mode」与本节 | `lint:spec-docs`（规则 `plan-parts`） |
| 5 | **含 `Terminology Compliance` 小节 ⇒ 必须含 `This feature follows …` 与 `New terms:`** | 本文件「新模块必填 Terminology Compliance」 | `lint:spec-docs`（规则 `term-shape`） |
| 6 | **含 `Design System Compliance` 小节 ⇒ 必须用规定模板四段式**（`Referenced Specs` / `What This Change Follows` / `Exceptions (If Any)` / `Follow-up Needed`） | 本文件「WebUI 设计规范」＋ [`webui/docs/design-system/30-pr-compliance-template.md`](../../webui/docs/design-system/30-pr-compliance-template.md) | `lint:spec-docs`（规则 `ds-shape`） |
| 7 | **Spec / Plan / Roadmap 必须登记进对应索引**：`docs/specs/` → `docs/README.md`；`docs/plans/` → `docs/plans/README.md`；`docs/roadmap/` → `docs/roadmap/README.md` | 本节 | `lint:spec-docs`（规则 `index`） |
| 8 | **新增命令 / CI job 必须在测试门禁文档登记** | [`docs/governance/test-layers-and-release-gates.md`](test-layers-and-release-gates.md) §2「Current Commands」与 §8「CI Mapping」 | 无（人工核对） |
| 9 | **文件名是 Spec 的身份**。台账号只写在元数据里，且仅当该功能挂在对应登记册上（v0.25 登记册见 [`docs/plans/2026-10-18-lucy-2.5-upgrade-proposal.md`](../plans/2026-10-18-lucy-2.5-upgrade-proposal.md)）；没有则写「无」。不把台账号或 WebUI 流水号当作 Spec 的名字，也不另派第二套编号 | 本文件「功能闭口与发布取证」 | 文件名见第 1 条；元数据里的台账号由评审核对 |
| 10 | **落盘后立即跑单文件严格校验与机器门禁**（`node scripts/lint-spec-docs.mjs --file <path>`，未跟踪文件也会严格报错）并逐条勾销本表；**禁止 Agent 擅自使用 `--no-verify` 或 `LUCY_SKIP_HOOKS=1` 绕过 Git hooks** | 本节 | `lint:spec-docs` + `lint:spec` + `lint:terminology` + `lint:ia-boundary` |
| 11 | **功能 Spec 含「闭口层级」**。层级只能是「功能合同」或「发布取证」，并写明本条承诺、本条出口、不在本条出口、上线关系。功能合同写「本条收口不表示可上线」；发布取证写「本条通过不表示各模块无问题」 | 本文件「功能闭口与发布取证」 | `lint:spec-docs`（规则 `close-layer`） |
| 12 | **已作废的状态句不得裸写**。「未执行且不排期」「未执行且未排期」「不可交付 UAT」若出现，作废标记必须紧贴该句。「未作废」和同一行里另一件事的「作废」不算。本规则不走基线豁免 | 本文件「功能闭口与发布取证」 | `lint:spec-docs`（规则 `stale-status`） |
| 13 | **触发的 Spec 写交互合同或豁免**。触发、豁免、文法以本 Spec 为准；机器门禁是 `lint:spec-docs` | [`lucy-20261107-ui-interaction-contract-gate-spec.md`](../specs/lucy-20261107-ui-interaction-contract-gate-spec.md) | `lint:spec-docs`（规则 `interaction-contract`） |
| 14 | **新功能／修复／概念探索：先入常青需求池（SOT）并落需求正文（`docs/backlog/entries/`）**。无池内稳定 ID 行不得改运行代码，也不得写进 `user-facing`／Fixes 主张交付。「不入核心分母」与 `目标版本` 须写在池内属性上，不得省略入账 | 本文件「产品线执行总账（SOT）」；常青需求池见 [`docs/backlog/README.md`](../backlog/README.md)，版本范围与台账见 [`docs/releases/README.md`](../releases/README.md) | `lint:spec-docs`（元数据／词表／作废句）＋人工／出门差集补录 |
| 15 | **端到端三台账**：需求台＝常青需求池；开发台＝Spec 头部阶段／状态；测试台＝`docs/qa/uat/INDEX.md`。主张 UAT／客户场景复现必须挂测试台；勾连与缺口见 [`e2e-ledger.md`](e2e-ledger.md) | 本文件「端到端三台账」 | `npm run lint:e2e-ledger`（按稳定 ID 校验勾连、套件与跑次归属） |
| 16 | **主路径可用性优先**：新功能／门禁不得把最终用户主路径变成无逃生不可用；Spec／UAT 须同时覆盖「约束生效」与「合法用户仍可用」（含纯 MCP 部署实况）。只验「拦住」不得收口 | 本文件「第一性原理：主路径可用性优先」 | 无（评审／出门人工；错题举一反三） |
| 17 | **新功能 Spec 必含「受影响画像」小节**：4 画像（问数方／治理方／运维方／管理层）逐行判定 `↑`／`＝`／`↓`，写明变更前后体验与**可核对依据**；判 `↓` 必须写补偿路径并挂验收编号，否则不得收口。事实源与模板见 [`user-personas.md`](user-personas.md) | 本文件「Review 要求」＋ [`user-personas.md`](user-personas.md) §4／§5 | 无（评审／出门人工；`lint:spec-docs` 的 `persona-impact` 规则属第二阶段，**未实现**） |
| 18 | **WebUI 验证强制浏览器＋计时**：触及 WebUI 用户可见面时，开发验证与测试台不得只验后端 HTTP；须真实前台浏览器＋导航／primaryReady（或等价）计时，并与 API 耗时分列。仅 API smoke 不得记 WebUI PASS／收口 | 本文件「验证策略：浏览器测试约束」＋ [`docs/qa/uat/CONVENTIONS.md`](../qa/uat/CONVENTIONS.md) | 无（评审／UAT 出门人工） |
| 19 | **Spec／Plan「状态」行禁止英文状态词，表头写「状态」不写 `Status`**（匹配规则见「状态措辞用中文」） | [`lucy-20261122-spec-status-vocabulary-chinese-plan.md`](../plans/lucy-20261122-spec-status-vocabulary-chinese-plan.md) | `lint:spec-docs`（规则 `status-vocab`）＋ `lint:status-vocab`（PR CI） |
| 20 | **Spec 头部须恰好一行可解析「阶段」；「状态」不得与阶段机器可判矛盾；Plan「状态」行须镜像阶段码前缀；常青需求池（`docs/backlog/README.md`／`archive.md`）「阶段」列须为合法阶段码且与主 Spec「阶段」同码**（口径见「开发台漏斗阶段码」） | [`lucy-20261122-spec-status-funnel-gate-spec.md`](../specs/lucy-20261122-spec-status-funnel-gate-spec.md) | `lint:spec-docs`（`status-funnel`＋`inventory-stage`）＋ `lint:status-funnel`／`lint:inventory-stage`（PR CI） |
| 21 | **导航 IA 变更须委托人独立确认**：增删改一级分组、二级菜单项或二级页内分页 Tab 时，Spec／Plan 可提案，但改运行导航前必须有针对当次清单的明示确认；终稿确权／开发授权／功能收口均不代替。确认后同批更新 `06-navigation-ia.md` | 本文件「导航信息架构变更：委托人独立确认」 | 无（人工；`lint:ia-boundary` 不代替） |
| 22 | **修复后验证优先级：Day-0 第一梯队，长时间高频第二梯队**：修复进可跑环境后先跑约 5～10 分钟 Day-0（核心逻辑快验＋高度还原案发现场；规模水位可保留）；长时间／高频／全量高压默认第二梯队，不抢先、不代替 Day-0。触及授权写／发布协调／展示快照时 Day-0 含加表或加 MCP 工具 | 本文件「修复后验证分层：Day-0 与长周期」 | 无（评审／收口出门人工；错题举一反三） |
| 23 | **最低充分夹具档**：新功能 Spec／配对 Plan／UAT `fixtures.md` 须声明夹具档（`lean`｜`scale`｜`target-3m`｜`target-10k`）及复用策略（复用已有卷｜ensure 一次｜小批量自建）；禁止无故抬到 `target-10k` 重 seed；万表先 `check` 并区分数据水位 vs 2C／4Gi 资源 FAIL。水位数字只引用 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不另抄一套 | 本文件「夹具档与复用」＋ [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)＋ Plan [`lucy-20261209-fixture-tier-reuse-guidance-plan.md`](../plans/lucy-20261209-fixture-tier-reuse-guidance-plan.md) | 无（评审／起草人工；本批不加 `lint:spec-docs` 机器规则） |
| 24 | **架构对齐登记**：触及总纲管辖面（MCP 协议面／权限授权／治理面执行协议）的 Spec／Plan 头部必须含「架构对齐」字段，登记现行总纲规则编号（如 `MCP §6.3 · MCP ADR-04 · AUTH-06 · 治理面 §2 · AR-04 · ADJ-001`，分隔符 `·`／`、`／`；`）；总纲修订后，涉管 Spec 在终稿确权（S2）前须复核版本漂移。**门禁全绿 ≠ 架构对齐** | [`docs/roadmap/lucy-20261212-product-architecture-framework.md`](../roadmap/lucy-20261212-product-architecture-framework.md) §1／§4／§5 与 [`docs/governance/arch-decisions.md`](arch-decisions.md) | `lint:spec-docs`（规则 `arch-align`：引用无法识别或 ADJ 条目不存在 ⇒ 阻塞；触及管辖面但缺字段 ⇒ 提示不阻塞）＋评审人工 |

### 交互合同

- 落盘清单一行：触发、豁免、文法以本 Spec 为准；机器门禁是 `lint:spec-docs`。
- 唯一能让 lint 取消 grandfather 的状态短语是「开发授权已获得」。其他说法不取消跳过，也不构成通过本门禁。
- 请求开发授权时，六问只适用于触发且没有有效豁免的 Spec。只有这些 Spec 才确认 Q1–Q6 全为「通过」。有效豁免不写六问，授权人只核对豁免两行。这一步不是 lint。
- grandfather 文件若要在授权前就接受检查，作者写标记行；否则等状态口令出现。发版走查仍是后置兜底。
- **WebUI 变更**：无论是否触发交互合同，验证都必须含真实浏览器＋即时计时（见「验证策略：浏览器测试约束」）；触发的 Plan 还须把当次写入「浏览器验证」。
- **非 WebUI** 且未触发交互合同：默认不做浏览器测试。
- 触发且没有有效豁免时，合同里的每条路由有一份元素清单。列是编号、路由、元素、区域、期望。当次结果只写在浏览器证据里，并且恰好覆盖清单编号。新发现先补进行，再记结果。清单不写 DOM、`class=` 和间距像素。没有这份合同的旧页面，不在本轮补清单。

### 索引登记的判据（避免误判）

`docs/README.md` 与 `docs/plans/README.md` 是**策展式索引**，不是全量目录：

- 2026-10-29 实测：`docs/specs/` 46 份中已索引 16 份；`docs/plans/` 74 份中已索引 15 份。
- 因此**存量文档不要求补登记**；但**自本节生效起新增的文档必须登记**（清单第 7 条）。
- **不得**把「索引未收录」当作「可以不登记」的依据，也**不得**把「别人没登记」当作惯例引用——**先数目录覆盖率，再下结论**。

### 存量豁免与基线（只减不增）

形态门禁 `npm run lint:spec-docs` 对全量 `docs/specs/` 与 `docs/plans/` 生效，并递归检查各模块 `<module>/docs/` 是否新出现一位及以上数字流水号 Spec。存量违规冻结在
[`docs/governance/spec-plan-doc-baseline.json`](spec-plan-doc-baseline.json)：

- **新增违规 ⇒ exit 1**，必须修，**不得写入基线**；
- 基线条目在违规消失后，门禁报 `STALE`，提示从基线移除——**基线只减不增**；
- 确需豁免某一份存量文档时，在基线里为**该文件 + 该规则**单独立一条并写明理由，**不得整规则豁免**。

### 门禁的判定范围（按 git 跟踪状态分流）

形态门禁扫描 `docs/specs/` 与 `docs/plans/` 的**全部文件**，并递归检查各模块 `<module>/docs/` 下一位及以上数字开头的 `*-spec.md`。**判定按 git 跟踪状态分流**：

| 文件状态 | 基线外违规的处置 | 理由 |
|---|---|---|
| **已跟踪**（已提交，或已 `git add` 进暂存区） | **阻塞**（exit 1） | 已进入仓库的产物，形态不合规即须修 |
| **未跟踪**（尚未 `git add` 的在途草稿） | **只报 `WARN`，不阻塞** | 共享工作区里，一个会话的在途草稿不该把另一个会话的门禁打成红 |

- 该文件一旦被 `git add` 或提交，同一条违规**立即转为阻塞项**——CI 侧工作树干净、文件均已跟踪，判定口径与本地一致，**规则不松**。
- 未跟踪文件的问题**由它的主人解决**：他人不得代改，也**不得**因此把该文件写进基线（基线只减不增）。
- 门禁输出显式区分两个通道：`FAILED — 新增形态违规（基线外）` 与 `WARN — … 尚未被 git 跟踪`。
- 2026-10-29 起因：门禁初版对未跟踪文件与已跟踪文件一视同仁，导致共享工作区里**他人的在途草稿把我的门禁打成红**，且输出无法区分责任归属。

### Review 要求

- Spec / Plan 评审必须检查：本清单各条是否逐条可答；回答不得是「门禁全绿」。
- 触及总纲管辖面（第 24 条）的评审必须核对「架构对齐」字段与现行总纲版本（[产品架构框架 §1](../roadmap/lucy-20261212-product-architecture-framework.md) 版本列）、ADR 状态与 [`arch-decisions.md`](arch-decisions.md) 裁定一致；总纲在同轮修订而 Spec 基线未复核的，先补复核再谈确权。「门禁全绿」不得替代该核对。
- 评审发现形态不合规时，**先修文档形态**，再论内容。
- 「受影响画像」小节缺失、四个画像行留空或写「所有用户」——属形态不合规，先退回形态；判定内容（依据是否可核对、判 `↓` 有无补偿路径、有无触发最差口径）按内容退回，并按 [`user-personas.md`](user-personas.md) §6.1 五问逐项回答。
- 缺「闭口层级」，或功能合同的出口写入整库旅程、Agent 路径、跨模块或系统级故障演练、证据等级，先退回形态。这些内容属于发布取证。证明本条不变量所需的局部故障注入留在功能合同里。
- 同一功能的 Spec 与 Plan 编号不一致（日期或 slug 不同），先退回形态。
- 提案或落地触及一级／二级导航或页内分页 Tab 时，核对是否已有委托人针对当次清单的独立确认；无确认不得把运行导航变更当作已批准（清单第 21 条）。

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

## Onboarding（首次拉取本仓库）

本地测试配置（连接、ACL、内网语义层）**完全私有**，不进共享 git。仓库只提供 `.example` / demo stub / `customer-config.example`。

一键自检（只读，不改文件；有 FAIL 先按提示修复）：

```bash
nvm use                     # 读取 .nvmrc（Node 22）
npm run onboarding:check    # Node / 依赖 / npm 缓存 / Xcode CLT / KTX / Docker
```

### 0. 前置

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | 22（`.nvmrc`） | `Dockerfile` 与 CI 均钉 22；不要用其他大版本直接开发 |
| npm | 随 Node 22 | |
| Docker + Compose | 可用即可 | 仅 demo／UAT 需要，日常功能开发可后置 |
| Git | 任意 | 仓库含 UAT 证据产物，首次拉取建议 `git clone --filter=blob:none` |

### 1. 安装依赖与钩子

```bash
npm ci                       # 根目录：脚本与 better-sqlite3
(cd webui && npm ci)         # WebUI：Vite + Fastify
npm run hooks:install        # pre-commit / pre-push 治理钩子
```

### 2. 私有运行时配置（均不进 git）

1. `cp ktx.yaml.example ktx.yaml`（`ktx.yaml` 已 gitignore；每人/每机私有）
2. 替换 `ktx.yaml` 中的 `<CHANGE-ME-*>` 占位符为**你自己的**本地实际值（host / db / username / 密码文件绝对路径）
3. `mkdir -p .ktx/secrets && echo '<your-db-password>' > .ktx/secrets/<connection>-password`（该目录已在 `.gitignore` 排除）
4. `cp webui/config/access.yaml.example webui/config/access.yaml`（`access.yaml` 已 gitignore；按需改成你的私有 Agent / token）
5. 私有语义层 / wiki / eval：自行维护在本机（例如 `semantic-layer/<your-connection>/`），**不要 commit**；仓库仅跟踪 `semantic-layer/demo-mysql/`（CI stub）与 `examples/*/project-template/`

### 3. 没有内网库权限时：用 demo 数据源

```bash
docker compose -f deploy/compose/docker-compose.demo.yml up -d demo-db
```

宿主直连时 `ktx.yaml` 的 `host` 用 `127.0.0.1`、`port` 用 `53306`（容器内是 `demo-db:3306`），账号 `lucy` / `lucy_demo`，库 `dataforai`。会话结束执行 `docker compose -f deploy/compose/docker-compose.demo.yml down`（保留 named volume）。

### 4. 安装 KTX CLI（版本必须与镜像一致）

事实源是 `Dockerfile` 的 `ARG KTX_VERSION`：

```bash
npm install -g @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
```

国内镜像源若报 `ETARGET` / `No matching version`（例如镜像未同步 `@looker/sdk-rtl`），改用官方源；`/usr/local` 不可写时改用用户级前缀：

```bash
npm install -g --registry=https://registry.npmjs.org @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
# 或
npm install -g --prefix ~/.local @kaelio/ktx@$(sed -n 's/^ARG KTX_VERSION=//p' Dockerfile)
export PATH="$HOME/.local/bin:$PATH"
```

也可在本地 ktx 仓跑 `pnpm install && pnpm run link:dev`。

### 5. 启动与验证

```bash
ktx mcp start --project-dir "$(pwd)"
ktx status                    # 期望 Agent integration ready: yes
ktx sl "<keyword>"            # 连接是否通
npm run verify:host-ktx       # 宿主 CLI 与镜像捆绑版本一致
```

**宿主版本落后不会让任何门禁变红**（仓库里的版本断言全部打在镜像/容器内），但本机直接跑的 WebUI 是 `execFile("ktx", …)`，拿到的是 PATH 上的宿主 CLI，语义层、目录与连接测试结果会因此与交付产物不同。

### 6. 启动 Lucy MCP Proxy（`:7879`）

```bash
cd webui && npm run dev
```

配置 `.mcp.json`，指向 Lucy MCP Proxy：

```json
{
  "mcpServers": {
    "lucy": {
      "type": "http",
      "url": "http://localhost:7879/mcp",
      "headers": { "Authorization": "Bearer ${LUCY_LOCAL_TOKEN}" }
    }
  }
}
```

`${LUCY_LOCAL_TOKEN}` 用环境变量插值，本机 shell 从 `.ktx/secrets/` 读取后 `export`，不要把明文写进 `.mcp.json`。

> **凭据/路径漂移防护**：`ktx.yaml.example` / `access.yaml.example` 仅作模板；真实连接与 ACL 永不提交。

### 7. 常见环境问题

| 现象 | 原因 | 修复 |
|---|---|---|
| `prebuild-install` 报 `EACCES ... ~/.npm/_prebuilds` | 该目录被 root 占用 | `sudo chown -R $(id -u):$(id -g) ~/.npm/_prebuilds`；或 `export npm_config_cache="$HOME/.npm-cache"` 后重跑 `npm ci` |
| `No receipt for 'com.apple.pkg.DeveloperToolsCLI'` | Xcode CLT 收据缺失 | 重装 CLT：`sudo rm -rf /Library/Developer/CommandLineTools && xcode-select --install` |
| `ETARGET @looker/sdk-rtl@*` | 国内镜像未同步 | 安装 KTX 时加 `--registry=https://registry.npmjs.org` |
| `EACCES ... /usr/local/lib/node_modules` | 全局前缀不可写 | 改用 `--prefix ~/.local` 并 `export PATH="$HOME/.local/bin:$PATH"` |
| 首次 clone 很慢／占满磁盘 | 仓库含 UAT 证据产物 | `git clone --filter=blob:none` |

### 本地 Docker demo 重建

本机 demo 重建必须走 **host-native** 路径，禁止误用客户打包用的 `lucy-amd64` builder（ARM 上会变成 QEMU，经常 >10 分钟像卡住）。

**执行前必读**：[本机 demo 重建操作步骤与排障](../runbooks/deployment-docker.md#local-demo-rebuild)。该入口包含 builder/socket 预检、实时日志命令、超时处置及独立验后检查。下列 npm 命令是入口名称，不代表可以跳过这些步骤。

- **平滑升级（默认，保留账号与 audit 日志）**：`npm run demo:upgrade`（或 `npm run demo:rebuild`；支持 `--no-cache`、`--backup-dir inbox/backups`）。重建镜像并 `--force-recreate` 容器，**不**删除 `lucy-demo-data` volume。默认仍是 lean demo 模板，**不**自动灌 UAT 规模水位。
- **规模水位档（UAT／压测共享栈）**：`npm run demo:upgrade:scale`（或 `demo:upgrade -- --scale`）。健康检查后幂等执行 `uat:scale-baseline:ensure`（MySQL 大 Schema＋access／Wiki／Skill／审计造数）；已达标则跳过。卷内 marker＝`/data/lucy/.lucy-scale-seed`。后续只要不用 `--fresh`，平滑升级会保留水位。Hive 默认跳过；需要时设 `UAT_SCALE_INCLUDE_HIVE=1`。口径见 [`docs/qa/uat/scale-baseline.md`](../qa/uat/scale-baseline.md)。
- **从零 reseed（仅 dev 验收干净模板）**：`npm run demo:upgrade -- --fresh`（等价于删除 `lucy-demo-data` 后重新 seed）。若还要回到规模档：`npm run demo:upgrade -- --fresh --scale`。
- **Compose project name** 来自 `docker compose -f <compose file> config`（`--format json` 的 `name`）。Demo 文件在 `deploy/compose/`，project name 是该目录名（`compose`），named volume 是 `compose_lucy-demo-data`。读不到 compose config 时才回退到当前工作目录名。已设置的 `COMPOSE_PROJECT_NAME` 优先。
- **空目标卷是失败，不是 `preserved=true`**：解析出的目标 named volume 已存在且挂载点下文件数为 0，同时有运行中的容器挂载了另一个同逻辑卷名（例如 `lucy-demo-data`）且其中有文件时，升级失败，不会把 preserve check 报成 ok。
- 等价手写入口：`bash scripts/upgrade/upgrade-lucy.sh -f deploy/compose/docker-compose.demo.yml`；仍须预检脚本实际使用的 builder，不能仅以 `docker info` 成功为依据。
- amd64 开发者覆盖：脚本已按 host 自动选择；若直接 compose，传 `TARGETPLATFORM=linux/amd64 TARGETARCH=amd64`。
- 客户 amd64 离线包 / K8s integration 大包：推荐 `bash scripts/release/build-customer-amd64-image.sh`（含 G1–G4 + G4b + **G8** 门禁）；或 `docker buildx build --builder lucy-amd64 ...` 并显式 `--build-arg TARGETPLATFORM=linux/amd64 --build-arg TARGETARCH=amd64`（创建 builder 时**不要** `--use`，结束后 `docker buildx use default`）。交付前**必须**完整走一遍 [`docs/runbooks/customer-amd64-image-build-checklist.md`](../runbooks/customer-amd64-image-build-checklist.md)（含 `assert-image-elf-arch.sh` 对 **node+tini** 架构、Python runtime 离线预装 G4b、镜像 UID 10001 + git init **G8**、Helm MCP URL 守卫、**H3 N-1 旧 PVC 升级**及现场验收命令）。交付事故经验见 [`docs/lessons/`](../lessons/README.md)（原 preflight 大清单已作废）。K8s 升级方案见 [`deploy/k8s/helm/lucy/UPGRADE.md`](../../deploy/k8s/helm/lucy/UPGRADE.md)。详见 `docs/specs/lucy-customer-amd64-offline-delivery-spec.md` 与 `docs/specs/lucy-202608-08-image-arch-and-ktx-baseline-fix.md`。
- Demo 使用 `LUCY_TEMPLATE_ROOT=examples/docker-demo/project-template`（本地 `demo-mysql`），**不会**把内网测试库打进客户默认 seed。
- **调试参照镜像（本机保留）**：`project-lucy:debug-main` 与 `project-lucy:main-0.35.0` 钉住 GitHub `main` 的客户 `0.35.0`，供以后对照复现。它们不是滚动的 `project-lucy:demo`。`demo:upgrade` 不得覆盖、移动或删除这两个标签。镜像带 label `lucy.retain=debug-main`。`docker image prune`（无 `-a`）只删悬空镜像；`docker image prune -a` 与 `docker system prune -a` 会删掉没有容器引用的已打标签镜像，执行时必须加 `--filter "label!=lucy.retain=debug-main"`，清理后确认 `project-lucy:debug-main` 仍在。

#### 重建执行与验后核对（强制）

1. **默认保留数据**：未明确要求清空时，不用 `--fresh`、`down -v` 或删卷；先核对当前 compose project、容器与 `/data/lucy` 的实际卷名。端口、卷名和镜像 ID 取本次实值。
2. **预检实际构建端点**：升级入口先统一默认 builder 与活动本地 context 的 socket，再分别检查 daemon/builder；本次环境修正不改全局 context/builder，不覆盖显式远程目标。活动 context 的 `docker info` 成功不再作为唯一依据，不使用客户 amd64 builder。
3. **实时日志与退出码**：入口开工打印 `inbox/lucy-upgrade.*` 日志目录，逐阶段保留日志与 `events.jsonl`，静默期间输出心跳，失败和中止保留退出码。外层另存日志用 Bash `set -o pipefail` 与 `tee`；禁止将 `| tail -80` 等尾部截断作为唯一输出。
4. **温缓存源码重建默认总预算 300 秒**：入口按共享截止时间执行 preflight、build、recreate、ready、preserve，超时返回 124 并终止本次命令进程组；构建失败不切换旧容器。失败后的保留核验另有最多 30 秒清理窗。完整兼容、显式性能／规模验证单列；兼容和规模阶段各有 1800 秒上限。冷构建仅在明确需要时用 `--timeout-seconds 900` 等参数延长并单独记时，不冒充温缓存达标。只改源码却重新安装依赖，须检查缓存失效原因；已进入 recreate 的中止不等于自动回滚。
5. **以新镜像与真实 ready 交付**：入口核对构建镜像、容器实际镜像与数据卷/bind 目标，再要求 Docker `healthy`、`/api/health` 的 `data.status=ok` 与 `data.ktxRuntime.ready=true`；demo 拒绝覆盖 `/app` 的源码挂载。HTTP 200／顶层 `ok=true` 不再足以通过。与本次改动相关的源码及新增依赖仍须做 host／独立镜像／运行容器核对，排除 writable-layer 热补丁。
6. **数据保留与兼容分别核验**：入口使用合并后的全部 compose 文件定位实际卷，前置快照失败即中止；保留核验在兼容 hook 前执行，套件返回后（含失败）再次检查，构建／重建／健康失败也由退出清理路径补做。兼容套件按实际结果登记，显式 `LUCY_MCP_COMPAT=0` 只能记 `SKIPPED`／`NOT RUN`，不能记 PASS。现有快照中的文件大小／数量检查不等于 SQLite 全表内容证明。
7. **临时恢复不得固化为默认流程**：`docker cp`／源码 bind 不能证明镜像已更新。依赖复用镜像仅可在核对不可变基线、架构、KTX/Python、manifest/lockfile、构建脚本与 supervisor 等相关输入一致后使用；清除旧源码再完整复制、重建前端、重新验后核对。输入变化或无法证明一致时重建依赖；不要直接复用某次 `inbox/` 临时 Dockerfile。文档补齐也不等于脚本缺陷已经修复。

本轮事故见[2026-12-04 错题](../lessons/2026-12-04-demo-rebuild-hidden-download-and-readiness.md)，正式入口修复与验证状态见 [REQ-0185](../backlog/entries/REQ-0185-demo-upgrade-reliability.md)。

#### 镜像依赖层缓存原则（默认）

日常「让最新代码生效」应**优先复用已装依赖**，不要因为改了一句 Dockerfile `RUN` 就整层重拉 npm / apt。

| 变更类型 | 期望行为 |
|---|---|
| 只改业务源码（`COPY . .` 之后） | 依赖层 `CACHED`；只重建源码拷贝 + `vite build` |
| `package.json` / `package-lock.json`（或 KTX / 系统包版本）变更 | 才重跑对应 `npm ci` / install 层 |
| 集团或现场强制镜像源 | 用构建参数 `NPM_REGISTRY` / `UV_INDEX_URL` / `APT_MIRROR`，**不要**为换源去改 `RUN` 安装命令文案 |
| 明确要求无缓存 | 才用 `--no-cache` |

落地约束（`Dockerfile`／demo compose）：

1. **依赖层 lockfile 驱动**：`COPY package*.json` → `npm ci`；安装命令与 flags **冻结**，不因临时排障随意改 `RUN`（改一行即作废该层及之后所有层）。
2. **下载缓存与层缓存分开核实**：BuildKit npm cache mount（如 `--mount=type=cache,id=lucy-npm,target=/root/.npm`）是下载缓存优化方式，不等于 Docker 层缓存。2026-12-04 核对当前正式 Dockerfile **尚无该 mount**，不得写成已实现；后续变更需接受一次安装层失效并验证效果。当前升级先复用已有层，不为获得下载缓存临时改安装 `RUN`。
3. **WebUI 安装策略冻结为** `npm ci --include=dev --include=optional`（`NODE_ENV=production` 否则会丢掉 `@tailwindcss/oxide-*` 等 optional 原生包）。需要调整时单独评审，并接受一次依赖层失效。
4. Agent / 文档操作默认走 `npm run demo:upgrade`（有缓存），禁止把「改 Dockerfile 安装参数」当成同步代码的常规手段。
5. **禁止** demo／split compose 对 `project-lucy:demo` 使用 `cache_from`：Compose Bake 会把该标签当成 registry 引用，经 DaoCloud 等镜像站 `HEAD` → 403 或长时间停在 `importing cache manifest`。层复用依赖 BuildKit **本地** cache；门禁见 `scripts/upgrade/upgrade-lucy.test.mjs`。错题：[`docs/lessons/2026-12-03-demo-cache-from-registry-hang.md`](../lessons/2026-12-03-demo-cache-from-registry-hang.md)。
6. **镜像源逐阶段确认**：supervisor 与主运行层共用有界 apt 镜像阶梯，显式 npm／PyPI 镜像也有截止时间；Go 分层下载并验证固定版本／SHA256，demo 可用 `LUCY_GO_DOWNLOAD_BASE` 覆盖。debian slim 安装 CA 前保持包签名验证，不盲用缺证书的 HTTPS apt 源。Dockerfile 使用内置 frontend、固定 amd64/arm64 多架构基础索引摘要，默认 `LUCY_BASE_REGISTRY=registry-1.docker.io`，可显式覆盖企业镜像站。Docker daemon 的网络与宿主机代理不互推；缺基础镜像时先确认 daemon 可达或按同一摘要预载缓存，不盲改全局设置或反复重建。

## 语义层（semantic-layer）分层

`semantic-layer/<connection>/` 下的 yaml 看似两份重名文件，实际是 ktx 的
**manifest / overlay 双层设计**，由 loader 合并（参考
[`ktx-sl` 的 `loader.py::_compose`](https://github.com/kaelio/ktx/blob/main/python/ktx-sl/semantic_layer/loader.py)）。
**manifest/overlay 的归类错误会导致引擎按物理列查表，触发 `Unknown column`
却 validate 通过**——本节明确每类改动落哪、怎么让 MCP 检索到。

### 文件分类

| 文件 | 角色 | 谁写 | 内容 |
|---|---|---|---|
| `_schema/<schema>.yaml` | **manifest**：仓库物理表结构 | ktx 扫描 warehouse 自动生成 | 表名、列名、类型、nullable、双语描述 |
| `<table>.yaml` | **overlay**：lucy 的业务扩展 | 人工维护 | grain、columns（含 `expr` 派生列）、measures、segments、joins |

### 改什么落哪

| 改动 | 落点 | 例子 |
|---|---|---|
| 加一条业务指标 | overlay `measures:` | `total_profit: sum(profit)` |
| 加一个常用过滤 | overlay `segments:` | `active_rows: is_deleted = 0` |
| 加一个派生维度 | overlay `columns:` | `order_year: type: time, expr: YEAR(order_date)` |
| 改物理列的描述/类型 | overlay `column_overrides:` | （不要改 manifest） |
| 新增物理列 | 等下次 ktx 扫描重生成 manifest | — |

### 关键 gotcha

- **manifest 的列模型叫 `ManifestColumn`，不接受 `expr` / `role`**——把派生列写在
  manifest 里 `ktx sl validate` 不会报错，但 `expr` 被静默丢弃，引擎按物理列查就
  `Unknown column`。**派生列只能落在 overlay 的 `columns:` 块。**
- **不要手改 manifest**：下次 ktx 扫描 warehouse 会被覆盖掉。
- **不要在 overlay 里"新建"与 manifest 同名的列**——要用 `column_overrides:`
  增量补丁。loader 注释明说「Manifest column names cannot be reused here」。
- `columns:` 块里的 `expr` 由 `_expand_computed_columns` 在 SQL 生成时内联展开，
  生成形如 `(YEAR(superstore_orders.order_date)) AS order_year` 的合法 SQL。

### 改完 yaml 的标准流程（必走）

`semantic-layer/` 文件夹是**磁盘**；MCP server / `ktx sl <搜索词>` 读的是
**本地 SQLite 索引**（`ktxLocalStateDbPath`）。改 yaml 后必须**手动重建索引**，
否则 MCP agent 用 `sl_search` 找不到新增的列/measure/segment。

```bash
# 1. 重建索引（扫盘 → 写 SQLite）
ktx --project-dir /Users/zhangxingchen/Projects/project-lucy admin reindex

# 2. 验证（任一即可）
ktx sl validate superstore_orders           # YAML 语法 + 合并结果合法
ktx sl read superstore_orders              # 列出列/measure/segment 实际可见
ktx sl "order_year"                        # 搜索索引能命中
```

**关键事实**：

- 索引输出按 scope 分行报告：`sl/mysql-aliyun` 的 `scanned/updated/embeddings` 反映
  这次到底改了几条。
- `admin reindex` 默认是**增量更新**；彻底重建用 `admin reindex --force`（清空后
  全量重写，谨慎用）。
- 改完 yaml **不需要重启 MCP daemon**——daemon 通过 SQLite 文件读取，下次查询
  立即生效。
- 如果配了 embedding provider，reindex 会重新计算 embeddings；未配置则只做
  lexical 索引（warn 级别提示，不阻塞）。

### 反例

```yaml
# ❌ 错：把派生列写在 manifest，expr 被 ManifestColumn 静默丢弃
# 文件：_schema/dataforai.yaml
- name: order_year
  type: time
  expr: YEAR(order_date)        # ← 生效无效

# ✅ 对：派生列写在 overlay，SourceColumn 支持 expr
# 文件：superstore_orders.yaml
columns:
  - name: order_year
    type: time
    role: time
    expr: YEAR(order_date)
```

## Claude Desktop / 云端 Claude 接入

Claude Desktop 的"添加自定义连接器" UI 要求 HTTPS，且 URL 由 Anthropic 云端做 MCP discovery / OAuth 探测——`localhost` 系列地址（localhost / 127.0.0.1 / *.local）从云端不可达，**本地 HTTPS 反代也救不回来**（验证过：表单接受 `https://localhost:7880/mcp` 但提交后静默卡死）。按客户端分两条路：

**统一入口：Lucy MCP Proxy（`:7879`，Bearer Token 鉴权）**

所有客户端（Claude Desktop、Claude Code、Codex、Cursor 等）都应通过 Lucy MCP Proxy 接入：Token 校验、停用/吊销、对象 ACL、行级策略、先持久后释放的审计只在 Proxy 上生效。**不得**把 `ktx mcp stdio`（Claude Desktop 直连 KTX 进程）或 KTX `:7878` 直连当作客户或常规开发的接入方式——那会绕过全部上述控制（企业安全整改 Spec 20261018 §3.3；客户 Service/Ingress 不暴露 `7878`）。

- 配置来源：WebUI「生成 Token」页复制出的 MCP 配置；Token 只放环境变量或客户端的密钥存储，不进命令行和仓库。
- 仅限本机、非客户数据的 KTX 内核调试可临时直连 `127.0.0.1:7878` 或 stdio，并且必须是回环地址、使用合成/脱敏数据；此类会话不产出任何验收或审计证据，不能用来证明 Lucy 行为。
- Claude Desktop 的"自定义连接器"要求 HTTPS 且由云端探测，`localhost` 不可达：需要 HTTPS 的客户端请使用已部署的 Lucy（Ingress TLS，`LUCY_PUBLIC_MCP_URL`），不要自行把 `:7878` 隧道出去。

**Web Claude / 云端 agent**

仅在确实需要从云端访问 Lucy 时考虑，且暴露的只能是带 Token 鉴权的 Lucy MCP Proxy（`:7879`，经 TLS 终止的 Ingress），**绝不是 `:7878`**；生产数据暴露面必须再叠加 Cloudflare Access 等入口控制。无鉴权的 quick tunnel（含 `cloudflared tunnel --url http://localhost:7878`）会把端点落在客户端配置、进程列表、浏览器 prefetch 中，**不算秘密**，禁止用于任何非合成数据。本仓库当前未预置 cloudflared 配置。

## 上游依赖：KTX

本仓库不包含 KTX 本体（CLI / MCP server / 语义层引擎），运行依赖外部 KTX 安装。

| 项 | 值 |
|---|---|
| 上游仓库 | https://github.com/kaelio/ktx |
| 本机 clone | `/Users/zhangxingchen/Projects/ktx` |

何时查阅 KTX 源码：

- 注册 / 调试 KTX MCP server（启动命令、传输方式、可用 tool 列表）
- 验证 `sl_read` / `sl_query` / `wiki_search` / `sl_validate` 的实际行为与 `CLAUDE.md` 描述是否一致
- 排查 `ktx.yaml` 字段含义、scan / ingest / agent 行为
- 在 KTX 本身有 bug / 缺特性时定位上游 issue

约定：

- 修改 KTX 源码属于**上游变更**，在 `/Users/zhangxingchen/Projects/ktx` 内进行，遵循该仓库自身的协作规则，不在本仓库提交。
- 本仓库只引用 KTX，**不复制** KTX 内部规则 / prompt 到本仓库。

## Skills 当前状态

`skills/` 是 project-lucy 的业务 Skill 文件事实源。KTX MCP server **不**自动加载这些文件。

- `skills/` = single source of truth（业务 Skill 资产）
- `.ktx/skills/` 已废弃移除，不要再写入
- 业务 Skill 的 Agent 读取通道：现行经 Lucy MCP Proxy 主面 `/mcp` 的 `lucy_skill_search` / `lucy_skill_read`（受 Role 通道授予 + Skill `roles_allowed`）
- 独立 `lucy-skills` MCP server / `/mcp/skills` passthrough：规划见 `docs/specs/lucy-skills-mcp-spec.md`，**不是**当前客户端默认接入；仓库 `.mcp.json` 不得再指向该路径（门禁见 `scripts/smoke/mcp-client-config-guard.mjs`）

KTX 上游不承担 skill 加载职责（KTX 定位是语义层 + wiki 通用 MCP server）。现行对外问数入口是单一 Lucy Proxy `/mcp`。

## 语境分工（详细说明）

双轨设计概览见文档开头"双轨语境"表。本节补充维护约定：

- 两套语境只做单行引用，不整段复制对方内容。
- 新增开发规则 → 只写本文件；不写入 `CLAUDE.md` 或 `webui/config/data-qa-instructions.md`。
- 新增数据问答规则（口径、表路由、Gotcha）→ 只写 `webui/config/data-qa-instructions.md`（由 Lucy MCP Proxy 注入，见 `webui/docs/07-mcp-auth-proxy-spec.md` §4.4）；不写入本文件或 `CLAUDE.md`。
- 修改 `CLAUDE.md`、`AGENTS.md`、`webui/config/data-qa-instructions.md`、`webui/config/access.yaml`、`webui/docs/07-mcp-auth-proxy-spec.md` 均属于治理类文件变更，需走 Plan Mode（见上方"强制流程"）。
