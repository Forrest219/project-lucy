# UAT-SUITE-ROW-POLICY-SCOPED-METADATA 用例清单（Cases）

> 所属套件：[UAT-SUITE-ROW-POLICY-SCOPED-METADATA](./suite.md) · 夹具参考：[fixtures.md](./fixtures.md)
> 覆盖：`RSM-R0`（回归基线）+ `RSM-01`–`RSM-09`（与 Spec §7 `SC-01`–`SC-09` 一一对应）

---

## 1. 用例总表

| 用例 ID | 对应 Spec | 验证主题 | 夹具 | 验证面 | 当前状态 |
|---|---|---|---|---|---|
| `RSM-R0` | Day-0 护栏 | `row_access: all` 零回归基线 + 5 套既有测试/脚本预检 | `ID-UNRESTRICTED` | 单测 + 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-01` | `SC-01` | 受限身份 `lucy_catalog → lucy_read_source → lucy_query` 主路径闭环 | `ID-SCOPED-ROLE` | 纯 MCP（KTX + Hive） | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-02` | `SC-02` | `lucy_freshness` 纯本地 `metadata_only` 零 DB / 零上游 | `ID-SCOPED-ROLE` | 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-03` | `SC-03` | 双臂负控（E2E 臂 + 单测纵深防御臂 + 越权 + 越界零行） | `ID-SCOPED-ROLE`, `ID-UNAUTH-SRC` | 单测 + 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-04` | `SC-04` | A/B/C 递归白名单投影、本地 YAML/`ktx.yaml` 绑定与哨兵注入 `fail-closed` | `INJ-*` 全套 | 单测 + 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-05` | `SC-05` | 4 类拒绝码 × `InquiryFeedback` 真实字段与审计 `decision_reason` | `ID-SCOPED-ROLE` | 单测 + 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-06` | `SC-06` | `next_tools` 6 组本地门禁过滤与空集合降级提示 | `NT-01`–`NT-06` | 单测 + 纯 MCP | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-07` | `SC-07` | Agent `constraints`（`Role: all` + `constraints`）端到端等价性 | `ID-AGENT-CONSTRAINED` | 纯 MCP（KTX + Hive） | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-08` | `SC-08` | 5 套既有行权限测试/脚本 + `REQ-0259` 反馈测试全量同步通过 | 既有测试套件 | Vitest / Playwright / Script | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |
| `RSM-09` | `SC-09` | `row_access: all` 零回归 + `mip local` 局部对照 PASS | `ID-UNRESTRICTED` + 实际 diff | 纯 MCP + `mip local` | **PASS**（[2026-12-17](./runs/2026-12-17-req0278-lean-docker/report.md)） |

---

## 2. 逐条验收断言

### `RSM-R0` — Day-0 回归基线与预检
- **前置**：隔离 Docker `lean` 栈就绪。
- **动作**：使用 `ID-UNRESTRICTED` 调用 `lucy_catalog`、`lucy_read_source`、`lucy_freshness`、`lucy_query`，并确认既有 5 套行权限测试/脚本基线可运行。
- **通过标准**：全量身份元数据结构与查询结果无退化。

### `RSM-01`（`SC-01`）— 受限源只读元数据与查询主路径闭环
- **动作**：使用 `ID-SCOPED-ROLE` 依次调用：
  1. `lucy_catalog` 发现目标源；
  2. `lucy_read_source` 分别以规范名 `sales_orders`、别名/限定名 `mart.sales_orders` 及 Hive 源 `hive_orders` 获取只读元数据；
  3. 基于返回字段调用 `lucy_query` 执行受限范围内分组筛选发现（如按 `category` 分组统计）。
- **通过标准**：
  - `lucy_read_source` 成功返回投影后只读元数据，隐藏列 `margin_secret` 与 `enum_values` 被剥离；Hive 源完整保留合法 `physicalTable`、`partitionStatus`、`partitionKeys` 与 `jdbcInvokeCount === 0`；
  - `lucy_query` 自动注入 `forced_filters`（`region = 'East'`），仅返回 `East` 范围内聚合结果；
  - KTX 路径无 `sl_query` 调用，Hive 路径 `readAuthorizedSource` 零业务行 SQL 执行（`jdbcInvokeCount === 0`）。

