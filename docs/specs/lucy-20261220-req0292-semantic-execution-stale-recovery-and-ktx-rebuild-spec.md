# REQ-0292 问数面 `semantic_execution_stale` 恢复路径、诊断与 `ktx.yaml` 重建能力 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0292 问数面 semantic_execution_stale 恢复路径、诊断与 ktx.yaml 重建能力 Spec |
| 文档类型 / 版本 | Spec / v0.1-draft |
| 日期 / 目标版本 | 2026-12-20 / 待排期（不改变既有 `v0.44.0` 范围，待委托人裁定） |
| 功能编号 / 优先级 | **REQ-0292** / LUCY-031 / **P0**（主路径可用性缺口／运行期恢复路径；不入既有核心分母） |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 首稿：基于 2026-12-11 现场工单（LUCY-031 P0-1／P0-2）与 2026-12-20 仓库现状核对；与 REQ-0149 已有 S5 合同划清增量边界；待独立评审、终稿确权（S2）与开发授权（S3）；未获开发授权，不改运行代码；≠ 可上线。 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude Code（草案） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 基于材料 | [REQ-0292 需求正文](../backlog/entries/REQ-0292-semantic-execution-stale-recovery-and-sn-hidden.md)；2026-12-11 现场工单 `Lucy平台问题工单-20261211.md`（P0-1 `semantic_execution_stale` 死锁；P0-2 `dwd_cost_gpu_server_price_info_dtl.sn` hidden 109 次）；[REQ-0149 语义执行门禁逃生与 Manifest 度量边界 Spec](lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md)（S5 已收口：status／recover／reload 联动／Manifest 校验）；[REQ-0148 语义正式发布后问数面装载 Spec](lucy-20261201-semantic-publish-execution-reload-spec.md)；[REQ-0225 发布权威可观测与恢复 Spec](lucy-20261209-publish-authority-observability-and-recovery-spec.md)；[REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 Spec](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md)；[REQ-0286 升级/重启后明细主路径就绪自检 Spec](lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md)；[Spec 191 执行层重载](../../webui/docs/191-execution-runtime-reload-spec.md)；[P1-69 MCP 执行层热重载在途保护 Spec](lucy-20261120-runtime-reload-drain-spec.md) |
| 适用范围 | 管理端语义执行门禁诊断、Owner 受控恢复路径、`ktx.yaml` digest／执行层快照刷新评估与 SOP、`semantic_execution_stale` 解除后的受控冒烟验证（含 P0-2 `sn`） |
| 输出位置 | `docs/specs/lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md` |
| 台账号 | 无（现场工单台账 `LUCY-031`） |

## 交互合同豁免

- 原因：本条仅涉及管理端诊断 API、Owner 受控恢复路径与服务端操作 SOP 的合同补齐，不改变用户可见 WebUI 表面，不新增页面或导航入口。
- 不改变：无新 MCP 问数工具、无新页面／按钮／导航 IA；不改变问数面正常放行、ACL、行策略与权限边界；若后续需在 WebUI 暴露动作按钮，另立 UI 增量并履行导航 IA 与浏览器验证流程。

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不放宽 `semantic_execution_stale` fail-closed 契约、不绕过 `semantic-manifest-guard.ts`、不修改 KTX 源码、不新建第二套门禁状态机**的前提下，补齐 REQ-0149 之后的增量缺口：① 核实并明确执行层 digest 刷新／`ktx.yaml` 重建的官方恢复路径（复用 `settleSemanticExecution`／`retrySemanticExecution`／`recover`／`reload` 或最小受控管理端端点，采用经验证的 SOP 落地）；② 扩展只读诊断，使管理员可区分「Manifest-only 误写」「reload 未 verified」「KTX digest 落后」「重试失败」「已确认但残留」「release 缺失」并看到卡住的源/release、等待 digest、当前 runtime digest 与建议动作；③ 执行层装载确认后按受控范围完成 P0-2 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）冒烟验证。
- 本条出口：SC-01–SC-05（设计期；测试台与自动化验证在 S3 后按 Plan 执行）。
- 不在本条出口：放宽 `semantic_execution_stale` 或改写旧编译返回；跳过 `semantic-manifest-guard.ts` 将 `measures`／`segments`／`grain` 写入 Schema Manifest；修改 KTX 源码；修改 `serving-generation.json`／发布权威链（归 REQ-0225）；修改 ops-evidence 就绪态（归 REQ-0235）；自动替客户修复历史 Manifest／历史发布；生产数据形态突变告警（P0-2 第 2 项，另行评估）；生产客户环境变更操作本身。
- 上线关系：本条收口不表示可上线。

