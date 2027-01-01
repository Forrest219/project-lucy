# REQ-0391 隔离 Docker `lean`（`2C/4Gi`）与真实前台 Chrome UAT 跑次报告

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0391-TRACE-CALLS-AUTH-FAILURE-FILTER` |
| 关联需求 | [REQ-0391](../../../../../backlog/entries/REQ-0391-trace-calls-auth-failure-filter-parity.md) · [Spec](../../../../../specs/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-spec.md) v1.0 · [Plan](../../../../../plans/lucy-20270101-req0391-trace-calls-auth-failure-filter-parity-plan.md) v1.0 |
| 执行日期 | 2027-01-01（北京时间） |
| 执行者 | Antigravity（独立 QA，独立于 Claude Code 实现 Worker） |
| 目标版本 | `v0.46.0`（同列车非核心缺陷修复；`mip exempt`） |
| 改前基线镜像 | `lucy-req0391:before` · `gitSha=bd9e61832c3034cc6eef1d1b0136141fff2b9d70` · `gitDirty=false` · `sha256:0a2f1f5c4d13ba3fe50ddccd8f9fb87c1e1c79258a9b845f401eed8cd8c37347` |
| 候选镜像 | `lucy-req0391:candidate` · `gitSha=144c3190dbeb7b4a41cfe277cc72e3e39dfb32a3` · `gitDirty=false` · `sha256:e6f9a1fd0a32154a960ba2a542120f97ab059688087c83eae37674afd600d425` · `0.46.0 Preview`（`bundledKtxVersion=0.16.0`） |
| 环境与资源核验 | 隔离 Docker Compose `-f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -p lucy-uat-391`（端口 `55391`/`57391`/`53391`）；`docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}' lucy-uat-391-lucy-1` 改前与候选均严格输出 **`2000000000 4294967296`**（`2C/4Gi`）；`lean` 夹具档位，复用同具名卷 `lucy-uat-391_lucy-demo-data` |
| 验证面 | 真实前台桌面 Chrome（`1920×1080`，`channel: "chrome", headless: false`）＋管理 API（Trace & Legacy）＋文件库只读 Worker＋v1/v2 导出包＋`401 AUTH_REQUIRED` 权限负控恢复 |
| 最终判定 | **PASS**（`UAT-391-01`～`UAT-391-06` 6/6 全通过，0 FAIL / 0 BLOCKED / 0 `pageerror` / 0 Worker 导入错误；本条功能合同收口不表示可上线） |

---

## 1. 夹具与改前基线对照（真实复现缺陷）

在同一隔离容器与具名卷中灌入 [`fixtures.md`](../fixtures.md) 确定性样本（时间窗 `2027-01-01T01:06:35.000Z`～`2027-01-01T01:07:00.000Z`，处于默认 24h 窗口内）：
- `access_log`：`C1`–`C10`（ID `1`–`10`，覆盖全部 7 个现行 `AccessGrade`、`4` 个 `accessClass` 含非协议 `probe` `C6`，以及 `security.sqlite` `maxSeq=2` 真实 `response_delivered` 终态事件绑定 `op_391_c1`）；
- `auth_failure_log`：`AF1`（`id=1`, `token_expired`, `sha256:tok-a`, `u-alpha`, `10.0.0.1`）、`AF2`（`id=2`, `token_revoked`, `sha256:tok-b`, `u-beta`, `10.0.0.2`）、`AF3`（`id=3`, `missing_bearer`, `NULL`, `NULL`, `10.0.0.3`）、`AF4`（`id=4`, `origin_not_allowed`, `NULL`, `NULL`, `10.0.0.1`）。

