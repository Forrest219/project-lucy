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
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-sqlfix/2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.md` |

## 判定

**SUBSET_RUN_FAIL（未跑 IOR-03、IOR-05、IOR-06、IOR-07、IOR-08、IOR-09、IOR-10；≠ 整套结论）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-R0 | FAIL | docker_healthy:container_not_healthy |
| IOR-01 | PASS | 全部子检查通过 |
| IOR-02 | FAIL | B_sql_text_equals_dbl_capped_prefix:sql_text_differs_from_dbl_statement_cap；B_original_bytes_sha_recorded:sql_original_bytes_sha_columns_absent |
| IOR-04 | FAIL | ok_column_names_recorded:column_names_not_recorded；bad_next_step_kind_recorded:next_step_kind_not_recorded_field_absent_in_schema |
| IOR-11 | FAIL | frozen_guard_vitest:frozen_export_guard_failed |
| IOR-12 | SKIPPED | skipped:委托人指示 optimization-ab 不做 |
| IOR-01-post-fault-recheck | PASS | 全部子检查通过 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| imageId | sha256:f09e0a45bcbff251199537ba622353058a0232ca9cb6acfdfb0f5850ad51af8f |
| gitSha | 1280f70b2d15dd7f70c8aa11b544f708fe1a767b |
| worktreeHead | 1280f70b2d15dd7f70c8aa11b544f708fe1a767b |
| isolatedContainer | lucy-ior-uat-lucy-1 |
| adminLogin | true |
| faultsRoute | available |
| dbl | enabled |
| runTag | 81b6fc |

## IOR-R0 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| health_data_ready | PASS |  | {"status":"ok","ktxReady":true} |
| docker_healthy | FAIL | container_not_healthy | {"imageId":"sha256:f09e0a45bcbff251199537ba622353058a0232ca9cb6acfdfb0f5850ad51af8f","health":"starting","running":true,"imageTag":"project-lucy:demo"} |
| image | INFO |  | {"imageId":"sha256:f09e0a45bcbff251199537ba622353058a0232ca9cb6acfdfb0f5850ad51af8f","imageTag":"project-lucy:demo"} |
| versions | INFO |  | {"gitSha":"1280f70b2d15dd7f70c8aa11b544f708fe1a767b","gitDirty":true,"lucyVersion":"0.41.0","bundledKtxVersion":"0.16.0","worktreeHead":"1280f70b2d15dd7f70c8aa11b544f708fe1a767b","imageMatchesWorktreeHead":true} |
| endpoints | INFO |  | {"webui":"http://127.0.0.1:55186","mcp":"http://127.0.0.1:57892/mcp","container":"lucy-ior-uat-lucy-1"} |
| ktx_version_locked | PASS |  | {"version":"0.16.0"} |
| audit_schema_new_columns | PASS |  | {"missing":[]} |
| mcp_session_established | PASS |  | {"status":200} |
| identity_label | INFO |  | {"userId":"demo_agent","tokenLabel":"p0-demo","actorId":null,"catalogOk":true} |
| step0_locked_conclusions | INFO |  | {"A.1_EP":"读出面清单见 Spec 附录 A.1（A 档 error_detail 族／B 档 Lucy 自有原因／C 档输入类）","A.2_sql_text_position":"KTX 0.16.x：result.structuredContent.sql；lucy_explain_query 非 Hive 无 sql_text","A.3_db_exec_failure":"KTX 0.16.0 执行失败不返回 SQL |
| fault_switch | INFO |  | {"containerEnv":"1"} |

## IOR-01 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"isError":false,"text":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T02:58:29.808Z","clientWindow":[1796871509718,1796871513280]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## IOR-02 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| A_precondition_over_64KiB | PASS |  | {"bytes":80809} |
| A_call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| A_args_exec_parseable_wrapper | PASS |  | {"head":"{\"_lucy_truncated\":true,\"original_bytes\":80809,\"preview\":\"{\\\"connectionId\\\":\\\"de"} |
| A_original_bytes_equal_script | PASS |  | {"got":80809,"want":80809} |
| A_sha256_equal_script | PASS |  | {"got":"3897f7d0d5f308b00c76d1c218352fd23d908b37f26d614409f08b960f55ea5b","want":"3897f7d0d5f308b00c76d1c218352fd23d908b37f26d614409f08b960f55ea5b"} |
| A_preview_is_utf8_prefix_within_cap | PASS |  | {"previewBytes":4096} |
| A_stored_equals_independent_wrapper | PASS |  | {"storedBytes":4509} |
| A_attempts_valid_json | PASS |  | {} |
| B_call_succeeded | PASS |  | {"status":200,"error":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore_wide_30d.row_c |
| B_dbl_statement_captured | PASS |  | {"statements":1} |
| B_precondition_sql_over_256KiB | PASS |  | {"dblBytes":304260} |
| B_sql_text_recorded | PASS |  | {"sql_missing_reason":null,"sql_sent":"unknown"} |
| B_sql_text_equals_dbl_capped_prefix | FAIL | sql_text_differs_from_dbl_statement_cap | {"storedBytes":262144,"dblBytes":304260,"capBytes":262144} |
| B_original_bytes_sha_recorded | FAIL | sql_original_bytes_sha_columns_absent | {"want":{"bytes":304260,"sha256":"1189eff74e6b3e41241b6a2e32ba4bfdb9996a041d7b28eab1ffcb426c639af5"},"note":"Spec D7：截断时另记原始字节数与 SHA-256；access_log 无对应列"} |
| B_client_received_sql_sha_vs_dbl | INFO |  | {"clientSha":"99ea14fd1e230d60db3a8bfe9272d0ef876d00ac91c33d20a00c10898042b69c","dblSha":"1189eff74e6b3e41241b6a2e32ba4bfdb9996a041d7b28eab1ffcb426c639af5","equal":false} |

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
| oversize_fault_injected | PASS |  | {"events":1} |
| oversize_client_got_error_not_prepared_content | PASS |  | {"text":""} |
| oversize_summary_keeps_prepared_content | PASS |  | {"auditRows":4,"expectedRows":4} |
| oversize_delivery_terminal_failed_with_actual_reason | PASS |  | {"derived":{"state":"failed","reason":"response_too_large"},"ledgerTerminal":{"phase":"response_failed","verdict":"response_too_large","summary":{"method":"tools/call","tool":"lucy_query","reason":"response_too_large"}}, |

## IOR-11 — FAIL

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| frozen_guard_vitest | FAIL | frozen_export_guard_failed | {"exit":1,"tail":" Test Files  1 failed (1) \|       Tests  1 failed \| 1 passed (2) \|    Start at  10:58:52 \|    Duration  5.86s (transform 3.46s, setup 144ms, import 84ms, tests 5.55s, environment 0ms) \|  \| "} |
| live_calls_header_sha_equals_frozen | PASS |  | {"status":200,"liveSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8","frozenSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8"} |
| live_calls_csv_has_no_new_columns | PASS |  | {"forbidden":[]} |
| live_cursor_contract_headers | PASS |  | {} |
| live_filename_pattern | PASS |  | {"disp":"attachment; filename=\"audit-calls-20261210-105858-000001.csv\""} |
| base_frozen_rows_live_hash_compare | INFO |  | {"acceptedSubstitute":"frozen_guard_vitest","note":"委托人／执行者显式接受冻结守卫代替 Base 实机哈希；不是实机 Base 对照"} |

## IOR-12 — SKIPPED

SKIPPED：委托人指示 optimization-ab 不做

## IOR-01-post-fault-recheck — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"isError":false,"text":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T02:58:58.738Z","clientWindow":[1796871538685,1796871539422]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.json](./2026-12-10-ior-suite-ior-r0-ior-01-ior-02-ior-04-ior-11-ior-12.json)。
