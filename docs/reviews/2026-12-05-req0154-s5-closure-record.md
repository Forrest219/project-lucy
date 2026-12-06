# REQ-0154 访问关系图进入性能 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0154 访问关系图进入性能 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT ame-r2](../qa/uat/suites/access-map-enter-perf/runs/2026-12-02-cursor-ame-r2.md)；[S4 分批 UAT Plan v0.2 B4](../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md)（委托人批准可不重跑 UAT、只做 S5 台账） |
| 适用范围 | 功能合同收口（S5.func）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0154-s5-closure-record.md |
| 稳定 ID | REQ-0154 |

## 收口判定

在现行 Spec 合同下，对照规模档 UAT `ame-r2`（真实前台 Chrome 1920×1080；AME-01–08 全绿）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | AME-01 | **PASS** | 暖进入 resident-line wall p50=40ms ≤800ms |
| SC-02 | AME-02 | **PASS** | 路径 B：0 条 access-map；路径 A：暖 API p50=19ms |
| SC-03 | AME-03 | **PASS** | 并发 5 同键；日志 coalesced；health×3=200；容器 healthy |
| SC-04 | AME-04 | **PASS** | miss／hit `meta.counts` 一致；图区可见 |
| SC-05 | AME-05 | **PASS** | 冷 API p50=1485ms≤6000；浏览器 p50=1831ms≤7000 |
| SC-06 | AME-06 | **PASS** | 无 `pathRefs` 键；约 1.054MB＜1.10MB |
| SC-07 | AME-07 | **PASS** | 改 window→新请求；文案更新 |
| SC-08 | AME-08 | **PASS** | 已授权 MCP 成交；「对照访问日志」深链可用 |

→ **功能合同收口（S5.func）**。收口 ≠ 可上线；发布取证另走 X_REL／`S5.rel`。

## 遗留（外挂，不阻塞本条）

- B 档／target-10k 消费者面复验不在本条（见 REQ-0187 总册边界）。
- 本批不重跑 UAT；以 ame-r2 为合同关闭证据。

## 浏览器交互证据记号

- 路由：`/admin/access-map`
- 视口：1920×1080
- 依据：UAT ame-r2 真实前台 Chrome；本收口记录引用该跑次。
