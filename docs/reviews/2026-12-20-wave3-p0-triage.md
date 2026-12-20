# Wave 3 P0 取证核对与 Spec 起草队列（2026-12-20）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Wave 3 排期核对记录（非开发授权；不构成 Spec／Plan） |
| 日期 | 2026-12-20（Asia/Shanghai） |
| 依据 | [Wave 2 收口计划](../plans/lucy-20261220-wave2-p0-closure-plan.md) Track 3 第 2 项 |
| 输入样本 | 本地 Nutstore `WIP@坚果云/lucy 升级相关/20-现场故障与取证/` 与 `10-升级发布检查/` 原件（只读核对，未修改原始证据） |

## 1. 核对结论

| 需求 | 已有取证样本 | 缺口 | Wave 3 处置建议 |
|---|---|---|---|
| **REQ-0292**（`LUCY-031`） | 2026-12-11 现场工单（`Lucy平台问题工单-20261211.md`）：P0-1 两个源 `semantic_execution_stale`，`reload`/`catalog reload`/`canary` 均无法解闸，请求的 `rebuild-ktx` 等路由 404；P0-2 `dwd_cost_gpu_server_price_info_dtl.sn` hidden 12-09 109 次；仓库现状核对（`semantic-execution-settle.ts`、`semantic-manifest-guard.ts`、`admin/mcp-runtime.ts`） | 现场未取 KTX 发出时间/后端查询 ID；未确认底层引擎；30 天外新口径；P0-2 修复后未装载冒烟 | **已排入并完成 Spec v0.2-draft＋Plan v0.2-draft**（见下；已补入代码调研事实） |
| **REQ-0288**（P0，hive-jd `upstream_error`） | `_notes.md`（2026-12-18 16:00）：历史 12-04–17 `upstream_error` 576 次、113 次 33s–<35s、23 次含 Timeout／4 次 Cancelled；12-18 43 次（8 成功/35 失败，12 次 6–9s、23 次 33–43s）；同一用户同轮先失败 6 成功再 13 失败；trace `trace_d3862f68-…` `trace_7f5da242-…`；`证据/版本与健康.json`（0.43.0／KTX 0.16.0／`b6ee54b1`／`reload_required`／8 未知连接）；`检查报告.md` §3.1/§4.3 | **关闭条件先行取证未完成**：失败 12:00:55–12:01:29、成功 14:17:01、失败 14:19:53 三笔的 KTX 发出时间、最终 SQL 指纹、后端查询 ID、错误码、排队／扫描耗时、取消方均缺失；原始报错已脱敏，数据库执行状态 unknown；连接注册 driver/engine/wireProtocol 均 mysql，底层引擎未确认；11:41 `ad-all` 权限变更的查询策略／下推 SQL 未核对。不能判定京东 Hive 故障或升级回归 | **已起草 Spec/Plan v0.1-draft**（Phase 0 取证先行门保留，证据不足前不判根因；含错误细分/诊断、按连接观测、连接能力披露）；Wave 3 仍需 QA 按 `_notes.md` 关闭条件补取三笔对齐证据与隔离版本/直连对照，再决定是否进入 S2/S3（见 §5） |
| **REQ-0289**（P1，现场 P0–01 正式对账） | `证据/对账.json`：24h／168h `asOfProofOk=true`、`missingTotal=0`；168h `seqUpperBound=4978395`、`callsComplete=false`、`totalMatched=104978`、`returned=50`；`检查报告.md` P0–01（12-18 409 未复现但按业务方／助手／表／资产逐项核对未做，不关闭）；12-16 V1.2 报告与现场证据路径存在（`WIP@坚果云/lucy 升级相关/10-升级发布检查/20261216-zhaomin-628a39b3/`）；仓库 `fa2d060c` 已修 409 源码缺陷；关联 Spec `lucy-20261020-v2p5-audit-increment-spec.md`／`lucy-20261024-v0p25-audit-reconciliation-view-spec.md` | 168h 返回上限与 `complete=false` 的成因、覆盖范围与补齐路径未结构化；按业务方／助手／表／资产的明细汇总关单证据包未产出；需区分「分页上限／投影滞后／账本上界缺口」；P0–01 现场逐项对账仍待 QA 执行 | **已排入并完成 Spec/Plan v0.1-draft**（优先于实现）：以「完整性可解释 + 关单证据包 + 保持 as-of S fail-closed」为最小合同，复用既有对账 API/游标分页；先补现场逐项对账证据，再决定是否立项开发（见 §4） |

## 2. REQ-0292 起草产物

> 2026-12-20 仓库现状核对：REQ-0149（S5）已落地 `GET /api/admin/semantic-execution/status`、`POST /api/admin/semantic-execution/recover`、reload 联动重核与 `OVERLAY_FIELD_IN_MANIFEST` 校验；`POST /api/admin/mcp-runtime/reload` 读取当前磁盘 `ktx.yaml` digest 并重启执行层，但不从语义定义重新生成 `ktx.yaml`。因此 REQ-0292 增量收敛为：核实现场旧 digest 的真实成因、复用既有路径形成已验证 SOP（必要时经 S2 评审再评估最小受控端点）、补齐诊断字段与完成 P0-2 `sn` 冒烟；Spec v0.2-draft 已写明该边界并补入代码调研精确事实（digest 范围、reload 不重建语义快照、Manifest-only 存量、`StaleStore` 缺 digest 绑定、三路由缺集成测试/前端入口）。

