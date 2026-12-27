# 阶梯 2 MCP 套件 S2 对抗性评审记录（REQ-0252／REQ-0200／REQ-0205）

- **评审日期**：2026-12-19
- **评审对象**：`v0.44.0` 阶梯 2 MCP 三件套（当前均为 `S1` / UAT `NOT RUN`）
  - `REQ-0252`：`docs/specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md`（`v0.5-draft`）
  - `REQ-0200`：`docs/specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md`（`v0.4-draft`）
  - `REQ-0205`：`docs/specs/lucy-20261212-mcp-contract-profile-validation-spec.md`（`v0.4-draft`）
- **目标阶段**：`S2`（终稿确权，达到交付开发标准）
- **代码与文档基线**：分支 `docs/v044-t1-t2-spec-hardening` @ `5a8ee8f8`（`VERSION` 为 `0.43.0`，未触碰 `REQ-0212`／`REQ-0286`）
- **本轮结论**：**CONDITIONAL BLOCK（暂不放行 `S2`，维持 `S1`／UAT `NOT RUN`）**
- **问题统计**：**3 项 P0 阻塞项、5 项 P1 必改项、3 项 P2 建议项**

> **治理边界声明**：本评审仅做只读源码核验与文档审查，产出评审记录。未修改任何运行时代码、Spec／Plan／UAT 文档、台账或 `VERSION`，亦未提交或晋级任何阶段状态。

---

## 1. 评审范围与核验基线

### 1.1 审查文档清单
- `docs/specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md`（`v0.5-draft`，280 行）
- `docs/specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md`（`v0.4-draft`，153 行）
- `docs/specs/lucy-20261212-mcp-contract-profile-validation-spec.md`（`v0.4-draft`，168 行）
- `docs/releases/v0.44.0-scope.md`

### 1.2 核验运行时代码与配置清单
- `webui/server/proxy/mcp-proxy.ts`（`841-858`、`684/691/711/718/13014/13021`、`7521-7537`、`8476-8510`、`9420-9455`）
- `webui/server/observability.ts`（`195-245`）
- `webui/server/proxy/request-client-meta.ts`（`115-128`）
- `webui/server/proxy/acl.ts`（`160-172`、`4434-4445`）
- `webui/server/admin/mcp-tools.ts`（`15-52`）
- `webui/config/codename-freeze-baseline.json`
- `scripts/gates/lint-codename-freeze.mjs`

**核心判断**：三份 Spec 的架构方向（单一注册表、鉴权前置、双 Profile 独立校验、`ADJ-004`/`ADJ-005`）整体自洽，但逐行对照运行时源码与跨 Spec 契约后，存在 **3 项直接影响实现口径与验收真伪的 P0 阻塞项**，以及 **5 项应在 S2 冻结前补齐的 P1 缺口**。无需推翻重设计，完成一轮精准文档修订即可进入 S2 确权。

---

## 2. P0 阻塞项（必须修订闭合后方可进入 S2）

### P0-1：`REQ-0252` §2.2 规范工具数量自相矛盾，且对 `REQ-0264`／`REQ-0175` 的引用已滞后
- **文档证据**：
  - `REQ-0252` §1 与修订记录（`v0.4-draft`）均写作「**23 个**高内聚规范工具／`35→23`」。
  - 逐项清点 `REQ-0252` §2.2 表格实际列出的规范工具名：
    - Data 域：`data_catalog_list`、`data_schema_get`、`data_query_run`、`data_detail_fetch`、`data_query_explain`、`data_template_run`、`data_session_continue`、`data_session_begin`（条件暴露）、`metric_search`、`metric_get`（9 默认 + 1 条件）
    - Context 域：`wiki_search`、`wiki_get`、`skill_search`、`skill_get`（4 个）
    - Governance 域：`gov_semantic_validate`、`gov_connection_tables_apply`、`gov_source_semantic_apply`、`gov_concept_get`、`gov_concept_scan`、`gov_concept_binding_apply`（6 个）
    - Observe 域：`obs_status_get`、`obs_inventory_list`、`obs_wiki_inventory_list`、`obs_diagnose_run`（4 个）
    - **合计：23 个默认规范工具 + 1 个条件暴露工具 `data_session_begin` = 24 个**（若将 `metric_*` 拆出不计或按是否内联开题计，口头数字与表内行数不一致）。
  - `REQ-0252` §2.2 正文仍写「若 `0.43` 并行轨 `REQ-0264`／`REQ-0175` 已合入主干」，但 `docs/releases/v0.44.0-scope.md` 已于 2026-12-17 将两者迁至 `v0.44.0`，且 `REQ-0264` 已于 2026-12-19 在本分支确权至 **S2 / v1.0**。
