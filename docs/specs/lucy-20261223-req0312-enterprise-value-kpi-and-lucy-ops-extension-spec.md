# 企业价值核心指标体系（首批 8 项）与 `lucy-ops` 数据面扩展 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v0.3 |
| 需求 ID | REQ-0312 |
| 阶段 | S4.1 |
| 状态 | S4.1｜开发授权已获得（2026-12-24 委托人 xingchen 授权叠在 PR #221／REQ-0230 分支上进入运行代码开发）；运行代码与单测已交付，自 CR 见 [2026-12-24 实现 CR](../reviews/2026-12-24-req0312-implementation-cr.md)；UAT 进行中／NOT RUN；Docker 验证按委托人指示暂缓；≠ 可上线 |
| 授权边界 | 2026-12-24 委托人授权 S3 运行代码开发：严格按 Spec／Plan 推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证。开发基线叠在 REQ-0230 提交 `21aad220`。不改 KTX 上游源码，不新增 WebUI 页面／导航。X-01 独立跟踪；实跑另需授权 |
| 日期 | 2026-12-24 |
| 架构对齐 | MCP §4.1 · MCP §6.3 · AUTH-02、AUTH-06 · 治理面 §2 |
| 关联缺陷 | `LUCY-042`（P1，`lucy-ops` 治理源绕过快照重建与过滤）、`X-01`（P0，HTTP `GET` 404 误计入业务调用） |
| 关联需求 | `REQ-0218`（access_class 分类）、`REQ-0297`（黑匣子与入口访问日志） |
| Backlog | [REQ-0312 Backlog](../backlog/entries/REQ-0312-enterprise-value-kpi-and-lucy-ops-extension.md) |
| Plan | [REQ-0312 实施计划](../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md) |
| 终审记录 | [REQ-0312 S2 终审记录](../reviews/2026-12-24-req0312-v03-s2-final-review.md) |
| 实现 CR | [REQ-0312 实现自 CR](../reviews/2026-12-24-req0312-implementation-cr.md) |
| UAT 套件 | [`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS`](../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md) |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面（本 Spec 仅涉及服务端 MCP Proxy `lucy-ops` 治理源解析修复、只读 SQLite 视图与 W2 治理物化表及语义层扩展）。
- 不改变：所有既有 WebUI 路由、页面布局、导航 IA 与前端交互控件，默认不做前台浏览器验证。

## 闭口层级

- 层级：功能合同
- 本条承诺：持有 `lucy_ops_reader` 且已获目标表权限的客户端通过标准 MCP `data_query_run`（无需传顶层 `sourceName`）查询 `lucy-ops` 治理源时，自动触发原子快照重建与最新 `snapshot_id` 过滤（闭环 `LUCY-042`），且对纯遗留源误传 `gov.*` 过滤时仍严格 fail-closed 拒绝；首批 8 项企业价值核心指标中的 M1–M7 与 M8 P95 时延均可通过 `lucy-ops` 准确、可复算产出，不暴露 `question_text` 原文或凭据列，存量库幂等补列、未改原厂资产无冲突，非 `lucy-ops` 业务查询零退化。
- 本条出口：受影响场景 MIP、SC-01 至 SC-09 自动化单测与隔离 Docker `lean` 档纯 MCP 主验、管理 API 对照 UAT（`UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS` `EVKO-01`–`EVKO-15`）全绿。
- 不在本条出口：新增或改版 WebUI 价值总览页面；修改 WebUI 导航 IA；将网关 5xx 可用率强写入 `audit.sqlite`；`X-01` 独立缺陷本身的代码修复（作为前置外部依赖跟踪）；客户生产环境整版发布取证。
- 上线关系：本条收口不表示可上线。

---

## 1. 背景与目标

为支撑企业对 Lucy 平台价值的持续量化评估，本 Spec 固化委托人批准的首批 **8 项企业价值核心指标（M1–M8）** 的统一计算口径，并扩展运维问数连接 `lucy-ops` 的只读视图、治理物化表与语义层定义，使持有 `lucy_ops_reader` 且已获目标表权限的客户端均可通过标准 MCP `data_query_run` 直接、准确、可复算地获取 M1–M7 及 M8 时延指标。

