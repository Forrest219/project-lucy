# UAT-SUITE-QUERY-DETAIL-STRESS — 2026-11-28（`baselineRevision=3`）FAIL

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-DETAIL-STRESS`／**QDE-STRESS-B** |
| 基准 | `baselineId=QDE-STRESS-B`，`baselineRevision=3`（H2 退役；`hiveMeta=0`；`targetInFlight=15`；慢臂＝`coPressure.S1`／`slow_gauge`） |
| 环境 | scale＋Hive HS2（R0 PASS，605 表）；demo `compose-lucy-1`；`gitSha=9b88e354` dirty；digest `sha256:54defcb1…` |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp` |
| 身份 | 15× MCP-PERF Token（`../.lucy-secrets/mcp-perf-tokens.json`，证据只留 sha256 前 12 位指纹） |
| 慢臂 | MySQL `slow-mysql`／`v_sleep_45|60`（首字节≈45s 标定；降级授权替代 H1） |
| 证据 | [`inbox/2026-11-28-qds-stress-evidence-r3.json`](../../../../../inbox/2026-11-28-qds-stress-evidence-r3.json) · verdict [`…-verdict.json`](../../../../../inbox/2026-11-28-qds-stress-evidence-r3-verdict.json) · 日志 [`inbox/qds-r2-run.log`](../../../../../inbox/qds-r2-run.log) |
| 窗长 | warmup 120s／steady 900s／cooldown 120s（约 19.2 min 墙钟） |

## 门禁

| 线 | 结果 | 备注 |
|---|---|---|
| ST-01 | PASS | `measures_required=0`；`detailMode` 样本=1197 |
| ST-02 | **FAIL** | 累计明细行 **3991** ≪ 门限 50000（快臂大量 5xx／断连，成交行不足） |
| ST-03 | **FAIL** | 探针 steady 成功率 **0.273** ＜ 0.95；p95 2221ms ≤ 1.5×warmup 2080ms（延迟门过、成功率崩） |
| ST-04 | **FAIL** | M5/M6 成交 **800/64112≈0.012**；主因 `http_5xx`（停收新请求）＋`other`（`fetch failed`） |
| ST-05 | PASS | 慢臂 ≥3s 首字节样本 **34**（`coPressure.S1` 真成交；多数 S1 调用亦被停收／断连刷掉） |
| ST-06 | **FAIL** | M10／M11 份额 0.003／0.004 ＜ `minSharePerActiveScenario`（会话槽位少＋失败风暴） |
| ST-07 | **FAIL** | M10 成功率 798/1094≈0.73 ＜ 0.95 |
| ST-08 | **FAIL** | health 异常 **2/76**（短暂非 ok） |
| ST-09 | PASS | 预算触顶 90 次；仅逃生重试，无盲重试风暴主张 |

## 关键观察

- R0：`uat:scale-baseline` PASS 且无 SKIPPED；开跑前 health=`ok`／ktx=`ready`；`slow-mysql` 冒烟 `v_sleep_45` ≈45.6s 成交。
- Steady 窗主失败文案：**「服务正在停止接收新请求，请在服务恢复后重试。」**（`http_5xx`≈196k）与 **`fetch failed`**（`other`≈151k）——执行面进入停收／连接失败，非语义形状回归。
- 全窗约 **355878** 次记账调用；ok 仅 **7865**。慢臂证明路径有效（ST-05），但同窗混压下快臂与探针被拖垮。
- ≠ lean QDE PASS；≠ 功能合同收口回退；≠ 可上线；≠ IMC／REQ-0119 容量收口。

## 判定

**FAIL**（ST-02／03／04／06／07／08）。相对 r1：慢臂已切 `slow_gauge` 且 ST-05 过；失败面从「探针 p95 膨胀＋分析差一线」转为「steady 停收新请求主导的成交崩盘」。

复跑建议：查 self-heal／MCP 容量／停收触发条件；压测窗禁止与会拖垮入口的运维动作重叠；考虑限速 worker 或拉长 `CALL_TIMEOUT` 退避，避免失败热环刷爆停收闸。
