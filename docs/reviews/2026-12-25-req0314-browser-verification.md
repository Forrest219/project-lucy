# REQ-0314 真实前台浏览器验证证据（`E1`–`E18`）

| 字段 | 值 |
| --- | --- |
| 关联需求 | `REQ-0314`（`v0.45.0` 同列车非核心跟踪） |
| 关联 Spec / Plan | [Spec](../specs/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-spec.md) · [Plan](../plans/lucy-20261225-req0314-audit-sql-pagination-and-large-window-guardrails-plan.md) |
| 合同路由 | `/admin/audit、/admin/access-map` |
| 视口与模式 | 真实前台 Google Chrome `1920×1080`（`headless: false`，`dpr=1`，`Asia/Shanghai`），隔离 Docker `scale` 档（2C/2Gi，复用 100 万审计行卷） |
| 跑次来源 | PR1 Wave 1–2（`72c10c48`）：[PR1 R3 报告](../qa/uat/suites/req0314-audit-sql-pagination/runs/2026-12-25-req0314-pr1-scale-r3/report.md)（`E1`–`E9`）；PR2 Wave 3（`3396c511`）：[PR2 R6 报告](../qa/uat/suites/req0314-audit-sql-pagination/runs/2026-12-25-req0314-pr2-scale-r6/report.md)（`E10`–`E18`） |

## 逐项验证结果（`/admin/audit`：`E1`–`E9`；`/admin/access-map`：`E10`–`E18`）

- E1：通过 — `/admin/audit` 默认 7 天首屏加载，真实前台 Chrome `1920×1080` 渲染正常（PR1 R3 报告 `01-audit-default.png`，浏览器 `1264 ms`，独立 API `1258 ms`，`pageerror=0`）。
- E2：通过 — 无匹配筛选条件空态渲染清晰，无错误横幅（PR1 R3 报告 `02-audit-empty.png`）。
- E3：通过 — 切换至 30 天时间窗（≥250,000 行）Turns/Calls 双视图加载成功无 5 万行拦截报错（PR1 R3 报告 `03-audit-30d.png`，浏览器 `2090 ms`，独立冷 Worker 同窗 API `2066 ms`）。
- E4：通过 — 32 天超窗不可重试 `400 AUDIT_TIME_RANGE_EXCEEDED` 展示顶部错误横幅与「切回 7 天」按钮，且 65 s 内自动轮询停止（0 次重复请求；PR1 R3 报告 `04-audit-error-32d.png`）。
- E5：通过 — 30 天大窗下翻页携带首屏 `readToken` 与冻结时间窗，无 `400 AUDIT_TRACE_QUERY_INVALID`（PR1 R3 报告 `05-audit-pagination.png`，API 翻页 `51–208 ms`）。
- E6：通过 — 30 天大窗（>50,000 行）Calls 与 Turns 双视图均完整返回与展示（PR1 R3 报告）。
- E7：通过 — `deliveryState` 派生维度触发有界预算降级（`status: "unavailable"`）或 `partialScan: true` 时展示温和弱提示且不阻断主列表（PR1 R3 报告）。
- E8：通过 — 时间窗、视图切换、筛选栏与翻页控件组响应正常（PR1 R3 报告）。
- E9：通过 — 列表汇总计数、页码与时间窗口径决定信息完整可见（PR1 R3 报告）。
- E10：通过 — `/admin/access-map` 默认 168h 首访加载，空节点图态亦渲染常驻决定行（PR2 R6 报告 `01-access-map-default.png`，浏览器 `1936 ms`，页面 API `1920 ms`，独立暖 API `14 ms`，`pageerror=0`）。
- E11：通过 — 非匹配 `agent=__uat_nonexistent_agent__` 筛选空态文案清晰且无错误横幅（PR2 R6 报告 `05a-access-map-filter-empty.png`，浏览器 `321 ms`，独立 API `3.6 ms`）。
- E12：通过 — 点击「近 30 天」实时冷切 `window=720h` 返回 `200` 并切换至 30 天数据表（PR2 R6 报告 `02-access-map-30d.png` 浏览器 `1304 ms`/API `1291 ms`、`02b-access-map-30d-table.png` 浏览器 `2014 ms`/API `2005 ms`）。
- E13：通过 — 非法 `window=bogus` 返回中文错误横幅与 `重试` 按钮，点击重试再次返回预期 400（PR2 R6 报告 `04-access-map-error.png`，浏览器 `59 ms`，无非预期 `console.error`）。
- E14：通过 — 168h 非匹配 Agent 的 0 行小时明细渲染专用空态提示（PR2 R6 报告 `05b-access-map-filter-table-empty.png`，浏览器 `273 ms`，独立 API `5.4 ms`）。
- E15：通过 — 30 天（>50,000 审计行窗口）关系图与小时明细均零错误加载（夹具授权面 `partial` 为 0 节点/0 行；PR2 R6 报告 `02-access-map-30d.png`、`02b-access-map-30d-table.png`）。
- E16：通过 — 受控 `page.route` 在实时 200 响应基底上注入列截断（42/24/24）与小时明细截断（2001/2000/1），页面同时渲染 `access-map-truncation-notice` 与 `access-map-detail-truncation-notice`（PR2 R6 报告 `03-access-map-truncation.png`，浏览器 `153 ms`）。
- E17：通过 — 时间窗切换、视图 Tab、Schema 层/问询种类/访问等级/Agent/连接筛选与「对照访问日志」深链控件组完整可用（PR2 R6 报告 `02-access-map-30d.png`）。
- E18：通过 — 窗口范围、快照覆盖率与 `config/policy` 哈希、计数与截断上限说明等决定信息在默认、30 天与截断态均完整渲染（PR2 R6 报告 `01`/`02`/`02b`/`03`）。

> 本文件汇总前台浏览器交互合同验证（`E1`–`E18`）证据；叠加 PR3（Wave 4 `ASPG-12` P2 长尾清理，无前端变更，见 [PR3 ASPG-12 报告](../qa/uat/suites/req0314-audit-sql-pagination/runs/2026-12-25-req0314-pr3-lean-aspg12/report.md)），`REQ-0314` 全套件 UAT 判定 `PASS` 并推进至 `S5` 功能合同收口（≠ 可上线）。
