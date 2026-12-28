# REQ-0339 读取授权来源时关联定义可见未授权表名

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0339 |
| 类型 | 缺陷 |
| 优先级 | P1（建议，待研判，不入核心分母） |
| 阶段 | S0｜验证记录，未立 Spec，未获开发授权 |

## 来源与背景

- 任务　[REQ-0338 纯 MCP 验收](../../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/report.md)中，只获订单表权限的身份通过 `data_schema_get` 读取订单表结构。
- 证据　期望未授权表名不可见。目录与直接拒绝响应均未显示退货表名，但成功响应的 `joins[].to` 与 `on` 含 `superstore_returns`。若由快速失败修复引入，换回主干应消失。实测同一角色在主干与候选均可见，见[观测](../../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/observations.json)的 `std-legal` 和 `std-recover`。只证实关联元数据可见，直接读取该表被拒。
- 决定　继续。独立研判关联元数据可见边界及合法关联使用需求。后续以仅授权订单表与同时授权关联表两种身份对照，分别验收隐藏与合法保留。本次仅登记。
