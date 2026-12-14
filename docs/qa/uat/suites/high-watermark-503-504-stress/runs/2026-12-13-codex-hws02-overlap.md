# 2026-12-13 HWS-02 三路重叠角色写（FAIL／产品缺陷）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-02 功能 FAIL（并发写第二笔 `baseline_changed`）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；2C／4Gi；覆盖层 `rss-waiver`（928／1024） |
| 夹具 | `uat_role_wide_3k`／`uat_role_wide_3k_b`／`uat_role_wide_3k_c`（各 2,800 表；`permission_model_version: 2`；200 张 scoped＋1 条 `c0=1` 谓词） |
| 驱动 | [`inbox/uat-0143-0202-20261213/hws02-overlap.mjs`](../../../../../../inbox/uat-0143-0202-20261213/hws02-overlap.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws02/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws02/report.json) |

## 结论

**FAIL**：三笔写并发发起后，第二笔（`uat_role_wide_3k`）返回 `409 ROW_POLICY_PREVIEW_REQUIRED`（`reason=baseline_changed`），不是 Spec 要求的「有界排队后 200 成交」。超队臂（`uat_role_wide_3k_c`）符合预期：`409 ACCESS_WRITE_BUSY`（`retryAfterSeconds=5`），重试 200。

## 实测

| 角色 | 首次写 | 耗时 | 错误码 | detail | 还原 |
|---|---|---|---|---|---|
| `uat_role_wide_3k` | **409** | 8,615ms | `ROW_POLICY_PREVIEW_REQUIRED` | `reason=baseline_changed`；`expectedBaseAccessVersion=wal-45-…`、`actualBaseAccessVersion=wal-46-…` | 200 |
| `uat_role_wide_3k_b` | **200** | 8,347ms | — | — | 200 |
| `uat_role_wide_3k_c` | **409** | 4,119ms | `ACCESS_WRITE_BUSY` | `admitted=false`、`retryAfterSeconds=5`、`holder=null` | 200（重试 200） |

- 容器：`OOMKilled=false`；`ktx-daemon` PID 未变（`ktxSame=true`）。
- 三笔写均真实落盘并还原；无 503、无网关 504。

### 重试验证（同日第 2、3 轮）

对 `409 ROW_POLICY_PREVIEW_REQUIRED`（`baseline_changed`）的角色执行「重新 dryRun＋preview＋save」重试：

| 轮次 | 角色 | 首笔 | 重试 | 结论 |
|---|---|---|---|---|
| 第 2 轮 | `uat_role_wide_3k` | 200 | — | 先完成 |
| 第 2 轮 | `uat_role_wide_3k_b` | 409 `baseline_changed` | **200** | 重试后落盘 |
| 第 3 轮 | `uat_role_wide_3k` | 409 `baseline_changed` | **200** | 重试后落盘 |
| 第 3 轮 | `uat_role_wide_3k_b` | 200 | — | 先完成 |
| 第 3 轮 | `uat_role_wide_3k_c` | 409 `ACCESS_WRITE_BUSY` | **200** | 槽释放后落盘 |

- 结论：产品**可用**，但并发写必须由客户端「重新预览＋重试」才能全部落盘；不存在数据损坏、双写或锁死。
- 与 Spec SC-02「2 笔重叠经有界排队均 200（无重试）」的差异是**语义**而非可用性缺陷。

## 根因

- `row-policy-preview.ts` 的确认校验第 1 步硬比较 `baseAccessVersion`：任一并发写提交后全局 access 版本递增，另一笔的 preview confirmation 立即失效并返回 `baseline_changed`。
- 这不是测试时序问题：`uat_role_wide_3k` 在无并发时单独保存（revert）返回 200，证明角色与 confirmation 本身有效。
- REQ-0172 的 `previewProof` 只覆盖「同候选、同基线」的快路径；不覆盖「并发写导致的基线漂移」。

## 判定与影响

- **HWS-02 FAIL（产品缺陷）**：Spec SC-02 要求「2 笔重叠角色写经有界排队均 200」，当前实现只能做到「1 笔 200＋1 笔 baseline_changed」。
- 该缺陷同时影响 AWL-02 的「重叠保存成交」判据；AWL 写矩阵需按同一结论记录。
- 不伪造 PASS；不提高阈值；不手工清锁。

## 未跑

- `HWS-03`、Tier 2、Tier 3、AWL-01–11 写矩阵：**NOT RUN**。