- **后果**：`REQ-0205` 编写精确集 gold manifest 时会因「23 vs 24」产生歧义，且无法确定 `REQ-0264` 的 `gov_schema_manifest_apply`／`gov_source_semantic_get` 是否纳入本版 `canonical` 计数。
- **修复要求**：在 `REQ-0252` §1／§2.2 明确写出精确口径（如「基线 23 个默认规范工具；若 `data_session_begin` 未完全内联则为 24 个；`REQ-0264` 的 2 个新 `gov_*` 工具合入后另行递增」），并更新 `REQ-0264`（`v0.44.0` S2 v1.0）／`REQ-0175`（`v0.44.0` S0）的现状描述。

### P0-2：`REQ-0205` §4.5 将 `observability.ts` 的 `target` 遥测字段与 MCP `serverInfo.name` 混为一谈
- **代码证据**：
  - `webui/server/observability.ts:201`：`const targetIdentityGatePassed = target === "lucy-mcp-proxy";`
  - `webui/server/observability.ts:236`：`if (!targetIdentityGatePassed) gateErrors.push('target must be "lucy-mcp-proxy"');`
  - 源码校验的是 Hermes 基准报告 JSON 中的 `target` 字段（非 MCP 握手响应中的 `serverInfo.name`）。
- **文档冲突**：`REQ-0205` §1 与 §4.5 声称 `webui/server/observability.ts` 消费 `serverInfo.name`，并要求 `current-v*` 在此处断言 `serverInfo.name === "semantic-mcp-gateway"`，而历史 reader 保留 `"lucy-mcp-proxy"`。
- **后果**：若按字面实现，开发者无法判断该改 `target` 字段还是新增 `serverInfoName` 门禁字段，极易误改导致既有 R1 Hermes 门禁报告与 `observability.ts` 校验全面报错。
- **修复要求**：在 `REQ-0205` §1、§4.5 与 SC-08 中显式区分两个独立字段：
  1. MCP 握手身份：`serverInfo.name`（`Step B` 后 `canonical` 返回 `"semantic-mcp-gateway"`）；
  2. R1 Hermes 报告字段：`target`（`observability.ts:201` 当前硬编码 `"lucy-mcp-proxy"`），明确本条是保留 `target` 历史兼容性并新增独立 `serverInfoName` 断言，还是同步定义 `target` 迁移版本规则与历史 reader 兼容策略。

### P0-3：`REQ-0252` §3.1 未冻结 `X-MCP-Tool-Profile` 在会话中途重传或冲突时的语义
- **文档证据**：`REQ-0252` §3.1 规定「`X-MCP-Tool-Profile: legacy`（大小写不敏感；非法值 fail-closed 返回 400）」以及「会话生命周期内 profile 恒定，绝不在 `listChanged: false` 会话中途静默切名」。
- **跨 Spec 缺口**：
  - 未明确该 Header 仅在 `initialize` 时解析生效，还是每次 `/mcp` 请求都做合法性校验。
  - 若客户端在 `initialize` 时以默认 `canonical` 建立会话 `S1`，后续携带 `mcp-session-id: S1` 的 `tools/list` 或 `tools/call` 请求却带上 `X-MCP-Tool-Profile: legacy`（或反之），网关应忽略该头沿用会话绑定值，还是 fail-closed 返回 `400`/`409`？
  - 未明确非法头值 `INVALID_TOOL_PROFILE_HEADER` 400 的 HTTP／JSON-RPC 响应信封结构，导致 `REQ-0205` 与 `REQ-0284` SC-08 无法写出唯一断言。
- **修复要求**：在 `REQ-0252` §3.1 与核心流程伪代码中冻结 3 条规则：（1）每次请求均校验 Header 值合法性（非法即 HTTP 400 + 稳定错误码 `INVALID_TOOL_PROFILE_HEADER`）；（2）Profile 绑定仅在 `initialize` 发生；（3）携带已存在 `mcp-session-id` 且 Header 显式指定了与会话绑定值不同的 profile 时，明确选择 **fail-closed 拒绝（如 400/409 `TOOL_PROFILE_MISMATCH`）** 或 **显式忽略并记告警**，二选一冻结。

---

## 3. P1 必改项（需在 S2 定稿前补齐）

### P1-1：`mcp-proxy.ts` 实证 `REQ-0200` 缺陷现行有效，但聚合只读探针缺少降级 fail-closed 护栏
- **代码证据**：
  - `webui/server/proxy/mcp-proxy.ts:8478`：`validateLucyToolArgs(toolName, toolArgs)` 当前执行在 `webui/server/proxy/mcp-proxy.ts:9440`（`await aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs)`）之前，完全证实 `REQ-0200` 所描述的缺陷在当前分支依然存活。
