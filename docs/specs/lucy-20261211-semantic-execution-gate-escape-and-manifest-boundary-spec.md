# REQ-0149：语义执行门禁逃生与 Schema Manifest 度量边界 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0149 语义执行门禁逃生与 Schema Manifest 度量边界 Spec |
| 文档类型 / 版本 | 产品功能合同（事故修复＋生产止血）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心止血） |
| 功能编号 / 优先级 | **REQ-0149**／**P0** |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权；禁止改运行代码；目标列车 v0.42.0） |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P0-1：`semantic_execution_stale` 永久锁死 2 张核心表）＋ 2026-12-01 ksc 现场取证（Manifest 内度量不入编译） |
| 关联合同 | [REQ-0148 语义正式发布后问数面装载新口径](lucy-20261201-semantic-publish-execution-reload-spec.md) · [REQ-0225 发布权威可观测与恢复](lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复](lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) |
| 需求正文 | [REQ-0149](../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md) |
| 配套 Plan | [lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md](../plans/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md) |

## 交互合同豁免

- 原因：本条为语义发布前置校验、Admin 诊断/恢复 API 与执行层门禁状态机修复，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不改变问数面正常放行语义。
- 不改变：无新 MCP 问数工具、无浏览器人审新路由；若后续需在现有运维面板暴露一键重试按钮，另立 UI 增量，不在本条出口。

## 闭口层级

- 层级：功能合同
- 本条承诺：① 语义正式发布路径统一拦截 Schema Manifest 条目内的 `measures`／`segments`／`grain`，从源头阻断不可执行度量造成的永久 `stale`；② 提供 `semantic_execution_stale` 只读诊断接口，精确披露每个受阻源的阻断原因与 KTX `config.updatedAt`／digest 对账差值；③ 提供带实测核验与审计留痕的管理员门禁重核与受控逃生接口，消除「`reload`／`canary` 全绿却无法解除 `stale`」的死锁，同时坚持 fail-closed。
- 本条出口：SC-01–SC-06（单元＋集成自动化＋隔离 Docker 实测）。
- 不在本条出口：修改 KTX 源码；修改发布权威链 `serving-generation.json`（归 REQ-0225）；修改 `ops-evidence` 就绪态（归 REQ-0235）；WebUI 新页面或导航变更；历史存量错误 Manifest 的静默自动迁移。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`OVERLAY_FIELD_IN_MANIFEST`** | 既有校验错误码在语义正式发布路径的统一复用：当 `_schema/<schema>.yaml` 条目包含 `measures`／`segments`／`grain` 等业务语义字段时，发布前校验拒绝并指引迁移至独立 overlay 文件 |
| **执行门禁受控逃生（Controlled Gate Escape）** | 当 `.ktx-ui/semantic-execution-stale.json` 持续锁死某源表时，管理员经只读诊断确认原因后，触发带二次核验（重跑 `retrySemanticExecution` 或显式附原因强制解除并记审计）的恢复动作 |
| **`ktx_config_digest_lag`** | 诊断分类码：`reload` 接口返回 200，但上游 KTX 实际生效的 `config.updatedAt` 或配置摘要落后于磁盘最新发布摘要的状态 |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 已修复或已完成 reload 的核心表不再被 `semantic_execution_stale` 永久阻断；真未生效的语义仍 fail-closed 返回明确提示，不返回错误口径数据 | 不适用 |
| P2 治理方 | `＝` | 在发布工作台提交包含 Manifest 内度量的变更时，发布前即收到明确错误与迁移至独立 overlay 的指引，避免发布成功后问数面永久失效 | 不适用（拦截属前置纠错，较“发布后永久不可问”为正向） |
| P3 运维方 | `↑` | 无需翻阅磁盘 `.ktx-ui/semantic-execution-stale.json` 或手工重启容器，通过单一诊断 API 即可看清每个源的阻断原因与 KTX digest 滞后，并执行带审计留痕的恢复动作 | 不适用 |
| P4 管理层 | `↑` | 生产核心表（如 GPU 成本明细表）因门禁死锁导致的长期业务中断时长（MTTR）从小时/天级降至分钟级，且每次强制解除均有不可抵赖的审计记录 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **主路径保护**：正常无 stale 源表的 `lucy_query` 与 `lucy_read_source` 零额外开销；仅读取既有内存/文件门禁态。
2. **Fail-Closed 底线**：未验证生效的新语义不得静默放行；管理员「强制解除（force-clear）」必须显式传入 `reason`、仅限 Admin 权限、仅清除指定 `sourceName` 并强制写入配置审计账本（`config_change_log`）。
3. **单一事实源**：`.ktx-ui/semantic-execution-stale.json` 与 `retrySemanticExecution` 保持唯一门禁状态机，诊断接口与逃生接口直接消费同一状态机，禁止双写状态文件。

