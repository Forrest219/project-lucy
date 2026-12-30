# Lucy 核心总纲纳入全局开发规范实施计划

| 字段 | 内容 |
|---|---|
| 文档类型 | 工程治理实施 Plan |
| 版本 / 日期 | v0.3 / 2026-12-28 |
| 需求 | [REQ-0334](../backlog/entries/REQ-0334-core-standards.md) · 建议 P1，跨版本工程治理，不入既有核心分母 |
| 状态 | S5｜v0.3 四批完成，SC-01～12 通过，2026-12-28 工程合同已收口。[工程验收](../reviews/2026-12-28-req0334-engineering-acceptance.md) · [独立终审](../reviews/2026-12-28-req0334-s2-independent-review.md) |
| 授权边界 | 2026-12-28 委托人明示授予 REQ-0334 S3 开发授权，按确权合同实施四批并验收。SC-10 另确认文档站断点。无运行导航变更或发布授权。 |
| 台账号 | 无 |
| 适用域 | 架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261228-core-standards-spec.md) |
| 架构对齐 | AR-01 · AR-03 · AR-04 · AR-05 · AR-06 · MCP §6.3 · MCP §6.5 · AUTH-06 · 治理面 §2 · ADJ-004 · ADJ-005 |
| 验收 | SC-01–SC-12 正反用例、三类真实变更回放、独立复核与 CI 回执。见[工程验收](../reviews/2026-12-28-req0334-engineering-acceptance.md)，REQ-0337 已集成，CI #858 全部通过。 |
| 技术范围 | Markdown、Node.js、node:test、现有文档检查、WebUI 静态检查与 GitHub Actions。无产品运行时变更。 |

## 1. 目标

让开发者从一个入口判断本次任务适用哪些总纲，能查到批准范围，在评审时交代取舍，在合并前发现失效引用，并在总纲升级时找到需要复核的旧合同。验收使用真实变更和故意构造的错误，不能只统计新增了多少链接。

### 规则归属与适用条件

| 何时触发 | 唯一依据 | 谁在何处给出结论 |
|---|---|---|
| 新产品能力、重大改版、路线图或容量取舍 | [愿景 §1、§5、§6](../governance/vision.md) 定方向和非目标。已批准的逐项裁定决定具体范围 | 需求作者在需求正文写用户或 Agent 任务与预期改善，版本负责人在范围单标明取舍与批准依据，S2 评审核对 |
| 能力、协议、授权、执行或跨域行为改变 | [架构框架 §1、§4、§5](../roadmap/lucy-20261212-product-architecture-framework.md) 分工，[MCP](../design/design-2026-12-11-mcp-capability-architecture-spec.md)、[权限](../design/design-2026-12-12-permission-authorization-architecture-spec.md)、[治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) 各持正文，[裁定账](../governance/arch-decisions.md) 记录取舍 | Spec 作者说明三个接口的适用性、差异与正反验收。Plan 引用同一合同，独立评审人核对版本、批准状态和实际语义 |
| 所有 WebUI 可见面，含独立页面、公开页和共享组件 | [设计系统](../../webui/docs/design-system/README.md)、[术语](../../webui/docs/00-product-terminology-standard.md)、[IA 事实表](../../webui/docs/06-navigation-ia.md) | 开发者在 PR 或交付说明写引用章节、遵循点、例外和后续。验收人核对前台计时及独立 API 耗时。导航调整仍须逐项独立批准 |
| 纯错字、无合同变化的重构或局部修复 | 原需求和现行专项合同 | 沿用原依据，说明无新增影响。触及权限、可见面或用户主路径时按实际影响追加检查，不能以“修复”分类跳过 |

所有新功能继续执行[四画像](../governance/user-personas.md)与主路径正反验收。Agent 任务可记录调用次数、失败恢复或问询成本，按专项选取。愿景 §6 未决的机器侧画像不自动升格。开发规则只写开发入口和专题正文，保持 CLAUDE.md 与运行时 instructions 的现有分工。

## 2. 开工前置

- [x] **基线复核**。起草基线为 `origin/main@7b2059f11`。实施时重新核对 `git status -sb`、`git worktree list`、最新主干和 PR 目标。独立工作区，PR 回 main。对并行变更逐项标明“已解决／仍需修／需裁定”，避免把已并入的调整改回去。
- [x] **明确边界**。计划已确认，独立 Spec 已登记。
- [x] **开工条件**。独立终审已回链，2026-12-28 已获 S3。
- [x] **基准回执**。运行第 5 节命令，保存提交号、原有告警明细和已知失败。不得将旧审计数字设为固定阈值。夹具档 lean，小批量自建离线文本与 Git 快照，复用仓内样例，无需部署。若另立运行验证，默认复用 lean，按原套件和 Compose 生命周期执行。

