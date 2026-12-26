# REQ-0175 配置助手 C1a：Wiki 正文 MCP

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0175` |
| 类型 | 需求 |
| 优先级 | P1（建议，不入既有核心分母） |
| 阶段 | S5｜v0.5。Wiki 初始读者、正文与访问分授、恢复和独立问数复验。保留 12 月 25 日 CAW-09 失败及本次复测限制。[集成裁决](../../reviews/2026-12-27-ops-s5-integration.md) |
| 目标版本 | v0.45.0 |
| 授权边界 | 既有正文与访问授权同波交付。[S5 收口记录](../../reviews/2026-12-25-req0175-s5-closure-record.md)保留，2026-12-27 已授权补齐实现并复验。 |

## 来源与目标

正文维护与对象访问授权分别使用 `gov_wiki_content_apply` 和 `gov_wiki_access_apply`。首次读者范围及原业务问题已在隔离镜像复验，限制见集成裁决。

## 期望结果

纯 MCP 完成 Wiki 上传／更新／恢复；Admin 高危发权；问数与 WebUI 主路径保持。

## 关联

- 伞形 [REQ-0182](REQ-0182-ops-full-config-assistant-mcp.md)
- [v0.45.0 发版范围单](../../releases/v0.45.0-scope.md) · 关联 [REQ-0264](REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md)
- [Spec](../../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) · [Plan](../../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md)
- [UAT](../../qa/uat/suites/ops-config-assistant-wiki-content/suite.md)

## 2026-12-17 推迟至 v0.44.0

委托人批准将本条与 `REQ-0264` 一并自 `v0.43.0` 推迟至 `v0.44.0` 发布，按[主干开发规范](../../governance/DEVELOPMENT.md#trunk-and-release)（REQ-0275）维护；Spec 头部仍保持 S0，终稿确权与运行开发授权未发放，UAT 仍为 NOT RUN。

## 2026-12-13 提档至 v0.43.0（历史）

按委托人批准的无头运维 `0.43 / 0.45 / 0.50+` 分期架构切分，本条自 `v0.45.0` 提档至 `v0.43.0`（P0 无头运维先行），直接采用 MCP 总纲 v0.8 规范工具名 `gov_wiki_content_apply`／`gov_wiki_access_apply` 并补齐 `OpsGrant` 精确 Wiki 范围字段合同；Spec 头部仍保持 S0，终稿确权与运行开发授权未发放，UAT 仍为 NOT RUN。

## 2026-12-12 套件优化

按委托人批准纳入[MCP P0／P1套件优化](../../reviews/2026-12-12-mcp-p0-p1-spec-suite-optimization.md)，本次仅修订Spec／Plan并标记v0.45.0计划；Spec头部仍为S0，终稿与运行开发授权不由本次文档授权代替，未执行UAT。原历史记录只说明当时范围。
