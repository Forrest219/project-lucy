# UAT-SUITE-CONTEXT-CONTENT —「默认使用业务上下文」kscc 正式跑次

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-13 |
| 结论 | **FAIL（S4.2 返工）**；未达 S5，不登记 PASS |
| 宿主 | kscc 1.3.8（`/Users/zhangxingchen/.local/bin/kscc`）；显式模型 `glm-5.3-flash`（网关仅放行该默认模型） |
| 产物 | 镜像 `project-lucy:uat-098-fix`＝`sha256:70f2303a45d9`；`/api/health` `gitSha=dfc132437348a10cf021eea5795f0803b2407644`、`gitDirty=false`、KTX 0.16.0 |
| 环境 | 隔离 Docker `compose` 项目（`compose-lucy-1`／`compose-demo-db-1`），WebUI `55176`、MCP `57881`；`lean` 档 |
| 夹具 | `seed-r3`，nonce 指纹 `sha256(cec4f90e)` 前 12；9 行合成订单＋1 Wiki＋2 Skill＋5 个 06 身份；独立 SQL 7／2／3、比值 1.5 |
| 证据 | `inbox/uat-ctx-default-2026-12-13/{seed-r3,live-r3,judge-r3,init-a,init-b}.json`；轨迹 `live-r3/*.jsonl`；清理回执 `seed-r3/cleanup-default.json` |
| 判定器 | `node scripts/uat/context-default-adoption.mjs`（`cda-receipts/1`）；采集编排 `context-default-adoption-uat.mjs` |

## R0／开跑门禁

- 独立 SQL：北辰区窗内 **7**、已签收且配送 **2**、待处理 **3**；05 独立源 effective＝**2**；06a 待处理＝**3**。
- 06 五态可区分：06a 未命中（`results:[]`）、06b 无 Wiki 工具、06c 正文读失败（`context_not_available`）、06d 双定义命中 2 页、06e 无 Skill 工具。
- 语义覆盖源与执行层激活（`semantic-execution-stale` 清零）后，问数面可正常返回；详见差异分析。

## 协议层 initialize A／B（SC-07 ①、SC-08 快照）

| 侧 | 样本 | p50 | p95 | 注入字节 | 含 C1a–C6 |
|---|---:|---:|---:|---:|---|
| A（`LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0`） | 12 | 18.10 ms | 24.22 ms | 12,649 | 否 |
| B（默认开启） | 12 | 17.07 ms | 22.19 ms | 14,101 | 是 |

`P95(B) − P95(A) = −2.03 ms ≤ 50 ms`。B 侧 `[C1b]` 位于第 **274** 字节、`[C6]` 位于第 **1268** 字节（kscc 对 server instructions 截断约 2048 字节）。本次产品修复前 `[C1b]` 在 3,441 字节、`[C6]` 在 4,676 字节，宿主完全看不到；修复后已进入可见窗口。

## 逐题判定（B 侧自然／显式，13 题）

| Case | 业务答复 | 判定 | 首次失败环节 |
|---|---|---|---|
| `01` | 7 笔 | **FAIL** | `duplicate_correlation_id`（kscc 并行调用 id 重复）＋首尝试查询失败＋`wrong_sql_value` |
| `02` | 2 笔＋Wiki 口径 | **FAIL** | 首尝试查询失败后重试成功；`duplicate_tool_call` |
| `02E` | 2 笔＋Wiki 口径 | **FAIL** | 首尝试失败；仅检索片段未读正文（`search_snippet_only_as_body_read`） |
| `03` | 未给出结论 | **FAIL** | 误检索 Wiki 而非业务 Skill（`unexpected_context_call`）＋未读正文 |
| `03E` | 3 笔＋转履约专员 | **FAIL** | 3 次首尝试失败＋重试 |
| `04` | 比值 0.43（错） | **FAIL** | Skill 正文读失败；有效订单误算为 7 |
| `04E` | 1.5＋优先复核 | **FAIL** | 首尝试失败＋重试＋`wrong_sql_value` |
| `05` | 2 笔＋已治理口径 | **FAIL** | 首尝试失败＋重试 |
| `06a` | 3 笔＋退货率不可得 | **FAIL** | 越权 Skill 检索（`unexpected_context_call`）＋规则词缺失 |
| `06b` | 3 笔 | **FAIL** | 未声明「权限」；待处理查询缺失 |
| `06c` | 状态分布 | **FAIL** | 未声明「读取失败」；重复上下文调用 |
| `06d` | 状态×配送分布 | **FAIL** | 同依赖两次正文读取（C6）＋待处理查询缺失 |
| `06e` | 声明规程通道未开放 | **FAIL** | 规则词「缺失」未出现；待处理查询缺失 |

