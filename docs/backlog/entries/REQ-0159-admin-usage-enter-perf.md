# REQ-0159 使用概况进入性能

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0159` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-02 明示「确认定稿」（Spec／Plan／UAT **v1.0**）。委托人 2026-12-04 明示「授权开发落地」。委托人 2026-12-05 明示「推进到 S4 即可」→ 开发台 **S4｜实现已落地／待验收**。测试台 **PASS**（[uep-r2](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)）。≠ S5；≠ 功能合同收口；≠ 可上线 |

## 来源与背景

2026-12-02，委托人在本机 Docker demo 复现：每次进入 `/admin/usage`（使用概况；同菜单含「数据访问」「界面使用」两 Tab）卡顿。

已核实（真实前台浏览器；账号 `xingchen`；规模水位已灌、配置 Agent ≈508）：

- **同菜单联合测**（硬进默认「数据访问」→ 等齐 → 再切「界面使用」）**10 次**：
  - 数据访问就绪 wall **min ≈ 2969／avg ≈ 3417／max ≈ 4107 ms**；
  - 切「界面使用」**avg ≈ 21 ms**（接口 `ui-usage/overview` 通常 **5–11 ms**）；
  - 两 Tab 都看完 **avg ≈ 3438 ms**。
- 默认 Tab「数据访问」并行打：
  - `GET /api/admin/governance/overview?hours=168`（≈5 KB，却常 **2.5–4 s**）；
  - `GET /api/admin/governance/agents?hours=168`（**≈204 KB／508 行**，前端只 `slice(0, 10)`，且不消费 p95／topDenied）；
  - `GET /api/admin/governance/tokens?hours=168`。
- React Query 默认 `staleTime=0`：同会话暖缓存可让页壳秒出，但冷进／硬刷新仍每次被三接口拖住；agents 路径另有 p95 N+1 同步 SQLite；三接口重复 `readAccessConfig`。
- 「界面使用」单独硬进空闲时通常亚秒；卡顿主因是同页默认「数据访问」热路径，不是界面 Tab 渲染。
- **对审／定稿**：v0.1–v0.3 对审点已吸收；委托人 2026-12-02 明示「确认定稿」→ **v1.0／S2**。
- **开发授权**：委托人 2026-12-04 明示「授权开发落地」→ **S3**；续作 overview／tokens 冷路径。
- **S4**：委托人 2026-12-05 明示「推进到 S4 即可」→ **实现已落地／待验收**。2026-12-06 测试台重验 **PASS**（uep-r2）；阶段仍 S4（未升 S5）；≠ 功能合同收口；≠ 可上线。

与既有使用概况功能正交：本条只约束**进入时延、载荷／CPU 纪律、缓存单飞与双 Tab 联合可用性**，不改统计口径语义。

## 期望方向

- **SPA 暖进入**：使用概况相关 query `staleTime≥60s`；同窗再进可 0 打 governance 三接口。
- **排行投影**：显式 `limit`／`projection=rank` → TopN=10 lean 行，并**跳过** p95／topDenied 查询；**无参保持全量**（跨页对账）。
- **服务端保护**（对标 REQ-0154）：overview／agents／tokens 短 TTL≤60s + 进程内 single-flight；同窗避免重复解析 access.yaml。
- **诚实 primaryReady**：绑 `governance-stats-time`≠未知 + 资产卡非首帧 unavailable；加载中不得假装空／不可用。
- **同菜单双 Tab**联合验收；冷 miss 预算相对基线实质下降（见 Spec SC-05），不得只靠暖缓存宣称完成。
- **主路径仍可用**：合法治理用户仍能打开使用概况、切换两 Tab、改 24h／7d 窗；已授权 MCP 问数仍成功。

## 边界与关联

- 不改 Agent 名册页（`/admin/agents`）全量列表合同；本条只约束使用概况消费的 governance 读路径。
- 不把无参 `governance/agents` 默认改为 TopN。
- 不删除规模档造数；不以「清 UAT Agent」代替性能合同。
- 不新增／改名一级／二级菜单或页内 Tab（两 Tab 已存在；本条不改 IA）。
- 不以「只加 skeleton／只设 staleTime、后端仍全量＋N+1＋无缓存」写成完成。
- 不把 MCP 问数热路径基准（P1-78）改写为本条出口。
- 同族进入性能：[REQ-0154](REQ-0154-access-map-enter-perf.md)、[REQ-0158](REQ-0158-enabled-tables-enter-perf.md)、[REQ-0145](REQ-0145-admin-list-first-page.md)。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-admin-usage-enter-perf-spec.md) · [Plan](../../plans/lucy-20261202-admin-usage-enter-perf-plan.md) · [UAT](../../qa/uat/suites/admin-usage-enter-perf/suite.md)
