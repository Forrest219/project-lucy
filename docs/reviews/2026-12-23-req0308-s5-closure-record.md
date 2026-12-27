# REQ-0308 S5 功能合同收口记录（2026-12-23）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0308](../backlog/entries/REQ-0308-mysql-raw-detail-option-diagnostics-and-compat.md) |
| Spec / Plan | [Spec v1.0](../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md) · [Plan v1.0](../plans/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-plan.md) |
| S2 独立终审 | [2026-12-23 REQ-0308 S2 评审](../reviews/2026-12-23-req0308-s2-review.md) |
| 代码合入提交 | PR #203 `a7b9841c730de5ac817cb0d9d93eab6f45c4b2c3`（验证基线 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`） |
| UAT 套件与跑次 | `UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT` · [2026-12-23 跑次报告](../qa/uat/suites/req0308-mysql-raw-detail-compat/runs/2026-12-23-req0308-lean-mcp/report.md) |
| 结论 | **S5｜功能合同已收口（PASS）**；≠ 可上线；≠ 替代 Release Gate |

## 收口依据

1. **隔离 Docker `lean` MySQL 8.4 实机纯 MCP 验证全通过**（镜像 `project-lucy:uat-v0441-0e6a73d9`，`gitDirty=false`）：
   - SC-02 / SC-04：`timezone: Asia/Shanghai`（静态映射 `+08:00`）在 MySQL `+08:00` 会话下 3 次热态直查全命中 `directRead="sent"`（40–47 ms 对无时区基线 35–51 ms，返回 5 行），公开回执不含 `detailExecution` 或 `unsupportedOptionKey`。
   - SC-01 / SC-03：`timezone: America/New_York`（DST，不在受控白名单）29 ms fail-closed 拒绝，公开回执零泄露（不含 `detailExecution`/`unsupportedOptionKey`/主机名/凭据）；管理员侧 `access_log`（id=57）与 `trace_events`（id=86）均落盘 `stage="config"`、`cause="unsupported_option"`、`unsupportedOptionKey="timezone"`。
   - 附实机观测（非阻塞）：当 MySQL 服务端 `@@global.time_zone='SYSTEM'` 而配置 `Asia/Shanghai` 时，`verifyMysqlSessionProbe` 仍按既有契约 fail-closed，避免客户端与服务端静默时区漂移。
   - SC-05：`plain-mysql-detail-connection.test.ts`、`published-plain-mysql-detail.test.ts`、`req0270-detail-execution-diagnostics.test.ts`、`plain-mysql-raw-detail-regression.test.ts`（含 `FP17-03`/`FP17-05`）全绿（10 套件 159/159 PASS）。
2. **交互合同豁免**：纯服务端 MCP Proxy 变更，不触及 WebUI，免前台浏览器验证。
3. **环境清理**：配置与 MySQL 时区已复原，隔离栈 `lucy-uat-0307-0309` 已 `docker compose ... down`（保留 named volume）。