### `RSM-02`（`SC-02`）— `lucy_freshness` 纯本地 `metadata_only`
- **动作**：使用 `ID-SCOPED-ROLE` 对 KTX 与 Hive 源调用 `lucy_freshness`。
- **通过标准**：
  - 返回 `mode: "metadata_only"`、`physicalDataUpdatedAt: null` 与本地 YAML `mtime`；
  - 断言上游元数据接口调用次数为 0、数据库查询次数为 0。

### `RSM-03`（`SC-03`）— 双臂负控与越权/越界隔离
- **动作**：
  1. **E2E 臂**：`ID-SCOPED-ROLE` 调用 `entity_details` 与 `sl_validate`；
  2. **单测纵深防御臂**：直接构造绕过前置检查、命中 `authorizeAndRewrite` 中 `ROW_POLICY_UNWRAPPED_TOOLS` 行策略分支（现行 `acl.ts:6121`）的测试输入调用 `entity_details` / `sl_validate`；
  3. **越权探针**：`ID-UNAUTH-SRC` 调用未授权连接/表/工具；
  4. **越界查询**：`ID-SCOPED-ROLE` 在 `lucy_query` 中查询 `region = 'Southwest'`。
- **通过标准**：
  - E2E 臂命中 `unscoped_metadata_requires_full_inventory`；
  - 单测纵深防御臂命中 `row_policy_requires_wrapped_tool`；
  - 越权调用被拒；
  - 越界 `Southwest` 查询返回 0 行（无报错泄露且无数据泄露）。

### `RSM-04`（`SC-04`）— A/B/C 递归白名单投影与哨兵注入 `fail-closed`
- **动作**：对 KTX 下行 `trimDiscoveryPayload` 出口（含 `fullInventory` 为真场景）、Hive 分流 `readAuthorizedSource` 出口与未知引擎路径依次运行 `INJ-ROW-KEYS`、`INJ-JDBC-GT0`、`INJ-HIVE-NO-READER`、`INJ-CLASSA-TYPE`、`INJ-CLASSA-FORGE`、`INJ-CLASSB-INVALID`、`INJ-GUARD-HIDDEN`、`INJ-SAMPLE-STATS`、`INJ-CLASSC-TAMPER`、`INJ-DUAL-CARRIER`、`INJ-EXPOSURE-DOWN` 及 `overlayPath` 覆盖、`ktx.yaml` `queryGuard.mode = "require"` + 合法 `requiredFilterColumns` + `recommendedWindowHint` 验证。
- **通过标准**：
  - `INJ-ROW-KEYS`、`INJ-JDBC-GT0`、`INJ-HIVE-NO-READER`、`INJ-CLASSA-TYPE`、`INJ-CLASSB-INVALID`、`INJ-CLASSC-TAMPER`、`INJ-DUAL-CARRIER`、未知引擎均返回 `isError: true`, `reason: "scoped_metadata_projection_failed"`，且 `InquiryFeedback.category === "governance"`（不退化为 `"unknown"`、不输出 `retry_same_request`）；
  - `INJ-GUARD-HIDDEN`（`queryGuard.requiredFilterColumns` 命中隐藏列 `margin_secret`）沿用既有治理 `fail-closed`（禁止静默剥离后放行）；`INJ-EXPOSURE-DOWN` 返回既有治理拒绝码 `reason: "field_exposure_unavailable"`；
  - `INJ-CLASSA-FORGE` 中合法类型伪造字符串被 Proxy 本地权威值完全覆写（响应零命中哨兵）；`INJ-SAMPLE-STATS` 中全部采样/统计键（含 Hive `toCompilerSources` 产出的 `enum_values`）与未知键被剥离，合法字段正常保留；
  - Class B 正控（`queryGuard.mode = "require"`、可见 `requiredFilterColumns: ["order_date"]`、Hive `physicalTable`/`partitionStatus`/`partitionKeys`）校验通过并保留；
  - Class C 文案/表达式以 `overlayPath > schemaPath` 为准，`recommendedWindowHint` 与 `ktx.yaml` `resolveForSource` 严格一致，引用隐藏列的度量/分段被剥离；
  - KTX 双载体 `content[].text` 与 `structuredContent` 由单一规范对象重建且深相等；Hive 单载体 `content[].text` 投影一致；KTX `sl_query === 0`，Hive `jdbcInvokeCount === 0`。

