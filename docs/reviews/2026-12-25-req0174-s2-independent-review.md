# REQ-0174 单实例一致恢复点与安全恢复 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25（二轮源码级交叉复核闭合） |
| 评审对象 | [REQ-0174 Spec v0.3](../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md) · [Plan v0.3](../plans/lucy-20261212-instance-consistent-backup-recovery-plan.md) |
| 基线锚点 | `main @ 2a8feae9` · 上游已定稿 [REQ-0251 v0.2 (S2)](../specs/lucy-20261212-ops-duty-separation-spec.md) · [REQ-0262 v0.4 (S2)](../specs/lucy-20261212-system-contracts-decodenaming-spec.md)（含 `9f724c78` `builtin_id_schema_version: 3` 与 WAL 同步合同） |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项；二轮源码级复核检出的 4 项 Major 均已在 v0.3 闭合） |

## 二轮源码级复核闭合清单（v0.2 → v0.3）

1. **全仓权威载体与 6 个 SQLite 库闭环分类（Major-1 已闭合）**：补齐原稿致命遗漏的 **`.ktx-ui/security.sqlite`**（`bootstrap_state`/`admin_sessions`/`admin_account_state`/`security_events`/`wiki_access_*`，防重建空库静默重开 bootstrap）、`ktx.yaml`、两处数据库连接密码目录、卷外 OIDC/SMTP/bootstrap 私有材料引用、`<contentRoot>` 业务资产（`wiki`/`skills`/`caliber-bindings`/`semantic-tasks`/`evals`/`branding`）、发布状态文件（含 `field-exposure/serving-generation.json`）及全部 6 个 SQLite 库归类（4 个必纳权威 + `detail-fetch.sqlite`/`.ktx/db.sqlite` 显式排除／重建）；同时修正 `question-budget-lifecycle.ts`、`sqlite-metadata.ts`、`compiled-manifest-store.ts` 三处错配代码锚点。
2. **跨进程／多线程写冻结与解包权限硬校验（Major-2 已闭合）**：D2 明确冻结屏障覆盖 `lucy-control-plane`、split-process `lucy-mcp-proxy`、`ktx-daemon`、独立子进程 `wal-role-commit-worker.ts`（并记 S3 修复其硬编码 `/data/lucy/.ktx-ui/wal-worker.log`）、写入/维护 `worker_threads`、后台定时器及排空阻断 WAL checkpoint 的只读 workers；D3 强制 `db.backup()`/`VACUUM INTO`、清 `-wal`/`-shm`、禁硬链接（`nlink === 1`）、恢复 `0700`/`0600` 权限并执行 `sync_runtime_mirror` + KTX reload + `serving-generation.json` 校验。
3. **历史 WebUI Session 零复活双保险与 SC-05 本地密码 Owner 恢复路径（Major-3 已闭合）**：将原 Minor 升格为强制正文合同——恢复目标卷时严禁继承旧 `.ktx-ui/webui-session-secret`（并核验外部 `LUCY_WEBUI_SESSION_SECRET` 已轮换）**且**离线 SQL 吊销目标 `security.sqlite` 全部 `admin_sessions` 并递增 `admin_account_state.session_epoch`；明确 `isolated` 态阻断历史 MCP Token 与历史 Cookie，同时允许带外确认的当前有效本地密码 Owner 新鲜登录控制面完成持久吊销与重签。
4. **实例 ID 统一与操作账本 `restore_epoch`（Major-4 已闭合）**：`logical_instance_id` 统一复用现网 `.ktx-ui/semantic-instance-id`（`semantic-release-snapshots.ts:25,115-141`）；`audit.sqlite` 操作历史保留只读追溯并引入 `restore_epoch` 参与 `instance_binding`，防止跨恢复点 `idempotency_key` 碰撞；`security_baseline.json` 明确采用 temp-write + `fsync` + rename 原子替换。

## S3 开工硬前置（非 S2 阻塞）

1. 先待 `REQ-0251` 改造 `webui/server/auth/admins-store.ts` 支持根级字段保留（防现有写路径静默擦除 `duty_policy`），再落地 `security_baseline.json` 导出与恢复准入比较器。
2. 独立卷恢复 E2E 须使用隔离目录验证 `wal-role-commit-worker.ts` 日志路径隔离及 `wal-location.ts` `0700`/`0600`/`nlink===1` 硬校验。
