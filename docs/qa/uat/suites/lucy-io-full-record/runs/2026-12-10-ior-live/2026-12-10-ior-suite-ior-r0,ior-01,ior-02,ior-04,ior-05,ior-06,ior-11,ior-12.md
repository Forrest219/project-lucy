# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 全量 IOR 探针矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 全量探针矩阵跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case IOR-R0,IOR-01,IOR-02,IOR-04,IOR-05,IOR-06,IOR-11,IOR-12` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-live/2026-12-10-ior-suite-ior-r0,ior-01,ior-02,ior-04,ior-05,ior-06,ior-11,ior-12.md` |

## 判定

**SUITE_PASS_EXCEPT_SKIPPED（≠ 整套 PASS）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-R0 | PASS | 全部子检查通过 |
| IOR-01 | PASS | 全部子检查通过 |
| IOR-02 | PASS | 全部子检查通过 |
| IOR-04 | PASS | 全部子检查通过 |
| IOR-05 | PASS | 全部子检查通过 |
| IOR-06 | PASS | 全部子检查通过 |
| IOR-11 | PASS | 全部子检查通过 |
| IOR-12 | SKIPPED | skipped:委托人指示 optimization-ab 不做 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55176 |
| mcp | http://127.0.0.1:57882/mcp |
| container | lucy-demo-lucy-1 |
| wideSource | superstore_wide_30d |

## IOR-R0 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| health_ok | PASS |  | {"gitSha":"9d62207a2e68cd0ea916e317e1905f5c1a4832f3","webui":"http://127.0.0.1:55176","mcp":"http://127.0.0.1:57882/mcp","container":"lucy-demo-lucy-1","step0":"Spec 附录 A / inbox/20261210-ior-step0-ep-inventory.md"} |

## IOR-01 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| mcp_accepted | PASS |  | {"status":200} |
| dims_recorded | PASS |  | {"dimHits":35} |
| credential_masked | PASS |  | {"sample":"{\"connectionId\":\"demo-mysql\",\"dimensions\":[{\"field\":\"superstore_wide_30d.dim_01\"},{\"field\":\"superstore_wide_30d.dim_02\"}"} |
| ingress_and_op | PASS |  | {"request_id":"ior-01-9904","outcome":"error","args_exec":"{\"connectionId\":\"demo-mysql\",\"dimensions\":[{\"field\":\"superstore_wide_30d.dim_01\"},{\"field\":\"superstore_wide_30d.dim_02\"},{\"field\":\"superstore_wi |

## IOR-02 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| independent_sha_computed | PASS |  | {"bytes":71832,"sha256":"61710a32f3605eec89a4fd8892d6dda06cb7cbac10a09588bdb6de1f025e0aaa"} |
| audit_truncated_or_smaller | PASS |  | {"auditBytes":4255,"preview":"{\"_lucy_truncated\":true,\"original_bytes\":71929,\"preview\":\"{\\\"connectionId\\\":\\\"demo-mysql\\\",\\\"dimensions\\\":[{\\\"field\\\":\\\"superstore_orders.region\\\"}],\\\"filters\\\ |
| call_completed | PASS |  | {"status":200} |

## IOR-04 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| agent_got_result | PASS |  | {"status":200,"isError":false} |
| audit_ok | PASS |  | {"request_id":"ior-suite-94ae69","outcome":"ok","sql_text":null,"sql_sent":"unknown","sql_exec":"unknown","error_detail_replaced":null,"operation_id":"mcp_47e352f1-7764-49ca-8249-5457204b516b"} |
| sql_fields_present | PASS |  | {"sql_sent":"unknown","sql_exec":"unknown"} |

## IOR-05 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| output_cols_clean | PASS |  | {"bad":[]} |
| s2_mock_upstream_deferred | INFO |  | {"reason":"demo_forbids_mock_upstream; Task8 isolation"} |

## IOR-06 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| tools_call_projection | PASS |  | {"request_id":"ior-suite-794229","ingress_kind":"tools_call","operation_id":"mcp_1c8185ab-b866-4672-b476-0f6eb907b269"} |
| client_m_list | PASS |  | {"entries":7} |

## IOR-11 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| frozen_export_unit_tests_on_branch | PASS |  | {"note":"audit-export-frozen-d14 单测绿"} |
| service_up | PASS |  | {} |

## IOR-12 — SKIPPED

SKIPPED：委托人指示 optimization-ab 不做

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-r0,ior-01,ior-02,ior-04,ior-05,ior-06,ior-11,ior-12.json](./2026-12-10-ior-suite-ior-r0,ior-01,ior-02,ior-04,ior-05,ior-06,ior-11,ior-12.json)。
