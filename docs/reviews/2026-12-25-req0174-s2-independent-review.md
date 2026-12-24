# REQ-0174 单实例一致恢复点与安全恢复 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0174 Spec v0.2](../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md) · [Plan v0.2](../plans/lucy-20261212-instance-consistent-backup-recovery-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **原 §6 四项待决设计项全部闭合**：
   - **五类权威载体与写冻结参与方（D1）**：精确锚定 `main @ 2a8feae9`（`admins.yaml`/`admins-store.ts`/`bootstrap.ts`、`access-store` WAL、`semantic-assets`/`publish-authority`、`metric-store.ts` `.metric-move-*.json`、`budget`/`audit`），要求捕获前收敛或拒绝未决跨域移动日志。
   - **独立带外安全基线（D4）**：冻结 `security_baseline.json`（备份归档外 `0700`/`0600` 私有目录），按单调 `duty_policy.generation`/`policy_revision` 与完整性摘要比较，杜绝循环自证与 wall clock 推断。
   - **SC-05 既有合法 Owner 恢复入口可达性（D4）**：`isolated` 态下导入历史 MCP Token/Session 全部 fail-closed，同时保留现有 `/admin/{accounts,tokens,agents,roles}` 及 `REQ-0251` v0.2 Owner 可信治理支路仅供带外核验确认的活跃 Owner 完成持久吊销与显式重签，严禁自动重开 `bootstrap.ts`。
   - **任务账本与格式兼容（D1/D2）**：任务账本独立于被捕获业务状态边界之外（防止自我突变），manifest 锁定 `schema_version: 1` 严格拒收未知主版本并登记 `REQ-0262` §2.3 双 ID 兼容矩阵。
2. **有界冻结与一致副本**：30s 默认／60s 上限有界冻结与超时释放自有锁；SQLite 采用 Online Backup API / `VACUUM INTO` 一致副本（不直接复制热文件漏 WAL）；恢复仅写独立空目标卷。

## S3 实施期参考提示（Minor，非 S2 阻塞）

1. SC-05 恢复启动时须明确轮换／失效从归档导入的 WebUI Session 签名密钥与历史 Cookie，确保带外确认的活跃 Owner 必须经过恢复后的新鲜认证。
2. 在 S3 明确 `REQ-0252` SQLite 操作账本／回执的恢复边界（纳入恢复点或随新 `instance_binding`/epoch 隔离），防止恢复后旧 `idempotency_key` 发生回执冲突。
3. 带外 `security_baseline.json` 写入须采用 temp-write + `fsync` + rename 原子替换，且文件缺失或不可解析时严格进入 `isolated` fail-closed 模式。
