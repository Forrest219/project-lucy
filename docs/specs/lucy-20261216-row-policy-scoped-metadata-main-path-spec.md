# 行权限受限源只读元数据主路径打通与拒绝文案修正 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 行权限受限源只读元数据主路径打通与拒绝文案修正 Spec |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 本次优化计划版本 | v0.43.0（核心能力／发版阻断项） |
| 撰写日期 | 2026-12-16 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §1.6 · MCP §4.3 · AUTH-02 · AUTH-04 |
| 基于材料 | [对照实验报告](../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)；[REQ-0247 取证报告](../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)；[xuhan 校对清单](../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)；[Spec 99 行权限](../../webui/docs/99-access-control-p1-row-policy-spec.md)；[Spec 100 Agent 约束](../../webui/docs/100-access-control-p15-agent-constraints-spec.md)；[REQ-0259 失败解释](lucy-20261212-inquiry-failure-feedback-spec.md)；Codex CLI R1/R2 审阅（`inbox/req-0278-codex-review-r1.md`、`inbox/req-0278-codex-review-r2.md`） |
| 适用范围 | MCP Proxy 权限裁决（`acl.ts`）、`lucy_read_source` / `lucy_freshness` 只读元数据递归白名单安全投影（KTX 常规分支与 Hive 分流分支）、拒绝文案与 `REQ-0259` `InquiryFeedback` 投影、`next_tools` 可达性过滤；纯 MCP／Docker |
| 输出位置 | `docs/specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-17，分支 `feat/req-0278-row-policy-scoped-metadata` @ `d56fbf48`，隔离 Docker `lean` 纯 MCP UAT **PASS**，[2026-12-17 跑次](../qa/uat/suites/row-policy-scoped-metadata/runs/2026-12-17-req0278-lean-docker/report.md)：`RSM-R0`、`RSM-01`–`RSM-09` 与 `mip local` 局部对照全 PASS；≠ 可上线；≠ 发布取证）。 |
| 关联需求 | [REQ-0278](../backlog/entries/REQ-0278-row-policy-scoped-metadata-main-path.md) |
| 关联范围单 | [v0.43.0 发版范围单](../releases/v0.43.0-scope.md) |
| 关联 Plan | [行权限受限源只读元数据主路径打通与拒绝文案修正 Plan](../plans/lucy-20261216-row-policy-scoped-metadata-main-path-plan.md)（v1.0） |
| 关联姊妹条目 | [REQ-0247](../backlog/entries/REQ-0247-ktx-probe-column-compiler-leak-fix.md) · [REQ-0279](../backlog/entries/REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md) · [REQ-0280](../backlog/entries/REQ-0280-admin-row-policy-runtime-verification-and-view-consistency.md) |
| 测试台 | [UAT-SUITE-ROW-POLICY-SCOPED-METADATA](../qa/uat/suites/row-policy-scoped-metadata/suite.md)（**PASS**；纯 MCP／lean；`mip local` 局部对照） |

---

## 闭口层级

- 层级：功能合同
- 本条承诺：对 `row_access: scoped`（含 Role `row_policy` 与 Agent `constraints` 合成 `FinalRows ≠ TRUE`）的数据来源，**具备相应连接、来源与工具授权且通过其他安全门禁的合法受限身份**（含纯 MCP），可通过 `lucy_read_source` 与 `lucy_freshness` 读取经**递归类型化白名单多载体安全投影**后的只读元数据（零业务行查询、全载体重建一致、未知或异常载荷 fail-closed），打通 `lucy_catalog` → `lucy_read_source` → `lucy_query` 主路径；维持 `entity_details` / `sl_validate` 等未包装工具按既有前置全库门禁与纵深行策略防线强拒；统一修正 4 个受保护源拒绝码的文案与 `REQ-0259` `InquiryFeedback`（`category` + `userAction`），并按可判定门禁集合过滤推荐工具。**本条功能合同收口不表示可上线。**
- 本条出口：SC-01 至 SC-09 定向单测 ＋ 既有行权限回归测试及 `row-policy-automatic-enforcement.mts` 同步更新通过 ＋ 本机隔离 Docker（`lean` 档）纯 MCP 端到端验证 PASS ＋ **`mip local` 局部对照 PASS**（2026-12-17 委托人确认按 `DEVELOPMENT.md`「同文件的局部分支」降档：`git diff` 核验 `row_access: all` 未命中路径零改动，同环境命中 vs 未命中 MCP 计时对照 PASS）。
- 不在本条出口：无维度越界聚合（`[[null]]`）的 `scope_intersection_empty` 扩展与 KTX 确定性字段校验错误归因（归 [REQ-0279](../backlog/entries/REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md)）；管理端免 PAT 行权限运行期仿真验证与 4 处管理台视图不一致修复（归 [REQ-0280](../backlog/entries/REQ-0280-admin-row-policy-runtime-verification-and-view-consistency.md)）；WebUI 导航 IA 变更、KTX 上游源码修改、客户现场交付出包、完整系统级发布取证 MIP。

### 夹具档与 MIP 分级声明

- **夹具档与复用策略**（`docs/qa/uat/scale-baseline.md` §0）：本条验收最低充分档为 **`lean`**（单机隔离 Docker compose 演示栈＋合成 Hive/KTX 夹具），不依赖万表压测卷 `target-10k`；开发与 UAT 会话结束必须 `docker compose down`（保留 named volume，确认弃用实验卷才 `down -v`）。
- **MIP 分级判定**（`docs/governance/DEVELOPMENT.md`「同文件的局部分支」）：2026-12-17 经实际 `git diff --stat 5a787269..HEAD -- webui/` 核验，改动仅命中 `row_access: scoped` 局部分支，`row_access: all` 未命中路径零改动，委托人确认由 `mip linked` 降档为 **`mip local`（局部对照）**，以同环境隔离 Docker 命中 vs 未命中 MCP 计时对照实跑 PASS 收口功能合同（完整系统级 `UAT-MIP` 归属发版验证）。

---

## 2. 问题背景与一线实证（第一性原理触发）

2026-12-16 围绕 `REQ-0247`（生产工单 P1-1：`Column '__probe__' does not exist`）完成的本机隔离 Docker 对照实验（[实验报告](../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)）证实：

1. **官方元数据主路径被行权限一刀切封死（实验 A）**：
   - `webui/server/proxy/acl.ts:5627-5632` 将 `lucy_freshness`、`lucy_read_source` 与 `entity_details`、`sl_validate` 一同放入 `ROW_POLICY_UNWRAPPED_TOOLS`，并在 `acl.ts:6093-6096` 对 `finalRows.kind === "scoped"` 的源一律拒绝 `row_policy_requires_wrapped_tool`。
   - 同时，全域元数据工具在 `acl.ts:5874` 被 `unscoped_metadata_requires_full_inventory` 拒绝（并在 `tools/list` 隐藏），其拒绝文案又把 Agent 导回「下一跳：`lucy_catalog` → `lucy_read_source` → `lucy_query`」；而 `lucy_catalog` 仅返回来源名与描述，不含列与度量。对照组（仅改为 `row_access: all`）`lucy_read_source` 正常返回完整 YAML，证实断点仅由行权限门禁造成。
2. **`v0.43.0` 升级后主路径将彻底断路（实验 B）**：
   - 生产 `v0.40.0` 上，受限 Agent 被迫向 `lucy_query` 传 `__probe__` 借 KTX 报错回显的 `Available:` 清单绕过死循环；最新 `main`（含 `REQ-0259`）已将 KTX 错误包装为通用中文「失败原因尚未确认…请重试同一请求」，不再吐出 `Available:`。若不先打通 `lucy_read_source`，升级 `v0.43.0` 后受限身份将失去全部获取列与度量的路径，直接违反「第一性原理：主路径可用性优先」。
3. **拒绝文案与 `REQ-0259` 分类错位、推荐工具不可执行（实验 A / B / C）**：
   - `mcp-proxy.ts:8537` 通用投影固定使用「权限拒绝」并输出「可用来源：X。请改用当前角色已授权的来源：X」；`mcp-proxy.ts:8686, 8718` 显式将 `denialCategory` 设为 `authorization`，导致 `inquiry-feedback.ts:195, 869` 覆盖参数错误分类。
   - `question-experience.ts:2171` 的 `next_tools` 仅按 `visibleTools` 过滤，对受限身份推荐了被拒的 `lucy_read_source` / `lucy_freshness`。

---

## 3. 历史合同修订声明

本 Spec **显式修订**以下既有合同条款；在实现本 Spec 的同一 PR 中，须同步更新下列既有文档与术语表中的冲突条款，禁止静默漂移：

| 既有合同与精确锚点 | 原条款 | 本 Spec 修订口径 | 同步时机 |
|---|---|---|---|
| [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md) L75（`SC-P1-03`）、L229–236（工具矩阵）、L240–250（伪代码）、L321–326（拒绝码表） | 将 `lucy_read_source`、`lucy_freshness` 归入受保护源未包装工具，一律拒绝 `row_policy_requires_wrapped_tool` | 将 `lucy_read_source` 与 `lucy_freshness` 移出 `ROW_POLICY_UNWRAPPED_TOOLS`，改为**受保护源受控只读元数据放行**（执行 §4.2 递归类型化白名单多载体安全投影，不查业务行）；`entity_details`、`sl_validate` 及其他未包装上游工具**继续保留**在 `ROW_POLICY_UNWRAPPED_TOOLS` 作为纵深防御防线 | 实现 PR 同次更新 |
| [Spec 100](../../webui/docs/100-access-control-p15-agent-constraints-spec.md) L74（`SC-P15-05`）、L300–310（工具矩阵） | Agent `constraints` 合成 `FinalRows ≠ TRUE` 时同样拒绝 `lucy_read_source`、`lucy_freshness` | 同上：对 `lucy_read_source` 与 `lucy_freshness` 放行受控只读元数据；对未包装上游工具保持纵深拒绝 | 实现 PR 同次更新 |
| [REQ-030-013/016](lucy-20261107-row-policy-compile-gate-deny-code-spec.md) `SC-07`（S1 草案） | 提及对 `entity_details` / `sl_validate` / `lucy_freshness` / `lucy_read_source` 统一归 `row_policy_requires_wrapped_tool` | 后续定稿时仅对 `entity_details` / `sl_validate` 等真正未包装工具保持 `row_policy_requires_wrapped_tool` | 该条定稿前对齐 |

---

## 4. 功能契约设计

### 4.1 契约 1：`ROW_POLICY_UNWRAPPED_TOOLS` 精确收窄与现行门禁顺序（`acl.ts`）

- 将 `webui/server/proxy/acl.ts`（符号 `ROW_POLICY_UNWRAPPED_TOOLS`，现行 L5654–5659）收窄为 `new Set(["entity_details", "sl_validate"])`（及后续任何新增未包装上游直通工具）；移出 `lucy_read_source` 与 `lucy_freshness`。
- **现行门禁顺序与纵深防御边界（严格对齐 `acl.ts` `authorizeAndRewrite` 源码）**：
  1. **全域元数据前置门禁**（`UNSCOPED_METADATA_GATE_TOOLS` 与空表兜底）：`hasFullInventoryAccess` 要求 `finalRowsAreUnrestricted`。因此在现行权限模型下，**在已通过更早工具授权（如 `tool_forbidden`）等前置门禁的前提下**，带 `scoped` 行策略的真实身份直调 `entity_details` / `sl_validate` / `discover_data` / `dictionary_search`，会在端到端路径先命中 `unscoped_metadata_requires_full_inventory`，不会到达行策略受保护源门禁。
  2. **连接／表／工具能力校验**（`capabilityDenyReason`）：未授连接、表或工具 → 返回 `unknown_or_forbidden_connection` / `table_forbidden` / `tool_forbidden` / `capability_forbidden`。
  3. **行策略受保护源门禁**（`authorizeAndRewrite` 中 `protectedSources.length > 0` 分支，现行 `acl.ts:6120-6140`）：
     - `toolName ∈ ROW_POLICY_UNWRAPPED_TOOLS`（现行 `acl.ts:6121`）→ 返回 `row_policy_requires_wrapped_tool`。**明确性质**：对 `entity_details`/`sl_validate` 而言，该分支在现行模型下属于**纵深防御（defense-in-depth）内部防线**（防止未来若某未包装工具不在 `UNSCOPED_METADATA_GATE_TOOLS` 或全库清单条件演变时逃逸），端到端真实受限身份仍以前置 `unscoped_metadata_requires_full_inventory` 为主拒绝码；
     - `toolName === "lucy_read_source"` → 放行并标记 `rowPolicyScopedReadSource = true`，进入 §4.2 递归类型化白名单安全投影；
     - `toolName === "lucy_freshness"` → 放行（`metadata_only` 本地路径，零数据库查询）；
     - `toolName === "lucy_query"` → 零放宽：维持 `validateProtectedLucyQueryArgs`、多受保护源拒绝、`buildForcedFiltersPayload` 非空校验与 `forced_filters` 强制注入；
     - `toolName === "lucy_explain_query"` → 维持既有本地诊断逻辑不变。

### 4.2 契约 2：受保护源 `lucy_read_source` 递归类型化白名单投影与全引擎零行查询

针对 `finalRows.kind === "scoped"` 的 `lucy_read_source` 响应，必须在**所有引擎出口**应用同一套**递归类型化白名单投影**（`projectScopedReadSourcePayload`），不得依赖黑名单或单载体裁剪：

1. **全引擎出口与零业务行查询硬不变量**：
   - **KTX 常规出口**（`mcp-proxy.ts` 下行 `trimDiscoveryPayload` 出口，现行 L6674–6710，覆盖 MySQL、Doris、StarRocks、SQL Server、PostgreSQL 等）：上游仅允许转发 `sl_read_source`（零次调用 `sl_query`，零业务行 SQL 执行）；下行强制经过 `trimDiscoveryPayload`（列暴露裁剪，即使 `fullInventory` 也不跳过）＋ `projectScopedReadSourcePayload`。
   - **Hive 分流出口**（`hive/proxy-hook.ts` `resolveAndMaybeServeHiveTool` L118–125 → `hive/production-context.ts` `readAuthorizedSource` L101–119，以及 `mcp-proxy.ts` Hive 分流 `trimDiscoveryPayload` 出口，现行 L4902–4940）：
     - 受限 `lucy_read_source` 必须由 `context.readAuthorizedSource` 独立响应，**禁止**在 `readAuthorizedSource` 缺失时落入 `compiledSqlForCall`（直接 fail-closed）；
     - 响应载荷（含 `toCompilerSources` 可能带出的 `enum_values` 等字段）必须经过 `trimDiscoveryPayload` ＋ 同一 `projectScopedReadSourcePayload`；若载荷中存在 `jdbcInvokeCount > 0` 或任意 `rows` / `data` / `preview_rows` / `sample_rows` 字段，**立即 fail-closed 拒绝**。
   - **未知／未证明引擎与失败反馈分类**：无法被 `projectScopedReadSourcePayload` 解析或无法证明零业务行查询的引擎出口，一律 fail-closed（返回 `isError: true`，`reason: "scoped_metadata_projection_failed"`），不得原样透传；`scoped_metadata_projection_failed` 必须同步登记到 `inquiry-feedback.ts` 与 `mcp-proxy.ts`（`hiveCategory`），归类 `feedback.category = "governance"`，禁止退化为 `"unknown"` 或给出 `retry_same_request`。
2. **多载体全量校验与单一安全对象重建**：
   - 必须解析 MCP 响应中的所有载荷载体（`result.content[]` 中的文本 YAML/JSON 与 `result.structuredContent`；Hive 分流路径若仅含单载体 `content[].text` 则对单载体执行同一投影并保持结构完整）：
     - 存在未识别非文本/二进制载体、或任一载体无法解析为合法语义对象 → **fail-closed**；
     - 对每个载体分别执行递归白名单投影；若同时存在 `content[].text` 与 `structuredContent`，**必须逐键深等比对两个完整安全投影对象**，任意字段不一致 → **fail-closed**；
     - 最终响应中的 `structuredContent`（若存在）与 `content[].text` 统一由**同一个规范化安全投影对象**序列化重建，彻底消除双副本不一致逃逸。
3. **递归类型化白名单（统一规则：未知键一律剥离；已列出允许键出现非预期类型或非法嵌套一律 fail-closed；命中禁止数据行键一律 fail-closed）**：
   - **禁止数据行键（任意层级出现即 fail-closed）**：`rows`、`data`、`preview_rows`、`sample_rows`、`records`、`result_rows`、`jdbcInvokeCount`（值 `> 0` 或非数值类型）。
   - **禁止样本／统计值键（任意层级出现一律剥离）**：`sample_values`、`samples`、`example_values`、`examples`、`enum`、`enum_values`、`distinct_values`、`top_values`、`value_distribution`、`min`、`max`、`min_value`、`max_value`、`histogram`。
   - **按可信来源与可执行值域分三类冻结所有允许键（固定执行顺序：Step 1 禁止行键检查 → Step 2 全量结构与类型校验 → Step 3 剥离未知键与样本/统计键 → Step 4 A 类本地权威覆写 / B 类值域校验 / C 类本地 YAML 来源绑定校验）**：
     - **A 类（先类型校验，后 Proxy 本地权威覆写）**：`connectionId`（`string`）、`schema`（`string`）、`source`（`string`）、`sourceName`（`string`）、`table`（`string`）、`physical_table`（`string`）、`physicalTable`（`string`，Hive 出口原生键）、`dialect`（`string`）、`ok`（`boolean`）、`jdbcInvokeCount`（`number`，Hive 出口原生键，仅允许 `=== 0`；`> 0` 或非数字在 Step 1/2 直接 fail-closed，Step 4 由 Proxy 本地权威覆写为 `0`）、`freshness`（对象 `{ mode: string, semanticLayerUpdatedAt: string|null, physicalDataUpdatedAt: null, note: string }`）、`_meta.lucy`（对象，逐键类型为 `contract: string`、`tool: string`、`upstreamTool: string`、`connectionId: string`、`sourceName: string`、`queryGuard` 复用下方递归结构、`rowPolicyActive: boolean`、`scopedMetadataProjected: boolean`、`responseTruncated: boolean`）。**固定顺序**：若上游载荷中存在 A 类键且类型不符或非法嵌套，在 Step 2 **先 fail-closed 拒绝**；类型合法时，在 Step 4 一律丢弃上游字符串值并覆写为 Proxy 本地权威值（`sourceMap`、`freshness` 固定常量文案、`jdbcInvokeCount: 0`、`rowPolicyActive: true`、`scopedMetadataProjected: true`）。
     - **B 类（精确枚举／正则值域校验，不匹配一律 fail-closed）**：
       - `semantics`：精确枚举 `["semantic_source", "read_source", "source_metadata"]`；
       - `partitionStatus`（Hive 出口原生键）：精确枚举 `["partitioned", "unpartitioned", "unknown"]`；
       - `partitionKeys[]`（Hive 出口原生键）：对象数组 `{ name: string, position: number, type: string }`，`name` 须匹配标识符正则且通过隐藏列暴露检查（命中隐藏列则剔除），`position` 为非负整数，`type` 须匹配类型正则；
       - `queryGuard.mode`：精确枚举 `["off", "warn", "require"]`（严格对齐 `webui/server/proxy/query-guard.ts:15`；`queryGuard` 其余键：`enabled: boolean`、`maxLimit: number`、`defaultLimit: number`、`requiredFilterColumns: string[]` 须经 `field-exposure` 校验，**必填列被隐藏则沿用既有治理 fail-closed，禁止静默剥离后放行**）；
       - 标识符键（`name`、`grain`、`primary_key[]`、`partition_keys[]`、`columns[].name|field|column`、`dimensions[].name|field|column`、`measures[].name|column|field`、`metrics[].name|column|field`、`relationships[].name|target|to|foreign_key|primary_key`）：`string | null`，非空时必须匹配正则 `/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/`，且须通过隐藏列暴露检查（列/度量/关系引用隐藏列则剔除该项）；
       - 类型／角色／聚合／格式键（`columns[].type|data_type|sql_type|role|grain|unit|format`、`dimensions[].*`、`measures[].type|agg|unit|format`、`metrics[].*`、`relationships[].type|join_type`）：`string | null`，非空时必须匹配正则 `/^[A-Za-z][A-Za-z0-9_(), .%/-]{0,63}$/`；
       - 布尔键（`nullable`、`is_partition`、`is_primary_key`）：`boolean | null`。
     - **C 类（本地权威配置来源绑定校验，防上游伪造）**：仅限 `description`、`label`、`recommendedWindowHint`、`measures[].sql`/`expr`、`segments[].name`/`description`/`label`/`sql`/`expr`（仅允许 `string | null`，**不放行自由嵌套 `filters` 树**）。**分源绑定规则**：
       1. 语义建模文本（`description`、`label`、`measures[].sql`/`expr`、`segments[].*`）：由 Proxy 读取本地托管语义层文件并按既有覆盖顺序（`overlayPath` 覆盖 `schemaPath`，按 `source` / 列 / 度量 / segment 名称精确对应）解析出权威值；上游载荷中任一字段值与本地权威值不一致（含上游伪造/注入哨兵文本）→ 一律 **fail-closed 拒绝**；同时对 `measures[].sql`/`expr`、`segments[].sql`/`expr` 执行隐藏列名引用检查（命中隐藏列则剔除该项）。
       2. `recommendedWindowHint`：绑定本地 `ktx.yaml` 经 `readQueryGuardDocument` ＋ `resolveForSource`（`webui/server/proxy/query-guard.ts`，来源级 `sources[sourceName]` 覆盖连接级默认）解析出的生效配置值；与本地生效值不一致（含上游伪造）→ 一律 **fail-closed 拒绝**。
   - **类型违规与嵌套通则**：除显式声明为对象/数组的允许键外，任何允许标量键若出现嵌套对象/数组或类型不符均视为类型违规并 **fail-closed**。
4. **`lucy_freshness` 物理行零触达**：
   - 维持 `mcp-proxy.ts` 本地 `lucy_freshness` 语义文件 `mtime` 实现（`mode: "metadata_only"`，`physicalDataUpdatedAt: null`，零数据库查询）。

### 4.3 契约 3：4 个拒绝码的文案 × `REQ-0259` `InquiryFeedback` × 审计码一致性冻结

对齐 `webui/server/proxy/inquiry-feedback.ts:51-59`（真实字段为 `feedback.category`、`feedback.userMessage`、`feedback.impact`、`feedback.userAction`，**无 `feedback.action`**；机器动作不在 `InquiryFeedback` 内，且对确定性参数错误不得在既有 `recovery.action` 中给出 `retry_same_request`），逐码冻结如下（覆盖 `mcp-proxy.ts` 拒绝渲染与 `denialCategory`（现行 L8903）以及 `inquiry-feedback.ts`；注意 ACL 拒绝载荷中的推荐工具字段沿用现行 camelCase `data.nextTools`，与 `scope_intersection_empty.next_tools` 的 snake_case 区分）：

| 审计 `decision_reason` | 公开 `data.reason` | `failureDimension` | `REQ-0259` `feedback.category` | `REQ-0259` `feedback.userAction` 与可见中文文案要求 |
|---|---|---|---|---|
| `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped` | `invalid_arguments` | `参数不合法`（不再标「权限拒绝」） | `input`（不再显式传 `authorization`） | 说明当前来源受行权限保护，不支持自定义 `measures[].expr`；**禁止**输出「请改用当前角色已授权的来源：<同源>」；若当前身份对该源可安全调用 `lucy_read_source` 则引导调用 `lucy_read_source` 查看标准度量，否则引导联系管理员确认可用度量；不得给出 `retry_same_request` |
| `invalid_arguments:lucy_query:filters_string_forbidden_on_scoped` | `invalid_arguments` | `参数不合法` | `input` | 说明当前来源受行权限保护，不支持字符串过滤表达式，请改用结构化 `filters` 对象；禁止同源替换提示；不得给出 `retry_same_request` |
| `row_policy_query_shape_forbidden` | `row_policy_query_shape_forbidden` | `参数不合法` | `input` | 说明当前查询形态在行权限受保护源上不受支持（如跨多受保护源或受限过滤树），请拆分为单源结构化查询；禁止同源替换提示；不得给出 `retry_same_request` |
| `row_policy_requires_wrapped_tool`（纵深防御防线） | `row_policy_requires_wrapped_tool` | `权限拒绝` | `authorization` | 说明该来源受行权限保护，不支持直接调用 `<toolName>`；禁止同源替换提示；按 §4.4 过滤 `data.nextTools` 仅推荐当前身份对该源可安全调用的受控工具，无可用工具时 `data.nextTools: []` 并引导联系管理员授权 |

### 4.4 契约 4：推荐工具的「可判定门禁集合」过滤与降级

`scope_intersection_empty.next_tools`（`question-experience.ts:2171-2179`，snake_case）与 ACL 拒绝指引的 `data.nextTools`（`mcp-proxy.ts`，camelCase），必须在推荐前经过以下**本地可判定门禁集合**过滤：
1. **工具授权**：当前身份 `allow.tools` 包含该工具；
2. **来源能力授权**：当前身份对该具体 `connectionId + sourceName` 具备对应 `capability`；
3. **字段暴露快照健康性**：若本地字段暴露快照已知处于不可用状态（`field_exposure_unavailable`），不推荐 `lucy_read_source`；
4. **语义源可用状态**：若该来源在本地语义状态中已知缺失或被禁用，不推荐依赖该源的元数据工具。

- **无可用工具时的降级**：`next_tools` 返回 `[]`，`hint` / `userAction` 明确提供管理员授权或人工核对恢复出口。
- **未知运行期状态边界**：对推荐前无法本地预判的瞬时上游故障（如 KTX 网络抖动），不宣称必然成功；但在所有前置门禁通过且运行态正常时，推荐工具执行必须满足 `isError !== true` 且返回有效语义载荷。

---

## 核心流程（伪代码）

```text
authorizeAndRewrite(identity, toolName, args):
  1. 全域元数据前置门禁（acl.ts:5874）
     若 toolName ∈ UNSCOPED_METADATA_GATE_TOOLS 且 !hasFullInventoryAccess(identity)
     → deny("unscoped_metadata_requires_full_inventory")
       按 §4.4 可判定门禁集合生成下一跳推荐（无可用工具时给管理员出口）

  2. 连接、表与工具能力校验（acl.ts:6057，capabilityDenyReason）
     未授权 → 原样返回 capability_forbidden / table_forbidden / tool_forbidden

  3. 解析受保护源集合 protectedSources (finalRows.kind === "scoped")
     若 protectedSources 非空：
       a) toolName ∈ { "entity_details", "sl_validate" }（纵深防御防线）
          → deny("row_policy_requires_wrapped_tool")，按 §4.3 冻结表输出
       b) toolName === "lucy_read_source"
          → allow(scopedMetadataProjection=true)
          → KTX 出口（mcp-proxy.ts 下行 trimDiscoveryPayload，仅调 sl_read_source，零 sl_query）
             与 Hive 出口（hive/proxy-hook.ts readAuthorizedSource + mcp-proxy.ts Hive 分流 trimDiscoveryPayload，零 jdbcInvokeCount，缺 readAuthorizedSource 直接 fail-closed）均执行：
              1) trimDiscoveryPayload（列级暴露裁剪，fail-closed）
              2) projectScopedReadSourcePayload（递归类型化白名单：
                 - 任意层级出现 rows/data/preview_rows/sample_rows 或 jdbcInvokeCount>0 → fail-closed
                 - 全载体解析并逐键深等比对安全投影对象（Hive 单载体同步投影），不一致或不可解析 → fail-closed
                 - 剥离全部样本/统计键（含 enum_values）与未知子键，校验隐藏列引用；queryGuard.requiredFilterColumns 命中隐藏列沿用治理 fail-closed
                 - 由单一安全投影对象重建 content[].text 与 structuredContent）
       c) toolName === "lucy_freshness"
          → allow(metadataOnly=true) → 本地 YAML mtime（physicalDataUpdatedAt: null，零 DB 查询）
       d) toolName === "lucy_query"
          → validateProtectedLucyQueryArgs(args)
            命中形状拒绝 → 按 §4.3 冻结表返回 feedback.category="input" 与中文 userAction
          → buildForcedFiltersPayload 必须非空，强制注入 forced_filters 后放行
       e) toolName === "lucy_explain_query"
          → 维持既有本地诊断逻辑不变