在**改前基线**（`lucy-req0391:before` @ `bd9e61832`）上实测复现全部目标缺陷：
- `GET /api/admin/audit?traceSchema=1&tool=lucy_query`（无 `includeAuthFailures`）：返回 HTTP `200`，`callIds=[1,2,3]`，**泄漏 `authFailureCount=4`、`authIds=[1,2,3,4]`**（API 耗时 `789.2 ms`）；
- `GET /api/admin/audit?accessGrade=browse`（旧路径）：返回 HTTP `200`，`callIds=[6]`，**泄漏 `authFailureCount=4`**；
- `GET /api/admin/audit?traceSchema=1&tokenHashPrefix=sha256:tok-a`：返回 HTTP `200`，**跨令牌泄漏 `authIds=[1,2,3,4]`（`authFailureCount=4`）**；
- 真实前台 Chrome `1920×1080` 打开 `/admin/audit?tab=calls`（`slowOnly` 关闭）在高级筛选输入 `lucy_query`：Network 确认请求带 `traceSchema=1`、无 `includeAuthFailures`、HTTP `200` 且响应含 `traceRead`，页面摘要明确暴露 `调用记录 1–3 / 共 3 条 · 独立鉴权失败共 4 条（本页 4 条，不计入调用筛选总数）`，首行直接渲染 `鉴权失败 | token_expired | 10.0.0.1 · sha256:tok-a | 拒绝`。

---

## 2. 逐项验收结果（候选镜像 `144c3190d`，`gitDirty=false`）

