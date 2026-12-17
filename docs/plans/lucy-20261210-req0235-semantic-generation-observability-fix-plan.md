# REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.1（定稿补丁）** |
| 日期 / 功能编号 | 2026-12-12／**REQ-0235**（P1 事故修复；不入既有核心分母；目标列车 **v0.42.0**） |
| 状态 | S5｜scoped：D1/D2 功能合同已收口（2026-12-17；测试台 PASS WITH FINDINGS；SC-05 现网复核 NOT RUN 未豁免；原 D1/D2/D4 冻结维持；≠ 可上线；≠ 发布取证；与 Spec v1.2 同步） |
| 授权边界 | 2026-12-12 委托人已批准合入 `lucy-v0.42` 尽快测试 |
| 验收 | Spec `SC-01`–`SC-05` |
| 关联 | [Spec](../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) · [需求正文](../backlog/entries/REQ-0235-semantic-generation-observability-fix.md) · 坚果云取证报告（`20-现场故障与取证/20261209-本地MCP执行层field_exposure多轮复现/20261209-现场取证-现网执行层reload与serving世代失配.md`） · [REQ-0225](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) |

## 目标

消除 ops-evidence 就绪态的内存态锁死与摘要竞态（D1）；让无度量明细世代校验的真实内部异常以稳定机器码透传（D2）；现网根因复核完成前冻结一切 serving 世代写入路径变更。

## 开工前置（硬门禁，缺一不可）

1. 委托人明示开发授权（当前：**未发**；目标列车已裁定为 v0.41.0，定稿但不启动开发）。
2. Spec v1.1 定稿补丁就绪（v1.0 终稿确权仍有效；≠ 开发授权）。
3. UAT 套件目录建立并登记 INDEX。
4. **现网复核完成（对应 SC-05）**：升级至含 REQ-0225 的版本 → `GET /api/semantic-assets/publish-authority` 记录结论 → 重放 ktx.yaml 变更 reload → 分层探测结果归档 LUCY-017。复核未完成前，本 Plan 的 Task 1/2 **不得开工**（除非委托人明示豁免前置 #4、仅授权 D1/D2 独立推进）；原 v0.1 的 D1/D2/D4（reload 同步/提升/健康端点）维持冻结。

## 实施步骤（未开工）

### Task 1：ops-evidence 就绪态修复（D1）— 映射 `SC-01`／`SC-02`

- 文件：
  - `webui/server/ops-evidence/readiness.ts`：新增 `acknowledgeOpsEvidenceReload(digest)`（写戳用入参摘要、非重读磁盘；仅当 digest＝当前磁盘摘要才清 `ensureMemory.connectionWrite`；保留 `not_ready` 守卫；改写头注释）。
  - `webui/server/admin/mcp-runtime-reload.ts`（约 921–1018 行）：**仅当** `verification.state === "verified" && Boolean(receipt.actualDigest)` 时调用（禁止 `|| requestedDigest` 兜底）；先核实 reload 已串行。
  - `webui/server/ktx-mcp-reload.ts`（ktx.yaml 写入后主路径）：**仅当** `verified === true && configuration != null` 时以 `configuration.digest` 调用；自定义 `verifyLoaded`（`configuration === null`）时不调用——已知边界，注释写明。
  - `ops-evidence/cli.ts` 注释同步。
- 单测（SC-01 五臂＋门禁臂＋SC-02）：A1 戳陈旧 → `current`；A2 内存标记＋digest 匹配 → `current`；digest≠磁盘摘要 → 写戳不清标记；连接块缺失 → `reload_required`；`conflict` 回归不变；`not_ready` 不被误清；failed／unverified／缺 actualDigest 不写戳；`ktx-mcp-reload` verified+configuration 写戳、verifyLoaded 自定义不写戳；实施前 `rg` 列出并修订断言「WebUI 只读」的 `ops-evidence-*.test.ts` 用例。

### Task 2：明细内部错误透传（D2）— 映射 `SC-03`／`SC-04`

