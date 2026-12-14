# Hive 来源粒度披露与单表声明引导实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0271 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.1](../releases/v0.42.1-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-03 · AUTH-06 · AUTH-09 · 治理面 §2.4 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 授权边界 | 开发授权已获得。Cursor CLI 实施及 UAT，Codex 审查代码和提交。 |
| 验收 | GR-01–GR-04 · [Spec](../specs/lucy-20261214-hive-grain-disclosure-spec.md) · [需求](../backlog/entries/REQ-0271-hive-grain-disclosure.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) |

## 目标

从来源读取、解释到查询区分展示粒度、可信行身份和本次可执行条件，帮助管理员安全补充单表声明。

## 开工前置

复核[架构版本](../roadmap/lucy-20261212-product-architecture-framework.md)与[裁定](../governance/arch-decisions.md)，核对终稿与本次授权范围。核对[夹具和输入](../qa/uat/suites/hive-detail-recovery/fixtures.md)，锁定镜像、发布代、身份和策略。保留基线失败回执。

## 实施顺序

1. 在 source-closure.ts 标定展示来源，复用 detail-grain.ts 的同代解析。先写来源相同但声明出处不同的反例，验证 KTX 下行与 Hive 直连。
2. 对 semantic-assets.ts 的普通校验追加条件式指引，在 PublishWorkbench 显示维护包步骤与风险。复用现有单表导出、暂存和受控发布。
3. 与 REQ-0272 交叉验证隐藏字段、复合键和旧客户端。核对发布前后定义差异并从纯 MCP 重试。

与另一工作台合同共享同一次连续前台录制，按 GR-E1–E9 和 PG-E1–E9 分别索引。覆盖双错误、刷新和权限变化，核对全页动作总数。

## 联合复核

冻结 G1、G2，逐字段核对声明优先级、摘要必填与受限省略条件。

## 验收

先按[用例](../qa/uat/suites/hive-detail-recovery/cases.md)做 Day-0，再跑 GR-01–GR-04 全部子臂。保留首败和重试，覆盖拒绝与同一合法身份恢复。与其他项共享代码时重跑交叉用例。

## 浏览器验证

- 路由：/publish/workbench
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

真实前台记录导航到 primaryReady、操作到可见反馈和 API 耗时，分别留证。运行设计系统检查，逐项复核长文本、防翻译和键盘操作。

## 完成定义

自动化与隔离产品实测均有可复核证据，测试台按本项单列，复核跨项影响后再推进阶段。保留历史证据，关闭本次 Compose 项目并保卷。

## 风险与回退

混用草稿和已发布视图会误导管理员。回退时移除可选摘要与提示，保留原合法声明、维护包入口和全部拒绝保护。
