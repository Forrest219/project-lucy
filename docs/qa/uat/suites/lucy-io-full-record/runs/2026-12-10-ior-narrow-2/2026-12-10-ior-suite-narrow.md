# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 缩小范围（普通问数留痕）

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 缩小范围跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case narrow` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md` |

## 判定

**NARROW_PASS（普通问数留痕；延期项见 DEFERRED_UNTIL_045；≠ 整套 PASS；≠ S5）** — 只裁决 IOR-R0／01／04／08／10／11。IOR-02／03／05／06／07／09／12 延期到 v0.45.0 完整发布，不进入本轮。通过 ≠ 整套 PASS，≠ S5。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-R0 | PASS | 全部子检查通过 |
| IOR-01 | PASS | 全部子检查通过 |
| IOR-04 | PASS | 全部子检查通过 |
| IOR-08 | PASS | 全部子检查通过 |
| IOR-10 | PASS | 全部子检查通过 |
| IOR-11 | PASS | 全部子检查通过 |
| IOR-01-post-fault-recheck | PASS | 全部子检查通过 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| imageId | sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda |
| gitSha | a2b44ad8b81a9fbcb046bbea58fdecca7980e851 |
| worktreeHead | 04c1cb3363192922e3b0571b8a24fa389d5375ea |
| isolatedContainer | lucy-ior-uat-lucy-1 |
| adminLogin | true |
| faultsRoute | available |
| dbl | enabled |
| runTag | 6afa65 |