- 文件：
  - `webui/server/proxy/detail-grain.ts`（纯判定，**不**导入审计模块）：`publishedYaml` 完整性失败抛 `PublishedContentUnavailableError`、`resolvePublishedDetailGrain` 窄 catch；`captureDetailGrainView` 返回 `{ok, view|reason, stage, causeSummary?}` 判别结果；`detailGrainViewIsCurrent` 三态；4 个调用点全改。
  - `webui/server/proxy/mcp-proxy.ts`：`planLucyDetailQuery` 收敛并把 `auditDetail` 上浮；`LucyDetailGrainDenyReason` 扩展；`detailPlanDenial` 三元链显式列新码、denyReason 保持 `field_exposure_unavailable`；`hintForDetailGrainDenial`；`detailFailureData` retryable；`lucy_explain_query` 仅验 `detailPlanning`（**无** `answer_verifiability`）；执行期复核约 9284 行；`respondInvalidArguments`（约 6036 行）增可选 `audit?: { reason; detail? }`——信封用第一参数，`errorDetail`／`auditMeta`／`recordMcpTraceForTool`／`trackRejection` 用 `audit.reason`；规划期拒绝（约 9240）与执行期复核（约 9285）两处传入。
  - `webui/server/proxy/audit-trace-span.ts`：仅向 **`INTERNAL_ERROR_REASONS`**（约 171 行；映射约 214 行）登记 `detail_grain_internal_error`。
- 单测（SC-03 四臂／SC-04）：mock `readPublishAuthority`／`loadServingGeneration` 抛 I/O 错 → `detail_reason=detail_grain_internal_error`（含执行期复核臂、explain `detailPlanning` 臂，无未捕获异常）；blob 哈希失配 → `definition_or_generation_unavailable`（不误判）；**审计分类臂**：internal_error → `mapReasonCode=internal_error`（非 `acl_denied`）；完整性／世代失配仍 `acl_denied`；`INTERNAL_ERROR_REASONS` 登记单测；带度量路径不调用 `captureDetailGrainView` 的断言＋既有全量回归。

### Task 3：现网复核（SC-05）— 独立于 Task 1/2，可先行

按开工前置 #4 执行并归档；结论决定冻结裁决是否解冻另案。

## 验收

SC-01–SC-05 全部通过；定向 vitest 全绿；`lint:spec-docs` 无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件实测 PASS 为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| ensureMemory 判定修正改变既有 reload_required 语义 | SC-01 五臂覆盖（含 not_ready 守卫臂与 digest≠磁盘臂）；连接块缺失臂保留现状 |
| A2 跨进程无效 | Spec D1 拓扑前提：A2 仅同进程；跨进程（独立 CLI／拆分）只靠 A1 磁盘戳兜底；风险登记本行 |
| unverified／failed reload 误写戳 | Spec D1 门禁：`verification.state==="verified"`；SC-01 门禁臂 |
| 内部错误透传误吞 fail-closed 语义 | D2 明确两码边界；SC-04 回归 |
| 审计仍记为 acl_denied（死代码） | `respondInvalidArguments` 的 `audit.reason`；SC-03 审计分类臂 |
| 现网复核滞后导致套件长期停 S1 | Task 3 独立先行；如委托人明示豁免前置 #4，可仅授权 D1/D2 独立推进收口（文档明确其不依赖复核结论） |

## 浏览器验证

不适用：本条无用户可见 WebUI 表面变更；修正均为运行时内部判定与机器码细分。

## S5 收口留痕（2026-12-17）

前期开工前置 #3（套件建立与 INDEX 登记）已由 [UAT-SUITE-REQ0235-OPS-EVIDENCE-DETAIL-OBSERVABILITY](../qa/uat/suites/req0235-ops-evidence-detail-observability/suite.md) 补齐；Task 1／2 的 Docker lean 复验与 [2026-12-17-req0235-docker 跑次](../qa/uat/suites/req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md) 完成，判定 **PASS WITH FINDINGS**，按 scoped 路径将 REQ-0235 推进为 S5（仅 D1/D2 功能合同，不含 SC-05 现网复核；原 D1/D2/D4 冻结维持）。Finding 与未验证范围见 [S5 收口记录](../reviews/2026-12-17-req0235-s5-closure-record.md)。
