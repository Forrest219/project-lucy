# CDP-01 故障注入脚本化预检——ops-step-uat 通道在替换循环下不可达

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`；隔离 `lucy-gday0`（WAL 权威，2C/4Gi，target-3m）；override `docker-compose.demo.uat-inject.override.yml` 已开 `LUCY_OPS_STEP_UAT=1` |
| 结果 | **BLOCKED（环境面）**：ops-step-uat 注入面返回 `ACCESS_GUARD_SYNC_UNAVAILABLE`（WAL 模式下 access-guard sync 通道在 control-plane 替换循环后未恢复同步） |

## 过程

1. 复用注入基建 `webui/server/admin/ops-step-uat.ts`（display-hold：`build`／`metadata`／`digest`；role-save-hold）。override 文件已落 `deploy/compose/docker-compose.demo.uat-inject.override.yml`。
2. `docker compose -f demo.yml -f split.yml -f split-wal.yml -f uat-inject.override.yml up -d`：栈以 `LUCY_OPS_STEP_UAT=1` 启动，WAL 卷保留，policylevel rev 递增正常（`wal-11`）。
3. 预检：`GET /api/admin/ops-step-uat/display-hold`（owner 会话）→ **503 `ACCESS_GUARD_SYNC_UNAVAILABLE`「配置写入暂不可用，请在服务恢复后重试。」**（连续多次）。
4. 对照：同窗口 `POST /api/admin/agents/:id/tokens`（WAL 写端口）200／`wal-11`——WAL 写路径本身健康，问题在注入面所挂的 access-guard sync IPC 通道。
5. supervisor 同期事件：control-plane 替换累计 18 次（含启动窗与窄写触发）；`lucy-control-plane.state.json` 当前 `ready gen 21`。

## 归因与维修方向

- **access-guard sync IPC 通道（`access-guard-channel.ts`）在 control-plane 生命周期反复替换后没有自动重连证据**：ops-step-uat 的行为控制通道走该通道，而主 WAL 写端口（token 签发）不复用同一路径，故两侧表现分离。
- 建议作为**独立运行面缺陷**登记：注入面/行为控制通道在 `rss-replace` 循环下的恢复语义（可与 REQ-0143 看门狗保活、REQ-0200 拒绝形状一并排期）；修复前 CDP-01 全量注入用例不可跑。
- 本步产物已提供 override 文件，栈切回正常档只需移除该 override。

## 边界

- `uat-inject.override.yml` 仅用于本栈；若后续栈恢复，删除该 override 即可回到正常形态。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。

## 复核修正（2026-12-07，不改写上文原始观测）

- 上文「归因与维修方向」中的 **access-guard 通道不自动重连** 判断不成立。复核发现 `ACCESS_GUARD_SYNC_UNAVAILABLE` 由 split 控制面路由白名单的默认拒绝兜底（`webui/server/index.ts`，`splitReadOnlyTest` 钩子）对非白名单路由直接返回，与守卫通道状态无关；`/api/admin/ops-step-uat/*` 不在白名单内，因此注入面在任何情况下都会得到该 503。单测（`control-plane-start.test.ts`）在无守卫通道参与时即可复现。
- 修复：仅当 `LUCY_OPS_STEP_UAT=1` 时放行 `/api/admin/ops-step-uat/*`；未开时仍落入原兜底。
- 状态：代码与单测已落，**未经实机复验**；CDP-01 的 BLOCKED 判定待在候选镜像上重跑后再裁定。
- ≠ UAT PASS；≠ 可上线。