本条变更**纯属数据面与 `lucy-ops` 契约扩展**，不新增 WebUI 页面，不改动导航 IA，不引入新管理台账。

---

## 2. 用户画像影响判定（依据 `docs/governance/user-personas.md`）

| 画像 | 判定 | 影响说明 | 负向补偿与验收编号 |
| --- | --- | --- | --- |
| **P1 问数方** | `＝` | 不改变业务数据连接查询路径、授权语义或响应结构；修复 `LUCY-042` 仅作用于 `connectionId === "lucy-ops"` 分支 | 无负向；`EVKO-08` 回归非 `lucy-ops` 业务查询零退化 |
| **P2 治理方** | `↑` | 新增 `ops_semantic_coverage` 与全量启用表分母，可直接定位「高频被查但缺语义」的优先治理表，不再被 `ops_map_meta.coverage_ratio`（访问图谱覆盖率）误导 | 无负向；`EVKO-06`、`EVKO-12`、`EVKO-13` |
| **P3 运维方** | `↑` | 修复 `LUCY-042` 消除治理快照跨代累加与滞后陷阱；新增 `ops_latency_daily` 提供预计算 P50/P95 时延；明确外部 5xx 可用率归属外部监控边界 | 无负向；`EVKO-01`、`EVKO-07` |
| **P4 管理层** | `↑` | 通过 `lucy-ops` 直接获取区分真人/系统的有效 DAU/MAU、交互留存率、有效问询趋势、资产激活率与权限治理健康度，消除噪声与口径歧义 | 无负向；`EVKO-02`–`EVKO-07` |

---

## 3. 首批 8 项企业价值核心指标口径冻结

| 编号 | 指标 | 冻结口径 | `lucy-ops` 主数据源 | 架构边界 |
| --- | --- | --- | --- | --- |
| **M1** | DAU、MAU、粘性 | 按类分别统计 D 日及含 D 的近 30 个 CST 日内 Q 的去重 Agent 数，粘性为两者之比 | `ops_calls` | 跨日不累加日活 |
| **M2** | 交互次月留存 | 上月与当月 Q 的 Agent 交集人数 ÷ 上月人数 | `ops_monthly_retention` | 仅 interactive 为主指标，另列 integration，不跨类匹配 |
| **M3** | 有效问询量 | 按创建时间统计 §4.2 视图行数，CST 日、周一开周、自然月 | `ops_inquiries` | 保留历史 NULL，旧 W1 汇总不作等价对照 |
| **M4** | 查数成功率、问询解决率 | Q 中 ok 占比，另按 §3.1 对有归因的查数 turn 去重 | `ops_calls` | 分别报告调用数、turn 数和缺归因调用数 |
| **M5** | 资产激活率 | 同一人口内有成功 Q 的表数 ÷ 表数，全量与已授权各算一次 | `ops_semantic_coverage` | 旧 `ops_table_adoption` 仅作授权人口对照 |
| **M6** | 语义覆盖率 | 全量和高频子集各算 done ÷ 表数，另列 partial 或 done 的比例 | `ops_semantic_coverage` | 与访问图谱覆盖率分开 |
| **M7** | 权限治理健康度 | 同快照 denied_calls ÷ raw_calls、orphan_grants ÷ grant_paths，同时给出四项原数 | `ops_map_meta` | 继承图谱口径，不套用 Q |
| **M8** | 时延、可用率 | 成功 Q 的日 P50、P95 按类输出 | `ops_latency_daily` | 5xx 可用率归网关和外部探活，不在本条出口 |

### 3.1 可复算约定

