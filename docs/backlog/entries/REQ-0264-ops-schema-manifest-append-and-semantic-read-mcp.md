# REQ-0264 Schema Manifest 新增表追加与单表语义只读 MCP

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0264` |
| 类型 | 需求 |
| 优先级 | P0（`v0.44.0` 无头运维 MCP 先行闭环；不入 0.40 五道闸历史分母） |
| 阶段 | S1 |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 关联制品 | [Spec](../../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) · [Plan](../../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) · 前序基础 [P1-90 Schema Manifest 表追加](../../specs/lucy-20261125-schema-manifest-table-append-spec.md) · [REQ-0161](REQ-0161-lucy-config-control-plane-role.md) |
| 授权边界 | 2026-12-13 委托人批准起草 Spec／Plan 套件；2026-12-17 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 并按主干开发规范（REQ-0275）维护；本次仅文档同步，终稿未确权，未获运行代码开发授权，未执行 UAT |

## 来源与背景

当前控制面虽已落地 `lucy_ops_source_import`（`REQ-0161`，S5），但该工具为严格 update-only（新表报 `SOURCE_NOT_FOUND`）；`lucy_ops_semantic_inventory` 仅返回文件计数，运维 Agent 无法查看单表 `_schema/*.yaml`、overlay、历史版本或 Diff。后端 `P1-90`（`REQ-030-111`，`webui/server/schema-manifest-append.ts`）已实现 `POST /api/schema-manifests/:conn/:schema/tables` 并达 S5.func，但尚未封装为 MCP 工具，导致运维人员新表纳管与排查口径仍必须回到 WebUI。

## 期望方向

在 `v0.44.0` 直接按 [MCP 总纲 v0.9](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 规范名新增两个控制面工具，与既有 `lucy_ops_source_import` 形成无头语义运维闭环：

1. `gov_schema_manifest_apply`：封装既有 `P1-90` Schema Manifest 单表追加服务（create-only 追加新表、schema 大小写规范化、standalone shadow 告警、受控 `preview → commit` 与幂等提交）。
2. `gov_source_semantic_get`：提供授权连接与表范围内的表语义清单、单表 `_schema/*.yaml`／overlay 只读详情、版本历史与保存前 Diff 查询。

## 非目标与边界

不改造既有 `lucy_ops_source_import` 的 update-only 合同；不包含整批语义发布（留在 `v0.45.0` `REQ-0176`，仍受 L25-16 W-B/G31/D8 门控）；不增删改任何 WebUI 导航或页面交互；不放开跨连接 `*` 通配或绕过 `allow.ops` 精确授权。

## 关联

- [常青需求池](../README.md)
- [v0.44.0 发版范围单](../../releases/v0.44.0-scope.md)
- [MCP 能力体系架构总纲 v0.9](../../design/design-2026-12-11-mcp-capability-architecture-spec.md)
- [OPS 能力地图 v0.4](../../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)
- [REQ-0175 配置助手 C1a：Wiki 正文 MCP](REQ-0175-ops-config-assistant-wiki-content.md)
