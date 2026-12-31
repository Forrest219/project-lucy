# REQ-0377：语义查询 SQL 编译与独立授权

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0377` |
| 类型 | 需求 |
| 优先级 | P1（0.46-MCP 非核心） |
| 阶段 | S5 |
| 目标版本 | [v0.46.0 非核心](../README.md#req0377-scope) |
| 授权边界 | 2026-12-31 批准 v0.46.0 非核心归属，[v1.1 独立复审通过，恢复 S2](../../reviews/2026-12-31-req0377-reassessment.md)，同日委托人授权使用 Claude Code 推进至 S5 与提交；已完成隔离 Docker 2C/4Gi 全真 UAT（PASS WITH GAP）并收口（[S5 收口记录](../../reviews/2026-12-31-req0377-s5-closure-record.md)）。 |

## 来源与背景

- 任务：2026-12-31 客户聊天记录（11:42、13:36）要求业务系统提交语义查询，由 Lucy 只返回 SQL 和 `executed: false`，省略 `rows`，业务系统自行调用引擎。
- 证据：MJ 历史环境记录确认 SelectDB Doris 2.0.14，典型用户 hezhou 相关日志含单表等值求和与分组区间查询。仅有历史执行路径，无法独立只授编译权。[样例、证据边界与统计](../../reviews/2026-12-31-req0377-reassessment.md#mj-evidence)。
- 决定：继续独立授权设计。使用 MJ 历史拓扑和典型任务校验差距。开发前须确认外部执行会话的引擎、目录、模式、最小业务输入和可接受结果。缺失保留为 S3 前置，禁止将相似任务认定为客户验收。

## 任务与依据

业务系统通过消费侧 MCP 复用已发布语义定义，在自己的引擎执行。依据[愿景 §1、§5、§6](../../governance/vision.md)、[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)与 [MCP 总纲 §6.2、§6.5](../../design/design-2026-12-11-mcp-capability-architecture-spec.md)。

1. 由有权管理角色的人员为 Explorer 侧业务 Agent 配置既有 Role，限制到授权连接、来源、字段和行范围。沿用现有工具与数据权限，不新增 Agent 类型或固定角色。
2. Data Plane 新增 `data_query_compile`。编译与执行可分别授予、同时授予或均不授予。保留 `data_query_run` 现有行为。诊断、编译和执行的授权与结果不同，单纯增加返回视图无法表达独立授权。
3. 采用规范工具名与 snake_case 入参，复用受控语义查询结构，不接收原生 SQL 或执行开关。按当前权限和语义版本动态编译，适用 MCP Tool，无需静态 Resource、写入确认或运维探针。
4. 按委托人最新裁定，首期以 MJ 为主，覆盖 SelectDB Doris 原生、hive 与 hive_jd 两个外部 Catalog，保留 MySQL 8.4 对照。补齐日期区间、双部署屏障和独立验收后估 18～27 人日，容量待核。

## 期望方向与核心验收样例（未执行）

| 场景 | 可观察结果 |
|---|---|
| 仅编译 | 纯 MCP 对授权订单按地区汇总金额。返回目标方言可执行 SQL、方言与 `executed: false`，无 `rows`、样例或业务结果。审计与引擎侧记录均证实 Lucy 未提交业务查询。 |
| 口径一致 | 在隔离夹具上由外部测试调用方另行执行 SQL，与相同数据范围、语义版本下正常查询对照，验证行策略、过滤、聚合与限制。 |
| 无权取数 | 按 Agent 多角色合并后的有效权限核验。仅编译身份不能通过查询、明细、模板、旧别名或其他已开通入口取得数据。必要的语义发现不含样例和真实值。通配或叠加角色授予取数权时不得宣称仅编译。 |
| 权限组合 | 仅查询身份可正常问数、不可调用编译工具。双授予可分别调用，均未授予则两者均拒绝。核对工具发现与直接调用，覆盖撤权、通配授权及 Hive 诊断既有 SQL 披露。 |
| 拒绝路径 | 越权字段、无法落实行策略、方言不支持或编译失败时拒绝交付 SQL，不回退执行。 |

## 非目标与边界

不承诺控制 SQL 交付后在外部引擎的修改、重放或撤权。调用方负责外部身份、执行授权与审计。本次不扩展 HTTP Data API，不改变普通问数已有 SQL 返回合同。

## 关联

[常青需求池](../README.md) · [REQ-0198 语义 Data API](REQ-0198-governed-semantic-data-api.md) · [REQ-0252 工具注册与兼容](REQ-0252-mcp-tool-registry-and-compatibility.md)。[Spec](../../specs/lucy-20261231-query-compile-spec.md) · [Plan](../../plans/lucy-20261231-query-compile-plan.md) · [UAT](../../qa/uat/suites/query-compile/suite.md) · [S5 收口](../../reviews/2026-12-31-req0377-s5-closure-record.md)，v1.1，UAT PASS WITH GAP。
