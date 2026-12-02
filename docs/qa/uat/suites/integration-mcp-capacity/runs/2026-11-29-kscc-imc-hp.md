# UAT-SUITE-INTEGRATION-MCP-CAP high-pressure run 2026-11-29

| 项 | 值 |
|---|---|
| Suite / 版本 | `UAT-SUITE-INTEGRATION-MCP-CAP` / v1.0-r5 |
| Profile | `high-pressure` ×2＋补跑 `hp02`（`UAT-IMC-HP-*`） |
| 判定 | **PASS**（HP-R0／01／02／03／04／05 全绿；HP-02 由隔离臂证据覆盖） |
| 候选 gitSha / dirty | `ec66aa769f74fa07ada9a8e6fb83fee802b0a8dc`；镜像 `project-lucy:demo`（2026-11-29T14:43Z，合并后运行时，无热补丁） |
| 环境 | 本机隔离 compose 栈 `lucy-imc-uat`（WebUI :55396／MCP :57997）；慢源 `slow-mysql`＋`v_sleep_45/60/90`（复用 ensure-imc-slow-fixture，隔离栈钉容器副本） |
| Task 0 冻结 | [2026-11-28-task0-freeze.md](2026-11-28-task0-freeze.md)，阈值未改（borrowMax=12、T2 主 10／加压 20、窗 ≥60s、CANCEL_HOLD_MS=5000、caps 64MiB/400MiB、sentinel p99=250／连续 3／max=1000） |
| T1 回填（run2） | T1_success=1.00、T1_p95=2598ms（n=20）；OQ-A3 下限 95%／上限 1.5×T1=3897ms |
| Sentinel（run2 主证据） | `inbox/imc-hp-sentinel-1795966766546/`：verdict=**PASS**，samples=9，violations=0 |
| ≠ | 可上线／发布取证 |

## 跑次过程（两次高压＋一次 HP-02，如实记录）

| 轮 | 结果 | 说明 |
|---|---|---|
| run1（15:34–15:37） | HP-R0/01/03/04 PASS；**HP-05 FAIL**；HP-02 BLOCKED | HP-05 违规全部为 `event_loop_max`：同一陈值 2083.5ms 在 tick 0（容器 uptime≈100s，慢源夹具 reindex 期间）即已录入进程生命周期高水位，之后 3 窗重复上报；HTTP p99 全程 ≤37ms、0 错误、0 degraded——启动／重建期伪红，非高压臂所致。HP-02 按设计走隔离臂 |
| HP-02 隔离臂 | **PASS** | `inbox/imc-hp02-body-caps.override.yml`（perResponse=2048）force-recreate lucy；`lucy_read_source(superstore_orders)` 服务端触顶返回机读 `response_too_large`；验后已恢复默认 64MiB/400MiB 并核验 |
| run2（恢复默认 caps、干净启动 eventLoop max=121ms 后重跑） | **全绿** | 下表以 run2 为判定证据；run1 原始日志保留于 `/private/tmp/lucy-imc-uat-hp.log` |

## 用例判定（run2）

| ID | 判定 | 证据摘要 |
|---|---|---|
| UAT-IMC-HP-R0 | **PASS** | health 形状＋慢源命中＋T1：success=1，p95=2598ms（n=20） |
| UAT-IMC-HP-01 | **PASS** | `peakActive=12=borrowMax`；第 13 路重查询拒（`question_budget_concurrency_exceeded`）；轻工具 `lucy_read_source` 拒（`query_concurrency_exceeded`）；`workloadDelta=2`；interactive 探针成交 |
| UAT-IMC-HP-02 | **PASS**（隔离臂） | caps=2048；`lucy_read_source_orders` 触发机读 `response_too_large`；默认 caps 验后已恢复 |
| UAT-IMC-HP-03 | **PASS** | 主档 inflight≈10、窗长 62.19s（≥60s）；t2Success=1、p95=785 ≤ 1.5×T1（3897）；加压 burst 12 路 12.0s informational |
| UAT-IMC-HP-04 | **PASS** | 停压排空＋wait=41152ms ≥ hold+5s（10000）；`activeAfter=0`；E/I 恢复成交 |
| UAT-IMC-HP-05 | **PASS** | sentinel 全程 PASS（samples=9、violations=0） |

## Findings

| ID | 严重度 | 说明 | 处置 |
|---|---|---|---|
| HP-F3 | 观察 | run1 HP-05 的 event_loop 高水位伪红（启动／reindex 窗录入生命周期 max，哨兵按「单次 max」规则持续重复报同值） | 已用干净启动重跑闭合；哨兵 max 语义的启动窗归属可作套件维护观察项，不影响本次判定 |
| HP-F4 | 观察 | HP-01 第 13 路重查询拒绝 reason 延续 `question_budget_concurrency_exceeded`（与 2026-11-28 HP-F2 同型） | 保持观察；容量墙（workload scope＋轻工具拒＋interactive 成交）证据充分 |

## 声明

高压收口门禁用例全绿（HP-02 以隔离臂证据计入）。**≠ 可上线／发布取证**（发布取证另轨）。
