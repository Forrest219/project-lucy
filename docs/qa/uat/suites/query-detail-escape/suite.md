# UAT-SUITE-QUERY-DETAIL-ESCAPE — 查数拉数不得强制业务 measures

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-QUERY-DETAIL-ESCAPE` |
| 总账 ID | **P1-89**／REQ-030-110（增量「不得强制业务 measures」）＋ **REQ-0124**（真明细终态） |
| 目标 | 验证：成形拉数可不传业务 `measures` 仍成交；默认成交须为 **grain 行语义**（`detailMode.mode=grain_row_projection`），不得仅按用户维聚合冒充明细；显式业务 measures 分析不回归；`LUCY_QUERY_REQUIRE_BUSINESS_MEASURES`／`LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION` 回退开关可用 |
| 合同回链 | P1-89 Spec §2.4／SC-11–14（逃生史实）· [REQ-0124 Spec](../../../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) SC-TD-01–06（真明细终态） |
| cases | [cases.md](cases.md) |
| runs | [runs/](runs/) |
| mip | **exempt**（形状／门禁／披露语义；问询热路径时延与大明细背压分别归 `UAT-MIP-*`／`UAT-SUITE-INTEGRATION-MCP-CAP`） |

## 必做／可选

| 必做 | 可选 |
|---|---|
| UAT-QDE-R0、UAT-QDE-01～04 | UAT-QDE-05（兼容旧 technical_projection） |

## 边界

- **环境要求**：本机 Docker demo（WebUI `:55176`＋MCP Proxy `:57881`）＋纯 MCP；lean 档即可。demo 现成 `demo-mysql`／`superstore_orders`（或当前栈等价可见源）即可；无专用 fixtures。
- **验收面**：仅 **mcp**（形状诚实）。无 WebUI 浏览器臂。
- **禁止**：用 `UAT-SWH-*` PASS、vitest／CR 冒充本套件 PASS；跑次不得写入凭据明文。
- **不在本套件**：并行／Hive 慢／多形态压力（归姊妹 [`UAT-SUITE-QUERY-DETAIL-STRESS`](../query-detail-stress/suite.md)／**QDE-STRESS-B**）；REQ-0119 流式背压全套（归 `UAT-SUITE-INTEGRATION-MCP-CAP`）；问询性能主档（归 `UAT-MIP-*`）；写诚实（归 `UAT-SUITE-SOURCE-WRITE-HONESTY`）。
- **交叉引用**：本套件 PASS ≠ 压力基准已验 ≠ 0119 PASS。
- **最近跑次**：[2026-11-28-cursor-qde-true-detail](runs/2026-11-28-cursor-qde-true-detail.md) **PASS**（R0／QDE-01–05；真明细）。历史 lean：[2026-11-27](runs/2026-11-27-cursor-qde-lean.md)＝过渡适配史实。
- **≠** 可上线；REQ-0124 功能合同收口见 [收口记录](../../../../reviews/2026-11-28-req0124-s5-closure-record.md)；≠ 整套 QDS PASS。