- Spec v0.2-draft：[lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md](../specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md)
- Plan v0.2-draft：[lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-plan.md](../plans/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-plan.md)
- 阶段：`S1`（草案；未获终稿确权与开发授权；不改运行代码）。

## 3. 边界

- 本记录仅做证据核对与排期建议；不修改原始现场证据，不构成开发授权；REQ-0288／REQ-0289 已随 Spec/Plan 起草由 `S0` 推进至 `S1`（仅文档），未获终稿确权（S2）与开发授权（S3），不改运行代码。
- REQ-0288 归因未完成前不判定「京东 Hive 故障」或「升级回归」；REQ-0289 不把正式对账与诊断模式混写，不放宽 as-of S 证明。

## 4. 统一分支与下一步（2026-12-20）

三份 Wave 3 P0 草案已收拢至独立分支 `docs/wave3-p0-spec-drafts`（未改 `main`，未改运行代码）：REQ-0292 v0.2-draft、REQ-0289 v0.1-draft、REQ-0288 v0.1-draft。

下一步均需**委托人／独立评审的 S2 终稿确权与 S3 开发授权**，当前不能改运行代码：

| 需求 | S2 待确认决策 | S3 前/证据前置 |
|---|---|---|
| **REQ-0292** | ① 是否新增 Owner-only 最小受控 `rebuild` 端点（若现有正式发布/手动 reindex 路径无法触发语义快照重建），还是仅采用 SOP；② 是否扩展 `StaleStore` 记录等待 digest/generation（需同步两套读侧）；③ `manifestViolationDetail`／release 重载窗字段披露边界 | 隔离 lean Docker 按 SOP 重放验证；P0-2 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）冒烟需现场授权身份/可达性；三 HTTP 路由补集成测试 |
| **REQ-0289** | ① 证据包入口采用 `export?pack=closure_v1` 还是独立只读端点；② 业务方／助手／表／资产四维与现有审计字段的映射及脱敏边界；③ 是否维持 WebUI 豁免（本 Spec 仅 API/CSV） | 现场 P0–01 逐项对账证据由 QA 补取；隔离 Docker 构造 168h 分页（`returned=50/totalMatched=104978`）与 409/诊断夹具验证 |
| **REQ-0288** | ① `upstreamCategory` 枚举与可信映射来源（本地信号／结构化上游码白名单）；② 审计/trace 可披露 SQL 指纹与后端查询 ID 边界；③ `mysql` 协议连接能力披露字段 | **Phase 0 关闭条件取证尚未完成**：QA 需先按 `_notes.md` 对齐三笔查询并补 KTX 发出时间、SQL 指纹、后端查询 ID、错误码、排队/扫描耗时、取消方及隔离版本/直连对照；证据不足保持 `unknown`／BLOCKED |

> 本清单仅为推进下一步的检查表，不构成 S2 确权或开发授权；确权与授权由委托人另行明示。

### 4.1 委托人 2026-12-20 裁定记录

- **`PR #172`**：Wave 3 文档分支已发 PR，保持独立等待门禁合入 `main`。
- **REQ-0292 / REQ-0289 / REQ-0288（「1-3 全按推荐」）**：
  - `REQ-0292`：先验证既有发布/reindex SOP，仅在无法重建 `ktx.yaml` 时补最小 Owner-only `rebuild` 端点；扩展 `StaleStore` 记录等待 `digest/generation`（同步两套读侧）；冻结 `manifestViolationDetail` / 重载窗披露边界。
  - `REQ-0289`：复用现有导出增加 `export?pack=closure_v1`；完成四维映射与脱敏口径；本 Spec 豁免 WebUI（仅 API/CSV）。
  - `REQ-0288`：按推荐收敛 `upstreamCategory`、SQL 指纹/查询 ID 披露边界与 `mysql` 能力披露；**Phase 0 三笔对齐现场取证门继续保留**，证据补齐前不改运行代码。
- **其他同期裁定**：`REQ-0227` 纠偏（Lucy 无内置 embedding 模型，仅聚焦 `sqlite-fts5` 中文分词/召回）；`REQ-0291` 与 `REQ-0279`+`REQ-0284` 合并为统一前置校验 + 错误信封 PR；`REQ-0231`、`REQ-0247`、`LUCY-007`/`008` 暂列 **待定**。
- 后续执行拆分见 [Wave 4 执行计划](../plans/lucy-20261220-wave4-execution-plan.md)。

## 5. REQ-0289 起草产物

- Spec v0.1-draft：[lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md](../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md)
- Plan v0.1-draft：[lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md](../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md)
- 阶段：`S1`（草案；未获终稿确权与开发授权；不改运行代码）。

## 6. REQ-0288 起草产物

- Spec v0.1-draft：[lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md](../specs/lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-spec.md)
- Plan v0.1-draft：[lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-plan.md](../plans/lucy-20261220-req0288-upstream-error-classification-diagnostics-and-attribution-plan.md)
- 阶段：`S1`（草案；Phase 0 关闭条件取证尚未完成、归因未定；未获终稿确权与开发授权；不改运行代码）。
