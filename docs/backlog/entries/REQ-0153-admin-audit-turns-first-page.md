# REQ-0153 访问日志问询列表第一页打开

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0153` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-01 明示终稿确权（S2，v1.0）、同日明示开发授权（S3）。**实现已落地**（分页读路径＋探针＋等价单测）。UAT 取证未执行（本轮约定不做 docker 重建，规模档浏览器取证留待后续跑次） |

## 来源与背景

2026-12-01，委托人在本机 Docker demo（规模水位）复现：每次进入 `/admin/audit` 卡顿；打开 `?turnId=…` 深链侧边栏也感觉慢。

已核实（浏览器 10 次＋API 对照）：

- 默认时间窗为 **7 天**（`range` 缺省 → `hours=168`）。
- `GET /api/admin/audit/turns` 在列表路径上**先加载窗口内全部 inferred／reported 问询并 enrich，再内存 `slice` 出 50 行**。
- 当时库内约：`audit.sqlite` 1.4GB；`access_log` ≈109 万；**7 天 inferred_turns ≈ 4.8 万**（24h 仅约 160）。
- 进页 p50 ≈ **5.8s**，与 turns API 对齐；行点击开侧边栏本身约 **40ms**；深链卡顿主要是整页仍等慢列表。
- 详情 `GET /turns/:turnId` 约 180ms，不是主因。

与 [REQ-0145](REQ-0145-admin-list-first-page.md) 同族问题（名单第一页），但合同面是访问日志问询页，不得混写。

## 期望方向

- 问询列表默认仍每页 50 行；**服务端真分页**：筛选／搜索后只为当前页 enrich，禁止「全窗 enrich 再切片」冒充完成。
- 页头 `total`／`kindCounts`／摘要不得依赖把整窗问询逐条 enrich；可用 SQL 聚合或等价轻量路径，且**不得挡住第一页返回**。
- 默认时间窗可保持 7 天；本条不以「改默认 24h」代替真分页。
- `?turnId=` 侧边栏详情与列表解耦：详情可用时不要求列表已全窗扫完。
- 筛选／搜索仍覆盖筛选后的全集（能命中第 51 条之后的问询）。

## 边界与关联

- 不改写 [REQ-0127](REQ-0127-audit-evidence-chain-a1.md) 证据主链与导出封存纪律；导出／export-pack 可继续重路径，不在本条「第一页」出口。
- 不改写 [REQ-0136](REQ-0136-audit-trace-async-writer-and-tiering.md) 写入异步化。
- 不改写 [REQ-0145](REQ-0145-admin-list-first-page.md) 五个治理名单。
- 不新增导航一级／二级／页内 Tab。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261201-admin-audit-turns-first-page-spec.md) · [Plan](../../plans/lucy-20261201-admin-audit-turns-first-page-plan.md) · [UAT](../../qa/uat/suites/admin-audit-turns-first-page/suite.md)
