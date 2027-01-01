# REQ-0378 夹具与资源基线

- **资源档**：最低配置 `2C/4Gi`，[`lean` 档](../../scale-baseline.md#new-contracts)，复用隔离具名卷。
- **Compose 生命周期**：显式项目名 + 仓内 `deploy/compose/` 文件，一次性任务用 `run --rm`，结束 `down`（保留 named volume）。
- **日志真值夹具**：独立清单生成 181 条 `lucy_query`、43 条 `lucy_catalog`、45 条 `lucy_read_source`（共 269 条历史无原名行），另加窗外、其他 Agent、新写入含原名行、多端点（`mcp-http` / `data-api-http` / `NULL`）、未知工具、协议行及同号 `auth_failure_log` 401 行。
- **角色与凭据夹具**：隔离构造仅旧名、仅规范名、混合（含 `lucy_query` 与 `data_query_run`）、含未知项的角色及独立只读凭据，不借客户环境或扩大原身份权限。
