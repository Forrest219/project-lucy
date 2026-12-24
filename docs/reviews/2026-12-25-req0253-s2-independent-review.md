# REQ-0253 指标日常维护职责分授与受控状态变更 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0253 Spec v0.2](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) · [Plan v0.2](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0252 (S5)](../specs/lucy-20261212-mcp-tool-registry-and-operation-authority-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **上游职责与命名契约对齐**：WebUI 主体锁定不可变 `account_uid`（`webui/server/auth/admins-store.ts`、`account-state.ts:65,116-142`），采用 `REQ-0251` v0.2 单条 grant 原子匹配后再逻辑 OR 公式（禁笛卡尔拼接、禁静默提升 `view`）；`source.metadata`（`list/read`, `metric_binding`）消费 `REQ-0262` §2.3 规范 `connection_id` 并阻止 `platform-telemetry`／`lucy-ops` 隐式暴露为业务指标绑定候选。
2. **代码现状与 S3 激活前置校准**：已修正原草案对 `webui/server/metric-store.ts` 的陈旧假设，实核 `PendingMoveJournal`（`.metric-move-<id>.json`, `L380–L582`）与进程内 `activeMove`/`moveGeneration`（`L390–L391, L590–L632, L853–L945`），并将三项剩余缺口（与 `REQ-0252` 共享操作账本 `operation_id` 交叉对账且禁静默 `unlink`、多进程已提交目录代次快照、`.corrupt`/混合态受控恢复入口）锁定为 S3 启用前硬门禁。
3. **线级一致性与回执**：强 ETag `If-Match`／`If-None-Match: *`、lookup 先于新操作 CAS、以及 `?operation_id=<id>` 先于列表／对象存在性分派（确保已删除指标仍可查脱敏回执）闭环。

## S3 实施期参考提示（Minor，非 S2 阻塞）

1. 在 S3 中将 `REQ-0252` 幂等键严格绑定规范请求指纹，防止同 `idempotency_key` 换 body/ETag 时误返回旧回执（须返回 `409 Conflict`），并校验 `?operation_id` 调用者仍具当前范围或 `receipt.read`。
2. 域路径边界匹配前拒绝 `<domain>.<name>` 中的路径分隔符、穿越字符、百分号编码及空段；导入批次在 S3 明确全拒（越权）与 I/O 部分终态的区分回执结构。
3. `source.metadata` 过滤器在判定排除 `platform-telemetry` 前先执行 `REQ-0262` §2.3 别名规范化，避免旧 `lucy-ops` 缓存载荷绕过过滤。
