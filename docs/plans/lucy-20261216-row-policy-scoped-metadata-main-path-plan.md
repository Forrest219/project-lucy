# 行权限受限源只读元数据主路径打通与拒绝文案修正 实施计划（Plan）

| 字段 | 值 |
|---|---|
| 文档类型 / 版本 | 实施计划（Plan）｜v1.0 |
| 日期 | 2026-12-16 |
| 稳定 ID | `REQ-0278` |
| 关联 Spec | [行权限受限源只读元数据主路径打通与拒绝文案修正 Spec](../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)（v1.0） |
| 目标版本 | `v0.43.0`（核心能力／发版阻断项） |
| 状态 | S5｜功能合同已收口（2026-12-17，分支 `feat/req-0278-row-policy-scoped-metadata` @ `d56fbf48`，隔离 Docker `lean` 纯 MCP UAT **PASS**，[2026-12-17 跑次](../qa/uat/suites/row-policy-scoped-metadata/runs/2026-12-17-req0278-lean-docker/report.md)：`RSM-R0`、`RSM-01`–`RSM-09` 与 `mip local` 局部对照全 PASS；≠ 可上线；≠ 发布取证）。 |
| 授权边界 | 已获委托人显式开发授权；运行代码改动仅在独立开发 worktree（`feat/req-0278-row-policy-scoped-metadata`）实施，不触碰主工作区。 |
| 架构对齐 | MCP §1.6 · MCP §4.3 · AUTH-02 · AUTH-04 |
| 验收 | Spec §7 `SC-01`–`SC-09` · [UAT-SUITE-ROW-POLICY-SCOPED-METADATA](../qa/uat/suites/row-policy-scoped-metadata/suite.md)（**PASS**）· `mip local` 局部对照（PASS） |

---

## 1. 目标

按 [Spec v1.0](../specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md) 落实 `REQ-0278`，在严格保持行权限受限身份（`FinalRows ≠ TRUE`，含角色 `row_policy` 与 Agent `constraints`）**零业务行旁路**的前提下，打通受限源只读元数据发现主路径并修正错误拒绝文案与下一步引导：