- **缺口**：`REQ-0200` D2 与 `REQ-0252` §2.2 规定 `obs_status_get`／`obs_inventory_list` 在空参调用时仅返回已授 sections 并标注 `ungranted_omitted`。但未明确当身份虽然有某工具名通道、但 `allow.ops` 权威快照处于**不可读／降级态**或**有效已授 section 集合为空**时，必须 **fail-closed 返回权威不可用或 `ops_not_granted`**，绝不能返回 `{}` + `ungranted_omitted`（避免误导为“查询成功但无数据”）。
- **修复要求**：在 `REQ-0200` D2 与 `REQ-0252` §4 伪代码中补齐 `if effectiveSections is empty -> deny(ops_not_granted)` 及策略不可读时 fail-closed 的显式断言。

### P1-2：`REQ-0252` §3.3 遗漏 `mcp-proxy.ts` 中的多处 `lucy-mcp-proxy` 与 `lucy_proxy` 写死点
- **代码证据**：
  - `webui/server/proxy/mcp-proxy.ts:850`：上游握手 `clientInfo: { name: "lucy-mcp-proxy", version: UPSTREAM_HANDSHAKE_CLIENT_VERSION }`
  - `webui/server/proxy/mcp-proxy.ts:7531`：`localInitializePayload` 降级握手 `serverInfo: { name: "lucy-mcp-proxy", version: "local-fallback" }`
  - `webui/server/proxy/mcp-proxy.ts:684,691,711,718,13014,13021`：6 处诊断记录直接写死 `originLayer: "lucy_proxy"`（含 line `13014` 的 `drain_abort`）
  - `webui/server/proxy/request-client-meta.ts:120`：`const LUCY_SELF_NAMES = new Set(["lucy", "lucy-mcp-proxy"]);`
- **修复要求**：在 `REQ-0252` §3.3（或配对 Plan）显式列出上述 4 组变更点，确保 `localInitializePayload` 降级路径与 `drain_abort` 等诊断路径不漏网，同时在 `REQ-0252` 中明确上游握手 `clientInfo.name` 是否随 Step B 一并改为 `"semantic-mcp-gateway"` 还是暂留兼容。

### P1-3：`REQ-0205` §4.5 引用的 `codename-freeze-baseline.json` 缺少 `legacy` 专属基线字段方案
- **代码与配置证据**：
  - `webui/config/codename-freeze-baseline.json` 当前仅含 5 个顶层字段：`listedTools`（27 项）、`callOnlyAliases`（2 项：`lucy_metric_read`、`lucy_metric_search`）、`headers`（34 项）、`protocolKeys`（2 项）、`uriSchemes`（1 项：`lucy-skill`）。
  - `scripts/gates/lint-codename-freeze.mjs`（受控排除仅限该脚本自身与基线 JSON）当前并无 `legacyListedTools` 字段。
- **文档冲突**：`REQ-0205` §4.5 要求 Step B 切换默认 `tools/list` 到 `canonical` 时，`listedTools` 单调清零，并将兼容 `lucy_*` 移至 `callOnlyAliases`「及 `legacy` profile 专属冻结清单」。但未定义该专属清单是否新增 JSON 字段、如何避免破坏现有单调递减 lint 校验。
- **修复要求**：在 `REQ-0205` §4.5 明确基线 JSON schema 演进方式（保持 `listedTools` 单调清零、不放宽 lint，新增字段或独立 `legacy` baseline 文件的变更归属 `REQ-0252` Step B 或 `REQ-0205`）。

### P1-4：`REQ-0205` D1 未明确 `r1-frozen-v1`（`legacy` profile）下的 `serverInfo.name` 期望值
- **文档冲突**：`REQ-0205` D1 要求 `r1-frozen-v1` 显式携带 `X-MCP-Tool-Profile: legacy` 握手；`REQ-0252` §3 伪代码 `onInitialize` 则无条件返回 `serverInfo: { name: "semantic-mcp-gateway", version }`。但 `REQ-0205` D1 未明确 `r1-frozen-v1` 应断言 `"semantic-mcp-gateway"` 还是 `"lucy-mcp-proxy"`。
- **修复要求**：在 `REQ-0205` D1 明确写出 `r1-frozen-v1` 在 `v0.44.0` 运行态下对 `serverInfo.name` 的唯一期望值（建议随 `REQ-0252` 伪代码统一为 `"semantic-mcp-gateway"`，仅旧版本历史证据 reader 保留 `"lucy-mcp-proxy"`）。