## 1. 现场事实与仓库现状差集

### 1.1 现场（2026-12-11，LUCY-031）

- `8277` 问数面对至少两个源返回 `semantic_execution_stale`（`sql_server.BIDW.dwd_cost_gpu_server_price_info_dtl`、`sql_server.BIDM.hs_sy_cost_jt_gpu_dtl`），全新 MCP 会话同样被拒。
- 运维手段：`POST /api/admin/mcp-runtime/reload` 返回 200 但 `requestedDigest == actualDigest`（旧值 `e4e7852c…`）；全连接 `POST /api/catalog/reload`（`rel_20261211_025728_977`）200 但 `config.updatedAt` 停在 `2026-12-09T13:18:48`；`POST /api/admin/mcp-runtime/canary` 全部 pass（含 `executionRuntimeAck:true`）但门禁依旧；探测 `confirm`／`activate`／`promote`／`sync`／`regenerate`／`rebuild`／`refresh`／`restart` 路由均 404。
- P0-2：`dwd_cost_gpu_server_price_info_dtl.sn` 12-09 单日 109 次 `Column 'dwd_cost_gpu_server_price_info_dtl.sn' is hidden and cannot be queried`；语义层定义已修复且 manifest 复核无 `hidden`，但受 P0-1 阻塞未装载到问数面完成冒烟。

### 1.2 仓库现状（2026-12-20 核对，`main` @ `c4b60e02` 基线）

- REQ-0149（S5 已收口）已落地：`GET /api/admin/semantic-execution/status`（Owner 只读，返回 `staleSources[]`：`sourceKey`／`releaseId`／`markedAt`／`reasonCode`／`manifestViolation`／`expectedDigest`／`ktxActualDigest`（仅 verified）／`ktxVerifiedAt`／`lastRetryAt`／`lastRetryError`，7 类 `reasonCode` 固定优先级）、`POST /api/admin/semantic-execution/recover`（`reverify`／`force_clear`）、`POST /api/admin/mcp-runtime/reload` 的 `semanticExecutionLinkage` 异步联动重核、`POST /api/semantic-assets/releases/:id/retry-semantic-execution`、上传／发布前 `OVERLAY_FIELD_IN_MANIFEST` 校验。
- `webui/server/semantic-execution-settle.ts`：`settleSemanticExecution` 仅在执行层重启成功且逐源内部读回（`sl_read_source`）覆盖接受定义、且独立 overlay 满足接受定义时确认 `confirmed` 并清门禁；否则保持／武装 `.ktx-ui/semantic-execution-stale.json`。`retrySemanticExecution` 仅接受 `failed` release，60s 冷却，在途 `already_running`，`not_failed` 不释放。
- `webui/server/admin/mcp-runtime-reload.ts`：`reloadExecutionRuntime` 读取当前磁盘 `ktx.yaml` digest，经 supervisor／CLI 重启 KTX 守护进程并做连接级验证；不负责从 catalog 或语义定义重新生成 `ktx.yaml`。`writeKtxYaml` 仅由连接／启用表／连接重命名等配置写入路径调用，**没有**通用 `rebuild-ktx` 管理端端点。
- `webui/server/semantic-manifest-guard.ts`：一旦 Schema Manifest 的顶层或 `tables[*]` 内含 `measures`／`segments`／`grain`，发布前即拒绝 `OVERLAY_FIELD_IN_MANIFEST`；但历史已落盘错误 Manifest 不会自动迁移。
- 结论：现场 P0-1 的「无恢复手段」主干已由 REQ-0149 解决；**本条增量**必须收敛为：① 核实现场 `requestedDigest==actualDigest` 旧值的真实触发链（独立 overlay 与 `ktx.yaml` digest 的区别／Manifest-only 误写／reload 是否真正重启），给出经实测的官方 SOP 或最小受控重建端点；② 诊断补齐现场要求的「卡住 source/release、等待 digest、当前 runtime digest、触发原因、建议动作」；③ 完成 P0-2 `sn` 冒烟。