1. **ACL 门禁收口（Spec §4.1）**：将 `ROW_POLICY_UNWRAPPED_TOOLS`（`acl.ts`，现行 L5654–5659）精确收窄为 `new Set(["entity_details", "sl_validate"])`，放行受限身份调用 `lucy_read_source`（并显式标记 `rowPolicyScopedReadSource = true` 进入 §4.2 投影）与 `lucy_freshness`（仅走本地 `metadata_only`，零 DB 访问）；保持 `lucy_query`（`validateProtectedLucyQueryArgs`、多源拒绝、非空 `buildForcedFiltersPayload` 与 `forced_filters` 强制注入）与 `lucy_explain_query` 既有约束不变。
2. **只读元数据递归类型白名单投影（Spec §4.2）**：在 KTX 下行 `trimDiscoveryPayload` 出口（`mcp-proxy.ts`，现行 L6674–6710，仅允许 `sl_read_source`、零 `sl_query`）与 Hive 分流出口（`hive/proxy-hook.ts` `resolveAndMaybeServeHiveTool` L118–125 → `hive/production-context.ts` `readAuthorizedSource` L101–119 + `mcp-proxy.ts` Hive 分流 `trimDiscoveryPayload` L4902–4940；`jdbcInvokeCount === 0`、零业务行 SQL，且禁止缺 `readAuthorizedSource` 时落入 `compiledSqlForCall`）统一落地 `projectScopedReadSourcePayload`，覆盖多载体一致性校验（`content[].text` 与 `structuredContent` 投影后深相等，由单一规范对象重建；Hive 单载体 `content[].text` 同步投影）、四步固定顺序投影、A/B/C 三类字段约束（含 Hive 原生键 `physicalTable`/`partitionStatus`/`partitionKeys`/`jdbcInvokeCount === 0`、`queryGuard.requiredFilterColumns` 命中隐藏列沿用治理 fail-closed、`overlayPath` 覆盖 `schemaPath` 的本地 YAML 绑定、`ktx.yaml` 的 `readQueryGuardDocument + resolveForSource` 绑定 `recommendedWindowHint`、`queryGuard.mode ∈ ["off","warn","require"]`）以及未知引擎/篡改/禁键 `fail-closed`（`isError: true`, `reason: "scoped_metadata_projection_failed"`，并在 `inquiry-feedback.ts` 与 `mcp-proxy.ts` `hiveCategory` 登记为 `governance`）。
3. **四类拒绝码与 `InquiryFeedback` 冻结（Spec §4.3）**：冻结 `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`、`invalid_arguments:lucy_query:filters_string_forbidden_on_scoped`、`row_policy_query_shape_forbidden`、`row_policy_requires_wrapped_tool` 对应的 `InquiryFeedback` 真实字段（`category`、`userMessage`、`impact`、`userAction`），消除同源替代工具误导与 `retry_same_request`，并保持 ACL 拒绝 `data.nextTools`（camelCase）与 `scope_intersection_empty.next_tools`（snake_case）字段契约一致。
4. **`next_tools` / `data.nextTools` 门禁过滤（Spec §4.4）**：按本地可判定四重门禁（`allow.tools`、`connectionId + sourceName` 能力匹配、字段暴露快照健康/非 `field_exposure_unavailable`、语义源存在且启用）过滤 `scope_intersection_empty.next_tools` 与 ACL 拒绝 `data.nextTools`，空集合降级为联系管理员/修复配置提示。
5. **契约与测试同步（Spec §3 / §6 / SC-08）**：同步修订 3 份历史契约/术语文档并更新 5 套既有行权限测试/脚本及 `REQ-0259` 反馈测试。

本需求为**纯 MCP / 后端契约变更**，不涉及 WebUI 页面或导航 IA 改动，默认无需浏览器验收臂。

---

## 2. 开工前置

在获得显式开发授权并启动代码改动前，必须逐项完成以下前置门禁：

