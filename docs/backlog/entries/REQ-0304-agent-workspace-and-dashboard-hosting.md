# REQ-0304：加工空间与看板托管

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0304` |
| 类型 | `需求` |
| 优先级 | `P1`（建议，待裁定） |
| 阶段 | `S2`（以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `—`（待排期） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权** |

> 编号注记（2026-12-22）：原拟 `REQ-0299`；因在途 PR #192（`REQ-0299`／`REQ-0300`）与 PR #191（`REQ-0301`–`REQ-0303`）占用，顺延为 `REQ-0304`，正文内容不变。

## 来源与背景

- 提出日期 / 来源：2026-12-22，BI 中心。
- 现象或痛点：用户用自己的 Agent 从 Lucy 取数后，后续的视图、逻辑和看板都留在本机。看板别人打不开，更新靠手动，数据离开平台后没有权限管理。
- 典型任务：取 4 张基础表，做一个视图，在视图上再加一层逻辑，生成看板，每天自动更新。

## 2026-12-27 决策

S2｜v1.0 终稿已确权，未获开发授权。目标版本待排期，不入既有核心分母。仅授权修订文档。原稿见 [PR #190](https://github.com/Forrest219/project-lucy/pull/190)（历史分支名 `codex/req0299-spec`）。

- Lucy 可独立运行。可选 Workspace 在同一角色获准复制的数据上执行受限 SQL，允许空间内跨源副本关联。禁止业务库原始 SQL 和实时跨连接查询。
- MCP 地址不变。读取可沿用现有凭据，首次获得空间写权需转换凭据或使用独立受限身份。发布资格单独确认。
- Agent 声明组件，平台托管、刷新及分发。名单在预授权内自动通过，超出自动范围须经有权管理员确认，任何人不得突破分发上限。
- 专用运行身份通过 Lucy 统一策略提取数据。创建人离职触发负责人交接。首期使用内置调度器。
- 不提供通用 BI 编辑器、任意脚本托管、生产 ETL、按人动态行过滤或受限行数据复制。不依赖或修改 REQ-0248／0249／0250。

## 与应用托管的分工

[REQ-0373](REQ-0373-agent-app-hosting.md) 已单独确认交互式 HTML 快照的产品方向，限可核准的 Lucy 数据。ECharts 与沙箱内自定义脚本只适用于该路径。[ADJ-019～032、ADJ-034](../../governance/arch-decisions.md) 保留本条 ADJ-006～014 与 SC-23，加工空间和声明式看板都保留，既有入口仍拒绝 HTML 和脚本。共用版本与授权模型不扩大准入范围。见[逐条对照](../../roadmap/lucy-20261230-agent-app-hosting-roadmap.md#contracts)。不改变本条 S2、排期或授权。

## 关联

[Spec](../../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) · [Plan](../../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) · [架构](../../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md) · [手册](../../design/design-2026-12-22-agent-workspace-dev-handbook.md) · [裁定](../../governance/arch-decisions.md) · [UAT](../../qa/uat/suites/agent-workspace-dashboards/suite.md)（NOT RUN） · [需求池](../README.md)