- 平台 KPI 使用无 focus、默认 trust、Asia/Shanghai（CST）、左闭右开窗口。新 W2 三源只支持上述默认 trust、无 focus 和 CST，显式非默认值在查库前返回 invalid_arguments，原源能力保持。W0 按行时间过滤，不传 `gov.*`。所有比率输出 0–1 原值，分母零返回 NULL。
- Q 以 `ops_calls` 的默认业务分类和自排除为基础，限定 `tool IN ('lucy_query','data_query_run')` 且 `call_access_class IN ('interactive','integration')`。按 event_id 计次，含 ok/error/denied/budget_stop，剔除 probe、未知类及 GET 404，历史缺类单列披露，不以当前配置回填。M1/M2 去除空 Agent。X-01 独立跟踪，记录合入状态，未合入时同样须证明 GET 404 不进入 Q，任何污染阻断通过。
- M4 在窗口内按 `(agent_id, trim(effective_turn_id))` 分组，缺任一键或空白只计调用及缺归因数。组内至少一次 `outcome='ok' AND usability_status='usable'` 即解决，失败后成功或再次失败均只算一次。仅 empty、partial、metadata_missing、unknown、not_applicable、NULL 或失败均未解决。按调用时间裁窗，不跨窗追补。此指标是可用结果代理值，不推断用户主观满意度。
- M5/M6 以同快照启用业务表三元组 `(connection_id,schema_name,source_name)` 为唯一键。成功 Q 经 `access_log_sources.access_log_id=event_id` 精确匹配，一个事件同表只计一次，多表各计一次。缺键、未匹配、停用、运维源不计，不能仅按物理名合并。按表左连接补零，历史访问后撤权仍保留在全量人口，已授权口径分子分母同时限 `is_granted=1`。
- Top 20% 仅取访问次数正数的 N 张表，按次数降序，再按三元组 SQLite BINARY 升序取前 `ceil(N/5)`，并列不扩容。N=0 时空集且覆盖率 NULL。物化 `successful_query_count` 与 `is_top20`，无需跨源联查。对照 `GET /api/sources` 的 tables 同样先筛 enabled 且排除 lucy-ops，再算 done。总览若含运维源，报告原始值和剔除差额，不强求未归一化总数相等。
- 标准 MCP 复算允许同一固定窗口分组后客户端归并。按唯一键稳定排序并验证取全，超限须切窗或分键重查并去重，禁止拿截断结果算率。W2 每项分子分母同请求同快照，禁止拼接跨代数据。

## 4. `lucy-ops` 数据面与代理层契约变更

### 4.1 前置必修：`LUCY-042` 治理源表名解析与 `gov.*` 校验顺序修复

- **现状缺陷**：
  1. `webui/server/proxy/mcp-proxy.ts:9553–9635` 仅从顶层 `record.sourceName` / `source_name` / `source` / `table` 读取源名。客户端通过 `data_query_run`（入站已归一化为 `toolName === "lucy_query"`；`lucy_explain_query` 仅生成查询计划不执行查库，保持不触发物化）以标准语义前缀（如 `measures: ["ops_agents.agent_count"]`）查询且不传顶层 `sourceName` 时，`sourceName` 为 `undefined`，直接绕过 `rebuildGovernanceSnapshotAtomic` 与 `injectSnapshotIdFilter`。
  2. `parseAndStripGovFilters(record.filters, { connectionId, sourceName })`（`mcp-proxy.ts:9575`、`gov-filters.ts:111–171`）同样依赖 `sourceName` 判定 `isOpsEvidenceLegacySource(sourceName)` 以拦截遗留源上的 `gov.*` 过滤；省略顶层 `sourceName` 查询遗留源（如 `measures: ["ops_calls.call_count"]`）时，该 fail-closed 拦截会被绕过。
