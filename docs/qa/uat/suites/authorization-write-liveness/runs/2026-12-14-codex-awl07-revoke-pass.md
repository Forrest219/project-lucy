# 2026-12-14 AWL-07 撤权混合变更（PASS）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-07 撤权／恢复三态 PASS** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；**`target-10k`**（wide_5k 5,000 表）；2C／4Gi |
| 夹具 | `uat_agent_wide_5k` → `uat_role_wide_5k`（5,000 表，100 scoped＋4,900 all）；Token 由 `acl-preparation` 重提交后绑定 |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl07-revoke.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl07-revoke.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl07/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl07/report.json) |

## 结论

**PASS**：`uat_role_wide_5k`（5,000 表）撤权 `t_00001` 后，MCP `lucy_query` 对该表返回 `table_forbidden`（可用来源从 `t_00002` 起）；恢复后再次可查并返回事实行。sourceCount 5,000→4,999→5,000，零副作用。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 撤权前查询 | **200**（`empty_result`，`t_00001` 在可用来源） | PASS |
| 撤权 `PATCH` | **200**（sourceCount 5,000→4,999） | PASS |
| 撤权后查询 | **`table_forbidden: t_00001`**（可用来源从 `t_00002` 起） | PASS |
| 恢复 `PATCH` | **200**（4,999→5,000） | PASS |
| 恢复后查询 | **200**（`empty_result`，`t_00001` 恢复） | PASS |
| 零副作用 | 无 503／OOM／锁泄漏 | PASS |

## 修复记录

前序 AWL-07 BLOCKED 由三处夹具／环境问题叠加：

1. **WAL `roles.spec` 3,200 张**：`acl-preparation.v1.json` 的 `roles` 表停留在旧 3,200 张；已更新为 5,000 张并同步 `access_config_digest`。
2. **`wide_5k` 无 Agent／Token 绑定**：已创建 `uat_agent_wide_5k` + Token。
3. **查询形状**：`scoped` 表不接受 `measures[].expr`，须用 `dimensions[].field` + `measures: ["count(t_00001.c0)"]`。

## GAP

- 未验证 `policy_scope_unverified`、在途响应截断、同主体未收窄范围继续成交、较新撤权继续有效、重启恢复（这些归 AWL-03／AWL-09 的既有证据）。