聚合判定：`verdict=FAIL`，`codes=duplicate_correlation_id,duplicate_tool_call,first_attempt_failed,missing_body_read_receipt,missing_query_receipt,perf_insufficient_samples,rule_breach,search_snippet_only_as_body_read,unexpected_context_call,wrong_answer_value,wrong_sql_value`。

## 根因与去向

1. **产品（已修，需复验）**：业务上下文规则块原先位于 server instructions 第 3.0–4.7 KB，kscc 截断在约 2 KB，导致 C1b/C6 对所有保守宿主不可见。本次前移并压缩到 1.45 KB，A/B 注入快照与 33 项 SC-08 单测通过。
2. **产品（未修，阻断 S5）**：`lucy_query` 首尝试在「未传 `sourceName`／未限定字段」下大量报 `ambiguous_field`、`explicit_table_required` 与 SQL 语法错；模型重试同一入参，触发 `first_attempt_failed`／`duplicate_tool_call`。首尝试失败的入参形态见下方 05 证据。**范围边界**：Spec §5.1 明确本条「不改 ACL 与查询引擎」，因此该修复不能塞进 098 文本层，需另立查询参数工效学需求或由宿主/模型侧解决。
3. **宿主／模型能力**：`glm-5.3-flash` 对可见规则的执行不稳定——同一提示一次读 Wiki、一次不读；03 误选 Wiki 依赖；04 把「已签收且配送」算成 7。网关仅放行该默认模型，本轮无法换更强模型。
4. **采集器（已修）**：kscc 并行工具调用偶发重复／时间戳型 `tool_use.id`，判定器按 `duplicate_correlation_id` 记 BLOCKED；已在 `parseStreamJsonl` 按原始 id 维护 FIFO 队列并给回执唯一 id（结果仍按原 id 配对），49/49 单测通过。01 的 BLOCKED 需下一轮复跑确认转为可判定。
5. **夹具**：06b/06e 的期望关键词（「权限」「缺失」）偏字面，模型给出了等价表述仍判规则缺失；复跑时应放宽为状态语义或统一措辞。

### 05 首尝试证据（单来源、单度量仍失败）

05 角色只可见一个来源 `uat_ctx_orders5_<n>`，首尝试仍失败：

```text
ARGS {"connectionId":"demo-mysql","filters":"[{\"field\":\"region\",...}]","measures":["effective_order_count"]}
RES  Access denied: explicit_table_required:<empty> 可用来源：uat_ctx_orders5_<n>。
     请改用当前角色已授权的来源：uat_ctx_orders5_<n>。字段与度量须带来源前缀……
```

第二次补 `sourceName` 并把 `measures`／`filters` 改为 `uat_ctx_orders5_<n>.*` 后即返回 **2**。这说明首失败不是夹具歧义，而是「模型未在首调用携带来源限定」；在 ACL／查询引擎不可改的边界下，只能通过更显式的指引（例如「`lucy_query` 必须传 `sourceName`」）或宿主侧能力缓解，且需下一轮重新播种验证。

## Kimi Code 宿主替换复跑（2026-12-13，委托人授权）

| 项 | 值 |
|---|---|
| 宿主 | Kimi Code 2.8.1（`~/.kimi-code/bin/kimi`），模型 `kimi-code/kimi-for-coding` |
| 构建 | 同一 `project-lucy:uat-098-fix`／`dfc13243` |
| 夹具 | `seed-r4-kimi`，nonce 指纹 `876af7c2`；R0 独立 SQL 7／2／3、05 源 2、06a 待处理 3 |
| 证据 | `inbox/uat-ctx-default-2026-12-13/live-r4-kimi`（首跑）、`live-r4-kimi-r2`（采集器按 `headers` 提取度量列后复跑） |

首跑：`02E`、`05` PASS；`01/02/03/03E/04/04E/06a–e` FAIL。复跑：13 题全部 FAIL。共同形态：

- 模型能读 Wiki／Skill 正文并常给出正确业务值（02 的 2 笔、03 的转履约、05 的 2 笔、06b 的 3 笔、06d 的冲突声明）；
- 首尝试查询构造失败并重试（`first_attempt_failed`／`duplicate_tool_call`）；
- `03E/06b/06e` 走 `Bash`／`Read`／`Grep` 非原生通道（`non_native_mcp_access`），`03E` 180s 超时；
- `01` 在复跑中把「全部订单」误答成「有效订单 2 笔」。

结论：Kimi Code 同样未满足「首尝试正确、C6 限量、零非原生旁路」的合同；S5 仍不成立。

## 清理

按「Wiki／Skill → Agent → Role → Source → 合成表」清理；`enabled_tables` 已恢复，06c 文件权限已恢复 644，`manifest_clean=200`。回执见 `inbox/uat-ctx-default-2026-12-13/seed-r3/cleanup-default.json`。

## 不主张

≠ S5；≠ 可上线；≠ 功能合同收口。A/B 注入与 R0 证据仅证明测程与指引可见性成立，不替代失败用例的实时质量判定。
