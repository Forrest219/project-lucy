# UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER — MCP 工具与多态子动作授权门禁前置一致性

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0200 · [Spec](../../../../specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) · [Plan](../../../../plans/lucy-20261212-mcp-tool-auth-guard-order-consistency-plan.md) |
| 当前判定 | **PASS** · v1.0（2026-12-19 [跑次报告](runs/2026-12-19-tier2-s5-docker-uat/report.md) · [S5 收口记录](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；S5｜功能合同已收口；工具级与多态静态子动作鉴权严格早于参数校验及聚合探针空参裁剪全链路通过；≠ 可上线；≠ 发布取证） |
| 必做面 | MCP · strict · Docker lean |
| 性能 | `mip exempt` · 本套件验证工具与子动作授权门禁前置顺序及零前置泄露，不主张热路径性能 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，准备无工具权角色、部分工具权角色、`action`-only 授权角色（如仅持 `set_canonical` 或仅持 `publish` 探针）、合法兼岗角色及停用身份夹具。
2. **工具级拒绝前置与零副作用证明（SC-01～SC-05）**：对未获工具通道的 query/read_source/知识/ops 代表调用分别传空参、合法参数与哨兵目标，核验先返工具级拒绝且零 lookup/上游/预演/重票获取；对照合法通道缺参仍返 `invalid_arguments`、目标越权按原对象合同拒绝。
3. **多态子动作前置、故障注入与审计归因（SC-06～SC-09）**：验证 `action`-only 授权请求未授子动作且缺必填目标参数时先返权限拒绝、聚合只读探针空参按已授裁剪标 `ungranted_omitted`（已授集为空报 `ops_not_granted`、策略不可读报原可重试权威错误，绝不返回空体）、helper 故障注入时无权调用不触发故障点且合法调用如实暴露可重试故障。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| AGO-01 | SC-01 | 未获工具通道的代表调用（空参/合法参/哨兵目标）均先返回各自既有工具级拒绝，不返参数/对象诊断 |
| AGO-02 | SC-02 | 独立计数与进程观测证明 AGO-01 的目标 lookup、上游、预演/写与重查询容量获取均为零 |
| AGO-03 | SC-03 | `AbsoluteDeny`、未登记工具、全局禁用、停用身份与权威不可用各自保持原原因/载体且零敏感泄露 |
| AGO-04 | SC-04 | 有效工具通道缺必填参数仍返 `invalid_arguments`，补齐参数后纯 MCP 合法成交 |
| AGO-05 | SC-05 | 工具通道合法但目标越权按原对象/行/字段/知识合同拒绝；授权目标返回独立真值 |
| AGO-06 | SC-06 | `action`-only 授权调未授子动作且缺必填目标参数时先返权限拒绝；旧别名 `action` 不可覆盖；聚合探针空参裁剪 |
| AGO-07 | SC-07 | 数据与 ops 分轴、通配规则、合法兼岗与额外获授 Explorer 不误拦；`REQ-0218` 与正常 begin/续查可达 |
| AGO-08 | SC-08 | 目标查询/校验 helper 注入故障时，无工具权调用在前置拦截不触故障点；合法调用暴露真实可重试故障并可恢复 |
| AGO-09 | SC-09 | 同候选记录拒绝与合法对照的真实 MCP 载体、预算租约结算与审计归因（拒绝不扣重票，合法一次计费） |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：仅 HTTP smoke 或单测设计不得记产品 UAT PASS；须保留真实 `/mcp` 报文、调用计数/spy 证明、审计记录与独立真值对照。逐项全过且清理完成才可登记 PASS。
