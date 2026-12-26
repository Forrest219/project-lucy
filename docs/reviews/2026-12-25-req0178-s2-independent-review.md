# REQ-0178 配置助手 C3：凭证面 MCP — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25（二轮源码级交叉复核闭合） |
| 评审对象 | [REQ-0178 Spec v0.4](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) · [Plan v0.4](../plans/lucy-20261203-ops-config-assistant-credentials-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) · [REQ-0177 v0.4 (S2)](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项；二轮源码级复核检出的 4 项 Major 均已在 v0.4 闭合） |

## 二轮源码级复核闭合清单（v0.3 → v0.4）

1. **工具命名、逐动作授权与 `renew` 语义冻结（Major-1 已闭合）**：正式冻结只读工具 `gov_agent_read`（别名 `lucy_ops_agent_read`）、`gov_token_read`（别名 `lucy_ops_token_read`）及写工具 `gov_agent_apply`（别名 `lucy_ops_agent_apply`）、`gov_token_apply`（对齐总纲 L344，别名 `lucy_ops_token_issue`）；扩展 `allow.ops[].actions` 显式拆分 `bind`/`toggle`/`constraints` 与 `issue`/`renew`/`revoke`（缺 `actions` 一律 fail-closed）；对照 `tokens.ts:1466-1716` 冻结 `renew` 仅严延展 `expires_at` 不轮换密钥、不产生明文。
2. **个人行限制现网 Schema 边界闭合（Major-2 已闭合）**：核验 `agent-constraints.ts:134-179` 中 `User.constraints` 仅支持内联 v1 谓词、不支持模板引用。v0.4 冻结仅允许在委托白名单 `(connection, source, column, allowed_values_subset)` 内做等值/`IN` 收窄（或 S3 扩展 `template_ref` 展开白名单静态模板），严禁任意谓词或放宽既有 `constraints`。
3. **单轨唯一幂等权威与键映射（Major-3 已闭合）**：消除 `audit.sqlite` `ops_operations` 与 Access WAL `idempotency_keys` 双库裂脑风险，冻结 WAL 模式以 `idempotency_keys` 为唯一源、legacy 模式以 `ops_operations` 为唯一源；固化确定性 UUIDv8 `operation_id`、`actor = "mcp:" + delegate_agent_id`、`request_digest`（角色 ID 先按 `REQ-0262` §2.3 规范化再哈希）及同键异参 `409 IDEMPOTENCY_CONFLICT`。
4. **封堵 3 处现网安全盲区（Major-4 已闭合）**：① 强制 C3 `issue` 必须持久提交且 `runtimeAck === true` 才返回一次明文，禁止沿用 `tokens.ts:1001-1025, 1120-1155` 普通分支放宽逻辑；② 强制高危启停／删除判定采用 `rolesTouchAllEnabledWidePackage`（`some` 语义），修复现网 `agents.ts:2909,3450` `every` 漏防混合 `[宽包, 窄包]` 角色；③ 明确 S3 补齐 `DELETE .../tokens/:label`（`tokens.ts:1171`）的 `dryRun` 预览能力；同步清理 Plan 残留 `S0`/`未终稿确权` 旧文案。

## S3 开工硬前置（非 S2 阻塞）

1. 先等待 `REQ-0251` 与 `REQ-0177` 底座（`admins-store.ts` 根级保留/CAS、`allow.ops` 双轨与 `actions` 白名单、`all-enabled-wide-package.ts` 补齐）就绪。
2. S3 实施中须对 `tokens.ts` 普通分支 `runtimeAck === false` 负控与混合 `[宽包, 窄包]` Agent 启停负控落地自动化阻断测试。
