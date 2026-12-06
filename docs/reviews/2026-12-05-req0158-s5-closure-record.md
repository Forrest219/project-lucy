# REQ-0158 启用表范围进入性能 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0158 启用表范围进入性能 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT ete-r1](../qa/uat/suites/enabled-tables-enter-perf/runs/2026-12-02-cursor-ete-r1.md)；[ete-r2](../qa/uat/suites/enabled-tables-enter-perf/runs/2026-12-02-cursor-ete-r2.md)；[S4 分批 UAT Plan v0.2 B4](../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md) |
| 适用范围 | 功能合同收口（S5.func）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0158-s5-closure-record.md |
| 稳定 ID | REQ-0158 |

## 收口判定

对照规模档 UAT（连接≥8）：`ete-r1` 关闭 ETE-01–04／06–08；`ete-r2` 关闭原 FAIL 的 ETE-05 冷路径：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01∧SC-02（暖） | ETE-01／02 | **PASS** | 暖 wall p50=104ms；同窗 0 条 tables 网络 |
| SC-03 | ETE-03 | **PASS** | 并发 miss 单飞；health 仍 healthy |
| SC-04 | ETE-04 | **PASS** | miss／hit 键集合一致；写后无脏读 |
| SC-05 | ETE-05（r2） | **PASS** | 强制 miss 网络 p50=404ms≤2000；浏览器 p50=749ms≤2500 |
| SC-06 | ETE-06 | **PASS** | 单连接 500 诚实错误态；筛选区仍可见 |
| SC-07 | ETE-07 | **PASS** | 连接筛选收缩／还原正确 |
| SC-08 | ETE-08 | **PASS** | 导航可达；已授权 MCP 成交 |

→ **功能合同收口（S5.func）**。收口 ≠ 可上线。

## 遗留（外挂，不阻塞本条）

- r1 曾记 ETE-05 FAIL；合同以 r2 复验为准，r1 保留为历史。
- 本批不重跑 UAT。

## 浏览器交互证据记号

- 路由：启用表范围页（`/tables` 族）
- 视口：1920×1080
- 依据：UAT ete-r1＋ete-r2 真实前台 Chrome。
