# REQ-0170 企业三档角色模型（Admin／Ops／Explorer）

> 路径文件名含历史 `consumer` slug；对外以 Spec v1.8 为准。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0170` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S2（v1.8，以配对 Spec 头部为准） |
| 目标版本 | — |
| 状态镜像 | S2｜终稿已确权（v1.8，2026-12-03，委托人确认过渡期单钥；双钥远期；承接 v1.6 宽包 Admin 发权）。待开发授权。UAT：NOT RUN。 |
| 版本 | v1.8 |
| 授权边界 | 委托人确认 v1.8：过渡期全系统单钥；运维单 Token 问数＋常用配置；双钥远期；保留 v1.6 宽包 Admin 发权。只改文档与台账镜像，禁止运行代码与 commit／push。**定稿 ≠ 开发授权**。 |

## 来源与目标

区分两种「角色」：**站点角色**（Admin／Ops／Explorer）与 **授权角色**（给 Agent 的权限包）。Admin 仅 WebUI、不发专用 MCP Token；**Platform Explorer／等价全启用表宽包**与 `allow.ops` 均属 Admin 高危发权；数据团队常见兼岗允许**同一人**持问数 Agent 与配置助手 Agent（两把钥匙），**过渡期允许**同一 Agent／Token 同时问数与常用配置；双钥为远期；数据面 capability 元组集合取并集；存量拆分后原问数主路径须可达。

## 期望结果

- 文案与帮助固定「站点角色／授权角色」用语，禁止裸称「角色」造成混淆。
- 站点三角：Admin／Ops／Explorer（Consumer 弃用别名；Explorer≠Tableau 创作能力）。
- Admin：账户治理；`allow.ops` 与 Platform Explorer／等价宽包发权；无 `admin_principal_id`／Admin 专用 Bearer。
- Ops：窄／部分表业务授权与日常治理；不可自行签发全启用表宽包或配置写凭据。
- Platform Explorer：宽只读已启用表；多 Agent；非第四站点角色、非 Admin；须 Admin 显式授予。
- 人可兼岗、Agent 不可混钥；capability 元组并集；互斥与存量迁移合同同 v1.5。
- 七路由交互合同与分波出口同 v1.5，SC-06／AOC-05 含宽包门禁与双 Agent 兼岗对照。

## 边界

- 不设第四站点角色；全启用表宽包有 Admin 硬门禁；窄／部分表仍可由 Ops 管理；本阶段不强制双钥／互斥。
- REQ-0161 §4／§5 仍独立；AOC-06 不替代其独立 AC。
- 拒绝无业务写入／成功变更审计，可有拒绝／访问审计；siteRole 只接受已校验枚举。
- 废止 Admin MCP 专用绑定合同。

## 关联

- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)
- [Plan](../../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md)
- [UAT](../../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md)
- [v1.5 独立审阅](../../reviews/2026-12-03-req0170-v15-independent-review.md)
- [v1.6 决策](../../reviews/2026-12-03-req0170-v16-wide-grant-and-dual-hat.md)
- [v1.7 决策](../../reviews/2026-12-03-req0170-v17-ops-dual-mcp.md)
- [v1.8 决策](../../reviews/2026-12-03-req0170-v18-single-key-interim.md)
- [REQ-0161](REQ-0161-lucy-config-control-plane-role.md)

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.5 | 2026-12-03 | 闭合 v1.4 Codex 终审 B1–B5／N1–N3；同步 Spec／Plan／Suite 与台账镜像。S2；待开发授权；UAT NOT RUN。 |
| v1.6 | 2026-12-03 | 宽包 Admin 发权；人可兼岗、单 Agent 禁混钥。S2；待开发授权；UAT NOT RUN。 |
| v1.7 | 2026-12-03 | 运维双 MCP 正式交付（SC-19／AOC-16）。S2；待开发授权；UAT NOT RUN。 |
| v1.8 | 2026-12-03 | 过渡期单钥；双钥远期。S2；待开发授权；UAT NOT RUN。 |
