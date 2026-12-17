# REQ-0235：语义执行世代观测与 ops-evidence 就绪态修复 Spec（评审收敛版）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 Spec |
| 文档类型 / 版本 | 产品功能合同（小范围修正：ops-evidence 就绪态 / 明细内部错误透传）／**v1.2（worktree 实现就绪补丁）** |
| 日期 / 目标版本 | 2026-12-12／**v0.42.0** |
| 功能编号 / 优先级 | **REQ-0235**／建议 **P1**（事故修复；不入既有核心分母） |
| 阶段 | S5 |
| 状态 | S5｜scoped：D1/D2 功能合同已收口（2026-12-17 干净统一镜像 `ccf00a41` lean Docker＋单测 106/106；测试台判定 PASS WITH FINDINGS；SC-05 现网复核 NOT RUN、未豁免、未伪造；原 D1/D2/D4 评审冻结维持；≠ 可上线；≠ 发布取证） |
| 需求来源 | 现网取证（10.69.95.109，产品 0.40.0 / git 29b418375 / KTX 0.16.0）：坚果云取证目录 `20-现场故障与取证/20261209-本地MCP执行层field_exposure多轮复现/20261209-现场取证-现网执行层reload与serving世代失配.md` 与 `20261209-本地MCP执行层field_exposure多轮复现.md`；台账 LUCY-017 |
| 评审记录 | Cursor 对抗评审一轮（2026-12-10）：「建议退回重做」，P0×3／P1×3 复核全成立；Cursor 对抗评审二轮（2026-12-10）：针对 v0.2 的 4 项契约/调用链缺陷，复核全成立；三轮架构审阅（2026-12-10，Sonnet）：Blocker×2／Major×6／Minor×4，v1.0 逐条落实；四轮源码复核（2026-12-10）：审计落点断层／explain 契约误写／D1 verified 门禁与 ktx-mcp-reload 路径／ensureMemory 拓扑，v1.1 逐条落实（见 Changelog） |
| 关联合同 | [REQ-0225 发布权威可观测与恢复](lucy-20261209-publish-authority-observability-and-recovery-spec.md)（互补边界见 §7） |
| 需求正文 | [REQ-0235](../backlog/entries/REQ-0235-semantic-generation-observability-fix.md) |
| 配套 Plan | [lucy-20261210-req0235-semantic-generation-observability-fix-plan.md](../plans/lucy-20261210-req0235-semantic-generation-observability-fix-plan.md)（v1.1） |

## 交互合同豁免

- 原因：本条修复 ops-evidence 就绪态判定与无度量明细内部错误透传，不改变问数面用户可见语义（放行/拒绝判定不变），不改变用户可见 WebUI 表面。
- 不改变：无新 MCP 工具、无问数面文案语义变化、无浏览器人审页；仅修正现有拒绝路径的机器码细分与 ops-evidence readiness 判定。

## 闭口层级

- 层级：功能合同
- 本条承诺：① reload 消费新 ktx.yaml 后，`lucy-ops` 连接的 `OPS_EVIDENCE_RUNTIME_NOT_READY` 不再因内存态与摘要竞态残留；② 无度量明细世代校验的**真实内部异常**不再被静默归因为世代不可用，以稳定机器码透传并记审计；③ 现网根因复核完成前，本条不实施任何 serving 世代写入路径的变更。
- 本条出口：SC-01–SC-05（自动化＋Docker Day-0）。
- 不在本条出口：**评审冻结**——serving generation 的 reload 同步/自动提升（原 D1/D2，否决理由见 §6）；世代比对健康端点（原 D4，否决理由见 §6）；放宽 `readPublishAuthority` fail-closed（REQ-0225 D7 不变）；Strat-B 流程改写；客户现网运维操作本身。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`detail_grain_internal_error`** | 本条新增稳定机器码：无度量明细世代校验链路发生**未预期运行时异常**（如 YAML 解析器意外抛错、项目根解析失败等程序故障），区别于「发布内容完整性失败」与「世代不可用/发布权未证明」两类 fail-closed 拒绝 |
| **ops-evidence 就绪态残留** | reload 消费新 ktx.yaml 后，`readOpsEvidenceReadiness` 因进程内存态 `ensureMemory.connectionWrite`（inserted/expanded）或摘要戳未对齐而持续返回 `reload_required` 的状态 |

## 1. 问题（实测）

