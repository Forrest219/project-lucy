# 完整配置助手 MCP（运维少回管理台）设计

| 元数据 | 内容 |
|---|---|
| 文档名称 | 完整配置助手 MCP 设计 |
| 文档类型 | Design |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 委托人选定路径 C＋分期路径 2；[L25-16](../specs/lucy-20261028-v0p25-lucy-ops-control-plane-spec.md)；[REQ-0161](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md)；[REQ-0170](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；[权限架构 v0.9](design-2026-12-03-permission-and-mcp-grant-architecture.md) |
| 适用范围 | 产品线目标、分期、与在途需求关系；**不构成开发授权** |
| 输出位置 | `docs/design/design-2026-12-03-ops-full-config-assistant-mcp.md` |
| 状态 | **设计已获委托人分段认可（§1–§3，2026-12-03）**。配套 Spec 套件进入评审；**暂不开发**。≠ 终稿确权；≠ 可上线 |

## 1. 目标与边界

**一句话目标**  
运维持 **一条** 已获 Admin 签发的配置助手 MCP Token，即可完成日常核心治理，**默认不回 WebUI**；高危发权（全启用表宽包、`allow.ops` 首次／扩权、账户治理）仍只在 Admin／既有门禁下发生。

**成功标准**

- 纯 MCP 可按波次走完：启用表／语义导入 →（条件具备时）语义发布 → Wiki 正文更新 → 窄授权角色与行策略 → Agent 绑定 → Token 签发／吊销。
- 每波独立 AC／UAT；任一波收口 ≠ 整条完成 ≠ 可上线。
- 与 REQ-0170：过渡期单钥；首次控制面写权须旧 Token 吊销＋重签（完整三组谓词以 [REQ-0161 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准；0170 §3.4 仅等价摘要）。
- 与 REQ-0161：Wave-1 AC1–AC11 **不扩写**；本产品线在接通层之上扩工具包；C3 写权转换消费同一 §5.2.1 谓词。

**非目标（整条也不做）**  
bootstrap／改口令／SMTP／OIDC／品牌／MCP 执行层重载；Infra／K8s；Admin 专用 MCP；本阶段强制双钥。

## 2. 分期（路径 2）与工具包

协议：`preview → commit`、精确 `allow.ops`（工具＋`asset_kinds`＋连接／实例范围）、禁止跨 grant 拼接。

| 波 | 工具 | 备注 |
|---|---|---|
| 已有 W-A | `lucy_ops_connection_tables`、`lucy_ops_source_import` | REQ-0161 |
| **C1a** | **新建** `lucy_ops_wiki_content_apply`；可选同波 `lucy_ops_wiki_access_apply` | 包装 Wiki upload／PUT／restore；正文与 ACL 分授 |
| **C1b** | `lucy_ops_semantic_publish` | 阻塞：L25-11 复审＋G30／G31；D8；**不挡** C1a／C2／C3 |
| **C2** | `lucy_ops_role_apply`、`lucy_ops_row_policy_apply`；（可选）对象 ACL 批量 | 窄包可写；宽包／`allow.ops` 仅 Admin |
| **C3** | `lucy_ops_agent_apply`、`lucy_ops_token_issue` | 控制面／宽包 Token 仅 Admin；首次写权转换沿用定稿协议 |

`lucy_ops_admin_apply` 整条不做。

## 3. 需求台与评审策略

| ID | 角色 |
|---|---|
| REQ-0182 | 伞形：完整配置助手 MCP（无独立开发授权） |
| REQ-0175 | C1a Wiki 正文 |
| REQ-0176 | C1b 语义发布 |
| REQ-0177 | C2 授权面 |
| REQ-0178 | C3 凭证面 |

正交（**非**本伞形子波）：[REQ-0179](../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) MCP initialize Current Identity——问数方身份披露，与配置写面分期无关。

**本轮只做 Spec 套件评审**：草稿区登记＋Program／各波 Spec／Plan／UAT 登记（**未入活跃池主表**）；**禁止改运行代码**，直至某子条终稿确权＋委托人明示开发授权。

**首期评审与建议开发顺序**：先 C1a（不依赖 L25-11）；C1b 登记依赖；随后 C2、C3。REQ-0161／0170 宜先落地接通层与门禁载体。

## 4. 决策记录

| # | 决策 | 日期 |
|---|---|---|
| D1 | 目标档＝完整配置助手（原选项 C） | 2026-12-03 |
| D2 | 落地＝一条产品线分波（原路径 2），非大爆炸、非只扩 0161 出口 | 2026-12-03 |
| D3 | 首波内容＝C1a Wiki；C1b 不挡后续 | 2026-12-03 |
| D4 | 整体先完成 Spec 套件，暂不开发，只做评审 | 2026-12-03 |
