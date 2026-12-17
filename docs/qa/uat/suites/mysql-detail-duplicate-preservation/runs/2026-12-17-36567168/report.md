# REQ-0267 MD-05／06／07 推进记录（2026-12-17 · 候选 36567168）

**PARTIAL · 未达 S5。** 本轮新增惰性 test-only 停点后，MD-05、MD-06 与 MD-07 的 MySQL 六组矩阵全部通过；MD-07 的原生 Doris／Hive、兼容代理与升级前端点清单仍未执行，按纪律保留 **BLOCKED**。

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
| MD-07（Doris/Hive） | **BLOCKED** | 原生 Doris 2.0.14 与 Hive 4.0.0 的真实建表/查询回归、兼容代理与升级前合法端点清单未执行。 |
| MD-08 | **PASS（审计/预算）** | 5 次明细各 1 条审计、`response_row_count=12`、预算并发 1→0；UAT-MIP pr 双侧 340/340、无 D8 回退、哨兵 PASS。 |

## 结论

- MD-05／06 与 MD-07 的 MySQL 六组已闭合；MD-07 仍缺 Doris／Hive 与兼容清单，S5 不得登记。
- 隔离栈已 `down` 保卷；未合入、未推送、未发布。

## 复现

```sh
node scripts/uat/req0267/setup.mjs
node scripts/uat/req0267/run-suite.mjs
node scripts/uat/req0267/run-windows.mjs
node scripts/uat/req0267/run-capacity.mjs
node scripts/uat/req0267/run-matrix.mjs
```