| 项 | 内容 |
|---|---|
| 现象 A | 现网 reload 消费新 ktx.yaml（digest e4e7852c…）后，`lucy-ops` 连接至今返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`。存在**两条独立锁死路径**：**A1 摘要戳陈旧**——ktx.yaml 由人工修改、不经 ensure，`.lucy-seed/ops-evidence-ktx-digest` 仅 entrypoint 启动时写，`stamp !== 磁盘摘要` 使 `readOpsEvidenceReadiness` 长期 `reload_required`（这是现网主因）；**A2 内存待重载标记**——`writeNeedsReload` 分支被进程内存态 `ensureMemory.connectionWrite`（inserted/expanded）锁死，仅刷戳无法解除（仅 WebUI 启动 ensure 过的进程）。另 `writeOpsEvidenceDigestStamp` 重读磁盘而非使用 reload 校验通过的 `receipt.actualDigest`，存在把未生效摘要错写为已就绪的竞态 |
| 现象 B | 无度量明细世代校验链路存在**多层静默吞错**：`detail-grain.ts` `captureDetailGrainView` 的 `catch { return null }`、`resolvePublishedDetailGrain` 的 `catch { return unavailable() }`，以及 `detailGrainViewIsCurrent` 自带的 `catch { return false }`（4 个调用点：`detail-grain.ts` 内 2 处、`mcp-proxy.ts` `planLucyDetailQuery` 末尾复核与执行期复核；`readPublishAuthority`／`loadServingGeneration` 的 I/O 失败是最现实的内部故障源，且恰在此处被吞）。异常需三分：① 发布内容完整性失败（`publishedYaml` 对 `readVerifiedCoveredBytes` 非 ok/absent 的 throw）属受控 fail-closed（资产损坏/篡改），不得改判内部错误；② 未预期运行时异常（YAML 解析器意外抛错等程序故障）应透传 `detail_grain_internal_error`；③ 世代失配/发布权未证明维持现行 fail-closed。现状三者对外均不可区分 |
| 映射缺口 | `mcp-proxy.ts` 的 `detailPlanDenial` / `planLucyDetailQuery` 负责 `definition_or_generation_unavailable` → 对外 `field_exposure_unavailable` 的映射，任何新机器码必须在该层定义穿出路径（v0.1 遗漏） |
| 根因状态 | 现网无度量明细长时失败的根因**未定**：v0.1 提出的 E11（KTX reload 改写共享索引摘要致世代失配）经评审与代码复核**否决**——reload 路径不触碰 semantic-layer/共享索引/serving-generation.json，生产代码摘要始终沿用上一代值；替代归因待现网复核（见 §2） |

## 2. 根因状态与现网复核（硬前置）

| 项 | 内容 |
|---|---|
| 已否决假设 | E11：KTX reload 消费新定义致 `detailGrainViewIsCurrent` 摘要失配。否决依据：`admin/mcp-runtime-reload.ts` / `ktx-mcp-reload.ts` 不碰 semantic-layer 与 serving-generation.json；`alignServingGenerationAfterSharedIndexSuccess` 等生产写入方摘要沿用上一代值；`detailGrainViewIsCurrent` 只比对内存 key 与重读的同一 serving 文件 |
| 替代归因 1 | REQ-0225 未部署（现网 29b418375 不含 ae11df4f）导致既有发布权威状态失配（release_missing / serving_view_missing / STOP_ADMISSION）在缺乏可观测性的旧版上持续 fail-closed |
| 替代归因 2 | KTX reload 与 ops-evidence / 进程重启耦合：启动摘要戳写入与内存态 ensureMemory 的组合，叠加既有吞错表现 |
| **硬前置（SC-05）** | 现网升级至含 REQ-0225 的版本后：① 调 `GET /api/semantic-assets/publish-authority` 记录结论与 reason；② 重放一次 ktx.yaml 变更 reload 并分层探测（元数据 / 带度量 / 无度量）；③ 结果归档 LUCY-017。**复核完成前：本条禁止升 S2（除非委托人明示豁免前置 #4、仅授权 D1/D2 独立推进），原 D1/D2/D4 维持冻结** |

## 3. 关键设计裁决（D1–D2）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 ops-evidence 就绪态修复** | reload **验证通过**后消费新 ktx.yaml digest：① 以校验通过的 digest（非重读磁盘）对齐 `.lucy-seed/ops-evidence-ktx-digest`；② 新增专用就绪确认方法 `acknowledgeOpsEvidenceReload(digest)`——写戳（解 A1）；并**仅当 digest 等于当前磁盘 ktx.yaml 摘要时**才清除进程内存态 `ensureMemory.connectionWrite` 的 inserted/expanded 待重载标记（解 A2；不等则只写戳不清标记，因磁盘上有 reload 未消费的更新写入，不得丢失「尚未被执行层看到」的信息）；**显式保留** `ensureMemory.readiness === "not_ready"`（镜像失败）守卫不被误清；③ 消除语义：digest 已匹配且磁盘连接块一致（`inspectOpsEvidenceBlock` 非 inserted/conflict）时，readiness 回到 `current`。entrypoint 路径行为不变。**调用门禁与双路径（定稿）**：两条 reload 路径均须调用同一 `acknowledgeOpsEvidenceReload`，且**仅在验证通过时**调用——（a）`admin/mcp-runtime-reload.ts`：`verification.state === "verified" && Boolean(receipt.actualDigest)`（**禁止**用 `receipt.actualDigest \|\| requestedDigest` 兜底值当写戳摘要；`receipt.status === "succeeded"` 但 verification 为 `failed`／`unverified` 时**不得**写戳）；（b）`ktx-mcp-reload.ts`（ktx.yaml 写入后主路径，被 `index.ts`／`semantic-execution-settle.ts`／`runtime/self-heal.ts` 调用）：`verified === true && configuration != null`，以 `configuration.digest` 调用；自定义 `verifyLoaded`（`configuration === null`）时**不调用**，A1 不修复——属已知边界，实现注释须写明。写戳失败仅告警不阻断 reload。 | `conflict` 与 `not_ready` 守卫语义不变；**拓扑前提**：A2（清内存标记）仅在 `ensureOpsEvidence` 与 reload 消费方**同进程**时生效（生产现况：`index.ts` 启动 ensure 与 admin reload 同进程）；跨进程（独立 `ops-evidence/cli.ts`、未来拆分）仅靠 A1 磁盘戳兜底，跨进程无法互相清除 `ensureMemory.connectionWrite`；**并发**：竞态由 `stamp === 当前磁盘摘要` 比对兜底（reload 后再编辑 ktx.yaml 必回到 `reload_required`，不依赖加锁）；实施须核实 reload 路径已串行（`mcp-runtime-reload.ts`），防止旧摘要写戳覆盖新摘要；**`not_ready` 恢复**：该态仅由启动期 `ensure.ts` 镜像失败写入，reload 不重跑 ensure，故镜像失败后须重启进程或重跑 ensure 才能恢复——属现状残留，**不在本条出口**，实现注释须写明；`readiness.ts` 头注释与 `cli.ts` 的「仅 entrypoint 写戳／WebUI 只读」表述须同步改写，并列出所有断言「WebUI 只读」的既有用例同步修订；本项是对 Spec 149 §8「摘要戳仅 entrypoint 写、WebUI 侧只读」的**受控修订**（WebUI reload 消费路径获得写戳与确认权），须在实现注释与单测中显式登记修订依据 |
| **D2 明细异常三分与透传** | 校验链路异常按语义三分：① **发布内容完整性失败**（`readVerifiedCoveredBytes` 非 ok/absent）：`publishedYaml` 返回值是 YAML 文档（`unknown`），**禁止用哨兵对象**（会与合法 YAML 冲突）；改为抛专用 `PublishedContentUnavailableError`，仅在 `resolvePublishedDetailGrain` 内**窄 catch**，转 `unavailable()`，细化 reason（资产损坏/篡改/失配）经判别结果上浮——**不得**归入内部错误；② **未预期运行时异常**（`resolveProjectRoot`/`committedSourceMap`/`readPublishAuthority`/`loadServingGeneration` 的 I/O 失败等程序故障）：`captureDetailGrainView` 返回**独立判别结果类型** `{ ok: true, view } | { ok: false, reason: "not_proven" | "unavailable" | "internal_error", stage, causeSummary? }`（**禁止**在 `DetailGrainView` 上叠加 `status` 字段、**禁止**依赖真值判断——对象恒为 true，须由 TS 强制调用点改写）；`detailGrainViewIsCurrent` 同步升为三态（`current` / `stale` / `error`），4 个调用点（`detail-grain.ts` 2 处、`planLucyDetailQuery` 末尾复核、`mcp-proxy.ts` 执行期复核约 9284 行）全部覆盖，执行期复核的 `error` 同样走 `detail_grain_internal_error`；`planLucyDetailQuery` 统一转交 `detailPlanDenial(args, "detail_grain_internal_error")`（该函数仅有 try/finally 无 catch，不得 throw 上抛），并把 `stage`／`causeSummary`／完整性细化 reason 放入 prepared 返回值（如 `auditDetail`）；③ 世代失配/发布权未证明维持现行 fail-closed，但 `ok:false` 的 `stage` 须细分（`source_unresolved`／`proof_not_proven`／`generation_mismatch`／`admission_denied`／`view_stale`）**仅写审计**、不新增对外码，为 SC-05 现网归因提供证据。**对外信封（定稿）**：`detailPlanDenial` 的 `denyReason` 保持 `field_exposure_unavailable`（既有客户端零破坏），`detail_reason` 细分为 `detail_grain_internal_error`；`detail_reason` 联合类型（`LucyDetailGrainDenyReason`）扩展；`detailPlanDenial` 三元链显式列出新码（**不得落入默认的 `invalid_arguments` 分支**）；`hintForDetailGrainDenial` 补新码 hint；`detailFailureData` 中 `retryable: true`；`lucy_explain_query` 的 `detailPlanning.available=false` 经 `detailFailureData` 携带 `detail_reason`（**无** `answer_verifiability` 字段——该字段仅属 `lucy_query` 成功响应）。**审计落点（定稿，消除运行时死代码）**：`detail-grain.ts` **保持纯判定**，不导入任何审计／日志模块；`stage`、`causeSummary`、完整性细化 reason 由判别结果上浮至 `mcp-proxy.ts`，在规划期拒绝（约 9240 行）与执行期复核（约 9285 行）两处统一写入。`respondInvalidArguments`（约 6036 行）增加可选参数 `audit?: { reason: string; detail?: string }`——对外 JSON-RPC 信封 text／`denyReason` 仍用第一参数 `field_exposure_unavailable`；`errorDetail`、`auditMeta`、`recordMcpTraceForTool`、`trackRejection` 的 reason 改用 `audit.reason`（缺省回退第一参数）。当 `detail_reason === "detail_grain_internal_error"` 时 `audit.reason = "detail_grain_internal_error"`，登记入 `audit-trace-span.ts` 的 **`INTERNAL_ERROR_REASONS`**（约 171 行；映射约 214 行）使 `mapReasonCode` → `internal_error`——**禁止**只登记后仍把 `field_exposure_unavailable` 送入 audit（会命中 `ACL_EXTRA_REASONS` → `acl_denied`，永远走不到 INTERNAL）；完整性失败与世代失配的 audit reason 保持 `field_exposure_unavailable`（沿用 `acl_denied`），细化信息只放 `audit.detail`（脱敏、截断，不含路径／凭据），不新增分类码。`fieldDenied` 判定仍只对 `grain_not_exposed` 为 denied；internal_error 走 status `error`。 | 审计含异常类名、stage 与 cause 摘要；不泄露路径/凭据；带度量路径零变化；新码不得吞掉 ① 类 fail-closed 语义；`detail_grain_internal_error` 仅登记 `INTERNAL_ERROR_REASONS` 并有登记单测＋SC-03 audit 分类臂 |

## 4. 核心流程（伪代码）

```text
// D1 — reload 验证通过后的 ops-evidence 对齐（Spec 149 §8 受控修订；双路径）
// admin/mcp-runtime-reload.ts:
if (verification.state === "verified" && receipt.actualDigest):
  acknowledgeOpsEvidenceReload(receipt.actualDigest)   // 失败仅告警；禁止用 || requestedDigest 兜底
