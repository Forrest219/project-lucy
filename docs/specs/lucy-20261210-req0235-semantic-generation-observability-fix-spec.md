# REQ-0235：语义执行世代观测与 ops-evidence 就绪态修复 Spec（评审收敛版）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 Spec |
| 文档类型 / 版本 | 产品功能合同（小范围修正：ops-evidence 就绪态 / 明细内部错误透传）／**v0.3-draft** |
| 日期 / 目标版本 | 2026-12-10／待委托人裁定 |
| 功能编号 / 优先级 | **REQ-0235**／建议 **P1**（事故修复；不入既有核心分母） |
| 阶段 | S1 |
| 状态 | S1｜v0.3-draft（v0.2 后二轮评审收敛：修正 D2 异常分类错配与调用链缺口、D1 表述矛盾与受控修订声明、Plan 文件路径；**未授权**；**禁止升 S2 直至现网复核完成，除非委托人明示豁免前置 #4、仅授权 D1/D2 独立推进**） |
| 需求来源 | 现网取证（10.69.95.109，产品 0.40.0 / git 29b418375 / KTX 0.16.0）：坚果云取证目录 `20-现场故障与取证/20261209-本地MCP执行层field_exposure多轮复现/20261209-现场取证-现网执行层reload与serving世代失配.md` 与 `20261209-本地MCP执行层field_exposure多轮复现.md`；台账 LUCY-017 |
| 评审记录 | Cursor 对抗评审一轮（2026-12-10）：「建议退回重做」，P0×3／P1×3 复核全成立；Cursor 对抗评审二轮（2026-12-10）：针对 v0.2 的 4 项契约/调用链缺陷，复核全成立，本版逐条落实 |
| 关联合同 | [REQ-0225 发布权威可观测与恢复](lucy-20261209-publish-authority-observability-and-recovery-spec.md)（互补边界见 §7） |
| 需求正文 | [REQ-0235](../backlog/entries/REQ-0235-semantic-generation-observability-fix.md) |
| 配套 Plan | [lucy-20261210-req0235-semantic-generation-observability-fix-plan.md](../plans/lucy-20261210-req0235-semantic-generation-observability-fix-plan.md)（v0.3-draft） |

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
| 现象 A | 现网 reload 消费新 ktx.yaml（digest e4e7852c…）后，`lucy-ops` 连接至今返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`；`readOpsEvidenceReadiness` 的 `writeNeedsReload` 分支被进程内存态 `ensureMemory.connectionWrite`（inserted/expanded）锁死，仅刷磁盘摘要戳无法解除；`writeOpsEvidenceDigestStamp` 重读磁盘而非使用 reload 校验通过的 `receipt.actualDigest`，存在把未生效摘要错写为已就绪的竞态 |
| 现象 B | 无度量明细世代校验链路存在**双层静默吞错**：`detail-grain.ts` `captureDetailGrainView` 的 `catch { return null }` 与 `resolvePublishedDetailGrain` 的 `catch { return unavailable() }`。异常需三分：① 发布内容完整性失败（`publishedYaml` 对 `readVerifiedCoveredBytes` 非 ok/absent 的 throw）属受控 fail-closed（资产损坏/篡改），不得改判内部错误；② 未预期运行时异常（YAML 解析器意外抛错等程序故障）应透传 `detail_grain_internal_error`；③ 世代失配/发布权未证明维持现行 fail-closed。现状三者对外均不可区分 |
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
| **D1 ops-evidence 就绪态修复** | reload 成功消费新 ktx.yaml digest 后：① 以 reload 校验通过的 `receipt.actualDigest`（非重读磁盘）对齐 `.lucy-seed/ops-evidence-ktx-digest`；② 新增专用就绪确认方法（如 `acknowledgeOpsEvidenceReload()`）——仅清除进程内存态 `ensureMemory.connectionWrite` 的 inserted/expanded 待重载标记，使 `writeNeedsReload` 不再以陈旧内存态阻断；**显式保留** `ensureMemory.readiness === "not_ready"`（镜像失败）守卫不被误清；③ 消除语义：digest 已匹配且磁盘连接块一致（`inspectOpsEvidenceBlock` 非 inserted/conflict）时，readiness 回到 `current`。entrypoint 路径行为不变。 | `conflict` 与 `not_ready` 守卫语义不变；写戳失败仅告警不阻断 reload；本项是对 Spec 149 §8「摘要戳仅 entrypoint 写、WebUI 侧只读」的**受控修订**（WebUI reload 消费路径获得写戳与确认权），须在实现注释与单测中显式登记修订依据 |
| **D2 明细异常三分与透传** | 校验链路异常按语义三分：① **发布内容完整性失败**（`publishedYaml` 中 `readVerifiedCoveredBytes` 非 ok/absent）改为显式结构化不可用返回，fail-closed 走 `definition_or_generation_unavailable` 并在审计记细化 reason（资产损坏/篡改）——**不得**归入内部错误；② **未预期运行时异常**（YAML 解析器意外抛错、`resolveProjectRoot`/`committedSourceMap` 等程序故障）以**显式判别联合返回**（如 `{ status: "internal_error", causeSummary }`）而非 throw 上抛，并由 `planLucyDetailQuery` 统一转交 `detailPlanDenial(args, "detail_grain_internal_error")`（该函数现仅有 try/finally 无 catch，直接 throw 会绕过信封成为未捕获异常）；③ 世代失配/发布权未证明维持现行 fail-closed。配套：`hintForDetailGrainDenial` 补新码 hint；`detailFailureData` 明确 retryable 语义；`lucy_explain_query` 的 `detailPlanning` 返回约定同步。 | 审计含异常类名与 cause 摘要；不泄露路径/凭据；带度量路径零变化；新码不得吞掉 ① 类 fail-closed 语义 |

## 4. 核心流程（伪代码）

```text
// D1 — reload 消费后的 ops-evidence 对齐（Spec 149 §8 受控修订）
after ktxReloadVerified(receipt):
  acknowledgeOpsEvidenceReload(receipt.actualDigest)   // 失败仅告警
  // 内部：writeStamp(receipt.actualDigest)（非重读磁盘）
  //      + 清除 ensureMemory.connectionWrite 的 inserted/expanded 待重载标记
  //      + 保留 ensureMemory.readiness === "not_ready" 守卫
  // readiness 恢复：stamp === digest && inspectOpsEvidenceBlock 非 inserted/conflict → current