## 2. 关键设计（v0.1-draft，待评审）

| 编号 | 设计 | 约束／边界 |
|---|---|---|
| **D1 单一门禁状态机复用** | 不新增 `.ktx-ui/*stale*` 状态文件，不新建恢复状态机；所有恢复动作复用 `settleSemanticExecution`／`retrySemanticExecution`／`recoverSemanticExecution`／`reloadExecutionRuntime`，读回证据仍来自 KTX 内部 `sl_read_source` | 不放宽 fail-closed；`force_clear` 仍仅 Owner、逐源点名、带 reason 审计，不得被新入口自动调用 |
| **D2 官方恢复路径（SOP 优先，端点仅在证据需要时新增）** | 先在 S3 隔离栈验证现有路径是否足够：① `manifest_measure_unsupported` → 把业务语义迁至独立 `semantic-layer/<conn>/<source>.yaml` 并重新发布；② `reload_unverified`／`ktx_config_digest_lag` → Owner `POST /api/admin/mcp-runtime/reload`（必要时 `POST /api/admin/semantic-execution/recover {mode:"reverify",sources:[...]}`）；③ `retry_failed` → 单 release `POST /api/semantic-assets/releases/:id/retry-semantic-execution` 或 `recover`。将验证通过的步骤写成运维 SOP（`docs/runbooks/semantic-execution-stale-recovery.md`）。仅当验证证明现有 reload 无法刷新某类真实执行层快照／`ktx.yaml` 需程序化重建时，才在 S2 评审增加最小受控端点（暂名 `POST /api/admin/mcp-runtime/rebuild`，Owner-only、共享重载窗与审计、复用既有通道），不在 v0.1 预授权实现 | 不提供 404 路由此类的隐藏后门；SOP 不得以手工删 `semantic-execution-stale.json` 为主路径；不得绕过 Owner 鉴权、重载窗排空、连接核验与审计 |
| **D3 诊断字段补齐** | 在 REQ-0149 `GET /api/admin/semantic-execution/status` 的既有字段上增量补充（不删除／不改既有字段语义）：`waitingDigest`（等待装载的期望 digest，与当前磁盘 digest 同口径）、`runtimeDigest`（执行层已验证 digest；未 verified 时 `null` 且以 `reloadStatus` 披露）、`reloadState`（`activation`／`reload.state`／`reload.requestId`／`reload.finishedAt`）、`suggestedAction`（固定枚举：`migrate_manifest_to_overlay`／`run_reload`／`retry_semantic_execution`／`inspect_integrity_error`／`force_clear_with_reason`／`none`）、`blockedCause`（复用 7 类 reasonCode + 可读说明）。响应保持只读、脱敏（零本地路径/密钥/未授权对象名） | `expectedDigest` 等既有字段保留兼容；损坏门禁文件仍 fail-closed 返回 `stale_store_unreadable`、`degraded=true`；新增字段不得泄露原始 SQL、凭据或完整路径 |
| **D4 受控冒烟（P0-2）** | 在隔离环境或经授权的现场环境，对 `dwd_cost_gpu_server_price_info_dtl` 的 `sn` 与采购单价字段以 `dt=2026-12-09` 执行一次经授权身份的真实 `lucy_query` 冒烟；确认不再返回 `Column ... is hidden` 且字段值非空可返回。若现场不可访问，隔离等价夹具单独标注，不冒充客户现场 PASS | 不改生产数据/配置；不改 ACL；不把一次冒烟等同于全部数据形态正确；不自动创建「数据形态突变告警」需求（若需要另立 REQ） |
| **D5 既有授权与变更边界** | 本条只修改管理端诊断、SOP 文档及（若 S2 裁定需要且获 S3 授权）最小受控端点；`S1`/`S2` 阶段不改运行代码 | 任何运行代码改动须待 S2 终稿确权与 S3 另发开发授权；KTX 上游源码不改；不改 REQ-0148/0149 已收口语义 |