// ktx-mcp-reload.ts（主路径）:
if (verified && configuration != null):
  acknowledgeOpsEvidenceReload(configuration.digest)   // verifyLoaded 自定义（configuration==null）→ 不调用（已知边界）
// acknowledge 内部：writeStamp(digest)（非重读磁盘）
//                  + 仅当 digest === 当前磁盘摘要：清除 connectionWrite 的 inserted/expanded 标记
//                  + 保留 ensureMemory.readiness === "not_ready" 守卫（恢复需重启/重跑 ensure，非本条出口）
// readiness 恢复：stamp === digest && inspectOpsEvidenceBlock 非 inserted/conflict → current
// 拓扑：A2 仅同进程；跨进程只靠 A1 磁盘戳

// D2 — 完整性失败：专用错误类，窄 catch（不用哨兵返回值）；detail-grain.ts 纯判定、不写审计
function publishedYaml(view, logicalPath):
  result = readVerifiedCoveredBytes(...)
  if result.state not in {ok, absent}:
    throw new PublishedContentUnavailableError(result.state)    // 仅 resolvePublishedDetailGrain 内捕获
// resolvePublishedDetailGrain:
//   catch PublishedContentUnavailableError → return unavailable 语义 + 上浮细化 reason（资产损坏/篡改/失配）
//   catch 其他 → { ok:false, reason:"internal_error", stage, causeSummary }