- **合同所有者**：[REQ-0230 v1.0 D1–D4](lucy-20261212-ops-governance-query-snapshot-spec.md) 已冻结同一缺陷的来源解析、授权、绑定和错误恢复。本条复用该路径并扩至 3 个 W0、13 个治理源，不另建正则解析器，不代替该条开发授权或验收。基线若尚未具备该路径，T1 先核对依赖并等待相应实现合入，禁止按旧多源方案绕过。
- **裁决顺序（H01）**
  1. 校验连接别名、工具与连接预检 ACL。随后递归识别过滤形状，只允许顶层对象式 gov 控制项，嵌套 and/or（含内部 gov）、布尔复合字符串按原形状门禁拒绝 `invalid_arguments` 或 `row_policy_query_shape_forbidden`。字符串式 gov 单谓词按 `invalid_arguments:lucy_query:gov_filter_must_be_object` 拒绝。不得遍历 value/values 内容猜测来源。
  2. 按 D1 先不指定 sourceName 预解析顶层控制项，检查 `isGovFilterError` 并短路，保留是否携带 gov 的标记。只在剥离后的行条件和正式字段位做严格作用域解析，禁止 inferSingleSourceQueryArgs 兜底，保留未知项，字面量不构成引用。显式别名冲突、无法解析、治理多源或治理混查（即使带合法 gov）分别按 D1 conflict、unresolved、multi_source_unsupported 处理。纯 W0 按既有规则，携合法 gov 必拒 `invalid_arguments:lucy_query:gov_filters_not_allowed_on_legacy_ops_source`。注入前递归确认无 gov 残留。
  3. 唯一治理源补齐规范源名，拒绝客户端引用内部 snapshot_id，完成目标授权与行策略后再重建。每请求唯一绑定，最终出站核验业务过滤与单代条件顶层合取。拒绝不物化，失败、断连、成功均按 D3 释放，D4 同会话合法单源重试。保留非 ops 分支与 explain 不物化。

### 4.2 W0 视图扩展与安全门禁收口（`webui/server/proxy/audit.ts`）

1. **`ops_calls` 视图新增只读列**（均来自 `access_log` 既有非敏感原生列，不引入 PII 或凭据字段）：
   - `call_access_class`（`interactive` / `integration` / `probe`）
   - `effective_turn_id`
   - `usability_status`
   - 语义层 `ops_calls.yaml` 新增派生时间列 `call_day_cst`（`date(ts, '+8 hours')`）与度量 `query_call_count`（Q 总数）、`query_ok_count`（Q 中 ok 数）。
2. **新增 `ops_inquiries` 视图**（基于 `conversation_turns`，严格不暴露 `question_text` 原文列）：
   - 列：`turn_id`、`user_id AS agent_id`、`inquiry_access_class`、`question_source`、`created_at`、`inquiry_day_cst`（`date(created_at, '+8 hours')`）。
   - `inquiry_access_class` 为 `conversation_turns` 原生列（`CONVERSATION_TURN_CAPTURE_COLUMNS`，`audit.ts:767`）；`REQ-0218` 之前的存量历史行保持原生 `NULL`，不做静默回填。
   - **专属自排除**：按下列关系生成 EXISTS，不直接读取 `access_log.connection_id`。ops(s) 表示连接为 lucy-ops，或连接缺失且物理名命中 §4.2.3 清单。biz(s) 表示明确的非空非运维连接，或连接缺失且非空物理名未命中清单。两者均沿用同一默认业务分类，来源缺失的协议或上报行不构成业务反证。
     ```sql
     SELECT ct.turn_id, ct.user_id AS agent_id, ct.inquiry_access_class,
            ct.question_source, ct.created_at, date(ct.created_at,'+8 hours') AS inquiry_day_cst
     FROM conversation_turns ct
     WHERE ct.question_source IN ('reported_tool','reported')
       AND ct.turn_id IS NOT NULL AND trim(ct.turn_id) <> ''
       AND NOT (EXISTS (
         SELECT 1 FROM access_log al JOIN access_log_sources s ON s.access_log_id=al.id
         WHERE al.effective_turn_id=ct.turn_id AND al.user_id=ct.user_id
           AND ({{DEFAULT_USAGE_AL}}) AND ({{OPS_S}})
       ) AND NOT EXISTS (
         SELECT 1 FROM access_log al JOIN access_log_sources s ON s.access_log_id=al.id
         WHERE al.effective_turn_id=ct.turn_id AND al.user_id=ct.user_id
           AND ({{DEFAULT_USAGE_AL}}) AND ({{BIZ_S}})
       ))
     ```
     上述为 SQL 模板，三个标记整体替换为 `defaultUsageConditionSql("al").sql`、ops(s)、biz(s)，生成时缺任何谓词即失败。无关联的有效上报保留，混合 turn 只计一次。
