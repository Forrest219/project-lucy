# REQ-0176 企业级数据服务可用性指标与故障归因

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念条目 |
| 稳定 ID | `REQ-0176` |
| 类型 | 概念 |
| 优先级 | P1（0.40 架构盘点建议） |
| 阶段 | S1 |
| 目标版本 | — |
| 授权边界 | 候选登记，待立项评审 |

## 背景与方向

2026-12-03，Lucy 0.40 企业级数据服务架构盘点。

现有 `/api/observability` 已提供调用错误率、拒绝率和 P95 阈值。复用该入口、稳定性哨兵、MCP 性能测程及审计链，把日常合法查询失败定位到控制面、Proxy、KTX、源库、策略代次或容量。

- 通过公共 MCP 入口做授权探测，统一业务成功、预期策略拒绝、容量拒绝、超时及结果错误的分类和分母，按连接与工作负载报告成功率和尾延迟。阈值由规模实测与业务承诺确定。
- 在 Docker 注入进程存活但合法问数失败的场景，核对告警、调用关联与真实结果。探测和诊断开销计入基线，避免采集业务内容或凭据。
- P1-78 和 REQ-0171 分别拥有性能基线与故障配对验收，REQ-0136 拥有审计写入及归档。

[现有可观测能力](../../specs/ceo-one-report-sow-product-risk-register.md) · [规模稳定性哨兵](../../qa/uat/scale-baseline.md) · [P1-78](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [REQ-0128](REQ-0128-query-bind-runtime-failure-trace.md) · [REQ-0136](REQ-0136-audit-trace-async-writer-and-tiering.md)

[常青需求池](../README.md)
