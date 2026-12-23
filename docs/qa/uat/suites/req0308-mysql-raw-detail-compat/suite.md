# UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT` |
| 关联需求 | [REQ-0308](../../../../backlog/entries/REQ-0308-mysql-raw-detail-option-diagnostics-and-compat.md) |
| 配对 Spec | [REQ-0308 Spec](../../../../specs/lucy-20261223-req0308-mysql-raw-detail-option-diagnostics-and-compat-spec.md)（v1.0） |
| 必做环境 | Docker `lean`（隔离栈 `lucy-uat-0307-0309`，MySQL 8.4 + 纯 MCP `data_query_run` + `mip local` 对照）；纯后端/MCP 路径，豁免前台浏览器 |
| 验收面 | `mcp`（`strict`，`mip local`） |
| 目标范围 | SC-01–SC-05：零放宽安全红线、受控无 DST IANA 时区映射（`Asia/Shanghai` → `+08:00`）命中原生直查、白名单外时区（`America/New_York`）fail-closed 并在管理员侧 `detailExecution` 透出 `unsupportedOptionKey="timezone"` 且公开回执零泄露、`FP17-03`/`FP17-05` 确定性回归单测 |
| 关联文件 | [cases.md](cases.md) · [fixtures.md](fixtures.md) |