| 用例 | 合同 | 执行结果 | 实测关键证据（脱敏） |
|---|---|---|---|
| `UAT-391-01` | SC-01 | **PASS** | Trace 路径 20/20 项调用维度（`tool=lucy_query`→`[1,2,3]`、`tool=data_query_run`→`[4]`、`outcome`/`primaryStatus`/`callSource`×2/`tableSearch`/`sessionId`/`turnId`/`eventId`/`key`/`platform`/`deviceName`、全部 7 个现行 `AccessGrade` 含 `connect`+`includeProtocol=true`→`[5]`）与旧路径 20/20 项均命中精确非空目标 ID 且 `authFailureCount=0`、`authIds=[]`；空白边界 `tool=%20%20` 双路径均返回 `total=0`、`entries=[]`、`authFailureCount=0`；`tool=lucy_query&limit=2` 携带冻结 `traceRead.filters`＋`readToken` 跨页返回第 1 页 `[1,2]`（`auth=0`）、第 2 页 `[3]`（`auth=0`）；篡改旧 `readToken` 的 `tool`/`tokenHashPrefix`/`includeAuthFailures` 三组均返回 `400 AUDIT_READ_TOKEN_INVALID` |
| `UAT-391-02` | SC-02 | **PASS** | Trace 默认时间线返回 `[1,2,3,4]`（`4`），`user=u-alpha`→`[1]`（`1`），`clientIp=10.0.0.1`→`[1,4]`（`2`），`includeProtocol=true`/`accessGrade=exclude_connect`/`accessGrade=all`/`accessClass=all` 均保留 4 条；`tool=lucy_query` 叠加 `includeAuthFailures=1`/`true`/`TRUE` 均返回 `[1,2,3]`+`4` 条（`limit=2` 冻结续页两页依次返回 `[1,2]` 与 `[3,4]`）；显式 `includeAuthFailures=0`/`false` 返回 `0`；旧路径兼容四组（`includeSummary=1&questionState=reported`、`questionState=reported`、`callSource=AGENT`、`accessGrade=metadata`）均与旧路径基准完全一致（9 调用 + 4 `auth_failure`），叠加 `tool=lucy_query` 后正常排除（`authFailureCount=0`）；v1 `/api/admin/audit/export-pack` `auth_failure_log.csv` ID `[1,2,3,4]` 与原因 `["token_expired","token_revoked","missing_bearer","origin_not_allowed"]` 100% 一致；v2 `/api/admin/audit/export-pack-v2`（`mode=diagnostic&confirmDiagnostic=true`）HTTP `200` 产出 `["calls-v2.csv","manifest.json","turns.csv"]`，维持原文件集合不变（不含 `auth_failure_log.csv`） |
| `UAT-391-03` | SC-03 | **PASS** | Trace 专属 6 维度 10/10 精确命中非空目标调用且 `authFailureCount=0`（`accessClass=interactive`→`[1,2,3,7,8]`、`integration`→`[4,9]`、非协议 `probe`→`[6]`、`unclassified`→`[10]`、`questionState=reported`→`[1,2,3]`、`truncated=true`→`[1]`、`sqlSent=yes`→`[1,2,3]`、`sqlExec=ok`→`[1,2,3]`、`deliveryState=delivered`→`[1]`、`deliveryState=unknown`→`[2,3,4,6,7,8,9,10]`）；流式 `deliveryState=unknown&limit=2` 冻结续页第 1 页 `[2,3]`（`total=8`、`auth=0`）、第 2 页 `[4,6]`（`auth=0`）；叠加 `includeAuthFailures=1` 保留 4 条；4 组非法枚举（`sqlSent=true`、`sqlExec=succeeded`、`accessClass=INTERACTIVE`、`sqlSent=%20yes%20`）均返回 `400 AUDIT_TRACE_QUERY_INVALID` |
| `UAT-391-04` | SC-04 | **PASS** | Trace 与旧路径双端一致：① `tokenHashPrefix=sha256:tok-a` 返回调用 `[1,2,3]` + `[1]`（`authFailureCount=1`，零 `AF2`/`AF3`/`AF4` 泄漏）；② `+tool=lucy_query` 返回 `[1,2,3]` + `authFailureCount=0`；③ `+tool=lucy_query&includeAuthFailures=1` 返回 `[1,2,3]` + `[1]`（`authFailureCount=1`）；④ 边界（不存在前缀 `0`、大写 `SHA256:TOK-A` `0`、首尾空白 `0`、空串 `4`、叠加 `user=u-alpha` / `clientIp=10.0.0.1` 仅 `[1]`）全绿 |
| `UAT-391-05` | SC-05 | **PASS** | ① 工程侧单测：`req0301-audit-trace-read-worker.test.ts` 扩展静态扫描（10/10 PASS）证实 `audit-auth-failure-filter.ts` 零运行时导入、`req0391-trace-calls-auth-failure-filter.test.ts`（22/22 PASS）通过 `database.prepare` spy 证实调用筛选下 `MAX(id)` 水位保留且 `auth_failure_log` `COUNT(*)`=0、分页 `SELECT`=0（默认时间线正控均执行），`EXPLAIN QUERY PLAN` 命中 `idx_afl_ts`；② 实栈运行侧：未认证 `GET /api/admin/audit?traceSchema=1&tool=lucy_query` 返 `401 AUTH_REQUIRED`，合法管理员登录后复放返 `200`（`[1,2,3]`、`auth=0`、`13.1 ms`）；`traceDetail=step` 缺 `includeAuthFailures=0` 返 `400 AUDIT_TRACE_QUERY_INVALID`、合规请求返 `200`（`[1]`、`auth=0`）；容器日志 0 条 Worker 导入/超时/过载错误；`/api/livez` 测前与测后均 `200` |
| `UAT-391-06` | SC-06 | **PASS** | 真实前台桌面 Chrome（`1920×1080`，`slowOnly` 关闭，0 `pageerror`）：4 步 Network 请求均核实含 `traceSchema=1`、无 `includeAuthFailures`、HTTP `200` 且响应含 `traceRead`（确认零旧路径回退）；① 默认调用流水显示「独立鉴权失败共 4 条」及 `AF1`–`AF4`；② 输入 `lucy_query` 后表格仅渲染 3 行目标调用（`orders`、`lucy_query`），顶部摘要变为 `1–3 / 共 3 条`、零「独立鉴权失败」文案、零鉴权失败行；③ 输入 `nonexistent_tool_391` 显示「暂无记录」且零鉴权失败行；④ 清空工具名后默认时间线「独立鉴权失败共 4 条」与 4 条鉴权失败行完整恢复 |

---

## 3. 真实前台 Chrome（`1920×1080`）与 API 分列计时表

