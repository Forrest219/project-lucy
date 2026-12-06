# REQ-0156 发布内容扫描热路径 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0156 发布内容扫描热路径 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0.1；[UAT pcs-r1](../qa/uat/suites/publish-content-scan-hotpath/runs/2026-12-02-cursor-pcs-r1.md)；[S4 分批 UAT Plan v0.2 B4](../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md)；承接 REQ-0150 外挂绝对墙钟 |
| 适用范围 | 功能合同收口（S5.func）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0156-s5-closure-record.md |
| 稳定 ID | REQ-0156 |

## 收口判定

对照规模档 UAT `pcs-r1`（pending=541≥200；真实前台 Chrome；PCS-01–07 关闭）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | PCS-01 | **PASS** | 热 quiet p50=18.2ms≤40 且 ≤冷 p50×50% |
| SC-02 | PCS-02 | **PASS** | 增量哈希一致性单测 16/16 |
| SC-03 | PCS-03 | **PASS** | 无假零；旁路／写闸锚点单测绿 |
| SC-04 | PCS-04 | **PASS** | 工作台非空 diff 可见（541 待同步） |
| SC-05 | PCS-05 | **PASS** | gzip／br `Content-Encoding` 均有 |
| SC-06 | PCS-06 | **PASS** | 已授权 MCP `lucy_query` 成交 |
| SC-07 | PCS-07 | **PASS** | evidence 热路径连续打开显著低于冷首扫 |

→ **功能合同收口（S5.func）**。收口 ≠ 可上线。

## 遗留（外挂，不阻塞本条）

- 概览其它并行刷新路径体感再提速不在本条。
- 本批不重跑 UAT；以 pcs-r1 为合同关闭证据。

## 浏览器交互证据记号

- 路由：`/publish/workbench`
- 视口：1920×1080
- 依据：UAT pcs-r1 真实前台 Chrome。