// D2 — 独立判别结果类型（不用真值判断）
function captureDetailGrainView(conn, source):
  try: ...现行验证链，每个提前返回点带 stage...
  catch e:
    return { ok:false, reason:"internal_error", stage, causeSummary }   // 不上浮审计；由 mcp-proxy 落盘
  // 世代失配/proof 非 proven/admission 拒绝 → { ok:false, reason:"not_proven", stage }（stage 仅审计细分）
// detailGrainViewIsCurrent → "current" | "stale" | "error"

// planLucyDetailQuery 统一收敛（denyReason 恒 field_exposure_unavailable；auditDetail 上浮）
const r = await captureDetailGrainView(...)
if (!r.ok && r.reason == "internal_error") → detailPlanDenial(..., "detail_grain_internal_error") + auditDetail
if (!r.ok)                                 → detailPlanDenial(..., "definition_or_generation_unavailable") + auditDetail
// 末尾复核 / 执行期复核：error → detail_grain_internal_error；stale → definition_or_generation_unavailable
// mcp-proxy 规划期拒绝 / 执行期复核：
//   respondInvalidArguments("field_exposure_unavailable", hint, data,
//     audit: detail_reason=="detail_grain_internal_error"
//       ? { reason:"detail_grain_internal_error", detail: redact(stage+cause) }
//       : { reason:"field_exposure_unavailable", detail: redact(...) })
// INTERNAL_ERROR_REASONS += "detail_grain_internal_error" → mapReasonCode = internal_error
```

## 5. 验收标准（SC-01–SC-05）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 修改 ktx.yaml 触发 reload **验证通过**后，`lucy-ops` 连接查询不再返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`；readiness 单测覆盖五臂：「A1：摘要戳陈旧（无内存标记）→ acknowledge 后 current」「A2：内存 inserted/expanded 且 digest 匹配 → acknowledge 后 current」「digest ≠ 当前磁盘摘要 → 写戳但不清内存标记，仍 reload_required」「连接块缺失 → reload_required（现状保留）」「`ensureMemory.readiness === "not_ready"` 守卫不被 acknowledge 误清（保持 not_ready）」；**门禁臂**：`verification.state` 为 failed／unverified 或缺少 `actualDigest` 时**不得**写戳；`ktx-mcp-reload.ts` 在 `verified && configuration` 时写戳、自定义 `verifyLoaded`（configuration null）时不写戳；并同步修订断言「WebUI 只读」的既有用例（实施前 `rg` 列清单）。 | 单测＋Docker MCP 臂 |
| **SC-02** | reload 校验通过后立即再次编辑 ktx.yaml（未 reload）：磁盘摘要戳不得被错写为未生效摘要（使用 `receipt.actualDigest`）；下一次 reload 后对齐。 | 单测 |
| **SC-03** | 四臂：① 注入未预期运行时异常：mock `readPublishAuthority` 或 `loadServingGeneration` 抛 I/O 错误（含 `detailGrainViewIsCurrent` 内部路径，即 `captureDetailGrainView` 与执行期复核两处；`parseDocument` 打桩仅作辅助臂）：无度量明细对外 `denyReason=field_exposure_unavailable` 且 `detail_reason=detail_grain_internal_error`、`retryable=true`、带 hint，经 `planLucyDetailQuery` 收敛为拒绝信封（不产生未捕获异常）；② 注入发布内容完整性失败（篡改 proof `coveredFiles` 所指 blob 使 `readVerifiedCoveredBytes` 哈希失配）：`detail_reason=definition_or_generation_unavailable`（不得误判为 internal_error）；③ **审计分类臂**：internal_error 路径的 trace/audit 行 `decisionReason`／`mapReasonCode` 为 `internal_error`（**不得**为 `acl_denied`），`audit.detail` 含脱敏后的 stage／cause；完整性／世代失配路径仍为 `acl_denied`（`field_exposure_unavailable`）；`detail_grain_internal_error` 已登记 `INTERNAL_ERROR_REASONS`（登记单测）；④ `lucy_explain_query` 的 `detailPlanning.available=false` 经 `detailFailureData` 携带 `detail_reason`（不验 `answer_verifiability`）。 | 单测＋Docker |
| **SC-04** | 正常路径回归：世代失配 / 发布权未证明仍 fail-closed `field_exposure_unavailable`；带度量聚合行为零变化（证明方式：带度量路径不进入 `planLucyDetailQuery` 的 detail 分支——`hasNonEmptyLucyMeasures` 早返回——对其加断言「不调用 `captureDetailGrainView`」；并跑既有 `lucy_query` 带度量 vitest 全量，快照无差异）。 | 既有 vitest 全量＋新增回归用例 |
| **SC-05** | 现网复核（§2 硬前置）完成并归档 LUCY-017；复核结论决定原 D1/D2/D4 是否解冻另案：结论回写＝在 LUCY-017 与本 Spec Changelog 各记一行；若根因为 REQ-0225 既有状态失配 → 关闭冻结节并保持原 D1/D2/D4 冻结；若发现新的 reload/世代耦合证据 → 另立 REQ 提解冻评审，不在本条追加。D2 审计 `stage` 细分是 SC-05 的取证来源之一。 | 现场记录 |