## 1. 现状问题与根因拆解

1. **源头泄漏（Manifest 度量死循环）**：`webui/server/semantic-layer.ts` 规定 Schema Manifest 为 `semantic-layer/<connection>/_schema/<schema>.yaml`，独立 overlay 为 `semantic-layer/<connection>/<source>.yaml`。上传路径已有 `OVERLAY_FIELD_IN_MANIFEST` 校验，但语义正式发布路径缺失该门禁；一旦度量写入 Manifest，KTX 问数编译永远不加载该度量，`semantic-execution-settle.ts` 的 `retrySemanticExecution` 永远无法将其推进为 `confirmed`，导致该源表永久停留在 `semantic_execution_stale`。
2. **门禁黑盒与死锁（P0-1 实测）**：2026-12-11 生产工单中，两张 SQL Server 成本表被 `semantic_execution_stale` 永久拒绝；运维执行 `POST /api/admin/mcp-runtime/reload`、`POST /api/catalog/reload`、`POST /api/admin/mcp-runtime/canary` 全部成功，但 KTX 侧 `config.updatedAt` 停滞在 `2026-12-09T13:18:48`（digest `e4e7852c…`）。现有代码存在三处缺口：
   - `reload` 与 `canary` 返回 200 时未与 `.ktx-ui/semantic-execution-stale.json` 中的待确认源表做联动重核；
   - 无只读诊断端点展示「为何仍处于 stale」（是 KTX 配置未刷新、还是发布校验产物本身不可编译、还是 retry 未触发）；
   - 当误报或已人工修复后，除直接 SSH 删文件外无受控的管理员恢复路径。

## 2. 关键设计裁决（D1–D4）

| 编号 | 裁决 | 约束与失败边界 |
|---|---|---|
| **D1 发布前拦截 Manifest 业务语义字段** | 语义正式发布校验链（`validateSemanticPublishBatch` / 发布前校验入口）对所有 `_schema/<schema>.yaml` 目标文件执行与上传路径一致的检查：若条目包含 `measures`、`segments` 或 `grain`，直接拒绝发布并返回稳定错误码 `OVERLAY_FIELD_IN_MANIFEST`，附带建议目标路径 `semantic-layer/<connection>/<source>.yaml`。 | 不修改历史已落盘文件（防静默破坏）；对既有合法 overlay 文件零影响；不改 KTX 源码。 |
| **D2 只读诊断接口** | 新增 `GET /api/admin/semantic-execution/status`（仅 Admin/Ops 只读鉴权），返回：`staleSources[]`（每项含 `sourceName`、`connection`、`markedAt`、`reasonCode`、`manifestViolation`、`expectedDigest`、`ktxActualDigest`、`ktxConfigUpdatedAt`、`lastRetryAt`、`lastRetryError`）及汇总 `summary`。`reasonCode` 枚举：`manifest_measure_unsupported`、`ktx_config_digest_lag`、`reload_unverified`、`retry_failed`、`unknown`。 | 纯只读，不修改磁盘状态；响应脱敏，不暴露数据库密码或内部绝对路径；读取失败 fail-closed 返回明确错误。 |
| **D3 Reload 联动重核** | 当 `POST /api/admin/mcp-runtime/reload` 完成且 `verification.state === "verified"` 时，若当前存在 `staleSources`，自动异步或同步受控触发一次 `retrySemanticExecution`（仅针对本轮 digest 对齐的源表）：核验通过则自动移出 `staleSources`；核验仍失败则更新 `lastRetryAt` 与精确 `reasonCode`，不掩盖 reload 本身的成功状态。 | 严禁在 `verification.state !== "verified"` 时清除任何 stale 源；联动重核受超时保护（≤ 5s），不得拖死 reload 接口。 |
| **D4 管理员受控逃生接口** | 新增 `POST /api/admin/semantic-execution/recover`（仅 Admin 鉴权），支持两种显式模式：① `mode: "reverify"`（默认）：对指定 `sources[]`（或全部 stale 源）重新执行 KTX 加载与语义核验，仅核验通过者解除 stale；② `mode: "force_clear"`：须显式传入非空 `sources[]` 与 `reason`（≥ 10 字），仅当目标源不存在 `manifest_measure_unsupported` 硬阻断（或明确传入 `acknowledgeRisk: true`）时，清除其 stale 标记并强制写入 `config_change_log` 审计记录（含操作人、源列表、reason、清除前快照 digest）。 | 禁止无参一键清空全部 stale（`force_clear` 必须逐源点名）；审计写入失败则拒绝清除（事务/原子顺序：先落审计或回滚状态）。 |

## 3. 核心流程（伪代码）

