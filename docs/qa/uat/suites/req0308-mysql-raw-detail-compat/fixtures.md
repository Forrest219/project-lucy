# UAT-SUITE-REQ0308-MYSQL-RAW-DETAIL-COMPAT 夹具说明

- **环境档位**：Docker `lean`（隔离 Compose 项目 `lucy-uat-0307-0309`，MySQL 8.4 `demo-db`，端口 WebUI `55307`、MCP `57907`、MySQL `53307`）。
- **候选镜像**：`project-lucy:uat-v0441-0e6a73d9`（基于 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`，`gitDirty=false`，`lucyVersion="0.44.1"`，KTX `0.16.0`）。
- **配置切换与复原**：
  1. 基线对照：`demo-mysql` 无 `timezone` 配置，执行 3 次热态 `superstore_orders` 原生明细直查。
  2. 受控 IANA 正控：将 `demo-db` 设 `SET GLOBAL time_zone = '+08:00'` 并在 `ktx.yaml` 为 `demo-mysql` 写入 `timezone: Asia/Shanghai`，重载后执行 3 次热态直查。
  3. 白名单外负控：将 `ktx.yaml` 改为 `timezone: America/New_York`，重载后执行直查并核验公开回执脱敏与管理员侧 `access_log`/`trace_events` 的 `unsupportedOptionKey="timezone"`。
  4. 复原：恢复 `ktx.yaml` 无时区配置与 `SET GLOBAL time_zone = 'SYSTEM'`，会话结束 `down` 保卷。
