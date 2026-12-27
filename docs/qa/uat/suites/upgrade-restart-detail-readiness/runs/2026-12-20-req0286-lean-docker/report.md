# UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS — 2026-12-20-req0286-lean-docker

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0286 升级/重启后明细主路径就绪自检与恢复引导（含 REQ-0212 回归臂）Docker lean 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-20（Asia/Shanghai） |
| 撰写人 | Claude Code（Wave 1 沙箱外执行） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../../../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.0](../../../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [suite](../../suite.md) · [cases](../../cases.md) · [fixtures](../../fixtures.md) |
| 适用范围 | 隔离 Docker lean UAT；API · 纯 MCP · WebUI（真实前台 Chrome 1440×900）；**非全量 PASS**（URD-05／URD-06 未通过，见 §4） |
| 输出位置 | `docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作分支 | `uat/lucy-wave1-20261220`（基于 `docs/lucy031-req0292-stale-execution` @ `9f7f2c9d`；未修改 `main`） |
| 候选源码 SHA（镜像内 `BUILD_REVISION` 与 `/api/version.gitSha`） | `60d2ed73c4b331c4b9a9b35e4a5680a61d0d6ac3`（含 Task A 文档提交；运行代码与 `9f7f2c9d` 相同） |
| `gitDirty` | `false`（`/api/version` 与镜像 `BUILD_REVISION` 一致） |
| 候选镜像 | `project-lucy:uat-req0286-60d2ed73` · `sha256:cf32f0158790a58f4837cbb822445497d2fcdbd10c105b9cb31255fce56b4b7b`（linux/arm64，本机 OrbStack） |
| Lucy / KTX | `0.43.0`；镜像内 `@kaelio/ktx 0.16.0`（`bundledKtxVersion=0.16.0`） |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/uat-req0286/compose-override.yml`，project `lucy-uat-req0286` |
| WebUI／MCP／MySQL | `http://127.0.0.1:55186`／`http://127.0.0.1:57886/mcp`／`127.0.0.1:53316` |
| 档位 | **lean**，独立 named volume `lucy-uat-req0286_lucy-demo-data`（跑后保留） |
| 初始发布基线 | 首轮 `POST /api/semantic-assets/reindex {force:true}` 后 `baselineGeneration=1`，`publish-authority.state=proven`，待发布 0 |
| 身份 | `owner`（`uat_owner`）、`operator`（`uat_operator`）经真实 `/api/auth/bootstrap`＋`/api/admin/admins` 创建；纯 MCP 使用 demo 模板 `demo_agent`／`demo_ops` Token（登录取值来自模板，不在报告内）；`operator` 已在清理阶段撤销；未创建任何长期 Token |

## 1. 总判定

**FAIL（未全量 PASS；REQ-0286／REQ-0212 保持 S4.1，不回填报告链接）**

| 用例 | 结论 | 实测摘要 | 证据 |
|---|---|---|---|
| URD-R0 | **PASS**（普通查看者臂缺口转 URD-06） | 隔离 lean 栈 healthy；镜像摘要／完整 SHA／`gitDirty=false`／KTX `0.16.0`／初始基线代次 1 冻结；`owner`、`operator` 登录与 `owner` 创建运维账户成功；`owner`→`operator` 角色 API 实测可用。`role:"viewer"` 创建被服务端以 `400 ADMIN_ROLE_INVALID` 拒绝（仅支持 `owner／operator`），普通查看者身份无法准备 | [urd-r0.json](evidence/urd-r0.json) |
| URD-01 | **PASS** | 隔离卷把基线所指发布记录 `semanticExecutionStatus` 置为 `unconfirmed` 后 `docker compose restart lucy`（重启清空内存观测）：启动自动只读自检产出 `detailReadiness=protected_blocked`、`blockedReasonCodes=["execution_unconfirmed"]`、`executionReloadSummary={status:"unverified",configured:2,loaded:0,unknown:2}`、`selfCheckCheckedAt`；基线代次保持 1 不变；重启日志无 `POST /api/semantic-assets/reindex`；MySQL general_log 在自检＋被拒纯明细期间零 `lucy` 应用用户 SQL（仅取证用 root 客户端自身 `select @@version_comment limit 1`）；纯明细返回 `field_exposure_unavailable`／`detail_reason=execution_unconfirmed`／`retryable=true`；同表带 `measures` 聚合仍成功（4 区域） | [urd-01.json](evidence/urd-01.json) |
| URD-02 | **PASS** | ① API 臂：待发布 0 状态下 `owner` 显式 `POST /api/semantic-assets/reindex` 返回 `updatedCount=0,deletedCount=0,previousGeneration=1,newGeneration=2,reconfirmationMode=generation_reconfirmed_no_content_change,summaryMessage=已重新确认代次；无内容变更`；发布历史记录持久化同组字段；重放原纯明细成交且 `rows` 与独立 SQL 真值完全一致（`superstore_people`：Central South/Bob、East/Alice、Northeast/Cathy）。② WebUI 臂（真实前台 Chrome 1440×900）：`/publish/history` 显示待发布 0 提示与重确认按钮，确认弹窗提交后完成回执「已重新确认代次；无内容变更（代次 6 → 7）」，历史行显示「已重新确认代次；无内容变更」，仅点击后产生 1 次 `POST /api/semantic-assets/reindex`（携带 `pendingDigest`），加载阶段零控制面写 POST | [urd-02.json](evidence/urd-02.json) · [urd-02-ui.json](evidence/urd-02-ui.json) · [urd02-ui-before.png](evidence/urd02-ui-before.png) · [urd02-ui-after.png](evidence/urd02-ui-after.png) |
| URD-03 | **PASS**（①②） | ① 全连接已加载（2/2）＋陈旧时间戳（`2026-12-14T08:28:12Z`）：零变更重索引 `4 → 5` 后 `verificationCheckedAt` 刷新为 `2026-12-20T06:31:53.895Z`、`reloadFinishedAt` 保持 `2026-12-14T08:28:12Z` 未伪造、`status=ready`、`timestampStale=false`。② 隔离卷新增 `demo-mysql-pending` 连接（configured 3 / loaded 1 / unknown 2）＋旧摘要陈旧状态：零变更重索引 `5 → 6` 保持 `status=reload_required`，`verificationCheckedAt` 刷新、`reloadFinishedAt` 仍为 `2026-12-14T08:28:12Z`，`reloadReasonCode=unknown_connections_pending_reload`，`staleReason` 明示「已加载 1 / 配置 3，未知 2」与明细影响边界。测试后已还原 `ktx.yaml` 并删除注入的 reload state | [urd-03-a.json](evidence/urd-03-a.json) · [urd-03-b.json](evidence/urd-03-b.json) |
| URD-04 | **PASS** | 隔离卷构造 `recovery_open` 同构态（`rel_…` 发布记录 `recoveryRequired=true`）：`publish-authority` 与 `/api/health.data.detailReadiness` 均为 `detailReadiness=protected_blocked`、`recommendedAction=close_recovery_first`、`blockedReasonCodes=["recovery_pending"]`、`recoveryOpen=true`；WebUI `/overview` 与 `/publish/history` 卡片 `data-readiness=protected_blocked`，显示「前往关闭恢复流程」链接、**无**重确认一键同步 CTA；三端口径一致判定 `equal=true`；加载/刷新仅有 `POST /api/admin/ui-usage/page-view` 访问统计，无控制面写 POST | [urd-04.json](evidence/urd-04.json) · [urd04-recovery-overview.png](evidence/urd04-recovery-overview.png) · [urd04-recovery-history.png](evidence/urd04-recovery-history.png) |
| URD-05 | **FAIL** | ① 脱敏：`publish-authority`、`detailReadiness` 自检报告、`/api/version`、WebUI 卡片零本地路径／基线文件名／凭据／未授权表名；但完整 `/api/health` 与 `/api/admin/mcp-runtime/status` 含既有字段本地绝对路径（`data.contentLayout.contentRoot=/data/lucy/config` 等、`data.config.projectRoot=/data/lucy`）。② 故障注入：隔离卷 `chmod 000 baseline.json` 后 `publish-authority` 返回 `state=unavailable, reason=state_io_error`，自检报告为 `detailReadiness=protected_blocked`、`recommendedAction=inspect_integrity_error`、`blockedReasonCodes=["definition_or_generation_unavailable"]`；**期望 `detailReadiness=degraded_unverified` 未达成**；WebUI 无盲目同步按钮（未渲染 `detail-readiness-reconfirm-cta`）。失败关闭（拒绝明细、不给同步按钮）成立，但状态枚举不符合同 SC-05／URD-05 | [urd-05.json](evidence/urd-05.json) · [urd05-unreadable-baseline-overview.png](evidence/urd05-unreadable-baseline-overview.png) |
| URD-06 | **FAIL** | 管理员臂：`owner` 与 `operator` 在 `/overview`、`/publish/history` 均见 `protected_blocked` 与「重新确认代次并同步索引」CTA；加载/刷新网络仅产生 `POST /api/admin/ui-usage/page-view`（页面访问统计），**零** `reindex`／reload／publish／管理写 POST。普通查看者臂：产品管理员角色仅 `owner｜operator`（`role:"viewer"` 创建 `400 ADMIN_ROLE_INVALID`），无法创建「普通查看者」验证只读提示；未登录直接 `POST /api/semantic-assets/reindex` 返回 `401 AUTH_REQUIRED` 且基线文件未变（`baselineUnchanged=true`）。「普通查看者仅见只读提示无按钮」无可用身份验证，记 FAIL | [urd-06.json](evidence/urd-06.json) · [urd06-owner-overview.png](evidence/urd06-owner-overview.png) · [urd06-owner-history.png](evidence/urd06-owner-history.png) · [urd06-operator-overview.png](evidence/urd06-operator-overview.png) · [urd06-operator-history.png](evidence/urd06-operator-history.png) |
| URD-07 | **PASS** | 回归臂：REQ-0212／REQ-0225／REQ-0235／REQ-0286 相关 10 个 vitest 文件 **10 passed (10) · 99 passed (99) · exit 0**（Node v24.14.1，见 `evidence/urd07-unit-tests.txt`）。清理：`uat_operator` 已删除（仅保留隔离卷 `uat_owner`，口令 0600 本地未入库）；测试注入的 `ktx-reload.state.json` 已删除；被临时注入的两条记录 `semanticExecutionStatus` 已还原 `confirmed`；执行 `docker compose … -p lucy-uat-req0286 down --remove-orphans`（**未用 `-v`**），`docker ps -a` 无残留容器，named volume `lucy-uat-req0286_lucy-demo-data` 保留；候选镜像保留独立标签 | [urd-07.json](evidence/urd-07.json) · [urd07-unit-tests.txt](evidence/urd07-unit-tests.txt) |

## 2. 回归单测（REQ-0212／REQ-0225／REQ-0235／REQ-0286）

```
cd webui && PATH=/Users/forrest/.local/node-current/bin:$PATH npx vitest run \
  server/__tests__/detail-sync-guidance.test.ts \
  server/__tests__/publish-authority.test.ts \
  server/__tests__/publish-authority-source.test.ts \
  server/__tests__/api.semantic-assets.publish-authority-status.test.ts \
  server/__tests__/req0235-detail-grain-observability.test.ts \
  server/__tests__/req0235-ops-evidence-reload-readiness.test.ts \
  server/__tests__/mcp-runtime-reload.test.ts \
  server/__tests__/detail-readiness-runtime.test.ts \
  server/__tests__/detail-readiness-self-check.test.ts \
  server/__tests__/sqlite-detail-grain-publish.test.ts
Test Files  10 passed (10) · Tests  99 passed (99) · exit 0 · Duration 5.55s
```

> 运行环境说明：宿主默认 `node v22.20.0` 下 `better-sqlite3` 原生模块为 Node 24 ABI（`NODE_MODULE_VERSION 137` vs 127），会令 15/28 个测试加载失败；切换宿主已有 `node v24.14.1` 后真实运行全绿。该差异为宿主 `node_modules` ABI 环境问题，不涉及源码修改。

## 3. WebUI 浏览器与计时（真实前台 Chrome 1440×900）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 | 备注 |
|---|---|---|---|---|
| URD-04 `/overview` 卡片可见 | 前台 | 84 ms（刷新 47 ms） | — | `recovery_open`，无重确认 CTA，有「前往关闭恢复流程」 |
| URD-04 `/publish/history` 卡片可见 | 前台 | 835 ms（刷新 48 ms） | — | 同上；首个历史查询较慢 |
| URD-06 owner `/overview` | 前台 | 57 ms（刷新 49 ms） | 4 ms（`publish-authority`） | `protected_blocked`，重确认 CTA 可见 |
| URD-06 owner `/publish/history` | 前台 | 59 ms（刷新 45 ms） | 同上 | 同上 |
| URD-06 operator `/overview` | 前台 | 53 ms（刷新 47 ms） | — | 重确认 CTA 可见 |
| URD-06 operator `/publish/history` | 前台 | 100 ms（刷新 47 ms） | — | 同上 |
| URD-02 WebUI 确认重索引 | 前台 | 卡片 76 ms；确认提交 → 回执 1312 ms | — | 回执「已重新确认代次；无内容变更（代次 6 → 7）」 |
| URD-05 故障态 `/overview` | 前台 | 54 ms（刷新 49 ms） | — | `protected_blocked`／`inspect_integrity_error`，无同步按钮 |

所有页面加载/刷新监测到的唯一自动 POST 为 `POST /api/admin/ui-usage/page-view`（访问统计）；**零** `POST /api/semantic-assets/reindex`、`POST /api/admin/mcp-runtime/reload`、`POST /api/semantic-assets/publish` 或其他控制面写请求。

## 4. 保留 Finding／失败点

| 编号 | 内容 | 影响与证据 |
|---|---|---|
| **F-01（URD-05 FAIL）** | 发布权威状态文件不可读（`baseline.json` `chmod 000`）时，`readPublishAuthority` 收敛为 `unavailable/state_io_error`，自检输出 `detailReadiness="protected_blocked"`＋`recommendedAction="inspect_integrity_error"`，而非 Spec SC-05／URD-05 要求的 `detailReadiness="degraded_unverified"`。安全上仍 fail-closed（拒绝明细、不给一键同步按钮），但状态枚举与验收断言不一致 | 复现：`chmod 000 /data/lucy/.ktx-ui/publish-workbench/baseline.json` → `GET /api/semantic-assets/publish-authority` → `detailReadinessReport.detailReadiness=protected_blocked`（`proofReason=state_io_error`）。见 [urd-05.json](evidence/urd-05.json) |
| **F-02（URD-06 FAIL）** | 产品登录账户模型只有 `owner｜operator` 两种站点角色，`POST /api/admin/admins` 传 `role:"viewer"` 返回 `400 ADMIN_ROLE_INVALID`（「站点角色仅支持 owner／operator」）；前端 `canManage = role === "owner" || role === "operator"`，因此任何已登录账户都会看到写操作按钮，Spec/URD-06 期待的「普通查看者只读提示无按钮」身份不存在。未登录写请求可正确 401 且零写入 | 见 [urd-r0.json](evidence/urd-r0.json) `viewerCreationProbe`、[urd-06.json](evidence/urd-06.json) `viewerModelProbe`／`unauthReindex`；截图 [urd06-owner-overview.png](evidence/urd06-owner-overview.png) |
| **F-03（URD-05 脱敏缺口，既有字段）** | 自检新增字段脱敏干净，但完整 `/api/health` 与 `/api/admin/mcp-runtime/status` 仍返回本地绝对路径：`data.contentLayout.contentRoot=/data/lucy/config`、`authoring.*`／`mirror.*`、`data.config.projectRoot=/data/lucy`（非本次 REQ-0286 新增字段；`/api/health` 在认证白名单中） | 见 [urd-05.json](evidence/urd-05.json) `normalScans`／`failScans` |
| **F-04（夹具观察）** | 标准 demo 模板的 `superstore_orders` overlay 声明派生列 `order_year`，但同模板 `_schema/dataforai.yaml` 的 `superstore_orders.columns` 未声明该列；对 `superstore_orders` 的纯明细查询返回 `raw_detail_execution_unavailable`（explain `rawDetailExecution.stage=compile, cause=compile_rejected`）。本轮纯明细断言改用同角色授权的 `superstore_people`（物理列）完成；未修改仓库模板或业务代码 | 复现见 `lucy_explain_query` `superstore_orders` 输出；`superstore_people` 返回 `execution_adapter=lucy_mysql_raw_detail` 与 SQL 真值一致（[urd-02.json](evidence/urd-02.json)）。建议另案核查 demo 模板口径 |

## 5. 清理证明

- 临时凭据：`DELETE /api/admin/admins/uat_operator` → HTTP 200 `deleted: uat_operator`；管理员列表现为仅余隔离卷 `uat_owner`（[urd-07.json](evidence/urd-07.json)）。
- 配置恢复：`ktx.yaml` 已恢复原始内容；注入的 `ktx-reload.state.json` 已删除；两条被临时置为 `unconfirmed` 的历史记录恢复 `semanticExecutionStatus=confirmed`；基线最终 `generation=7`、`publish-authority.state=proven`。
- 隔离栈：`docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0286/compose-override.yml -p lucy-uat-req0286 down --remove-orphans`（**未加 `-v`**）；`docker ps -a --filter label=com.docker.compose.project=lucy-uat-req0286` 为空；named volume `lucy-uat-req0286_lucy-demo-data` 保留；候选镜像 `project-lucy:uat-req0286-60d2ed73` 保留独立标签；未触碰既有容器与卷。
