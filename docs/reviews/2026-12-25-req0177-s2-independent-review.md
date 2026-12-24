# REQ-0177 配置助手 C2：授权面 MCP — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0177 Spec v0.3](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) · [Plan v0.3](../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **防越权与双权威闭环**：宽包（含 `all-enabled-wide-package.ts` 等价判定）、`allow.ops` 变更、自扩权、不可证不放大的任意 SQL 行谓词及自称 Admin 绕行全部在 MCP 提交侧拒绝并转向 Owner WebUI；受托 Agent 须同时满足自身完整 `allow.ops` grant 与当前有效委托上限，禁笛卡尔拼接。
2. **`REQ-0251` v0.2 单一权威与零僵尸委托对齐**：`admins.yaml` `duty_policy.mcp_delegations` 共享 `duty_policy.digest` 与跨 REQ 乐观 CAS（`expected_generation` + `revision`）；存在 `subject_account_uid` 时运行时与现行 `duty_grants` 取交集，撤回基础 grant 立即生效；Owner 委托管理路由归属 `REQ-0251` 最小权白名单治理支路，请求字段与 MCP 调用不可选入。
3. **`REQ-0262` v0.4 内置角色与遥测连接双 ID 拦截**：迁移窗内新旧双 ID（`system_catalog_explorer`/`lucy_admin`、`system_usage_analyst`/`lucy_ops_reader`、`template_config_operator`/`lucy_config`、`template_ops_observer`/`lucy_ops_probe_reader`、`platform-telemetry`/`lucy-ops`）等价拦截，防止别名碰撞扩权。

## S3 实施期参考提示（Minor，非 S2 阻塞）

1. 在 S3 规范化 `duty_policy.digest` 序列化时显式声明 `mcp_delegations` 的单一哈希位置，避免与 `REQ-0251`/`REQ-0178` 出现重复哈希或序列化分歧。
2. 在 `create/commit` 校验边界明确：仅当受托主体确无已绑定 WebUI 账户时才允许省略 `subject_account_uid`，且后续绑定账户后不得绕过 `duty_grants` 实时交集裁决。
3. 明确既有委托的收窄／延展统一走 `revoke` + `create`（或原地更新禁止扩权），消除单条 `revision` CAS 语义歧义。
