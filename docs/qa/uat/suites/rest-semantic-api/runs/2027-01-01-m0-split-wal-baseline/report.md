# REQ-0198 M0 — `0.46.0` 显式 `split + 完整 WAL` 底座探针实测报告

| 字段 | 内容 |
|---|---|
| 日期 | 2027-01-01（Asia/Shanghai） |
| 关联 | [REQ-0198](../../../../../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec §5](../../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md#phase1-dependencies) · [S3 开工前核对](../../../../../reviews/2027-01-01-req0198-s3-readiness-check.md) |
| 基线提交 | `6f66b4a0d58f7c7a24c28fbd3ea7412af0d79932`（`gitDirty=false`，`0.46.0 Preview`） |
| 镜像 | `project-lucy:req0198-m0`（`linux/arm64`，`@kaelio/ktx 0.16.0`） |
| 运行栈 | 隔离 Compose 项目 `lucy-req0198-m0`（`docker-compose.demo.yml` + `split.yml` + `split-wal.yml`），WebUI `:55198` / Proxy `:57898` / MySQL `:53398` |
| 结论 | **PASS（M0 五项同配置底座探针全绿）**；会话结束已 `docker compose down` 保留卷 |

## 五项同配置底座实测结果

| # | 核对项 | 实测结果 | 判定 |
|---|---|---|---|
| 1 | 三进程隔离（`lucy-supervisor` + `ktx` + `mcp-proxy` + `control-plane`） | 容器内 PID 1 为 `lucy-supervisor`，子进程含 `ktx mcp start` (`127.0.0.1:7878`)、`lucy-mcp-proxy` (`:7879`)、`lucy-control-plane` (`:5174`)；`/livez` 200、`/api/health` 200、`ktxRuntime.ready=true` | PASS |
| 2 | 显式 `split + 完整 WAL` 迁移与权威读写 | 环境变量 `LUCY_SPLIT_READONLY_TEST=1`、`LUCY_SPLIT_RUNTIME=1`、`LUCY_SPLIT_WAL_READONLY_TEST=1`、`LUCY_SPLIT_WAL_WRITE_TEST=1`；`/data/lucy/.lucy-access/access.sqlite` 与 `-wal` 自动迁移就绪 | PASS |
| 3 | UDS 连续代次同步与保护确认 | Owner bootstrap 后向 `demo_agent` 签发 Token 返回 `200`，`policyVersion=wal-2-20c442f4…`，`policyRuntimeAck=true` | PASS |
| 4 | Role 索引求值与纯 MCP 主路径 + 预期拒绝 | 纯 MCP `initialize` 200、`tools/list` 200（10 个数据面工具，无 `lucy_ops_*`）；越权调用 `lucy_ops_connection_tables` 返回拒绝（`isError=true`） | PASS |
| 5 | 撤权发送屏障与合法恢复 | `DELETE /api/admin/agents/demo_agent/tokens/...` 返回 `200`（`policyRuntimeAck=true`），旧 Token 立即调用 MCP 返回 `401`；新签发 Token（`policyRuntimeAck=true`）后纯 MCP `initialize` 返回 `200` 恢复 | PASS |

## 边界说明

- 本报告仅覆盖 `T1/T2` 集成前所需的 `0.46.0` 同配置 `split + 完整 WAL` 五项底座探针，不替代 `REQ-0171` 历史整套套件或 `REQ-0198` 功能 UAT。
