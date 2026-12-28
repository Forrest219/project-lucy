# UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO` |
| 关联需求 | `REQ-0320` |
| 目标版本 | 待排期 |
| 当前状态 | `PASS`（S5｜v0.2 功能合同已收口；2026-12-28 候选 7a3691e67；`ST-R0` + `ST-01`–`ST-10`） |
| 关联 Spec | [`lucy-20261225-req0320-public-mcp-start-intro-spec.md`](../../../../specs/lucy-20261225-req0320-public-mcp-start-intro-spec.md) |
| 关联 Plan | [`lucy-20261225-req0320-public-mcp-start-intro-plan.md`](../../../../plans/lucy-20261225-req0320-public-mcp-start-intro-plan.md) |
| 用例清单 | [`cases.md`](cases.md) |
| 测试夹具 | [`fixtures.md`](fixtures.md) |
| 最后更新 | 2026-12-28 |

[2026-12-28 正式 UAT 报告](runs/2026-12-28-7a3691e67/report.md) · [S5 收口复盘](../../../../reviews/2026-12-28-req0326-0320-s5-closure.md)

## 覆盖范围

以 Spec SC-01–SC-12 为判据。验证免登录打开 `/start`、公开只读接口、本实例 Advertise 地址、占位符配置复制、失败降级、深入阅读链接，以及 `/help`、登录页与纯 MCP 主路径仍可用。验收面为真实前台浏览器与公开 API。本条不改变问询执行行为，MIP 免独立专项。

## 准入与退出条件

- 当前为 S5。实现已交付，2026-12-28 正式 UAT 已通过并收口。
- 退出须 `ST-R0` 与 `ST-01`–`ST-10` 全部通过，Spec 元素清单由真实前台证据覆盖，浏览器墙钟与 API 耗时分列。失败、未执行或缺证不得记 PASS。
- 证据只保存脱敏结果。禁止归档真实 Token、Cookie、口令或未清洗网络记录。结果回填 INDEX 与勾连表。本套件收口不表示可上线。
