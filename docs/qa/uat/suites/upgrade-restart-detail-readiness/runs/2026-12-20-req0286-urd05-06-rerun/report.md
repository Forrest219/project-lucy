# UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS — 2026-12-20-req0286-urd05-06-rerun

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0286 升级/重启后明细主路径就绪自检与恢复引导 — Wave 2 URD-05／URD-06 复验跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-20（Asia/Shanghai） |
| 撰写人 | Claude Code（Wave 2 收口执行） |
| 委托人 | xingchen（2026-12-20 确认按建议方案 A 推进 D1／D2） |
| 基于材料 | [Spec v1.1](../../../../../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan](../../../../../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [suite](../../suite.md) · [cases](../../cases.md) · [前序跑次报告](../2026-12-20-req0286-lean-docker/report.md) |
| 适用范围 | 隔离 Docker lean 复验；URD-05（D1=A 修订口径）与 URD-06（D2=A 修订口径）；API · 纯 MCP 回归臂 · WebUI 真实前台 Chrome 1440×900 |
| 输出位置 | `docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 分支 | `uat/lucy-wave1-20261220`（未修改 `main`） |
| 候选镜像 | `project-lucy:uat-req0286-60d2ed73` · `sha256:cf32f0158790a58f4837cbb822445497d2fcdbd10c105b9cb31255fce56b4b7b`（未变，运行代码未修改） |
| 镜像 revision | `60d2ed73c4b331c4b9a9b35e4a5680a61d0d6ac3` · `gitDirty=false` · Lucy `0.43.0` · KTX `0.16.0` |
| Compose / 端口 | `lucy-uat-req0286` · WebUI `55186` · MCP `57886` · MySQL `53316` |
| 数据卷 | 复用 `lucy-uat-req0286_lucy-demo-data`（最终发布基线 `generation=7`、`state=proven`、待发布 0；未删除） |
| D1／D2 口径 | D1=A：SC-05／URD-05 接受 `protected_blocked` + `inspect_integrity_error`（`proofReason=state_io_error`），既有健康/运行状态路径字段另案 F-03；D2=A：URD-06 对齐现有 `owner｜operator` 管理员角色 + 未登录 401 零写入，普通查看者只读站点角色另案立项 |

## 1. 总判定

**PASS（URD-05、URD-06 复验全绿；REQ-0286 主套件 URD-R0/01–07 全量 PASS）**

| 用例 | 结论 | 实测摘要 | 证据 |
|---|---|---|---|
| URD-05 | **PASS** | ① 脱敏：`publish-authority` 完整响应、`publish-authority.detailReadinessReport`、`health.data.detailReadiness`、`/api/version`、WebUI 自检卡片文本均零本地路径／基线文件名／凭据／未授权表名。完整 `/api/health`（`contentLayout.*` 9 字段）与 `/api/admin/mcp-runtime/status`（`config.projectRoot` 1 字段）仍含既有 `/data/lucy` 本地路径，按 D1 裁定记入非阻塞 Finding F-03，不纳入本条新增字段范围。② `baseline.json` `chmod 000` 故障态：`publish-authority.state=unavailable, reason=state_io_error`；自检报告 `detailReadiness="protected_blocked"`、`recommendedAction="inspect_integrity_error"`、`proofReason="state_io_error"`、`blockedReasonCodes=["definition_or_generation_unavailable"]`；`/api/health.data.detailReadiness` 与 `publish-authority.detailReadinessReport` 完全一致；WebUI 不渲染 `detail-readiness-reconfirm-cta`（无盲目同步按钮）；加载/刷新零控制面自动 POST（仅 `ui-usage/page-view` 统计）。所有断言 `true` | [urd-05.json](evidence/urd-05.json) · [urd05-unreadable-baseline-overview.png](evidence/wave2-urd05-unreadable-baseline-overview.png) |
| URD-06 | **PASS** | 注入 `protected_blocked`／`reconfirm_generation_via_reindex`（`blockedReasonCodes=["execution_unconfirmed"]`）：真实前台 Chrome 1440×900 下 `owner` 与 `operator` 在 `/overview`、`/publish/history` 均见 `data-readiness="protected_blocked"` 与重确认 CTA；页面加载/刷新零控制面自动 POST（仅 `POST /api/admin/ui-usage/page-view` 统计，不计控制面写动作）。未登录直接 `POST /api/semantic-assets/reindex` 返回 `401 AUTH_REQUIRED`，baseline 文件字节未变（`baselineUnchanged=true`）。`role:"viewer"` 创建返回 `400 ADMIN_ROLE_INVALID`，按 D2 裁定为范围外（另案立项） | [urd-06.json](evidence/urd-06.json) · [urd06-owner-overview.png](evidence/wave2-urd06-owner-overview.png) · [urd06-owner-history.png](evidence/wave2-urd06-owner-history.png) · [urd06-operator-overview.png](evidence/wave2-urd06-operator-overview.png) · [urd06-operator-history.png](evidence/wave2-urd06-operator-history.png) |
| URD-07 回归臂 | **PASS** | REQ-0212／REQ-0225／REQ-0235／REQ-0286 相关 10 个 vitest 文件 `10 passed (10) · 99 passed (99) · exit 0`（Node `v24.14.1`，Duration 5.48s）；清理：临时 `uat_operator` 已删除，仅余隔离卷 `uat_owner`；注入 reload state 已删除；`down --remove-orphans` 后无 `lucy-uat-req0286` 容器，named volume 保留（[cleanup.json](evidence/cleanup.json)） | [regression-unit-tests.txt](evidence/regression-unit-tests.txt) · [cleanup.json](evidence/cleanup.json) |

## 2. WebUI 计时与 MCP 回归计时

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 106 ms | 5 ms |

> 对应 URD-06 `owner` 访问 `/overview`：导航→自检卡片可见 106 ms；同窗口 `GET /api/semantic-assets/publish-authority` API 5 ms。其余前台观测：URD-05 故障态 `/overview` 64 ms（刷新 52 ms）；URD-06 owner `/publish/history` 838 ms（刷新 47 ms）；operator `/overview` 52 ms（刷新 45 ms）；operator `/publish/history` 119 ms（刷新 48 ms）。完整数据见 `evidence/urd-05.json`／`urd-06.json`。

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 问数主干回归（同候选镜像 `60d2ed73`：带度量聚合控制为对照、纯明细成交为候选；非发布性能基线） | 549 ms | 253 ms |

> 数据来源：Wave 1 `evidence/urd-r0.json` `aggregateQuery.ms=549`、`detailQuery.ms=253`（MCP `lucy_query` 实际调用耗时，纯 MCP session；`mip local` 局部回归，无 MCP 授权热路径代码改动）。

## 3. 结论与边界

- D1=A、D2=A 已落盘至 Spec v1.1、Plan、UAT cases／suite／fixtures；未修改运行代码与 `main`。
- 既有 Finding 保留（不阻塞本套件收口）：
  - **F-03**：`/api/health` 的 `data.contentLayout.*` 与 `/api/admin/mcp-runtime/status` 的 `data.config.projectRoot` 仍返回本地绝对路径，另案评估脱敏。
  - **F-04**：demo 模板 `superstore_orders` 派生列 `order_year` 未在 `_schema/dataforai.yaml` 声明导致纯明细编译失败；另开小 PR 修复模板夹具。
- URD-04 中的 `POST /api/admin/ui-usage/page-view` 为访问统计请求，非控制面写操作；所有复验均确认零 `reindex`／reload／publish 自动 POST。
- 清理证明见 [cleanup.json](evidence/cleanup.json)：`down --remove-orphans` 已移除容器与网络，保留 volume `lucy-uat-req0286_lucy-demo-data` 与候选镜像标签。
