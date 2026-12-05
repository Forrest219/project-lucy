# Lucy Config 控制面接通层 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Config 控制面接通层 Plan |
| 文档类型 | Plan |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Agent（原稿）、Codex（修订） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0161](../backlog/entries/REQ-0161-lucy-config-control-plane-role.md) 与配对 Spec |
| 适用范围 | 方案 A 开发授权后的实施和验收顺序 |
| 输出位置 | docs/plans/lucy-20261202-lucy-config-control-plane-role-plan.md |

| 字段 | 内容 |
|---|---|
| 状态 | S4｜实现已落地，待验收（v0.4，方案 A）。后端／脚本静态代码与独立 CR（[CR-T3](../reviews/2026-12-05-s4-b1-t3-static-cr.md)）已 PASS；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
| 关联 Spec | [Lucy Config 控制面接通层 Spec](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) |
| 授权边界 | 按[总实施计划](lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，KSXC CLI 分任务开发，Codex 审查与监督。 |
| 验收 | Spec AC1–AC11，[UAT-SUITE-LUCY-CONFIG-ROLE](../qa/uat/suites/lucy-config-control-plane-role/suite.md)，以及 AC11 引用的同候选 MCP 性能跑次。 |

## 目标

在 Docker demo 接通两个既有 MCP 写工具，交付能正确复制和签发凭据的独立配置运维身份，并验证原问数业务可用。

## 开工前置

完成终稿确权、获得委托人开发授权，并按交互治理完成 Q1–Q6 评审。准备独立 Compose 项目和空数据卷、带参考模板但没有同名正式 Role 的测试实例、所有者与运维的登录会话，以及可恢复的额外表／Schema／语义资产。冻结既有问数 Agent 的纯 MCP 结果和恢复方式。AC11 的正式基线作为该用例的跑次前置。

## 实施步骤（开发授权后）

| 步骤 | 实施范围 | 验证 |
|---|---|---|
| 1. 正式 Role 和参考模板 | 在 `webui/server/admin/role-templates.ts` 注册参考模板。在 `examples/docker-demo/project-template/webui/config/access.yaml` 加精确授权的正式 Role 及 `tokens: []` 的 demo Agent。采用现有缺文件初始化和 Token 签发流程。 | AC1、AC2。参考模板和落盘 Role 可编译；两隔离卷凭据独立。 |
| 2. 权限与共同提交 | 将 `webui/server/admin/tokens.ts` 的签发、续期和吊销接入 Agent 和 Role 所用的同项目访问配置发布协调器。Agent 绑定／生命周期与 Role 授权写入都在该窗口重算权限。按 Spec [§5.2](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 覆盖版本核对、通用写权转换谓词（首次吊销重签 vs 已有写权扩权不重复整钥吊销）、持久意图、吊销、ACL、运行确认和终态；恢复围栏覆盖未确认写权与受影响概念调用。复用访问配置待恢复机制，处理期间保留吊销，不报告未确认的签发或授予成功。凭据转换实现／合入须 **G-DOC-B1**。 | AC8。LCR-07A 验两种写入先后顺序，LCR-07B 验部分失败和重启收束，LCR-07 验管理权限及问数 Agent 正向回归，LCR-07C 验概念写→Wave-1 扩权不重复整钥吊销（对照仅概念只读首次加 Wave-1）。 |
| 3. 角色复制 | 在 `webui/src/pages/admin/RoleDetail.tsx`、`RoleList.tsx` 和 `webui/server/admin/roles.ts` 落实两类来源、实际连接、固定工具和资产种类、确认摘要及权限校验。按[新页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)复用现有确认面和 UI 原语。复制写入使用已确认授权，普通编辑要保留正式 Role 的 `allow.ops`。 | AC7、AC9。校验浏览器预览及落盘，在纯 MCP 使用复制 Role 回证，实施时执行 `npm --prefix webui run lint:design-system`。 |
| 4. 问数保护 | 在 `webui/server/ops/ops-ktx-batch.ts` 对启用表／移除 Schema 的预览和写入边界复用现有 ACL 编译口径，判定候选对保留授权的影响并提供可重试说明。按现有策略保持编译失败关闭合同。 | AC4、AC10。验证允许局部收紧、阻断整 Role 失效、调整范围并成交、恢复后回证。 |
| 5. 使用说明 | 在 Docker demo 说明中写明首次签发、宿主挂载、连接精确匹配、两工具可用操作、范围拒绝处理和数据恢复路径。用文档解释正式 Role 与参考模板同名时的入口。 | AC2、AC3、AC7、AC10。复核文档、术语、纯 MCP 操作闭环。 |
| 6. 验收 | 在隔离 Docker demo 完成四种子操作、拒绝边界、Token 生命周期、前台角色复制与既有问数回归，随后关联 P1-78 对照。 | AC1–AC11。保存非敏感证据、浏览器与 API 分列计时，并从 UAT 测试台登记真实跑次。 |

## 验收

按套件执行全部必做用例。先冻结纯 MCP 问数结果，再执行配置变更、回归和恢复。普通读写、权限拒绝、业务终态、文件和审计各按其结果层级判定。记录角色列表进入到关键内容可见、复制进入到授权区可用及确认后成功反馈的墙钟耗时，同窗口相关角色 API 耗时单列。

AC11 用 P1-78 现有 runner 的正式样本档，选定 `SIMPLE_WARM` 与 `DENIAL_NO_QUERY_WARM`，按 Spec §7.1 核对两场景的正确性、绝对线和同键正式基线相对线。可以消费同候选的现成证据，或以既有 `nightly` 触发档配合两次 `--scenario` 和 `--baseline` 定向采集。跑次注明场景和基线指纹。冷态握手、列表和新增配置 Agent 的阶段计时单列为诊断。

## 完成定义

AC1–AC11 都有同候选跑次支撑，浏览器元素编号和原始计时可核对，基线、候选和恢复后的问数结果可追溯。开发台记功能合同层状态，测试台记实际结果。

## 风险与回滚

- **凭据或授权断点**。拆除前由所有者吊销该卷内全部配置运维 Token，核验已有与新会话均拒绝；随后清理测试 Agent 和复制 Role。存在引用时先处理引用，以既有删除流程清理正式 Role。
- **配置数据回滚**。恢复测试语义版本、已移除 Schema 及写前启用表，再用既有业务 Agent 和原 Token 经纯 MCP 核验。若回退应用或模板，还须清理已初始化卷内条目，或仅在专用可丢弃测试项目销毁该卷。操作后核对普通问数 Token 仍可用。
- **用例前置或基线不足**。按 UAT 记具名缺口；存量卷上的历史凭据、开发桩、仅脚本计时和暂存性能跑次均不能替代所需证据。

## 浏览器验证

- 路由：/admin/roles、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10
- 证据：未执行
