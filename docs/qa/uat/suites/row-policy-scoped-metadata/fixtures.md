# UAT-SUITE-ROW-POLICY-SCOPED-METADATA 夹具定义（Fixtures）

> 所属套件：[UAT-SUITE-ROW-POLICY-SCOPED-METADATA](./suite.md) · 夹具分级：`lean`（见 `docs/qa/uat/scale-baseline.md` §0）

---

## 1. 运行环境

- **基础栈**：单机隔离 Docker compose 演示栈（独立端口与独立临时配置目录，严禁复用生产或共享测试实例）。
- **引擎覆盖**：
  - **KTX 常规语义源**：合成销售明细源 `sales_orders`（含别名/限定名 `mart.sales_orders`，底层具备 `sl_read_source` 与 `sl_query`）。
  - **Hive 分流语义源**：合成 Hive 订单源 `hive_orders`（经 `hive/proxy-hook.ts` `resolveAndMaybeServeHiveTool` → `hive/production-context.ts` `readAuthorizedSource` 提供只读元数据，含原生 `physicalTable`、`partitionStatus`、`partitionKeys[{ name, position, type }]`、由 `toCompilerSources` 带出的 `enum_values` 测试列，以及 `jdbcInvokeCount: 0`）。
  - **未知/未证实引擎探针**：用于单测/集成注入，验证未知引擎触发 `fail-closed`（`isError: true`, `reason: "scoped_metadata_projection_failed"`）。
- **收尾要求**：测试结束后执行 `docker compose down`（保留命名卷，不加 `-v`）。

---

## 2. 身份与策略夹具

| 夹具 ID | 身份类型 | 角色策略 | Agent `constraints` | `FinalRows` | 预期工具/数据范围 |
|---|---|---|---|---|---|
| `ID-SCOPED-ROLE` | 角色受限用户 | `row_access: scoped`（`region = 'East'`） | 无 | `region = 'East'`（`≠ TRUE`） | 可查 `sales_orders` / `hive_orders` 的 `East` 行与只读元数据；`Southwest` 返 0 行；隐藏列 `margin_secret` 不可见 |
| `ID-AGENT-CONSTRAINED` | Agent 约束用户 | `row_access: all` | `region = 'East'` | `region = 'East'`（`≠ TRUE`） | 与 `ID-SCOPED-ROLE` 在 `SC-01`–`SC-04` 行为完全等价 |
| `ID-UNRESTRICTED` | 全量用户 | `row_access: all` | 无 | `TRUE` | 零回归基线，保持完整元数据与全区行访问 |
| `ID-UNAUTH-SRC` | 越权探针用户 | 未授予目标连接/表或未授予 `lucy_read_source` | 无 | 受限 | 调用未授权连接/表/工具按既定鉴权拒绝 |

---

## 3. 本地权威配置与语义 YAML 夹具

1. **`schemaPath` vs `overlayPath` 覆盖夹具**：
   - `schemaPath` 定义基础字段 `description`、`label`、`measures[].sql|expr`、`segments[].name|description|label|sql|expr` 与隐藏列 `margin_secret`。
   - `overlayPath` 覆写 `sales_orders.description` 与一个度量 `label`，用于验证 Class C 绑定以 `overlayPath` 覆盖 `schemaPath` 为权威。
   - 包含一个引用隐藏列 `margin_secret` 的度量/分段项，用于验证 Class C 剥离引用隐藏列的项。
2. **`ktx.yaml` 查询守卫夹具（正负分离）**：
   - **正例夹具**：配置 `queryGuard.mode: "require"`、`requiredFilterColumns: ["order_date"]`（仅可见列）与源级 `recommendedWindowHint`（通过 `readQueryGuardDocument + resolveForSource` 解析），验证输出中 `queryGuard.mode === "require"`、`requiredFilterColumns` 保留 `["order_date"]`、`recommendedWindowHint` 精确匹配生效配置。
   - **负例夹具（`INJ-GUARD-HIDDEN`）**：配置 `requiredFilterColumns: ["order_date", "margin_secret"]`（含隐藏列 `margin_secret`），验证按 Spec §4.2.3 沿用既有治理 `fail-closed`，禁止静默剥离隐藏列后放行。

---

## 4. 哨兵注入与故障夹具（用于 `RSM-04`）

