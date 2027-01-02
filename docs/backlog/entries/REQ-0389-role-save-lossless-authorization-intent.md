# REQ-0389 角色保存无损与非授权编辑隔离

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | REQ-0389 |
| 类型 | 缺陷（问题验证后转向收窄） |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | v0.46.0 |
| 版本归属 | 2027-01-01 委托人批准作为[非核心缺陷修复](../README.md#非核心范围勘误)随版发布 |
| 阶段 | S5｜功能合同已收口，v0.46.0 非核心缺陷修复 |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../../reviews/2027-01-01-req0389-0397-s2.md#req-0389) |

## 来源与背景

- **任务**：治理方在 `/admin/roles/:roleId` 仅修改角色备注（`description`）时，原授权配置应逐项保持不变，且不能因旧端提交残缺 `allow` 载荷而静默清空工具权限。
- **证据**：2027-01-01 基于主干 `4b583cec1` 在隔离临时项目目录直接调用 `buildServer()` `PATCH /api/admin/roles/:id`（`dryRun: true`）与 `partitionGrantableTools` 执行 6 组可复验对照，结果如下：
  1. **389-A（已证实）**：仅交 `{ patch: { description: "edited pub" } }`（不带 `allow`）修改含 `allow.ops: [{ tools: ["gov_semantic_publish"], ... }]` 的 `pub_role`，返回 HTTP 200，但 `proposedYaml` 将原字面量 `gov_semantic_publish` 静默改写为 `ops_semantic_publish`（根因：`roles.ts:1256` 无条件调用 `normalizeGovernanceTool`；`389-D` 同验 `sl_validate` 保留而 `gov_semantic_publish` 被改写）。
  2. **389-B2b（已证实）**：含 `tools: ["wiki_search"]` 与 `allow.ops` 且无 `tableSelectors` 的角色 `ops_plus_wiki`，收到残缺载荷 `{ patch: { description: "edited", allow: {} } }` 时，返回 HTTP 200，**`wiki_search` 被静默清空**，`ops` 被 `mergeStoredOpsForPatch` 保留（根因：`roles.ts:210` 仅保护缺省 `ops`，未保护缺省 `tools`）。对照 `389-B1/B2`：含 `tableSelectors` 的数据表角色因 `resolveRoleForWrite` 报 400 未被清空。
  3. **389-B3（已证实）**：`RoleDetail.tsx:1045` 即使仅改备注也发送完整 `patch: { description, allow }`（既有单测 `role-detail.test.tsx:222–235` 证实）；旧端/错配载荷少传 `lucy_catalog` 时，服务端直接返回 HTTP 200 并移除该工具；同时该行为与 `splitWalRoleWrite`（`roles.ts:2456` 拒收 `patch.allow`）冲突。
  4. **389-C（已证实）**：角色含未分类历史工具 `unknown_custom_x` 时，仅交 `{ patch: { description } }` 亦被 `validateRoleShape`（`roles.ts:1211`）以 400 拒绝。
  5. **反证（推翻原 v0.4 过度设计）**：`acl.ts:3290` 与 `6420` 已严格隔离正式角色与旧直配 `user.allow`（有效正式角色不回退直配，无效声明 fail-closed）；`partitionGrantableTools`（`rolePermissionDraft.ts:324`）实测保留 `sl_validate`、重复项、顺序与未知键，仅剥离 `ABSOLUTE_DENY_TOOL_NAMES`（`sql_execution`）并有显式告警横幅（`RoleDetail.tsx:1841`）；纯 `{ patch: { description } }` 在普通数据角色上已完整保留 `allow.tools`。
- **决定**：**转向（收窄）**。已证实 4 项保存无损缺陷，但原 v0.4 草案中的“版本化双通道意图协议 + 服务端签发确认引用 + 四表跨来源授权矩阵”属于过度设计（核心风险只需前端最小载荷 + 服务端保护未触碰 `allow.tools`/`allow.ops` 原字面量即可闭环）。已将 Spec/Plan 精简至 v0.2，目标版本保持待排。v0.3 保留服务端独立保护，显式提供的完整工具列表按原有授权变更流程处理。

## 任务与依据

- 承接 [REQ-0378](REQ-0378-webui-mcp-tool-names.md) 拆分出的授权写入面问题；沿用 [REQ-0143](REQ-0143-authorization-write-liveness.md) 写窗与恢复边界。
- 依据：[愿景](../../governance/vision.md) §1、§5、§6，[权限总纲](../../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6。
- 核心验收样例：对 `ops_plus_wiki`（含 `wiki_search` + `gov_semantic_publish`）在 WebUI 仅改备注并保存，请求载荷仅含 `patch.description`，落盘前后 `allow.tools` 与 `allow.ops` 逐项不变；再发送残缺 `{ patch: { description, allow: {} } }`，服务端返回 400 拒绝而非静默清空 `wiki_search`。

## 期望方向（非实现承诺）

- 前端仅改备注时不发送 `patch.allow`，兼容普通、全量 WAL 与专用备注三种入口。
- 服务端仅在显式变更授权时改写 `allow.tools`/`allow.ops`；未触碰时保留原字面量，禁止省略 `allow.tools` 静默清空已有数据面工具。
- 含历史未分类工具的角色，在仅改备注且不触碰 `allow` 时给出明确边界（允许仅改备注，保留原授权，未分类工具仍拒绝执行）。

## 非目标与边界

不引入新的双通道意图确认协议或签发令牌；不重复重构 `acl.ts` 已成立的正式角色/直配隔离；不涉及工具名称显示与历史检索（归 REQ-0378）。

## 关联

[常青需求池](../README.md) · [Spec](../../specs/lucy-20270101-role-save-lossless-authorization-intent-spec.md) · [Plan](../../plans/lucy-20270101-role-save-lossless-authorization-intent-plan.md) · [REQ-0378](REQ-0378-webui-mcp-tool-names.md)