## S5 收口留痕（2026-12-17，scoped）

- 隔离 Docker lean＋本地非沙箱单测复验已完成：SC-01（reload 后 `lucy-ops` 不再 `OPS_EVIDENCE_RUNTIME_NOT_READY`）、SC-03（内部异常透传 `detail_grain_internal_error`／trace span `internal_error`，完整性失配保持 `definition_or_generation_unavailable`／`acl_denied`，explain `detailPlanning` 透传）、SC-04（发布权未证明 fail-closed＋带度量零回归）通过；6 个目标测试文件 **106/106**、`schema-prefixed-field-reference.test.ts` 6/6、`tsc` exit 0。报告与证据见 [2026-12-17-req0235-docker 跑次](../qa/uat/suites/req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md)，逐项见 [S5 收口记录](../reviews/2026-12-17-req0235-s5-closure-record.md)。
- **SC-05 现网复核 NOT RUN**：本机无客户现网访问权限，不伪造、不豁免；LUCY-017 根因仍未定，原 §2 硬前置与 §6 冻结裁决历史不改写、不解除。本次 scoped S5 仅收口 D1/D2 功能合同，不主张现网根因闭合；待现网升级含 REQ-0225 版本后另案复核回写。
- Finding：SC-03 审计明细 `stage`/`cause` 被既有 REQ-0219 外部文本闸门替换为 `[external_text ...]`（`error_detail_replaced=1`），分类码与 trace span 正确；另案登记，不在本轮改业务代码。

