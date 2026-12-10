# UAT-SUITE-LUCY-IO-FULL-RECORD — 2026-12-10 全量 IOR 探针矩阵

| 元数据 | 内容 |
|---|---|
| 文档名称 | IOR 全量探针矩阵跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Claude (Builder) |
| 委托人 | xingchen |
| 基于材料 | Spec v1.2／Plan v1.1（REQ-0219）；`scripts/uat/ior-suite-runner.mjs --case IOR-01` |
| 适用范围 | 隔离本机 Docker 的 IOR 探针结果；不是整套 PASS、功能合同收口或可上线结论 |
| 输出位置 | `docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-iso-postfault/2026-12-10-ior-suite-ior-01.md` |

## 判定

**SUITE_ALL_REQUIRED_PASS** — 必做用例任一 FAIL／BLOCKED／SKIPPED 即整套不得 PASS／PASS WITH GAP。

| 用例 | 结果 | 原因码／摘要 |
|---|---|---|
| IOR-01 | PASS | 全部子检查通过 |

## 环境

| 项 | 值 |
|---|---|
| webui | http://127.0.0.1:55186 |
| mcp | http://127.0.0.1:57892/mcp |
| container | lucy-ior-uat-lucy-1 |
| wideSource | superstore_wide_30d |

## IOR-01 — PASS

| 子检查 | 结果 | 原因码 | 明细 |
|---|---|---|---|
| mcp_accepted | PASS |  | {"status":200} |
| dims_recorded | PASS |  | {"dimHits":35} |
| credential_masked | PASS |  | {"sample":"{\"connectionId\":\"demo-mysql\",\"dimensions\":[{\"field\":\"superstore_wide_30d.dim_01\"},{\"field\":\"superstore_wide_30d.dim_02\"}"} |
| ingress_and_op | PASS |  | {"request_id":"ior-01-d242","outcome":"error","args_exec":"{\"connectionId\":\"demo-mysql\",\"dimensions\":[{\"field\":\"superstore_wide_30d.dim_01\"},{\"field\":\"superstore_wide_30d.dim_02\"},{\"field\":\"superstore_wi |

## 非结论

- 本跑次不主张整套 PASS、功能合同收口或可上线。
- IOR-12：SKIPPED（委托人指示 optimization-ab 不做）。
- 机器 JSON：[2026-12-10-ior-suite-ior-01.json](./2026-12-10-ior-suite-ior-01.json)。