## IOR-R0 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| health_data_ready | PASS |  | {"status":"ok","ktxReady":true} |
| docker_healthy | PASS |  | {"imageId":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda","health":"healthy","running":true,"imageTag":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda"} |
| image | INFO |  | {"imageId":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda","imageTag":"sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda"} |
| versions | INFO |  | {"gitSha":"a2b44ad8b81a9fbcb046bbea58fdecca7980e851","gitDirty":true,"lucyVersion":"0.41.0","bundledKtxVersion":"0.16.0","worktreeHead":"04c1cb3363192922e3b0571b8a24fa389d5375ea","imageMatchesWorktreeHead":false} |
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
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T06:18:47.562Z","clientWindow":[1796883527523,1796883528803]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## IOR-04 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| ok_client_received_result | PASS |  | {"status":200,"error":"{\"answer_verifiability\":{\"schema_version\":\"1\",\"sources\":[{\"connectionId\":\"demo-mysql\",\"schema\":\"dataforai\",\"sourceName\":\"superstore_orders\",\"table\":\"dataforai.s"} |
| ok_row_count_equals_client | PASS |  | {"audit":4,"client":4} |
| ok_column_count_equals_client | PASS |  | {"audit":2,"client":2} |
| ok_response_bytes_equals_client_body | PASS |  | {"audit":3670,"clientBody":3670} |
| ok_truncated_flag_equals_client | PASS |  | {"audit":0,"client":false} |
| ok_column_names_and_types_recorded | PASS |  | {"field":"response_columns_json","headers":["region","order_count"],"mismatches":[]} |
| ok_av_source_identity_equals_client | PASS |  | {"client":["superstore_orders"],"audit":["superstore_orders"]} |
| ok_av_cutoff_status_enum_equals_client | PASS |  | {"audit":"not_checked","client":"not_checked"} |
| ok_av_has_no_cutoff_values | PASS |  | {"cutoffTexts":["数据截止期未校验"]} |
| bad_client_received_error | PASS |  | {"text":"Invalid arguments: invalid_arguments:lucy_query:query_shape_required. lucy_query requires a non-empty \"measures\" array, for example {\"connectionId\":\"<connection"} |
| bad_outcome_not_ok | PASS |  | {"outcome":"error"} |
| bad_error_code_equals_client | PASS |  | {"clientCode":"invalid_arguments","errorDetail":"invalid_arguments:lucy_query:query_shape_required","decisionReason":"invalid_arguments:lucy_query:query_shape_required"} |
| bad_next_step_kind_not_lucy_generated | PASS |  | {"field":"next_step_kind","clientKind":null} |
| oversize_fault_injected | PASS |  | {"events":1} |
| oversize_client_got_error_not_prepared_content | PASS |  | {"text":""} |
| oversize_summary_keeps_prepared_content | PASS |  | {"auditRows":4,"expectedRows":4} |
| oversize_delivery_terminal_failed_with_actual_reason | PASS |  | {"derived":{"state":"failed","reason":"response_too_large"},"ledgerTerminal":{"phase":"response_failed","verdict":"response_too_large","summary":{"method":"tools/call","tool":"lucy_query","reason":"response_too_large"}}, |

## IOR-08 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| a_normal_delivered | PASS |  | {"derived":{"state":"delivered"},"clientGotResponse":true} |
| b_client_closed_before_send_failed | PASS |  | {"derived":{"state":"failed","reason":"client_closed"},"ledger":{"phase":"response_failed","verdict":"client_closed","summary":{"method":"tools/call","tool":"lucy_query","reason":"client_closed"}},"allowed":["client_clos |
| c_natural_mid_send_abort_not_reproducible | INFO |  | {"bytes":115909,"derived":{"state":"delivered"},"note":"自然断开被传输层缓冲吸收，未形成发送中断开"} |
| c_client_closed_mid_send_failed | PASS |  | {"via":"fault:responseWriteFailures","injectedOp":"mcp_4ffd76b3-d20d-4c97-9ebd-fb478f3a23b8","op":"mcp_4ffd76b3-d20d-4c97-9ebd-fb478f3a23b8","derived":{"state":"failed","reason":"client_closed_before_finish"},"ledger":{" |
| d_response_prepare_failed_with_actual_reason | PASS |  | {"derived":{"state":"failed","reason":"audit_prepare_failed"},"injectedOp":"mcp_a3b111e9-2f14-4698-bde1-4fae8f04defb","op":"mcp_a3b111e9-2f14-4698-bde1-4fae8f04defb"} |
| j_both_write_orders_display_same | PASS |  | {"terminalFirst":{"state":"delivered"},"projectionFirst":{"state":"delivered"}} |
| g_pending_cursor_lag | PASS |  | {"derived":{"state":"pending","reason":"cursor_lag"}} |
| e_sse_closed_midway_failed | PASS |  | {"derived":{"state":"failed","reason":"subscription_closed_before_finish"},"ledger":{"phase":"response_failed","verdict":"subscription_closed_before_finish","summary":{"method":"GET","reason":"subscription_closed_before_ |
| h_admission_reject_unknown_direct_write | PASS |  | {"derived":{"state":"unknown","reason":"admission_direct_write"}} |
| h_not_counted_as_no_terminal | PASS |  | {"rec":{"missing":[],"duplicate":[],"noTerminal":[]}} |
| i_legacy_row_unknown_legacy | PASS |  | {"requestId":"uat-ior-t-d364-a"} |
| f_restart_before_response_interrupted | PASS |  | {"ready":true,"derived":{"state":"interrupted"},"op":"mcp_e17aacd9-eb2a-4b27-84f6-96d114cbccd1","callStatus":0} |
| h_admission_reject_still_unknown_after_restart | PASS |  | {"derived":{"state":"unknown","reason":"admission_direct_write"}} |
| in_flight_pending_reason | INFO |  | {"note":"存活集合只在进程内存（D4），无读出面；读出面归 REQ-0220（Spec 闭口层级·不在本条出口、附录 A.1 要点 1）。脚本无法独立观测 in_flight，故不判定","status":"NOT_ASSERTED"} |
| product_delivery_readout_vs_derived | INFO |  | {"note":"交付终态读出面归 REQ-0220；本用例按 §2.3 由账本事实独立推导并逐场景比对（a–j），不与产品读数比对","status":"NOT_ASSERTED"} |
| M_received_vs_delivered | INFO |  | {"mEntries":27,"clientReceivedResponses":23,"note":"delivered＝交给传输层，不等于客户端确认；两清单分开列在表中"} |

| 场景 | 独立推导交付终态 | M 接收清单 | 备注 |
|---|---|---|---|
| 正常 | delivered | 收到响应 | {} |
| 发送前断开 | failed(client_closed) | 未收到 | {} |
| 发送中断（写响应故障点） | failed(client_closed_before_finish) | 未收到 | {} |
| 响应准备失败 | failed(audit_prepare_failed) | 收到响应 | {"clientStatus":503} |
| 先写终态 | delivered | 收到响应 | {} |
| 先写投影 | delivered | 收到响应 | {} |
| 投影游标落后 | pending(cursor_lag) | 收到响应 | {} |
| SSE 中途关闭 | failed(subscription_closed_before_finish) | 收到响应 | {} |
| 准入拒绝 | unknown(admission_direct_write) | 收到响应 | {} |
| 响应前重启 | interrupted | — | {} |

## IOR-10 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| order | INFO |  | {"sequence":"sc-seed → purge → sc-verify → cap-seed → cap-purge → cap-verify"} |
| sc-seed | PASS |  | {"elapsedMs":1289,"summary":{"total":10173,"window30":3156,"hottest30":1152,"obligation":365}} |
| purge | PASS |  | {"elapsedMs":456,"summary":{"command":"purge","runs":1,"hasMore":false,"ok":true}} |
| sc-verify | PASS |  | {"elapsedMs":300,"summary":{"command":"sc-verify","ok":true,"failed":[],"days":365,"callsPerDay":20}} |
| cap-seed | PASS |  | {"elapsedMs":331,"summary":{"command":"cap-seed","ok":true,"traces":300,"protectedIds":["uat-ior-cap-prot-01","uat-ior-cap-prot-02","uat-ior-cap-prot-03","uat-ior-cap-prot-04","uat-ior-cap-prot-05"],"rowsPerTrace":3,"not |
| cap-purge | PASS |  | {"elapsedMs":473,"summary":{"command":"cap-purge","ok":true,"maxRows":7173,"total":7323,"plannedEvictTraces":50,"plannedRange":{"from":"2025-12-10T18:19:35.539Z","to":"2025-12-10T18:20:24.540Z"},"traceEviction":{"deleted |
| cap-verify | PASS |  | {"elapsedMs":397,"summary":{"command":"cap-verify","ok":true,"failed":[],"evictedTraces":50,"range":{"from":"2025-12-10T18:19:35.539Z","to":"2025-12-10T18:20:24.540Z"},"protectedTraceIds":["uat-ior-cap-prot-01","uat-ior- |

## IOR-11 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| frozen_guard_vitest | PASS |  | {"exit":0,"tail":" Test Files  1 passed (1) \|       Tests  2 passed (2) \|    Start at  14:19:35 \|    Duration  4.50s (transform 2.40s, setup 171ms, import 81ms, tests 4.10s, environment 0ms) \|  \| "} |
| live_calls_header_sha_equals_frozen | PASS |  | {"status":200,"liveSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8","frozenSha":"133b19a2989f2ed5a25d3c1c6ce26b2f44324cbc23f6e99015ef9ed876a36df8"} |
| live_calls_csv_has_no_new_columns | PASS |  | {"forbidden":[]} |
| live_cursor_contract_headers | PASS |  | {} |
| live_filename_pattern | PASS |  | {"disp":"attachment; filename=\"audit-calls-20261210-141940-000001.csv\""} |
| base_frozen_rows_live_hash_compare | INFO |  | {"acceptedSubstitute":"frozen_guard_vitest","note":"委托人／执行者显式接受冻结守卫代替 Base 实机哈希；不是实机 Base 对照"} |

## IOR-01-post-fault-recheck — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"isError":false,"text":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T06:19:41.042Z","clientWindow":[1796883580929,1796883581518]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-narrow.json](./2026-12-10-ior-suite-narrow.json)。