## 3. 分批实施

建议四个可独立审阅的变更批次。先明确规则，再修正内容和验证程序，最后接入阻断。每批先复现旧问题，保存失败样本，再做最小改动并复跑。以下路径均相对仓库根目录。

### A. 产品定位进入需求、设计与容量决策

- [x] **A1 复现**。从 AGENTS.md 出发模拟一次新能力评审。记录能否找到愿景、非目标、版本取舍和已批准的例外。对照 README.md、docs/governance/project-overview.md 与 docs/governance/product-docs-index.md 中的现行定位，保留历史修订记录。
- [x] **A2 统一入口**。AGENTS.md 增加按场景查阅的短指针。docs/governance/DEVELOPMENT.md 持有触发条件与责任分工。docs/governance/spec-and-ledger-governance.md 持有落盘与终审问题。产品索引移除 v1.6 现行定位，说明企业 Data-for-AI、Agent 消费和治理两侧、受治理运行时及 Live Report 扩展边界。长期目标与当前交付分别引用。
- [x] **A3 让作者实际用到**。更新 docs/backlog/entries/_template.md、scripts/new-doc.mjs 的 Plan 和 Roadmap 模板、.cursor/rules/lucy-spec-plan-shape.mdc 的入口指针及拟新增的 .github/pull_request_template.md。复用已有章节，Plan 可回链 Spec。生成样例验证无空占位、无重复全文。普通 PR 模板不替代发布模板。
- [x] **A4 消除排期差异**。以 [REQ-0198 批准记录](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 为样例，Phase 1 已于 12 月 28 日获批顺延至 v0.46.0，当时列为弹性目标（12 月 29 日已改列[0.46 核心](https://github.com/Forrest219/project-lucy/blob/70a1bb727a09b466de739cf9b0cc573503e0053d/docs/releases/v0.46.0-scope.md)）。复核愿景 §2、§6、[AI 路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)、[0.45](../releases/v0.45.0-scope.md)与[0.50](../releases/v0.50.0-scope.md)范围单中仍生效的旧表述。只同步已批准范围，历史快照标明日期，区分 Phase 1 与 Phase 2。若裁定无法定位，标明冲突交委托人判定，不擅自改排期或产品战略。

**评审样例**　REQ-0198 服务自动化工作流的受治理只读取数。依据愿景 §1、§6 和 AUTH-06，核对 MCP 与 API 同策略。正例为已授权主体能取数，反例为未授权主体切换通道仍被拒。目标列车引用 12 月 28 日批准记录。单写“符合愿景”应退回。

**拟新增的最小登记格式**　新增标准命名的 Spec、Plan 或 Roadmap 在头部声明“适用域”（产品取舍、架构、WebUI，可多选）和“对齐依据”（仓内正文文件相对链接，评审节号另写）。适用产品取舍时，正文写明任务、取舍和可验证结果。架构域复用现有“架构对齐”，WebUI 域复用设计章节与交互合同。配对 Plan 可按 Spec §2 回链同编号 Spec 继承产品取舍小节，架构和设计行不省略。纯治理或不涉产品的文档写明理由，历史未改文档不补表。

- [x] **A5 固定检查边界**。在 scripts/lint-spec-docs.test.mjs 先构造新建、原文件正文修订、缺字段、空占位、错误路径、历史未改六组输入。再扩展 scripts/lint-spec-docs.mjs 的 Spec、Plan 与 Roadmap 检查，验证显式登记、链接目标和触发的条件字段。程序不推断战略优先级。对声明与改动内容矛盾的情况，由评审人记录原因并退回。

### B. 架构引用可以验证，批准范围可以追溯

- [x] **B1 锁定失败**。在 scripts/lint-spec-docs.test.mjs 增加 SC-04–SC-07。先验证当前检查器会放过不存在的章节。保留现有合法编号、混合分隔符、章节末尾标点、不同标题层级和无关文档回归。
- [x] **B2 核对正文**。在 scripts/lint-spec-docs.mjs 扩展现有 arch-align。按框架列出的路径读取正文，每次扫描只构建一次索引。MCP 与治理面取正式数字标题，ADR 和 Phase 取决策列表与路线表，AUTH、AR、ADJ 取对应规则表首列。避开代码围栏、历史日志与普通引用。AUTH 同号的溯源表不重复算定义。空字段、未知编号、正文不可读与相互矛盾的定义分别报文件、行、原值和目标正文。单文件模式与全量模式共用解析器。
- [x] **B3 修复真实合同**。对 [REQ-0176 Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md)、[配对 Plan](lucy-20261203-ops-config-assistant-semantic-publish-plan.md) 和 [REQ-0182 Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) 的 MCP §5.3 与治理面 §3.1，逐处列“旧引用、原意、现行条款、批准依据、受影响验收编号”。复核发布、授权、执行各自归属后替换或注明不适用。禁止猜测章节号、直接截短或改写 S5 历史结论。若发现实质语义变化，另走差异评审。
- [x] **B4 区分有效引用与有效批准**。核对框架版本列与各正文头部。MCP v0.10-draft 的已决 ADR、ADJ 与提案分别登记。新增工具按 §6.5 回答职责、复用、命名与协议原语四问。评审人核对实际授权范围、影响及正反路径，不能凭编号存在给出结论。
- [x] **B5 总纲升级**。章节删除、改号或版本变更时反查所有引用者，列受影响 REQ、责任正文和处置。旧编号无替代时显式报错。仅语义变化时由作者交代变更清单，评审核对受影响的在途合同，旧版本证据保留原基线。

### C. UI/UX 全局标准与版本验收分开维护

- [x] **C1 核对集合**。在 webui/scripts/lint-ia-boundary.mjs 及 webui/src/__tests__/lint-ia-boundary.test.ts 中，对照 webui/src/app/navigation.ts 的顶层入口和各组路由、webui/docs/06-navigation-ia.md 当前表及[逐页精修清单](../specs/lucy-20261207-webui-visual-refinement-spec.md)。对只有名称的清单按分组与显示名映射，无法唯一匹配时报告差异。排除兼容重定向和独立公开页。用数量相同但路由替换的反例证明不会漏检。
- [x] **C2 修正现值**。以 [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) 和 [UI 路线图](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) 为准，当前全量为 7 组 28 入口。0.45.0 只保留已收口的基座与壳层，旅程与逐页余量归 0.45.x。复核范围单、索引和验收分母，清理现行 27 项表述，保留历史快照。不把本次数量永久写进检查器，不调整任何菜单。
- [x] **C3 处理分支差异**。起草基线未含本地 `5afba785a` 的设计系统第 21 章。实施前核实其合入状态。已合入时核对 README、02、21、25、99 和开发总纲对管理台、/help、/start 的分工。未合入时在评审记录列出依赖及承接人，沿用已批准规范，不复制并行草案，不把缺少的页面验收报为通过。
- [x] **C4 明确断点**。对照 webui/src/styles/base.css、webui/src/styles/features/help.css 和经批准的 /help 规范。若沿用审计时 CSS，建议宽度 ≤1024 单栏、1024＜宽度≤1240 双栏、宽度＞1240 三栏。用 1024、1025、1240、1241 四个值验证覆盖且互斥。若设计意图不同，记录裁定并另立运行修改，本计划不改 CSS。
- [x] **C5 验收入口**。AGENTS.md 和蓝图给出根目录可执行的设计检查命令。普通 PR 模板链接 webui/docs/design-system/30-pr-compliance-template.md，记录章节、遵循点、例外、后续与证据。实际可见面变更须有真实前台浏览器、导航至关键内容耗时与独立 API 耗时。纯文档检查不产出浏览器验收结论。

### D. 接入合并检查与持续复核

- [x] **D1 本地与 CI 同源**。复用 scripts/gates/run-spec-suite.sh、webui/package.json 的 pretest 和 .github/workflows/lucy-ci.yml。新增规则测试登记到 docs/governance/test-layers-and-release-gates.md。纯文档分支也须执行适用的正文引用及 IA 清单校验，不能仅依赖跳过的 WebUI 分片。若 IA 检查依赖 WebUI 构建环境，将文档集合核对提取为轻量公共函数。
- [x] **D2 分级启用**。先生成全量差异报告。已确认的六处空引用修完再启用阻断。对新增或变更的结构化记录、失效编号、正文版本不一致和现行清单差异强校验。历史遗留按路径、规则和原值精确识别，只减不增。同文件新增问题不得借旧豁免放行。无法取得比较基线时显式报告并执行完整校验。
- [x] **D3 保留人工责任**。仅关键词命中、业务取舍、引用是否真正适用、草稿批准范围、画像补偿和体验质量交独立评审。明确涉管但缺字段的合同在 S2 前退回。新增功能明确声明适用域或有依据的“不适用”，禁止无理由跳过。PR 作者记录适用域和证据，评审人签署差异结论。
- [x] **D4 验证后交接**。按同一提交回放 REQ-0198、REQ-0176/0182、REQ-0214。将失败样本、修复后输出、适用门禁和剩余风险落在 docs/reviews/ 并回链 Spec/Plan。按实际执行更新台账，新增或改动总纲时再次执行反查。

## 4. 验收矩阵

已确认计划的 G01–G12 按仓库规则同序统一为 SC-01–SC-12，以下使用配对 Spec 的唯一编号。

| 编号 | 检查方法 | 通过条件 |
|---|---|---|
| SC-01 | 新会话只从 AGENTS.md 开始，分别模拟新能力、MCP、公开页面任务 | 能找到唯一正文、适用条款、审批人和证据出口，无第二套规则 |
| SC-02 | 比较空泛定位与 A 批 REQ-0198 样例 | 前者评审退回，缺失、空占位和失效链接被机器拦截，完整样例能追溯用户任务、取舍和批准记录 |
| SC-03 | 回放顺延与纯错字修复 | 旧目标不再作为现值，历史记录保留。错字修复不要求新建产品论证 |
| SC-04 | 输入 MCP §999.99、MCP ADR-99、MCP Phase 9、AUTH-99、治理面 §3.1、AR-99、ADJ-999 | 各自单独失败。即使错误编号出现在代码块、历史或引用表中也不能通过 |
| SC-05 | 输入本 Plan 头部整行有效引用，另测留空和重复定义 | 合法组合通过，空值及歧义失败，单文件与全量结果一致 |
| SC-06 | 回放三份失效文件，模拟总纲删节、版本漂移 | 原六处均能复现，修复后清零，变更报告列出受影响文件 |
| SC-07 | 用存在的草稿条款主张开发授权，或只验证拒绝 | 人工退回。已批准范围清晰且合法用户含纯 MCP 有可达路径才能通过 |
| SC-08 | 比较当前导航集合，再删除、重复、等量替换一项 | 正常集合通过，各反例指出具体差异，/help、/start 保持独立 |
| SC-09 | 比较 UI 路线图、范围单、验收清单 | 28 入口全量与当期完成范围可分别说明，余量没有混入本期完成项 |
| SC-10 | 检查四个断点与真实可见面验收材料 | 每个宽度只有一个结果。仅 API 证据不得支持页面通过 |
| SC-11 | 回放纯文档、UI 两种 PR、整批 push、定时与手动全量、首次冻结、缺基线及旧文件新增错误 | 依 Spec §5 核对事件基线及首父差异。合法全量通过，缺少可信基线的 CI 明确失败，新增错误拦截，历史提示单列 |
| SC-12 | 独立评审人复跑三类真实任务 | 每类可追到需求、依据、差异、批准与验证证据，找不到证据时明确退回 |

## 5. 验证与完成定义

实施前后在仓库根目录执行并比较结果。下列命令用于复现，结果以验收记录为准。

```bash
node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261228-core-standards-plan.md
npm run lint:spec-docs:test
npm run lint:spec-suite
npm --prefix webui run lint:ia-boundary
npm --prefix webui run lint:terminology
npm --prefix webui run lint:design-system
npm --prefix webui test -- src/__tests__/lint-ia-boundary.test.ts scripts/__tests__/lint-design-system.test.ts src/__tests__/release-ux-invariants.test.ts server/__tests__/req0252-tool-registry-step-a.test.ts server/__tests__/req0252-canonical-cutover-step-b.test.ts server/__tests__/req0200-auth-guard-order.test.ts
```

另运行本轮新增的 IA 集合与文档检查测试，命令随测试文件在 Spec 固定。每项回执保留基线提交、待验提交、输入、期望、实际、差异与评审人。正例命令退出 0，负例由测试断言命中指定规则，不接受无关错误。保存实际 PR 分级及所选检查结果。

**完成定义**　SC-01–SC-12 逐项有证据，已知失效引用和现值冲突清零，新增反例可被拦截，合法路径可通过，未决事项明确记录。未解决的适用项不得算完成。纯工程治理以规则测试和独立复核收口，不能推导产品 UAT 或发布结论。

## 浏览器验证

不适用：本项仅设计工程检查和规范引用，未改变用户可见 WebUI 表面。SC-10 检查断点定义和证据要求，不以静态检查声称页面实测。

## 6. 风险与回退

- **规则过严**。先用正反样本和历史回放测试。误拦时隔离本批检查的具体规则，按原审批流程回退对应提交，保留诊断和原有门禁。不得放宽权限、扩大豁免或跳过 CI。
- **并行文档覆盖**。每批开始和提交前复核主干、需求编号、目标版本与现行引用。已有修复改为验证；冲突未裁定前不覆盖对方正文。
- **形式代替实质**。结构和引用由程序验证，业务边界与体验由独立评审核对。涉及已确权行为变化时拆出专项，保持导航、权限与运行时不变。
