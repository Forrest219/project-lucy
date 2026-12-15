# REQ-0270 · Hive 原始明细规划通过后的执行失败与分阶段诊断

| 元数据 | 内容 |
|---|---|
| 类型与阶段 | 故障排查 · P1（建议） · S4.1 · 目标 v0.42.3，开发授权已获得 |
| 来源 | 2026-12-14 FDE 报告 `lucy-hive-grain-20261214.md`，Lucy 0.42.0，516be9f8，KTX 0.16.0 |
| 关联 | REQ-0236、REQ-0255、[REQ-0271](REQ-0271-hive-grain-disclosure.md) |

## 证据与界限

TBL-001 的 47827 已识别 governed_overlay，审计 upstream_error，24018 ms，47875 同参恢复。TBL-139 只取 dt、limit 5 的 47861、47876 均失败，后者 44647 ms，追踪号 `trace_7e63f4e9-27df-4597-ae16-a8efb689aac5`。五列 limit 10 的 47870 成功。未改动对照 TBL-016 两次成功。

[固定 limit 5 的现场复测](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-projection/report.md) 中单列同参有成有败。优先定位执行失败。继续补 grain 无法解释该现象。

[读取层](../../../webui/server/proxy/detail-fetch-doris.ts#L9) 的 12 秒定时器、连接或查询错误、租约失效等都可能返回 truncated。[适配器](../../../webui/server/proxy/published-plain-doris-detail.ts#L43) 将路由、编译、视图、读取及列数校验等失败合并，[代理](../../../webui/server/proxy/mcp-proxy.ts#L5903) 返回统一提示。端到端耗时无法证明哪个阶段失败。

## 建议验收

1. 在原因丢失前记录受控枚举，区分规划、上游请求、路由、编译、视图与租约、连接、目录切换、读取、大小限制与列数校验。分列耗时及预期、实际列数。客户端提供能关联审计的请求号，明确查询是否完成。不得记录明细、凭据、敏感 SQL 或原始异常。
2. 同角色、策略、发布代次、分区和负载下交错重复两种投影，分别固定 limit 5 和 10。核对失败阶段，按证据修复并回放。保留 TBL-001 恢复与 TBL-016 对照。
3. 注入各阶段故障，验证不误报成功、不建议改粒度、不绕过权限。故障解除后纯 MCP 原请求返回真实行，保留重复值与 NULL。诊断可用和执行恢复分别验收。

## 2026-12-14 模拟复测

[三表专项证据](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。正常矩阵 270/270，未自然复现现场间歇错误。模拟握手停顿、读取停顿、列数异常、视图失效和断连，均被归为 upstream_failed。结构化 result.data.recovery.traceId 已关联审计 391，错误正文未展示编号。另有内联配置仅聚合可用、文件引用恢复的独立对照，不能据此推断现场原因。

配对文档 · [Spec](../../specs/lucy-20261214-raw-detail-execution-diagnostics-spec.md) · [Plan](../../plans/lucy-20261214-raw-detail-execution-diagnostics-plan.md)
