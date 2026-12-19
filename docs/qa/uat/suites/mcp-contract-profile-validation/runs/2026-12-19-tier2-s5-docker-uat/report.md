# UAT 跑次报告：UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION（REQ-0205）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-19 |
| 套件 | `UAT-SUITE-MCP-CONTRACT-PROFILE-VALIDATION`（`REQ-0205`） |
| 候选提交 | `ee7fb08f`（分支 `feat/v044-tier2-mcp-integration`，基线 `0b021208`） |
| 隔离镜像 | `project-lucy:v044-tier2-uat`（`linux/arm64`，`gitSha=3ea0ca24`，`lucyVersion=0.43.0`，`bundledKtxVersion=0.16.0`） |
| 环境档位 | Docker `lean` 隔离栈（无外部业务 DB，跑后已销毁并清理 `/tmp` 产物） |
| 判定 | **PASS WITH FINDINGS**（S5｜功能合同已收口，`mip exempt`；≠ 可上线；≠ 发布取证） |
| 收口记录 | [2026-12-19-tier2-mcp-suite-s5-closure-record.md](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |

## 实机验证摘要

1. **双 Profile 清单与门禁单测**：`lucy-r1-mcp-contract-smoke` 与双 Profile manifests 定向单测 20/20 通过；`node scripts/gates/lint-codename-freeze.mjs --base 0b021208` 通过。
2. **隔离栈实时 Profile 验证**：`current-v1` C01（默认预算口径下 `data_session_continue` + `data_session_begin`）、C06 `legacy`、C08 `obs_status_get({})` fail-closed 全部通过。
3. **Smoke CLI 实机运行与缺陷闭环**：`ee7fb08f` 修复 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 的 `denialReason()` 解析结构化 `result.data.reason`（`tool_absolute_deny`）；隔离栈实跑 `initialize` / `upstreamSemanticToolsHidden` / `deniedToolsHidden` / `forbiddenToolRejected` / `forbiddenTableRejected` / `catalog` / `rawSqlRejected` 全部通过。

## 保留 Finding

- **精简无业务库容器范围**：隔离 Docker 容器未挂载外部业务数据库，Smoke CLI 中依赖真实业务表数据的查询类子项（`explainQuery`、`readSourceMetadata` 等）未跳过或伪造通过，留待带外部业务库的发版候选环境覆盖。