### `RSM-05`（`SC-05`）— 4 类拒绝码 × `InquiryFeedback` 冻结契约
- **动作**：分别触发 Spec §4.3 冻结的 4 类拒绝码：
  1. `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`
  2. `invalid_arguments:lucy_query:filters_string_forbidden_on_scoped`
  3. `row_policy_query_shape_forbidden`
  4. `row_policy_requires_wrapped_tool`
- **通过标准**：
  - 核对 `data.reason`、错误类型（`参数不合法` vs `权限拒绝`）、`InquiryFeedback` 真实字段（`category` 为 `"input"` 或 `"authorization"`、`userMessage`、`impact`、`userAction`，不存在虚构的 `feedback.action`）及审计 `decision_reason`；
  - 前 3 类禁止出现 `retry_same_request`；全部 4 类禁止出现同源替代工具误导文案；第 4 类（ACL denial）附带经 §4.4 过滤后的 `data.nextTools`（camelCase，与 `scope_intersection_empty.next_tools` 的 snake_case 区分）。

### `RSM-06`（`SC-06`）— `next_tools` / `data.nextTools` 6 组本地门禁过滤
- **动作**：依次在 `NT-01`–`NT-06` 夹具下触发 `scope_intersection_empty.next_tools`（snake_case）与 ACL denial `data.nextTools`（camelCase）生成。
- **通过标准**：6 组输出与 `fixtures.md` §5 精确预期数组逐项一致；当过滤后为空数组 `[]` 时，降级为联系管理员/修复配置提示。

### `RSM-07`（`SC-07`）— Agent `constraints` 端到端等价性
- **动作**：使用 `ID-AGENT-CONSTRAINED`（`Role: all` + Agent `constraints` `region = 'East'`）复跑 `RSM-01`–`RSM-04` 核心断言。
- **通过标准**：在 `lucy_read_source`、`lucy_freshness`、负控拦截与 A/B/C 投影上的表现与 `ID-SCOPED-ROLE` 完全等价。

### `RSM-08`（`SC-08`）— 5 套既有测试/脚本与 `REQ-0259` 反馈测试同步
- **动作**：运行并核验以下 6 项：
  1. `webui/server/__tests__/row-policy-ac-p1.test.ts`
  2. `webui/server/__tests__/agent-constraints-ac-p15.test.ts`
  3. `webui/server/__tests__/ac-security-eval.test.ts`
  4. `webui/tests/real-e2e/row-policy-v025.spec.ts`
  5. `webui/scripts/row-policy-automatic-enforcement.mts`
  6. `REQ-0259` 反馈单测
- **通过标准**：全部通过，无跳过核心断言，无旧拒绝文案/旧 `ROW_POLICY_UNWRAPPED_TOOLS` 预期残留。

### `RSM-09`（`SC-09`）— `row_access: all` 零回归与 `mip local` 局部对照
- **动作**：使用 `ID-UNRESTRICTED` 验证全量元数据/查询零回归；对照实际 `git diff` 核验 `row_access: all` 未命中路径零改动，并在同环境隔离 Docker 执行命中 vs 未命中 MCP 计时对照（`lucy_read_source`、`lucy_freshness`、`lucy_query` 与并发 burst）。
- **通过标准**：`row_access: all` 零回归且 `mip local` 同环境命中 vs 未命中 MCP 计时对照结论为 `PASS`。