3. **安全门禁与源清单统一派生**：
   - `OPS_EVIDENCE_FORBIDDEN_SELECT_COLUMNS`（`audit.ts:1419`）必须追加 `"question_text"`，确保视图回归测试永久阻断问数原文泄露；
   - `OPS_EVIDENCE_SELF_PHYSICAL_TABLES`（`audit.ts:1391`）、`assertOpsEvidenceViewsSafe`（`audit.ts:1516`）与 `governance-snapshot.ts:131` 中的自排除物理表集合改为从 `OPS_EVIDENCE_SOURCE_NAMES` 统一派生（含 `main.<name>` 形式），消除 12 张表硬编码漂移风险；
   - 导出 `audit.ts:2385` 既有 `percentile(values: number[], p: number): number | null` 供 `governance-snapshot.ts` 复用。

### 4.3 W1/W2 治理物化表扩展与存量库平滑迁移（`webui/server/ops-evidence/governance-snapshot.ts`）

所有布尔状态列严格使用 **`INTEGER NOT NULL`（`0` / `1`）**，不使用字符串枚举：

1. **`ops_agents` & `ops_question_kpi_agents` 补列与存量库幂等迁移**：
   - 新增 `workload_class TEXT NOT NULL DEFAULT 'interactive'`（来自 `resolveWorkloadClass(access.yaml users[].workloadClass)`，默认 `'interactive'`）与 `materialized_at TEXT NOT NULL DEFAULT ''`（UTC ISO 时间戳）。
   - **存量库升级硬要求**：因 `ensureGovernanceSnapshotTables`（`governance-snapshot.ts:280–325`）使用 `CREATE TABLE IF NOT EXISTS`，既有客户库在升级时不会自动增列；必须紧随建表语句执行幂等 `ensureColumn`（检查 `PRAGMA table_info(...)`，缺列时执行 `ALTER TABLE ... ADD COLUMN`）为两张表补齐 `workload_class` 与 `materialized_at`。
2. **新增 `ops_semantic_coverage`（W2 治理表）**：
   - 主键：`(snapshot_id, connection_id, schema_name, source_name)`
   - 列：`snapshot_id`、`connection_id`、`schema_name`、`source_name`、`physical_table`、`is_enabled INTEGER NOT NULL`（`1`）、`is_semantically_defined INTEGER NOT NULL`（`0/1`，对应 `completion !== "not_started"`）、`is_semantically_done INTEGER NOT NULL`（`0/1`，对应 `completion === "done"`）、`is_granted INTEGER NOT NULL`（`0/1`，来自同快照 `ops_grant_paths`）、`materialized_at TEXT NOT NULL`。
   - 补 `successful_query_count INTEGER NOT NULL`、`is_top20 INTEGER NOT NULL`，按 §3.1 写入。授权键取同代 ops_grant_paths 去重集合。
   - **精确数据来源**：直接复用 `webui/server/semantic-layer.ts:727` 的 `listSources(projectRoot, { skipAuthorizedCounts: true, strictSnapshot: true })`（内调 `webui/server/completion.ts` `computeCompletion(model)`，返回 `"not_started" | "partial" | "done"`），过滤 `conn !== OPS_EVIDENCE_CONNECTION_ID && enabled === true`。
3. **新增 `ops_latency_daily`（W2 治理表）**：
   - 主键：`(snapshot_id, call_day_cst, call_access_class)`
   - 列：`snapshot_id`、`call_day_cst`、`call_access_class`、`query_count INTEGER NOT NULL`、`ok_count INTEGER NOT NULL`、`p50_ms REAL`、`p95_ms REAL`、`materialized_at TEXT NOT NULL`。
   - 先按日、类别对全部 Q 分桶。`query_count` 计全部，`ok_count` 计所有 ok，另增 `duration_sample_count INTEGER NOT NULL` 计 ok 中有限非负毫秒数（含 0）。仅该样本调用 `percentile`，取升序第 ceil(p×n) 个。无有效样本的非空桶仍输出，两个分位数均 NULL。无调用不造行。