## 6. 冻结裁决记录（原 v0.1 D1/D2/D4；评审否决，待 SC-05 解冻另案）

| 原裁决 | 否决理由（复核确认） |
|---|---|
| 原 D1/D2 reload 同步与自动提升 | reload 不触碰 semantic-layer/共享索引/serving-generation.json——同步对象不存在；且 `readPublishAuthority` 强校验 `serving.generationId === "gen-" + baseline.releaseId`（publish-authority.ts:576-579），不推进 baseline 直接提升会制造 `serving_generation_mismatch`；伪代码引用的 `baselineReleaseId` / `boundReleaseId` 字段不存在 |
| 原 D1 受控降级 | `admitToolsCallEntry` 对 `UPSTREAM_SEMANTIC_TOOLS` 一视同仁，STOP_ADMISSION 会连带拒绝带度量 `lucy_query` 与 `lucy_read_source`，与 D6「带度量零变化」矛盾 |
| 原 D4 健康端点 | `/api/health` 为免鉴权端点（auth/guard.ts:43）且受 P1-61 纯内存快路径契约约束；世代比对/恢复指令不满足该契约，且与 REQ-0225 既有 `publish-authority` 观测面分裂 |

## 7. 与 REQ-0225 的边界

| 面 | REQ-0225（已收口 S5） | REQ-0235（本条 v1.1） |
|---|---|---|
| 发布权威链判定/恢复 | 拥有（E9/E10、只读接口、手动 reindex） | 不触碰 |
| ops-evidence 就绪态 | 未覆盖 | 拥有（D1） |
| 明细内部错误透传 | 未覆盖 | 拥有（D2） |
| 现网根因复核 | 提供观测面（publish-authority 接口） | 消费其结论（SC-05 硬前置） |

