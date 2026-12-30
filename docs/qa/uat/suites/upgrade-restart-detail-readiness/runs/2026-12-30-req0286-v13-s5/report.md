# UAT Run Report — `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS` (`REQ-0286` v1.3 / `LUCY-027`)

| 元数据 | 内容 |
|---|---|
| 跑次 ID | `2026-12-30-req0286-v13-s5` |
| 执行日期 | 2026-12-30（Asia/Shanghai） |
| 关联需求 / 合同 | `REQ-0286`（`LUCY-027`）· [Spec v1.3](../../../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.3](../../../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [套件](../../suite.md) |
| 候选提交 | `df404f10d78c073bc328ff6841afed9b6e1be0ed`（含 `1eb0cedba` v1.3 运行代码，`gitDirty=false`） |
| 候选镜像 | `project-lucy:req0286-s5` · `sha256:25023cde6c6453e74bbaf2d9fd2fcb0397443beae4091b7d2de9a8b57d32ba64`（`linux/arm64`） |
| 服务端版本快照 | `productVersion=0.45.1` · `bundledKtxVersion=0.16.0` · `gitDirty=false`（见 [`evidence/urd-r0.json`](evidence/urd-r0.json)） |
| 隔离栈与档位 | `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-req0286-v13`（Docker `lean` + MySQL 8.4 + 真实前台 Google Chrome `1440×900` + 纯 MCP `data_query_run` + `mip local` 10 轮对照） |
| 静态门禁与单测 | `npm run typecheck` PASS；`pretest` 6/6 PASS（含 `lint:design-system` DS-R1..5 = 0）；19 套 Vitest 278/278 PASS |
| 总结论 | **PASS WITH FINDINGS**（`URD-R0`、`URD-01`–`URD-13` 在隔离 MySQL 8.4 + 真实前台 Chrome `1440×900` 全通过；离线环境无 HiveServer2/Doris 容器由单测覆盖，正式 `UAT-MIP` 与跨引擎整版同卷升级回退归 `v0.45.1` 发布取证；≠ 可上线） |

---

## 1. 静态门禁与单元回归（同候选 `df404f10d`）

- `npm run typecheck`：退出码 `0`。
- `npm run pretest`（6/6 全绿）：`lint:webui-deps`、`lint:design-system`（DS-R1..5 全部 0 违规）、`lint:terminology`、`lint:mcp-names`、`lint:routes`、`lint:i18n-guard`。
- 关联 Vitest 回归（19 套，**278/278 PASS**）：
  - 18 套离线单测（252/252 PASS）：涵盖 `detail-readiness-self-check.test.ts`、`detail-readiness-runtime.test.ts`、`detail-readiness-self-check-card.test.tsx`、`detail-execution-observation.test.ts`、`req0270-detail-execution-diagnostics.test.ts`、`plain-mysql-detail-connection.test.ts`、`published-plain-mysql-detail.test.ts`、`detail-fetch-mysql.test.ts`、`plain-mysql-raw-detail-regression.test.ts`、`req0273-hive-detail-and-doubles.test.ts`、`detail-fetch-doris.test.ts`、`published-plain-doris-detail.test.ts` 等。
  - 1 套本地环回集成测试（26/26 PASS）：`server/__tests__/req0267-mysql-detail-proxy.test.ts`。

---

## 2. 隔离 Docker `lean` 用例矩阵（`URD-R0`、`URD-01`–`URD-13`）

| 用例 ID | 关联 SC | 结果 | 关键实测事实与证据 |
|---|---|---|---|
| `URD-R0` | 环境基线 | **PASS** | `productVersion=0.45.1`、`gitSha=df404f10d…`、`gitDirty=false`、`bundledKtxVersion=0.16.0`；`viewer` 角色探测按 D2 裁定返回 `400 ADMIN_ROLE_INVALID`；首次零变更 reindex `11→12`（`4674 ms`）；独立 SQL 真值 `superstore_people` = 4 行。[`urd-r0.json`](evidence/urd-r0.json) |
| `URD-01` | SC-01 | **PASS** | 注入 `semanticExecutionStatus="unconfirmed"` 并重启（`6162 ms`）：只读自检返回 `protected_blocked` / `execution_unconfirmed` / `reconfirm_generation_via_reindex`，`autoReindexPosts=0`；纯明细 MCP 查询被 fail-closed 拦截（`isError=true`、`reason=semantic_execution_stale`、`25.68 ms`），下游 MySQL `general_log` 派发次数 = `0`。[`urd-01.json`](evidence/urd-01.json) |
| `URD-02` | SC-02 | **PASS** | 显式零变更 reindex（`4757 ms`）：`updatedCount=0`、`deletedCount=0`、代次 `12→13`、`reconfirmationMode=generation_reconfirmed_no_content_change`、`summaryMessage="已重新确认代次；无内容变更"`；`proofState=proven`；原纯明细查询恢复返回 4 行（`67.5 ms`，与独立 SQL 真值 4 行一致）。[`urd-02.json`](evidence/urd-02.json) |
| `URD-03` | SC-03 | **PASS** | 注入陈旧 `T0=2026-12-14T08:28:12.000Z` 后执行零变更 reindex：`verificationCheckedAt` 刷新至 `2026-12-30T10:55:16.360Z`，`reloadFinishedAt` 严格保持 `T0` 不伪造；`staleReason` 明确披露 `已加载 0 / 配置 1，未知 1` 且声明连接加载状态不能证明明细查询成功。[`urd-03-09.json`](evidence/urd-03-09.json) |
| `URD-04` | SC-04 | **PASS** | 注入带合法 `rel_20261230_105500_001_aabbccdd` + `attemptId` 的 `recoveryRequired=true`：`publish-authority` 与 `/api/health` 三端口径完全一致（`protected_blocked` / `close_recovery_first` / `recovery_pending`），前台 `/overview` 与 `/publish/history` 均不显示一键同步 CTA、仅给恢复入口。[`urd-04.json`](evidence/urd-04.json) |
| `URD-05` | SC-05 | **PASS** | 正常态与异常态 `detailReadinessReport` 敏感词/本地路径/凭据泄漏扫描 = `0`；`chmod 000 baseline.json` 触发 `protected_blocked` / `inspect_integrity_error` / `proofReason=state_io_error` / `traceId=readiness-5162c241-…`，前台呈现 `danger` 卡片且不显示同步/重载按钮。[`urd-05.json`](evidence/urd-05.json) · [`urd05-baseline-unreadable-overview.png`](evidence/urd05-baseline-unreadable-overview.png) |
| `URD-06` | SC-06 | **PASS** | 未登录 `POST /api/semantic-assets/reindex` 返回 `401` 且 `baseline.json` SHA-256 零写入；`operator` 调用 `POST /api/admin/mcp-runtime/reload` 返回 `403 OWNER_REQUIRED`；前台 Chrome `owner` / `operator` 打开 `/overview` 与 `/publish/history` 均 `0` 控制面自动 POST、`operator` `0` 个 `403`。[`urd-06-api.json`](evidence/urd-06-api.json) · [`urd06-operator-history-ready.png`](evidence/urd06-operator-history-ready.png) |
| `URD-07` | SC-07 | **PASS** | `REQ-0212`/`REQ-0225`/`REQ-0235` + `REQ-0286` 19 套 Vitest 278/278 全绿；隔离环境完成令牌撤销、配置恢复、合成库删除与 `docker compose down`（保卷、0 残留容器）。[`cleanup.json`](evidence/cleanup.json) |
| `URD-08` | SC-08 | **PASS** | 重启冷态（删除 `ktx-reload.state.json` 后重启）与配置待重载态均呈现 `info` 视觉，且 v1.3 标题精确校准为「`执行层连接待核验`」与「`执行层待重载校验`」（零「明细可用」误导词）；`owner` 确认弹窗取消 = `0` POST、4 类失败分支（`failed`/`unsupported`/`400`/`403`）就地报错、真实确认重载（API `2328 ms` / 浏览器端到端 `2452 ms`）转 `ready`；`operator` 隐藏重载按钮仅显只读提示且 0 个 `403`。[`urd08-cold-owner-history.png`](evidence/urd08-cold-owner-history.png) · [`urd08-cold-operator-history.png`](evidence/urd08-cold-operator-history.png) · [`urd08-config-pending-owner-history.png`](evidence/urd08-config-pending-owner-history.png) · [`urd08-reload-succeeded-ready.png`](evidence/urd08-reload-succeeded-ready.png) |
| `URD-09` | SC-09 | **PASS** | `LUCY-041` 回归：真实 reload（`2332 ms`）同时推进 `reloadFinishedAt` 与 `verificationCheckedAt` 至 `T1=2026-12-30T10:55:18.733Z > T0`；随后零变更 reindex 将 `verificationCheckedAt` 推进至 `T2=2026-12-30T10:55:21.251Z > T1` 而保持 `reloadFinishedAt=T1`；注入 `activation=reload_required` 即时转为 `degraded_unverified`（无 `ready` 粘滞）。[`urd-03-09.json`](evidence/urd-03-09.json) |
| `URD-10` | SC-10 | **PASS** | 真实前台 `/overview`：`ready` 态完全隐身（0 卡片、0 提示）；冷态底部单行轻量提示显示「`执行层连接待核验`」且不增加待处理计数；`recovery_open` 阻断态下沉至系统状态下方、默认折叠指标详情，点击「查看诊断详情」可展开。[`urd10-cold-overview.png`](evidence/urd10-cold-overview.png) · [`urd10-recovery-overview-collapsed.png`](evidence/urd10-recovery-overview-collapsed.png) |
| `URD-11` | SC-11 | **PASS** | 隔离双源 MySQL 8.4（`urd-mysql-ok` 合法可控配置 `timezone=local, charset=utf8mb4` vs `urd-mysql-badopt` 不受支持 `timezone=America/New_York`）：① 同表带度量聚合成功（1 行）且不误计为明细成功；② `urd-mysql-badopt` 原明细首败 fail-closed（`36.99 ms`）、下游 SQL 派发 = `0`、公开响应 0 诊断泄漏、受限审计 `trace_events.metadata_json` 精确记录 `stage="config"` / `cause="unsupported_option"` / `unsupportedOptionKey="timezone"`；③ 治理修正 `timezone=local, charset=utf8mb4` 并同步/重载后，原参数明细恢复返回 2 行重复投影（`47.43 ms`）。[`urd-11-12-13.json`](evidence/urd-11-12-13.json) |
| `URD-12` | SC-12 | **PASS** | 三时点闭环（TP1 升级重启同步前拦截 → TP2 显式同步+重载 → TP3 再次重启恢复）：`urd_mysql_dup` 严格保留 2 条相同投影行（`ITEM-A, 100`，未合并且 0 泄漏 `hidden_t`）、`urd_mysql_single` 返回 1 行、`urd_mysql_empty` 返回 0 行且具备真实 SQL 执行证据（`sqlExecutions=3`，非伪空）；角色两阶段 RACS 撤权后同请求被拒且下游 SQL 派发 = `0`，恢复授权后同请求恢复 2 行。[`urd-11-12-13.json`](evidence/urd-11-12-13.json) |
| `URD-13` | SC-13 | **PASS** | 只读观测分账与换代清零：TP1/TP2 同步后查前、改配换代后、TP3 重启后均归零为 `{ verifiedSources: 0, configRejectedSources: 0 }`（提示「本代明细直读尚未核验」）；3 源直读成功后记 `{ verifiedSources: 3, configRejectedSources: 0 }`；`urd-mysql-badopt` 拒绝后记 `configRejectedSources: 1`，前台 `/publish/history` 自动转 `warning` 态并提示「`1 个来源的明细查询因配置被拒绝，请管理员核查受限审计中的连接配置和表结构，修正后重试原请求。`」且**不显示**误导性同步按钮；修正并重新验证后恢复 `success` 态「`本代已观测到 2 个来源的明细直读成功`」，旧拒绝清除。[`urd13-config-rejected-history.png`](evidence/urd13-config-rejected-history.png) · [`urd13-verified-history.png`](evidence/urd13-verified-history.png) |

---

## 3. 真实前台 Chrome `1440×900` 计时（浏览器与 API 分列）

运行通道：Google Chrome（真实前台 `headless=false`，视口 `1440×900`，详细 JSON 见 [`evidence/urd-chrome-results.json`](evidence/urd-chrome-results.json)）。

| 场景 | 浏览器端到端耗时 | 关键 API 耗时（状态） | 控制面自动 POST / 403 |
|---|---:|---|---:|
| `URD-06/10` owner `/overview`（ready） | `976 ms` | `/api/semantic-assets/publish-authority`: `19 ms` (200) | `0` / `0` |
| `URD-06` owner `/publish/history`（ready） | `1147 ms` | `/api/semantic-assets/publish-authority`: `7 ms` (200) | `0` / `0` |
| `URD-06` operator `/publish/history`（ready） | `1159 ms` | `/api/semantic-assets/publish-authority`: `24 ms` (200) | `0` / `0` |
| `URD-10` owner `/overview`（冷态） | `916 ms` | `/api/semantic-assets/publish-authority`: `14 ms` (200) | `0` / `0` |
| `URD-08` owner `/publish/history`（冷态） | `1166 ms` | `/api/semantic-assets/publish-authority`: `10 ms` (200) | `0` / `0` |
| `URD-08` operator `/publish/history`（冷态） | `1046 ms` | `/api/semantic-assets/publish-authority`: `47 ms` (200) | `0` / `0` |
| `URD-08` owner 内联重载确认 → ready | `2452 ms` | `POST /api/admin/mcp-runtime/reload`: `2328 ms` (200) + `publish-authority`: `8 ms` (200) | 显式确认后 1 次 |
| `URD-13` owner `/publish/history`（`config_rejected`） | `1255 ms` | `/api/semantic-assets/publish-authority`: `17 ms` (200) | `0` / `0` |
| `URD-13` owner `/publish/history`（修正恢复 `verified`） | `1291 ms` | `/api/semantic-assets/publish-authority`: `18 ms` (200) | `0` / `0` |
| `URD-10` owner `/overview`（`recovery_open`） | `1016 ms` | `/api/semantic-assets/publish-authority`: `11 ms` (200) | `0` / `0` |
| `URD-04/10` owner `/publish/history`（`recovery_open`） | `1157 ms` | `/api/semantic-assets/publish-authority`: `24 ms` (200) | `0` / `0` |
| `URD-05` owner `/overview`（`baseline.json` 不可读） | `997 ms` | `/api/semantic-assets/publish-authority`: `9 ms` (200) | `0` / `0` |

---

## 4. `mip local` 局部性能对照（10 轮交替）

在同隔离栈 TP3 恢复后，对 `urd-mysql-ok.urd_mysql_dup` 交替执行 10 轮纯 MCP `data_query_run`（原始明细直读 vs 同表带度量聚合对照，0 错误，完整样本见 [`evidence/urd-11-12-13.json`](evidence/urd-11-12-13.json)）：

| 臂 | 轮次 | 错误数 | p50 | p95 | max |
|---|---:|---:|---:|---:|---:|
| 原始明细直读（保留 2 行重复投影） | 10 | 0 | `45.57 ms` | `57.60 ms` | `57.60 ms` |
| 同表带度量聚合对照（`row_count`） | 10 | 0 | `306.65 ms` | `404.56 ms` | `404.56 ms` |

---

## 5. Findings 与明确边界（诚实披露）

1. **离线多引擎实机边界（Accepted Gap / 归发布取证）**：本机隔离 Docker `lean` 环境提供真实 MySQL 8.4 实例，未部署独立 HiveServer2 或 Apache Doris 容器；分区 Hive 与 Doris 路由、重复行保护及配置拒绝路径由本候选通过的 Vitest 回归套件（`req0273-hive-detail-and-doubles.test.ts`、`detail-fetch-doris.test.ts`、`published-plain-doris-detail.test.ts`）覆盖。跨多引擎实机同卷升级回退纳入 `v0.45.1` 发布取证。
2. **正式 `UAT-MIP` 边界（按 2026-12-30 委托人拆解决议）**：本跑次按 `mip local` 完成 10 轮局部交替对照（明细直读 p50 `45.57 ms` / p95 `57.60 ms`，0 错误）并关联 `UAT-MIP`；正式发布档 `UAT-MIP` 归 `v0.45.1` 发布取证，不阻断单条 Spec S5 收口。
3. **既有非阻断保留项**：沿用 v1.2 历史记录（F-03 既有健康路径字段脱敏另案、普通查看者只读站点角色另案）。

---

## 6. 清理与收尾证明

见 [`evidence/cleanup.json`](evidence/cleanup.json)：
- 临时 MCP Token `urd-demo-tok` 与 `urd-v13-tok` 均已吊销（HTTP `200`）；本地临时 token 与 bootstrap 密钥文件已删除。
- `/data/lucy/ktx.yaml` 已从备份还原，合成 `urd-mysql-*` 语义层目录与 MySQL 合成库 `urd286` 已删除，并关闭 `general_log`。
- 说明：`DELETE /api/admin/agents/urd_v13_agent` 与 `DELETE /api/admin/roles/urd_v13_tester` 在清理脚本中未传 RACS `previewToken` 返回 `409`，`DELETE /api/auth/admins/uat_operator` 路径返回 `404`；因本栈为一次性专属隔离 Compose 项目 `lucy-uat-req0286-v13` 且所有临时 Token 均已 `200` 吊销，无任何活跃凭据或共享实例污染。
- 已执行 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-req0286-v13 down`（未使用 `-v`，保留命名卷），`docker ps -a --filter label=com.docker.compose.project=lucy-uat-req0286-v13` 输出 `0` 容器。