1. **Plan 与测试台交叉审阅**：完成本 Plan 及 `UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 套件的跨模型对抗审阅（Codex CLI），并闭合全部阻断与中危意见。
2. **显式开发授权**：由委托人在对话中明确批准进入代码实现阶段；未获授权前严禁修改任何运行代码或历史契约正文。
3. **干净隔离分支**：从最新 `origin/main` 创建独立 worktree 与特性分支（如 `feat/req-0278-row-policy-scoped-metadata`），严禁在主工作区或文档分支直接混入运行代码。
4. **基线核验**：先跑通 5 套既有行权限测试/脚本基线及 `REQ-0259` 反馈测试，确认基线状态与当前失败/预期行为。
5. **MIP 分级复核**：2026-12-17 经实际 `git diff` 核验 `row_access: all` 未命中路径零改动，委托人确认按 `docs/governance/DEVELOPMENT.md`「同文件的局部分支」规则降档为 **`mip local`（局部对照）**，以同环境命中 vs 未命中 MCP 计时对照 PASS 收口功能合同。

---

## 3. 实施顺序

按最小风险与契约优先顺序分 6 步推进，每步均可独立单测验证：

### 步骤 1：基线锁定与负例夹具准备
- 在 `webui/server/__tests__/` 建立 `REQ-0278` 专用单测夹具，覆盖：
  - 受限角色（`region = East`）、`Role: all` + Agent `constraints`（`region = East`）、全量放行（`row_access: all`）三类身份；
  - KTX 与 Hive 合成语义源（含 `overlayPath` 覆盖 `schemaPath` 的 YAML、`ktx.yaml` 中 `queryGuard.mode = "require"` + `recommendedWindowHint` + 可见 `requiredFilterColumns` 正控与含隐藏列 `requiredFilterColumns` 负控、Hive `readAuthorizedSource` 原生 `physicalTable`/`partitionStatus`/`partitionKeys` 及 `toCompilerSources` 产出的 `enum_values`）；
  - 哨兵注入载荷（`rows`/`data`/`preview_rows`/`sample_rows`/`records`/`result_rows`、`sample_values`/`enum_values`/`min`/`max`/`histogram`、`jdbcInvokeCount > 0`、Hive 缺失 `readAuthorizedSource`、Class A 类型破坏与 Class A 合法类型伪造值覆写、Class B 非法枚举/非法标识符正则、Class C 文案篡改、`content[].text` 与 `structuredContent` 双载体不一致、`field_exposure_unavailable`）；
  - `next_tools` / `data.nextTools` 6 组门禁组合夹具。

### 步骤 2：`acl.ts` 门禁收窄与受限只读标记（Spec §4.1）
- 修改 `webui/server/proxy/acl.ts`（符号 `ROW_POLICY_UNWRAPPED_TOOLS`，现行 L5654–5659；`authorizeAndRewrite` 行策略分支，现行 L6120–6140）：
  - 将 `ROW_POLICY_UNWRAPPED_TOOLS` 精确收窄为 `new Set(["entity_details", "sl_validate"])`，保留 `authorizeAndRewrite` 中 `ROW_POLICY_UNWRAPPED_TOOLS.has(toolName)`（现行 L6121）纵深防御校验（真实受限身份先命中前置 `unscoped_metadata_requires_full_inventory`）。
  - 放行 `lucy_read_source` 并向下游显式传递 `rowPolicyScopedReadSource = true`；放行 `lucy_freshness`（强制 `metadata_only`）。
  - 回归确认 `lucy_query`（`validateProtectedLucyQueryArgs`、多源拒绝、非空 `buildForcedFiltersPayload`、`forced_filters` 强制注入）与 `lucy_explain_query` 逻辑零松动。

### 步骤 3：`projectScopedReadSourcePayload` 递归类型白名单投影（Spec §4.2）
- 在 `webui/server/proxy/field-exposure.ts` / `field-exposure-discovery.ts` 实现 `projectScopedReadSourcePayload`：
  - **多载体校验**：解析 `content[].text` 与 `structuredContent`（Hive 分流路径若仅含单载体 `content[].text` 则对单载体执行同等校验与重建），分别投影并校验深相等（任一不可解析、非文本块或不一致即 `fail-closed`），再由单一规范投影对象重建载体。
  - **固定四步执行**：
    1. 递归扫描全深度禁键（`rows`, `data`, `preview_rows`, `sample_rows`, `records`, `result_rows`, `jdbcInvokeCount > 0` 或非数字）→ 命中即 `fail-closed`；
    2. 全量 Schema 与类型校验（含 Class A 覆写前校验；标量位出现嵌套对象/数组即 `fail-closed`）；
    3. 剥离未知键与采样/统计键（`sample_values`, `samples`, `example_values`, `examples`, `enum`, `enum_values`, `distinct_values`, `top_values`, `value_distribution`, `min`, `max`, `min_value`, `max_value`, `histogram`）；
    4. Class A 本地权威覆写（`connectionId`, `schema`, `source`, `sourceName`, `table`, `physical_table`, `physicalTable`, `dialect`, `ok`, `jdbcInvokeCount: 0`, `freshness`, `_meta.lucy`）；Class B 精确枚举/正则校验（`semantics ∈ ["semantic_source","read_source","source_metadata"]`、`partitionStatus ∈ ["partitioned","unpartitioned","unknown"]`、`partitionKeys[{ name, position, type }]`、`queryGuard.mode ∈ ["off","warn","require"]` 对齐 `query-guard.ts:15`、标识符/类型正则、布尔值及隐藏列剥离；**`queryGuard.requiredFilterColumns` 命中隐藏列时沿用既有治理 `fail-closed`，禁止静默剥离后放行**）；Class C 本地权威源绑定（`description`, `label`, `measures[].sql|expr`, `segments[].name|description|label|sql|expr` 绑定本地语义 YAML 且 `overlayPath` 优先于 `schemaPath`；`recommendedWindowHint` 绑定 `ktx.yaml` 的 `readQueryGuardDocument + resolveForSource`；篡改/不匹配即 `fail-closed`；引用隐藏列则剥离该项）。
  - 统一投影 `fail-closed` 返回结构：`isError: true`, `reason: "scoped_metadata_projection_failed"`（`field_exposure_unavailable` 保持既有治理拒绝码）。

### 步骤 4：KTX / Hive 双出口接线、4 类拒绝文案与 `next_tools` 过滤（Spec §4.2–§4.4）
- **双出口接线（`mcp-proxy.ts` + `hive/proxy-hook.ts` + `hive/production-context.ts`）**：
  - KTX 下行 `trimDiscoveryPayload` 出口（`mcp-proxy.ts`，现行 L6674–6710）：当 `rowPolicyScopedReadSource === true` 时，仅允许 `sl_read_source`（断言 `sl_query === 0`），即使 `fullInventory` 为真仍先执行 `trimDiscoveryPayload` 再执行 `projectScopedReadSourcePayload`。
  - Hive 分流出口（`hive/proxy-hook.ts` `resolveAndMaybeServeHiveTool` L118–125 → `hive/production-context.ts` `readAuthorizedSource` L101–119 + `mcp-proxy.ts` Hive 分流 `trimDiscoveryPayload` L4902–4940）：
    - 当 `tool === "lucy_read_source"` 且 `context.readAuthorizedSource` 缺失时，直接 `fail-closed`，禁止落入 `compiledSqlForCall`；
    - 断言 `jdbcInvokeCount === 0`（零业务行 SQL），在 `trimDiscoveryPayload` 后经过同一 `projectScopedReadSourcePayload`，再交由 `jsonRpcToolResult` 封装；保留合法的 `physicalTable`、`partitionStatus`、`partitionKeys` 与 `jdbcInvokeCount: 0`，剥离 `toCompilerSources` 可能带出的 `enum_values` 等禁用键。
  - 未知或未证实只读性的引擎路径直接 `fail-closed`。
  - 将 `scoped_metadata_projection_failed` 同步登记到 `mcp-proxy.ts` `hiveCategory`（现行 L4945–4951）与 `inquiry-feedback.ts`（现行 L251 附近），归类 `category: "governance"`，禁止退化为 `"unknown"` 或输出 `retry_same_request`。
  - `lucy_freshness`（`mcp-proxy.ts` 本地 `mtime` 路径）：确认仅读本地 YAML `mtime`，返回 `mode: "metadata_only"` 与 `physicalDataUpdatedAt: null`，零上游与零 DB 查询。
- **4 类拒绝码与 `InquiryFeedback`（`mcp-proxy.ts` 拒绝渲染与 `denialCategory` 现行 L8903、`inquiry-feedback.ts` `InquiryFeedback` L51–59）**：
  - 按 Spec §4.3 冻结映射表更新 4 类拒绝码的 `data.reason`、`feedback.category`（`"input"` / `"authorization"`）、`feedback.userMessage`、`feedback.impact`、`feedback.userAction` 与审计 `decision_reason`，移除全部同源替代工具误导与 `retry_same_request`；第 4 类 ACL 拒绝附带过滤后的 `data.nextTools`（camelCase）。
- **`next_tools` / `data.nextTools` 门禁过滤（`question-experience.ts:2171-2179` & `mcp-proxy.ts` ACL 拒绝构造）**：
  - 实现本地四重门禁过滤逻辑并复用至 `scope_intersection_empty.next_tools`（snake_case）与 ACL denial `data.nextTools`（camelCase）；过滤后为空数组时降级为联系管理员/修复配置提示。

### 步骤 5：既有测试/脚本与历史契约同步（Spec §3 / §6 / SC-08）
- 更新并通过 5 套既有行权限测试/脚本及 `REQ-0259` 反馈测试：
  1. `webui/server/__tests__/row-policy-ac-p1.test.ts`
  2. `webui/server/__tests__/agent-constraints-ac-p15.test.ts`
  3. `webui/server/__tests__/ac-security-eval.test.ts`
  4. `webui/tests/real-e2e/row-policy-v025.spec.ts`
  5. `webui/scripts/row-policy-automatic-enforcement.mts`
  6. `REQ-0259` 对应 `inquiry-feedback` 单测
- 同步修订 3 份历史契约与术语文档：
  1. `webui/docs/99-access-control-p1-row-policy-spec.md`（L75, L229–236, L240–250, L321–326）
  2. `webui/docs/100-access-control-p15-agent-constraints-spec.md`（L74, L300–310）
  3. `webui/docs/00-product-terminology-standard.md`（L274：`row_policy_requires_wrapped_tool` 描述）

### 步骤 6：隔离环境 `lean` UAT、`mip local` 局部对照与收口交付
- 在单机隔离 Docker compose 演示栈（`lean` 级夹具，收尾 `docker compose down --remove-orphans` 保留命名卷）执行 `UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 全量用例（`RSM-R0` + `RSM-01`–`RSM-09`），留存结构化证据。
- 执行 `mip local` 同环境命中 vs 未命中 MCP 计时对照（核验实际 `git diff` 未命中路径零改动），确认 `PASS`。
- 同步更新 `docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`、`docs/releases/v0.43.0-scope.md` 与 Spec/Plan 状态，跑通 `npm run lint:spec-suite` 与目标单测/E2E，提交 PR 等待评审合并。