// D2 — publishedYaml 完整性失败改结构化（不再 throw）
function publishedYaml(view, logicalPath):
  result = readVerifiedCoveredBytes(...)
  if result.state not in {ok, absent}:
    audit("publish_content_unavailable", reason=result.state)   // 细化 reason：损坏/篡改/失配
    return { status: "unavailable" }                            // 走 definition_or_generation_unavailable

// D2 — 未预期运行时异常：显式判别联合返回（不 throw 上抛）
function captureDetailGrainView(conn, source):
  try: ...现行验证链...
  catch UnexpectedRuntimeError as e:
    audit("detail_grain_internal_error", cause=e.class, summary=e.causeSummary)
    return { status: "internal_error", causeSummary }
  // 完整性失败 → { status: "unavailable" }；世代失配 / proof 非 proven → null

// planLucyDetailQuery 统一收敛
const view = await captureDetailGrainView(...)
if (view == null)            → detailPlanDenial(args, "definition_or_generation_unavailable")
if (view.status == "internal_error")
                             → detailPlanDenial(args, "detail_grain_internal_error")
if (view.status == "unavailable")
                             → detailPlanDenial(args, "definition_or_generation_unavailable")
// detailPlanDenial / hintForDetailGrainDenial / detailFailureData(retryable) / lucy_explain_query detailPlanning 同步补齐
```

## 5. 验收标准（SC-01–SC-05）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 修改 ktx.yaml 触发 reload 成功后，`lucy-ops` 连接查询不再返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`；readiness 单测覆盖三臂：「digest 匹配＋连接块已在 ktx.yaml → current」「连接块缺失 → reload_required（现状保留）」「`ensureMemory.readiness === "not_ready"` 守卫不被 acknowledge 误清（保持 not_ready）」。 | 单测＋Docker MCP 臂 |
| **SC-02** | reload 校验通过后立即再次编辑 ktx.yaml（未 reload）：磁盘摘要戳不得被错写为未生效摘要（使用 `receipt.actualDigest`）；下一次 reload 后对齐。 | 单测 |
| **SC-03** | 两臂：① 注入未预期运行时异常（如对 `parseDocument` 打桩令其意外 throw）：无度量明细返回 `detail_grain_internal_error`（非 `field_exposure_unavailable`），经 `planLucyDetailQuery` 收敛为带 hint 的拒绝信封（不产生未捕获异常），审计含 cause 摘要；② 注入发布内容完整性失败（篡改 proof `coveredFiles` 所指 blob 内容使 `readVerifiedCoveredBytes` 哈希失配）：仍 fail-closed 为 `field_exposure_unavailable`（不得误判为 internal_error），审计含细化 reason。 | 单测＋Docker |
| **SC-04** | 正常路径回归：世代失配 / 发布权未证明仍 fail-closed `field_exposure_unavailable`；带度量聚合行为零变化。 | 既有 vitest 全量＋新增回归用例 |
| **SC-05** | 现网复核（§2 硬前置）完成并归档 LUCY-017；复核结论决定原 D1/D2/D4 是否解冻另案。 | 现场记录 |

