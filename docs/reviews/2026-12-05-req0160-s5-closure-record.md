# REQ-0160 业务 Wiki／业务 Skill 进入性能 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0160 业务 Wiki／业务 Skill 进入性能 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT wse-r1](../qa/uat/suites/wiki-skill-enter-perf/runs/2026-12-02-cursor-wse-r1.md)；[S4 分批 UAT Plan v0.2 B4](../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md) |
| 适用范围 | 功能合同收口（S5.func）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0160-s5-closure-record.md |
| 稳定 ID | REQ-0160 |

## 收口判定

对照规模档 UAT `wse-r1`（Wiki≥300／Skill≥100 水位满足；真实前台；WSE-01–11 全绿）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01／02 | WSE-01／02 | **PASS** | Skill 暖 p50=27ms；0 条 `/api/skills` |
| SC-03／04 | WSE-03／04 | **PASS** | Wiki 暖 p50=24ms；0 条精确 `/api/wiki` |
| SC-05／06 | WSE-05／06 | **PASS** | 冷 Skill／Wiki API 与浏览器均在预算内 |
| SC-07 | WSE-07 | **PASS** | Wiki 单扫探针单测绿 |
| SC-08 | WSE-08 | **PASS** | TTL／staleTime=60s 代码锚点 |
| SC-09 | WSE-09 | **PASS** | 写后列表新鲜可见 |
| SC-10 | WSE-10 | **PASS** | 并发 miss 后 health 仍绿 |
| SC-11 | WSE-11 | **PASS** | 导航可达；已授权 MCP catalog／wiki_search |

→ **功能合同收口（S5.func）**。收口 ≠ 可上线。

## 遗留（外挂，不阻塞本条）

- 本批不重跑 UAT；以 wse-r1 为合同关闭证据。

## 浏览器交互证据记号

- 路由：`/wiki`＋`/skills`
- 视口：1920×1080
- 依据：UAT wse-r1 真实前台 Chrome／Playwright。
