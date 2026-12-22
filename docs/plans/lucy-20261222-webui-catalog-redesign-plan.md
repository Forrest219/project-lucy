# Lucy WebUI 全站新界面 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.1 / 2026-12-22 |
| 状态 | S1｜v0.1 草案，待评审（未终稿确权；未获开发授权；≠ 功能合同收口；≠ 可上线） |
| 授权边界 | 只用于评审。未获委托人开发授权前，不改运行代码、导航、设计系统正文 |
| 验收 | 配对 Spec 的 SC-01 至 SC-15 和元素清单 E1 至 E289 |
| 配对 Spec | [lucy-20261222-webui-catalog-redesign-spec.md](../specs/lucy-20261222-webui-catalog-redesign-spec.md) |

## 目标

按配对 Spec 分 8 批把全站换成新界面。每批一个 PR，合并后默认仍是旧界面，任何一批停下来都不影响现有用户。

## 开工前置

1. Spec 的 R1 至 R8 已裁决，Spec 终稿确权。
2. 委托人另发开发授权，并写进 Spec 状态行。交互评审六问全部通过。
3. `REQ-0305` 已在常青需求池，目标版本已定。
4. 访问日志（P32）等 REQ-0220 合入后再动。
5. K1（Wiki 弹窗被遮罩盖住）已单独立项。

## 批次

| 批次 | 做什么 | 页面 | 依赖 |
|---|---|---|---|
| B0 | 开关、变量、字体、壳层、公共组件的新样式；登录页 | P40 登录页；其余页面同时得到新样式，布局不变 | 无 |
| B1 | `ResourceTag`、资源树、双栏详情版式；数据接入和语义资产 | P05 连接概览、P06 启用表范围、P07 连通测试、P08 语义资产、P09 语义表详情 | B0 |
| B2 | `LineageCanvas`、首页结论和待办算法；同批修订 Spec 142 | P01 系统概览 | B1 |
| B3 | 访问治理的配置页 | P22 Agent、P23 Agent 详情、P24 Token 凭据、P25 签发新 Token、P26 角色权限、P27 角色详情、P28 新建 Role、P29 行权限视图、P30 行策略模板、P34 授权摘要 | B1；Agent 页底部小画布依赖 B2 |
| B4 | 业务文档和发布 | P10 业务 Wiki、P11 业务 Skill、P12 指标清单、P13 发布工作台、P14 发布记录 | B1 |
| B5 | 运行观察和审计 | P02 调用监控、P03 使用概况、P04 运维步骤、P31 访问关系图、P32 访问日志、P33 审计对账、P35 MCP 调试台、P36 配置审计 | B0；P32 等 REQ-0220 |
| B6 | 评测、系统设置、系统手册 | P15 评测用例、P16 用例编辑、P17 运行历史、P18 运行详情、P19 趋势监控、P20 现场提问、P21 安全评测候选、P37 品牌外观、P38 登录账户、P39 版本信息、P41 系统手册 | B0 |
| B7 | 试用反馈收口；全站复核。**不含**设为默认和删除旧界面，那两步另行授权 | 全部 | B1 至 B6 |

B3 到 B6 互不依赖，可以并行，但同一文件同一时间只由一个人或一个 AI 改。

B0 已有一份在 `93c28f0` 上试做过的实现（开关、样式、字体、测试），没有提交到本仓库，因为当时还没有开发授权。授权后可直接拿来作为 B0 的起点，仍要按本 Plan 重新验收。

## 每批固定步骤

1. 从最新 `origin/main` 拉短分支，读 Spec §2 至 §5 和本批页面。
2. 先登记设计系统临时决策，再写代码。
3. 新布局写成独立组件，和旧页面共用数据请求、校验、保存逻辑。不复制业务逻辑。
4. 每页先对着目标截图做「有数据」的样子，再补空、加载、错误、无结果、部分。
5. 写测试：算法用单元测试，切换和主要交互用组件测试。旧测试不改断言；确需改时在 PR 里说明原因。
6. 本地跑完全部检查再推送：`npm run test`、`npm run typecheck`、`npm run build`，根目录 `npm run lint:spec-suite`。
7. 做关闭开关的逐像素对比（SC-01），再按元素清单走浏览器，证据写到 `docs/ui-ux-feedback/`。
8. 提草稿 PR，附前后截图和 `Design System Compliance`。不自行合并。

## 交给 AI 的开工指令

授权之后，把下面这段发给任意一个 AI，替换批次号即可：

