# 访问关系图按审计证据呈现风险与闲置授权 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 · 2027-01-01 |
| 阶段 | S5 |
| 收口证据 | [第四轮独立复验](../qa/uat/suites/req0400-access-map-evidence/runs/2027-01-01-codex-amev.md#amev-r4) · [代码审查](../reviews/2027-01-01-req0400-delivery.md) · 仅功能合同，跑次时未定版本 |
| 状态 | S5｜开发授权已获得（2027-01-01），功能合同已收口，测试台 PASS |
| 需求 | [REQ-0400](../backlog/entries/REQ-0400-access-map-evidence.md#来源与背景) · P1 · 目标版本 v0.46.0 |
| 台账号 | 无 |
| 独立终审 | [2027-01-01 终审通过，阻断项清零](../reviews/2027-01-01-access-map-decision-review.md) |
| 稳定 ID | REQ-0400 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-01 · AUTH-06 |
| 设计章节 | [颜色](../../webui/docs/design-system/01-foundations-color.md) · [表格](../../webui/docs/design-system/11-components-data-grid.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [治理](../../webui/docs/design-system/99-governance.md) |
| 授权边界 | 2027-01-01 委托人授权 Claude Code 开发、独立复核、验收及本地提交，当次未授权合入 main，当时版本未定 |
| 验收 | [套件](../qa/uat/suites/req0400-access-map-evidence/suite.md) · [用例](../qa/uat/suites/req0400-access-map-evidence/cases.md) · [夹具](../qa/uat/suites/req0400-access-map-evidence/fixtures.md) |
| 对应合同 | [Spec](../specs/lucy-20270101-access-map-evidence-spec.md) |

## 产品取舍

任务：管理员核对历史访问与当前授权的差异。

取舍：沿用访问优先的尺度和只读权限，在现有页面统一证据解释，避免追溯执行授权或重做布局。

可验证结果：同一差异仅在调用时确证下出现危险实线，合法阅读与恢复可达。

## 目标

管理员能从访问关系图判断当前差异是否有调用时越权证据，且不会把缺数读成闲置。

## 开工前置

以下均为未来步骤。先核对最新主干、适用架构、编号与并行改动，若适用基线发生实质变化，先复核差异与验收边界。另获本项开发授权才开工。本机 Docker Compose 最低配置 `2C/4Gi`，`lean` 小批量自建，复用已核验同构种子，真实前台 Chrome 1440×900。

## 实施批次与依赖

| 批次 | 责任与工作 | 退出条件 |
|---|---|---|
| B1 | 设计负责人核对 Spec 187、使用优先、桑基恢复与现行代码，修订颜色、独立 Pattern、README、99 和旧 Spec 现行指针 | 评审确认三层职责，保留历史与链接。旧分支同步时保留主干，排除 8ddb9eaf5，本任务不改该分支 |
| B2 | 前端先用同一数据记录现状，补失败测试，再统一 AccessMapCanvas、Legend、SignalNotes、页面摘要和详情判定。AccessMapTable 只做小时统计与分页回归 | 依赖 B1。组件及真实聚合对照可解释，未确认不画危险线，确证不被降级 |
| B3 | 产品与 QA 可与 B2 并行整理旧证据，按下表复核变更后的覆盖 | 每项有出处、责任人、裁决和去向，影响当前承诺的缺口未清不能进入收口 |
| B4 | QA 在 B2、B3 完成后先用 5–10 分钟复验关键反例，再验完整本套件 | 候选与前测同任务同身份，组件、API、前台结果相符，记录门禁和首败 |

## 历史矩阵处置提案

来源为 [Spec 187 原矩阵](../../webui/docs/187-access-relation-sankey-spec.md#L766) 与 [历史计划](lucy-20261107-lucy-0-30-deferred-acceptance-execution-plan.md#L22)。下表编号仅为旧行号。执行时分别记有效证据、待补验、已替代或批准废止，附 SHA、路径、环境、适用差异与批准记录。未裁定不删原断言。UAT-AMEV 为本套件前缀。

| 旧行 | 拟处理 | 证据或后续动作 |
|---|---|---|
| 01 | 保留层次与计数，更新布局 | 01 核主路径，节点副行查组件证据 |
| 02 | 保留授权守恒 | 对非凭证中间节点做随机配置入出相等测试，独立于像素 |
| 03 | 替代内核宽度 | 01 核无使用与闲置余量 |
| 04 | 替代骨架断言 | 01 旧 token 不改变投影，时间窗变化重算访问，沿用小时明细 D5 |
| 05 | 保留候选排除 | 01 与已确认样本对照 |
| 06 | 保留深链 | 05 浏览器核对 |
| 07 | 保留三类错误 | 04 降级和恢复 |
| 08 | 修订折叠表现 | 05 造 200 节点核实际折叠或截断元数据与提示 |
| 09 | 按小时明细 D11 修订 | 05 核键盘边详情、独立小时明细及摘要 |
| 10 | 强化证据文案 | 02 复核不称越权，确证说明调用当时依据 |
| 11 | 延续已拆出 | 核原记录及术语标准 §4.8，不计产品通过 |
| 12 | 提请替代旧全量命令 | 映射现行门禁及相关页面回归，未批沿用原义 |
| 13 | 保留快照覆盖 | 02、03 核分子分母与未知 |
| 14 | 保留跨模块对账 | 同快照核摘要表集合与多角色授权表并集，分列路径、表、Agent、调用 |

[空图记录](../qa/uat/suites/access-map-sankey-empty/suite.md) 与[桑基恢复](../qa/uat/suites/access-map-sankey-design/suite.md)仅作候选，保留后者 PASS WITH GAP 及 SANKEY-06 缺口。纯历史剩余验证仍归 REQ-030-008，须列责任人与补验入口，不把历史整套重跑设为专项前置，不迁移通过数。

## 浏览器验证

- 路由：/admin/access-map
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 取证与回归

真实前台 Chrome，导航、筛选到可交互与 API 分列。运行访问图相关组件及服务端测试、npm --prefix webui run lint:design-system、术语及导航检查。无导航增改。

## 验收

按 [SC 对照](../specs/lucy-20270101-access-map-evidence-spec.md#验收标准) 逐项执行 UAT-AMEV-01 至 06，在访问关系图核验正常、误判防止与恢复。只阻断本合同，不要求另项先行。无 MCP 协议或执行路径变更，不追加专项 MIP。若范围变化先修订合同。

## 完成定义

六项均有候选版本证据，必测无失败、阻塞或缺测。复核正反例和恢复，跑文档、台账及相关回归。保留首败并关联复验，登记独立跑次和测试台，再同步阶段与需求池，不代替发布判断。

## 风险与回退

若未确认溢出无法由真实聚合产生，区分合成输入与实际路径，记录可达性并退回评审，不伪造现场。若缺少判定字段，停止扩大范围。误判回归时撤回同批展示变更，保留证据，标明旧版风险并重验。

## 修订记录

2027-01-01 v0.1 仅规划。

2027-01-01 v0.2 按主干 551a4ee47 修订，见[终审核对记录](../reviews/2027-01-01-access-map-decision-review.md)。

2027-01-01 v1.0 独立终审通过，明确同表多入边的模拟边界、快照样本隔离及历史套件引用。
