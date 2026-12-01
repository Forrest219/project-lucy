# REQ-0158 启用表范围进入性能

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0158` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-02 明示「授权定稿」（Spec／Plan／UAT **v1.0**）。开发授权未获得；UAT NOT RUN。≠ 功能合同收口；≠ 可上线 |

## 来源与背景

2026-12-02，委托人在本机 Docker demo 复现：每次进入 `/connections/enabled-tables`（启用表范围）卡顿。

已核实（真实前台浏览器；账号 `xingchen`；规模水位已灌、连接数 **12**）：

- SPA 从 `/overview` 再进启用表范围 **10 次**：网络落定 wall **min 741／avg 1165／max 3003 ms**；几乎每次都打 **`GET /api/connections` + 约 12 路 `GET /api/connections/:id/tables`**。
- React Query 默认 `staleTime=0`：页壳可先出缓存（约 60–80 ms），但后台仍强制 refetch；用户体感是「每次进入都顿一下」。
- `uat_t3m_scale/tables` 响应约 **40 KB**；`/api/connections` 约 **87 KB**；就绪后稳定 **82** 个 Schema 分组头。
- 服务端 `scannedTableCatalog` 每次请求扫盘读 YAML、无短缓存、无同键单飞；连接数放大后变成 N+1 热路径。
- 主线程 longtask 基本可忽略 → **主因是请求风暴＋清单重建，不是单次 JS 算崩**。

与既有启用表范围功能合同（P1-80 三态诚实、保存／预览 YAML、无效启用等）正交：本条只约束**进入时延与暖路径请求纪律**，不改保存语义与诚实展示口径。

## 期望方向

- **同筛选暖进入**（短 TTL 内）：壳就绪 **且** 暖网络可打假（0 条 `/tables` 或全部 ≤300ms）同时成立；前端共享 queryOptions `staleTime≥60s`；读入口进程内 TTL≤60s 缓存与同键单飞；**写／迁移强制旁路**；禁负缓存。
- **冷启动**（强制 miss）允许扫盘，防回归水位与基线同量级（网络落定 p50≤2000ms／浏览器 p50≤2500ms），不得靠 lean／删连接冒充。
- **不改**「全部连接」下对全量连接 `useQueries`；连接筛选保持纯前端过滤。
- **P1-80 诚实态守恒**：优化不得把 pending／error 伪装成「缺 Manifest／无效启用」。
- **主路径仍可用**：合法治理用户仍能浏览／筛选／勾选／预览／保存启用表范围；已授权 MCP 问数仍成功。

## 边界与关联

- 不改写已收口 P1-80（`lucy-20261123-enabled-tables-load-state-honesty`）的三态诚实口径。
- 不删除规模档造数；不以「清 UAT 连接」代替性能合同。
- 不新增导航一级／二级／页内 Tab。
- 不以「只加 skeleton、后端仍每次扫盘打满」写成完成。
- 不把 MCP 问数热路径基准（P1-78）改写为本条出口。
- 同族进入性能：[REQ-0154](REQ-0154-access-map-enter-perf.md)（访问关系图）。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-enabled-tables-enter-perf-spec.md) · [Plan](../../plans/lucy-20261202-enabled-tables-enter-perf-plan.md) · [UAT](../../qa/uat/suites/enabled-tables-enter-perf/suite.md)
