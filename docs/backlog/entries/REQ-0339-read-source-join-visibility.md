# REQ-0339 读取授权来源时关联定义可见未授权表名

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0339 |
| 类型 | 缺陷 |
| 优先级 | P1（委托人确认，不入核心分母） |
| 阶段 | S4.2｜v1.0 [独立终审通过](../../reviews/2026-12-28-req0339-s2-independent-review.md)，终稿已确权，2026-12-28 获授权并实施，[UAT 返工](../../qa/uat/suites/req0339-read-source-join-visibility/runs/2026-12-28-lean-mcp/report.md)，SC-10 [真实问答未通过](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0349/report.md) |
| 目标版本 | — |
| 合同 | [Spec](../../specs/lucy-20261228-req0339-read-source-join-visibility-spec.md) · [实施计划](../../plans/lucy-20261228-req0339-read-source-join-visibility-plan.md) · [测试套件](../../qa/uat/suites/req0339-read-source-join-visibility/suite.md) |

## 验收复核

[REQ-0340](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0340/report.md)已恢复真值与身份对照，受限验证通过。真实宿主仍有首轮未查询及环比错误，SC-10 继续阻断。后续复验条件见[专项明细](../../qa/uat/suites/req0339-read-source-join-visibility/runs/2026-12-28-lean-mcp/mip.md)。

## 来源与背景

- 任务　[REQ-0338 纯 MCP 验收](../../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/report.md)中，只获订单表权限的身份通过 `data_schema_get` 读取订单表结构。
- 证据　期望未授权表名不可见。目录与直接拒绝响应均未显示退货表名，但成功响应的 `joins[].to` 与 `on` 含 `superstore_returns`。若由快速失败修复引入，换回主干应消失。实测同一角色在主干与候选均可见，见[观测](../../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/observations.json)的 `std-legal` 和 `std-recover`。只证实关联元数据可见，直接读取该表被拒。
- 决定　继续。2026-12-28 委托人确认 P1 独立立项。[三组对照](../../reviews/2026-12-28-req0339-baseline.md)表明改授关联目标只改变目录与直接读取，不改变订单表返回的关联清单。按目标及字段可见性修复成功响应，保留可合法使用的关联。终稿确权后，委托人另授 S3 开发及验收授权。

### 2026-12-28 真实问答复验

[REQ-0348 逐轮归因](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0348/report.md)中，直连 340/340、限权 6/6。取数轮均调用，完整业务实例 7/15，区域口径和多轮关联未通过。保留 S4.2 及原始失败，不跨配置补样。

### REQ-0349 判据修订后复验

[原判与独立复算](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0349/report.md)。v2 直连 340/340，真实问答完整 10/15。保留 SC-01～09 原结论，SC-10 真实问答未通过。限权本轮 5/6，一次缺少来源读取，不能判定该次可见性。 保留 S4.2。
