# UAT-SUITE-QUERY-DETAIL-STRESS — 2026-11-29（`baselineRevision=5`）PASS

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-DETAIL-STRESS`／**QDE-STRESS-B** |
| 基准 | `baselineId=QDE-STRESS-B`，`baselineRevision=5`（ST-08＝连续 down >60s） |
| 环境 | scale＋Hive 已在栈上（本跑 `QDS_SKIP_SCALE_CHECK=1`；同栈此前 R0 PASS）；`compose-lucy-1` healthy；StartedAt 全程稳定 |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 身份 | 15× MCP-PERF Token |
| 慢臂 | `slow-mysql`／`v_sleep_45|60`（`coPressure.S1`） |
| 证据 | [`inbox/2026-11-29-qds-stress-evidence-r5.json`](../../../../../inbox/2026-11-29-qds-stress-evidence-r5.json) · [`…-verdict.json`](../../../../../inbox/2026-11-29-qds-stress-evidence-r5-verdict.json) · [`inbox/qds-r5b-run.log`](../../../../../inbox/qds-r5b-run.log) · [`inbox/qds-r5b-watchdog.log`](../../../../../inbox/qds-r5b-watchdog.log) |
| 窗长 | warmup 120s／steady 900s／cooldown 120s（`generatedAt=2026-11-29T01:34:37.561Z`） |
| 环境完整性 | 容器 StartedAt **未变**；watchdog **无 POLLUTION** |

## 门禁

| 线 | 结果 | 备注 |
|---|---|---|
| ST-01 | PASS | `measures_required=0`；`grain_row_projection=1305`；`technical_projection=0`；detailMode=1305 |
| ST-02 | PASS | 累计明细行 **227065** ≥ 50000（REQ-0124 行语义） |
| ST-03 | PASS | 探针成功率 **1.000**；steady p95 2739 ≤ 1.5×warmup 2389（cooldown p95 2696） |
| ST-04 | PASS | M5/M6 **869/869=1.000** |
| ST-05 | PASS | 慢臂 ≥3s 首字节样本 **34** |
| ST-06 | PASS | 覆盖与份额达标；maxShare=0.187 |
| ST-07 | PASS | M10 **869/869** |
| ST-08 | PASS | 连续 down 最长 **0ms**（门限 60000）；down 采样 **0/76** |
| ST-09 | PASS | 预算触顶事件 **0** |

## 归因

- 相对 [r4 真明细](2026-11-29-cursor-qds-r4-truedetail-fail.md)：跑器 ST-08 对齐 `passLines`「连续 unhealthy／MCP down **>60s**」后，本干净跑次 health 全绿（0 down），ST-01–09 全 PASS。
- ≠ 可上线；≠ 替代 lean QDE／IMC 背压合同。

## 判定

**PASS**（`baselineRevision=5`；干净跑次；ST-08 复验闭合）。
