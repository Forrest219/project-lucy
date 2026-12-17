# REQ-0280：管理端行权限运行期验证闭环与配置视图一致性修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0280` |
| 类型 | `需求` |
| 优先级 | `P1`（建议评估纳入 `v0.45.0` 或拆出轻量修复子项先行） |
| 阶段 | `S0`（未立独立 Spec；待授权起草 Spec／Plan；未获开发授权） |
| 目标版本 | `—`（待排期确认） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权 → 委托人另发开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-12-16，源自 `REQ-0247` 调用方归属核对（[xuhan 校对清单](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)）及本机隔离 Docker 对照实验（[实验报告](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) 实验 D）。
- 现象与一手实证：
  1. **缺少免签业务 PAT 的行权限运行期验证入口**：管理员目前只能验到静态配置（`preview-row-policy`、`row-policy/views`、`authorization-summary`），无法在不签发业务账号 PAT 的前提下执行一次「以目标 Agent 身份验证行权限（看实际注入的 `forcedFilters`、越界查询与元数据工具的真实行为）」。`mcp-playground/live-smoke` 强制要求 Bearer Token 且仅允许 `tools/list`，导致生产上只能反复往真实业务账号下签发 `verify-*` 临时令牌＋手写 `curl`，并引发验证令牌与业务 PAT 混用。
  2. **管理端 4 处「配置视图 ↔ 运行期判定」不一致**：
     - `GET /api/admin/authorization-summary/{role,agent}/…` 将运行期必拒的 `lucy_read_source`、`lucy_freshness`、`entity_details`、`sl_validate` 列为已授予能力；
     - `POST /api/admin/mcp-playground/acl-preview` 对越界 `lucy_query` 直接返回 `allowed: true` 且不返回注入的 `forcedFilters`，同时 `effectivePermissions.tools` 列出自 `tools/list` 隐藏的 4 个工具；
     - `acl-preview` 对 `row_policy_requires_wrapped_tool` 与 `unscoped_metadata_requires_full_inventory` 的 `decisionReasonLabel` 均返回「未识别裁决原因」；
     - `GET /api/admin/roles/:roleId` 响应 `data.role` 缺失 `permission_model_version` 字段，原样回传给 `_preview` 或 `authorization-summary/.../preview` 会报 400 `v1_scoped_forbidden`。
  3. **令牌用途与签发人可追溯缺口**：`/api/admin/tokens` 列表缺少签发人字段，业务 PAT 与验证用短期令牌无显式用途隔离。

## 期望方向（非实现承诺）

- 补齐管理端「以目标 Agent/角色身份执行行权限受控验证／仿真」能力（无需往业务账号签发 PAT，直接返回实际生效的 `forcedFilters`、工具可达性与越界/合法验证回执），与现有静态配置/性能条目（`REQ-0193` / `REQ-0194`）形成「配置 → 预览 → 运行期验证」完整闭环。
- 修复上述 4 处管理端读模型/预览/裁决标签与运行期 `check()` 不一致的缺陷。
- 评估在 `/api/admin/tokens` 增加签发人展示与验证用短期令牌用途护栏。

## 非目标与边界

- 若涉及管理端 WebUI 新增页面或调整导航 IA，必须另行按治理规范获委托人独立明示确认并遵循 `25-new-page-blueprint.md`。
- 不替代现有行权限配置向导 V2（`REQ-0193`）与配置链路性能专项（`REQ-0194`）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 一手对照实验证据：[2026-12-16-req0247-rowperm-capability-gap-experiments.md](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) · [xuhan 校对清单](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)
- 关联条目：[REQ-0247](REQ-0247-ktx-probe-column-compiler-leak-fix.md) · [REQ-0278](REQ-0278-row-policy-scoped-metadata-main-path.md) · [REQ-0279](REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md) · [REQ-0193](REQ-0193-row-policy-config-ux-v2.md) · [REQ-0194](REQ-0194-row-policy-config-perf.md)
- 配对 Spec / Plan：待立项
