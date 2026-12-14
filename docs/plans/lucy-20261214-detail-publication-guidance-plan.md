# 明细查询的发布状态与恢复指引实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0212 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.1](../releases/v0.42.1-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-06 · AUTH-09 · 治理面 §2.4 · 治理面 §5.3 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 授权边界 | 开发授权已获得。Cursor CLI 实施及 UAT，Codex 审查代码和提交。 |
| 验收 | PG-01–PG-05 · [Spec](../specs/lucy-20261214-detail-publication-guidance-spec.md) · [需求](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) |

## 目标

把首次缺证明、相关发布进行中、终态仍失效和已恢复分开指引。保留合法查询和原有保护。

## 开工前置

复核[架构版本](../roadmap/lucy-20261212-product-architecture-framework.md)与[裁定](../governance/arch-decisions.md)，核对终稿与本次授权范围。核对[夹具和输入](../qa/uat/suites/hive-detail-recovery/fixtures.md)，锁定镜像、发布代、身份和策略。保留基线失败回执。

## 实施顺序

1. 盘点 publish-authority 的 API、工作台和运维消费者，冻结旧版回包样本。复用现有协调器和权威读取，编写状态表及跨代竞态测试。
2. 在 index.ts、detail-recovery.ts 和 PublishWorkbench 接入共享只读判定。先验证未知动作与旧客户端，再切换提示，保持原写入准入。
3. 在隔离环境执行首次同步、单表重建与终态故障。记录写入次数、进度、批次关联和原查询结果。联测 REQ-0271。

与另一工作台合同共享同一次连续前台录制，按 GR-E1–E9 和 PG-E1–E9 分别索引。覆盖双错误、刷新和权限变化，核对全页动作总数。

## 联合复核

按 PG-05 核对旧客户端省略动作时的解析和写次数，同次录制关联 GR-03。

## 验收

先按[用例](../qa/uat/suites/hive-detail-recovery/cases.md)做 Day-0，再跑 PG-01–PG-05 全部子臂。保留首败和重试，覆盖拒绝与同一合法身份恢复。与其他项共享代码时重跑交叉用例。

## 浏览器验证

- 路由：/publish/workbench
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

真实前台记录导航到 primaryReady、操作到可见反馈和 API 耗时，分别留证。运行设计系统检查，逐项复核长文本、防翻译和键盘操作。

## 完成定义

自动化与隔离产品实测均有可复核证据，测试台按本项单列，复核跨项影响后再推进阶段。保留历史证据，关闭本次 Compose 项目并保卷。

## 风险与回退

防止把无关发布当成等待理由。回退新动作时降为保守的状态核验提示，不自动同步，不修改权威结论。
