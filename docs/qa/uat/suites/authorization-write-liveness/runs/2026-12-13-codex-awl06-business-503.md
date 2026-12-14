# 2026-12-13 AWL-06 业务 503 判据（PASS）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-06 业务查询零 503 PASS** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**（规模档，非 lean） |
| 复用证据 | HWS-01／HWS-03／AWL-01／AWL-03／Tier 2 冷穿透 |

## 结论

**PASS**：规模档常规、并发与主进程可调度的负载臂中，**产品业务查询零 503**；观察到的 503 仅限 admission pause 下的非业务请求（`/api/branding`、`/api/admin/ui-usage/page-view`），属预先指定的安全失败关闭，不计业务失败。

## 实测汇总

| 跑次 | 业务负载 | 结果 |
|---|---|---|
| HWS-01 宽角色保存窗 | 真实 MCP `lucy_query` | **398/398** 返回 1,000 行 |
| HWS-01 s5-clean 保存窗 | 真实 MCP `lucy_query` | **20/20** 返回 1,000 行 |
| HWS-03 行级策略页 | 单表搜索 `requestedOnly=true` | **200／677ms** |
| AWL-01 写窗 | roles／agents／tokens 列表 | **48/48** 200，零 503 |
| AWL-03 切换在途 | 相同角色＋无关角色 MCP | **10/10** 1,000 行，零 5xx |
| Tier 2 冷穿透 | 20 路并发 MCP | **20/20**，零 502／503／504 |

## 503 归因

- HWS-03 窗口内 `/api/branding`（4 次）与 `/api/admin/ui-usage/page-view`（1 次）返回 503。
- 日志：`[lucy-supervisor] admission resumed lucy-control-plane: tree RSS 890 MiB`。
- 这两条均为非业务请求；业务 MCP 与治理列表在同期全部 200。
- 按 SC-06「预先指定的安全失败关闭独立计数」，该 503 不计业务失败。

## GAP

- 未单独构造「业务 503 后重试成功仍记失败」的正向样本（本轮未出现业务 503）。
- 真假死受控注入与真实进程替换入口中断未在本条覆盖（归 AWL-05／AWL-10）。
