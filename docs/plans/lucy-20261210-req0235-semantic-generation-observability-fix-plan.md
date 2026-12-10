# REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划（草案）／**v0.3-draft** |
| 日期 / 功能编号 | 2026-12-10／**REQ-0235**（P1 事故修复建议；不入既有核心分母） |
| 状态 | S1｜v0.3-draft 草案（**未授权**；与 Spec v0.3 同步二轮评审收敛） |
| 授权边界 | **未获开发授权**。开工前置未满足前不得动运行代码 |
| 验收 | Spec `SC-01`–`SC-05` |
| 关联 | [Spec](../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) · [需求正文](../backlog/entries/REQ-0235-semantic-generation-observability-fix.md) · 坚果云取证报告（`20-现场故障与取证/20261209-本地MCP执行层field_exposure多轮复现/20261209-现场取证-现网执行层reload与serving世代失配.md`） · [REQ-0225](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) |

## 目标

消除 ops-evidence 就绪态的内存态锁死与摘要竞态（D1）；让无度量明细世代校验的真实内部异常以稳定机器码透传（D2）；现网根因复核完成前冻结一切 serving 世代写入路径变更。

## 开工前置（硬门禁，缺一不可）

1. 委托人裁定 REQ-0235 范围（限 D1/D2 小修正）并明示开发授权。
2. Spec v0.3 终稿确权。
3. UAT 套件目录建立并登记 INDEX。
4. **现网复核完成（对应 SC-05）**：升级至含 REQ-0225 的版本 → `GET /api/semantic-assets/publish-authority` 记录结论 → 重放 ktx.yaml 变更 reload → 分层探测结果归档 LUCY-017。复核未完成前，本 Plan 的 Task 1/2 **不得开工**（除非委托人明示豁免前置 #4、仅授权 D1/D2 独立推进）；原 v0.1 的 D1/D2/D4（reload 同步/提升/健康端点）维持冻结。

## 实施步骤（草案；未开工）

### Task 1：ops-evidence 就绪态修复（D1）— 映射 `SC-01`／`SC-02`

- 文件：reload 消费路径（`webui/server/ktx-mcp-reload.ts` / `admin/mcp-runtime-reload.ts` 挂载点，实施时定位）＋ `webui/server/ops-evidence/readiness.ts`（新增 `acknowledgeOpsEvidenceReload(receipt.actualDigest)`：写戳用 receipt 摘要＋清除 `ensureMemory.connectionWrite` 待重载标记＋保留 `not_ready` 守卫）。
- 单测：digest 匹配＋连接块已在 ktx.yaml → `current`；连接块缺失 → `reload_required`；`conflict` 回归不变；未生效摘要不得写入；`not_ready` 守卫不被 acknowledge 误清。

### Task 2：明细内部错误透传（D2）— 映射 `SC-03`／`SC-04`

- 文件：`webui/server/proxy/detail-grain.ts`（`publishedYaml` 完整性失败改结构化不可用返回；`captureDetailGrainView`/`resolvePublishedDetailGrain` 未预期异常改判别联合返回 `{ status: "internal_error", causeSummary }`）＋ `webui/server/proxy/mcp-proxy.ts`（`planLucyDetailQuery` 收敛 internal_error 分支；`detailPlanDenial`/`hintForDetailGrainDenial` 补新码；`detailFailureData` retryable；`lucy_explain_query` detailPlanning 约定）＋ 审计埋点。
- 单测：运行时异常注入（parseDocument 打桩 throw）→ `detail_grain_internal_error` 且经 planLucyDetailQuery 收敛为带 hint 拒绝信封（无未捕获异常）；blob 哈希失配 → 仍 fail-closed `field_exposure_unavailable`（不误判 internal）；世代失配 / proof 非 proven → 现行 fail-closed 不变；带度量路径回归零变化。

### Task 3：现网复核（SC-05）— 独立于 Task 1/2，可先行

按开工前置 #4 执行并归档；结论决定冻结裁决是否解冻另案。

## 验收

SC-01–SC-05 全部通过；定向 vitest 全绿；`lint:spec-docs` 无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件实测 PASS 为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| ensureMemory 判定修正改变既有 reload_required 语义 | SC-01 三臂覆盖（含 not_ready 守卫臂）；连接块缺失臂保留现状 |
| 内部错误透传误吞 fail-closed 语义 | D2 明确两码边界；SC-04 回归 |
| 现网复核滞后导致套件长期停 S1 | Task 3 独立先行；如委托人明示豁免前置 #4，可仅授权 D1/D2 独立推进收口（文档明确其不依赖复核结论） |

## 浏览器验证

不适用：本条无用户可见 WebUI 表面变更；修正均为运行时内部判定与机器码细分。
