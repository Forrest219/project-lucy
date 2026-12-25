# v0.45.0 Batch-2 S3 实机 Docker 服务端与隔离恢复核验记录（Wave-1～Wave-3）

| 元数据 | 内容 |
|---|---|
| 覆盖条目 | `REQ-0177`（Wave-1 安全盲区）、`REQ-0178`（Wave-1 凭证防线）、`REQ-0253`（Wave-2 遥测隔离与指标代次底座）、`REQ-0174`（Wave-2 一致恢复引擎与隔离恢复） |
| 候选镜像／提交 | `project-lucy:batch2-s3-uat`（`gitSha=44eb84c3c1118ba7bb9d6d33a1dd659db80c8ff6`，`gitDirty=false`，`lucyVersion=0.44.2`，`bundledKtxVersion=0.16.0`） |
| 当前阶段裁定 | 上述 4 项均维持 **S3（开发进行中）**、测试台 **NOT RUN（待 `REQ-0251` 与 `REQ-0262` 落地并完成 MCP `gov_*`／职责工具全套 UAT 后再行收口）**；**≠ UAT PASS；≠ 功能合同收口；≠ 可上线** |

## 1. 实机 Docker 验证捕捉并修复的产品缺陷

- **缺陷（在 Wave-3 真实 SQLite 容器 UAT 首轮暴露）**：`webui/server/admin/all-enabled-wide-package.ts` 中 `selectorCoversEnabledTable` 原先仅从带点表名拆分 `schema`，对 SQLite / DuckDB 等 `enabled_tables` 存裸表名（如 `orders`、`people`）但手工 `tableSelectors` 携带 `schema: "main"` 的场景，因 `undefined !== "main"` 误判为不覆盖，导致 `operator` 对混合 `[手工全表宽包, 窄包]` Agent 执行停用/删除返回 `200` 而非 `403 OWNER_REQUIRED`。
- **根治提交**：`44eb84c3` 在 `widePackageOptionsFromConnections` 透传 `schemasByConnection`，当 `enabled_tables` 为裸名且连接已配置 `schemas` 时按配置 schema 集合校验（同步保留错误 schema 如 `wrong_schema` 拒判）；补充 `webui/server/__tests__/req0170-wb-runtime-gates.test.ts` 回归单测并在干净镜像上实机复验通过。

## 2. 隔离 Docker 实测矩阵（`lucy-batch2-s3-uat` + `lucy-batch2-s3-restored`）

| 编号 | 条目 | 实测项与关键观测 | 结果 |
|---|---|---|---|
| `SVC-01` | `REQ-0177` B7 | `POST /api/admin/admins` 提交保留字 `adminId="mcp-delegations"` → HTTP `400 ADMIN_ID_RESERVED` | PASS |
| `SVC-02` | `REQ-0177` B5 | `POST /api/admin/row-policy/templates`：`ops` 操作员 → HTTP `403 OWNER_REQUIRED`；`owner`（`dryRun:true`）→ HTTP `200` | PASS |
| `SVC-03` | `REQ-0177` B6 | `DELETE /api/admin/roles/lucy_ops_reader` → HTTP `403 PROTECTED_ROLE` | PASS |
| `SVC-04` | `REQ-0178` B4 | `DELETE /api/admin/agents/demo_agent/tokens/p0-sqlite-demo-full`（`dryRun:true`）→ HTTP `200`，`impact.revokedRecordsWritten === false`，列表原 Token 保留 | PASS |
| `SVC-05` | `REQ-0177` B1 + `REQ-0178` B2 | 新建 `sqlite-demo` 业务连接（`orders`、`people`），构造手工 `tableSelectors` 全表宽包＋单表窄包混合 Agent 与纯窄包 Agent：`ops` 停用/删除混合宽包 Agent → 均被 `403 OWNER_REQUIRED` 拦截；`ops` 停用/删除纯窄包 Agent → 均返回 `200` | PASS |
| `SVC-06` | `REQ-0253` | `GET /api/metrics/binding-options` 仅返回业务连接 `sqlite-demo`（排除 `lucy-ops` 与 `platform-telemetry`）；路径穿越 `?metricId=../etc/passwd` → HTTP `400`；`GET /api/metrics/health` → HTTP `200`；`POST /api/metrics` 与 `DELETE /api/metrics/sales.uat_orders_count` 实测容器 `.ktx-ui/metric-catalog-generation.json` 从 `3` 递增至 `4` | PASS |
| `SVC-07` | `REQ-0174` 捕获与恢复 | 自运行容器 `/data/lucy` 执行 `captureConsistentRecoveryPoint`（23 份文件＋3 个 SQLite 一致性备份，排除 `.ktx-ui/webui-session-secret`）＋`exportSecurityBaseline`（`bootstrap_consumed=true`）：无基线恢复 → `status="isolated"`；带匹配基线恢复 → `status="restored"`（吊销 35 条管理员会话、递增 `accounts_epoch` 2 次、重写 `bootstrap_state="consumed"`） | PASS |
| `SVC-08` | `REQ-0174` 独立隔离容器复启 | 将 `target-restored` 恢复目录导入全新 Compose 项目 `lucy-batch2-s3-restored`（独立 named volume）启动并健康就绪后 HTTP 实测：`/api/auth/status` `mode="required"`（未重开认领）；持恢复前 `owner` Cookie 访问 `/api/admin/tokens` → HTTP `401`（零复活）；凭现有 `owner` 密码重新登录 → HTTP `200`，`/api/admin/tokens` 与 `/api/metrics/binding-options`（`sqlite-demo`）→ HTTP `200` | PASS |

## 3. 缺口与后续

1. `REQ-0177` / `REQ-0178` 的 MCP 控制面工具（`gov_role_apply`、`gov_row_policy_apply`、`gov_token_apply`、`gov_agent_apply`）与 `REQ-0253` 的 `shared_operations` 写面依赖前置底座 `REQ-0251` 与 `REQ-0262`，仍待后续 S3 波次落实并触发各自正式 UAT 套件。
2. `REQ-0174` 的全进程冻结编排与多状态恢复点 CLI/API 入口尚待后续补全后再走正式 `UAT-SUITE` 立项验收。
3. 本轮验证结束后已执行 `docker compose ... -p lucy-batch2-s3-restored down` 与 `-p lucy-batch2-s3-uat down`，并清理宿主机临时凭据与临时恢复包目录。
