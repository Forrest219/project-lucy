# IQC-v043 全量 artifact 复跑（2026-12-19）

| 元数据 | 内容 |
|---|---|
| 结果槽 | `IQC-v043` |
| 判定 | **BLOCKED**（无 FAIL） |
| 候选 | `project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68` · `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42` |
| Base | `project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14` · `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988` |
| 证据 | `result.json` · `evidence-index.jsonl` |
| 说明 | 本跑次把独立 phase／Base 对照／真实宿主结果接入套件 runner；仍不宣称整套 PASS。 |

## 逐案

| Case | 状态 | 原因 |
|---|---|---|
| `IQC-R0` | PASS | — |
| `IQC-01` | BLOCKED | `browse_only_wiki_search_hidden_by_legacy_allow:ID-B` |
| `IQC-02` | BLOCKED | `journey_privacy_off_and_gate_fixture_missing:J(privacy_off_instance,gate_oracle)` |
| `IQC-03` | PASS | — |
| `IQC-04` | BLOCKED | `upstream_observation_fixture_missing:IQC-04` |
| `IQC-05` | BLOCKED | `phase_results_blocked:budget-threshold=BLOCKED` |
| `IQC-06` | BLOCKED | `budget_baseline_fixture_missing:IQC-06` |
| `IQC-07` | BLOCKED | `proxy_restart_flow_not_driven:IQC-07` |
| `IQC-08` | PASS | Base 结果集一致 |
| `IQC-09` | BLOCKED | `journey_privacy_retention_fixture_missing:J(privacy_off_instance,journey_gate,8001_source_name),T(365d_retention_backfill)` |
| `IQC-10` | BLOCKED | `legacy_row_and_watermark_fixture_missing:IQC-10(legacy_null_rows,ATU-02_03_watermark,probe_sequence_source_fixture)` |
| `IQC-11` | PASS | 候选 p95 286.998917 ms vs Base 288.733458 ms，-0.60% |
| `IQC-12` | PASS | 候选／Base 两臂真实宿主均 PASS |

## 结论

`IQC-08`／`IQC-11`／`IQC-12` 已由独立证据接入套件并转 PASS；`IQC-05` 仍因 budget-threshold 的 turn 关联未完成而 BLOCKED。整套保持 BLOCKED，不得记为 PASS 或可上线。