4. **新增 `ops_monthly_retention`（W2 治理表）**：
   - 主键：`(snapshot_id, month_cst, call_access_class)`
   - 列：`snapshot_id`、`month_cst`（`YYYY-MM`，北京时间）、`call_access_class`、`active_agents INTEGER NOT NULL`、`prev_month_active_agents INTEGER NOT NULL`、`retained_agents INTEGER NOT NULL`、`m2_retention_rate REAL`（当 `prev_month_active_agents = 0` 时为 `NULL`）、`materialized_at TEXT NOT NULL`。
   - **Cohort 扫描窗口冻结**：独立于短周期 `gov.calendar_days`（如 7/30 天），固定以 `window.endIso` 为锚点向前扫描最近 **6 个完整 CST 自然月**（及首月之前 1 个自然月作为 `prev_month_active_agents` 基线），令 B 为 min(endIso, asOf) 转 CST 所在月首零点（避免日历窗月底提前计入未结束月份），扫描 [B−7月,B)，输出 [B−6月,B)，当月不展示。按月及两类补齐 12 行，前置月只作基线。

### 4.4 契约、留存矩阵与内置资产平滑升级同步

- `webui/server/ops-evidence/contract.ts`：`OPS_EVIDENCE_LEGACY_SOURCE_NAMES` 追加 `ops_inquiries`；`OPS_EVIDENCE_W2_SOURCE_NAMES` 追加 `ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention`；同步更新 `OPS_EVIDENCE_FROZEN`。
- `webui/server/proxy/audit-retention.ts`：`AUDIT_RETENTION_TABLE_MATRIX` 追加 `ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention`（`class: "keep", deletable: false, expiry: "keep-as-is"`）。
- `webui/config/ops-evidence/`：同步更新 `semantic-layer/lucy-ops/_schema/main.yaml`、`ops_calls.yaml`、新建 4 份新源 `.yaml` overlay，并同步更新 `skills/lucy-ops/ops-questioning.md` 与 `wiki/lucy-ops/ops-questioning.md`。
- **存量客户零冲突升级（Spec 20261104 H5）**：修改任何既有内置文件（`_schema/main.yaml`、`ops_calls.yaml`、`skills/lucy-ops/ops-questioning.md`、`wiki/lucy-ops/ops-questioning.md`）前，必须将其修改前的 SHA-256 摘要追加登记至 `webui/server/ops-evidence/stock-digests.ts` 的 `OPS_EVIDENCE_STOCK_DIGESTS`，防止未改过内置资产的存量客户升级时误触发 `OPS_EVIDENCE_ASSET_CONFLICT`。

---

### 4.5 授权与升级（B03）

沿用 [D22](lucy-20261101-ops-evidence-askable-governance-spec.md) 和 [正式角色缺则创建合同](lucy-20261105-customer-default-system-roles-spec.md)。模板与启用清单包含全部 16 源。新装缺失角色按原规则创建，不自动绑定 Agent。存量原厂 12 表及任意定制角色均不自动写 access.yaml、不扩权，已授旧表继续可查。升级报告分别列出启用表、实际授权表和缺少的四源子集。Owner 通过既有角色管理流程核对影响身份，显式增加所需表选择器或新建最小权限角色并改绑，核验策略生效后用对应 MCP 身份复查；回退恢复原选择器或绑定。资产冲突按 H5 保留定制、报告冲突并按既有就绪门禁处理。角色缺权与资产冲突分开诊断。

## 核心流程（伪代码）

### 5. 重建时序与失效合同