所有 Chrome 步骤均以真实前台桌面浏览器执行（`channel: "chrome", headless: false`, `1920×1080`, `slowOnly` 关闭），标准机检汇总行（`CONVENTIONS.md` 格式，候选 `tool=lucy_query` 主路径）如下：

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 1213.2 ms | 65.8 ms |

完整改前基线 vs 候选分步骤浏览器耗时（含页面跳转／输入框防抖与 React 渲染收口）与接口耗时分列明细：

| 步骤 | 镜像基线 | 浏览器耗时 | API 耗时 | Network 防回退与结果核验 |
|---|---|---|---|---|
| 改前基线 · `/admin/audit?tab=calls` 默认调用流水 | 前台 Chrome `1920×1080`（`bd9e61832`） | `491.7 ms` | `61.9 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；9 调用 + 4 `auth_failure` |
| 改前基线 · 筛选 `tool=lucy_query`（复现泄漏） | 前台 Chrome `1920×1080`（`bd9e61832`） | `1246.3 ms` | `0.6 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；**泄漏 `authFailureCount=4` 及页面鉴权失败摘要／行** |
| 候选 · `/admin/audit?tab=calls` 默认调用流水 | 前台 Chrome `1920×1080`（`144c3190d`） | `1930.9 ms` | `109.7 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；9 调用 + 4 `auth_failure`，可见「独立鉴权失败共 4 条」 |
| 候选 · 筛选 `tool=lucy_query`（验证修复） | 前台 Chrome `1920×1080`（`144c3190d`） | `1213.2 ms` | `65.8 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；`authFailureCount=0`、表格 3 行目标调用、零鉴权失败摘要／行 |
| 候选 · 筛选 `tool=nonexistent_tool_391`（空态） | 前台 Chrome `1920×1080`（`144c3190d`） | `886.4 ms` | `18.8 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；`authFailureCount=0`、页面显示「暂无记录」 |
| 候选 · 清空工具筛选（恢复默认时间线） | 前台 Chrome `1920×1080`（`144c3190d`） | `698.1 ms` | `33.0 ms` | `traceSchema=1`、无 `includeAuthFailures`、HTTP `200`、`traceRead=true`；`authFailureCount=4`、恢复「独立鉴权失败共 4 条」及 4 行 |

---

## 4. 工程门禁与 MIP 分级复核

- **类型与单测**：`npm --prefix webui run typecheck` 通过（exit 0）；6 套审计测试集（`req0391-trace-calls-auth-failure-filter` 22/22、`auth-failure-timeline` 7/7、`req0314-audit-sql-pagination` 12/12、`req0301-audit-trace-read-worker` 10/10、`audit-inquiry-trace-contract` 11/11、`admin-audit-guardrails` 15/15）共 **77/77 PASS**，加上 8 套扩展审计／导出回归 **68/68 PASS**。
- **MIP 分级复核**：`mip exempt` 经实际 `git diff` 复核成立——仅触及 `webui/server/admin/audit-auth-failure-filter.ts`、`audit.ts`、`audit-inquiry-trace-query-core.ts` 与测试文件，零 `webui/src/` 改动、零 MCP 数据面／权限热路径改动。

## 5. 测后清理与 Compose 生命周期回执

1. 已在容器内清理全部 `REQ-0391` 合成样本（`DELETE` `op_391_%`、`auth-391-%`、`lucy_turn_391`、`security_operation_projection`），返回 `{"cleaned":true}`。
2. 已使用相同 Compose 文件与项目名执行停机清场：
   ```bash
   docker compose -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml -p lucy-uat-391 down
   ```
   核验：`lucy-uat-391-lucy-1`、`lucy-uat-391-demo-db-1`、`lucy-uat-391-lucy-data-init-1` 及网络均已移除（`docker ps -a --filter "name=lucy-uat-391"` 为空），具名卷 `lucy-uat-391_lucy-demo-data` 按规范保留。
