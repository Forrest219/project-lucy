# REQ-0376 MCP 当前身份与权限自查（self_identity_get）

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0376 |
| 类型 | 需求 |
| 优先级 | P1，0.46-MCP 非核心跟踪，不入核心分母 |
| 阶段 | S5｜功能合同已收口，UAT PASS WITH GAP（DI-11 Agent 旅程排序短名为存量，转 REQ-0388） · [独立终审](../../reviews/2026-12-31-req0376-s2-independent-review.md) · [收口记录](../../reviews/2027-01-01-req0376-s5-closure-record.md) |
| 目标版本 | v0.46.0 |
| 授权边界 | 2026-12-31 委托人批准 v1.1 定稿并明示授予 S3 开发授权（与 REQ-0179 同期实施并推进至 S5 收口）；2027-01-01 功能合同收口，未授权发布。 |

## 来源与背景

- 任务：2026-12-31 委托人提出，只有 MCP 入口的问数方要自行核对“我是谁、有什么角色、能查什么、何时创建、当前用哪枚 Token、何时失效”，并把可分享的依据交给运维。
- 证据：[REQ-0179 现场反馈](REQ-0179-mcp-initialize-current-identity.md#来源与背景)记录了身份核对依赖运维。即使按[握手合同 §2](../../specs/lucy-20261203-mcp-initialize-current-identity-spec.md)交付，角色也只是连接时信息，凭据与实时复核明确不在出口。[目录与结构工具](../../../webui/server/mcp/tool-registry.ts)只能核对获准对象，不能区分同一 Agent 的两枚凭据。此为合同与源码对照，未实测客户实例，沟通次数待测。
- 决定：继续。给定同一 Agent 的两枚不同到期凭据，问同一句“我现在用哪一枚、还能查什么”，应能分别核对签发和到期信息，并在权限调整后读到新结果。若既有普通 MCP 入口可独立完成同一对照，停止新增重复工具。

## 命名裁定

2026-12-31 委托人批准使用 `self`。[ADJ-033](../../governance/arch-decisions.md) 与 [MCP 总纲](../../design/design-2026-12-11-mcp-capability-architecture-spec.md#self-service)确认主体自助服务域。首期仅 `self_identity_get`，当前凭据决定查询主体。旧草案名未发布，不注册别名。按既有工具授权机制显式授予，旧配置不自动新增。核对凭据名称、签发与到期信息，消费侧不披露密钥或核对片段；首期不改核心 WAL 表结构，Agent 创建时间如实标明未记录。

## 任务与依据

延伸 [LUS-001 步骤 01、05 与 V3](../../stories/LUS-001-query-to-daily-analysis.md)。分析师换客户端时先确认身份与当前范围，再问获准的华东收款，减少一次请管理员代查凭据的往返。示例为设计对照，未主张已节省时间。依据 [愿景](../../governance/vision.md) §1、§5、§6 和[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)。

## 期望方向与边界

只读本人，按本次认证匹配 Agent 和当前凭据。给出授权摘要、安全核对信息及继续发现目录的途径。无权对象不列举，未知不报零，过期不返回身份。无站点账号也能自查，正常问数不增加必经调用。不回显密钥，不管理凭据，不授予数据权限。[REQ-0279](REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md)保留逐查询归因，[REQ-0311](REQ-0311-user-self-service-portal.md)的个人门户继续顺延。

## 关联

[需求池](../README.md#neutral-046) · [范围勘误](../README.md#非核心范围勘误) · [原范围单](../../releases/v0.46.0-scope.md) · [握手验收](../../qa/uat/suites/mcp-initialize-current-identity/suite.md)

[Spec](../../specs/lucy-20261231-self-identity-spec.md) · [Plan](../../plans/lucy-20261231-self-identity-plan.md) · [UAT](../../qa/uat/suites/self-identity/suite.md) · [首轮 BLOCKED](../../qa/uat/suites/self-identity/runs/2026-12-31-codex-di.md) · [2027-01-01 受影响场景复验](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376.md)

2027-01-01 [DI-11 同题正反序复验](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376-attribution.md)保留旅程失败。主干也产生相同排序参数错误，另记 [REQ-0388](REQ-0388-region-followup-aggregate-sort-key.md) 跟进。尚无证据将其归为本条新增的产品缺陷。反序 MCP P95 增量越线另留本条核查，同步补查首条查询的授权与执行分段。

2027-01-01 [受控负载复验](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376-controlled.md)已关联原反序及受控四窗的服务端分段。原反序首结果 P95 样本的 296.21 ms 差值中，上游往返差 201 ms，ACL 差 1 ms。受控正序、反序分别增加 86.14%、20.41%，均触发 D8。保留性能与 Agent 旅程两项判定，排序短名由 REQ-0388 独立跟进。

2027-01-01 [三版配对 60 轮与存量归因](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376-paired60.md)：B−C 首结果 P95 −2.1%、旅程 +5.7%，均未越 D8，前序越线未复现。Agent 旅程工具错误三版同输入同拒绝，转 REQ-0388。功能合同收口，不表示可上线。
