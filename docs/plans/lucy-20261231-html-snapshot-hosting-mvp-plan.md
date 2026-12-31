# A1 个人交互报告托管 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.2 |
| 日期 / 基线 | 2026-12-31 · origin/main @ 1d3c45955 |
| 稳定 ID | [REQ-0374](../backlog/entries/REQ-0374-html-snapshot-hosting-mvp.md)（母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)） |
| 状态 | S1｜v0.2 草案，A1 仅本人托管，终稿未确权，未获开发授权 |
| 授权边界 | 2026-12-31 委托人确认分拆顺序，仅修订文档。未授权开发、导航调整、PoC、UAT 或发布 |
| 验收 | SC-01～SC-20（定义见配对 [Spec](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md)），测试台套件 `NOT RUN` |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [应用托管路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-005 · ADJ-019 · ADJ-020 · ADJ-021 · ADJ-022 · ADJ-023 · ADJ-024 · ADJ-025 · ADJ-026 · ADJ-027 · ADJ-028 · ADJ-029 · ADJ-030 · ADJ-031 · ADJ-032 · ADJ-034 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态模式](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [合规模板](../../webui/docs/design-system/30-pr-compliance-template.md) |

## 产品取舍

- 任务：按 [LUS-005 本人复访](../stories/LUS-005-agent-app-hosting.md#personal)，普通分析师让 Agent 保存个人报告，在 Agent 离线后从书签再次使用。
- 取舍：新建单份模板和固定快照，独立本人登录与确认，不预置同事权限。复用授权与现有登录保护。B1、C1 等后续切片见[候选顺序](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#windows)。
- 可验证结果：本人关掉 Agent 后次日可读，转发给乙不可读，停用或撤权后旧链接不能恢复。原有纯问数与本地 HTML 保留。

## 目标

按 [Spec](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) 交付 A1。以 [用例](../qa/uat/suites/req0374-html-snapshot-hosting-mvp/cases.md) 作为逐批验收入口。原 Phase 1a 多人草案和原 SC 对照不作本版证据。

## 开工前置

### S2 终审前补证

| 项 | 交付记录及判定 | 当前 |
|---|---|---|
| 业务正例 | 一份许可脱敏的真实 Lucy 批次、无业务数据模板、一区一页一图一表、联动、覆盖与缺批对照。记录 J18 作者与读者对晨会必留动作的确认，区分任务重建与原件授权。本人复访单独验收 | 缺正例及确认 |
| 单域名 PoC | 经另行授权，在目标桌面记录离线 ECharts、GeoJSON、隔离、异常占用与 10 秒卸载、在线撤权、断网 60 秒停显、休眠恢复和外层可操作性。记录失败条件与首个失败，不执行原包 | 未运行 |
| 权威与资源 | 复核专属 Agent 归属、门户互斥、首写分类、回执保留、备份外撤销依据、模板可核验语法和完整请求体积。固定离线版本、许可及限制，验证有实际可用正例 | 候选方案，待裁定 |
| 独立终审 | 同步主干并检查在途编号，核对 ADJ-034 与母蓝图共同可达，文档与台账门禁通过，六项交互评审完成，独立终审阻断清零后结论落 docs/reviews/ 并回链 Spec 和 Plan | 未评 |

只做本轮文档，不用样例冒充运行证据。若单域名无法独立停显，先退回讨论交互能力和隔离环境。S2 后仍须委托人明示 S3 才能开发。合入开发分支前确保母蓝图及 A1 文档已在目标基线，禁止将其他切片提前实施。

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
| B2 阶段 0 | 仅认真实分离式交互正例与桌面隔离实证 | 见上表，八份静态样本不能代替 |
| B3 机制 | Spec §1～5 限定本人、单次固定快照及撤权时钟 | 实测可行性，不能由方案推断 |
| B4 接口与资源 | 对齐代理整包上限、角色转换、受控回执与恢复 | 主体归属、模板子集、清理与恢复权威仍待审 |
| B5 画像和依赖 | 依用户画像 §4.4 复核，跨分支提案只作参考 | 逐项核实补偿和交互，运行复验留待授权后 |

## 实施批次与依赖（仅供 S3 后执行）

先写失败对照，再实现最小行为。每批保留首次失败与修复后的证据。开关默认关闭，前批不可单独作为完整交付。

| 批次 | 前置 | 变更与验证出口 | 主要 SC |
|---|---|---|---|
| 1 授权与绑定 | S3 | 账号预配、冲突、激活、首写、角色保存、目录、Skill 读取。验证普通写与 WAL、未启用和原只读问数 | 01～04 |
| 2 数据与模板 | 1 | 按需回执、血缘、模板与模块预检、资源清单。合法联动与拒绝原包分别留证 | 05、06、11 |
| 3 个人托管 | 2 | 两工具预演、不可变草稿、本人确认和终止。并发与重试不重复生效 | 07、08、15 |
| 4 本人复访 | 3 | 作者会话、隔离页、静态快照、发送屏障、断网和唤醒。跨日复访不依赖 Agent | 09～14 |
| 5 恢复与资源 | 3、4 | 回收队列、备份核权、过载、审计与主路径保护。失权不复活，合法对象仍能使用 | 15～19 |
| 6 完整体验 | 1～5 | 干净客户端自然语言创作到浏览器复访，角色页及个人页全状态复核 | 01～20、E1～E27 |

## 验收

使用 [fixtures.md](../qa/uat/suites/req0374-html-snapshot-hosting-mvp/fixtures.md) 的 Docker lean，2C/4Gi，复用隔离命名卷，小批量自建对照。按[套件](../qa/uat/suites/req0374-html-snapshot-hosting-mvp/suite.md)先跑 Day-0，再做跨日、故障和资源验证。无补证不改判。按[治理分级](../governance/spec-and-ledger-governance.md)在开工及合入前复核实际差异，触及共享权限热路径、缓存、调度、执行引擎或跨请求放大时执行受影响专项 MIP。普通局部对照不得代替专项。

## 浏览器验证

- 路由：新路由：/apps、新路由：/apps/:slug、/admin/roles/:roleId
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