## Changelog

| 版本 | 变更 |
|---|---|
| v1.2-s5 | 2026-12-17 隔离 Docker lean 复验（SC-01／SC-03／SC-04＋单测 106/106）判定 **PASS WITH FINDINGS**，按 scoped 路径收口 S5（仅 D1/D2 功能合同；SC-05 现网复核未执行、未豁免；原 D1/D2/D4 冻结维持；≠ 可上线；≠ 发布取证）；Finding 见[收口记录](../reviews/2026-12-17-req0235-s5-closure-record.md)。 |
| v1.2 | 2026-12-11 worktree 实现就绪补丁：`fix/req0235-semantic-generation-observability` 已 rebase 到 `lucy-v0.42`（`c925f3a7`），解决 `detail-fetch-source.ts`／`mcp-proxy.ts` 两处与主线 `format`／`failed()`／`lucy_doris_raw_detail` 的冲突；5 个测试文件 92/92 绿。阶段维持 S1：SC-05 现网复核与委托人开发授权未完成，禁止合并；目标列车候选 v0.42.0（顺延预留）。 |
| v1.1 | 2026-12-10 定稿补丁（源码复核）：P0 审计落点——`respondInvalidArguments` 增 `audit` 参数，`detail_grain_internal_error` 登记 `INTERNAL_ERROR_REASONS` 并经 audit.reason 送入 trace（消除 `field_exposure_unavailable`→`acl_denied` 死代码）；`detail-grain.ts` 纯判定、stage/cause 上浮至 mcp-proxy；P1 删 explain 的 `answer_verifiability` 误写；D1 锁死 `verification.state==="verified"` 与双路径（`mcp-runtime-reload`＋`ktx-mcp-reload`），自定义 `verifyLoaded` 为已知边界；补 ensureMemory 同进程拓扑前提；SC-01 门禁臂、SC-03 审计分类臂。同日委托人裁定：目标列车 **v0.45.0**（同列车非核心跟踪）；**定稿但不启动开发**（开发授权未发）。同日委托人补充裁定：目标列车自 v0.45.0 改挂 **v0.41.0**（同列车非核心跟踪，随 0.41 一并收口；仍定稿但不启动开发）。 |
| v1.0 | 2026-12-10 终稿（委托人明示授权定稿）：吸收三轮架构审阅——`detailGrainViewIsCurrent` 三态化并覆盖 4 个调用点；`publishedYaml` 改专用错误类窄 catch（去哨兵）；独立判别结果类型替代真值判断；对外信封定稿（denyReason 不变、`detail_reason` 细分、retryable）；审计 stage 细分与 reason 登记；D1 区分 A1/A2 两条锁死路径，acknowledge 加「actualDigest＝磁盘摘要」条件，补并发/`not_ready` 恢复/旧用例同步说明；SC-01 五臂、SC-03 注入改 I/O 层、SC-04 补证明方式、SC-05 补回写机制。开发授权仍未发。 |
| v0.3-draft | 2026-12-10 二轮评审收敛：D2 异常三分（完整性失败归 fail-closed、仅未预期运行时异常透传、判别联合返回替代 throw 上抛）；`planLucyDetailQuery` 收敛路径与 hint/retryable/explain 约定补齐；D1 修正表述矛盾、改专用 acknowledge 方法（保留 not_ready 守卫）、声明 Spec 149 §8 受控修订；SC-01 加 not_ready 守卫臂；SC-03 改双臂注入。 |
| v0.2-draft | 2026-12-10 Cursor 对抗评审后重做：撤回 E11 根因假设；冻结原 D1/D2/D4（否决理由入档）；收敛为 D1（ops-evidence 就绪态）＋D2（内部错误透传）两个小范围修正；SC-05 设现网复核硬前置。原 v0.1 三件套删除，本版另立文件名。 |
| v0.1-draft | 2026-12-09 初稿（已废弃，见上方冻结记录）。 |
