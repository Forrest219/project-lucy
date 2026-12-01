# REQ-0154 访问关系图进入性能

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0154` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-01 明示「授权开发」。**开发授权已发生**（仅限本轮验证范围：代码＋单测；无 Docker 重建／UAT）。UAT 取证与可上线仍未授权 |

## 来源与背景

2026-12-01，委托人在本机 Docker demo（规模水位）复现：每次进入 `/admin/access-map`（访问关系图）卡顿。

已核实（浏览器 10 次冷进入＋API／载荷对照）：

- 页壳（`h1`「访问关系图」）约 **40ms**；可交互（`access-map-resident-line`＋API 完成）**p50 ≈ 4.4s／avg ≈ 4.8s／max ≈ 5.9s**。
- 每次进入都打 `GET /api/admin/access-map`；响应体固定约 **1.30MB**（约 1338 nodes／814 edges；含 `render` 与前端未引用的 `pathRefs`）。
- 服务端每次全量 `buildAccessMap`（`loadGrantSide`＋`loadAccessSide`／`buildBandED`），无短缓存、无同键单飞；加压时可见 **9–55s** 尖刺，并曾导致 demo 容器健康检查掉线重启（非 OOM）。
- 规模档授权面本身很大（约 180 Agent／524 Token／552 表／1553 授权路径），是构图成本的放大器，不是单独的前端 SVG 主因。

与既有访问关系图功能合同（桑基语义／空态／词表等）正交：本条只约束**进入时延与存活**，不改图语义口径。

## 期望方向

- **同筛选暖进入**（短 TTL 内）：服务端命中缓存或等价单飞结果；浏览器至 resident-line 亚秒级可用；禁止每次全量重构图打满数秒。
- **前端**对同一 `queryKey` 设合理 `staleTime`，避免离开再进立刻强制全量 refetch 叠加热路径。
- **同键并发（进程内）**：多个相同查询至多触发一次全量构建（single-flight），避免打挂事件循环／健康检查。
- **默认 HTTP 响应**在序列化层删除 `pathRefs` 字段（不改 `buildAccessMap` 内部返回、不置空 `[]`）；`nodes`／`edges`／`render`／计数口径保持图合同可读。
- 冷启动（缓存未命中）允许仍需全量构建，但不得比本条登记的规模档基线更差，且不得靠 lean／缩授权面冒充通过。

## 边界与关联

- 不改写已收口访问关系图语义 Spec（空桑基、词表、confirmed-only、桑基还原、echo 等）的图状态／计数口径。
- 不删除规模档造数；不以「清 UAT Agent」代替性能合同。
- 不新增导航一级／二级／页内 Tab。
- 不把 MCP 问数热路径基准（P1-78）改写为本条出口。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261201-access-map-enter-perf-spec.md) · [Plan](../../plans/lucy-20261201-access-map-enter-perf-plan.md) · [UAT](../../qa/uat/suites/access-map-enter-perf/suite.md)
