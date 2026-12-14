# 隐藏字段后仍可发现可见来源信息实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0272 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.1](../releases/v0.42.1-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-03 · AUTH-06 · AUTH-08 · MCP §6.2 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选验收中 |
| 授权边界 | 开发授权已获得。Cursor CLI 实施及 UAT，Codex 审查代码和提交。 |
| 验收 | DS-01–DS-05 · [Spec](../specs/lucy-20261214-visible-source-discovery-spec.md) · [需求](../backlog/entries/REQ-0272-visible-source-discovery.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) |

## 目标

只隐藏一列时，合法用户仍能从来源说明选取其余可见字段并通过纯 MCP 查询。

## 开工前置

复核[架构版本](../roadmap/lucy-20261212-product-architecture-framework.md)与[裁定](../governance/arch-decisions.md)，核对终稿与本次授权范围。核对[夹具和输入](../qa/uat/suites/hive-detail-recovery/fixtures.md)，锁定镜像、发布代、身份和策略。保留基线失败回执。

## 实施顺序

1. 在 field-exposure.ts、field-exposure-discovery.ts 和 mcp-proxy.ts 两条下行路径固定合成失败形状，针对当前提前返回行为建立多载体反例。
2. 抽取共享可见模型，先收紧所有副本，再支持安全 YAML 重建。为来源冲突、资源上限、空列与发送前撤权写负例。
3. 回放隐藏、另一表、原日期、恢复四步，对比目录、初始化、解释及查询。请权限与代理维护者交叉复核。

## 联合复核

在 D1、D2 分别取证传输类型和实际路由，检查分帧、截断、跨请求隔离及直连裁剪。

## 验收

先按[用例](../qa/uat/suites/hive-detail-recovery/cases.md)做 Day-0，再跑 DS-01–DS-05 全部子臂。保留首败和重试，覆盖拒绝与同一合法身份恢复。与其他项共享代码时重跑交叉用例。

## 完成定义

自动化与隔离产品实测均有可复核证据，测试台按本项单列，复核跨项影响后再推进阶段。保留历史证据，关闭本次 Compose 项目并保卷。

## 风险与回退

最大风险是旧副本泄露。回退时对不能证明的形状维持拒绝，不关闭暴露检查。保留已知安全载体和合法查询。

## 浏览器验证

不适用：仅验证纯 MCP、受控诊断和协议回包。联合套件的工作台验证由 GR 与 PG 两组负责。
