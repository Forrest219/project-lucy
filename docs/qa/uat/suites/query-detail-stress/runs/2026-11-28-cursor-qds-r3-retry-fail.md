# UAT-SUITE-QUERY-DETAIL-STRESS — 2026-11-28 retry（`baselineRevision=3`）FAIL

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-DETAIL-STRESS`／**QDE-STRESS-B** |
| 基准 | `baselineId=QDE-STRESS-B`，`baselineRevision=3`（与污染跑次 r3 同基准；本跑为**干净复跑**） |
| 环境 | scale＋Hive R0 PASS 无 SKIPPED；`compose-lucy-1`；`gitSha=9b88e354` dirty |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 身份 | 15× MCP-PERF Token |
| 慢臂 | `slow-mysql`／`v_sleep_45|60`（`coPressure.S1`） |
| 证据 | [`inbox/2026-11-28-qds-stress-evidence-r4.json`](../../../../../inbox/2026-11-28-qds-stress-evidence-r4.json) · [`…-verdict.json`](../../../../../inbox/2026-11-28-qds-stress-evidence-r4-verdict.json) · [`inbox/qds-r4-run.log`](../../../../../inbox/qds-r4-run.log) · [`inbox/qds-r4-watchdog.log`](../../../../../inbox/qds-r4-watchdog.log) |
| 窗长 | warmup 120s／steady 900s／cooldown 120s |
| 环境完整性 | **StartedAt 全程稳定**（`2026-11-28T03:17:18Z`）；watchdog **无 POLLUTION**；steady **无**「停收新请求」／`fetch failed`（对比 [污染 r3](2026-11-28-cursor-qds-r3-fail.md)） |

## 门禁

| 线 | 结果 | 备注 |
|---|---|---|
| ST-01 | PASS | `measures_required=0`；`detailMode` 样本=1440 |
| ST-02 | **FAIL** | 累计明细行 **4799** ≪ 50000 |
| ST-03 | **FAIL** | 探针 steady 成功率 **0.271** ＜ 0.95；p95 2041 ≤ 1.5×warmup 2099（延迟门过） |
| ST-04 | PASS | M5/M6 **0.985**（958/973） |
| ST-05 | PASS | 慢臂 ≥3s 样本 **34** |
| ST-06 | PASS | 覆盖与份额达标；maxShare=0.187 |
| ST-07 | PASS | M10 **958/958** |
| ST-08 | PASS | health 异常 **0/76** |
| ST-09 | PASS | 预算触顶 108；无盲重试主张 |

## 归因（干净窗）

- **非环境打断**：与污染 r3 不同；worker 层 steady 成交约 **92.7%**（7230/7798），失败桶仅为 `tool_is_error`／`question_budget_exhausted`。
- **ST-02**：明细臂按 `region` 聚合，单次成功约 **4 行**（全区域）或过滤后 **1 行**；即便数百次成交也到不了 5 万行门限——偏 **门限／形态标定** 与当前 detail-escape 形状不匹配（r1 曾到 9 万行，形态或 limit 不同）。
- **ST-03**：探针成功率低，但同窗分析／会话／health／慢臂均 PASS，worker 成交高——更像 **探针臂在慢臂共压下的成交／判定** 问题，而非整栈停收。
- ≠ lean QDE PASS；≠ 可上线；**不回滚** P1-89 S5。

## 判定

**FAIL**（仅 ST-02／ST-03）。有效干净跑次；相对污染 r3，ST-04／06／07／08 已恢复 PASS。