```text
仓库：Forrest219/project-lucy。任务：实施 WebUI 新界面的批次 <B1>。

先读，按顺序：
1. AGENTS.md，docs/governance/DEVELOPMENT.md
2. docs/specs/lucy-20261222-webui-catalog-redesign-spec.md 的 §0 至 §5，以及 §6 中批次为 <B1> 的页面
3. docs/plans/lucy-20261222-webui-catalog-redesign-plan.md 的「每批固定步骤」
4. 这些页面的目标截图：docs/design/webui-catalog-redesign/target/

动手前确认：Spec 状态行含「开发授权已获得」。没有就停下来告诉我。

边界：
- 只改 webui/src、webui/docs/design-system 和测试。不改 webui/server、接口、导航、路由、页内 Tab。
- 所有新样式只在 data-ui="new" 下生效；关闭开关时页面必须和改动前一样。
- 接口没有的数据不要画，也不要编。和目标截图冲突时，以 Spec 正文为准。
- 遇到 Spec 没写清、或和现有代码冲突的地方，列出来问我，不要自己定。

完成标准：本批页面的元素清单逐条通过；测试、类型检查、构建、lint 全过；提草稿 PR，附前后截图；不要合并。
```

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261222-webui-catalog-redesign-spec.md`
- `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261222-webui-catalog-redesign-plan.md`
- 每批：Spec 的 SC-01、SC-04、SC-05、SC-09 至 SC-12、SC-15。
- B0 加验 SC-02、SC-03；B2 加验 SC-06 至 SC-08、SC-13；B7 加验 SC-14。

## 完成定义

- 元素清单每一条都有浏览器结果，失败的已修好并复验。
- 关闭开关时，全部页面与改动前一致。
- 导航、路由、页内 Tab、接口没有变化。
- 设计系统的临时决策有负责人和期限。
- 测试台套件已建并有跑次记录。

## 风险

| 风险 | 止损 |
|---|---|
| 新旧两套页面同时维护，改一处漏一处 | 业务逻辑只留一份；试用期内旧页面只修缺陷；试用结束必须定去留 |
| 新样式影响旧界面 | 全部规则挂在 `data-ui="new"` 下，并有测试检查；每批做逐像素对比 |
| 首页请求变多、变慢 | 分两批加载；SC-13 设上限；超了就把画布改成点开再加载 |
| 表和角色很多时画布看不清 | 每列超过 8 个就折叠；在 `scale` 档看一次 |
| 首页结论和其他页面说法不一致 | 复用同一个判断函数；SC-07 专门验 |
| 不同 AI 做出来风格走样 | 公共组件在 B0、B1 定死，后面批次只用不改 |
| 和其他在改的功能冲突 | 开工前看 `Audit.tsx`、`RoleDetail.tsx` 等文件有没有在途 PR |

## 浏览器验证

- 路由：/overview、/ops/calls、/admin/usage、/admin/ops-steps、/connections、/connections/enabled-tables、/connections/test、/catalog、/catalog/:conn/:schema/:table、/wiki、/skills、/metrics、/publish/workbench、/publish/history、/eval/cases、/eval/cases/:domain/:caseId、/eval/runs、/eval/runs/:runId、/eval/monitor、/eval/field-questions、/eval/security-candidates、/admin/agents、/admin/agents/:userId、/admin/tokens、/admin/tokens/new、/admin/roles、/admin/roles/:roleId、/admin/roles/new、/admin/row-policies、/admin/row-policy-templates、/admin/access-map、/admin/audit、/admin/audit-reconciliation、/admin/authorization-summary、/admin/mcp-playground、/admin/config-audit、/admin/branding、/admin/accounts、/admin/version、/login、/help
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39、E40、E41、E42、E43、E44、E45、E46、E47、E48、E49、E50、E51、E52、E53、E54、E55、E56、E57、E58、E59、E60、E61、E62、E63、E64、E65、E66、E67、E68、E69、E70、E71、E72、E73、E74、E75、E76、E77、E78、E79、E80、E81、E82、E83、E84、E85、E86、E87、E88、E89、E90、E91、E92、E93、E94、E95、E96、E97、E98、E99、E100、E101、E102、E103、E104、E105、E106、E107、E108、E109、E110、E111、E112、E113、E114、E115、E116、E117、E118、E119、E120、E121、E122、E123、E124、E125、E126、E127、E128、E129、E130、E131、E132、E133、E134、E135、E136、E137、E138、E139、E140、E141、E142、E143、E144、E145、E146、E147、E148、E149、E150、E151、E152、E153、E154、E155、E156、E157、E158、E159、E160、E161、E162、E163、E164、E165、E166、E167、E168、E169、E170、E171、E172、E173、E174、E175、E176、E177、E178、E179、E180、E181、E182、E183、E184、E185、E186、E187、E188、E189、E190、E191、E192、E193、E194、E195、E196、E197、E198、E199、E200、E201、E202、E203、E204、E205、E206、E207、E208、E209、E210、E211、E212、E213、E214、E215、E216、E217、E218、E219、E220、E221、E222、E223、E224、E225、E226、E227、E228、E229、E230、E231、E232、E233、E234、E235、E236、E237、E238、E239、E240、E241、E242、E243、E244、E245、E246、E247、E248、E249、E250、E251、E252、E253、E254、E255、E256、E257、E258、E259、E260、E261、E262、E263、E264、E265、E266、E267、E268、E269、E270、E271、E272、E273、E274、E275、E276、E277、E278、E279、E280、E281、E282、E283、E284、E285、E286、E287、E288、E289
- 证据：未执行
