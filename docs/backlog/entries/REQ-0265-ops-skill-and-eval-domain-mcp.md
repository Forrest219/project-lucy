# REQ-0265 Skill 在线维护与 Eval 质量评测全域 MCP

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0265` |
| 类型 | 需求 |
| 优先级 | P1（`v0.50+` 远期高阶域扩展；不入 0.40 五道闸与 0.43/0.45 核心分母） |
| 阶段 | S1 |
| 目标版本 | v0.50.0 |
| 关联制品 | [Spec](../../specs/lucy-20261213-ops-skill-and-eval-domain-mcp-spec.md) · [Plan](../../plans/lucy-20261213-ops-skill-and-eval-domain-mcp-plan.md) · [MCP 总纲 v0.8](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [OPS 能力地图 v0.3](../../design/design-2026-12-11-ops-agent-read-cud-capability-map.md) |
| 授权边界 | 2026-12-13 委托人批准无头运维 `0.43 / 0.45 / 0.50+` 分期架构切分并授权起草远期 Spec／Plan 套件；本次仅文档落盘，终稿未确权，未获运行代码开发授权，未执行 UAT |

## 来源与背景

在 `v0.43.0` 完成语义 Manifest 与 Wiki 无头运维、`v0.45.0` 完成单一工具注册表（`REQ-0252`）、职责分授（`REQ-0251`）及完整配置助手（`REQ-0176`–`0178`）后，控制面 6 大资产域中 `skill` 仅具计数探针与重载动作、`eval` 仍为 0 工具空白。后端 `webui/server/skills/writer.ts` 与 Eval 执行/监控底座已存在，但尚未暴露为受控 MCP 工具。

## 期望方向

在 `v0.50+` 补齐 `skill` 与 `eval` 两个高阶治理域的纯 MCP 读写与执行能力，形成“维护语义/Wiki/Skill → 触发 Eval 回归 → 观测趋势与漂移”的自动化质量闭环：

1. **Skill 治理写入与校验**：`gov_skill_apply`（封装 `webui/server/skills/writer.ts`，支持 `preview → commit` 创建/更新/删除与静态校验）。
2. **Eval 全域读写与触发**：`obs_eval_get`（Suite/用例/Run 结果只读）、`obs_eval_trend_get`（趋势/Top Failures/漂移分布）、`gov_eval_suite_apply`（用例/Suite 受控写入）、`gov_eval_run_start`（受控触发与取消 Eval Run）。

## 非目标与边界

不提前挤占 `v0.43.0` 与 `v0.45.0` 开发带宽；不包含宿主机特权运维、Admin 站点账户管理或全自动无审核发布；不增删改 WebUI 导航 IA。

## 关联

- [常青需求池](../README.md)
- [v0.50.0 发版范围单](../../releases/v0.50.0-scope.md)
- [MCP 能力体系架构总纲 v0.8](../../design/design-2026-12-11-mcp-capability-architecture-spec.md)
- [OPS 能力地图 v0.3](../../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)
