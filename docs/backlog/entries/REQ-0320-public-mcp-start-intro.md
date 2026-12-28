# REQ-0320：公开 MCP 接入首页（`/start`）

| 字段 | 值 |
| --- | --- |
| 稳定 ID | `REQ-0320` |
| Jira / 追踪号 | 待分配 |
| 类型 | 需求 |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | `S5` |
| 状态 | `S5｜v0.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；ST-R0 + ST-01–ST-10）` |
| 目标版本 | `—` |
| 关联 Spec | [`docs/specs/lucy-20261225-req0320-public-mcp-start-intro-spec.md`](../../specs/lucy-20261225-req0320-public-mcp-start-intro-spec.md) |
| 关联 Plan | [`docs/plans/lucy-20261225-req0320-public-mcp-start-intro-plan.md`](../../plans/lucy-20261225-req0320-public-mcp-start-intro-plan.md) |
| 关联 UAT 套件 | [`UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO`](../../qa/uat/suites/req0320-public-mcp-start-intro/suite.md) · [UAT 报告](../../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../../reviews/2026-12-28-req0326-0320-s5-closure.md) |
| 最后更新 | 2026-12-28 |

## 背景与痛点

普通用户要理解 Lucy、学会把 Agent 接到本实例 MCP，目前只能走登录页、管理端或详尽的系统手册。`/help` 适合按主题深读，不适合作为「先看懂、再配通」的主页面。管理端 Token 页与 `/api/project` 需要会话，未登录用户拿不到本实例 Advertise 地址。

委托人 2026-12-25 确认：做一个独立公开页，深度参考阿里云万网 CLI／MCP 介绍页的版式与阅读节奏，内容与品牌换成 Lucy，成为普通用户理解、了解并学会配置 Lucy MCP 的主页面。详细帮助仍由 `/help` 承担。

## 已确认设计取舍

1. **入口**：免登录公开访问；不进管理端侧栏；本轮不改导航 IA。
2. **地址**：页面展示本实例真实 MCP Advertise 地址，来自新的只读公开接口；Token 只用占位符 `<LUCY_AGENT_TOKEN>`。
3. **范围**：完整介绍结构——首屏、准备与核验、能力概览、边界、场景、安全、Agent 接入、深入阅读。
4. **视觉**：高仿参考页的版式、卡片与代码块节奏；内容与品牌为 Lucy。
5. **实现落点**：WebUI 独立公开路由 `/start`；`/help` 仍是详细手册。

## 非目标

- 不改 MCP 问数行为、工具注册、鉴权协议或 Token 签发。
- 不把详细手册迁出 `/help`，不新建第二套文档站。
- 不改一级分组、二级菜单或页内 Tab。
- 本轮不做移动窄屏专项。
- 入池与本套件落盘不构成终稿确权，也不构成开发授权。

## 治理状态

- **S5｜v0.2 正式 UAT 通过并已收口**。实现已落地于 `main`（`91c3fb6c7` 及 2026-12-28 对齐修复），单测、类型检查、构建与 WebUI 门禁通过。
- **UAT 已通过**：`UAT-SUITE-REQ0320-PUBLIC-MCP-START-INTRO` 的 `ST-R0` 与 `ST-01`–`ST-10` 于 2026-12-28 在隔离 Docker lean 与真实前台 Chrome 跑次通过，含 fallback／invalid 独立对照；见[报告](../../qa/uat/suites/req0320-public-mcp-start-intro/runs/2026-12-28-7a3691e67/report.md)与[复盘](../../reviews/2026-12-28-req0326-0320-s5-closure.md)。
- **范围**：不改 MCP 问数、Token 签发或导航 IA；术语标准 §4.19 与设计系统治理 `/start` 例外已登记。