## 6. 冻结裁决记录（原 v0.1 D1/D2/D4；评审否决，待 SC-05 解冻另案）

| 原裁决 | 否决理由（复核确认） |
|---|---|
| 原 D1/D2 reload 同步与自动提升 | reload 不触碰 semantic-layer/共享索引/serving-generation.json——同步对象不存在；且 `readPublishAuthority` 强校验 `serving.generationId === "gen-" + baseline.releaseId`（publish-authority.ts:576-579），不推进 baseline 直接提升会制造 `serving_generation_mismatch`；伪代码引用的 `baselineReleaseId` / `boundReleaseId` 字段不存在 |
| 原 D1 受控降级 | `admitToolsCallEntry` 对 `UPSTREAM_SEMANTIC_TOOLS` 一视同仁，STOP_ADMISSION 会连带拒绝带度量 `lucy_query` 与 `lucy_read_source`，与 D6「带度量零变化」矛盾 |
| 原 D4 健康端点 | `/api/health` 为免鉴权端点（auth/guard.ts:43）且受 P1-61 纯内存快路径契约约束；世代比对/恢复指令不满足该契约，且与 REQ-0225 既有 `publish-authority` 观测面分裂 |

## 7. 与 REQ-0225 的边界

| 面 | REQ-0225（已收口 S5） | REQ-0235（本条 v0.3） |
|---|---|---|
| 发布权威链判定/恢复 | 拥有（E9/E10、只读接口、手动 reindex） | 不触碰 |
| ops-evidence 就绪态 | 未覆盖 | 拥有（D1） |
| 明细内部错误透传 | 未覆盖 | 拥有（D2） |
| 现网根因复核 | 提供观测面（publish-authority 接口） | 消费其结论（SC-05 硬前置） |

## Changelog

| 版本 | 变更 |
|---|---|
| v0.3-draft | 2026-12-10 二轮评审收敛：D2 异常三分（完整性失败归 fail-closed、仅未预期运行时异常透传、判别联合返回替代 throw 上抛）；`planLucyDetailQuery` 收敛路径与 hint/retryable/explain 约定补齐；D1 修正表述矛盾、改专用 acknowledge 方法（保留 not_ready 守卫）、声明 Spec 149 §8 受控修订；SC-01 加 not_ready 守卫臂；SC-03 改双臂注入。 |
| v0.2-draft | 2026-12-10 Cursor 对抗评审后重做：撤回 E11 根因假设；冻结原 D1/D2/D4（否决理由入档）；收敛为 D1（ops-evidence 就绪态）＋D2（内部错误透传）两个小范围修正；SC-05 设现网复核硬前置。原 v0.1 三件套删除，本版另立文件名。 |
| v0.1-draft | 2026-12-09 初稿（已废弃，见上方冻结记录）。 |
