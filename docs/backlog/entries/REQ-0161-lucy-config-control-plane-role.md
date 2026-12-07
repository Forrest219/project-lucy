# REQ-0161 系统正式 Role `lucy_config`（控制面接通层）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0161` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S5（以配对 Spec 头部为准） |
| 目标版本 | v0.40.0 |
| 授权边界 | 委托人选定方案 A。配对 Spec **v0.5** 已补 [§5.2.1](../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 协议复用边界（TB-D1）：Wave-1 两工具交付范围与通用写权转换谓词分维；三组首次／扩权／恢复预期已写入 Spec 正文；AC1–AC11 及 Wave-1 工具出口不扩。**G-DOC-B1 仍须 TB-D2–D4**（不得仅凭本章节号主张 B1 已关）。运行相关改动已于 2026-12-03 按总实施计划授权；测试台现值见 [UAT INDEX](../../qa/uat/INDEX.md)，2026-12-07 收口见 [收口记录](../../reviews/2026-12-07-req0161-s5-closure-record.md)。 |

## 来源与目标

委托人 2026-12-02 确认通过 MCP 做配置运维，并要求独立管理角色。Wave-1 接通已实现的 `lucy_ops_connection_tables` 和 `lucy_ops_source_import`，包括设置启用表、移除 Schema、导入语义和恢复指定历史版本。使用精确连接和对应资产种类的 `allow.ops`。配置运维、业务问数、Lucy 运维数据面、运维问数及 WebUI 登录身份各自沿用独立授权。

## 期望结果

- 全新 Docker demo 卷提供正式 Role `lucy_config` 及未签发 Token 的 `demo_config`。所有者复用现有入口按实例签发、续期和吊销。运维管理普通问数 Token 的既有路径继续可用。
- Token、Agent 绑定和 Role 授权共用同一提交窗口。按 Spec §5.2.1：无写权／仅概念只读→任一有效控制面写时，旧 Token 须已持久吊销并重签；已有有效写权的双向扩权（概念写↔Wave-1）只做所有者复核，不重复整钥吊销。并发冲突可重读后重试，已吊销的 Token 始终失效；未确认写权与受影响概念调用同一恢复围栏。
- 所有者可以从正式 Role 或参考模板进入现有复制表单，选择实际连接并审阅范围，保存后经独立 Agent 在纯 MCP 核对可见性和授权调用。运维可读并受服务端写门禁约束。
- 两项工具在授权连接具备可核对的提交效果和审计。既有问数 Agent 用原 Token，经纯 MCP 验证保留范围在写前、写后和恢复后持续可用，显式停用的范围可按合同恢复。验收覆盖浏览器、Admin API、纯 MCP，性能门禁复用 P1-78 两个指定场景及其正式基线。

## 边界

Wave-1 聚焦配置接通。存量和客户自动补种、额外工具、索引发布、Live Report 发布／查看／刷新、通用授权编辑器和新增不可删除保护集外。保持现有导航和 KTX 边界。运行相关改动已于 2026-12-03 授权，按总实施计划推进。

## 关联

- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md)
- [Plan](../../plans/lucy-20261202-lucy-config-control-plane-role-plan.md)
- [UAT-SUITE-LUCY-CONFIG-ROLE](../../qa/uat/suites/lucy-config-control-plane-role/suite.md) · [测试台](../../qa/uat/INDEX.md)
- [能力差距定稿 v1.2](../../../inbox/20261202-0215-lucy-ops-mcp-capability-gap.md)
