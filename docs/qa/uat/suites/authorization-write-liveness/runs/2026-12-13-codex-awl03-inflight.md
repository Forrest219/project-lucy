# 2026-12-13 AWL-03 授权切换在途查询（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-03 在途查询 PASS；阶段细分／新权限未提前生效／健康探针未跑** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；覆盖层 `rss-waiver`（928／1024） |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl03-switch-inflight.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl03-switch-inflight.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl03/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl03/report.json) |

## 结论

**PASS WITH GAP**：宽角色 `uat_role_wide_3k` 增补 `t_03202` 期间，相同角色（`awl-token-demo`）与无关角色（`awl-token-001`）各 5 次真实 MCP `lucy_query` 全部返回 **1000** 行，零 502／503／504；保存 200、sourceCount 2,800→2,801、还原 200。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 保存 `PATCH /api/admin/roles/uat_role_wide_3k` | **200** | PASS |
| 保存后 sourceCount | 2,800→**2,801**（含 `t_03202`） | PASS |
| 相同角色在途查询 | 5/5 返回 1,000 行 | PASS |
| 无关角色在途查询 | 5/5 返回 1,000 行 | PASS |
| 写窗 502／503／504 | 0／0／0（两 Token 合计 10 次） | PASS |
| 还原 | 200 | PASS |

## GAP

- 未按「准备／受理／策略切换」三阶段分别计时与取证；当前为保存期间连续 5 个采样。
- 「未生效的新权限不能提前使用」未单独验证（需在保存完成前尝试 `t_03202` 并确认拒绝）。
- 健康检查与探针未在写窗内逐项记录。
- 浏览器前台未参与。
