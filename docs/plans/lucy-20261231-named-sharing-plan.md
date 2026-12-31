# B1-a 实名链接分享与撤回 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.6 |
| 日期 / 基线 | 2027-01-01 · 文档及源码 56da1c1ef，主干治理对照 a6470e2c3，合入前复核同号草案 |
| 稳定 ID | [REQ-0378](../backlog/entries/REQ-0378-named-sharing.md)（母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)） |
| 状态 | S1｜v0.6 草案，B1-a 依赖静态 M1，实名分享独立验收。终稿未确权，未获开发授权 |
| 范围依据 | 静态本人交付与实名分享分开，交互增强另列。见[范围复核](../reviews/2027-01-01-req0373-static-scope-review.md) |
| 授权边界 | 委托人批准继续多方并行验证与评审。仅限设计证据和文档。未确权、未授权开发、导航变更、产品 UAT 或发布。见[静态准入复审](../reviews/2027-01-01-req0373-static-s2-gate.md)及[四项补证复审](../reviews/2027-01-01-req0373-static-s2-recheck.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261231-named-sharing-spec.md) · [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [应用托管路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) · [核心技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · ADJ-005 · ADJ-019 · ADJ-020 · ADJ-021 · ADJ-022 · ADJ-023 · ADJ-024 · ADJ-025 · ADJ-026 · ADJ-027 · ADJ-028 · ADJ-029 · ADJ-030 · ADJ-031 · ADJ-032 · ADJ-034 · ADJ-035 |
| 设计章节 | [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) · [状态模式](../../webui/docs/design-system/16-patterns-states.md) · [新页蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [合规模板](../../webui/docs/design-system/30-pr-compliance-template.md) |

## 产品取舍

- 任务：按 [LUS-005](../stories/LUS-005-agent-app-hosting.md#demo) 让销售负责人无需 Agent 即可使用获批报告。
- 取舍：M2 仅依赖逐人显式批准与撤回，[批量治理](../backlog/entries/REQ-0387-enterprise-sharing-governance.md) 独立入池。保留 A1 个人托管、原问数和本地文件路径。
- 可验证结果：同链接未批不可见、获批可读、撤回即时停发且在读停显，其他获批者仍可用。

## 目标

在 [A1 Plan](lucy-20261231-html-snapshot-hosting-mvp-plan.md) 之上独立交付 B1-a。按[综合清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md)分开记录 Demo、B1-a 和正式发布。B1-a 不改创作工具或查询路径。

<a id="lite"></a>
## M2 交接与停止条件

[清单](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)和[合同](../design/design-2027-01-01-app-hosting-core-contracts.md#lite)限定 M2 演示样本为单收件人 B、固定两期 East 汇总和当期品类、无脚本。两波验证及记录只用于可行性复核，a1～a4 未启动。SQLite 合成模型主实验 64 项、进程重开补充 9 项符合预期，覆盖批准前后、范围缺失、撤回与重登判断。模型以临时会话代替登录，另用浏览器回放与 SQLite 直连联验分别观察。直连撤回后约 19.1 秒停显，仍无法证明产品已接入。

以已通过 M1 的 static_html_v1 报告为输入。重验静态版本、三块血缘、同版摘要和批准代次，无法证明则不受理，A 的合法自用保留。无需 A3。后续产品联验按 [L07～L09](../qa/uat/suites/req0378-named-sharing/cases.md#lite) 依次核对真实三方登录、逐人审批与同链接交付、撤回和在读停止。逐项保留服务端与浏览器独立证据，任一未证不得演示为已实现。完整回归另测 D 不受影响、故障恢复和全部状态。

## 开工前置

| 责任 | S2 前交付与退回条件 | 当前 |
|---|---|---|
| 产品与业务 | 作者、读者复演 R2、R10、R11，明确整份接收范围和来源失权处理。若必须分区，转 B2 | 待补 |
| 身份与治理 | 核对 webui/server/proxy/identity.ts 和 admin/access-config.ts 的主体边界。现有 MCP 身份与管理登录不足以替代查看人。冻结本人核验、撤销代次、上限、审批人独立性及会话策略 | Lite 合成判断可复核，缺真实名册、报告血缘与策略实证 |
| 平台 | 审阅 A1 §4.3 的 active 依据、跨存储版本屏障、在途输出、备份外撤销水位和旧版禁读策略。单域名停显与故障隔离须有获准实证 | 第一轮 A1 对照未通过，Lite 证据见评审，产品分享与撤回未运行 |
| 前端与 QA | 核对 webui/src/app/App.tsx 的角色页及 A1 拟增直达页，复核六问、双会话、失败恢复、双机与在读停显 | 六问已自查，实测待授权 |

在最新主干核对编号、依赖、三台账和门禁。独立终审阻断清零，结论落 docs/reviews/ 并回链两文后方可进入 S2。A1 的身份、快照与失效合同须先冻结，设计终审可先于 M1 实测。开发需本项独立 S3 授权及 M1。REQ-0387 独立确权，不设为前置。

### 本轮复核顺序

先核实名册责任人与历史更正事件，再核整份单策略授权，最后检查 T0、所有输出进程回执与恢复域外记录。单人撤权保留作者与其他合法读者。来源撤销按全血缘处置。无独立名册只关闭分享，不倒挂 M1。见[四项补证复审](../reviews/2027-01-01-req0373-static-s2-recheck.md)。

## 工程承接与依赖

以[共用合同](../design/design-2027-01-01-app-hosting-core-contracts.md)为接口基线，以下均为拟改造项。B1-a 只读 A1 生效记录和血缘，不复制快照、不增加 MCP 写工具。

| 批次 | 现有接点（webui/ 下） | 责任与不可放行条件 |
|---|---|---|
| a1 | server/auth/guard.ts:131～168、server/auth/admins-store.ts、src/app/App.tsx:748～751 | 身份方承接精确路由、查看会话、人员核验和冲突。禁止将查看人提升为管理员 |
| a2 | server/auth/guard.ts 的 requireOwner、现有角色详情 src/app/App.tsx:592 | 治理方对接独立接收策略和 A1 血缘。按报告串行，以人员记录去重计席、按收件 UID 和代次授权。冻结 A 与收件人映射，审批重验并保存 O 的人员映射及资格版本。失去审批权或范围不可证明不放行 |
| a3 | server/web-security.ts:57～76、A1 §4.2～4.3 | 前后端共用可信外层、独立 reader 认证、传输阻断与时钟，核对同链接双身份 |
| a4 | A1 §5 控制库、清理与备份外水位 | 运维复核撤销次序和旧备份，QA 分开保留 B、D、作者及问数对照。缺公共合同证据保持未评 |

## 实施批次与依赖（仅供 S3 后执行）

| 批次 | 依赖与负责人 | 先证失败，再验合法恢复 | 出口 |
|---|---|---|---|
| a1 | M1，身份与平台 | 默认关闭。增加可回退的独立身份、策略与存储，验证双身份不串用、停用与原登录 | SC-01～02 |
| a2 | a1，治理 | 冻结申请、审批、完整性与上限，在并发、换代、超时和撤销时验证零误放行 | SC-03～06 |
| a3 | a2，前后端 | 同链接独立读取、在途屏障、可信外层、取消与分人撤权一起启用。先测无权再测合法 | SC-07～12 |
| a4 | a3，运维与 QA | 中断重启、旧备份、满载、逐项前台复核。与 A1 同构建联验 | SC-13～14、E1～E27，供 M2 引用 |

## 验收

按[夹具](../qa/uat/suites/req0378-named-sharing/fixtures.md)和[套件](../qa/uat/suites/req0378-named-sharing/suite.md)在 Docker lean 2C/4Gi 先验 A1 对照，再逐人申请、批准、双机复访和撤回。综合批次 4 对应 a1～a3，5～6 对应 a4。开发前及合入前按实际改动复判 MIP，触及共享授权热路径、调度、缓存、引擎或跨请求放大须升级专项并同步登记。

### 本轮复核与停止条件

按[静态准入复审](../reviews/2027-01-01-req0373-static-s2-gate.md)和 Spec 的验收范围执行。现有路由交互六问通过独立设计评审，准入阻断未清。a1 核实名册来源和更正。a2 在同一报告锁中处理人员占席、待批和生效转态。a3 对齐每块交付的输出屏障和 T0。a4 按独立最新序号演练撤销缺口，缺依据时冻结。既有 Agent 截断测试与合成时序均不能替代该证明，维持 S1。

## 浏览器验证

- 路由：新路由：/apps、新路由：/apps/:slug、/admin/roles/:roleId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 完成定义

核对全部 14 例及 E1～E27 的拒绝与合法恢复、浏览器和 API 分列计时、MCP、设计系统、术语和审计。按实际跑次更新本项测试台。M2 另做综合判定。功能合同、UAT、上线分别判断。

## 风险与回退

停用 B1-a 先封锁新申请和敏感输出，撤销旧代次、处理在途和在读页面，继续清理。保留 A1 原始授权、审计和撤销记录。旧二进制不识别拒绝水位时禁止挂载旧数据，核权连续后方可重新申请。
