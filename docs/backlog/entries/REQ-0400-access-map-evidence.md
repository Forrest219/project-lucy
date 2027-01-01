# REQ-0400 访问关系图按审计证据呈现风险与闲置授权

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0400 |
| 类型 | 需求 |
| 优先级 | P1 |
| 目标版本 | v0.46.0 · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S5 |
| 授权边界 | 2027-01-01 委托人授权 Claude Code 开发、独立复核、验收及本地提交，当次未授权合入 main，当时版本未定 |

## 来源与背景

- 任务：管理员在访问关系图中对照当前授权和历史问询，决定哪些调用值得复核。2027-01-01 委托人同意 A、B、C 方案，B1–B4 单列专项。
- 证据：d870590c3 的 [后端](../../../webui/server/admin/access-map.ts#L1177)分开计算路径差异和快照结论，[画布](../../../webui/src/components/admin/AccessMapCanvas.tsx#L1013)却允许两者任一触发[图例](../../../webui/src/components/admin/AccessMapLegend.tsx#L43)所称的确凿越权实线。源码可证条件不一致，真实数据可达性、页面影响与频率待证。
- 决定：继续设计。固定当前路径差异只换调用时快照，若真实聚合无法产生未确认溢出，撤回该现场推断，保留防误读合同，先复核证据再扩大修复。

## 任务与依据

依据[愿景](../../governance/vision.md) §1、§5、§6 的可信问数定位，沿用[使用优先](../../specs/lucy-20261105-access-map-usage-first-spec.md)和[桑基图恢复](../../specs/lucy-20261117-access-map-sankey-restoration-spec.md)。给定同一条路径差异，管理员切换图、键盘入口、详情时仅在有确证时看到确凿越权，审计恢复后可继续核查。

## 非目标与边界

保留现有权限、路由、访问优先布局和纯 MCP 主路径。历史 [REQ-030-008](../archive.md) 仍为 S5.defer，仅承接矩阵整理，不改旧判定。B5 独立。

## 关联

[常青池](../README.md) · [Spec](../../specs/lucy-20270101-access-map-evidence-spec.md) · [Plan](../../plans/lucy-20270101-access-map-evidence-plan.md) · [UAT](../../qa/uat/suites/req0400-access-map-evidence/suite.md)
