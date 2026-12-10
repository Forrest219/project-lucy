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
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-strong-live/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-05-ior-06-ior-11-ior-12.md` |

## 判定

**SUBSET_RUN_FAIL（未跑 IOR-03、IOR-07、IOR-08、IOR-09、IOR-10；≠ 整套结论）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-R0 | PASS | 全部子检查通过 |
| IOR-01 | PASS | 全部子检查通过 |
| IOR-02 | BLOCKED | B_sql_vs_dbl:dbl_not_enabled |
| IOR-04 | FAIL | ok_column_names_recorded:column_names_not_recorded；bad_next_step_kind_recorded:next_step_kind_not_recorded_field_absent_in_schema；commit_gate_oversize_delivery_failed:admin_login_401 |
| IOR-05 | FAIL | ②_S2_upstream_error_body:s2_upstream_not_routed；⑥_S2_next_step_and_verifiability:s2_upstream_not_routed；①②③⑤⑥:container_logs:sentinel_in_container_logs；①②③⑤⑥:ep_surfaces:admin_credentials_absent；④:sqlite_input_only:senti |
| IOR-06 | FAIL | buffer_overflow:fixture_X_buffer_overflow_unconfigured；upstream_timeout:fixture_X_upstream_pause_unconfigured；ledger_admit_failure_post:admin_login_401；ledger_admit_failure_sse:admin_login_401；tools_call:exactly_one_ledg |
| IOR-11 | BLOCKED | live_header_and_pagination_contract:admin_credentials_absent |
| IOR-12 | SKIPPED | skipped:委托人指示 optimization-ab 不做 |
| IOR-01-post-fault-recheck | PASS | 全部子检查通过 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55176 |
| mcp | http://127.0.0.1:57882/mcp |
| container | lucy-demo-lucy-1 |
| imageId | sha256:2248b221860b6d8770795858a2f44ed24e905cbdf07b61691d2f81b4a6c2e84d |
| gitSha | 9d62207a2e68cd0ea916e317e1905f5c1a4832f3 |
| worktreeHead | 1b2fe9115b90c81a022fc80fe54e202adeb1efc5 |
| isolatedContainer | (未设置) |
| adminLogin | false |
| faultsRoute | unavailable |
| dbl | disabled |
| runTag | 1e1962 |

## IOR-R0 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| health_data_ready | PASS |  | {"status":"ok","ktxReady":true} |
| docker_healthy | PASS |  | {"imageId":"sha256:2248b221860b6d8770795858a2f44ed24e905cbdf07b61691d2f81b4a6c2e84d","health":"healthy","running":true,"imageTag":"project-lucy:demo"} |
| image | INFO |  | {"imageId":"sha256:2248b221860b6d8770795858a2f44ed24e905cbdf07b61691d2f81b4a6c2e84d","imageTag":"project-lucy:demo"} |
| versions | INFO |  | {"gitSha":"9d62207a2e68cd0ea916e317e1905f5c1a4832f3","gitDirty":false,"lucyVersion":"0.41.0","bundledKtxVersion":"0.16.0","worktreeHead":"1b2fe9115b90c81a022fc80fe54e202adeb1efc5","imageMatchesWorktreeHead":false} |
| endpoints | INFO |  | {"webui":"http://127.0.0.1:55176","mcp":"http://127.0.0.1:57882/mcp","container":"lucy-demo-lucy-1"} |
| ktx_version_locked | PASS |  | {"version":"0.16.0"} |
| audit_schema_new_columns | PASS |  | {"missing":[]} |
| mcp_session_established | PASS |  | {"status":200} |
| identity_label | INFO |  | {"userId":"demo_agent","tokenLabel":"p0-demo","actorId":null,"catalogOk":true} |
| step0_locked_conclusions | INFO |  | {"A.1_EP":"读出面清单见 Spec 附录 A.1（A 档 error_detail 族／B 档 Lucy 自有原因／C 档输入类）","A.2_sql_text_position":"KTX 0.16.x：result.structuredContent.sql；lucy_explain_query 非 Hive 无 sql_text","A.3_db_exec_failure":"KTX 0.16.0 执行失败不返回 SQL |
| fault_switch | INFO |  | {"containerEnv":"(unset)"} |

## IOR-01 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T02:50:26.068Z","clientWindow":[1796871026024,1796871026812]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## IOR-02 — BLOCKED

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| A_precondition_over_64KiB | PASS |  | {"bytes":80809} |
| A_call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| A_args_exec_parseable_wrapper | PASS |  | {"head":"{\"_lucy_truncated\":true,\"original_bytes\":80809,\"preview\":\"{\\\"connectionId\\\":\\\"de"} |
| A_original_bytes_equal_script | PASS |  | {"got":80809,"want":80809} |
| A_sha256_equal_script | PASS |  | {"got":"e8297ee0767319ca1c51ef282be852ee22addddb6ffc28ffb8ef854ec0ea0f8c","want":"e8297ee0767319ca1c51ef282be852ee22addddb6ffc28ffb8ef854ec0ea0f8c"} |
| A_preview_is_utf8_prefix_within_cap | PASS |  | {"previewBytes":4096} |
| A_stored_equals_independent_wrapper | PASS |  | {"storedBytes":4509} |
| A_attempts_valid_json | PASS |  | {} |
| B_call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| B_sql_vs_dbl | BLOCKED | dbl_not_enabled | {"hint":"IOR_DBL=1 并设置 IOR_MYSQL_CONTAINER／IOR_MYSQL_PASSWORD"} |

## IOR-04 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| ok_client_received_result | PASS |  | {"status":200,"error":"{\"answer_verifiability\":{\"schema_version\":\"1\",\"sources\":[{\"connectionId\":\"demo-mysql\",\"schema\":\"dataforai\",\"sourceName\":\"superstore_orders\",\"table\":\"dataforai.s"} |
| ok_row_count_equals_client | PASS |  | {"audit":4,"client":4} |
| ok_column_count_equals_client | PASS |  | {"audit":2,"client":2} |
| ok_response_bytes_equals_client_body | PASS |  | {"audit":3670,"clientBody":3670} |
| ok_truncated_flag_equals_client | PASS |  | {"audit":0,"client":false} |
| ok_column_names_recorded | FAIL | column_names_not_recorded | {"field":"response_column_count","headers":["region","order_count"]} |
| ok_av_source_identity_equals_client | PASS |  | {"client":["superstore_orders"],"audit":["superstore_orders"]} |
| ok_av_cutoff_status_enum_equals_client | PASS |  | {"audit":"not_checked","client":"not_checked"} |
| ok_av_has_no_cutoff_values | PASS |  | {"cutoffTexts":["数据截止期未校验"]} |
| bad_client_received_error | PASS |  | {"text":"Invalid arguments: invalid_arguments:lucy_query:query_shape_required. lucy_query requires a non-empty \"measures\" array, for example {\"connectionId\":\"<connection"} |
| bad_outcome_not_ok | PASS |  | {"outcome":"error"} |
| bad_error_code_equals_client | PASS |  | {"clientCode":"invalid_arguments","errorDetail":"invalid_arguments:lucy_query:query_shape_required","decisionReason":"invalid_arguments:lucy_query:query_shape_required"} |
| bad_next_step_kind_recorded | FAIL | next_step_kind_not_recorded_field_absent_in_schema | {"clientNextStepKind":null} |
| commit_gate_oversize_delivery_failed | BLOCKED | admin_login_401 | {"hint":"容器需 LUCY_AUDIT_TEST_FAULTS=1 且提供 LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD"} |

## IOR-05 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| ①_S1_returned_to_agent | PASS |  | {"status":200} |
| ⑤_sql_column_S1_returned | PASS |  | {"headers":["sql","row_count"]} |
| ⑤_sql_text_not_from_data_column | PASS |  | {"sql_text_len":null} |
| ③_driver_error_contains_S1 | PASS |  | {"note":"Agent 收到的数据库错误文本含 S1"} |
| ②_S2_upstream_error_body | BLOCKED | s2_upstream_not_routed | {"hint":"把隔离栈上游指到 host:18991 后设 IOR_S2_ROUTED=1"} |
| ⑥_S2_next_step_and_verifiability | BLOCKED | s2_upstream_not_routed | {} |
| ①②③⑤⑥:sqlite_absent | PASS |  | {"violations":[],"allowedInputHits":0} |
| ①②③⑤⑥:container_logs | FAIL | sentinel_in_container_logs | {"hits":[{"sentinel":"UAT_IOR_CELL_b5dd6e","count":1,"sample":["{\"level\":50,\"time\":1796871045712,\"pid\":203,\"hostname\":\"a11df0e676fc\",\"tool\":\"sl_query\",\"callId\":\"6b60c5ab-d0eb-48f8-89cb-5934d8f38ba5\",\"s |
| ①②③⑤⑥:ep_surfaces | BLOCKED | admin_credentials_absent | {"hint":"LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD"} |
| ④_calls | INFO |  | {"beginOk":true,"queryOk":false,"queryText":"{\"reason\":\"count_without_source\",\"repair\":\"row_count(source)\",\"failureDimension\":\"用法与语义\"}"} |
| ④:sqlite_input_only | FAIL | sentinel_in_disallowed_sqlite_column | {"violations":[{"db":"audit","table":"conversation_turns","column":"question_summary","count":1,"sentinel":"UAT_IOR_CELL_b5dd6e"}],"allowedInputHits":4} |
| ④:container_logs | FAIL | sentinel_in_container_logs | {"hits":[{"sentinel":"UAT_IOR_CELL_b5dd6e","count":1,"sample":["{\"level\":50,\"time\":1796871045712,\"pid\":203,\"hostname\":\"a11df0e676fc\",\"tool\":\"sl_query\",\"callId\":\"6b60c5ab-d0eb-48f8-89cb-5934d8f38ba5\",\"s |
| ④:ep_surfaces | BLOCKED | admin_credentials_absent | {"hint":"LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD"} |
| ④_S1_present_in_input_fields | FAIL | ④_S1_missing_from_input_fields | {"sql_text_has_S1":false} |
| ④_S1_absent_from_error_and_verifiability | PASS |  | {} |

## IOR-06 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| buffer_overflow | BLOCKED | fixture_X_buffer_overflow_unconfigured | {"hint":"IOR_F_BUFFER_OVERFLOW"} |
| upstream_timeout | BLOCKED | fixture_X_upstream_pause_unconfigured | {"hint":"IOR_X_PAUSE_UPSTREAM_CMD／IOR_X_RESUME_CMD／IOR_X_UPSTREAM_TIMEOUT_MS"} |
| ledger_admit_failure_post | BLOCKED | admin_login_401 | {"hint":"LUCY_AUDIT_TEST_FAULTS=1 + admin 凭据"} |
| ledger_admit_failure_sse | BLOCKED | admin_login_401 | {"hint":"LUCY_AUDIT_TEST_FAULTS=1 + admin 凭据"} |
| tools_call:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| tools_call:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| tools_call:ingress_kind | PASS |  | {"got":"tools_call","want":"tools_call"} |
| tools_call:has_operation_id | PASS |  | {"row":"mcp_255f309a-d50a-410d-968f-bbf4a4adc397","ledger":"mcp_255f309a-d50a-410d-968f-bbf4a4adc397"} |
| protocol:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| protocol:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| protocol:ingress_kind | PASS |  | {"got":"protocol","want":"protocol"} |
| protocol:has_operation_id | PASS |  | {"row":"mcp_e81f2826-e919-4804-8688-fdeb1148780a","ledger":"mcp_e81f2826-e919-4804-8688-fdeb1148780a"} |
| notification:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| notification:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| notification:ingress_kind | PASS |  | {"got":"notification","want":"notification"} |
| notification:has_operation_id | PASS |  | {"row":"mcp_f5edb540-5f9f-4236-a6a0-b6cd8c7d2b31","ledger":"mcp_f5edb540-5f9f-4236-a6a0-b6cd8c7d2b31"} |
| sse_stream:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| sse_stream:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| sse_stream:ingress_kind | PASS |  | {"got":"stream","want":"stream"} |
| sse_stream:has_operation_id | PASS |  | {"row":"mcp_04e39dbf-92a7-43ba-8336-240f1ad16669","ledger":"mcp_04e39dbf-92a7-43ba-8336-240f1ad16669"} |
| batch_envelope_rejected:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| batch_envelope_rejected:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| batch_envelope_rejected:ingress_kind | PASS |  | {"got":"admission_reject","want":"admission_reject"} |
| batch_envelope_rejected:has_operation_id | PASS |  | {"row":"mcp_568ee901-71ec-4bb2-a2fb-6db41691b679","ledger":"mcp_568ee901-71ec-4bb2-a2fb-6db41691b679"} |
| body_parse_failure:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| body_parse_failure:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| body_parse_failure:ingress_kind | PASS |  | {"got":"admission_reject","want":"admission_reject"} |
| body_parse_failure:has_operation_id | PASS |  | {"row":"mcp_1ee7eef5-58db-4c5d-94e0-64d8cba90565","ledger":"mcp_1ee7eef5-58db-4c5d-94e0-64d8cba90565"} |
| body_read_interrupted:exactly_one_ledger_ingress | FAIL | ledger_ingress_duplicated | {"ops":2} |
| body_read_interrupted:exactly_one_projection_row | FAIL | projection_row_duplicated | {"rows":2,"ledgerOps":2} |
| body_read_interrupted:ingress_kind | PASS |  | {"got":"admission_reject","want":"admission_reject"} |
| body_read_interrupted:has_operation_id | PASS |  | {"row":"mcp_82ba33f7-d83d-468a-9213-157fcf568e6c","ledger":"mcp_82ba33f7-d83d-468a-9213-157fcf568e6c"} |
| client_disconnect_before_response:exactly_one_ledger_ingress | PASS |  | {"ops":1} |
| client_disconnect_before_response:exactly_one_projection_row | PASS |  | {"rows":1,"ledgerOps":1} |
| client_disconnect_before_response:ingress_kind | PASS |  | {"got":"tools_call","want":"tools_call"} |
| client_disconnect_before_response:has_operation_id | PASS |  | {"row":"mcp_295fa742-e292-488d-a99f-1e178119eb1d","ledger":"mcp_295fa742-e292-488d-a99f-1e178119eb1d"} |
| sse_frames_do_not_form_rows | FAIL | sse_frames_became_rows | {"rows":2} |
| sse_at_least_3_frames_observed | BLOCKED | fixture_X_sse_fewer_than_3_frames | {"frames":0,"holdMs":6000} |
| kinds_distinguishable | PASS |  | {"seen":["tools_call","protocol","notification","stream","admission_reject"]} |
| no_unmapped_ledger_ingress_in_window | FAIL | ledger_ingress_not_in_M | {"phantom":["mcp_593b567f-aaab-4b55-8cdd-1496ffedf0e8","mcp_0839c383-08dd-4b6e-91f5-9f15f8156c17"]} |
| M_list | INFO |  | {"entries":36,"sample":[{"kind":"protocol","status":200,"gotResponse":true},{"kind":"notification","status":202,"gotResponse":true},{"kind":"tools_call","status":200,"gotResponse":true},{"kind":"protocol","status":200,"g |

| 类别 | 期望类别 | 账本入口数 | 投影行数 | 实际类别 |
|---|---|---|---|---|
| tools_call | tools_call | 2 | 2 | tools_call |
| protocol | protocol | 2 | 2 | protocol |
| notification | notification | 2 | 2 | notification |
| sse_stream | stream | 2 | 2 | stream |
| batch_envelope_rejected | admission_reject | 2 | 2 | admission_reject |
| body_parse_failure | admission_reject | 2 | 2 | admission_reject |
| body_read_interrupted | admission_reject | 2 | 2 | admission_reject |
| client_disconnect_before_response | tools_call | 1 | 1 | tools_call |

## IOR-11 — BLOCKED

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| frozen_guard_vitest | PASS |  | {"exit":0,"tail":" Test Files  1 passed (1) \|       Tests  2 passed (2) \|    Start at  10:51:05 \|    Duration  3.58s (transform 1.95s, setup 135ms, import 77ms, tests 3.26s, environment 0ms) \|  \| "} |
| live_header_and_pagination_contract | BLOCKED | admin_credentials_absent | {} |
| base_frozen_rows_live_hash_compare | INFO |  | {"acceptedSubstitute":"frozen_guard_vitest","note":"委托人／执行者显式接受冻结守卫代替 Base 实机哈希；不是实机 Base 对照"} |

## IOR-12 — SKIPPED

SKIPPED：委托人指示 optimization-ab 不做

## IOR-01-post-fault-recheck — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T02:51:08.876Z","clientWindow":[1796871068829,1796871069319]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-05-ior-06-ior-11-ior-12.json](./2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-05-ior-06-ior-11-ior-12.json)。
