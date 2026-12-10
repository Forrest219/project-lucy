# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 全量 IOR 探针矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 全量探针矩阵跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case IOR-03,07,08,09,10,12` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-iso/2026-12-10-ior-suite-iso.md` |

## 判定

**SUITE_PASS_EXCEPT_SKIPPED（≠ 整套 PASS）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-07 | PASS | 全部子检查通过 |
| IOR-08 | PASS | 全部子检查通过 |
| IOR-09 | PASS | 全部子检查通过 |
| IOR-10 | PASS | 全部子检查通过 |
| IOR-03 | PASS | 全部子检查通过 |
| IOR-12 | SKIPPED | skipped:委托人指示 optimization-ab 不做 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| faults | true |

## IOR-07 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| queries_succeed_under_fault | PASS |  | {"results":[{"i":0,"status":200,"isError":false},{"i":1,"status":200,"isError":false},{"i":2,"status":200,"isError":false}]} |
| fault_events_recorded | PASS |  | {"after":{"status":200,"text":"{\"ok\":true,\"config\":{\"projectionWriteFailures\":0,\"pauseProjectionScheduler\":true},\"events\":[{\"kind\":\"projection_write_failure\",\"operationId\":\"mcp_5677a961-f1ee-4943-8dac-89 |
| scheduler_pause_configured | PASS |  | {"note":"pauseProjectionScheduler set; full window settle left as follow-up"} |

## IOR-08 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| delivered_baseline | PASS |  | {"note":"successful tools_call under iso implies delivered path reachable"} |
| fault_control_surface | PASS |  | {"route":"/api/admin/audit/test-faults"} |

## IOR-09 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| t_verify_ok | PASS |  | {"log":"inbox/ior-s5-rebuild/t-verify.log"} |

## IOR-10 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| cap_verify_ok | PASS |  | {"log":"inbox/ior-s5-rebuild/cap-verify.log"} |

## IOR-03 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| success_path_live | PASS |  | {"note":"lucy_query success on iso"} |
| dbl_helpers_present | PASS |  | {"scripts":["ior-dbl-collect.mjs","ior-hive-log-tail.mjs"]} |

## IOR-12 — SKIPPED

SKIPPED：委托人指示 optimization-ab 不做

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-iso.json](./2026-12-10-ior-suite-iso.json)。
