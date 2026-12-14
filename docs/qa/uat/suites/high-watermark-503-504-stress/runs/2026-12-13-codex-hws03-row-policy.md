# 2026-12-13 HWS-03 行级策略 Tab 与单表搜索（PASS WITH FINDING）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-03 功能 PASS＋admission-pause 503 FINDING；长 SSE 未测** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；2C／4Gi；覆盖层 `rss-waiver`（928／1024） |
| 视口 | 真实前台 Chrome 1920×1080 |
| 驱动 | [`inbox/uat-0143-0202-20261213/hws03-row-policy.mjs`](../../../../../../inbox/uat-0143-0202-20261213/hws03-row-policy.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws03/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws03/report.json) |

## 结论

**PASS WITH FINDING**：行级策略 Tab 可见 69ms（<1s）、5s 内模板 POST=0、预览 POST=0；单表搜索 `requestedOnly=true` 返回 200／677ms（<2s，零 504）。窗口内出现 4 次 `/api/branding` 与 1 次 `/api/admin/ui-usage/page-view` 的 **503**（admission pause，RSS 树 890 MiB），不影响三条 HWS-03 判据，但记 FINDING。长 SSE >35s 能力未具备，记 **NOT RUN**。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 切入行级策略 Tab 页面可见 | **69ms** | PASS（<1s） |
| 5s 内 `/api/admin/row-policy/templates` POST | **0** | PASS |
| 5s 内 `/api/admin/roles/preview-row-policy` POST | **0** | PASS |
| 单表搜索 `requestedOnly=true` | **200**／677ms | PASS（<2s） |
| 零 504 | 0 次 504 | PASS |
| 长 SSE >35s 不断开 | 未具备 | **NOT RUN** |

## FINDING

- admission pause 期间 `/api/branding`（4 次）与 `/api/admin/ui-usage/page-view`（1 次）返回 503；日志 `admission resumed … tree RSS 890 MiB`。
- 与 HWS-01 同源：RSS 树在高水位下触发非关键请求拒绝。HWS-03 判据未要求零 503，但该现象说明控制面仍处于紧内存。

## 未跑

- 长 SSE（公开 MCP 越过 35s、撤权 ≤2s 截断）：**NOT RUN**（需专门慢工具／流式夹具）。
- Tier 2、Tier 3、AWL-01–11：**NOT RUN**。
