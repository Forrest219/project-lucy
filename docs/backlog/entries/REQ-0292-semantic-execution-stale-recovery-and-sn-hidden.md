# REQ-0292：问数面 `semantic_execution_stale` 门禁恢复路径与 `ktx.yaml` 重建能力

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0292` |
| 类型 | `事故修复`（主路径可用性缺口／运行期恢复路径） |
| 优先级 | `P0`（现场阻塞受影响源问数主路径；不入既有核心分母） |
| 阶段 | `S4`（PR #173 `3ff4e0e6` 已合入 `main`，隔离 lean Docker SOP 验证已落盘；2026-12-22 P0-2 `sn` 本地隔离 SQL Server 补跑 `LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`，现场只读探查 `sn` 仍 `visibility: hidden` 且查询 `field_exposure_unavailable`，维持 `S4` 不虚标 `S5`，待负责人裁决是否接受本地等效验收；≠ 可上线） |
| 目标版本 | `v0.44.0` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-20 经 Wave 4 PR #173（`3ff4e0e6` / 功能提交 `39658ceb`）合入诊断字段扩展、HTTP 集成测试与恢复 SOP（[跑次](../../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-20-req0292-cc-uat/report.md)）；2026-12-21 对齐三账，不虚标 S5；2026-12-22 完成 P0-2 本地隔离 SQL Server 补跑（[跑次](../../qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-22-req0292-p02-sn-mssql/report.md)），记 `LOCAL_SQLSERVER_PASS / LIVE_CUSTOMER_NOT_RUN`，现场只读探查未通过，维持 `S4` |

## 来源与背景

- 提出日期 / 来源：2026-12-11，赵颖（`zhaoying3` / `lucy_admin`）提交的现场平台问题工单（Nutstore `WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`，台账 `LUCY-031`，覆盖工单 `P0-1` 与 `P0-2`）。
- 环境信息：Lucy Admin `http://10.69.95.109:8276`、问数 MCP `http://10.69.95.109:8277/mcp`（KTX `0.16.0`，upstream `7878`，项目根 `/data/lucy`）。
- 现象与一手实证：
  1. **`P0-1` 问数面装载门禁卡死**：`8277` 问数面对至少两个源返回 `reason: semantic_execution_stale`（「新口径尚未装载到问数面：本次定义有变的源在装载确认前不返回旧编译，请等待治理管理员重试装载后再问」），全新 MCP 会话同样报错：
     - `sql_server.BIDW.dwd_cost_gpu_server_price_info_dtl`（GPU 价格表，12-09 修复后）
     - `sql_server.BIDM.hs_sy_cost_jt_gpu_dtl`（GPU 计提表，12-10 新增 `srm_source` 列后）
  2. **现有运维动作无法解闸**：
     - `POST /api/admin/mcp-runtime/reload` 返回 200，但 `requestedDigest == actualDigest`（旧值 `e4e7852c…`），未重新生成执行层快照；
     - `POST /api/catalog/reload`（`rel_20261211_025728_977`）返回 200，但 `config.updatedAt` 停在 `2026-12-09T13:18:48`；
     - `POST /api/admin/mcp-runtime/canary` 全部 pass（含 `executionRuntimeAck: true`），但门禁依旧；
     - 探测 `confirm` / `activate` / `promote` / `sync` / `regenerate` / `rebuild` / `refresh` / `restart` 路由均 404。
  3. **`P0-2` GPU 价格表 `sn` 字段 `hidden` 报错风暴（依赖 `P0-1`）**：12-09 单日命中 109 次 `Column 'dwd_cost_gpu_server_price_info_dtl.sn' is hidden and cannot be queried`。语义层定义当日已修复且 manifest 复核无 `hidden` 标记，但受 `P0-1` 阻塞无法装载到问数面完成冒烟验证。
- 仓库现状核对（`main` @ `c4b60e02`）：
  - `webui/server/semantic-execution-settle.ts:51` 定义 `SEMANTIC_EXECUTION_STALE_REASON = "semantic_execution_stale"`；`settleSemanticExecution` 在独立源文件未覆盖接受口径或读回不一致时武装 `.ktx-ui/semantic-execution-stale.json`，仅在读回确认后清除。
  - `webui/server/semantic-manifest-guard.ts:9` 明确指出：Schema Manifest 仅承载物理表/列元数据，业务语义（`grain`、`measures`、`segments`）若只写入 Manifest 而不在独立 overlay 源文件中定义，KTX 不会编译，会导致源永久处于 `semantic_execution_stale`。
  - `webui/server/admin/mcp-runtime.ts:670-688` 暴露 `GET /api/admin/mcp-runtime/status`、`POST /api/admin/mcp-runtime/canary` 与重载路由，**不存在**重建执行层 `ktx.yaml` digest 的管理端 HTTP 端点。

## 期望方向（非实现承诺）

1. **提供明确的执行层重建与装载确认路径**：评估并明确 `ktx.yaml` 重新生成与装载确认的官方路径（受控管理端 HTTP 端点或已验证的服务器端 SOP），确保 catalog 最新定义能够安全触发执行层摘要更新与 `settleSemanticExecution` 读回闭环，不绕过门禁。
2. **门禁诊断信息可观测**：在管理员诊断输出（及受控日志/状态）中显式展示「卡住的 release/source」「等待的 generation/digest」「当前 runtime digest」及触发原因（例如「仅写入 Manifest 未写入独立 overlay」vs「reload 未重建执行层配置」），避免管理员盲试。
3. **联动闭环 `P0-2`**：执行层装载确认后，对 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）完成冒烟验证；评估是否单列「上游表数据形态突变告警」需求。

## 非目标与边界

- 不放宽 `semantic_execution_stale` 的 fail-closed 契约（不得在未确认新口径已装载时返回旧编译）。
- 不允许跳过 `semantic-manifest-guard.ts` 将 `measures`/`segments`/`grain` 塞入 Schema Manifest。
- 不修改 KTX 源码，不绕过权限/管理员鉴权边界开放全局重载。
- 与 `REQ-0148`（执行层结算门禁）、`REQ-0225`（发布权威可观测与恢复）、`REQ-0286`（升级/重启后明细主路径就绪自检）保持边界清晰：立项时须核对是否可复用既有 `settleSemanticExecution` / `retrySemanticExecution` 入口，避免建第二套状态机。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（台账 `LUCY-031`）
- 关联代码：`webui/server/semantic-execution-settle.ts` · `webui/server/semantic-manifest-guard.ts` · `webui/server/admin/mcp-runtime.ts`
- 关联需求：`REQ-0148` · `REQ-0225` · `REQ-0286` · `REQ-0247`（同工单 `P1-1`，定性已纠正）
- 配对 Spec / Plan：[Spec v0.1-draft](../../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md) · [Plan v0.1-draft](../../plans/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-plan.md) · [Wave 3 排期核对](../../reviews/2026-12-20-wave3-p0-triage.md)