### P1-5：`admin/mcp-tools.ts` 与 `acl.ts` 现状核验（补充 `REQ-0252` 实施面精确锚点）
- **代码证据**：
  - `webui/server/admin/mcp-tools.ts:15-48` 当前硬编码 24 项常规／封禁工具（lines 15-38，含 6 个 `AbsoluteDeny` 与 `sl_validate`）+ 8 项 `lucy_ops_*`（lines 40-47）= 32 项，确实漏登 `lucy_fetch_detail`、`metric_search`、`metric_get` 与全部 7 个探针工具。
  - `webui/server/proxy/acl.ts:162-169` 的 `ABSOLUTE_DENY_TOOLS` 精确为 6 项，与 `REQ-0252` §2.2 完全一致。
  - `webui/server/proxy/acl.ts:4438` 确认 `lucy_fetch_detail` 可见性由 `frozenDetailConfigured() && listed.includes("lucy_query") && !policy.denyTools.has("lucy_fetch_detail")` 派生，与 `REQ-0252` §2.2 契约一致。
- **修复要求**：无需修改设计方向，建议在 `REQ-0252` 配对 Plan 中明确将 `admin/mcp-tools.ts` lines 15-48 的静态数组完全替换为从 `ToolRegistry` 派生，并保持与 `REQ-0264`（已 S2 v1.0）的新工具注册不产生两套清单。

---

## 4. P2 建议项（建议随下次修订一并清理）

1. **P2-1（三波合入顺序显式互引）**：`docs/releases/v0.44.0-scope.md` 已明确三波串行顺序（第一波 `REQ-0200` + `REQ-0205` → 第二波 `REQ-0252` Step A → 第三波 `REQ-0252` Step B）。建议在三份 Spec 的头部或「闭口层级」中同步写明该顺序依赖，防止下游 `REQ-0264`（已 S2 v1.0）误解 `X-MCP-Tool-Profile: legacy` 已经可用。
2. **P2-2（控制键别名冲突 `reason_param` 命名规则泛化）**：`REQ-0252` §4.1 当前仅举例 `invalid_arguments:<tool>:order_by_conflict`。建议给出通用格式（`invalid_arguments:<tool>:<canonical_param>_conflict`），覆盖 `connection_id`、`name_kind`、`resume_token`、`template_id`、`route_id`、`continue_token`、`concept_id`、`request_id`、`time_window` 等全部白名单键。
3. **P2-3（`INVALID_TOOL_PROFILE_HEADER` 响应体例化）**：在 `REQ-0252` §3.1 补一个极简 JSON 错误响应示例，方便 `REQ-0205` 与 `REQ-0284` SC-08 直接复用精确断言。

---

## 5. 用户画像评审五问（`user-personas.md`）

1. **主要受益人是谁？** P1（问数方：无感升级至精简高内聚工具面、批量读表减少 RTT）与 P3（运维方：统一注册表与错误层去代号、鉴权前置不再误导排障）。
2. **是否以牺牲 P1 问数体验为代价？** 否。最小主能力准入 + 历史规程映射桥 + `tools/call` 别名双轨直接保护存量问数方；但须关闭 **P0-1**（23 vs 24 计数）和 **P0-3**（会话中途换头）避免实现期意外拒绝。
3. **运维／可观测面（P3）是否同步升级？** 方向正确，但受 **P0-2**（`observability.ts` 的 `target` vs `serverInfo.name` 错配）和 **P1-2**（`mcp-proxy.ts` 漏列 6 处 `lucy_proxy` 与降级握手）影响，补齐前门禁与诊断无法完全闭环。
4. **权限与多租户边界是否清晰？** 清晰且实证有效：`mcp-proxy.ts:8478` vs `9440` 确认了 `REQ-0200` 缺陷现行存在；补齐 **P1-1**（聚合只读探针空已授集／降级态 fail-closed）即可封闭最后边界。
5. **验收口径能否独立打假？** 尚需补齐 **P0-1**（exact tool count）、**P0-2**（`target` vs `serverInfo.name`）、**P1-3**（冻名基线 JSON 扩展方案）与 **P1-4**（`r1-frozen-v1` 的 `serverInfo.name` 期望），否则 `REQ-0205` 的金标 manifest 无法无歧义冻结。

---

## 6. S2 准出清单与下一步

- **最终裁决**：**CONDITIONAL BLOCK** — 维持 `REQ-0252`、`REQ-0200`、`REQ-0205` 为 **`S1`**、UAT 为 **`NOT RUN`**。
- **进入 S2 的最小修订集**：
  1. 关闭 **P0-1 / P0-2 / P0-3**（`REQ-0252` 修正工具计数与 `REQ-0264`/`0175` 版本现状、冻结 `X-MCP-Tool-Profile` 中途语义；`REQ-0205` 拆分 `target` 与 `serverInfo.name`）。
  2. 补齐 **P1-1 ~ P1-4**（聚合探针空集 fail-closed、`mcp-proxy.ts` 全部写死点、`codename-freeze-baseline.json` 迁移字段、`r1-frozen-v1` `serverInfo.name` 断言）。
  3. 同步清理 **P2-1 ~ P2-3**，随后执行文档门禁复检并提交用户审批 `S2` 确权。
