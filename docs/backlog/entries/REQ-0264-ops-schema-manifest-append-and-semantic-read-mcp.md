# REQ-0264 Schema Manifest 新增表追加与单表语义只读 MCP

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0264` |
| 类型 | 需求 |
| 优先级 | P0（`v0.44.0` 无头运维 MCP 先行闭环；不入 0.40 五道闸历史分母） |
| 阶段 | S2 |
| 目标版本 | v0.44.0（2026-12-17 委托人批准自 v0.43.0 推迟至 v0.44.0） |
| 关联制品 | [Spec v1.0](../../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) · [Plan v1.0](../../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) · [UAT 套件](../../qa/uat/suites/ops-schema-manifest-mcp/suite.md)（NOT RUN） · [R1](../../reviews/2026-12-18-req0264-spec-suite-review.md) · [R2 S2](../../reviews/2026-12-18-req0264-s2-adversarial-review.md) · [R3 复审](../../reviews/2026-12-19-req0264-s2-reverification-r3.md) · [S2 终稿确权](../../reviews/2026-12-19-req0264-s2-final-confirmation.md) · 前序基础 [P1-90 Schema Manifest 表追加](../../specs/lucy-20261125-schema-manifest-table-append-spec.md) · [REQ-0161](REQ-0161-lucy-config-control-plane-role.md) |
| 授权边界 | 2026-12-13 委托人批准起草 Spec／Plan 套件；2026-12-17 委托人批准自 `v0.43.0` 推迟至 `v0.44.0` 并按主干开发规范（REQ-0275）维护；2026-12-19 经三轮评审闭环后，委托人正式确权推进至 **S2（v1.0）**；**未获 S3 运行代码开发授权，未执行 UAT** |

## 来源与背景

当前控制面虽已落地 `lucy_ops_source_import`（`REQ-0161`，S5），但该工具为严格 update-only（新表报 `SOURCE_NOT_FOUND`）；`lucy_ops_semantic_inventory` 仅返回文件计数，运维 Agent 无法查看单表 `_schema/*.yaml`、overlay、历史版本或 Diff。后端 `P1-90`（`REQ-030-111`，`webui/server/schema-manifest-append.ts`）已实现 `POST /api/schema-manifests/:conn/:schema/tables` 并达 S5.func，但尚未封装为 MCP 工具，导致运维人员新表纳管与排查口径仍必须回到 WebUI。

## 期望方向

在 `v0.44.0` 直接按 [MCP 总纲 v0.10](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 规范名新增两个控制面工具，与既有 `lucy_ops_source_import` 形成无头语义运维闭环：

1. `gov_schema_manifest_apply`：封装既有 `P1-90` Schema Manifest 单表追加服务（create-only 追加单表、schema 大小写规范化、standalone shadow 告警、受控 `preview → commit`、C4.9 锁内复核、单一归口审计与幂等提交）。
2. `gov_source_semantic_get`：提供授权连接范围内的表语义清单、单表 `_schema/*.yaml` 原始片段／overlay 只读详情、overlay 版本历史与保存前 Unified Diff 查询。

## 非目标与边界

不改造既有 `lucy_ops_source_import` 的 update-only 合同；不包含整批语义发布（留在 `v0.45.0` `REQ-0176`，仍受 L25-16 W-B/G31/D8 门控）；不包含 `X-MCP-Tool-Profile: legacy` 双 profile 路由重构（归 `v0.44.0` `REQ-0252`）；不增删改任何 WebUI 导航或页面交互；不放开跨连接 `*` 通配或绕过 `allow.ops` 精确授权。

## 关联

- [常青需求池](../README.md)
- [v0.44.0 发版范围单](../../releases/v0.44.0-scope.md)
- [MCP 能力体系架构总纲 v0.10](../../design/design-2026-12-11-mcp-capability-architecture-spec.md)
- [OPS 能力地图 v0.5](../../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)
- [REQ-0175 配置助手 C1a：Wiki 正文 MCP](REQ-0175-ops-config-assistant-wiki-content.md)
- [REQ-0252 单一工具注册表与持久操作兼容迁移](REQ-0252-mcp-tool-registry-and-compatibility.md)