```text
// D1 — 发布前校验拦截 Schema Manifest 内业务语义字段
function validatePublishCandidate(files):
  for file in files:
    if isSchemaManifestPath(file.logicalPath):   // semantic-layer/<conn>/_schema/<schema>.yaml
      for entry in parseManifestEntries(file.content):
        if hasAnyKey(entry, ["measures", "segments", "grain"]):
          return reject(
            code = "OVERLAY_FIELD_IN_MANIFEST",
            path = file.logicalPath,
            hint = "请将 measures/segments/grain 迁至 semantic-layer/<conn>/<source>.yaml"
          )
  return ok()

// D2 — 只读诊断（GET /api/admin/semantic-execution/status）
function getSemanticExecutionStatus():
  staleState = readStaleFile(".ktx-ui/semantic-execution-stale.json")
  ktxMeta    = readKtxRuntimeMeta()  // actualDigest, configUpdatedAt
  items = []
  for src in staleState.sources:
    hasManifestMeasure = checkManifestHasOverlayFields(src)
    reason =
      if hasManifestMeasure                         -> "manifest_measure_unsupported"
      else if ktxMeta.digest != src.expectedDigest  -> "ktx_config_digest_lag"
      else if src.lastRetryError                    -> "retry_failed"
      else                                          -> "reload_unverified"
    items.push({ ...src, reasonCode: reason, ktxActualDigest: ktxMeta.digest, ktxConfigUpdatedAt: ktxMeta.updatedAt })
  return { staleCount: items.length, items }

// D3 — reload 验证通过后联动重核
function onMcpRuntimeReloadVerified(receipt):
  if receipt.verification.state != "verified": return
  staleState = readStaleFile()
  if staleState.sources.isEmpty(): return
  runBounded(timeoutMs = 5000, () => retrySemanticExecution({ trigger: "reload_verified", digest: receipt.actualDigest }))

// D4 — 管理员受控逃生（POST /api/admin/semantic-execution/recover）
function recoverSemanticExecution(actor, req):
  requireAdmin(actor)
  if req.mode == "reverify":
    return retrySemanticExecution({ sources: req.sources, trigger: "admin_reverify" })
  if req.mode == "force_clear":
    assert(req.sources.length > 0 && req.reason.trim().length >= 10)
    beforeSnapshot = snapshotStaleSources(req.sources)
    writeConfigChangeAudit({ actor, action: "semantic_execution_force_clear", sources: req.sources, reason: req.reason, beforeSnapshot })
    clearStaleSourcesAtomically(req.sources)
    return { ok: true, cleared: req.sources }
```

## 4. 验收标准（SC-01–SC-06）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 发布校验拦截：向 `_schema/<schema>.yaml` 写入含 `measures`、`segments` 或 `grain` 的变更并触发正式发布校验，返回 `OVERLAY_FIELD_IN_MANIFEST` 且拒绝发布，附带独立 overlay 路径提示；独立 overlay 文件正常放行。 | 单元＋集成测试 |
| **SC-02** | 只读诊断准确分类：构造 3 种 stale 现场（Manifest 含度量、KTX digest 落后、`retrySemanticExecution` 失败），`GET /api/admin/semantic-execution/status` 准确返回对应 `reasonCode`、期望摘要与 KTX 实际 `config.updatedAt`／digest，且不修改磁盘文件。 | 单测＋API 集成测试 |
| **SC-03** | Reload 联动自愈：源表处于 stale 后，修复并触发 `POST /api/admin/mcp-runtime/reload` 且 `verification.state === "verified"` 时，联动重核自动将该源移出 `staleSources`，后续 `lucy_query` 恢复正常；若 reload 未 `verified`，stale 不得被误清。 | 单测＋隔离 Docker 实测 |
| **SC-04** | 受控逃生 `reverify`：调用 `POST /api/admin/semantic-execution/recover`（`mode: "reverify"`），已就绪源表解除 stale，仍未就绪源表保持 fail-closed 并更新 `lastRetryError`。 | 单测＋API 集成测试 |
| **SC-05** | 受控逃生 `force_clear` 审计与权限门禁：非 Admin 返回 403；空 `sources` 或过短 `reason` 返回 400；合法请求先落盘 `config_change_log` 审计记录再清除指定源 stale，未点名源不受影响；审计落盘失败时拒绝清除。 | 单测＋API 集成测试 |
| **SC-06** | 正常主路径回归：既有 `REQ-0148` 发布重载与 `lucy_query` 正常路径 vitest 全绿，无回归。 | 既有 vitest 回归 |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（本条涉及语义发布校验、门禁状态机与管理 API 合同，不依赖万表规模或大目录压测；隔离 Docker `lean` 栈即可完成全链路实测）。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-11 初稿：合并原 REQ-0149（Manifest 度量边界）与生产工单 P0-1（`semantic_execution_stale` 门禁诊断与受控逃生），定档 `v0.42.0`，待评审与终稿确权。 |
