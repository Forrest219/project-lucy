# REQ-0267 MD-05／06／07 推进记录（2026-12-17 · 候选 36567168）

**PASS · S5。** 本轮补齐惰性 test-only 停点后，MD-05／06／07 全部通过（含原生 Doris 12 行与 Hive 6 行外部 Catalog 合法请求，均未被新路径接管）；MD-01–04 与 MD-08 此前已通过。

[专项套件](../../suite.md) · [用例](../../cases.md) · [夹具](../../fixtures.md)

## 候选

- 提交 `365671680ae46ff92e820a64dd02709fcd0a9ef5`，镜像 `sha256:3fe515e5aa797a3b3f832d2a963708889a8b7350a1da79c61157e305a72e7ab0`。
- 新增 `response_prepared_hold` 停点：仅在 `LUCY_AUDIT_TEST_FAULTS=1` 且显式配置时暂停，生产默认惰性；放行走 `POST /api/admin/audit/test-faults/release`。

## 结果

| 用例 | 判定 | 证据 |
|---|---|---|
| MD-05 | **PASS** | 在 `response_prepared_hold` 窗口内发布新 generation 后放行：旧结果 `isError=true`、零行；访问审计 `response_row_count=null`；恢复后同请求 12 行。`windows.json`。 |
| MD-06 | **PASS** | `agent=1/connection=2/global=2`：两路持有占满全局名额时第三路被拒且零行；断开持有者后名额释放，重试 12 行；单终态审计一致。`capacity.json`。 |
| MD-07（MySQL） | **PASS（6/6）** | 5.7.44／8.0／8.4 × 仅 driver／显式 `engine: mysql`，六组均 12 行、1 个额外副本、列头 `start_time, app_name`。`matrix.json`。 |
| MD-07（Doris/Hive） | **PASS** | 原生 Doris 12 行／1 额外副本；原生 Hive（Doris HMS external catalog `hive.default`）6 行；两者 `executionAdapter` 均未标记 `lucy_mysql_raw_detail`，未被新路径接管。`doris-hive.json`。 |
| MD-08 | **PASS（审计/预算）** | 5 次明细各 1 条审计、`response_row_count=12`、预算并发 1→0；UAT-MIP pr 双侧 340/340、无 D8 回退、哨兵 PASS。 |

## 结论

- MD-01–08 全项通过，S5 功能合同已收口；≠ 可上线、≠ 发布取证。
- 隔离栈已 `down` 保卷；未合入、未推送、未发布。

## 复现

```sh
node scripts/uat/req0267/setup.mjs
node scripts/uat/req0267/run-suite.mjs
node scripts/uat/req0267/run-windows.mjs
node scripts/uat/req0267/run-capacity.mjs
node scripts/uat/req0267/run-matrix.mjs
```
