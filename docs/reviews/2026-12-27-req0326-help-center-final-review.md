# REQ-0326 系统手册门户与免登录深链终审记录

2026-12-27 · [需求](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · [Spec](../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../plans/lucy-20261227-help-center-major-upgrade-plan.md) · [UAT](../qa/uat/suites/req0326-help-center-major-upgrade/suite.md)

## 结论

S2｜v1.0 终稿已确权，未获开发授权。测试台 NOT RUN。

## 审阅基线与限制

草稿 `64526c890`，父提交与开工时远端 main 同为 `efbd44c94`。独立工作树 `docs/req0326-help-center-major-upgrade-spec`，PR 目标 main。下列行号均对应草稿提交。仅检查文档、静态源码和当前手册模型，不宣称复现浏览器或完成开发验收。原对标链接仅留作参考。

## 发现与处理

| 级别 | 核对证据与问题 | v1.0 处理 |
|---|---|---|
| 阻断 | 草稿 Spec/Plan 单文件检查分别失败 5/6 项。三账缺测试，版本雷达报目标与范围单不一致。 | 补齐元数据、索引、闭口、交互、算法、施工五段和独立 HC 套件。按原池登记 v0.45.0 非核心，容量警报不当作排期。 |
| 阻断 | `webui/src/lib/publicAccess.ts:9–10` 只认根；`webui/src/app/App.tsx:621–622,660–686` 在具体路由之前判定。`server/auth/guard.ts:60`（相对 webui）已经放行帮助 GET。 | Spec §3 仅共享单段 UI 判定，保护页负控。`App.tsx:645–655` 两种入口互斥，分身份验 `HelpButton.tsx:13` 与 `SidebarAccountMenu.tsx:173`。 |
| 阻断 | `webui/src/pages/HelpCenter.tsx:246–287,308–339` 默认发起单页查询，legacy 滚动仅看 section。`webui/server/help-pages.ts:591–638` 已区分页、章节和默认页。 | 区分门户、虚拟 tools、实际文章和搜索。定义冲突优先级、legacy 逃生、迟到响应与历史恢复。tools 不污染机器目录。 |
| 阻断 | REQ-0188 SC-04 原默认页和下载位置、REQ-0215 v0.3 SC-01–08 与草稿叠加，原终审明确未授开发权。 | Spec §1 限定受控改动，Plan W1b 先验快赢再集成，不代改他项。`webui/src/lib/breadcrumbs.ts:36–37` 与 `HelpCenter.tsx:535–556,681–705,880–935` 分别覆盖旧版和新版。 |
| 高 | `webui/server/help-pages.ts:304–337,831–902` 摘要清洗与实际排序输入不同。`webui/server/index.ts:2618–2661` 页 JSON 和 Markdown 当前使用同构 validator。 | 保留正文和 description，清洗同源，JSON 表示变化后区分缓存版本。未知 .md 的历史 F1 按 `index.ts:2653–2656` 和 `server/__tests__/help-pages.test.ts:117–119` 如实回归。 |
| 高 | `webui/server/help.ts:29–85` 已有受控指南和源码提取。`webui/src/lib/mcpEndpoint.ts:20–55`、`setupAssistant.ts:377–434` 模板格式分流。`docs/user-guide/integration-mcp-python-java.html:502–512,839` 示例消费凭据并涉及查询。 | 沿用固定指南和源码地址，模板仅占位，隔离自检与真实问数分验。REQ-0320 不作依赖。 |
| 中 | `webui/src/app/App.tsx:432–434` 已占用全局快捷键。草稿未量化人因验证。 | 保留命令面板，客户端改卡内筛选。SC-10 分解 10 秒与 60 秒，限于三名首次使用者的指定任务，不外推至全部用户。 |

## 未发现问题与门禁复核

- [落盘清单](../governance/spec-and-ledger-governance.md) 1–4 对应同名配对、伪代码、头部与施工五段，5–7 对应术语、设计四段和双索引。8 无新增命令，9 无台账号，10 见下文。11–13 对应闭口、状态词与 E1–16，14–16 对应已入池、独立套件、拒绝及合法主路径。
- 第 17 条按画像五问复核。① P1 问数、P2 语义与权限、P3 交付与观察、P4 口径及结果均有归属。② 前后动作及两子面见 Spec 画像表和 SC。③ P3 下载多一步，匿名直链和左侧入口以 HC-04/08 实测。④ 触发最差口径和产品级复核，原资源与直链保留，无新增依赖，设计可接受，实测负向仍阻断。⑤ 无会话接入者、管理员与故障恢复人员均在已列画像内，无另漏画像。
- 18–23 对应前台计时、中文状态、阶段镜像、无新增分页导航、HC-R0 和 lean 复用。24 对照[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §1 和 [ADJ-004/005](../governance/arch-decisions.md)。MCP v0.10-draft 已裁定部分按动态发现，权限 v1.0 AUTH-01/06 约束模板不发权、站点与 MCP 不拼权，治理面 v1.1 无写入变更。未发现须新增裁定的差集。

## 补充验证

- 在本树调用 `readHelpHandbook → buildHelpDocsModel` 并遍历，22 页、175 个 sectionToPage 键、39 条别名（含 23 个十位哈希）均有目标，26 个合同目标可解析。`tools` 无冲突。每页排除自身与上下篇后可补足两条推荐。逐项调用 `readHelpGuideAsset`，四个 HTML 与两份源码非空。该探针只验证模型，不证明 DOM 唯一定位或打包可达。
- 直接调用现行 `isPublicUiPath`，`/help` 为真，尾斜杠、quick-start、tools、ai-resources 子路径及概览为假。没有伪造修复后结果。
- 运行代码、产品构建、真实登录、浏览器、MCP、客户端自检及任务计时均未执行。UX-HELP-005–009 保留原状态，历史 HN-05 F1 未关闭。

## 独立终审与处置

第一轮只读 Codex CLI 判定需修改。保留三项阻断及修订位置，未把首轮记录为通过。

| 编号 | 阻断依据 | 处置 |
|---|---|---|
| B1 | `HelpCenter.tsx:253–267` 直接查普通对象，W1a 尚不能交付完整 HC-02 | Plan 前移安全解析，cases 明列 W1a 子集，门户完成后全量重跑。 |
| B2 | `webui/server/index.ts:2649,2659` 同手册同品牌下页面字段变化可能仍命中旧 validator | Spec §1、§3 与 W1b 绑定生产者首次表示变化提交，HC-08 按实际版本双向核验，缺证不交接。 |
| B3 | `webui/server/help-pages.ts:608–623` 当前搜索有页和组，阻断 nav 不能制造缺字段 | HC-07 加入受控删字段、冷上下文、命中验证与恢复，单列真实旧包和兼容臂。 |

另纳入路径负例、同页历史、单列阶段门禁及 HC-10 固定客户端与正确首选路径。核对 `webui/server/auth/admins-store.ts:297–312` 后明确 open 必须使用独立 development 夹具。核对 `webui/src/lib/downloadApiFile.ts:96–125` 后增加源码误返 HTML 和断流保护。

**第二轮独立复审通过，准予冻结 v1.0。** 2026-12-27 另起只读 Codex CLI 会话对照首轮意见复核 Spec、Plan、夹具、用例与关联源码。逐条确认 B1 阶段子集与全量复验、B2 首次变更与双向条件请求、B3 缺字段与冷态故障臂均已闭合，未发现新增阻断。两轮均禁用子代理及网页搜索。结论仅覆盖文档 S2。进入开发前仍须本条独立授权、版本开线条件及 Plan 列出的依赖检查。

## 文档门禁

两份单文件严格检查、`npm run lint:spec-suite`、`npm run lint:inventory-stage`、`npm run lint:terminology`、`npm run lint:ia-boundary`、差异空白与本条本地链接检查通过。Spec 套件门禁包含 API、状态、UAT 判定、三账和防洗绿。184 行套件严格违规 0，存量告警 37，217 行勾连违规 0，防洗绿历史基线 6 项未新增。没有增加豁免。v0.45.0 雷达本条范围差集清零，列车独立 Spec 24/5 为容量预警，其他条目差集不在本轮处置。
