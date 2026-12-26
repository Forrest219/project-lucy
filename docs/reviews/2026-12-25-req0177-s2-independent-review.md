# REQ-0177 配置助手 C2：授权面 MCP — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25（二轮源码级交叉复核闭合） |
| 评审对象 | [REQ-0177 Spec v0.4](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) · [Plan v0.4](../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项；二轮源码级复核检出的 4 项 Major 均已在 v0.4 闭合） |

## 二轮源码级复核闭合清单（v0.3 → v0.4）

1. **冻结只读与写工具规范名（Major-1 已闭合）**：消除原稿引用“总纲 ToolRegistry 冻结”但总纲与 `tool-registry.ts` 均无只读工具名的真空，在 v0.4 正式冻结只读工具 `gov_role_read`（别名 `lucy_ops_role_read`）、`gov_row_policy_read`（别名 `lucy_ops_row_policy_read`）及写工具 `gov_role_apply`（别名 `lucy_ops_role_apply`）、`gov_row_policy_apply`（别名 `lucy_ops_row_policy_apply`）。
2. **行策略静态模板白名单边界与模板 API Owner 门禁（Major-2 已闭合）**：核验 `row-policy-templates.ts:213` 仅支持静态 v1 谓词、无参数化机制，且 `routes/row-policy.ts:370-560` 模板 CRUD 缺 `requireOwnerForOps`。v0.4 冻结 v0.45.0 仅允许绑定／解绑 `allowed_row_policy_templates` 静态白名单，禁止 MCP 修改模板或传内联谓词，并要求 S3 为模板 CRUD 补齐 Owner 门禁。
3. **补齐现网宽包判定与内置模板／`lucy-ops` 禁区（Major-3 已闭合）**：核验 `all-enabled-wide-package.ts:56-75` 漏检手工 `tableSelectors` 宽包且剔除 `lucy-ops`，`roles.ts:4256` 允许模板同名覆盖，`lucy_ops_reader` 无删除保护。v0.4 强制 S3 扩展 `all-enabled-wide-package.ts` 检查 `tableSelectors`、封禁 `ROLE_TEMPLATES` 保留 ID 全集（并补齐 `lucy_ops_reader` 删除保护）以及显式列 `platform-telemetry`/`lucy-ops` 为 C2/C3 委托绝对禁区。
4. **`allow.ops` 双轨扩展、`admins.yaml` 顶层保留与路由防撞（Major-4 已闭合）**：明确 S3 改造 `roles.ts:1188-1203`/`ops-grants.ts`/`acl.ts` 双轨接受 `gov_*`/`lucy_ops_*` 与 `actions` 字段；前置由 `REQ-0251` 改造 `admins-store.ts` 保留根级 `duty_policy`、统一 `duty_policy.digest` 单一序列化公式、限定收窄/延展走 `revoke`+`create`，并将 `mcp-delegations` 加入 `admins-store.ts` 保留管理员 ID 黑名单（静态路由注册先于 `:adminId`）；同步清理 Plan 残留 `S0`/`未终稿确权` 旧文案。

## S3 开工硬前置（非 S2 阻塞）

1. 先等待 `REQ-0251` 完成 `admins-store.ts` 顶层持久化／CAS 与可信 Owner 治理支路，以及 `REQ-0262` Wave P0 落地。
2. S3 实施中须将手工 `tableSelectors` 宽包检测与 `routes/row-policy.ts` Owner 门禁作为 C2 工具注册激活前的必验单测。
