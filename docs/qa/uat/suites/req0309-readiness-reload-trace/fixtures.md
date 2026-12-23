# UAT-SUITE-REQ0309-READINESS-RELOAD-TRACE 夹具说明

- **环境档位**：Docker `lean`（隔离 Compose 项目 `lucy-uat-0307-0309`，全新隔离卷，端口 WebUI `55307`、MCP `57907`、MySQL `53307`）。
- **候选镜像**：`project-lucy:uat-v0441-0e6a73d9`（基于 `origin/main` `0e6a73d994140b8aecd185dedf021bd4d04052b2`，`gitDirty=false`，`lucyVersion="0.44.1"`，KTX `0.16.0`）。
- **步骤与复原**：
  1. 新卷冷启动后直接采样 `GET /api/health`，确认冷态 `protected_blocked` / `unverified`。
  2. 执行 `POST /api/semantic-assets/reindex` 与 `POST /api/admin/mcp-runtime/reload`，立即采样 `GET /api/health` 核验同步刷新后的 `ready` 状态与时间戳。
  3. 临时移开容器内 `/data/lucy/.ktx-ui/publish-workbench` 触发真实 `field_exposure_unavailable`（`index_not_synced`）拒绝，核验公开 MCP 回执零泄露及 `audit.sqlite` 中 `trace_events`（`span_type="mcp_tools_call"`）结构化 `detailExecution` 字段，随即复原目录并 `down` 保卷。
