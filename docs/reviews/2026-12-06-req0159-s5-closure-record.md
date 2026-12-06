# REQ-0159 使用概况进入性能 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0159 使用概况进入性能 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT uep-r2 跑次](../qa/uat/suites/admin-usage-enter-perf/runs/2026-12-06-cursor-uep-r2/report.md)；[Codex 审阅](../reviews/2026-12-04-req0159-admin-usage-enter-perf-codex-review.md) |
| 适用范围 | 功能合同 S5 收口取证（规模档 Agent=565；B 档复验另见 REQ-0187） |
| 输出位置 | docs/reviews/2026-12-06-req0159-s5-closure-record.md |
| 稳定 ID | REQ-0159 |

## 收口判定

对照 Docker 规模档（Agent=565／活跃=555、digest D `sha256:467d9230…`、真实前台 Playwright 1920×1080）跑次 `2026-12-06-cursor-uep-r2`（`UEP-01–10` 全绿）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | UEP-01 | **PASS** | 数据访问 primaryReady `browserMs=52` |
| SC-02 | UEP-02 | **PASS** | SPA 侧栏切回 `/admin/usage`：governance 三接口 `0` 请求，`browserMs=22ms ≤ 300ms` |
| SC-03 | UEP-03 | **PASS** | `limit=10&projection=rank` 返回 10 行（1440B vs 全量 226948B，体积 ↓99.4%），无 p95／topDenied |
| SC-04 | UEP-04 | **PASS** | 冷进 `?view=interface`：ui-usage `57ms ≤ 200ms`，governance 三接口 `0` 请求 |
| SC-05 | UEP-05 | **PASS** | 冷 miss（n=5，1×restart + 4×TTL>60s）：network p50=`1506ms ≤ 2500ms`，browser p50=`1427ms ≤ 3000ms` |
| SC-06 | UEP-06 | **PASS** | 双 Tab 互切仅触发当前 Tab 请求 |
| SC-07 | UEP-07 | **PASS** | 7d→24h 见 `hours=24` 请求；60s 内回 7d 为 `0` 请求 |
| SC-08 | UEP-08 | **PASS** | TTL miss 并发 5 组三接口完成（~1234ms），`/api/health` 200、容器 healthy |
| SC-09 | UEP-09 | **PASS** | 慢网下 `statsReady===false` 呈现诚实 loading，无假空态 |
| SC-10 | UEP-10 | **PASS** | 无参 agents 返回全量 565 行；MCP `lucy_query` 正常成交 |

→ **UAT PASS 已收口（S5）**。

## 浏览器交互证据记号

- 路由：/admin/usage
- 视口：1920×1080
- 依据：UAT `2026-12-06-cursor-uep-r2` 真实前台 Chromium／Playwright 1920×1080

E1：通过
E2：通过
E3：通过
E4：通过
E5：通过
E6：通过
E7：通过
E8：通过
E9：通过