## 核心流程（伪代码）

```text
# 管理员只读定位（复用 REQ-0149 唯一状态机 + 本条诊断增量）
function diagnoseSemanticExecutionStale(projectRoot):
  stale = readStaleFileStrict(projectRoot)
  ktx = readReloadState(projectRoot)
  waiting = readKtxYamlDigest(projectRoot)
  for (sourceKey, {releaseId, armedAt}) in stale.sources:
    release = readSemanticAssetRelease(releaseId)
    cause = classify(stale, ktx, waiting, release, checkManifestOverlayFields(...))
    # manifest_measure_unsupported / reload_unverified / ktx_config_digest_lag /
    # retry_failed / stale_clear_failed / unknown
    emit {
      sourceKey, releaseId, markedAt: armedAt, blockedCause: cause,
      waitingDigest: waiting, runtimeDigest: verified ? ktx.verification.digest : null,
      reloadState: { activation, state, requestId, finishedAt },
      suggestedAction: mapCauseToAction(cause),
      ...existing req0149 fields
    }

# Owner 受控恢复（复用既有路径，不绕过门禁）
function recoverStaleSource(sourceKey):
  cause = diagnose(sourceKey).blockedCause
  if cause == manifest_measure_unsupported:
    require admin migrates measures to independent overlay + republish
  if cause in {reload_unverified, ktx_config_digest_lag}:
    owner POST /api/admin/mcp-runtime/reload  # 既有重载窗/核验/联动重核
  if cause in {retry_failed, ...}:
    owner POST /api/admin/semantic-execution/recover {mode:"reverify", sources:[sourceKey]}
  # 只有 confirmed settle 清除 stale；失败保持 fail-closed
  # 如现场无法按上述恢复，S2 评审决定是否新增受控 rebuild 端点
  return status(sourceKey)  # 仍需 confirmed 或仍 gated

# 恢复后受控冒烟（P0-2）
function smokeSnAfterConfirmed(source, dt="2026-12-09"):
  require status(source) == confirmed/execution loaded
  result = lucy_query(source, fields=[sn, unit_price], filter=dt==dt, limit=1)
  assert no "hidden" error and result readable
```

