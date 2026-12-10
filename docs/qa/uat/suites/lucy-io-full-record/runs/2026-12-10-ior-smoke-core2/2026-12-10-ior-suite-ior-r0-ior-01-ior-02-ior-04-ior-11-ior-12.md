# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 全量 IOR 探针矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 全量探针矩阵跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case IOR-R0,IOR-01,IOR-02,IOR-04,IOR-11,IOR-12` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-smoke-core2/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.md` |

## 判定

**SUBSET_RUN_FAIL（未跑 IOR-03、IOR-05、IOR-06、IOR-07、IOR-08、IOR-09、IOR-10；≠ 整套结论）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-R0 | FAIL | health_data_ready:health_not_ready |
| IOR-01 | BLOCKED | precondition:fixture_W_not_mounted |
| IOR-02 | BLOCKED | precondition:fixture_L_wide_source_not_mounted |
| IOR-04 | FAIL | ok_client_received_result:baseline_query_failed；oversize_summary_keeps_prepared_content:output_summary_lost_prepared_content |
| IOR-11 | PASS | 全部子检查通过 |
| IOR-12 | SKIPPED | skipped:委托人指示 optimization-ab 不做 |
| IOR-01-post-fault-recheck | BLOCKED | precondition:fixture_W_not_mounted |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| imageId | sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda |
| gitSha | a2b44ad8b81a9fbcb046bbea58fdecca7980e851 |
| worktreeHead | fb3be503b7c1d73714c5ea0ecea99dcf0e1799d7 |
| isolatedContainer | lucy-ior-uat-lucy-1 |
| adminLogin | true |
| faultsRoute | available |
| dbl | enabled |
| runTag | 328e1b |

## IOR-R0 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| health_data_ready | FAIL | health_not_ready | {"status":"degraded","ktxReady":true} |
| docker_healthy | PASS |  | {"imageId":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda","health":"healthy","running":true,"imageTag":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda"} |
| image | INFO |  | {"imageId":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda","imageTag":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda"} |
| versions | INFO |  | {"gitSha":"a2b44ad8b81a9fbcb046bbea58fdecca7980e851","gitDirty":true,"lucyVersion":"0.41.0","bundledKtxVersion":"0.16.0","worktreeHead":"fb3be503b7c1d73714c5ea0ecea99dcf0e1799d7","imageMatchesWorktreeHead":false} |
| endpoints | INFO |  | {"webui":"http://127.0.0.1:55186","mcp":"http://127.0.0.1:57892/mcp","container":"lucy-ior-uat-lucy-1"} |
| ktx_version_locked | PASS |  | {"version":"0.16.0"} |
| audit_schema_new_columns | PASS |  | {"missing":[]} |
| mcp_session_established | PASS |  | {"status":200} |
| identity_label | INFO |  | {"userId":"demo_agent","tokenLabel":"p0-demo","actorId":null,"catalogOk":false} |
| step0_locked_conclusions | INFO |  | {"A.1_EP":"读出面清单见 Spec 附录 A.1（A 档 error_detail 族／B 档 Lucy 自有原因／C 档输入类）","A.2_sql_text_position":"KTX 0.16.x：result.structuredContent.sql；lucy_explain_query 非 Hive 无 sql_text","A.3_db_exec_failure":"KTX 0.16.0 执行失败不返回 SQL |
| fault_switch | INFO |  | {"containerEnv":"1"} |

## IOR-01 — BLOCKED

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| precondition | BLOCKED | fixture_W_not_mounted | {"source":"superstore_wide_30d","readSourceError":true,"all30DimsVisible":false,"hint":"node scripts/uat/ior-wide-fixture.mjs bootstrap && mount，并让 Lucy 重新加载"} |

## IOR-02 — BLOCKED

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| precondition | BLOCKED | fixture_L_wide_source_not_mounted | {"source":"superstore_wide_30d"} |

## IOR-04 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| ok_client_received_result | FAIL | baseline_query_failed | {"status":200,"error":"Access denied: role_resolution_failed:demo_readonly"} |
| ok_row_count_equals_client | PASS |  | {"audit":null,"client":0} |
| ok_column_count_equals_client | PASS |  | {"audit":null,"client":0} |
| ok_response_bytes_equals_client_body | PASS |  | {"audit":157,"clientBody":157} |
| ok_truncated_flag_equals_client | PASS |  | {"audit":null,"client":false} |
| ok_column_names_recorded | PASS |  | {"field":"response_column_count","headers":[]} |
| ok_av_source_identity_equals_client | PASS |  | {"client":[],"audit":[]} |
| ok_av_cutoff_status_enum_equals_client | PASS |  | {"audit":null} |
| ok_av_has_no_cutoff_values | PASS |  | {"cutoffTexts":[]} |
| bad_client_received_error | PASS |  | {"text":"Invalid arguments: invalid_arguments:lucy_query:query_shape_required. lucy_query requires a non-empty \"measures\" array, for example {\"connectionId\":\"<connection"} |
| bad_outcome_not_ok | PASS |  | {"outcome":"error"} |
| bad_error_code_equals_client | PASS |  | {"clientCode":"invalid_arguments","errorDetail":"invalid_arguments:lucy_query:query_shape_required","decisionReason":"invalid_arguments:lucy_query:query_shape_required"} |
| bad_next_step_kind_field | INFO |  | {"field":"next_step_kind"} |
| oversize_fault_injected | PASS |  | {"events":1} |
| oversize_client_got_error_not_prepared_content | PASS |  | {"text":""} |
| oversize_summary_keeps_prepared_content | FAIL | output_summary_lost_prepared_content | {"auditRows":null,"expectedRows":0} |
| oversize_delivery_terminal_failed_with_actual_reason | PASS |  | {"derived":{"state":"failed","reason":"response_too_large"},"ledgerTerminal":{"phase":"response_failed","verdict":"response_too_large","summary":{"method":"tools/call","tool":"lucy_query","reason":"response_too_large"}}, |

## IOR-11 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| frozen_guard_vitest | PASS |  | {"exit":0,"tail":" Test Files  1 passed (1) \|       Tests  2 passed (2) \|    Start at  12:42:54 \|    Duration  3.29s (transform 1.77s, setup 120ms, import 65ms, tests 3.03s, environment 0ms) \|  \| "} |
| live_calls_header_sha_equals_frozen | PASS |  | {"status":200,"liveSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8","frozenSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8"} |
| live_calls_csv_has_no_new_columns | PASS |  | {"forbidden":[]} |
| live_cursor_contract_headers | PASS |  | {} |
| live_filename_pattern | PASS |  | {"disp":"attachment; filename=\"audit-calls-20261210-124258-000001.csv\""} |
| base_frozen_rows_live_hash_compare | INFO |  | {"acceptedSubstitute":"frozen_guard_vitest","note":"委托人／执行者显式接受冻结守卫代替 Base 实机哈希；不是实机 Base 对照"} |

## IOR-12 — SKIPPED

SKIPPED：委托人指示 optimization-ab 不做

## IOR-01-post-fault-recheck — BLOCKED

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| precondition | BLOCKED | fixture_W_not_mounted | {"source":"superstore_wide_30d","readSourceError":true,"all30DimsVisible":false,"hint":"node scripts/uat/ior-wide-fixture.mjs bootstrap && mount，并让 Lucy 重新加载"} |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.json](./2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.json)。