---

## 4. 验收

- **Day-0 优先与无回归护栏**：优先执行 `RSM-R0`（`row_access: all` 全量身份零回归 + 5 套既有行权限测试/脚本）与 `SC-01`（受限身份 `lucy_catalog → lucy_read_source → lucy_query` 主路径闭环）。
- **夹具分级与执行环境**：采用 `lean` 级夹具（`docs/qa/uat/scale-baseline.md` §0），在单机隔离 Docker compose 演示栈 + 合成 KTX/Hive 语义源运行；**纯 MCP 协议级验收**，无 WebUI 变更，默认无需浏览器验收臂。
- **验收映射**：[UAT-SUITE-ROW-POLICY-SCOPED-METADATA](../qa/uat/suites/row-policy-scoped-metadata/suite.md) 的 `RSM-01`–`RSM-09` 与 Spec §7 `SC-01`–`SC-09` 一一对应，附加 `RSM-R0` 回归基线（已全量 **PASS**）。
- **MIP 门禁**：`mip local` 局部对照已实跑 **PASS**（`git diff` 核验 `row_access: all` 未命中路径零改动，同环境命中 vs 未命中 MCP 计时对照通过；完整系统级 `UAT-MIP` 归属发版验证）。

---

## 5. 风险与回退

| 风险 | 影响 | 缓解与硬门禁 |
|---|---|---|
| KTX 或 Hive 任一出口漏接 `projectScopedReadSourcePayload` 或绕过 `trimDiscoveryPayload` | 隐藏列、采样值或业务行泄露 | 在双出口与未知引擎分支强制 `fail-closed`；单测 + UAT `RSM-04` 注入哨兵键与 `jdbcInvokeCount > 0` 强制断言拦截。 |
| `content[].text` 与 `structuredContent` 仅投影单载体 | 另一载体透传未过滤字段或篡改文案 | 固定双载体独立投影 + 深相等断言 + 单一规范对象重建；`RSM-04` 专门验证双载体不一致时 `fail-closed`。 |
| `overlayPath` 与 `schemaPath` 优先级或 `ktx.yaml` 生效配置解析偏差 | Class C 绑定误报或漏检 | 复用既有本地语义解析与 `readQueryGuardDocument + resolveForSource`，`RSM-04` 覆盖 `overlayPath` 覆盖与 `queryGuard.mode = "require"`。 |
| 拒绝文案改动破坏 `REQ-0259` 或既有 5 套行权限测试 | 审计字段或前端反馈解析回归 | 严格使用 `InquiryFeedback` 真实字段（无 `feedback.action`），步骤 5 全量同步并跑通 5 套既有测试/脚本与 `REQ-0259` 单测。 |
| `row_access: all` 误受受限投影影响 | 全量管理员元数据退化 | 仅当 `rowPolicyScopedReadSource === true` 触发 §4.2 投影；`RSM-R0` 与 `RSM-09` 验证 `row_access: all` 零回归。 |

