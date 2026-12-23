# UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT 用例清单

| 用例 ID | 对应 Spec | 场景 | 通过标准 |
|---|---|---|---|
| `MRD-R0` | 前置 | 候选镜像与健康校验 | `/api/health` 返回 `lucyVersion="0.44.1"`、`gitSha=0e6a73d99...`、`gitDirty=false`，无时区基线 `superstore_orders` 明细 3 次热态直查成交（`directRead="sent"`） |
| `MRD-01` | SC-02 / SC-04 | 受控无 DST IANA 时区 `Asia/Shanghai` 命中原生直查 | `demo-db` 会话时区 `+08:00` 且 `ktx.yaml` 配置 `timezone: Asia/Shanghai` 重载后，3 次热态 `data_query_run` 全部成交返回 5 行，审计 `detailExecution` 为 `stage="read"` / `outcome="ok"` / `directRead="sent"`，公开回执不含 `detailExecution` / `unsupportedOptionKey` |
| `MRD-02` | SC-01 / SC-03 | 白名单外 DST 时区 `America/New_York` fail-closed + 管理员侧枚举 | `ktx.yaml` 配置 `timezone: America/New_York` 重载后，`data_query_run` 拒绝（`isError=true`），公开回执不含 `detailExecution` / `unsupportedOptionKey` / 主机名或凭据；管理员 `access_log` 与 `trace_events` 的 `detailExecution` 均落盘 `stage="config"`、`cause="unsupported_option"`、`unsupportedOptionKey="timezone"`、`directRead="not_sent"` |
| `MRD-03` | SC-01 | MySQL 会话时区与配置不一致时 fail-closed 观测 | `demo-db` 为默认 `SYSTEM` 而 `ktx.yaml` 配 `Asia/Shanghai`（映射 `+08:00`）时，`verifyMysqlSessionProbe` 拒绝直查，不静默放行 |
| `MRD-04` | SC-01 / SC-05 | 安全红线零放宽与 `FP17-03` / `FP17-05` 确定性单测回归 | `plain-mysql-detail-connection.test.ts`（38）、`published-plain-mysql-detail.test.ts`（17）、`req0270-detail-execution-diagnostics.test.ts`（15）、`plain-mysql-raw-detail-regression.test.ts` 全绿 |
