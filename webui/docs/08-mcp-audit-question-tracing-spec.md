# MCP Audit Source & Question Tracing Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | MCP Audit Source & Question Tracing Spec |
| 文档类型 | Spec |
| 版本 | v0.8（2026-12-28 REQ-0341 增补工具识别与证据边界，原问询归因合同不变） |
| 撰写日期 | 2026-06-22；v0.2–v0.6 修订见 Git 历史；v0.7 修订 2026-09-03（真实并发串 Turn 证据推翻旧假设，改为 Session 优先归因并增加归因方式/置信度） |
| 委托人 | 张星晨 |
| 基于材料 | `webui/docs/07-mcp-auth-proxy-spec.md`、`webui/server/proxy/{mcp-proxy,acl,audit}.ts`、`semantic-layer/mysql-aliyun/_schema/dataforai.yaml`、2026-06-22 workhorse MCP 审计查询 |
| 适用范围 | Lucy MCP Proxy 审计增强：调用数据源正规化、问题簇推断、可选自然语言问题上报 |
| 输出位置 | `webui/docs/08-mcp-audit-question-tracing-spec.md` |

---

## 工具识别与证据边界（2026-12-28 增补）

审计写入、查询、导出、监控、问题诊断与测试取证共同遵循 [MCP 总纲 §6.6](../../docs/design/design-2026-12-11-mcp-capability-architecture-spec.md#mcp-tool-names)。请求名描述线上输入，标准名对应能力，执行名描述内部分派。禁止把执行名或标准名当作客户端输入，缺值必须标明来源与局限。新增字段、存量兼容、筛选与取证见 [REQ-0341](../../docs/specs/lucy-20261228-req0341-mcp-tool-names-spec.md)。这是开发约束，旧记录和当前接口不由文档自动变更。

## 1. 背景与问题陈述

Lucy MCP Proxy 已经记录 `access_log`，可追溯 agent、tool、tables、args 摘要、outcome、duration、token、permission snapshot 等信息。2026-06-22 对 `workhorse` 最近一小时审计复核暴露出两个缺口：

1. **数据源可查但未正规化**：当前 `access_log.tables` 能记录物理表，如 `dataforai.kx_fact_financial_amount`；`connectionId/sourceName/schema` 需要从 `args_summary` 或 semantic-layer source map 反查，不是一等审计字段。
2. **无法精确还原自然语言问题**：`lucy_turn_id` / `lucy_session_id` 已有字段，但 Hermes workhorse 当前不传；Lucy Proxy 只能看到 MCP 工具调用，默认看不到用户原始问题。

约束：**不能修改 Hermes workhorse**。因此本 spec 只要求 Lucy 自身增强，不依赖客户端改造。自然语言问题记录作为可选能力，不作为审计正确性的强制前提。

## 2. 目标与验收标准

| 目标 | 验收标准 |
|---|---|
| 调用级数据源正规化 | 每条业务 `tools/call` 日志可查询到 `connectionId/schema/sourceName/physicalTable`；来源包括 `sl_read_source`、`sl_query`、`sl_validate`、`entity_details` 和 proxy 本地工具 |
| 问题簇推断 | 即使没有 `lucy_turn_id`，系统也能把连续业务调用聚合为 `inferred_turn`，并给出开始/结束时间、涉及工具、数据源、调用数、置信度 |
| 自然语言问题可选上报 | Proxy 可在 `tools/list` 注入 `lucy_begin_question`；模型调用时写入 `conversation_turns`，但漏调不影响数据查询和审计 |
| Audit UI 可读 | 管理员可按「问题簇」查看 workhorse 问了几个问题、每个问题查了哪些数据源、触发了哪些工具调用 |
| KTX / Hermes 零改动 | 不修改 KTX 上游，不要求 Hermes workhorse 增加 header 或新 API 调用 |
| 隐私安全 | 原始自然语言问题默认不强制保存；保存时必须脱敏、限长、可关闭，并支持 retention 策略 |

## 3. Non-Goals

- 不保证 100% 还原用户原始自然语言问题；Lucy 只能记录主动上报的问题，或基于工具调用做推断。
- 不修改 Hermes workhorse、Claude Code、Codex app 等外部客户端。
- 不把自然语言问题作为 ACL 裁决输入；权限仍只由 token、role、tool、connection、table/source 决定。
- 不解析完整 SQL AST；raw query 仍按现有安全策略默认禁用或只做 best-effort 摘要。
- 不把推断问题当作事实原文。UI 和导出必须标注 `inferred` / `reported` 来源。

## 4. 总体设计

```text
MCP client
  └─ POST /mcp
      └─ Lucy MCP Proxy (:7879)
          ├─ identity / ACL
          ├─ tools/list 注入 lucy_begin_question（可选）
          ├─ tools/call 转发 KTX 或本地处理
          ├─ write access_log
          ├─ write access_log_sources
          └─ turn inference worker
               ├─ conversation_turns      # 可选自然语言上报
               └─ inferred_turns          # Lucy 基于调用簇推断
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: Turn Attribution、Attribution Mode、Attribution Confidence 的定义与用户可见约束以
[Spec 138 §3](138-lucy-query-execution-and-turn-correlation-reliability-spec.md#3-terminology-compliance) 为准。

设计分三层：

1. **Source Normalization**：把每次调用触达的数据源拆成结构化记录。
2. **Inferred Turns**：在没有上层 turn id 时，按时间和调用内容聚合为问题簇。
3. **Optional Question Reporting**：通过 proxy 注入本地 MCP 工具，允许模型主动上报自然语言问题。

## 5. 数据模型

**设计决策（access_log_id 回填）**：下表 `access_log_sources.access_log_id` 是外键，依赖写入时能拿到 `access_log` 自增插入的 `id`。现有 `writeLog()`（`audit.ts`）是 fire-and-forget，不返回 `lastInsertRowid`。本 spec 钦定方案：**`writeLog()` 改为返回插入行 id**（或新增一个 `writeLogWithSources()` 合并写入函数，二者选其一，由 Phase 1 实现时定），不得把这个决定留给实现者临场决定，避免出现两套不一致的写入路径。

### 5.1 `access_log_sources`

一条 `access_log` 可触达多张表 / source，因此使用子表。

```sql
CREATE TABLE IF NOT EXISTS access_log_sources (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  access_log_id     INTEGER NOT NULL,
  ts                TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  tool              TEXT NOT NULL,
  connection_id     TEXT,
  schema_name       TEXT,
  source_name       TEXT,
  physical_table    TEXT NOT NULL,
  extraction_method TEXT NOT NULL,
  confidence        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  FOREIGN KEY(access_log_id) REFERENCES access_log(id)
);

CREATE INDEX IF NOT EXISTS idx_als_log ON access_log_sources(access_log_id);
CREATE INDEX IF NOT EXISTS idx_als_user_ts ON access_log_sources(user_id, ts);
CREATE INDEX IF NOT EXISTS idx_als_source ON access_log_sources(connection_id, schema_name, source_name);
CREATE INDEX IF NOT EXISTS idx_als_table ON access_log_sources(physical_table);
```

字段口径：

| 字段 | 说明 |
|---|---|
| `connection_id` | KTX connection，如 `mysql-aliyun`；能从 args 或 source map 确定时填写 |
| `schema_name` | 物理 schema，如 `dataforai` |
| `source_name` | semantic-layer source，如 `kx_fact_financial_amount` |
| `physical_table` | 物理表全名，如 `dataforai.kx_fact_financial_amount` |
| `extraction_method` | `args_source_name` / `field_ref` / `query_ref` / `source_map_reverse` / `catalog` / `unknown` |
| `confidence` | `high` / `medium` / `low` |

### 5.2 `conversation_turns`

用于记录可选上报的自然语言问题。

```sql
CREATE TABLE IF NOT EXISTS conversation_turns (
  turn_id               TEXT PRIMARY KEY,
  session_id            TEXT,
  user_id               TEXT NOT NULL,
  token_hash_prefix     TEXT,
  platform              TEXT,
  client                TEXT,
  question_hash         TEXT,
  question_preview      TEXT,
  question_summary      TEXT,
  question_source       TEXT NOT NULL,
  redaction_version     TEXT,
  created_at            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ct_user_created ON conversation_turns(user_id, created_at);
```

约束：

- `question_source` 取值：`reported_tool` / `header` / `admin_import`。
- `question_preview` 默认最多 500 字，写入前脱敏。
- v0.1 不要求保存完整原文；若后续要保存完整原文，必须新增加密字段和 retention policy，不复用 `question_preview`。

### 5.3 `inferred_turns`

用于 Lucy 自身从工具调用聚类出问题簇。

```sql
CREATE TABLE IF NOT EXISTS inferred_turns (
  inferred_turn_id     TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL,
  started_at           TEXT NOT NULL,
  ended_at             TEXT NOT NULL,
  call_count           INTEGER NOT NULL,
  business_call_count  INTEGER NOT NULL,
  tool_summary         TEXT NOT NULL,
  source_summary       TEXT NOT NULL,
  question_summary     TEXT,
  confidence           TEXT NOT NULL,
  evidence_json        TEXT NOT NULL,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inferred_turn_access_logs (
  inferred_turn_id TEXT NOT NULL,
  access_log_id    INTEGER NOT NULL,
  PRIMARY KEY(inferred_turn_id, access_log_id)
);

CREATE INDEX IF NOT EXISTS idx_it_user_time ON inferred_turns(user_id, started_at, ended_at);
```

## 6. Source Normalization 规则

### 6.1 source map

复用 `acl.ts` 中现有 semantic-layer source map 逻辑：

```text
semantic-layer/<connection>/_schema/<schema>.yaml
  tables.<sourceName>.table -> <schema>.<physicalTable>
```

示例：

```text
mysql-aliyun / dataforai / kx_fact_financial_amount
  -> dataforai.kx_fact_financial_amount
```

**前置任务（实现前必须先做）**：上述映射逻辑（`loadSourceMap`、`SourceMapEntry`、内部 `sourceMap` 缓存）目前在 `acl.ts` 中是模块私有的，对外只导出收敛成物理表字符串数组的 `extractTables()`。"复用"不是直接调用现成函数，而是要求先给 `acl.ts` 新增导出面——一个返回结构化 `{connectionId, schema, sourceName, table}` 的查询函数（而不是收敛后的字符串），`mcp-proxy.ts` 才能据此填充 `access_log_sources` 的各列。

### 6.2 提取优先级

按以下顺序生成 `access_log_sources`：

1. `params.arguments.sourceName` + `connectionId`：`sl_read_source`、`sl_validate`、部分 `entity_details`，置信度 `high`。
2. `sl_query` 字段引用：从 `measures/dimensions/filters/order_by/group_by` 中识别 source/table，置信度 `high`。
3. `access_log.tables` 反查 source map：已知物理表反查 source，置信度 `medium`。
4. raw query best-effort：从 `queryTables` 中反查，置信度 `low` 或 `medium`。
5. `kx_catalog`：记录为 catalog 访问，不写具体表；或写允许 source 列表摘要到 `evidence_json`，不展开成 N 条 source 触达，避免误解为真实查数。

### 6.3 失败语义

- 数据源提取失败不得影响 MCP 请求转发。
- `access_log` 必须照常写入；源未解析时 `access_log_sources` 可为空。
- 源已解析时按源各写一行，`outcome` 为 error 同样写入。Spec 173 v0.2。
- 提取异常写入 server log，必要时在 `access_log.decision_reason` 或后续诊断表中记录，但不能暴露敏感参数。

## 7. Inferred Turn 聚类规则

### 7.1 输入范围

只聚合业务调用：

```text
included: tools/call 中的 sl_query, sl_read_source, sl_validate, entity_details, kx_catalog, wiki_search, wiki_read, ...
excluded: initialize, notifications/initialized, tools/list
```

默认 `kx_catalog` 只有在前后 120 秒内存在其他业务调用时，才并入问题簇；孤立 catalog 调用标记为 `preflight_only`，不计为正式问题。

### 7.2 v0.1 聚类算法

对同一 `user_id + token_hash_prefix` 按时间排序：

1. 忽略协议类调用。
2. 若当前业务调用距上一条业务调用 `<= 120s`，归入同一簇。
3. 若间隔 `> 120s`，开启新簇。
4. 若簇内只有 `kx_catalog`，标记为 `confidence=low`，默认不计入“问题数”主指标。
5. 若簇内包含至少一个数据承载调用（有 `access_log_sources` 或 `tables`），标记为正式 inferred turn。

**v0.25 边界**：本聚类只用于展示层重建候选分组，不是归属回绑，不得据此修改原始事件归属或把候选提升为 confirmed。聚类结果只产生 `candidate`，置信度为 `none / low`；`LUCY_TURN_INFER_GAP_MS` 的具体标定由实施 Plan 用固定回放样本确定并记录规则版本。空值原因统一使用 `not_applicable / not_collected / redacted / parse_failed / unknown / not_supported` 六值枚举，历史空白默认 `unknown / legacy_unverified`，不推定为未采集。

配置项：

| 环境变量 | 默认值 | 说明 |
|---|---:|---|
| `LUCY_TURN_INFER_GAP_MS` | `120000` | 业务调用间隔阈值 |
| `LUCY_TURN_INFER_INCLUDE_CATALOG_ONLY` | `false` | 是否把孤立 catalog 计为问题 |
| `LUCY_TURN_INFER_LOOKBACK_HOURS` | `24` | 后台增量推断回看窗口 |

### 7.3 `question_summary` 生成

Spec 173 v0.2 起，没有上报原文的推断问询摘要固定为「未上报问询原文」。表名留在 `source_summary` 和 `access_log_sources`，不再拼进摘要。只有握手的会话访问仍用「会话建立：」加客户端名。下面的 v0.1 规则不再生成摘要正文。

v0.1 采用规则摘要，不强依赖 LLM：

```text
查询 KX 财务数据：涉及利润表/收入相关 source，期间 2026，触达 kx_fact_financial_amount、kx_dim_financial_item
```

摘要输入来自：

- `source_name` / `physical_table`
- `args_summary.filters`
- `statement_type` / `amount_type` / `company_name` / `report_period` 等常见字段
- tool 序列和调用时间

后续可选接入 LLM 生成更自然的摘要，但必须保留规则证据 `evidence_json`。

## 8. Optional Question Reporting

### 8.1 本地 MCP 工具：`lucy_begin_question`

**注入条件（§15 决策 2，已按调研结果修正）**：跟 `kx_catalog` 走完全相同的机制，不是派生判断：
1. `acl.ts` 的 `DEFAULT_KNOWN_TOOLS` 新增 `"lucy_begin_question"`。
2. 管理员必须在角色的 `tools:` 里显式列出 `lucy_begin_question` 才会被任何用户看到——没有它就不出现在 `tools/list`，调用也会被 `check()` 判 `tool_forbidden`。**建议**跟 `kx_catalog` 一起列（语义上"有数据访问能力的 role 才配两者"），但这不是代码强制的约束——允许只给某个 role 配 `lucy_begin_question` 不配 `kx_catalog`（例如只想让模型上报意图、不想暴露 catalog 浏览能力的场景），两个工具的可见性门槛各自独立判定，不互相依赖。
3. `allowedToolNames()` 里 `acl.ts:769` 的可见性门槛从 `tool === "kx_catalog"` 扩成同时覆盖 `lucy_begin_question`：即使 role 配置里写了，只有 `resolved.permissions.sources.length > 0`（这个 role 至少能看到一个数据源）才会真正出现在 `tools/list`。
`mcp-proxy.ts` 端复用现成的 `visibleTools.has("lucy_begin_question")` 判断，跟 `kx_catalog` 注入是同一段 `filterAndAddAllowedTools` 逻辑的扩展，不新增判断分支。

发布配置基线补充：仓库内发布的 Lucy 数据角色模板只要包含 `lucy_query`、`lucy_read_source`、
`lucy_explain_query` 或 `lucy_freshness`，就必须显式包含 `lucy_begin_question`；模板契约测试负责
防止遗漏。该基线不改变自定义 Role 的显式 ACL 语义，也不允许启动流程静默改写客户已有的
`access.yaml`。保留配置升级时，`r1:status` 仅报告缺失角色，由管理员通过 Role Admin 的
dry-run diff 确认后再保存。

Proxy 在 `tools/list` 中注入一个本地工具：

```json
{
  "name": "lucy_begin_question",
  "description": "Optional. Call once at the beginning of a user business question to record the user's natural-language question for Lucy audit. Do not call for protocol checks or tool discovery only.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "question": { "type": "string", "maxLength": 2000 },
      "intentSummary": { "type": "string", "maxLength": 500 },
      "entities": {
        "type": "array",
        "items": { "type": "string" },
        "maxItems": 20
      }
    },
    "required": ["intentSummary"],
    "additionalProperties": false
  }
}
```

处理逻辑：

1. 不转发 KTX。
2. 生成 `turn_id = lucy_<timestamp>_<random>`。
3. 写入 `conversation_turns`。
4. 返回 `turn_id` 和提示：后续调用无需携带额外参数；Lucy 会按最近 turn 和时间窗口尝试关联。

### 8.2 与 access_log 的关联

v0.7 起采用分级归因：

1. 显式 `x-lucy-turn-id` 只有在已知 owner 与当前 identity/session 一致时才接受；未知或外来 Turn 不关联。
2. 有 Session 时，只匹配同一 `user_id + token_hash_prefix + lucy_session_id` 的 active Turn。
3. 无 Session 时，仅当当前 identity 在窗口内恰有一个 active Turn，才做 `identity_inferred/low` 弱推断。
4. 多候选、无候选或显式归属冲突均为 `unassigned/none`；业务调用可继续，审计不得伪造 Turn。

默认 attach window：`10 分钟`。

审计新增 nullable `turn_attribution_mode` / `turn_attribution_confidence`。历史行保持 null；不得批量回填为
`explicit/high`。完整契约与验收以 Spec 138 §5、§8 为准。

## 核心流程（伪代码）

```text
ON lucy_begin_question(identity, session):
  persist conversation_turn(session_id=session)
  registry.record(identity, session, turnId, now)
  audit(turnId, mode=explicit, confidence=high)

ON subsequent business call(identity, session, explicitTurnId):
  IF explicitTurnId is owned by current identity/session:
    attribution = explicit/high
  ELSE IF explicitTurnId exists:
    attribution = unassigned/none
  ELSE IF session has one latest active Turn:
    attribution = session_bound/high
  ELSE IF no session AND identity has exactly one active Turn:
    attribution = identity_inferred/low
  ELSE:
    attribution = unassigned/none
  write attribution to access_log; continue normal ACL and execution
```

### 8.3 开关

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `LUCY_ENABLE_QUESTION_TOOL` | `true` | 是否注入 `lucy_begin_question` |
| `LUCY_STORE_QUESTION_PREVIEW` | `true` | 是否保存脱敏问题摘要 |
| `LUCY_QUESTION_PREVIEW_MAX_CHARS` | `500` | 保存预览长度 |

即使关闭 `LUCY_ENABLE_QUESTION_TOOL`，Source Normalization 和 Inferred Turns 仍必须工作。

### 8.4 Retention 清理（§15 决策 4）

| 环境变量 | 默认值 | 说明 |
|---|---:|---|
| `LUCY_QUESTION_PREVIEW_RETENTION_DAYS` | `30` | `conversation_turns.question_preview`/`question_summary` 超过这个天数后被清空（行保留，敏感字段置 null），不删整行——`inferred_turns` 等派生数据可能仍引用该 turn_id |

实现为一个轻量 purge 函数（不依赖后台 cron，本项目当前没有调度基础设施）：

- `purgeExpiredConversationTurns(options?: { retentionDays?: number; dryRun?: boolean })`：清空 `created_at` 早于 `now - retentionDays` 的行的 `question_preview`/`question_summary`/`question_hash` 字段。
- 触发时机：①`lucy_begin_question` 写入成功后按比例采样 lazy 触发（默认 1%，环境变量 `LUCY_QUESTION_PREVIEW_PURGE_SAMPLE_RATE` 可调；写入失败的请求不触发，因为还没有新行需要在意）；②admin 提供 `POST /api/admin/audit/conversation-turns/purge` 手动触发，供运维主动清理或验证退役配置后是否生效。**不**挂在 `writeLog`（业务调用审计写入）路径上——那是高频热路径，每次都判断+可能触发一次全表扫描不值得，且跟 purge 的对象（`conversation_turns`）无关。触发频率 ≈ `lucy_begin_question` 调用率 × 采样率，本来就是低频可选功能,实际触发不频繁是预期行为,不是缺陷。
- 不删除整行：`turn_id` 可能被 `inferred_turns` 或审计 UI 历史视图引用，保留行结构、只清空敏感文本字段，避免外键/展示层出现悬空引用。

## 9. API 与 UI

### 9.1 Admin API

新增或扩展：

```text
GET /api/admin/audit/turns
  ?user=workhorse
  &since=2026-06-22T08:23:34.000Z
  &until=2026-06-22T09:23:34.999Z
  &source=inferred|reported|all

GET /api/admin/audit/turns/:turnId

GET /api/admin/audit/:id/sources
```

`GET /api/admin/audit/turns` 返回：

```json
{
  "ok": true,
  "data": {
    "total": 2,
    "entries": [
      {
        "id": "inf_20260622_090437_workhorse_01",
        "source": "inferred",
        "userId": "workhorse",
        "startedAt": "2026-06-22T09:04:37.568Z",
        "endedAt": "2026-06-22T09:06:28.666Z",
        "businessCallCount": 10,
        "questionSummary": "推断：查询 2026 年 KX 利润表/营业收入相关数据",
        "confidence": "medium",
        "tools": ["sl_read_source", "sl_query"],
        "sources": [
          {
            "connectionId": "mysql-aliyun",
            "schema": "dataforai",
            "sourceName": "kx_fact_financial_amount",
            "physicalTable": "dataforai.kx_fact_financial_amount"
          }
        ]
      }
    ]
  }
}
```

### 9.2 Audit UI

`/admin/audit` 增加视图切换：

- `调用明细`：现有 access log 表。
- `问题簇`：按 inferred/reported turn 展示。
- `数据源`：聚合 source/table 触达统计。

问题簇详情展示：

- 问题摘要：标注 `reported` 或 `inferred`。
- 置信度和证据。
- 业务调用列表。
- 数据源列表。
- denied/error 摘要。

UI 文案必须避免把 inferred summary 表述为用户原话。推荐：

```text
没有客户端上报的原文。问询摘要不是用户原话，涉及的数据表见明细。
```

## 10. 隐私、安全与保留策略

- 自然语言问题为可选审计信息，默认只保存脱敏预览和摘要，不保存完整原文。
- 脱敏规则至少覆盖 token、password、secret、authorization、手机号、邮箱、身份证样式字符串。
- `question_preview` 和 `args_summary` 一样，导出 CSV 时必须做公式注入防护。
- **`access_log.args_summary` 禁止自然语言副本（Spec 137）**：`lucy_begin_question`（及含 `question` / `questionPreview` / `intentSummary` 的参数）写入访问日志时必须删除这三个字段。自然语言只进入受 `LUCY_QUESTION_PREVIEW_RETENTION_DAYS` 管理的 `conversation_turns`。历史行通过带事务 maintenance 留痕的 Admin/CLI scrub 清理。权威算法见 Spec 137 §5。
- 删除 / retention：
  - `conversation_turns.question_preview` 默认保留 30 天，通过 `LUCY_QUESTION_PREVIEW_RETENTION_DAYS` 配置；清理机制见 §8.4。
  - `inferred_turns` 可长期保留，因为其来源是审计摘要而非用户原文。
- `lucy_begin_question` 不参与 ACL 放权，不得让 agent 通过该工具改变权限或绕过 deny。

## 11. 迁移与回填

### 11.1 启动迁移

`getAuditDb()` / `getDb()` 初始化时创建新表和索引。迁移必须幂等。

### 11.2 历史回填

提供一次性脚本或 admin endpoint：

```text
POST /api/admin/audit/rebuild-derived
```

能力：

1. 从既有 `access_log` 回填 `access_log_sources`。
2. 基于历史调用生成 `inferred_turns`。
3. 支持 `dryRun=true` 返回将新增的行数和样例，不落盘。

初版也可先提供 CLI/script，不暴露 UI。

## 12. 测试计划

| 层级 | 用例 |
|---|---|
| unit | `sl_read_source` sourceName -> source record |
| unit | `sl_query` measures/dimensions/filters -> 多 source record |
| unit | 物理表 `dataforai.kx_*` -> reverse source map |
| unit | protocol calls 不进入 inferred turn |
| unit | 两段业务调用间隔超过阈值 -> 两个 inferred turns |
| unit | 孤立 `kx_catalog` 默认不计为正式问题 |
| integration | `lucy_begin_question` 出现在 `tools/list` 且本地处理，不转发 KTX |
| integration | `lucy_begin_question` 后仅同 Session 业务调用可高置信关联；无 Session 唯一候选仅弱推断 |
| template contract | 所有发布版 Lucy 数据角色显式列出 `lucy_begin_question`，且该工具不进入 `table_touching_tools` |
| integration | Audit API 返回 turns + sources |
| security | question preview 脱敏、限长、CSV formula escaping |

## 13. 分阶段交付

### Phase 1：数据源正规化

- 新增 `access_log_sources`。
- 在 `acl.ts` 新增导出：结构化 source 解析函数（`{connectionId, schema, sourceName, table}`），不收敛成字符串数组（对应 §6.1 前置任务）。
- 在 `audit.ts` 改 `writeLog()` 返回插入行 id，或新增 `writeLogWithSources()` 合并写入函数（对应 §5 设计决策，二选一，本阶段定稿）。
- 在 `mcp-proxy.ts` 实现 §6.2 五级提取优先级级联——这是新代码，不是"接入"现成逻辑。
- 显式处理 `kx_catalog` 本地短路路径（不进入常规 `extractTables`/`tools/call` 转发流程，需要单独的 source 记录分支，对应 §6.2 第 5 条）。
- Admin API 支持按 log 查看 sources。
- 回填最近 7 天历史日志。

### Phase 2：问题簇推断

- 新增 `inferred_turns` / `inferred_turn_access_logs`（`proxy/audit.ts` 与 `admin/audit.ts` 两处镜像迁移，跟 Phase 1 的 `access_log_sources` 同样的重复模式）。
- 实现查询时 lazy build（不做后台 worker——本项目无调度基础设施，跟 §8.4 的理由一致）：管理端点被查询时，对 `LUCY_TURN_INFER_LOOKBACK_HOURS` 回看窗口内尚未聚类的 `access_log` 增量跑一次 §7.2 聚类算法，写入 `inferred_turns`，再返回结果。
- `GET /api/admin/audit/turns`、`GET /api/admin/audit/turns/:turnId`（§9.1）。
- Audit UI 增加「问题簇」视图（§9.2）——本轮如时间不够可以先只交付 API，UI 留给后续。

### Phase 3：可选自然语言问题上报

- 在 `mcp-proxy.ts` 按 §8.1 决策的权限条件注入 `lucy_begin_question`（复用 `allowedToolNames`），本地短路处理（不转发 KTX），写 `conversation_turns`。
- 新增 `conversation_turns` 表迁移（同样两处镜像）。
- 实现 §8.2 Session 优先关联（`LUCY_REPORTED_TURN_ATTACH_WINDOW_MS` 默认 10 分钟）：同 identity + Session 写入后续业务调用；无 Session 唯一候选只作低置信弱推断。
- 实现 §8.4 retention purge 函数 + admin 手动触发端点。
- Audit UI 标注 `reported` vs `inferred` 来源（§9.2 文案要求）。

## 14. 验收样例：workhorse 最近一小时

对于 2026-06-22 `workhorse` 最近一小时审计：

- 总 MCP 记录：`92`
- 业务调用：`21`
- 协议调用：`71`
- 数据源应正规化为：
  - `mysql-aliyun / dataforai / kx_fact_financial_amount`
  - `mysql-aliyun / dataforai / kx_dim_financial_item`
  - `mysql-aliyun / dataforai / kx_dim_company`
  - `mysql-aliyun / dataforai / kx_vw_income_statement_detail`
  - `mysql-aliyun / dataforai / kx_vw_balance_sheet_detail`
- 问题簇主指标应显示：
  - `2` 个实质数据问题簇（利润表/收入；资产负债表）
  - `kx_catalog` 预检并入后续业务簇或标注为低置信度 preflight，不单独误报为正式问题

## 15. 开放问题 — 决策记录（v0.3）

1. **并发归并风险是否需要隔离？v0.7 决策：需要，旧决策废止。** 2026-09-03 旧版审计已观测到同一 Token 下不同客户端/Session 的 Turn 污染。采用 §8.2 的 Session 优先 registry；无 Session 只允许唯一候选弱推断。暂不要求客户端新增临时参数，复用已有 MCP/`x-lucy-session-id`。
2. **`lucy_begin_question` 默认注入范围。决策：完全照搬 `kx_catalog` 的显式 allow-list 机制，不做派生豁免。** 调研确认 `kx_catalog` 在 `acl.ts` 里没有任何绕过 `allow.tools` 的特殊通道——它必须像普通工具一样被显式列在某个 role/user 的 `tools:` 数组里才能通过 `check()`；唯一的"派生条件"只出现在 `allowedToolNames()` 的可见性过滤里（`acl.ts:769`：即使列在 `allow.tools`，也只有 `resolved.permissions.sources.length > 0` 时才出现在 `tools/list`）。`lucy_begin_question` 照此办理：① 加进 `DEFAULT_KNOWN_TOOLS`；② 管理员必须在对应 role 的 `tools:` 里显式加上它（建议跟 `kx_catalog` 一起列，语义上"有数据访问能力的 role 才配两者"，但两者可见性门槛各自独立判定，代码不强制二者必须同时出现）；③ 复用 `acl.ts:769` 的同一条 `sources.length > 0` 可见性门槛（把判断条件从 `tool === "kx_catalog"` 扩成 `tool === "kx_catalog" || tool === "lucy_begin_question"`）。这样"只有真正能查数据的 role 才会看到这个工具"的效果原样达成，但走的是现有架构本来就有的显式 allow-list + 可见性门槛，不引入新的派生逻辑分支，也避免"tools/list 能看见但 tools/call 会被 tool_forbidden 拒绝"的不一致。原计划中"在 mcp-proxy.ts 派生判断"的方案已否决：`check()` 的工具白名单判定在 `kx_catalog`/`lucy_begin_question` 本地短路分支之前执行，新工具名无法绕开它，强行绕开需要在 `check()` 里开一个特殊豁免分支，反而比方案 A 改动更大、更不一致。实现见 §8.1。
3. **120 秒聚类阈值是否要 per-agent 配置？决策：v1 不做，维持全局 `LUCY_TURN_INFER_GAP_MS`。** 理由：还没有真实数据验证不同 agent 的调用节奏差异有多大；先用全局默认收集 Phase 2 上线后的实际簇分布，有证据再加 per-agent 配置面，避免无依据的过度设计。
4. **30 天 preview retention 是否过长？决策：默认值不变，但补一个目前 spec 里"可配置"却没有对应开关的缺口。** 新增环境变量 `LUCY_QUESTION_PREVIEW_RETENTION_DAYS`（默认 `30`），并设计一个轻量 purge 机制（见 §8.4）——本地单用户环境和客户部署环境用同一个默认值起步，部署侧需要更短窗口时改环境变量即可，不需要代码分支。
5. **`access_log_sources` 要不要进 CSV 导出？决策：不做（主 CSV）；正式证据包另开端点（Spec 137）。** 维持 `GET /api/admin/audit/export` 只通过 UI/API（`GET /api/admin/audit/:id/sources`）展开 sources，保持"一个 access_log 行 = 一行 CSV"的扁平语义。离线分析走独立 `GET /api/admin/audit/export-pack`（zip 内含 `access_log_sources.csv` 等），不得塞进主 CSV。

## 16. Lucy 侧 soft uplift（问询原文锦上添花）

在不修改外部 Agent 宿主、不改变 MCP 稳定性边界的前提下，Lucy 侧做三项软增强：

1. **Initialize instructions 软引导**：当当前 identity 的 `tools/list` 可见 `lucy_begin_question` 时，role-aware instructions 追加 optional 上报提示；不可见时不注入。Fallback [`webui/config/data-qa-instructions.md`](../config/data-qa-instructions.md) 含同等说明。instructions 注入失败仍 fail-open。
2. **工具发现文案**：`lucy_begin_question` description 标明 optional but recommended、`question` 优先传用户原话；`required` 仍仅为 `intentSummary`。漏调永远不阻断业务 `tools/call`。
3. **Admin 上报覆盖率**：`GET /api/admin/audit/turns` 返回 `summary.{reportedCount,inferredCount,reportedShare}`；问询记录 Tab 展示已上报 / 推断占比，并在无上报时提示原文依赖客户端可选上报。

Non-goals 不变：不强制上报、不实现 `question_source=header`、不落盘完整未脱敏原文、不改 ACL fail-closed。
