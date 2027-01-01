# A1 个人静态 HTML 报告托管 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.9 |
| 日期 / 基线 | 2027-01-01 · 主干基线 7a042b5cb，架构裁定 ADJ-036（历史编号 REQ-0374） |
| 稳定 ID | [REQ-0393](../backlog/entries/REQ-0393-html-snapshot-hosting-mvp.md)（母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)） |
| 状态 | S5｜v0.9 已完成 M1 开发与隔离 Docker `lean` 2C/4Gi UAT（PASS WITH FINDINGS），功能合同已收口（见[跑次](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/runs/2027-01-01-m1-docker-uat.md)与[S5 收口记录](../reviews/2027-01-01-req0393-s5-closure-record.md)） |
| 范围依据 | 静态本人交付与实名分享分开，交互增强另列。见[范围复核](../reviews/2027-01-01-req0373-static-scope-review.md) |
| 授权边界 | 委托人于 2027-01-01 确认 D1～D4 并授权 M1 开发、验证与提 PR；不改导航 IA，不合并/发布。S2 终审见[M1 独立终审](../reviews/2027-01-01-req0393-m1-s2-independent-review.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [应用托管路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-005 · ADJ-019 · ADJ-020 · ADJ-021 · ADJ-022 · ADJ-023 · ADJ-024 · ADJ-025 · ADJ-026 · ADJ-027 · ADJ-028 · ADJ-029 · ADJ-030 · ADJ-031 · ADJ-032 · ADJ-034 · ADJ-035 · ADJ-036 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态模式](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [合规模板](../../webui/docs/design-system/30-pr-compliance-template.md) |

## 产品取舍

- 任务：按 [LUS-005 本人复访](../stories/LUS-005-agent-app-hosting.md#personal)，普通分析师让 Agent 保存个人报告，在 Agent 离线后从书签再次使用。
- 取舍：新建单份模板和固定快照，独立本人登录与确认，不预置同事权限。复用授权与现有登录保护。B1-a、C1 等后续切片见[候选顺序](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)。
- 可验证结果：本人关掉 Agent 后次日可读，转发给乙不可读，停用或撤权后旧链接不能恢复。原有纯问数与本地 HTML 保留。

## 目标

按 [Spec](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) 交付 A1。以 [用例](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/cases.md) 作为逐批验收入口。原 Phase 1a 多人草案和原 SC 对照不作本版证据。

## 开工前置

<a id="lite"></a>
### M1 终审前补证与停止条件

按[静态合同](../design/design-2027-01-01-app-hosting-core-contracts.md#lite)和[范围复核](../reviews/2027-01-01-req0373-static-scope-review.md)复核。原 M0 交互证据转交 [A3 交互增强](../backlog/entries/REQ-0399-interactive-snapshot-reports.md)，保留原失败。以下均须在独立终审前有依据，验证另行授权。

| 责任 | 必备设计依据 | 停止条件 |
|---|---|---|
| 产品与数据 | 业务方认可双期分类任务，许可同版数据可回溯至覆盖、日期、三份回执及独立基准 | 示例代替权威水位，跨组去重、缺批与合法零行无法区分 |
| Agent 与平台 | 干净 Kimi 的获准指导发现设计、仅创作零写与显式托管正反对照，冻结结构、槽位语义、规范化及整包预算 | 设计依赖手填、可调换期间、未知输入未拒绝或无合格正例 |
| 浏览器 | 目标策略下空权限装配、可读判据、10 秒卸载、在线 30 秒、失联 60 秒、恢复首帧与外层可操作 | 仅 load、计时超限、无法主动遮挡或旧内容复现 |
| 身份与治理 | 作者归属、门户互斥、首写、在途屏障、来源撤销及备份外依据，确认清理与恢复责任 | 现权或历史连续性不可证，原问数受损 |
| 独立终审 | 同步主干，核实编号、ADJ-034/035、六项交互评审、台账与门禁。评审落 docs/reviews/ 并回链 | 阻断未清留 S1。S2 后须另获 S3 才开发，产品全链路实测在授权构建后执行 |

### 当前代码差异与责任

| 基线 1d3c45955 | 需要在 A1 解决的事项 |
|---|---|
| webui/server/proxy/identity.ts:109～116、admin/access-config.ts:155～178 | 现有身份和可选 actor 元数据不能证明浏览器本人，须新增独立核验和持久绑定。REQ-0311 §3 是 S2 合同，不能直接复用写权绑定 |
| webui/server/admin/req0161-first-grant.ts:36～55、access-store/wal-joint-rows.ts:675～688 | 统一首写判断，历史凭据先持久撤销，授予与签发分开 |
| webui/server/mcp/tool-registry.ts:38、122～167、378～390、proxy/context-acl.ts:4～17 | 扩展受限工具分类，沿用 data_schema_get、data_query_run 和 Skill 同角色 ACL |
| webui/server/proxy/mcp-proxy.ts:505、560～571、9236～9270 | 默认完整请求上限 1 MiB，特定明细会话不等于通用回执。仅为显式创作取数生成临时受控结果 |
| webui/src/app/App.tsx:590～592、REQ-0304 §5.3 | 角色详情已有，作者入口、本人会话和服务端屏障仍需交付，不等待完整分享服务 |

### 原评审处置

| REQ-0373 就绪度评审 | A1 的处理 | 仍需的证据 |
|---|---|---|
| B1 漏斗 | 母项 S0、A1 S1，套件已登记 | 文档门禁和本项独立终审，原母项评审不得抵用 |
| B2 阶段 0 | 仅按静态 M1 判准入 | 示例验证局部成立，权威与隔离待补 |
| B3 机制 | Spec §1～5 限定本人、单次固定快照及撤权时钟 | 实测可行性，不能由方案推断 |
| B4 接口与资源 | 对齐代理整包上限、角色转换、受控回执与恢复 | 主体归属、模板子集、清理与恢复权威仍待审 |
| B5 画像和依赖 | 依用户画像 §4.4 复核，跨分支提案只作参考 | 逐项核实补偿和交互，运行复验留待授权后 |

### 本轮复核顺序

① 固定本人核对范围、取消及回到原对话的步骤，先验无同意零业务读与零留存，再验读取中取消和提交后重放。② 取得双期来源证据，绑定同一读取版本与逐日完成清单。③ 用相同槽值验证可读性和恢复首帧。④ 按实际发放进程、独立撤销依据及部署版本核对恢复。任一缺证不得开放对应托管路径。见[四项补证复审](../reviews/2027-01-01-req0373-static-s2-recheck.md)。

## 合同到组件的交接

[核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md)是 S1 设计输入。以下责任均待实现，不把协议存在当作运行支持。

| 批次 | 承接与检查点 | 交付依据 |
|---|---|---|
| 1 | 身份与代理核对 ops/ops-grants.ts:641、access-store/wal-joint-rows.ts:349～363 只投影 ops 的现状。两条写入路径复用同一有效集合。核对 webui/config/data-qa-instructions.md:18、59 的降级与零写边界 | §1 绑定与首写矩阵、§2 意图轨迹。无创作资格的普通问数不留副本 |
| 2 | 代理与数据方对接 MCP 查询完成点，模板方提供受限解析与四槽装配 | §2 回执、覆盖与指标，§3 正反例。体积、同版依据和语法可行性待 M0 |
| 3～4 | 控制库与前端对接 App.tsx:748～751、server/auth/guard.ts:131～168 及 server/web-security.ts:6～17、69～76 | §3～4 操作与路由。保留原安全头、管理入口及首写保护 |
| 5～6 | 平台和 QA 对接持久屏障、清理、恢复及 M1 复访 | §6 中断点与资源负载。交给 B1-a 的是只读事实和失效协议，A1 不依赖接收人表 |

## 实施批次与依赖（仅供 S3 后执行）

先写失败对照，再实现最小行为。每批保留首次失败与修复后的证据。开关默认关闭，前批不可单独作为完整交付。

批次 1 核对干净 Kimi 仅接 Lucy MCP 自动发现指导。批次 2 只接受零脚本空资源静态版。六批均属 M1，关闭 B1-a 仍须通过。

| 批次 | 前置 | 变更与验证出口 | 主要 SC |
|---|---|---|---|
| 1 授权与绑定 | S3 | 账号预配、冲突、激活、首写、角色保存、目录、Skill 读取。验证普通写与 WAL、未启用和原只读问数 | 01～04 |
| 2 数据与模板 | 1 | 三回执与血缘、期间推导、样式与标题校验、合格模板与拒绝旧件 | 05、06、11 |
| 3 个人托管 | 2 | 两工具预演、不可变草稿、本人确认和终止。并发与重试不重复生效 | 07、08、15 |
| 4 本人复访 | 3 | 作者会话、隔离页、静态快照、发送屏障、断网和唤醒。跨日复访不依赖 Agent | 09～14 |
| 5 恢复与资源 | 3、4 | 回收队列、备份核权、过载、审计与主路径保护。失权不复活，合法对象仍能使用 | 15～19 |
| 6 完整体验 | 1～5 | 干净客户端自然语言创作到浏览器复访，角色页及个人页全状态复核 | 01～20、E1～E27 |

## M1 验收与 M2 交接

[综合清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)按两份合同分别判定。

1. 以同一版本独立基准复核双期及分类。示例与产品运行分开归档。
2. 批次 2～4 逐值比对获准结果、快照、画面。分享意图停在本人确认，未获批同事不可读。分别记创建到预览、确认到可读与复访耗时。
3. 批次 5～6 交给 [B1-a Plan](lucy-20261231-named-sharing-plan.md) 的是 Spec §4.3 只读依据、失效顺序与拒绝样本。分别测试回执过期、停用、来源收回、备份回退，禁止复用个人会话。B1-a 未就绪可单独判 M1。

## 验收

使用 [fixtures.md](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/fixtures.md) 的 Docker lean，2C/4Gi，复用隔离命名卷，小批量自建对照。按[套件](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/suite.md)先跑 Day-0，再做跨日、故障和资源验证。无补证不改判。按[治理分级](../governance/spec-and-ledger-governance.md)在开工及合入前复核实际差异，触及共享权限热路径、缓存、调度、执行引擎或跨请求放大时执行受影响专项 MIP。普通局部对照不得代替专项。

### 本轮复核与停止条件

按[静态准入复审](../reviews/2027-01-01-req0373-static-s2-gate.md)和 Spec 的验收范围执行。现有路由交互六问通过独立设计评审，准入阻断未清。批次 1 检查仅制作和明确托管的差异。客户端误申用途必须在服务端持久化前拦截。批次 2 只验一次受控读取和原子三回执，模拟失败须无部分引用。批次 4 重演同色文字与未就绪，不能以 load 或模拟 ready 证明可读。本人同意状态已有局部证据，真实接入未验。来源日历、可访问布局与权威恢复尚未闭合，维持 S1。

## 浏览器验证

- 路由：/apps、/apps/:slug、/admin/roles/:roleId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 完成定义

- S2 只冻结合同，运行开发另行授权。S3 后每批完成针对性测试、类型及相关治理检查。触及 UI 执行 `npm --prefix webui run lint:design-system`。
- 正式 UAT 按套件完成 SC-01～20 与 E1～27，留存逐例证据和适用 MIP 实测。未测必做项不收口。测试台通过并有 runs 证据后同步阶段及收口记录。功能合同收口不表示可上线。

## 风险与回退

- 模板无法核准、隔离或计时失败时，阻止新交付并保留本地文件和正常问数。不得下调验收要求换取通过。
- 绑定或凭据转换失败时，保持撤销事实，重新读取权威代次后由 Owner 复核。不得重新启用旧凭据或扩大授权。
- 资源超限或版本回退时先关闭新增和停止交付，保留必要清理、审计及重试处理。旧版本不认识的新字段须拒绝破坏性保存。恢复前对照当前授权、撤销水位和完整性，不能核实的文件保持隔离。