1. 完成 §4.1，调用 `applyStrippedGovFilters`。为保护既有路径，在缓存键中区分原治理源与新增三源。原治理源沿用原快照内容和版本条件，不依赖新增语义读取或七个月扫描。以下语义校验及扩展写入针对新增三源，三者共享同一扩展代。在治理快照命中判断**之前**，异步读取 access、ktx 版本和语义输入。语义摘要覆盖业务 manifest、overlay 的规范相对路径及内容（排序，含新增、删除），同时包含启用集合和 §4.3 的月界 B。采用现有摘要工具，不依赖 mtime。扩展 治理版本结构、`computeGovernanceQueryKey` 及 `pointerFresh` 的一致性判定，保留现有窗口、trust、过滤、配置版本和 TTL。即使仅 overlay 改变且窗口固定也不复用旧代。
2. 未命中时在同步事务**外**执行 `const sources = (await listSources(projectRoot, { skipAuthorizedCounts: true, strictSnapshot: true })).filter(s => s.conn !== OPS_EVIDENCE_CONNECTION_ID && s.enabled)`，与配置人口、图谱、访问数据一起预读。新增仅治理使用的 strictSnapshot 模式，目录、配置、manifest 或已有 overlay 读取/解析失败不得降级为空数组或停用；允许确实不存在的可选 overlay。摘要与解析共用同份冻结字节，核对文件清单及读取完整性，保持其他调用默认行为。在读取前后和提交后发布前核对相同版本向量，复用命中返回前同样核验。读取失败、版本未知或漂移返回 `OPS_EVIDENCE_GOVERNANCE_UNREADY`，不切换指针，不以空集代替失败。允许后续请求重建。
3. `database.transaction` 回调保持同步。先写既有 W1/W2，再从同事务 grant paths 构造授权集合，绑定一个 mid 和 UTC materialized_at，按 §3–4 写三张新表。M5/M6、M8 读窗口 Q，M2 另读独立七个月范围。只同步读取 SQLite 和预读结果，不 await、不在事务中读文件。旧代清理、失败丢弃均覆盖新增表，绑定读者受保护。
4. 保留旧 W0/W1 指标语义。同步 manifest 原生列、overlay 度量与 Skill/Wiki 查询示例。示例覆盖 §3 全部公式、分母、窗口及空值，新增源至少提供按除 snapshot_id 外的业务键读取及行数度量。重建失败不得返回跨代或部分结果。

## 6. 验收标准（功能合同）

- **SC-01**（EVKO-01/11）无顶层源名的治理查询按 §4.1 单代绑定，配置更新可见，嵌套与混查拒绝顺序正确，正常行过滤保留。
- **SC-02**（EVKO-02）按类核对两日边界、30 日去重、粘性及噪声排除。
- **SC-03**（EVKO-03/14）短窗和固定窗口按 §4.3 输出六个完整月两类留存及空月。
- **SC-04**（EVKO-04）按 §4.2 核对日周月、历史 NULL、自查排除与原文不可查询。
- **SC-05**（EVKO-05）同时核对调用成功率、解决率与缺归因量。
- **SC-06**（EVKO-06/12/13）核对 §3.1 双人口激活率、全量及高频两种语义覆盖、整数标志、单独修改 overlay 后的失效与 §5 一致性。
- **SC-07**（EVKO-07）同窗图谱四项原数和两率与最新单快照一致。
- **SC-08**（EVKO-07/15）逐桶核对三种计数、两个分位数及外部可用率边界。
- **SC-09**（EVKO-08/09/10）禁止列断言、幂等升级、角色与定制保护、合法纯 MCP 路径和越权拒绝、局部性能对照通过。

**唯一通过条件**：受影响场景 MIP 通过、SC-01–09 自动化全绿且 EVKO-01–15 全部必测 PASS，无可选缺口。未执行或证据不足保持未通过，禁止以带缺口结果收口。X-01 按 §3.1 判定。此处仅定义将来验收，不授予开发、实跑或上线权限。

### MIP 分级声明

按[治理分级](../governance/spec-and-ledger-governance.md)记录 EVKO-01/07/08/12 局部对照。开工及合入前复核实际差异。扩展代的文件读取、七个月扫描及同步写存在跨请求放大风险，另须执行[受影响场景 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)（普通业务查询与重建并发、同窗重复及不同窗冷读）。保留对照、次数、分位与错误证据，缺适用实测或明显回退未修复不得收口。无需本条独立执行整版 release。当前未授权任何实跑。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)（复用既有术语「运维问数连接」「`lucy-ops`」「Agent」「语义覆盖」「只读」）。

New terms: 无新增面向 WebUI 用户的界面术语（本条不涉及 WebUI 界面改动；新增 `ops_inquiries`、`ops_semantic_coverage`、`ops_latency_daily`、`ops_monthly_retention` 为 `lucy-ops` 内部源名，沿用 `ops_*` 命名规范）。
