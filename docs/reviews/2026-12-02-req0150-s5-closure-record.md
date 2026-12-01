# REQ-0150 系统概览待处理事项轻量读取 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0150 系统概览待处理事项轻量读取 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.2；[UAT oal-r1](../qa/uat/suites/overview-action-light/runs/2026-12-01-cursor-oal-r1.md)；委托人 2026-12-02 明示「收口本 spec，新起新的 spec 入需求池，下一期优化」 |
| 适用范围 | 功能合同收口（S5）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-02-req0150-s5-closure-record.md |
| 稳定 ID | REQ-0150 |

## 收口判定

委托人 2026-12-02 明示收口本条，并将「发布内容扫描绝对墙钟／增量哈希／短缓存」另立 **REQ-0156**（下一期）。Spec 修订为 **v1.2**：SC-02 硬门为 spy＋解码 ≤8KiB＋无每文件 `diff`；轻量接口绝对 ≤100ms **移出**本条。

在 v1.2 合同下，对照 UAT r1（规模档 pending=540；真实前台 Chrome 1920×1080）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | OAL-01 | **PASS** | `primaryReady` p50 ≈254ms ≤300ms（n=10） |
| SC-02 | OAL-02 | **PASS**（v1.2） | spy 6/6；解码 166B；无 `files[].diff`；`apiMs` p50≈101ms **仅观测**，绝对预算归 REQ-0156 |
| SC-03 | OAL-03 | **PASS** | count=540 与 digest 双方一致 |
| SC-04 | OAL-04 | **PASS** | 工作台 `dataforai.yaml` 非空 diff 可见 |
| SC-05 | OAL-05 | **PASS** | gzip／br 均有 `Content-Encoding` |
| SC-06 | OAL-06 | **PASS** | 状态摘要＋MCP 接入区刷新后仍可用 |
| SC-07 | OAL-07 | **PASS** | 已授权 MCP `lucy_query` 成交 |

→ **功能合同收口（S5）**。收口 ≠ 可上线；发布取证另走 X_REL。

## 遗留（外挂，不阻塞本条）

- 轻量路径仍每次全量 `scanPublishContent`（整文件读＋SHA-256）；规模档墙钟贴 ~100ms → **REQ-0156**
- 概览刷新另有 project／sources／agents／eval 并行；整钮体感再提速不在本条
- r1 在 **v1.1** 口径下曾记套件 NOT PASS（OAL-02 时延）；**以本收口与 Spec v1.2 为准重判合同关闭**，历史跑次文件保留不改写实测数字

## 浏览器交互证据记号（交互合同门禁）

- 路由：/overview
- 视口：1920×1080
- 依据：UAT oal-r1 真实前台 Chrome；本收口记录引用该跑次。

E1：通过
E2：通过
E3：通过
E4：通过
E5：通过
E6：通过
E7：通过
E8：通过
E9：通过
