# REQ-0392 凭据索引与并发配置加载 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | REQ-0392 |
| 台账号 | 无 |
| 目标版本 | v0.46.0 |
| 需求台 | [需求正文](../backlog/entries/REQ-0392-identity-token-index-and-singleflight.md) · P1 非核心工程优化 |
| 状态 | S5｜v1.0 功能合同已收口（[T01–T10 复验通过](../qa/uat/suites/req0392-identity-cache/runs/2027-01-02.md)） |
| 授权边界 | 2027-01-01 已授权直接实施。2027-01-02 批准补合同、先验收再按实修复、独立审查、同步台账和提 PR。未授权合并或发布。 |
| 适用域 | 架构 |
| 对齐依据 | [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 架构对齐 | AUTH-06、AUTH-08 · MCP §6.3 |
| 验收 | [UAT-SUITE-REQ0392-IDENTITY-CACHE](../qa/uat/suites/req0392-identity-cache/suite.md) · T01–T10 |
| 独立终审 | [合同审查、代码复核与收口记录](../reviews/2027-01-02-req0392-review.md) |
| 配对 Spec | [合同](../specs/lucy-20270102-req0392-identity-cache-spec.md) |

## 目标

以现有授权规则为边界，验证索引性能与冷读合并，确保凭据撤权、角色收窄与合法恢复仍然有效。

## 开工前置

核对 2027-01-01 工程授权和 01-02 专项验收授权，确认 main 已含 0389 角色保存修复。使用独立本机测试账号及合成配置。

## 实施步骤与停止条件

1. 冻结 main 与原实现差异，复核身份缓存、配置失效和撤权语义。直接实施的历史保留，不倒签开发前终审。
2. T01–02 复测鉴权成本及并发读取，T04、T07–10 做拒绝、恢复及关联回归，T03、T05–06 用真实 MCP 与独立 SQL。权限热路径关联 mip linked，修复前复用同树 PR 的相关 MIP 实测；修复后重跑受影响合法、拒绝与恢复对照，另核新 PR 的 MIP 作业，另记实际调用计时。
3. 失败先分清环境、夹具和产品原因。产品失败记录 S4.2，按原断言返修复验；缺证保留 S4.1。通过后将报告、独立结论和三台账同批提交，CI 通过后等待合并确认。

## 验收

最低配置 `2C/4Gi`，`lean`。独立 Compose 项目使用 demo 与 customer-stability 配置。仅 T01、T02 放大内存凭据或临时 YAML，不灌大数据卷。每个 Agent 三个凭据。复用同一镜像与夹具结构，独立进程及临时 SQLite 隔离缓存。真实查询使用新建的本地测试凭据，结束删除，Compose down 保留命名卷。

## 完成定义

T01–T10 有逐项实测和失败处置记录，独立复核无遗留阻断，台账与代码及报告可相互追溯。PR 以最终提交的 CI 判定为准，合并另行授权。

## 风险

强读期间普通读需等待同代次磁盘读取，读失败时两者均应拒绝旧配置。协议范围或歧义识别回退、无法恢复查询均阻断收口。规模计时仅用于函数级对照。

## 浏览器验证

不适用：不改变用户可见 WebUI 表面。通过真实 MCP、管理 API 和容器内身份解析核验。