- **回退方案**：本实现集中于 `acl.ts`、`field-exposure*.ts`、`mcp-proxy.ts`、`hive/proxy-hook.ts`、`hive/production-context.ts`、`inquiry-feedback.ts`、`question-experience.ts` 与测试/文档，无数据库 Schema 不可逆迁移；若线上或预发出现阻断回归，可直接 `git revert` 实现 PR 整体回退至 `ROW_POLICY_UNWRAPPED_TOOLS` 原集合，恢复成本低且无持久化脏数据。

---

## 6. 完成定义

仅当以下条目**全部**满足并留存可核验命令输出/日志证据时，方可判定 `REQ-0278` 开发与验收完成：

1. Plan 与 `UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 已通过跨模型交叉审阅并获显式开发授权。
2. Spec §4.1–§4.4 代码实现完成，5 套既有行权限测试/脚本 + `REQ-0259` 反馈测试 + 新增 `REQ-0278` 单测全部通过。
3. 3 份历史契约与术语文档（`99-access-control-p1-row-policy-spec.md`、`100-access-control-p15-agent-constraints-spec.md`、`00-product-terminology-standard.md`）已同步修订。
4. `UAT-SUITE-ROW-POLICY-SCOPED-METADATA`（`RSM-R0` + `RSM-01`–`RSM-09`）在隔离 Docker `lean` 环境实跑全量 `PASS` 并回写 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md`。
5. `mip local` 局部对照 `PASS`（经实际 `git diff` 核验 `row_access: all` 零改动＋同环境命中 vs 未命中 MCP 计时对照通过）。
6. `npm run lint:spec-suite` 与 CI 必需门禁全部绿灯。

