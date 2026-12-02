# UAT-SUITE-QUERY-DETAIL-STRESS — 2026-11-29（`baselineRevision=4`）FAIL

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-DETAIL-STRESS`／**QDE-STRESS-B** |
| 基准 | `baselineId=QDE-STRESS-B`，`baselineRevision=4`（REQ-0124 真明细口径） |
| 环境 | scale＋Hive R0 PASS；`compose-lucy-1`；容器 StartedAt 全程稳定 |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 身份 | 15× MCP-PERF Token |
| 慢臂 | `slow-mysql`／`v_sleep_45|60`（`coPressure.S1`） |
| 证据 | [`inbox/2026-11-29-qds-stress-evidence-r4.json`](../../../../../inbox/2026-11-29-qds-stress-evidence-r4.json) · [`…-verdict.json`](../../../../../inbox/2026-11-29-qds-stress-evidence-r4-verdict.json) · [`inbox/qds-r5-run.log`](../../../../../inbox/qds-r5-run.log) · [`inbox/qds-r5-watchdog.log`](../../../../../inbox/qds-r5-watchdog.log) |
| 窗长 | warmup 120s／steady 900s／cooldown 120s |
| 环境完整性 | 容器 StartedAt **未变**；watchdog **无 POLLUTION**（容器重启义） |

## 门禁

| 线 | 结果 | 备注 |
|---|---|---|
| ST-01 | PASS | `measures_required=0`；`grain_row_projection=1189`；`technical_projection=0` |
| ST-02 | PASS | 累计明细行 **207010** ≥ 50000（行语义；对比 r3-retry 伪明细 4799） |
| ST-03 | PASS | 探针成功率 **0.992** ≥ 0.95；p95 2206 ≤ 1.5×warmup 2055（对比 r3-retry 0.271） |
| ST-04 | PASS | M5/M6 **0.997**（792/794） |
| ST-05 | PASS | 慢臂 ≥3s 样本 **30** |
| ST-06 | PASS | 覆盖与份额达标；maxShare=0.187 |
| ST-07 | PASS | M10 **792/794** |
| ST-08 | **FAIL** | health 异常 **6/74**（实现＝任一次 `status≠ok`／取失败即计；口径文案为「>60s 不健康」——实现偏严） |
| ST-09 | PASS | 预算触顶事件 **0**（REQ-0125 自动续窗后无显式 escape 记账） |

## 归因

- **ST-02／ST-03 已闭合**：真明细 grain 投影＋预算自动续窗后，原 r3-retry 仅失败的两线转 PASS。
- **ST-08**：混压下偶发 health 采样失败／非 `ok`；容器未重启、业务门禁其余全绿。≠ 产品主路径不可用主张；跑器 ST-08 与 `passLines`「>60s」文案不一致，单独立项收紧／放宽均可。
- ≠ lean／真明细 QDE 收口回退；≠ 可上线。

## 判定

**FAIL**（**仅 ST-08**）。干净跑次；相对 [r3-retry](2026-11-28-cursor-qds-r3-retry-fail.md)，ST-02／ST-03 已 PASS。
