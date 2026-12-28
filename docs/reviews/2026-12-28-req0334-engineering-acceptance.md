# REQ-0334 工程验收与独立复核

[需求](../backlog/entries/REQ-0334-core-standards.md) · [Spec v0.3](../specs/lucy-20261228-core-standards-spec.md) · [实施计划](../plans/lucy-20261228-core-standards-plan.md) · [S2 独立终审](2026-12-28-req0334-s2-independent-review.md) · [PR #285](https://github.com/Forrest219/project-lucy/pull/285)

**S5 · 2026-12-28**　四批整改及 SC-01～12 验收通过。D4 已按[恢复验证](#恢复验证)闭合。下文 #854、#855 为历史失败记录，保留当时处置过程。

## 复核范围

2026-12-28，实施与复跑由 Codex 执行。独立验收人 independent_final 对产品、架构、UI 三组使用同一基线 B 与候选 H。下表按 B → F 复验，首验及中间失败另标 H。各行均继承本节人员及末节回执。工程验收不涉及运行时、导航审批、产品 UAT 或发布。未修改测试台的历史判定。

- B 为 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`。原设计基线为 `7b2059f11`。主干 #284 已合入第 21 章，实施合并保留整章及 /start 分工。
- H 为 `01d57acd5cc74124b3b66da6a1951040f1987162`。独立复核在 `a6cd901d9` 发现反查会把正文先出现的其他需求当作调用方。修复后复测通过，剩余阻断 0。只从身份表行取唯一 ID，0252 Spec 归 0252，0252 Plan 无身份字段则留空。0182 身份行同时出现 0174 时也留空，人工按文件及行号复核。
- F 为 `d792884d60cbaad18c75ff9231553df0f9f68f93`。independent_final 复验三组真实输入和 SC-11，13 处勘误行号与原件一致，开发总纲和两份路线图均回链。版本状态检查重现 H 被拒，F 分类为 product，受保护转换错误 0，未来版本门禁无超出目标。7 组专项和文档测试 78/78 通过，新增阻断 0。下文的勘误与发布标签夹具自 F 生效。
- 首轮 [Lucy CI #854，尝试 1](https://github.com/Forrest219/project-lucy/actions/runs/52225896843) 按 41 个路径选 full，合并候选 `0571b2e0dc1c046b0e7b190dd16527d14957d99f`。[spec-checks](https://github.com/Forrest219/project-lucy/actions/runs/52225896843/job/161502357963) 在版本目标状态检查拒绝 `docs/releases/v0.45.0-scope.md`，未进入未来版本判定。仅含两份范围单的本地独立提交 `64a1d3a4a` 也复现同一错误。依据[版本合同 §2.1](../specs/lucy-20261118-version-axis-naming-spec.md)，普通文档排除发布保留区。本次未修改状态机、产品号、发布账或豁免，未使用人工评论替代状态转换。

**SC-03、09 的保留区处理**。两份原件“关联制品”均已链接常青需求池。在该入口发布[逐行勘误](../backlog/README.md#scope-errata-20261228)，双路线图和开发总纲回链。原件对应段落仍显示旧字样，不能据此拉取需求。修订范围限既有批准决定。保留区原文直接更新留待版本负责人依版本合同办理。

## 逐项验收

| 编号 | 输入与预期 | 实际结果、证据及适用边界 |
|---|---|---|
| SC-01 | 从 AGENTS.md 分别找产品、MCP、公开页面的责任人与退回条件 | [开发入口](../governance/DEVELOPMENT.md#core-standards)通向愿景、架构框架、设计系统和[落盘清单](../governance/spec-and-ledger-governance.md#alignment)。需求、脚手架、Cursor、普通 PR 引用同一规则。CLAUDE.md 和 initialize 指导与 B 一致 |
| SC-02 | 三类新文件测试缺行、占位、错误链接、合法登记、条件域及继承 | Spec、Plan、Roadmap 正反断言通过。实生成两份脚手架，空白模板均在 L7 命中 alignment。回链到有产品取舍的同名 Spec 可继承，失效链接、行内代码伪链接不可。仅写“符合愿景”人工退回，缺具体任务及取舍 |
| SC-03 | [0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) 的自动化受控取数与无关文字修订 | 愿景 §1、§6 与 AUTH-06 要求保留已授权访问，换通道不能越权。按 12 月 28 日批准记录，Phase 1 归 0.46 弹性目标，Phase 2 为 0.50 另立 Spec 的规划。旧稿等义修辞无需补表，未授权实现 |
| SC-04 | 逐个送入 §999.99、ADR-99、Phase 9、AUTH-99、治理面 §3.1、AR-99、ADJ-999 | 七个各自被拒。围栏、缩进代码、注释、修订记录和普通表格不能增加定义。编号拆字也被拒 |
| SC-05 | Spec 与 Plan 实际头部、混合分隔和大小写、AUTH 溯源表、空行和重复定义 | 单文件及全量均通过真实头部。仅正式索引计数，空号、同号多定义、不可读来源拒绝。第 2 节示例表不参与头部判定 |
| SC-06 | 三份合同六条旧引用，另模拟删节、改号、原号改正文和版本错配 | B 六处均复现，H 为零。删改列前后使用者，正文变动仍反查，失效编号触发 arch-align，版本不符触发 arch-source。逐项映射见下表 |
| SC-07 | 以 MCP 草案单独主张授权、无职责分工、只测拒绝 | 三种均退回。正例见 0176 SC-11～14，合法交接、原身份纯 MCP 复问、跨 grant 拒绝和恢复齐全。复用原注册表、双名和 Tools，不新增协议原语。MCP v0.10-draft 仅按已决 ADR 及裁定范围使用 |
| SC-08 | 导航源、[IA](../../webui/docs/06-navigation-ia.md)、[精修 §3](../specs/lucy-20261207-webui-visual-refinement-spec.md)逐项比较 | 7 组 28 个唯一路由，顶层常量仅计一次。缺项、重复、同数换路由、移组、动态表达式、歧义和注释表均报错。未执行应用代码 |
| SC-09 | [0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md) 全量与本期完成范围 | 按 12 月 27 日决定，0.45.0 只计基座及壳层与共享原语，旅程和逐页精修归 0.45.x。27 项是校准前快照，现行 28 项。导航文件无差异 |
| SC-10 | [第 21 章](../../webui/docs/design-system/21-patterns-docs-site.md) 对照 base.css 与 features/help.css | 委托人明示确认。1024、1025、1240、1241px 各命中唯一结果，依次 1、2、2、3 栏。1024.5px 也为双栏。桌面管理台及 /start 另循各自章节。未改页面或 CSS，无前台实测主张。可见面只给 API 或缺前台计时须退回 |
| SC-11 | 两档 PR、整批 push、定时与手动及迁移反例 | 详见事件回放。缺父、无基线、撤行、清单扩张和同文件新错拒绝。首次冻结、保留架构行、合法登记同步移出清单通过 |
| SC-12 | independent_final 同时回放 0198、0176/0182、0214 | H 的五组定向测试和 F 的七组测试与全仓复核通过，四个误放样本和归属错误均复验。审批语义、ID 歧义和真实体验仍需评审人核实。远端检查由实施人另行记录 |

## 六处迁移

旧号在正式定义中均不存在。下列原意来自调用文件及原审批，不声称原总纲曾经定义这些小节。仅替换元数据。ADR-01 的详情取回没有对应的发布或执行职责，三处不再引用。命名遵守 [12 月 27 日裁定](2026-12-27-ops-alias-decision.md)及 MCP ADR-04 的适用范围。

| 调用方与旧号 | 原合同意图与核定归属 | 批准依据与验收映射 |
|---|---|---|
| [0176 Spec](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) MCP §5.3 | 发布有副作用，采用 Tools。MCP §5 负责原语选择，§6.3 负责 gov_semantic_publish 与兼容调用共享注册表 | [0176 终审](2026-12-25-req0176-s2-independent-review.md)与双名裁定，SC-01、02、11、13 |
| 0176 Spec 治理面 §3.1 | D8 独立交接、保存、生效及重放。轻读模型不管发布事务，分别回到 AUTH-02、06、08 §8.1 和 AUTH-09 §7.3、§8.4 | 0176 终审及[原跑次](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-owner/report.md)，SC-03～08、11～14 |
| [0176 Plan](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md) MCP §5.3 | 实施预演、提交两步，原调用名兼容。采用 MCP §5、§6.3，沿用同一操作命名空间 | 0176 终审、双名裁定及配对 Spec，SC-01、02、11、12 |
| 0176 Plan 治理面 §3.1 | 拒绝错实例及越权，重试恢复后原身份复问。治理读端不承担事务终态，采用 AUTH-02、06、08、09 及 AR-05 | 0176 终审、原跑次，SC-03～08、11～14 |
| [0182 总册](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) MCP §5.3 | 四子条共用工具合同，MCP §5、§6.3 与 AR-02 区分声明、授权、执行和审计 | [0182 终审](2026-12-25-req0182-s2-independent-review.md)及总册 §8，0175 SC-13～17、0176 SC-11～14、0177 SC-15～19、0178 SC-13～17 |
| 0182 总册 治理面 §3.1 | 角色与凭据管理的读取、预览和提交分离对应治理面 §2。写入、授权与生效归 AUTH-02、06、08、09；AR-05 要求验证两向路径 | 0182 终审及总册 §8，0177 SC-15～19、0178 SC-13～17，发布另循 0176 SC-11～14 |

## 事件回放与命令

在隔离 Git 仓库用 F 为基线，分别只向 DEVELOPMENT.md 与 navigation.ts 增加空行，构造双亲合并提交。实际运行 ci-scope.mjs、lint:spec-suite 和七组 REQ-0334 断言。以下均为离线事件回放，远端结果单列。

| 本地输入 | 检查结果 |
|---|---|
| pull_request 文档 `e5c1fc48b`、UI `f0a5c1873` | 分别选 docs、ui，均运行 spec-checks 所用全量文档及专项断言，均通过 |
| push 与 pull_request，B 至 F | 取 before 或 base.sha，对五个提交的累计差异扫描。未给 base 的 PR 返回非零，alignment-history 报缺少事件基线 |
| schedule 与 workflow_dispatch | 普通 F 两次选 `01d57acd5`，合并夹具两次选 F，全量通过。首提交无父拒绝。复验补测相等基线、不存在的基线及注入 HEAD^1，同样拒绝 |
| 发布工作流复用检查 | 独立于日常分支 push。仅 lucy-release.yml 新建 v 标签时没有分支差异，须验证事件、标签实际指向及检出 SHA 一致，按不可变快照全扫及核对首父。离线夹具通过，假目标和日常零基线仍拒绝。没有运行发布工作流 |
| 迁移与反查 | 715 个存量路径只减不增，843 条引用。原检查保留 1,034 个历史豁免和 106 个关键词提示，新增架构错误不走旧豁免。旧 UAT 有 36 项提示，严格违规 0 |

基线原文档测试 71/71 通过，但仍放过六处无定义引用。中间回执 72/72 已包含首个 SC-04 样本。按 [Plan §5](../plans/lucy-20261228-core-standards-plan.md) 在 H 和 F 复跑。文档单测 78/78，工作流合同 106/106，分级及登记 20/20，WebUI、授权与 MCP 六个文件 55/55。单文件严格模式分别核对本 Spec、Plan 和三份迁移合同。IA、术语、设计、版本、发布一致性及推送前类型检查通过。全量文档扫描 1,008 份。

```bash
npm run lint:spec-suite
npm run lint:spec-docs:test
npm run test:ci-workflow-contracts
node --test scripts/gates/ci-scope.test.mjs scripts/gates/root-test-registry.test.mjs
node --test --test-name-pattern=REQ-0334 scripts/lint-spec-docs.test.mjs
```

## 修复前远端检查（历史）

**#855 时停止在 S3。** SC-01～12 均已执行，三组独立复核通过。Plan D4 仍缺同一提交的完整绿色回执。按[两轮差异与独立排查记录](2026-12-28-pr285-ci-followup.md)暂停，不能据此标记 S5、合并或发布。

[PR #285 复验 #855](https://github.com/Forrest219/project-lucy/actions/runs/52227592763) 对 B 与 `b7d6d9cb1853b0cdf468d034dada3fc4ca20e760` 的拟合并树 `352fcd1808f734d8566ff550dcf9a682a4a457b7` 执行，合并树与分支无内容差异。分支相对 F 仅补本验收记录。根目录重跑 Plan §5、事件验证、分级和工作流合同均通过。

- [分级](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507712683)按 41 个变更路径选 full。[文档与版本](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507779271)两道版本检查、全量文档与 7 个专项测试通过。[工作流合同](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507779266) 106 项通过，根测试 1,478 项通过，两个计数存在重叠。
- Vitest 1、3，webui-typecheck、webui-pr-smoke、docker-smoke、demo-db-smoke、postgres-demo-db-smoke、event-loop-gate、headless-config、k8s-static、k8s-upgrade-gate、business-eval-catalog、ktx-diff-audit 均通过。[MIP 判定](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507712305)成功，未选择性能实测。
- [Vitest 2](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507779299) 清理会话临时目录失败，导致 [spec-and-webui](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161512322736) 和 [ci-required](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161512356602) 汇总失败。独立本地测试 7/7，原因未明。

## 恢复验证

2026-12-28 委托人复盘后明确要求独立排查修复、恢复 CI 和完成收口。[REQ-0337](../specs/lucy-20261228-audit-fixture-cleanup-spec.md) 在独立分支上完成确权和修复，集成 `e077af5bd`，见[受控复现、失败信号和共享套件回执](2026-12-28-req0337-independent-review.md)。历史两轮保留。新候选按完整实际差异执行验证。

[Lucy CI #858](https://github.com/Forrest219/project-lucy/actions/runs/52233122767) 于 2026-12-28 对 PR #285 执行 pull_request 验证，attempt 1。基线 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`，分支 `f179406464c38d12763d420dfd3d9d4d2c466c29`，拟合并 `51e3fe86dd19fe17745d93c5c9b46b4d1d27faa6`，两棵候选文件树一致。此次 20 个作业全部成功。

- [实际分级](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525250780)按 49 路径选 full。[spec-checks](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367840) 扫描 1,010 个文件，843 条引用、715 份存量，专项回归 7/7。新增 Spec 和 Plan 均按新规则登记。[工作流合同](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367767) 106 项及根测试 1,478 项通过，计数存在重叠。
- [分片 1](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367713) 4,251 项、[分片 2](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367745) 3,851 项、[分片 3](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367711) 4,125 项通过。分片 3 另有 5 项跳过，不计通过。原审计文件 7/7、新增清理回归 5/5 均实跑。
- 四项保护 spec-and-webui、docker-smoke、k8s-static、k8s-upgrade-gate 及 [ci-required](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161530231573) 均成功。[MIP 判定](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525250608) 未选中高风险性能测试。
- 本地同提交复跑 Plan §5、文档及 UI 检查、事件基线和工作流合同均通过。独立复核结论与登记现值一致。纯工程出口按[阶段规则](../governance/spec-and-ledger-governance.md)推进 S5。历史原件勘误、缺失身份字段的人工复核及草稿批准范围继续按前文执行。未改变产品 UAT 和发布状态。

## 主干同步

收口文档提交 `8e0817196` 在 [#865](https://github.com/Forrest219/project-lucy/actions/runs/52235004098) 20/20 通过。随后按主干 `a02b62b10` 同步文档索引，[夹具专项](2026-12-28-req0337-independent-review.md)校准编号为 REQ-0337。#287 已在主干新增一份已归档 Spec。在本门禁首次进入主干前，按 Spec §5 以新的可信基线重算初始清单，唯一差异为该既存文件。当前扫描 1,011 份、847 条引用、716 份存量，仍严格检查该文件的四条架构引用。未改既有检查、历史裁定或运行时。
