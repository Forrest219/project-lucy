# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 全量 IOR 探针矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 全量探针矩阵跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case IOR-04` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-04-recheck/2026-12-10-ior-suite-ior-04.md` |

## 判定

**SUBSET_RUN_PASS（未跑 IOR-R0、IOR-01、IOR-02、IOR-03、IOR-05、IOR-06、IOR-07、IOR-08、IOR-09、IOR-10、IOR-11、IOR-12；≠ 整套结论）** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-04 | PASS | 全部子检查通过 |
| IOR-01-post-fault-recheck | PASS | 全部子检查通过 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| imageId | sha256:5970a50486463668899fb5d005c907695273a04d456e2d1cedd1c38c27f78eda |
| gitSha |  |
| worktreeHead | 1d5d2e87d4dc45e32b7d311d33324af218bd445f |
| isolatedContainer | lucy-ior-uat-lucy-1 |
| adminLogin | true |
| faultsRoute | available |
| dbl | enabled |
| runTag | f9c264 |

## IOR-04 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| ok_client_received_result | PASS |  | {"status":200,"error":"{\"answer_verifiability\":{\"schema_version\":\"1\",\"sources\":[{\"connectionId\":\"demo-mysql\",\"schema\":\"dataforai\",\"sourceName\":\"superstore_orders\",\"table\":\"dataforai.s"} |
| ok_row_count_equals_client | PASS |  | {"audit":4,"client":4} |
| ok_column_count_equals_client | PASS |  | {"audit":2,"client":2} |
| ok_response_bytes_equals_client_body | PASS |  | {"audit":3670,"clientBody":3670} |
| ok_truncated_flag_equals_client | PASS |  | {"audit":0,"client":false} |
| ok_column_names_recorded | PASS |  | {"field":"response_columns_json","headers":["region","order_count"]} |
| ok_av_source_identity_equals_client | PASS |  | {"client":["superstore_orders"],"audit":["superstore_orders"]} |
| ok_av_cutoff_status_enum_equals_client | PASS |  | {"audit":"not_checked","client":"not_checked"} |
| ok_av_has_no_cutoff_values | PASS |  | {"cutoffTexts":["数据截止期未校验"]} |
| bad_client_received_error | PASS |  | {"text":"Invalid arguments: invalid_arguments:lucy_query:query_shape_required. lucy_query requires a non-empty \"measures\" array, for example {\"connectionId\":\"<connection"} |
| bad_outcome_not_ok | PASS |  | {"outcome":"error"} |
| bad_error_code_equals_client | PASS |  | {"clientCode":"invalid_arguments","errorDetail":"invalid_arguments:lucy_query:query_shape_required","decisionReason":"invalid_arguments:lucy_query:query_shape_required"} |
| bad_next_step_kind_field | INFO |  | {"field":"next_step_kind"} |
| oversize_fault_injected | PASS |  | {"events":1} |
| oversize_client_got_error_not_prepared_content | PASS |  | {"text":""} |
| oversize_summary_keeps_prepared_content | PASS |  | {"auditRows":4,"expectedRows":4} |
| oversize_delivery_terminal_failed_with_actual_reason | PASS |  | {"derived":{"state":"failed","reason":"response_too_large"},"ledgerTerminal":{"phase":"response_failed","verdict":"response_too_large","summary":{"method":"tools/call","tool":"lucy_query","reason":"response_too_large"}}, |

## IOR-01-post-fault-recheck — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| call_succeeded | PASS |  | {"status":200,"isError":false,"text":"{\"next_step\":{\"kind\":\"empty_result\",\"summary\":\"本次查询返回 0 行事实数据。\",\"query\":{\"connectionId\":\"demo-mysql\",\"sourceName\":\"superstore_wide_30d\",\"measures\":[\"superstore |
| args_exec_equals_independent_canonical | PASS |  | {"expectedBytes":1790,"expectedSha256":"b392b997b9c2b1e29737d141d893bb1d825b7256744f48f69794f9b9b4b1b025","storedBytes":1790,"firstDiff":null} |
| dimensions_30_all_recorded | PASS |  | {"recorded":30} |
| filters_5_values_recorded | PASS |  | {"recorded":5} |
| credentials_masked | PASS |  | {"leaked":0,"keysMaskedInPlace":true} |
| attempt_target_via_result | PASS |  | {"target":"KTX","via":"direct","result":"sent"} |
| attempt_sent_at_within_client_window | PASS |  | {"sent_at":"2026-12-10T04:50:09.385Z","clientWindow":[1796878209357,1796878209702]} |
| attempt_limit_clamped | PASS |  | {"sent":1000,"schemaMax":1000,"expectedClamped":1000,"recorded":1000} |
| attempt_args_30_dimensions | PASS |  | {"recorded":30} |
| attempt_filter_values_all_present | PASS |  | {"filters":5,"missingVals":[]} |
| row_policy_predicate_identity | INFO |  | {"extraFiltersInAttempt":0,"note":"夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制"} |
| above_max_limit_clamped_in_attempt | PASS |  | {"schemaMax":1000,"recorded":1000} |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-04.json](./2026-12-10-ior-suite-ior-04.json)。
