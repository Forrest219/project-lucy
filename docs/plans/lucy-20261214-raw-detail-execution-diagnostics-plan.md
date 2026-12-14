# 原始明细执行失败定位与恢复实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0270 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.1](../releases/v0.42.1-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-08 · AUTH-09 · 治理面 §5.1 · 治理面 §5.2 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 授权边界 | 开发授权已获得。Cursor CLI 实施及 UAT，Codex 审查代码和提交。 |
| 验收 | EX-01–EX-05 · [Spec](../specs/lucy-20261214-raw-detail-execution-diagnostics-spec.md) · [需求](../backlog/entries/REQ-0270-hive-detail-execution.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) |

## 目标

从单次失败回执定位首个确定失败阶段，让合法请求在故障解除后按原参数恢复。

## 开工前置

复核[架构版本](../roadmap/lucy-20261212-product-architecture-framework.md)与[裁定](../governance/arch-decisions.md)，核对终稿与本次授权范围。核对[夹具和输入](../qa/uat/suites/hive-detail-recovery/fixtures.md)，锁定镜像、发布代、身份和策略。保留基线失败回执。

## 实施顺序

1. 在 detail-fetch-doris.ts 合并 truncated 之前保留首个原因，覆盖连接、切库、读取及清理竞态。为共享读取器的取全消费者保留现有返回兼容。
2. 在 published-plain-doris-detail.ts、doris-detail-compile.ts 及 mcp-proxy.ts 透传受控结果。与 detail-recovery.ts、访问日志序列化和脱敏白名单联合验证。
3. 分开运行原版、无探针候选和故障环境。将阶段时钟与注入回执对齐。失败先定位修复再重跑，现场未复现保留独立追踪。

## 联合复核

独立调度超时后晚到与失败后重复回调，核对公开终态、受控必填字段及旧记录缺席。

## 验收

先按[用例](../qa/uat/suites/hive-detail-recovery/cases.md)做 Day-0，再跑 EX-01–EX-05 全部子臂。保留首败和重试，覆盖拒绝与同一合法身份恢复。与其他项共享代码时重跑交叉用例。

## 完成定义

自动化与隔离产品实测均有可复核证据，测试台按本项单列，复核跨项影响后再推进阶段。保留历史证据，关闭本次 Compose 项目并保卷。

## 风险与回退

记录过程不得增加外部往返或改变预算。回退扩展字段与提示时保留原诊断 ID、审计强制写和明细拒绝，不改读权限。

## 浏览器验证

不适用：仅验证纯 MCP、受控诊断和协议回包。联合套件的工作台验证由 GR 与 PG 两组负责。
