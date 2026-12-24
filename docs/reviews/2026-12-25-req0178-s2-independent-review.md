# REQ-0178 配置助手 C3：凭证面 MCP — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0178 Spec v0.3](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) · [Plan v0.3](../plans/lucy-20261203-ops-config-assistant-credentials-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) · [REQ-0177 v0.3](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **高危隔离与 `REQ-0262` 内置角色双 ID 保护**：`lucy_ops_agent_apply` 与 `lucy_ops_token_issue` 仅限委托上限内的普通窄包目标；宽包、控制面写角色及 `REQ-0262` §2.3 内置高权／遥测角色（新旧双 ID 等价拦截）一律返回 `OWNER_REQUIRED` 且零明文输出；`issue`/`renew`/`revoke`/启停/绑定逐动作独立授权；§7.2.2 完整保留原 SC-06–08 的 Owner WebUI 正向＋MCP 高危负控双臂模型。
2. **明文单次交付与幂等重放边界**：明文仅在首次持久且运行确认完成的 `issue` 响应中交付一次、永不落盘；回包丢失后的同 `idempotency_key` 重放（绑定 `(delegate_agent_id, action, target_agent_id, candidate_fingerprint)`，复用 `REQ-0252`/`wal-operation-claims.ts`）仅返回脱敏回执（`token_id`、`token_display_hint`、`plaintext_already_delivered: true`），严禁回显或静默重生第二把钥匙；明文丢失唯一恢复路径为显式 `revoke` + 新键 `issue`。
3. **委托权威统一**：与 `REQ-0177` §8.2.1／`REQ-0251` v0.2 共享同一 `admins.yaml` `duty_policy.mcp_delegations`、`digest`/CAS 与零僵尸委托交集裁决。

## S3 实施期参考提示（Minor，非 S2 阻塞）

1. 同 `idempotency_key` 携带不同 `(delegate_agent_id, action, target_agent_id, candidate_fingerprint)` 时显式返回 `IDEMPOTENCY_CONFLICT`（`409`），而非回放旧回执。
2. 在 S3 明确 `renew` 仅延展过期元数据还是可能轮换密钥；若涉及新密钥生成，须严格绑定同一单次明文交付与 `plaintext_already_delivered: true` 重放契约。
3. 计算 `candidate_fingerprint` 前先对角色 ID 执行 `REQ-0262` §2.3 规范化，防止中性 ID 与旧 ID 别名产生不同幂等指纹。