---

## 7. 本版修订

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| v1.0（S5 收口） | 2026-12-17 | 委托人确认按 `DEVELOPMENT.md`「同文件的局部分支」降档为 `mip local`（局部对照），同环境隔离 Docker 命中 vs 未命中 MCP 计时实跑全 PASS，全量 10 项用例（`RSM-R0`、`RSM-01`–`RSM-09`）已通过，推进至 `S5｜功能合同已收口`（≠ 可上线；≠ 发布取证）。 |
| v1.0（补正） | 2026-12-17 | 闭合套件交叉审阅发现（B1/B2/M1–M3/N1）：对齐 Hive `lucy_read_source` 真实入口（`hive/proxy-hook.ts:118` + `hive/production-context.ts:101`）与原生允许键、禁止缺 `readAuthorizedSource` 时落入 SQL 编译分支；对齐 `queryGuard.requiredFilterColumns` 命中隐藏列沿用治理 fail-closed；补齐 `scoped_metadata_projection_failed -> governance` 反馈映射、Class A 覆写/Class B 负控夹具、ACL `data.nextTools` 与 `scope_intersection_empty.next_tools` 区分及符号名优先锚点。 |
| v1.0 | 2026-12-16 | 初稿：对齐 Spec v1.0（`SC-01`–`SC-09`、§4.1–§4.4、3 份历史契约同步、5 套既有测试/脚本同步、纯 MCP `lean` UAT 与受影响场景 MIP 验收），建立配对测试台 `UAT-SUITE-ROW-POLICY-SCOPED-METADATA`。 |
