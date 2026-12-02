# REQ-0160 业务 Wiki／业务 Skill 进入性能

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0160` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-02 明示「授权定稿」（S2／v1.0）＋开发授权已发生（S3）。UAT **PASS**（[wse-r1](../../qa/uat/suites/wiki-skill-enter-perf/runs/2026-12-02-cursor-wse-r1.md)）。≠ 功能合同收口；≠ 可上线 |

## 来源与背景

2026-12-02，委托人在本机 Docker demo 复现：每次进入 `/skills`（业务 Skill）卡顿，并要求对照探查同族 `/wiki`（业务 Wiki）。两者同属「业务上下文」治理列表面，前端同为 React Query 默认 `staleTime=0`，进入即强制全量列表 refetch。

已核实（真实前台浏览器／Playwright；账号 `xingchen`；demo 当时约 **127 Skill／502 Wiki**）：

### `/skills`

- SPA：离开其它页 ≥2.7s 再进（超过服务端 `CACHE_TTL_MS=2000`）**10 次**：`readyMs` p50≈156／p90≈780／max≈932；`GET /api/skills?includeContent=false` **10/10 必发**，api p50≈129／max≈907；响应 ≈75 KB。
- 硬刷新 10 次：ready max≈**16.7 s**（API 尖刺）；轻负载下多数 api≈87–280 ms。
- 服务端：`loadAllSkills` 仅 **2s** TTL；列表仍对全量做 `validateSkill`；缓存命中可至数毫秒，未命中常 80–300 ms，CPU 争用时 **2–4 s＋**。

### `/wiki`

- SPA 同法 10 次：`readyMs` p50≈602／max≈953；`GET /api/wiki` **10/10 必发**，api p50≈573／max≈925；响应 ≈177–202 KB（`access` 字段约占 124 KB）。
- 硬刷新 10 次：ready p50≈763／max≈1141；api p50≈701。
- 连打与间隔 2.7s **均无暖命中**（≈500–800 ms）：`readWikiSummaries` **无列表 TTL**；且 `listWiki` 与 `listWikiDirectories` **并行各扫一遍**。

与既有 Wiki／Skill 编辑、ACL、MCP Resource 合同正交：本条只约束**进入时延、列表读路径缓存／扫盘纪律与暖进入可用性**，不改授权语义或 Markdown 正文合同。

## 期望方向

- **同会话暖进入**（短 TTL／staleTime 内）：`/skills` 与 `/wiki` 离开再进不得每次强制全量扫盘数百分至数千毫秒；浏览器至 primaryReady 亚秒级。
- **服务端**：Skill 列表缓存 TTL 与前端 staleTime 对齐（≥60s 量级，写路径失效）；Wiki 列表读路径消除同请求双扫，并增加有界缓存（写／上传／ACL 变更须失效）。
- **冷启动**允许真实扫盘，但不得劣于本条登记基线，且不得靠 lean／删 Wiki／Skill 造数冒充通过。
- **主路径仍可用**：合法治理用户仍能打开两页、打开详情／编辑入口；已授权 MCP 仍能读可见 Wiki／Skill；已授权问数仍成功。

## 边界与关联

- 不改 Spec 193 Wiki 列表行内 `access` 聚合语义（可优化实现，不得偷偷去掉授权状态字段冒充变快）。
- 不删除规模档 Wiki≥300／Skill≥100 下限；不以「清 UAT 资产」代替性能合同。
- 不新增／改名一级／二级菜单（本条不改 IA）。
- 不以「只加 skeleton、后端仍每次双扫／2s 必 miss」写成完成。
- 不把 MCP 问数热路径基准（P1-78）改写为本条出口。
- 同族进入性能：[REQ-0154](REQ-0154-access-map-enter-perf.md)、[REQ-0158](REQ-0158-enabled-tables-enter-perf.md)、[REQ-0159](REQ-0159-admin-usage-enter-perf.md)、[REQ-0145](REQ-0145-admin-list-first-page.md)。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-wiki-skill-enter-perf-spec.md) · [Plan](../../plans/lucy-20261202-wiki-skill-enter-perf-plan.md) · [UAT](../../qa/uat/suites/wiki-skill-enter-perf/suite.md)
