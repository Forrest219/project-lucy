# REQ-0170 企业三档角色模型（Admin／Ops／Explorer）

> 路径文件名含历史 `consumer` slug；对外以 Spec **v1.10** 为准。

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0170` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S4｜ |
| 目标版本 | `v0.40.0`（2026-12-06 委托人裁定：同列车非核心，只复测，不挡核心完成） |
| 状态镜像 | S4｜实现已落地，待验收。终稿已确权（v1.10）。**开发授权已获得**（2026-12-04；[授权记录](../../reviews/2026-12-04-req0170-development-authorization.md)）。UAT：**NOT PASS**（同候选 R0／W-A／W-C PASS；AOC-06 PASS WITH GAP；[AOC-17 PASS](../../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc17.md)；**12／18 仍 BLOCKED**——[phase3b](../../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-06-cursor-aoc-phase3b/report.md)：12＝SEED 待具名接受；18＝故障注入复探仍 404／LCR-07B）。≠ 功能合同收口；≠ 可上线。 |
| 版本 | v1.10 |
| 授权边界 | 文档终稿确权（2026-12-03）＋**开发授权已获得**（2026-12-04）。实现已落地，待 Docker／浏览器 UAT；≠ 功能合同收口；≠ 可上线。 |

## 来源与目标

区分两种「角色」：**站点角色**（Admin／Ops／Explorer）与 **授权角色**（给 Agent 的权限包）；**站点档与 Agent 能力分轴**（Explorer 获显式控制面后站点档不变，Agent 可展示为配置助手）。Admin 仅 WebUI、不发专用 MCP Token；**全启用表／等价宽包**与控制面写均属 Admin 高危发权；**过渡期允许**同一 Agent／Token 同时问数与控制面写；**首次控制面写权**（含概念写入）须旧 Token 持久吊销与重签；双钥为远期；数据面 capability 元组集合取并集。

## 期望结果

- 文案与帮助固定「站点角色／授权角色」用语；问数 Agent／配置助手为能力称呼。
- 站点三角：Admin／Ops／Explorer；Explorer 默认数据面，可另获显式控制面且站点档不变。
- Admin：账户治理；控制面写与 全启用表／等价宽包发权；无 `admin_principal_id`。
- Ops：窄／部分表业务授权与日常治理；不可自行签发全启用表宽包或配置写凭据。
- 全启用表：全部业务已启用表，不含平台用量；Platform Explorer／平台探索为兼容旧称；多 Agent；非第四站点角色。
- 统一首次写权转换；SC-20／21；过渡期单钥；双钥远期。

## 边界

- 不设第四站点角色；本阶段不强制双钥／互斥。
- REQ-0161 Wave-1 出口不变；概念写复用其 §5.2 协议（§5.2.1），验收挂概念 Spec SC-23。
- 废止 Admin MCP 专用绑定合同。

## 关联

- [常青需求池](../README.md)
- [Spec v1.10](../../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)
- [Plan](../../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md)
- [UAT](../../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md)
- [架构 v0.9](../../design/design-2026-12-03-permission-and-mcp-grant-architecture.md)
- [v1.10 SYNC-01／02](../../reviews/2026-12-03-req0170-v19-sync-01-02.md)
- [REQ-0161](REQ-0161-lucy-config-control-plane-role.md)

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.5–v1.8 | 2026-12-03 | 见既有行；v1.8＝过渡期单钥 |
| v1.9 | 2026-12-03 | SYNC-01／02：站点／能力分轴；统一写权含概念；SC-20／21。待复核；待开发授权；UAT NOT RUN。 |
| v1.10 | 2026-12-03 | 委托人授权优化并定稿；统一首次判定、补齐出口，SYNC-01–05 文档复核通过；运行开发与新增 UAT 未执行 |
