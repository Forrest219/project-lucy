# 2026-12-13 AWL-01 只改工具／只改表写活性（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-01 核心写活性 PASS；浏览器／交叉账号／断网提示未跑** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；覆盖层 `rss-waiver`（928／1024） |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl01-tool-table-write.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl01-tool-table-write.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl01/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl01/report.json) |

## 结论

**PASS WITH GAP**：规模档宽角色 `uat_role_wide_3k`（2,800 表）只改工具、只改表各保存一次，均 **200** 落盘；写窗三类列表（roles／agents／tokens）共 **48** 个采样，**零 503**；保存后立即读到新范围（工具含 `lucy_explain_query`、表含 `t_03201`），还原 200。浏览器「数据可能不是最新」提示、两个治理账号交叉验证、鉴权失败与断网提示未跑。

## 实测

### 只改工具

| 判据 | 实测 | 判定 |
|---|---|---|
| `PATCH /api/admin/roles/uat_role_wide_3k` | **200**（4,661ms） | PASS |
| 保存后工具集 | 含 `lucy_explain_query` | PASS |
| 保存后 sourceCount | 2,801（含残留 `t_03200`，已单独清理回 2,800） | PASS |
| 三类列表轮询 | 22 采样，roles／agents／tokens 全 **200**，零 503 | PASS |
| 还原 | 200 | PASS |

### 只改表

| 判据 | 实测 | 判定 |
|---|---|---|
| `PATCH /api/admin/roles/uat_role_wide_3k` | **200**（7,483ms） | PASS |
| 保存后 sourceCount | 2,802，含 `t_03201` | PASS |
| 三类列表轮询 | 26 采样，roles／agents／tokens 全 **200**，零 503 | PASS |
| 还原 | 200 | PASS |

### 写窗零快照忙 503

- 两类写窗合计 **48** 个采样，`role503=0`、`agent503=0`、`token503=0`。
- 无 `DISPLAY_SNAPSHOT_BUSY`，无 admission pause。

## GAP

- 浏览器「数据可能不是最新」逐字提示与 `stale`／`write_pending` 响应头未逐项取证。
- 两个有列表访问权的普通治理账号交叉验证未跑。
- 鉴权失败与断网提示未跑。
- 60s 内展示新范围：已在保存后立即读到新范围（API 级），但未做浏览器前台计时。

## 清理

- `t_03200` 为 HWS-01 残留，已通过 `cleanup-wide-role.mjs` 移除，角色回到 2,800 表。