| 夹具 ID | 注入内容 | 预期结果 |
|---|---|---|
| `INJ-ROW-KEYS` | 在顶层或深层嵌套注入 `rows` / `data` / `preview_rows` / `sample_rows` / `records` / `result_rows` | Step 1 拦截，`fail-closed`（`isError: true`, `reason: "scoped_metadata_projection_failed"`, `feedback.category: "governance"`） |
| `INJ-JDBC-GT0` | Hive 出口返回 `jdbcInvokeCount: 1` | Step 1 拦截，`fail-closed`（`scoped_metadata_projection_failed`） |
| `INJ-HIVE-NO-READER` | Hive 分流路径缺少 `context.readAuthorizedSource` | 直接 `fail-closed`（`scoped_metadata_projection_failed`），禁止落入 `compiledSqlForCall` |
| `INJ-CLASSA-TYPE` | 将 Class A 标量字段（如 `sourceName`、`freshness`）篡改为对象/数组等非法类型 | Step 2 拦截（早于 Class A 覆写），`fail-closed`（`scoped_metadata_projection_failed`） |
| `INJ-CLASSA-FORGE` | Class A 字段保持合法类型，但注入伪造哨兵字符串（如 `_meta.lucy.sourceName: "SENTINEL_FORGE"`、`freshness.note: "SENTINEL_NOTE"`） | Step 4 被 Proxy 本地权威值完全覆写，响应零命中哨兵 |
| `INJ-CLASSB-INVALID` | 注入非法 Class B 枚举/正则值（如 `queryGuard.mode: "strict_invalid"`、`partitionStatus: "bad_status"`、含非法字符或超长 >128 的标识符） | Step 4 校验拦截，`fail-closed`（`scoped_metadata_projection_failed`） |
| `INJ-GUARD-HIDDEN` | `queryGuard.requiredFilterColumns` 包含隐藏列 `margin_secret` | 沿用既有治理 `fail-closed`（禁止静默剥离后放行） |
| `INJ-SAMPLE-STATS` | 注入 `sample_values`, `samples`, `example_values`, `examples`, `enum`, `enum_values`（含 Hive `toCompilerSources` 产出）, `distinct_values`, `top_values`, `value_distribution`, `min`, `max`, `min_value`, `max_value`, `histogram` 及未知字段 | Step 3 全部剥离，合法字段正常保留 |
| `INJ-CLASSC-TAMPER` | 篡改 `description` / `label` / `measures[].expr` / `segments[].sql` / `recommendedWindowHint`，使其与本地权威 YAML 或 `ktx.yaml` 不一致 | Step 4 拦截，`fail-closed`（`scoped_metadata_projection_failed`） |
| `INJ-DUAL-CARRIER` | `content[].text` 与 `structuredContent` 投影后结构不等，或 `content[]` 含非文本块/不可解析 JSON | 多载体校验拦截，`fail-closed`（`scoped_metadata_projection_failed`） |
| `INJ-EXPOSURE-DOWN` | 模拟 `field_exposure_unavailable` 快照不可用 | 沿用既有治理 `fail-closed`（`isError: true`, `reason: "field_exposure_unavailable"`），且 `next_tools` / `data.nextTools` 门禁过滤生效 |

---

## 5. `next_tools` / `data.nextTools` 6 组门禁组合夹具（用于 `RSM-06`）

> 候选工具固定为 `["lucy_read_source", "lucy_freshness"]`；`scope_intersection_empty` 输出为 `next_tools`（snake_case），ACL denial 输出为 `data.nextTools`（camelCase），两者复用同一四重门禁过滤结果。

| 夹具 ID | `allow.tools` | `connectionId + sourceName` 能力 | 字段暴露快照 | 语义源状态 | 预期输出数组与降级 |
|---|---|---|---|---|---|
| `NT-01` | `lucy_read_source` + `lucy_freshness` | 匹配 | 健康 | 启用且存在 | `["lucy_read_source", "lucy_freshness"]` |
| `NT-02` | 仅授 `lucy_read_source`（或仅授 `lucy_freshness`） | 匹配 | 健康 | 启用且存在 | `["lucy_read_source"]`（或 `["lucy_freshness"]`） |
| `NT-03` | 两者皆未授权 | 匹配 | 健康 | 启用且存在 | `[]`，降级为联系管理员/修复配置提示 |
| `NT-04` | `lucy_read_source` + `lucy_freshness` | 不匹配 | 健康 | 启用且存在 | `[]`，降级为联系管理员/修复配置提示 |
| `NT-05` | `lucy_read_source` + `lucy_freshness` | 匹配 | `field_exposure_unavailable` | 启用且存在 | `["lucy_freshness"]`（剔除依赖字段暴露快照的 `lucy_read_source`；`lucy_freshness` 仅读本地 YAML `mtime` 保留） |
| `NT-06` | `lucy_read_source` + `lucy_freshness` | 匹配 | 健康 | 禁用或缺失 | `[]`，降级为联系管理员/修复配置提示 |
