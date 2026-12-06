# REQ-0153 访问日志问询列表第一页打开 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0153 访问日志问询列表第一页打开 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT aat-r13](../qa/uat/suites/admin-audit-turns-first-page/runs/2026-12-02-cursor-aat-r13.md)；[S4 分批 UAT Plan v0.2 B4](../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md) |
| 适用范围 | 功能合同收口（S5.func）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0153-s5-closure-record.md |
| 稳定 ID | REQ-0153 |

## 收口判定

对照规模档 UAT `aat-r13`（真实前台 Chrome 1920×1080；默认 7 天问询水位满足套件；AAT-01–08 全绿）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | AAT-01 | **PASS** | API p50=190ms≤800；浏览器进页 p50=321ms≤1500 |
| SC-02 | AAT-02 | **PASS** | `X-Lucy-Audit-Enriched-Turns:50`；未对全窗 ≥10k 同级 enrich |
| SC-03 | AAT-03 | **PASS** | 搜索命中默认序第 51 条并开详情 |
| SC-04 | AAT-04 | **PASS** | `total`／`kindCounts` 全集口径；第一页 50 行 |
| SC-05 | AAT-05 | **PASS** | 深链 meta p50=286ms≤500 |
| SC-06 | AAT-06 | **PASS** | 点行 meta p50=30ms≤200 |
| SC-07 | AAT-07 | **PASS** | 默认仍「近 7 天」；未改成 24h 冒充 |
| SC-08 | AAT-08 | **PASS** | 已授权 MCP catalog 成功；导出／筛选入口可用 |

→ **功能合同收口（S5.func）**。收口 ≠ 可上线。

## 遗留（外挂，不阻塞本条）

- 本批不重跑 UAT；以 aat-r13 为合同关闭证据。

## 浏览器交互证据记号

- 路由：`/admin/audit`（问询列表）
- 视口：1920×1080
- 依据：UAT aat-r13 真实前台 Chrome。