```

## 纯 MCP 交互契约

本条为纯 MCP 协议面合同，**不改变任何用户可见 WebUI 表面、不新增页面、不改动导航 IA**。具备相应连接、来源与工具授权且通过其他安全门禁的受限身份（`row_access: scoped`）在纯 MCP 交互面上的可见契约如下：

| 交互元素（MCP 工具／响应块） | 调用方可见行为与文案契约 |
|---|---|
| `lucy_catalog` → `lucy_read_source` | 返回 HTTP 200 且 `isError !== true`，载荷由单一递归白名单安全投影对象重建（含授权可见列与度量，不含隐藏列、不含业务行与样本/统计值） |
| `lucy_freshness` | 返回 HTTP 200 且 `isError !== true`，`freshness.mode = "metadata_only"`，`physicalDataUpdatedAt = null`，零底层数据库查询 |
| `entity_details` / `sl_validate` 直调 | 端到端真实受限身份先命中 `unscoped_metadata_requires_full_inventory`；纵深防御路径命中 `row_policy_requires_wrapped_tool` 并按 §4.3 冻结表输出 |
| `lucy_query` 传 `measures[].expr` / 字符串 `filters` / 受限形态 | 返回 `isError: true`，保留审计拒绝码，`feedback.category = "input"`，`feedback.userAction` 给出可执行中文指引且**不再输出同源替换提示** |
| 越界查询返回 `scope_intersection_empty` | `next_tools` 经 §4.4 可判定门禁集合过滤；正常状态下逐一调用均返回 `isError !== true` 且载荷有效；无可用工具时 `next_tools: []` 并提示联系管理员 |

---

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；子面方向不同时逐子面给依据并按最差口径注明整体判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定（含最差口径） | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **P1·问数面**：具备工具授权的受限身份经 MCP 调用 `lucy_read_source` / `lucy_freshness` 被 `row_policy_requires_wrapped_tool` 拒绝，陷入元数据死循环；`v0.43.0` 隐藏 KTX `Available:` 后主路径断路（实验 A/B）。**P1·报告面**：Live Report 固定 URL（`webui/server/reports/`）走独立报告渲染路径，不调用受限 MCP 元数据工具。 | **P1·问数面**：具备授权的受限身份可经 `lucy_catalog → lucy_read_source → lucy_query` 获取列/度量并完成查数；`lucy_freshness` 与 `next_tools` 可执行；`measures[].expr` 等拒绝文案与 `InquiryFeedback` 可操作。**样本值剥离基线说明**：限定比较范围为受限身份的 MCP `lucy_read_source` 通道（变更前该通道 100% 被拒，变更后开放结构定义，属于净增强而非 `↓`）；若受限维度允许分组查询，合法受限用户可通过受 `forced_filters` 约束的 `lucy_query` 分组获取自身可见范围内的真实筛选值（SC-01）；若某维度因列/行策略不可分组，由治理方经语义 `description` 或 Wiki 说明。**P1·报告面**：行为不变（未触碰 `webui/server/reports/`）。 | `P1·问数面 ↑／P1·报告面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-02、SC-04、SC-05、SC-06；[实验报告](../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) 实验 A/B/C；报告路径未改（`webui/server/reports/`） | — |
| P2 治理方 | **P2·权限授权面**：角色已显式授予 `lucy_read_source` / `lucy_freshness`，但运行期全部被拒，配置与运行期行为矛盾。**P2·语义口径面**：语义文件编辑、校验与发布路由（`webui/server/admin/` 语义路由）不受影响。 | **P2·权限授权面**：已授予 `lucy_read_source` / `lucy_freshness` 的受限角色在运行期表现与授权配置一致；`lucy_query` 强制谓词注入与未包装工具拦截零放宽。**P2·语义口径面**：未触碰语义编辑与发布路径（`webui/server/admin/` 语义路由未改）。 | `P2·权限授权面 ↑／P2·语义口径面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-03、SC-07、SC-08；`acl.ts:5627-5632`；语义编辑路由未改 | — |
| P3 运维方 | **P3·运行观察面**：受限用户被迫用 `__probe__` 探测字段，造成审计 `upstream_error` 噪声占比 5.2% 并触发 P1-1 工单。**P3·交付运维面**：部署、升级、备份恢复脚本（`deploy/`、`scripts/upgrade/`）未受影响。 | **P3·运行观察面**：受限 Agent 走通 `lucy_read_source` 后消除被迫探测诱因，审计拒绝码与纵深防御可观测。**P3·交付运维面**：未触碰部署、镜像与升级路径（`deploy/`、`scripts/upgrade/` 未改）。 | `P3·运行观察面 ↑／P3·交付运维面 ＝`（整体最差：`＝`，无 `↓`） | SC-01、SC-03、SC-08；[取证报告](../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)；`deploy/` 未改 | — |
| P4 管理层 | **P4·口径质量面**：行权限受限业务问数因读源死循环频繁失败，影响业务侧对平台口径可用性的信任。**P4·业务结果面**：管理台概览、指标与对外报告展示路径未直接改动。 | **P4·口径质量面**：经由 P1 问数面主路径打通（SC-01），受限业务用户问数成功率与口径可达性间接改善，无负向漂移。**P4·业务结果面**：未触碰管理台概览、指标与对外报告展示路径，行为不变。 | `P4·口径质量面 ↑（间接）／P4·业务结果面 ＝`（整体最差：`＝`，无 `↓`） | 间接依据 SC-01、SC-06；管理台概览与报告展示路径未改 | — |

---

## 6. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none

- 不新增产品概念或 WebUI 导航菜单项；
- 复用既有术语与错误码：`row_policy_requires_wrapped_tool`（需包装工具）、`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`、`invalid_arguments:lucy_query:filters_string_forbidden_on_scoped`、`row_policy_query_shape_forbidden`、`scope_intersection_empty`、`field_exposure_unavailable`；
- [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md#L274) 当前第 274 行对 `row_policy_requires_wrapped_tool` 的说明原文为「受保护源上非 lucy_query 取数通道」；实现本 Spec 的同一 PR 中将其同步修订为「受保护源上未包装上游工具（如 `entity_details`、`sl_validate`）」，确保术语标准、机器码与公开中文文案语义一致。

---

## 7. 验收标准（SC-01 至 SC-09）

> 按「第一性原理：主路径可用性优先」，验收同时覆盖**约束仍生效**与**具备授权的合法受限用户（含纯 MCP）主路径可用**。

| 编号 | 验收场景 | 期望结果 | 验证层 |
|---|---|---|---|
| **SC-01** | **合法受限主路径（`lucy_read_source` 放行＋完整问数＋别名/限定名）**：`row_access: scoped` 角色（锁 `region = 'East'`，已授 `lucy_catalog` / `lucy_read_source` / `lucy_query`）用规范名与别名/限定名依次调 `lucy_catalog` → `lucy_read_source` → `lucy_query`（含在 `forced_filters` 下按可见维度分组查询范围内筛选值） | `lucy_read_source` 返回 HTTP 200 且 `isError !== true`，含授权表的列与度量定义；随后 `lucy_query` 正常返回且结果仅含 `East` 行 | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-02** | **受限角色 `lucy_freshness` 放行与零库查**：同一受限角色调用 `lucy_freshness` | 返回 HTTP 200 且 `isError !== true`，`freshness.mode === "metadata_only"`，`physicalDataUpdatedAt === null`，上游调用计数与数据库查询计数均为 `0` | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-03** | **行权限安全约束与纵深防御双臂负控**：① **端到端臂（真实受限身份）**：直调 `entity_details` / `sl_validate`；② **纵深防御单元臂（直接针对 `authorizeAndRewrite` 中 `ROW_POLICY_UNWRAPPED_TOOLS` 行策略分支，现行 `acl.ts:6121`）**：在 `protectedSources.length > 0` 时调用 `entity_details` / `sl_validate`；③ 对未授权连接/表或未授工具调用 `lucy_read_source`；④ `lucy_query` 越界查 `Southwest` | ① 端到端命中 `unscoped_metadata_requires_full_inventory`；② 纵深防御命中 `row_policy_requires_wrapped_tool`（文案与 `InquiryFeedback` 符合 §4.3，禁止同源替换提示，附带过滤后的 `data.nextTools`）；③ 返回 `unknown_or_forbidden_connection` / `table_forbidden` / `tool_forbidden` / `capability_forbidden`；④ `forced_filters` 强制注入，返回 0 行无越权泄露 | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-04** | **递归白名单多载体安全投影、A/B/C 校验顺序与来源绑定、跨出口零业务行查询与全响应哨兵扫描（KTX＋Hive）**：① **A/B/C 三类键正负控与哨兵注入**：在上游载荷中分别注入——样本/统计键（`sample_values`/`enum`/`enum_values`/`distinct_values`/`min`/`max`）与未知子键；A 类合法类型伪造字符串（如伪造 `_meta.lucy.sourceName`/`freshness.note`）与 A 类类型违规（如 `freshness` 为数组或 `_meta.lucy.responseTruncated` 为对象）；B 类合法枚举/标识符（含 `queryGuard.mode = "require"`、合法 `requiredFilterColumns`、Hive `physicalTable`/`partitionStatus`/`partitionKeys` 正控）与非法枚举/超长或非法字符/`requiredFilterColumns` 含隐藏列（治理 fail-closed 负控）；C 类与本地权威一致的合法 `description`（`overlayPath` 覆盖 `schemaPath` 正控）与合法 `recommendedWindowHint`（`ktx.yaml` 经 `resolveForSource` 生效值正控）、上游篡改 `description` 或 `recommendedWindowHint` 注入越权哨兵（来源伪造负控）及引用隐藏列的 `measures[].sql`（负控）；隐藏列；双副本 `content[].text`+`structuredContent`；受限角色（含 `fullInventory`）调 `lucy_read_source`；② **异常 fail-closed**：注入含 `rows`/`data`/`preview_rows`、Hive `jdbcInvokeCount > 0` 或缺失 `readAuthorizedSource`、允许键类型不符或标量键内嵌对象、双副本不一致、不可解析载荷及 `field_exposure_unavailable`；③ **零业务行查询证据**：观测 KTX 与 Hive 上游调用日志/stub 计数 | ① A 类类型违规直接 fail-closed，类型合法时一律被 Proxy 本地权威值覆写（零命中上游伪造哨兵）；B 类 `queryGuard.mode = "require"`、合法可见 `requiredFilterColumns` 及 Hive 原生 `physicalTable`/`partitionStatus`/`partitionKeys` 正控保留，非法枚举/正则及 `requiredFilterColumns` 含隐藏列直接 fail-closed；C 类与本地权威一致的 `description` 与 `recommendedWindowHint` 保留，上游篡改任一字段注入哨兵直接 fail-closed，引用隐藏列的度量剔除；样本/统计/未知键（含 Hive `toCompilerSources` 产出的 `enum_values`）与隐藏列全部剔除（零命中哨兵）；双载体由同一安全对象重建完全一致；② 所有异常/类型违规载荷一律 fail-closed（`isError: true`，投影失败返回 `reason: "scoped_metadata_projection_failed"` 且 `feedback.category === "governance"`、无 `retry_same_request`；`field_exposure_unavailable` 保持既有治理拒绝码），绝不原样透传；③ KTX 仅调用 `sl_read_source`（`sl_query` 调用数 `0`），Hive 分流 `readAuthorizedSource` `jdbcInvokeCount === 0`（零业务行 SQL 执行） | 单测 ＋ 隔离 Docker 纯 MCP（KTX＋Hive 夹具） |
| **SC-05** | **拒绝文案与 `REQ-0259` `InquiryFeedback` 一致性**：受限角色在 `scoped` 源分别触发 `measures_expr_forbidden_on_scoped`、`filters_string_forbidden_on_scoped`、`row_policy_query_shape_forbidden` 与（纵深防御路径）`row_policy_requires_wrapped_tool` | 全部 4 码的公开 `data.reason`、`failureDimension`、`feedback.category`、`feedback.userAction`、可见中文文本与审计 `decision_reason` 严格符合 §4.3 冻结表；前 3 码 `feedback.category === "input"`、不输出 `retry_same_request`、**不再出现**「请改用当前角色已授权的来源：<同源>」 | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-06** | **按「可判定门禁集合」过滤的 `next_tools` 正负双控**：覆盖 6 种夹具：① 全授 `lucy_read_source`+`lucy_freshness`；② 仅授其一；③ 均未授予；④ 来源能力不匹配；⑤ 本地字段暴露快照 `field_exposure_unavailable`；⑥ 语义源禁用/缺失 | ①② 中推荐的每个工具逐一调用均返回 `isError !== true` 且语义载荷有效；③④⑤⑥ 不推荐已知不可用的工具，`next_tools` 为空时提供管理员授权/修复恢复提示 | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-07** | **Agent `constraints` 合成 `FinalRows ≠ TRUE` 端到端一致性**：Role 为 `all` 但 Agent 个人 `constraints` 收窄为 `scoped` 时，在隔离纯 MCP 端到端执行 SC-01 / SC-02 / SC-03 / SC-04 | 与 Role 级 `row_policy` 表现完全一致：`lucy_read_source`（经递归安全投影）/ `lucy_freshness` 放行，未包装工具按既有顺序拒绝，`lucy_query` 强制注入约束 | 单测 ＋ 隔离 Docker 纯 MCP |
| **SC-08** | **既有回归测试与自动执行脚本同步通过**：同步更新既有硬编码拒绝 `lucy_read_source` / `lucy_freshness` 的断言（保留 `entity_details` / `sl_validate` 负向控制）并执行全量相关套件 | `row-policy-ac-p1.test.ts`、`agent-constraints-ac-p15.test.ts`、`ac-security-eval.test.ts`、`row-policy-v025.spec.ts`、`REQ-0259` 失败反馈测试、以及隔离栈下的 `webui/scripts/row-policy-automatic-enforcement.mts` 全通过 | 单元／集成／脚本 |
| **SC-09** | **无行权限对照组零回归与 `mip local` 局部对照**：① `row_access: all` 角色执行 `lucy_read_source`、`lucy_freshness`、`lucy_query`；② 按实际 `git diff` 核验 `row_access: all` 未命中路径零改动，并在同环境隔离 Docker 执行命中 vs 未命中 MCP 计时对照 | ① 无行权限对照组与变更前行为完全一致，无误拦、无字段丢失；② `mip local` 同环境命中 vs 未命中 MCP 计时对照实测 PASS，且测试台登记 `mip local` | 单测 ＋ 隔离 Docker 纯 MCP ＋ `mip local` |

---

## 8. 拟改动文件面与风险提示（供后续 Plan 参考）

- **核心代码面**（待 Plan 冻结与开发授权后实施）：
  - `webui/server/proxy/acl.ts`：`ROW_POLICY_UNWRAPPED_TOOLS`（现行 L5654–5659）移出 `lucy_read_source`、`lucy_freshness`；`authorizeAndRewrite`（现行 L6120–6140）向调用方透出 `rowPolicyScopedReadSource` 标记；
  - `webui/server/proxy/field-exposure.ts` / `webui/server/proxy/field-exposure-discovery.ts`：新增 `projectScopedReadSourcePayload` 递归类型化多载体白名单安全投影（不因 `fullInventory` 跳过），接入 KTX 下行 `trimDiscoveryPayload` 出口（现行 `mcp-proxy.ts:6674-6710`）与 Hive 分流 `trimDiscoveryPayload` 出口（现行 `mcp-proxy.ts:4902-4940`、`hive/proxy-hook.ts:118-125`、`hive/production-context.ts:101-119`），协调 `queryGuard.requiredFilterColumns` 隐藏列治理 fail-closed；
  - `webui/server/proxy/mcp-proxy.ts`（拒绝渲染、`hiveCategory` L4945、`denialCategory` L8903）与 `webui/server/proxy/inquiry-feedback.ts`（`InquiryFeedback` L51、错误码映射 L251）：按 §4.3 冻结表对齐 4 个拒绝码的文案、`failureDimension`、`data.nextTools` 与 `InquiryFeedback`（`category`、`userAction`），并登记 `scoped_metadata_projection_failed -> governance`；
  - `webui/server/proxy/question-experience.ts`（L2171）：按 §4.4 本地可判定门禁集合过滤 `scope_intersection_empty.next_tools`；
  - 合同与术语同步：`webui/docs/99-access-control-p1-row-policy-spec.md`、`webui/docs/100-access-control-p15-agent-constraints-spec.md`、`webui/docs/00-product-terminology-standard.md`；
  - 测试与脚本同步：`webui/server/__tests__/row-policy-ac-p1.test.ts`、`webui/server/__tests__/agent-constraints-ac-p15.test.ts`、`webui/server/__tests__/ac-security-eval.test.ts`、`webui/tests/real-e2e/row-policy-v025.spec.ts`、`webui/scripts/row-policy-automatic-enforcement.mts`。

---

## 9. 变更记录

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| v1.0（S5 收口） | 2026-12-17 | 委托人确认按 `DEVELOPMENT.md`「同文件的局部分支」将 MIP 门禁降档为 `mip local`（局部对照）；经实际 `git diff` 核验 `row_access: all` 零改动并在隔离 Docker `lean` 栈实测 10 轮交替 + 5 路并发命中 vs 未命中 MCP 计时全 PASS，状态推进至 `S5｜功能合同已收口`（≠ 可上线；≠ 发布取证）。 |
| v1.0（补正） | 2026-12-17 | 闭合套件交叉审阅发现（B1/B2/M2/M3/N1）：对齐 Hive `lucy_read_source` 真实入口（`hive/proxy-hook.ts:118` + `hive/production-context.ts:101`）与原生允许键（`physicalTable`、`partitionStatus`、`partitionKeys`、`jdbcInvokeCount === 0`）并禁止缺 `readAuthorizedSource` 时落入 `compiledSqlForCall`；明确 `queryGuard.requiredFilterColumns` 命中隐藏列沿用治理 fail-closed（禁止静默剥离）；登记 `scoped_metadata_projection_failed -> governance` 反馈分类；显式区分 ACL denial `data.nextTools` 与 `scope_intersection_empty.next_tools`；源码锚点改为符号名优先。 |
| v1.0 | 2026-12-16 | 终稿定稿（`S2` 终稿已确权）。闭合 Codex CLI R6（`inbox/req-0278-codex-review-r6.md`）最后 2 点：B 类 `queryGuard.mode` 对齐现行枚举 `["off", "warn", "require"]`（`query-guard.ts:15`）；C 类分源绑定本地语义层合并权威值（`overlayPath` 覆盖 `schemaPath`）与 `ktx.yaml` 经 `readQueryGuardDocument`+`resolveForSource` 解析的 `recommendedWindowHint` 生效值；SC-04 补齐 `mode: "require"` 及 `recommendedWindowHint` 正负控。按委托人「6 轮即可，无阻断即定稿」确权冻结；未获开发授权。 |
| v0.6-draft | 2026-12-16 | 按 Codex CLI R5 审阅（`inbox/req-0278-codex-review-r5.md`）彻底闭合最后 3 点：§4.2.3 冻结 A 类「先类型校验（违规 fail-closed）后本地权威覆写」固定顺序、B 类精确枚举与正则值域、C 类绑定本地托管语义层 YAML（`overlayPath`/`schemaPath`）来源一致性校验（篡改即 fail-closed）；SC-04 同步补齐 A 类类型违规、B 类枚举/正则、C 类上游篡改 `description` 注入哨兵三项负控断言。 |
| v0.5-draft | 2026-12-16 | 按 Codex CLI R4 审阅（`inbox/req-0278-codex-review-r4.md`）彻底闭合 B1-R2 最后两处矛盾：§4.2.3 统一口径为「未知键剥离；允许键类型违规或非法嵌套一律 fail-closed」，并将全部允许键按 A 类（Proxy 本地权威生成/覆盖）、B 类（受限枚举/标识符值域校验，非法 fail-closed）、C 类（治理方人工建模自由文本＋隐藏列引用检查）明确分类；SC-04 同步覆盖 A/B/C 三类键正负控与哨兵断言。 |
| v0.4-draft | 2026-12-16 | 按 Codex CLI R3 审阅（`inbox/req-0278-codex-review-r3.md`）闭合最后 3 项：§4.2 补齐 `_meta.lucy` 逐键类型白名单（`queryGuard` 复用递归结构）与允许键嵌套违规 fail-closed 通则，SC-04 补齐 `freshness`/`semantics`/`_meta.lucy`/自由文本哨兵覆盖（B1-R2）；§4.1 收窄全库门禁前置措辞（M1-R2）；闭口层级、MIP 分级声明与 SC-09 明确纳入「受影响场景 MIP」及开工/合入前 diff 复核（N1）。 |
| v0.3-draft | 2026-12-16 | 按 Codex CLI R2 审阅（`inbox/req-0278-codex-review-r2.md`）全量闭合修订：§4.2 冻结递归类型化白名单与单一安全对象重建双载体（B1-R2）；§4.1/SC-03 明确 `acl.ts:5874` 前置全库门禁与 `acl.ts:6094` 纵深防御边界（M1-R2）；§4.3/SC-05 改为冻结 `InquiryFeedback` 真实字段 `feedback.category` + `feedback.userAction`（M2-R2）；§4.4/SC-06 补齐可判定门禁集合与字段暴露/语义异常负控（M3-R2）；SC-04 显式要求 `jdbcInvokeCount > 0` fail-closed 与 KTX/Hive 零业务行查询计数证据（M4-R2）；§5 精确限定 P1 样本值比较基线与不可分组维度说明（M6-R2）；补齐「本条功能合同收口不表示可上线」、`lean` 夹具档与 MIP 分级声明（N1）。 |
| v0.2-draft | 2026-12-16 | 按 Codex CLI R1 审阅修订多载体安全投影、Hive/KTX 全出口、拒绝码分类、Spec 99/100 锚点与 4 画像判定。 |
| v0.1-draft | 2026-12-16 | 初稿。基于 `REQ-0247` 隔离对照实验一手证据起草；定义 `REQ-0278` 纳入 `v0.43.0` 核心能力的功能合同。终稿未确权，未获开发授权。 |
| v1.0（REQ-0137 协同注记） | 2026-12-19 | `REQ-0137` 受控分析查询形态（默认关闭）复用本文定义的受限源可见列权威边界，不在 `measures[].expr`、`filters` 或 `lucy_explain_query` 中泄露任何隐藏列存在性。 |