## 3. 验收标准（SC-01–SC-05）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** 诊断可定位 | `GET /api/admin/semantic-execution/status` 对 7 类 reasonCode 夹具及现场同构态返回卡住的 `sourceKey`／`releaseId`、`blockedCause`、`waitingDigest`、`runtimeDigest`（未 verified 为 `null`）、`reloadState`、`lastRetryAt`／`lastRetryError`、`suggestedAction`；响应只读（请求前后文件字节不变）、脱敏零本地路径/密钥/未授权对象名；损坏门禁文件仍 fail-closed `stale_store_unreadable` + `degraded=true` | 单元＋API 集成测试（隔离 Docker 注入夹具） |
| **SC-02** 官方恢复路径闭环 | 对 `manifest_measure_unsupported` 把度量迁至独立 overlay 并重新发布后，经既有 `recover(reverify)` 或 `reload` 联动在无人工删文件的情况下解除 stale，后续 `lucy_query` 原请求成交；对 `reload_unverified`／`ktx_config_digest_lag` 的 Owner `reload` 仅在 `reloadStatus=succeeded && configVerification=verified && actualDigest=requestedDigest` 后清除；未满足时保持 fail-closed；无非 Owner 写路径 | 隔离 Docker lean＋真实 HTTP API＋纯 MCP；复用 REQ-0149 夹具 |
| **SC-03** SOP 可执行 | 产出并实测 `docs/runbooks/semantic-execution-stale-recovery.md`：按 reasonCode 分步给出只读诊断、修复源文件、Owner 动作、预期响应、失败处置与审计边界；SOP 全程不要求手工删除门禁文件作为主路径；若 S2 裁定新增受控端点，则纳入同一 SOP 与审计 | 文档评审＋隔离栈按 SOP 逐步重放留证 |
| **SC-04** P0-2 `sn` 冒烟 | 目标源确认装载后，对 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）执行经授权 `lucy_query` 冒烟，不再出现 `Column ... is hidden` 错误且字段可返回；客户现场不可达时记 BLOCKED，隔离等价夹具另列不冒充现场 | 受控环境实测证据（脱敏） |
| **SC-05** 既有合同不退化 | REQ-0148／REQ-0149／REQ-0292 相关既有测试全绿；非 Owner 访问诊断／恢复 401/403；`force_clear` 逐源点名与审计规则不变；不修改 KTX 源码、不改 ACL、不自动 reindex／不自动改基线 | 定向 vitest 回归＋隔离 Docker 实测 |

## 4. 风险与门禁

- **重复建设风险**：与 REQ-0149 已收口的 status／recover／reload 联动重叠；必须仅在差异处增量扩展，不建第二套状态机或第二份门禁文件。
- **可能仍缺最小端点**：若 S3 验证证明 `reload` 无法刷新某类执行层快照，须回到 S2 评审决定是否增加 Owner-only `rebuild` 端点；不得在 S1/S2 先行实现。
- **权限与脱敏**：诊断响应不得暴露本地路径、凭据、未授权对象名；所有写路径 Owner-only 且审计可追溯。
- **现场冒烟边界**：P0-2 现场冒烟依赖现场授权身份与可达性；不可达时如实记录 BLOCKED，不以单测或诊断视图代替。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 |
|---|---|---|---|---|
| P1 问数方 | 受影响源被 `semantic_execution_stale` 持续拦截，合法用户无逃生 | 管理员可按诊断原因与 SOP 恢复装载，恢复后原请求成交；未确认前仍 fail-closed | ↑ | SC-02、SC-04 |
| P2 治理方 | 不知道门禁卡在 Manifest 误写还是执行层未刷新，易反复试错或误用 force_clear | 诊断给出阻塞原因与建议动作；恢复路径以正式发布／读回证据确认 | ↑ | SC-01、SC-03 |
| P3 运维方 | 只能翻磁盘 stale 文件、猜 digest 或手工重启；无 SOP | 单一只读诊断 + 已验证 SOP；Owner 受控动作与审计清晰 | ↑ | SC-01、SC-03 |
| P4 管理层 | 主路径受阻时长与交付风险高 | 关键源恢复可追踪，有可复核证据 | ↑ | SC-04、SC-05 |

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（沿用 `semantic_execution_stale`、`Manifest`、`overlay`、`reload`、`semanticExecutionStatus` 等既有术语；新增诊断字段仅内部机器字段，展示时加翻译防御）。

## 7. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v0.1-draft | 2026-12-20 | 首稿起草（S1）：基于 2026-12-11 现场工单 P0-1／P0-2 与 REQ-0149 S5 现状核对，冻结增量边界、诊断字段、恢复路径 SOP 优先策略、P0-2 冒烟与 SC-01–SC-05；未获终稿确权与开发授权。 |
