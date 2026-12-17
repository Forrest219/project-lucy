# REQ-0175 配置助手 C1a：Wiki 正文 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0175` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S0（同步配对Spec头部；既有草稿阶段不因本次文档优化进阶） |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 授权边界 | 仅 Spec 套件评审；未终稿确权；未获开发授权。本条**未入活跃池主表**（见 backlog「草稿／评审中」）。Batch 3（2026-12-03）登记。 |

## 来源与目标

控制面缺 Wiki 正文写工具；运维上传须回 WebUI。新建 MCP 正文写（`gov_wiki_content_apply`，可选同波 `gov_wiki_access_apply`）。

## 期望结果

纯 MCP 完成 Wiki 上传／更新／恢复；Admin 高危发权；问数与 WebUI 主路径保持。

## 关联

- 伞形 [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [v0.44.0 发版范围单](../../releases/v0.44.0-scope.md) · 同列车配套 [REQ-0264](REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)

## 2026-12-17 推迟至 v0.44.0

委托人批准将本条与 `REQ-0264` 一并自 `v0.43.0` 推迟至 `v0.44.0` 发布，按[主干开发规范](../../governance/DEVELOPMENT.md#trunk-and-release)（REQ-0275）维护；Spec 头部仍保持 S0，终稿确权与运行开发授权未发放，UAT 仍为 NOT RUN。

## 2026-12-13 提档至 v0.43.0（历史）

按委托人批准的无头运维 `0.43 / 0.45 / 0.50+` 分期架构切分，本条自 `v0.45.0` 提档至 `v0.43.0`（P0 无头运维先行），直接采用 MCP 总纲 v0.8 规范工具名 `gov_wiki_content_apply`／`gov_wiki_access_apply` 并补齐 `OpsGrant` 精确 Wiki 范围字段合同；Spec 头部仍保持 S0，终稿确权与运行开发授权未发放，UAT 仍为 NOT RUN。

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
