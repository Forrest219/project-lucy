# 03 · API 契约

REST over HTTP，仅 `127.0.0.1`。所有响应为 JSON，遵循统一 envelope。

## 1. 统一响应 envelope（硬约束 · ADR-09）

成功：
```jsonc
{ "ok": true, "data": { /* ... */ } }
```
失败：
```jsonc
{ "ok": false, "error": { "code": "FORBIDDEN_PATH", "message": "...", "detail": {} } }
```

> 前端 `apiClient` **必须**先判 `ok===false` 并处理 `error`，再使用 `data`。
> 禁止在 `ok:false` 时回退渲染空/假数据（历史 bug 教训）。

错误码：`PROJECT_NOT_FOUND` `SOURCE_NOT_FOUND` `WIKI_NOT_FOUND` `FORBIDDEN_PATH`
`VALIDATION_FAILED` `KTX_CLI_ERROR` `YAML_PARSE_ERROR` `BAD_REQUEST` `INTERNAL`
`WORKLOAD_CAPACITY_BUSY`（HTTP 429，`Retry-After: 1`；重任务容量繁忙，用户提示「任务较多，请稍后重试。」；无副作用，显式重试）。
`SERVICE_DRAINING`（HTTP 503；整实例关停排空中拒绝新业务请求；用户提示「服务正在停止接收新请求，请在服务恢复后重试。」；**不**返回固定 `Retry-After`；写请求不得自动重放；恢复后显式重试。探针 `/api/livez`／`/api/readyz`／`/api/health` 不走此业务准入：`DRAINING` 时 `readyz` 503，监听仍在则 `livez` 200，`health` 保持原诊断语义）。

## 2. 端点总览

> 地址粒度按 ADR-02 修正：表 = `connectionId + schema + table`（README 旧版用 `connectionId/sourceName`，已废弃）。

```text
GET  /api/health
GET  /api/version                                 # 进程身份只读探测（版本／git／捆绑 KTX；无鉴权）
GET  /api/livez                                   # K8s liveness：进程存活（恒 200；无鉴权）
GET  /api/readyz                                  # K8s readiness：WebUI＋MCP 就绪（未就绪 503；无鉴权）
GET  /api/openapi.json                            # 公开可读 Admin OpenAPI（无密钥；仅 GET）
GET  /api/project
GET  /api/sources
GET  /api/sources/:conn/:schema/:table
PUT  /api/sources/:conn/:schema/:table         # body.dryRun 控制预览/落盘
POST /api/sources/:conn/:schema/:table/validate
POST /api/sources/:conn/:schema/:table/import
POST /api/schema-manifests/:conn/:schema/tables   # P1-90: create-only 按表追加（默认 dryRun）
GET  /api/sources/:conn/:schema/:table/versions
GET  /api/sources/:conn/:schema/:table/versions/:versionId
POST /api/sources/:conn/:schema/:table/versions/:versionId/restore/preview
POST /api/sources/:conn/:schema/:table/versions/:versionId/restore

GET  /api/wiki
GET  /api/wiki/:key
GET  /api/wiki/:key/raw
PUT  /api/wiki/:key
POST /api/wiki/upload/preview
POST /api/wiki/upload/commit
GET  /api/wiki/directories
POST /api/wiki/directories
POST /api/wiki/directories/rename/preview
POST /api/wiki/directories/rename
DELETE /api/wiki/directories/:path
DELETE /api/wiki/:key
POST /api/wiki/:key/move/preview
POST /api/wiki/:key/move
GET  /api/wiki/:key/versions
GET  /api/wiki/:key/versions/:versionId
POST /api/wiki/:key/versions/:versionId/restore/preview
POST /api/wiki/:key/versions/:versionId/restore
GET  /api/wiki/:key/access
POST /api/wiki/:key/access/preview
PUT  /api/wiki/:key/access
POST /api/wiki/access/batch/preview
POST /api/wiki/access/batch/commit
GET  /api/wiki/access/batches/:operationId

GET  /api/diff
POST /api/validate-changed

GET  /api/joins/candidates                       # .ktx-ui sidecar
PUT  /api/joins/candidates

GET  /api/connections
POST /api/connections                            # Spec 124 Phase A: create connection (dryRun:true default; one-shot secret write)
GET  /api/connections/:connId/tables
GET  /api/connections/:connId/live-schemas       # Owner on-demand read-only DB catalog (Spec 107)
PUT  /api/connections/:connId/enabled-tables     # default dryRun
GET  /api/connections/:connId/partition-guard    # REQ-0222: read Lucy-private partition_guard mode (off|warn)
PUT  /api/connections/:connId/partition-guard    # REQ-0222: set partition_guard (admin; no WebUI; illegal→off)
POST /api/connections/:connId/remove             # Spec 127: delete connection (dryRun:true default; optional deleteSecret/deleteAssets)
POST /api/connections/:connId/schemas            # add schema metadata to existing connection
POST /api/connections/:connId/schemas/remove     # remove schema from connection (dryRun:true default; prunes enabled_tables prefix; optional deleteManifest/deleteOverlays)
POST /api/connections/:connId/endpoint          # Spec lucy-20261101: 就地改服务器地址（dryRun:true 默认；写锁 + 连通测试，失败回滚）
POST /api/connections/:connId/test
POST /api/connections/:connId/ingest
GET  /api/connections/ingest-runs
POST /api/connections/:connId/schema-structure
GET  /api/connections/:connectionId/import-scope
GET  /api/connections/:connId/live-tables         # Spec 190: Schema-level live table list
GET  /api/connections/:connId/table-diff          # Spec 190: reconciliation state + change events
GET  /api/connections/:connId/table-structure-diff # Spec 190: on-demand column-level deep check
GET  /api/connections/:connId/discovery           # Spec 190: continuous discovery status
PUT  /api/connections/:connId/discovery           # Spec 190: owner-only discovery configuration

POST /api/catalog/reload
GET  /api/catalog/reloads
POST /api/catalog/assets/validate
POST /api/catalog/assets/upload
GET  /api/catalog/assets/uploads
GET  /api/catalog/assets/schema-manifest

GET    /api/eval/domains
GET    /api/eval/domains/:domain
GET    /api/eval/cases/:domain
GET    /api/eval/cases/:domain/:caseId
POST   /api/eval/cases/:domain
PUT    /api/eval/cases/:domain/:caseId
DELETE /api/eval/cases/:domain/:caseId
POST   /api/eval/cases/:domain/:caseId/confirm-review
POST   /api/eval/suites/import
GET    /api/eval/suites/:domain/download
POST   /api/eval/results/import
POST   /api/eval/runs
GET    /api/eval/runs
GET    /api/eval/runs/:runId
GET    /api/eval/runs/:runId/results
GET    /api/eval/runs/:runId/artifact
GET    /api/eval/runs/:runId/compare
POST   /api/eval/runs/:runId/cancel
GET    /api/eval/runs/:runId/stream
GET    /api/eval/monitor/trend
GET    /api/eval/monitor/top-failures
GET    /api/eval/monitor/drift-distribution
GET    /api/eval/monitor/config
PUT    /api/eval/monitor/config
GET    /api/eval/monitor/threshold
PUT    /api/eval/monitor/threshold
GET    /api/eval/monitor/field
GET    /api/eval/security-candidates
POST   /api/eval/security-candidates/extract
POST   /api/eval/security-candidates/:id/review
POST   /api/eval/security-candidates/:id/promote/preview
POST   /api/eval/security-candidates/:id/promote

GET    /api/eval/field-questions
POST   /api/eval/field-questions/extract
POST   /api/eval/field-questions/:id/promote
POST   /api/eval/drafts/from-journey

POST   /api/connections/probe

GET    /api/skills
GET    /api/skills/:domain/:name
POST   /api/skills/preview
POST   /api/skills/:domain/:name/preview
POST   /api/skills/validate
POST   /api/skills/reload
POST   /api/skills/export

GET    /api/admin/tokens
GET    /api/admin/audit/query-artifacts
GET    /api/eval/runs/summary
GET    /api/r1/observability
GET    /api/help/handbook
GET    /api/help/nav
GET    /api/help/pages/:pageId
GET    /api/help/llms.txt
GET    /api/help/llms-full.txt
GET    /api/help/search
GET    /api/help/diagrams/:id
GET    /api/help/guide/*

POST   /api/semantic-assets/validate
POST   /api/semantic-assets/publish
GET    /api/semantic-assets/releases
GET    /api/semantic-assets/publish-authority   # REQ-0225 只读：证据链结论＋原因＋恢复动作（不自动恢复）
GET    /api/semantic-assets/releases/export.csv
GET    /api/semantic-assets/releases/:id/status
POST   /api/semantic-assets/releases/:id/retry-semantic-execution
GET    /api/admin/semantic-execution/status
POST   /api/admin/semantic-execution/recover
GET    /api/semantic-assets/releases/export.csv
POST   /api/semantic-assets/releases/:id/restore/preview
POST   /api/semantic-assets/releases/:id/restore
GET    /api/semantic-assets/releases/:id/restore-package
GET    /api/semantic-assets/releases/:id/restore-index-scope
POST   /api/semantic-assets/releases/:id/restore-retry-index
POST   /api/semantic-assets/export
GET    /api/semantic-assets/exports/:exportId/download
POST   /api/semantic-assets/reindex
POST   /api/semantic-assets/scopes
POST   /api/semantic-assets/check
GET    /api/semantic-assets/operations/:id
POST   /api/semantic-assets/operations/:id/cancel
GET    /api/semantic-assets/operations/:id/report.csv
GET    /api/semantic-assets/plans/:validationId
GET    /api/semantic-assets/overlays                 # P1-91: per-table overlay 只读盘点（conn 可选）
DELETE /api/semantic-assets/overlay/:conn/:sourceName  # P1-91: 受控删除（dryRun 默认 true）

GET    /api/publish-workbench/evidence

GET    /api/admin/agents
GET    /api/admin/agents/statistics
POST   /api/admin/agents
GET    /api/admin/agents/:userId
PATCH  /api/admin/agents/:userId
DELETE /api/admin/agents/:userId
GET    /api/admin/agents/:userId/effective-permissions
POST   /api/admin/agents/:userId/tokens
POST   /api/admin/agents/:userId/tokens/:label/renew
DELETE /api/admin/agents/:userId/tokens/:label
GET    /api/admin/access-write-status/:operationId
GET    /api/admin/roles
GET    /api/admin/roles/:roleId
GET    /api/admin/roles/:roleId/context-access
GET    /api/admin/row-policy/views/filter-options
GET    /api/admin/row-policy/downgrade/scan
GET    /api/admin/row-policy/checkpoint
GET    /api/admin/diagnostics/causal
GET    /api/admin/diagnostics/incident-bundle
GET    /api/admin/diagnostics/runtime-summary
POST   /api/admin/roles/_preview
POST   /api/admin/roles/preview-row-policy
POST   /api/admin/roles/:roleId/copy
POST   /api/admin/row-policy/downgrade/enter
POST   /api/admin/row-policy/downgrade/convert
POST   /api/admin/row-policy/downgrade/complete
POST   /api/admin/row-policy/checkpoint
POST   /api/admin/row-policy/checkpoint/preview-cutover
POST   /api/admin/row-policy/checkpoint/cutover
GET    /api/admin/config-audit
GET    /api/admin/config-audit/export.csv
GET    /api/admin/audit
GET    /api/admin/audit/status
GET    /api/admin/audit/sources
GET    /api/admin/audit/:id/sources
GET    /api/admin/audit/export
GET    /api/admin/audit/export-metadata
GET    /api/admin/audit/export-pack
GET    /api/admin/audit/turns
GET    /api/admin/audit/turns/export
GET    /api/admin/audit/turns/:turnId
GET    /api/admin/audit/facets
POST   /api/admin/audit/conversation-turns/purge
POST   /api/admin/audit/args-summary/scrub
GET    /api/admin/audit/:id/effective-association
GET    /api/admin/audit/association-revisions
POST   /api/admin/audit/association-revisions
GET    /api/admin/audit/export-inquiry-pack
GET    /api/admin/audit/v2/export-metadata
GET    /api/admin/audit/export-v2
GET    /api/admin/audit/export-pack-v2
GET    /api/admin/audit/reconciliation/inquiries/:turnId
GET    /api/admin/audit/reconciliation/usage
GET    /api/admin/audit/reconciliation/export
GET    /api/admin/trace/events
POST   /api/agent-audit/events
GET    /api/admin/mcp-tools
POST   /api/admin/mcp-playground/acl-preview
POST   /api/admin/mcp-playground/live-smoke
GET    /api/admin/mcp-runtime/status
POST   /api/admin/mcp-runtime/canary
POST   /api/admin/mcp-runtime/reload
GET    /api/admin/governance/overview
GET    /api/admin/governance/agents
GET    /api/admin/governance/roles
GET    /api/admin/governance/tokens
GET    /api/admin/governance/denials
GET    /api/admin/governance/risk-review
POST   /api/admin/governance/risk-review/:id/review
GET    /api/admin/governance/release-readiness-package
GET    /api/admin/ui-usage/overview
POST   /api/admin/ui-usage/page-view
GET    /api/admin/ui-usage/catalog-navigation
POST   /api/admin/ui-usage/catalog-navigation-event
GET    /api/ops/call-monitor
GET    /api/admin/governance/overview
GET    /api/admin/governance/agents
GET    /api/admin/governance/roles
GET    /api/admin/governance/tokens
GET    /api/admin/governance/denials
GET    /api/admin/policy-runtime

GET    /api/eval/security-candidates
POST   /api/eval/security-candidates/extract
POST   /api/eval/security-candidates/:id/review
POST   /api/eval/security-candidates/:id/promote/preview
POST   /api/eval/security-candidates/:id/promote

POST /mcp                                      # MCP proxy, port 7879
```

## 3. 端点细节

### 探针：`GET /api/livez` / `GET /api/readyz` / `GET /api/health` / `GET /api/version`

四者均无鉴权，供进程／编排探针与运维观测：

| 路径 | 语义 | 成功 | 未就绪 |
| --- | --- | --- | --- |
| `GET /api/livez` | 进程存活（liveness） | 恒 `{ "ok": true }`／200 | 无（进程在即应答） |
| `GET /api/readyz` | 服务可接流量（readiness；含 MCP listen 对齐，见 P1-46；P1-63 `DRAINING` 亦 503） | `{ "ok": true, "data": …, "diagnostics": … }`／200 | `{ "ok": false, "reason": "warming_up"\|"draining", "data": …, "diagnostics": … }`／503 |
| `GET /api/health` | 诊断快照（依赖、event-loop 等；**不是** K8s readiness 合同） | `{ "ok": true, "data": …, "diagnostics": … }`／200 | 见依赖降级字段；主路径仍可能 200 |
| `GET /api/version` | 进程身份只读探测（构建期固定，REQ-0238） | `{ "ok": true, "data": { "lucyVersion", "gitSha", "gitDirty", "bundledKtxVersion" } }`／200 | 无 |

P1-61：四个探针的请求处理路径**不**触发文件／SQLite／子进程／网络诊断读取；`data` 来自后台周期采集的内存快照（`/api/health` 的 `eventLoop` 仍为进程内直方图，纯内存；`/api/version` 仅读构建期固定的 `processIdentity`）。后台至多每 10 秒启动一轮采集、单在途、5 秒真实截止；响应**不**等待采集中的 Promise。

`diagnostics` 是 `data` 的**兄弟字段**（不改变 `data` 既有含义与字段），形状：

```jsonc
{
  "observedAt": "2026-11-19T12:00:00.000Z", // 最近一次**完整成功**采集的 UTC 墙钟；尚无成功采集时为 null
  "ageMs": 1234,                              // 相对该次成功采集的单调时钟年龄（毫秒）；尚无成功采集时为 null
  "freshness": "fresh"                        // "unknown" | "fresh" | "stale"
}
```

| `freshness` | 含义 |
| --- | --- |
| `unknown` | 进程尚无完整成功采集；`observedAt`／`ageMs` 均为 `null`；不得据此伪造 `data.status=ok` |
| `fresh` | 最近成功采集仍在 30 秒内，且之后无失败／超时／配置代次作废 |
| `stale` | 首次失败／超时即立即陈旧（保留原 `observedAt`，不用请求时间冒充）；或距最近成功采集超过 30 秒；或 project／配置代次已切换。下一轮完整成功采集后才恢复 `fresh` |

`data.status`（`ok`／`degraded`）仍只表示**采集时点**的依赖汇总语义；**不**因 `diagnostics.freshness` 为 `unknown`／`stale` 而单独改写。诊断快照**不得**用于鉴权、吊销宽限或 fail-closed 旁路。

### `GET /api/openapi.json`
公开可读的 Admin OpenAPI 文档（无登录、无密钥；**仅 GET**）。机器可读枚举登录、Agent／Role／Token 开通相关 operation（含 per-operation `dryRun` 语义）。响应为 OpenAPI JSON 文档本体，**不**包在统一 envelope 里。契约与验收见 [`docs/specs/lucy-20261103-admin-api-agent-discoverability-spec.md`](../../docs/specs/lucy-20261103-admin-api-agent-discoverability-spec.md)。

### `GET /api/project`
返回项目根、连接列表（**剥离 password 值**）、schema 列表，以及 public MCP endpoint runtime 配置。
```jsonc
{ "ok": true, "data": {
  "root": "/Users/forrest/Projects/project-lucy",
  "connections": [{ "id": "mysql-aliyun", "driver": "mysql", "passwordSource": "file", "schemas": ["dataforai"] }],
  "ktxAvailable": true,
  "mcpEndpoint": {
    "url": "https://lucy.example.com/mcp",
    "status": "configured",
    "source": "env",
    "configured": true,
    "diagnostics": []
  }
}}
```

`mcpEndpoint` 字段是 M18 起所有 WebUI 页面渲染和复制 MCP 配置片段的唯一事实源。前端禁止从 `window.location`、`Host` header 或其他浏览器信号推断 endpoint。

| `status` | 含义 | `url` | UI 表现 |
|---|---|---|---|
| `configured` | `LUCY_PUBLIC_MCP_URL` 存在且合法（http/https，可解析） | 配置值 | 正常展示，允许复制 endpoint 与 MCP config；可选带 `MCP_PATH_RECOMMENDED` diagnostic（pathname 不以 `/mcp` 结尾） |
| `fallback` | 未设置 `LUCY_PUBLIC_MCP_URL` | `http://127.0.0.1:7879/mcp`（本地开发默认） | 展示本地默认，附带 `MISSING_PUBLIC_MCP_URL` diagnostic；允许复制供本地 npm 开发，但 **不计** MCP / 部署就绪；onboarding 与 token 页面标明不可用于客户交付 |
| `invalid` | `LUCY_PUBLIC_MCP_URL` 存在但非法（非绝对 URL / 非 http/https） | `null` | 不生成可复制 MCP config；展示 diagnostic 提示修复 runtime 配置 |

`diagnostics` 是诊断数组，元素结构为 `{ code, message }`。常见 code：

- `MISSING_PUBLIC_MCP_URL`
- `INVALID_PUBLIC_MCP_URL`
- `UNSUPPORTED_PUBLIC_MCP_PROTOCOL`
- `MCP_PATH_RECOMMENDED`（仅 informational，status 仍为 `configured`）

后端不会从 `Host` / `X-Forwarded-*` 推断 endpoint；只读取环境变量 `LUCY_PUBLIC_MCP_URL`，未设置时使用 `http://127.0.0.1:7879/mcp` 作为本地开发 fallback。`LUCY_PROXY_HOST` / `LUCY_PROXY_PORT` 控制的是 MCP proxy 的内部监听地址，与 `LUCY_PUBLIC_MCP_URL` 是不同的两个变量。

### `GET /api/sources`
扫描全部 `_schema/*.yaml`，返回逐表目录摘要（供 Catalog）与本地 Schema Manifest 文件摘要。
```jsonc
{ "ok": true, "data": {
  "tables": [{
    "conn": "mysql-aliyun", "schema": "dataforai", "table": "superstore_orders",
    "qualifiedName": "dataforai.superstore_orders",
    "filePath": "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
    "columnCount": 8, "hasTableDesc": true, "hasGrain": false,
    "measureCount": 0, "joinCount": 2, "wikiRefCount": 0,
    "completion": "partial", "mtime": "2026-06-15T08:00:00Z",
    "enabled": true,
    "authorizedAgentCount": 3,
    "semanticUpdatedAt": "2026-07-01T10:30:00Z",
    "semanticUpdatedAtSource": "overlay"
  }],
  "manifestSchemas": [{
    "conn": "mysql-aliyun", "schema": "dataforai",
    "filePath": "semantic-layer/mysql-aliyun/_schema/dataforai.yaml",
    "tableCount": 3, "mtime": "2026-06-15T08:00:00Z"
  }]
}}
```

- `mtime`：该表所在 Schema Manifest 文件的文件修改时间，保留兼容；不要在 UI 中直接命名为“最近更新”。
- `qualifiedName`：Manifest 中声明的物理表名；连接概览用它与 `ktx.yaml enabled_tables` 对齐。
- `enabled`：该表是否出现在对应 Connection 的 `enabled_tables`。语义覆盖 / Catalog 默认范围只统计 `enabled === true`（Spec 104）；本接口仍返回 Manifest 全量。
- `manifestSchemas`：本地实际存在并可解析的 Schema Manifest 文件列表；用于连接概览按第一手文件事实统计 `缺 Manifest 的 Schema` 与 `本地表目录`。
- `authorizedAgentCount`：启用 Agent 中，有效权限包含当前 Source 的 Agent 数量。禁用 Agent 不计入，只返回数量。
- `semanticUpdatedAt`：该表语义资产更新时间，取 Schema Manifest 与表级 semantic overlay 文件修改时间中的较晚者；overlay 不存在时取 Schema Manifest。
- `semanticUpdatedAtSource`：`semanticUpdatedAt` 的来源，取值为 `manifest` 或 `overlay`。

### `GET /api/sources/:conn/:schema/:table`
```jsonc
{ "ok": true, "data": {
  "model": { /* TableModel，见 04-data-model.md */ },
  "rawYaml": "tables:\n  superstore_orders:\n    ...",
  "completion": "partial"
}}
```

> 查询参数 `?format=manifest` 当前服务端未消费、静默忽略不报错（OQ-1 裁定）；整库 Manifest 读取走 `GET /api/catalog/assets/schema-manifest`（见 §4「Catalog Reload 与 Manifest 上传」）。

### `PUT /api/sources/:conn/:schema/:table`
请求体白名单顶层键：`patch`、`dryRun`、`restoredFromVersionId`；含合同外顶层字段（如 `yaml`／`model`）→ `400 INVALID_SOURCE_PATCH_BODY`，消息指明正确字段（`patch.tableDescription` 等），响应含顶层 `data: { unknownKeys, allowedKeys, nextSteps }`，`nextSteps` 为字符串数组的机器可读下一步。dryRun 与落盘同样校验。

```jsonc
{ "patch": { /* TablePatch */ }, "dryRun": true }
```

`TablePatch` 字段与落点（详见 04-data-model.md §3）：

| 字段 | 类型 | 写入位置 |
|---|---|---|
| `tableDescription` | `string?` | Manifest `descriptions.human`（既有行为不变；保留 `descriptions.db`/`descriptions.ai` 子键） |
| `columns[].description` | `{ name, description? }[]` | Manifest 列描述（合并保留既有 `pk`/`nullable`） |
| `grain` | `string[]?` | overlay（`semantic-layer/<conn>/<table>.yaml`） |
| `measures` | `Measure[]?` | overlay |
| `segments` | `Segment[]?` | overlay |
| `joins` | `Join[]?` | Manifest（仅 confirmed/formal 写正式 YAML，见 04-data-model.md） |

响应分支：

- `dryRun:true`（默认）→ 不落盘，返回 `{ diff, proposedYaml, files, noChanges }`；零变更时 `noChanges:true` 且 `diff`/`proposedYaml`/`files` 为空；有变更 `noChanges:false`。
- `dryRun:false` 且补丁无实际变更（零文件预览）→ `200 { written:false, noChanges:true, writtenFiles:[], validation, changedFiles }`；不创建版本快照、不登记 changedSources、不触发显示缓存失效。
- `dryRun:false` 且有实际写入 → `200 { written:true, noChanges:false, writtenFiles, validation, changedFiles, version }`；`writtenFiles` 为本请求实际写入的仓库相对路径列表（如 `semantic-layer/<conn>/_schema/<schema>.yaml`）。

> `changedFiles` 是 `git diff --name-status -- semantic-layer wiki .ktx-ui` 的工作树白名单目录脏文件列表，**不是**本请求写入清单；本请求写入清单看 `writtenFiles`。

非法路径 → `403 FORBIDDEN_PATH`；YAML 解析失败 → `422 YAML_PARSE_ERROR`。

### `POST /api/sources/:conn/:schema/:table/import`
导入当前表的 YAML 片段，供表语义资产工作台的 `导入 YAML -> dry-run -> 保存` 主链路使用。

请求体白名单顶层键：`yaml`、`dryRun`、`sourceFileName`、`restoredFromVersionId`；含合同外字段（如 `patch`／`model`／`confirmOverwrite`）→ `400 INVALID_SOURCE_PATCH_BODY`，同理（消息指明导入请传 `yaml` 字段，`data.nextSteps` 数组）。

请求：
```jsonc
{ "yaml": "table: dataforai.superstore_orders\n...", "dryRun": true }
```

- `yaml` 可以是单表 YAML 片段，也可以是包含 `tables.<table>` 的 Schema YAML。

分流规则（2026-08-25 P0/P1 + 2026-11-26 P1-89 D3a 修订）：

- 导入 YAML 为 Schema Manifest 文档（含 `tables.<table>`）或结构片段（仅 `descriptions`/`columns`/`joins`，不含 `grain`/`measures`/`segments`）→ 全量合并入 Schema Manifest（columns 合并保留既有 `pk`/`nullable`）。
- 业务 source 导入（扁平 YAML 含 `grain`/`measures`/`segments` 任一）→ overlay 照常写入；表级 `descriptions` **豁免合并入 Manifest**（D3a，新行为）；`columns`/`joins` 仍被保护性丢弃（防冲掉 Manifest `pk`），且响应 `warnings` 输出 `[{ code:"IMPORT_SCHEMA_KEYS_IGNORED", keys:["columns",...], hint:"业务 source 导入（含 grain/measures/segments）时 <keys> 不写入 Manifest；结构片段（仅 descriptions/columns/joins）导入或 PUT patch 可写" }]`。
- 业务 source 导入无任何 schema 键 → overlay-only，`warnings: []`。

响应分支：

- `dryRun:true`（默认）→ 不落盘，返回 `{ diff, proposedYaml, files, noChanges, warnings }`。
- `dryRun:false` 且零变更 → `200 { written:false, noChanges:true, writtenFiles:[], validation, changedFiles, warnings }`。
- `dryRun:false` 且有实际写入 → `200 { written:true, noChanges:false, writtenFiles, validation, changedFiles, version, warnings }`；`writtenFiles` 语义同 PUT。

> 非阻断提示统一 `warnings: [{ code, ... }]`（D8 信封约定，见下）。

约束：

- 该接口只处理当前表在 Schema Manifest 中的节点；不导入、不覆盖其他表。
- 空 YAML → `400 INVALID_IMPORT_YAML`。
- 导入 YAML 不包含当前表 → `404 SOURCE_NOT_FOUND`（P1-90 起，`data.nextSteps` 含 `"POST /api/schema-manifests/<conn>/<schema>/tables"` 指引：全新表走 create-only 按表追加端点；import 仍为 update-only）。
- YAML 解析失败 → `422 YAML_PARSE_ERROR`。

#### 语义层写接口统一响应信封（D8）

`PUT /api/sources/:conn/:schema/:table` 与本接口等语义层写接口统一遵守：

1. 写接口用 `written`＋`noChanges`＋`writtenFiles`，删接口用 `deleted`＋`noChanges`＋`deletedFiles`。
2. dryRun 统一含 `diff`、`files`、`noChanges`。
3. 请求体／查询参数含合同外字段一律 `400`（各端点使用自身清晰错误码并携带合法字段清单）。
4. 机器可读下一步：错误响应 `data.nextSteps: string[]`、成功响应 `nextSteps: string[]`，禁止另造单数字段名。
5. 非阻断提示统一 `warnings: [{ code, ... }]`。

### `POST /api/sources/:conn/:schema/:table/validate`
```jsonc
{ "ok": true, "data": { "ok": true, "exitCode": 0, "stdout": "...", "issues": [] } }
```
后端调用约定：`execFile('ktx', ['sl', 'validate', table, '--connection-id', conn], { cwd: projectRoot })`。
`table` 必须是 `ktx sl --connection-id <conn>` 列表中的短 `name`；不要传 `schema.table` 或 `conn/table`。
若同一 connection 下出现短名冲突，返回 `409 BAD_REQUEST` 并提示人工处理。

CLI 不可用 → `KTX_CLI_ERROR`（区别于 `VALIDATION_FAILED`）。

### Table YAML 版本记录与恢复（M54）

`PUT /api/sources/:conn/:schema/:table` 和 `POST /api/sources/:conn/:schema/:table/import` 在 `dryRun:false` 落盘后，会先把写完后的 YAML 快照追加到 `.ktx-ui/table-yaml-history/`，再返回新版快照摘要。保留最近 5 个版本，按 `versionId` 倒序，最新写入的版本即 cover current state。

> 历史目录故意不放在 `semantic-layer/` 下：KTX `admin reindex` 会把 `semantic-layer/` 顶层目录当成 connection id，`.lucy-history` 会触发 `Unsafe connection id`。启动 validate/reindex 前若仍发现遗留的 `semantic-layer/.lucy-history`，会自动迁到 `.ktx-ui/table-yaml-history/`。

`GET /api/sources/:conn/:schema/:table/versions` 返回最近 5 个版本的摘要列表：

```jsonc
{ "ok": true, "data": {
  "key": "mysql-aliyun/dataforai/superstore_orders",
  "retentionLimit": 5,
  "versions": [
    { "versionId": "20260803T...-abcd1234", "key": "...", "createdAt": "2026-08-03T...",
      "operation": "save", "contentHash": "sha256:...",
      "affectedFiles": ["semantic-layer/mysql-aliyun/_schema/dataforai.yaml"] }
  ]
}}
```

`operation` 取值：
- `save`：来自 `PUT .../sources/...`，可附 `restoredFromVersionId` 表示由恢复动作产生。
- `import`：来自 `POST .../sources/.../import`，可附 `sourceFileName`（上传文件名）。
- `restore`：来自 `POST .../versions/:versionId/restore`，必附 `restoredFromVersionId`。

`GET /api/sources/:conn/:schema/:table/versions/:versionId` 返回该版本的 `rawYaml` 全量文本和与当前默认 YAML 的 diff（`diffFromCurrent`）。

`POST /api/sources/:conn/:schema/:table/versions/:versionId/restore/preview` 预览恢复效果（diff vs. 当前），不落盘。

`POST /api/sources/:conn/:schema/:table/versions/:versionId/restore` 把指定版本作为新的 save 写入：返回 `key` / `restoredFromVersionId` / `rawYaml` / `diff`，并把这次写入本身登记进历史（`operation:"restore"`, `restoredFromVersionId` 指向被恢复的那个版本）。

错误码：`VERSION_NOT_FOUND` `SOURCE_NOT_FOUND` `INVALID_VERSION`。

### `GET /api/wiki` / `GET /api/wiki/:key` / `PUT /api/wiki/:key`
- `key` 为相对 `wiki/` 的路径（如 `global/revenue.md`），服务端经 `fs-safe` 校验。
- frontmatter 字段：`summary` `tags` `sl_refs` `refs` `usage_mode` + 正文 markdown。
- `PUT` 同样支持 `dryRun` 预览 diff。

`GET /api/wiki/:key/raw` 以 `text/markdown; charset=utf-8` 返回原始 Markdown，并带 `Content-Disposition` 下载文件名，供业务 Wiki 编辑器下载当前页面。

`POST /api/wiki/upload/preview` 预览 Markdown 上传，不落盘；`POST /api/wiki/upload/commit` 在预览通过后写入目标 Wiki 页面并登记本次写入记录。

请求：

```jsonc
{ "key": "global/revenue.md", "markdown": "# Revenue", "mode": "create", "allowed_roles": ["analyst"] }
```

响应：

```jsonc
{ "ok": true, "data": { "key": "global/revenue.md", "filePath": "wiki/global/revenue.md", "diff": "...", "frontmatter": {}, "content": "# Revenue" }}
```

错误码：`BAD_REQUEST` `FORBIDDEN_PATH` `WIKI_NOT_FOUND` `WIKI_FRONTMATTER_UNSUPPORTED`。

文档属性（frontmatter）仅支持 YAML（V-08，Spec §4.6）：首行 `---` 后的语言标记去空白并转小写后，只有为空或 `yaml` 才会被解析；`js`、`javascript`、`json` 等其它标记（含大小写与空格变体）一律拒绝，服务端不执行、不写盘。
- 上传预览 / 上传提交 / `PUT` 保存 / 版本恢复 / 移动：`400 WIKI_FRONTMATTER_UNSUPPORTED`，文案「仅支持 YAML 格式的文档属性。」
- `GET`（读取已在磁盘上的非法文件）：`422 WIKI_FRONTMATTER_UNSUPPORTED`，需先修复该文档。

### Wiki 目录治理与版本记录（M51 / M53 / M56）

业务 Wiki 顶层目录是一等资源：空目录持久化在 `wiki/.lucy-directories.json`，删除 / 重建不走目录是否存在 md 文件的副作用判断。

`GET /api/wiki/directories` 返回当前租户业务 Wiki 的目录树与每条目录的元数据（创建时间、文档数、是否为空）。

`POST /api/wiki/directories` 创建顶层目录。请求：

```jsonc
{ "path": "global/finance", "mode": "create" }
```

`mode` 取值：`create`（不存在则创建，存在返回 `409 WIKI_DIRECTORY_EXISTS`）、`create_or_get`（不存在则创建，存在则直接返回已有的目录）。

`DELETE /api/wiki/directories/:path` 删除目录。目录非空（仍残留文档） → `409 WIKI_DIRECTORY_NOT_EMPTY`；目录不存在 → `404 WIKI_DIRECTORY_NOT_FOUND`。

`DELETE /api/wiki/:key` 删除已保存 Markdown 文档（Spec 118）。成功返回 `{ key, deleted: true, filePath }`，并清理该 key 的版本历史索引与快照。文档不存在 → `404 WIKI_NOT_FOUND`。

`POST /api/wiki/directories/rename/preview` 预览同父级目录重命名（只改最后一段）。请求：

```json
{ "sourcePath": "m56-msbye4tr-top", "newName": "playbooks" }
```

返回源/目标路径、将改写的文档与子目录列表、`conflicts` / `warnings`。

`POST /api/wiki/directories/rename` 提交重命名：物理目录树改名、前缀文档 key 与版本历史跟随、`wiki/.lucy-directories.json` 同步。目标冲突 → `409 WIKI_DIRECTORY_CONFLICT`；根桶 → `400 WIKI_DIRECTORY_RENAME_ROOT`；源不存在 → `404 WIKI_DIRECTORY_NOT_FOUND`。

`POST /api/wiki/:key/move/preview` 预览把 `key` 对应文档移动到 `targetPath`（相对 `wiki/` 的新路径），返回 diff。

`POST /api/wiki/:key/move` 实际移动文档；目录变更同步写入 `wiki/.lucy-directories.json`。目标路径已被占用 → `409 WIKI_DOCUMENT_EXISTS`；路径非法 → `400 BAD_REQUEST`。

Wiki Markdown 版本记录与 Table YAML 版本记录对齐：保留最近 5 个版本，存放在 `wiki/.lucy-history/`。

`GET /api/wiki/:key/versions` 返回最近 5 个版本摘要（`operation` 取 `save | upload | restore`）。

`GET /api/wiki/:key/versions/:versionId` 返回该版本 `rawMarkdown` 与 `diffFromCurrent`。

`POST /api/wiki/:key/versions/:versionId/restore/preview` 预览恢复，不落盘。

`POST /api/wiki/:key/versions/:versionId/restore` 把指定版本作为新 save 写入，返回 `key` / `restoredFromVersionId` / `rawMarkdown` / `diff`，并把这次写入本身登记进历史（`operation:"restore"`, `restoredFromVersionId` 指向被恢复的那个版本）。

错误码：`WIKI_DOCUMENT_NOT_FOUND` `WIKI_VERSION_NOT_FOUND` `WIKI_DIRECTORY_EXISTS` `WIKI_DIRECTORY_NOT_EMPTY` `WIKI_DIRECTORY_NOT_FOUND` `WIKI_DOCUMENT_EXISTS` `FORBIDDEN_PATH` `BAD_REQUEST`。

### `GET /api/diff`
按待发布快照返回文件差异、证据和影响范围。REQ-0330 在独立进程分析影响，单槽忙、快照漂移、超限、不可用和超时分别返回 429、409、422、503 和 504，错误码前缀为 PUBLISH_DIFF_。漂移须刷新，超限须缩小范围，其他故障可稍后重试。

### `GET /api/diff-summary`
REQ-0150：`/overview`「待处理事项」用的轻量 pending 摘要。响应 `data` 只含 `pendingFileCount`／`pendingDigest`／`complete`／`baselineState`，**不**含每文件 `diff` 正文，也**不**为组装该响应读取 evidence（完整 `files[].diff` 仍只由 `GET /api/diff` 提供，供发布工作台使用）。`complete: false`（扫描截断／读取失败）或 `baselineState: "needs_verification"` 时计数不可信，客户端必须按错误态呈现而非当作 0 待办。两路径在客户端接受 `gzip`/`br` 时均带 `Content-Encoding` 并声明 `Vary: Accept-Encoding`（REQ-0145 压缩 hook，REQ-0150 扩集）。

### `POST /api/validate-changed`
按待发布快照批量校验仍存在的 overlay，返回 results、pendingDigest 和 baselineState。工作台自动调用，无目标时返回空数组。有目标时本批共享模型索引，大 YAML 异步解析。范围不完整或无法唯一解析表时返回 422，复核发现变更返回 409，基础设施失败返回 503。

### `GET/PUT /api/joins/candidates`
读写 `.ktx-ui/join-candidates.json`（candidate/rejected join），不写正式 YAML（ADR-02 写入策略）。

## 4. 当前扩展端点

### 数据库连接

`GET /api/connections` 返回 `ConnectionInfo[]`，字段见 `04-data-model.md`。

`POST /api/connections`（Spec 124 Phase A）新建连接配置：默认 `dryRun:true`；确认写入时创建 `.ktx/secrets/<id>-password`（0600，拒绝覆盖），并在 `ktx.yaml` 追加 `connections.<id>`（`password` 仅 `file:` 引用）与 `setup.database_connection_ids`。写入后执行 `ktx connection test`；失败则回滚 yaml 与 secret。响应与审计 diff **永不包含明文密码**。通用 `fs-safe` 对 `.ktx/secrets/**` 仍 DENY；仅专用写通道可创建约定文件名。确认写入成功响应含三层 ack（`policyRuntimeAck`／`catalogRuntimeAck`／`executionRuntimeAck`）；**P1-64**：`runtimeAck`＝`policyRuntimeAck` 别名，Source Map 编译失败时二者为 `false` 并附 `policyRuntimeIssues`（口径同启用表保存）。

`POST /api/connections/:connId/remove`（Spec 127）删除连接配置：默认 `dryRun:true`；确认写入时删除 `connections.<id>` 并从 `setup.database_connection_ids` prune。可选 `deleteSecret`（仅约定 `.ktx/secrets/<id>-password`）与 `deleteAssets`（`semantic-layer/<id>/` 下 YAML）。**不**改 `access.yaml`、**不**删 Wiki、**不**触碰物理库。响应与审计 diff 脱敏。

`GET /api/connections/:connId/live-schemas`（Spec 107）经 `ktx sql --json` 只读聚合账号可见 Schema 及 BASE TABLE 数量。Query `refresh=1` 跳过进程内 TTL（默认 10 分钟）。成功 / 连通失败均返回 HTTP 200 + `data.status`（与 connection test 同构，便于分连接 UI）；连接不存在返回 404。字段见 Spec 107 §6。

`POST /api/connections/:connId/schema-structure` 预览指定 schema 的物理表结构，请求体 `{ schema }`；缺 `schema` 返回 `BAD_REQUEST`。`GET /api/connections/:connectionId/import-scope`（Spec 183）只读返回已发现物理表的导入范围分布。Spec 190 起该端点新增 `discoverySource`（`manual` / `continuous` / `none`）：未传 `discovered` 时改读 `.ktx-ui/live-table-snapshots.json` 中当前代次的成功快照，**不**为填满 `discovered` 而连库。

`GET /api/connections/:connId/live-tables`（Spec 190）只读返回单个 Schema 的库内表清单（表名、表类型、列数、注释）。Query：`schema`（**必填**，标识符白名单）、`refresh=1`（绕过面向人工的 10 分钟 TTL）、`purpose`（`manual` / `automatic`，两套缓存互不命中）。成功与失败均返回 HTTP 200 + `data.status`；失败时 `data.reason` 取封闭词表（`PROTOCOL_UNSUPPORTED` / `TABLE_LIST_UNSUPPORTED` / `CONNECTION_FAILED` / `AUTH_FAILED` / `SCHEMA_NOT_FOUND` / `SCHEMA_NOT_VISIBLE` / `TABLE_LIST_TOO_LARGE` / `QUERY_FAILED` / `PROBE_QUEUE_FULL` / `PROBE_QUEUE_TIMEOUT` / `GENERATION_INVALIDATED` / `PROVIDER_UNAVAILABLE`）。`data.servedFrom`（REQ-0166，只读机器字段）取 `memory_cache` / `snapshot` / `live`：`purpose=manual` 且无 `refresh=1` 时先查进程内人工缓存，再查 10 分钟内的成功快照（均不连库、不入探测队列），最后才读库；`refresh=1` 与 `purpose=automatic` 不走前两者。普通 MySQL 手动读库优先走 metadata channel，失败回退 `ktx sql`。channel 与回退共用同一个 120 秒总截止，用尽后不再起 `ktx`，返回 `CONNECTION_FAILED`。仅 `servedFrom=live` 时附带非用户可见的 `readChannel`（`metadata` / `ktx` / `ktx_fallback`）与 `channelReason`（`unavailable` / `query_failed` / `timeout`），服务端同时输出 `liveTablesChannel` 日志供取证。缺 `schema` 或 schema 非法返回 400，连接不存在返回 404。可选分页参数：`cursor`（或 `afterTable`，上一页末表名）、`limit`（1–2000，默认 500）、`prefix`（表名前缀）；传入任一即按 keyset 分页返回 `data.hasMore` / `data.nextCursor` / `data.pageLimit` / `data.totalKnown=false` 与 `data.pagination`，未传时保持原有全量 fail-closed 语义。

`GET /api/connections/:connId/table-diff`（Spec 190）只读返回**当前对账状态**（按最新成功快照 + Schema Manifest + `enabled_tables` 每次重算，不累积）与**表清单差异**（本轮库 vs 上一份快照）。Query：`schema`（可选，缺省=全部 Schema）、`includeEvents=1`（附带变更事件历史）。连接不存在返回 404 `CONNECTION_NOT_FOUND`；Manifest 与库表的 Schema / 表名比较大小写不敏感（与 Spec 183 的 `normalizeRef` 同口径）。

`GET /api/connections/:connId/table-structure-diff`（Spec 190）按需深查列级差异，Query：`schema`（必填）、`tables`（必填，逗号分隔，单次最多 20 张）。基线为本地 Schema Manifest 的列定义，逐表独立失败（`ok` / `error` / `not_in_library`）。每次调用都真实只读查库，不读快照；库表名比较大小写不敏感。

`GET /api/connections/:connId/discovery`（Spec 190）返回持续感知状态：连接级聚合 `ok` / `partial` / `error` / `paused` / `never_run`、每 Schema 的最近状态与原因、差异计数。连接不存在返回 404 `CONNECTION_NOT_FOUND`。`PUT /api/connections/:connId/discovery` 请求体 `{ enabled, intervalMs }`，**owner 限定**，`enabled` 必须是布尔值（缺失或类型错返回 400，配置不变），`intervalMs` 取白名单（5 分钟 / 15 分钟 / 30 分钟 / 1 小时 / 6 小时 / 24 小时，默认 1 小时），越界返回 400 且配置不变；写入后重置该连接的失败计数与暂停态。

`GET /api/connections/:connId/tables` 从 `semantic-layer/<connId>/_schema/*.yaml` 返回已扫描表名：

```jsonc
{ "ok": true, "data": { "tables": ["dataforai.superstore_orders"] } }
```

`PUT /api/connections/:connId/enabled-tables` 默认 `dryRun:true`。

`GET|PUT /api/connections/:connId/partition-guard`（REQ-0222）：读写连接级 Lucy 私有键 `partition_guard`（`off`｜`warn`；缺省与非法一律 `off`）。一期无 WebUI、不进导航；写入经 `withKtxYamlWriteLock` 并 `bumpDisplayGeneration(["D","P"])`，使模式切换即时生效。`require` 不在一期出口。连接不存在返回 404。

**写入门禁（Spec 116）：**

- `enabledTables` 项必须是合法 `schema.table`（拒绝空串、路径字符、重复项）。
- **新增**到列表中的表必须出现在本地已扫描 Manifest；否则 `400 TABLE_NOT_SCANNED`。
- **已存在**于当前 `ktx.yaml` `enabled_tables`、但本地 Manifest 已缺失的表（无效启用）允许暂时保留；响应 `warnings[]` 中给出 `ENABLED_TABLE_NOT_SCANNED`（不阻塞保存）。
- 空列表、仅删除（含移出无效启用）始终允许。

请求：

```jsonc
{ "dryRun": true, "enabledTables": ["dataforai.superstore_orders"] }
```

dryRun 响应：

```jsonc
{ "ok": true, "data": {
  "diff": "...",
  "proposedYaml": "...",
  "oldEnabledTables": [],
  "newEnabledTables": ["dataforai.superstore_orders"],
  "warnings": []
}}
```

保留无效启用时 `warnings` 示例：

```jsonc
{ "ok": true, "data": {
  "diff": "...",
  "proposedYaml": "...",
  "oldEnabledTables": ["demo_finance.ads_finance_revenue_day"],
  "newEnabledTables": ["demo_finance.ads_finance_revenue_day", "ai.ksc_income_statement_detail"],
  "warnings": [{
    "code": "ENABLED_TABLE_NOT_SCANNED",
    "table": "demo_finance.ads_finance_revenue_day",
    "message": "Table 'demo_finance.ads_finance_revenue_day' is enabled but not present in scanned semantic-layer schema"
  }]
}}
```

`dryRun:false` 写 `ktx.yaml` 并记录 `config_change_log`：

```jsonc
{ "ok": true, "data": {
  "written": true,
  "auditId": 1,
  "oldEnabledTables": [],
  "newEnabledTables": ["dataforai.superstore_orders"],
  "warnings": [],
  "policyVersion": "...",
  "policyRuntimeAck": true,
  "runtimeAck": true,
  "policyRuntimeIssues": [],
  "catalogRuntimeAck": true,
  "executionRuntimeAck": true
}}
```

**P1-64／REQ-030-085（保存 ack）：** `runtimeAck` 是 `policyRuntimeAck` 的兼容别名。只要 `PolicyRuntimeStatus.issues` 含 `source_map_compile_failed:*`，二者均为 `false`，且 `policyRuntimeIssues` 复用现有 issue 对象（可按 `reason` 去重展示）。`written=true`／HTTP 200 与磁盘不回滚语义不变；`catalogRuntimeAck`／`executionRuntimeAck` 仍按各自事实返回。WebUI 成功反馈须以 `runtimeAck===true` 为准（Spec 14 §0.3）。

错误码：`CONNECTION_NOT_FOUND` `INVALID_ENABLED_TABLE` `DUPLICATE_ENABLED_TABLE` `TABLE_NOT_SCANNED`。

`POST /api/connections/:connId/test` 调用连接测试；`POST /api/connections/:connId/ingest` 触发 schema 扫描。两者返回 `{ exitCode, stdout, stderr }` 风格结果。

`POST /api/connections/:connId/schemas` 只在已有 connection 下登记 schema 元数据，默认 `dryRun:true`，写入目标是 `ktx.yaml`，不创建物理数据库连接、不触发扫描、不写语义层 overlay。

`GET /api/connections/ingest-runs` 返回历史 ingest / catalog reload 记录 sidecar，用于兼容旧入口与运维状态面板。

### Catalog Reload 与 Manifest 上传

`POST /api/catalog/reload` 触发静态目录重载，生成 catalog reload 运行记录；`GET /api/catalog/reloads` 返回最近重载历史。

`POST /api/catalog/assets/validate` 校验待上传 Schema Manifest。请求使用规范字段 `assetKind: "schema_manifest"`；兼容旧客户端 `assetType: "schemaManifest"`。其他 asset kind 必须走对应语义资产入口，不能混用。

**P1-64／REQ-030-085（同连接短名唯一性）：** validate 以「候选内容替换目标文件、其他文件不变」的最终文件集合判重（与 ACL `(connectionId, normalize(sourceName))` 同口径）。响应新增：

- `sourceNameConflicts[]`：每项含归一化 `sourceName`、冲突条目（`targetPath`／`schema`／`physicalTable`／`sourceName`）、`involvesCandidate`；候选冲突可含 `suggestedSourceName`。无冲突时为 `[]`。
- 错误码 `DUPLICATE_SOURCE_NAME`：候选引入或保留的冲突；`valid=false`。
- 警告码 `PREEXISTING_SOURCE_NAME_CONFLICT`：与本候选无关的既有冲突，不阻断能减少旧冲突的合法修复上传；候选自身仍冲突时不得借此放行。

目录列举或任一既有 Manifest 读取／解析失败须 fail-closed（不得当成无冲突）。

`POST /api/catalog/assets/upload` 在校验通过后写入 `semantic-layer/<connection>/_schema/<schema>.yaml`，目标路径由系统根据 connection/schema 计算，不接受客户端任意路径。正式写入必须在现有 `withPublishCoordinator` 发布锁内**重新 validate** 并使用锁内结果；候选冲突返回 HTTP 400／`DUPLICATE_SOURCE_NAME`，目标文件与发布记录不得前进。

容量契约（2026-10-30 修订）：上述 Manifest 校验、上传接口与 `POST /api/semantic-assets/validate` 的 HTTP 请求体上限为 32 MiB；单 YAML 文件上限为 8 MiB，按 UTF-8 字节数计算。超出请求体上限返回 HTTP 413、`FST_ERR_CTP_BODY_TOO_LARGE` 及中文说明；目录 Manifest 文件超限返回既有 `FILE_TOO_LARGE` 校验错误。上传、导出与维护包导入统一引用 `server/semantic-limits.ts`，包总量及数量上限不变。只传引用的发布、批量校验等接口维持默认 HTTP 上限。

`GET /api/catalog/assets/uploads` 返回 Schema Manifest 上传审计记录。

`GET /api/catalog/assets/schema-manifest` 返回当前 connection + schema 的 Schema Manifest 内容（用于资产工作台读取物理表结构）。`conn` / `schema` 走 query string；目标路径服务端按 `semantic-layer/<conn>/_schema/<schema>.yaml` 解析，不接受客户端任意路径。Manifest 缺失 → `404 SCHEMA_MANIFEST_NOT_FOUND`。

### Schema Manifest 按表追加（P1-90／REQ-030-111）

**「向既有 Schema 新增表」三条通道分工：**

| 通道 | 语义 | 适用 |
|---|---|---|
| `POST /api/schema-manifests/:conn/:schema/tables`（本节） | **create-only 按表追加**：向既有 Schema Manifest 新增一张表节点，按表合并（`setIn` 新增节点，其余表节点逐字节不动），禁止整文件替换 | 新表 |
| `POST /api/sources/:conn/:schema/:table/import` | **update-only 单表导入**：目标表已存在于 Manifest 才允许，只处理当前表节点 | 既有表更新 |
| `POST /api/catalog/assets/upload` | **整文件受控替换**：提交全量 Schema Manifest 定义（含 `confirmOverwrite` 重试），经发布锁内重新 validate | 整文件替换 |

**Schema Manifest 路径名大小写归一化（`resolveSchemaManifestPath`，四路径共用）：** `GET /api/sources/:conn/:schema/:table`、`PUT /api/sources/:conn/:schema/:table`、`POST .../import`、`POST /api/schema-manifests/:conn/:schema/tables` 的 `schema` 段统一按大小写不敏感匹配 `semantic-layer/<conn>/_schema/` 下既有 `<schema>.yaml`（如 `bidw` 归一化命中 `BIDW.yaml`），命中后按磁盘实际文件名读写。无匹配 → `404 SCHEMA_MANIFEST_NOT_FOUND`（不再以 ENOENT 形式 500）；多义匹配（如 `BIDW.yaml` 与 `bidw.yaml` 并存）→ `409 AMBIGUOUS_SCHEMA`。

#### `POST /api/schema-manifests/:conn/:schema/tables`

create-only 按表追加端点（P1-90／REQ-030-111）。合同回链：[`docs/specs/lucy-20261125-schema-manifest-table-append-spec.md`](../../docs/specs/lucy-20261125-schema-manifest-table-append-spec.md)。

请求体白名单顶层键：`table`、`yaml`、`dryRun`（`dryRun` 默认 `true`）；含合同外顶层字段 → `400 INVALID_SCHEMA_APPEND_BODY`，响应含顶层 `data: { unknownKeys, allowedKeys, nextSteps }`（同 D8 信封约定）；缺 `table` 或 `yaml` 非非空字符串 → `400` 同码。

```jsonc
{ "table": "v_token_income_unified", "yaml": "table: BIDW.dbo.v_token_income_unified\n...", "dryRun": true }
```

- `yaml` 可以是单表 YAML 片段，也可以是包含 `tables.<table>` 的片段；服务端仅抽取路径 `{table}` 对应节点，其余内容不落盘。
- 节点 `table:` 物理表名允许 1／2／3 段（如 `BIDW.dbo.v_token_income_unified`）；其**末尾物理表名段**（按 `.` 分隔最后一段）与 `body.table` **大小写不敏感**一致，否则 `422 TABLE_NAME_MISMATCH`。
- 节点键限于 `TABLE_KEYS` 白名单（`table`／`descriptions`／`grain`／`columns`／`measures`／`segments`／`joins`）；白名单外键 → `422 SCHEMA_APPEND_UNKNOWN_KEY`。
- `columns[]` 内含 `expr`／`role` 等 overlay-only 键 → `422 OVERLAY_ONLY_KEY`（派生列请落 per-table overlay；写入 Manifest 会被静默丢弃）。
- YAML 解析失败 → `422 YAML_PARSE_ERROR`；`yaml` 含 `tables.<table>` 但该表缺失 → `404 SOURCE_NOT_FOUND`。

**create-only：** `tables[<table>]` 已存在 → `409 TABLE_ALREADY_EXISTS`，`data.nextSteps: ["POST /api/sources/<conn>/<schema>/<table>/import"]`；不写盘。

响应分支：

- `dryRun:true`（默认）→ 不落盘，返回 `200 { diff, proposedYaml, files: [{ filePath, diff, proposedYaml }], noChanges: false, warnings }`；diff 仅含新增表节点；同一 payload 重复 dryRun 结果一致。
- `dryRun:false` → `200 { written: true, noChanges: false, writtenFiles: [relPath], validation, changedFiles, warnings, nextSteps: ["PUT /api/connections/<conn>/enabled-tables", "POST /api/semantic-assets/reindex"] }`；`writtenFiles` 为仓库相对路径（如 `semantic-layer/<conn>/_schema/<schema>.yaml`）。

**反向 standalone shadow 告警：** 若 `semantic-layer/<conn>/<table>.yaml` 存在且顶层含 `table:` 或 `sql:`（standalone source），dryRun 与正式写均在响应 `warnings` 输出，**不阻断追加**：

```jsonc
{ "code": "EXISTING_STANDALONE_SHADOW", "file": "semantic-layer/<conn>/<table>.yaml",
  "hint": "同连接存在同名 standalone 文件，将遮蔽刚追加的 Manifest 定义；可经 DELETE /api/semantic-assets/overlay/<conn>/<table> 清理" }
```

**写入管线与版本边界：** 正式写复用 L25-16 既有管线（ktx.yaml 写锁 → 展示写屏障 → 发布窗口 → 恢复日志 → 审计，`changeType: semantic_table_append`、来源 `schema_manifest_append_api`，不含凭据）；写后执行静态 `reloadCatalog`，`/api/sources` 立即可见新表。追加不创建 `TableYamlVersionSnapshot`（回滚走 release recovery journal）；按表合并写入，既有表节点逐字节不动，禁止整文件替换。

### 语义资产发布与导出

`POST /api/semantic-assets/validate` 校验语义资产包或 semantic overlay，执行 secret hard block、结构校验和发布前 gate。

**overlay 物理名规则（P1-91／REQ-030-112，D1 方案 A）：** overlay 分类（semanticSource）的 `table:` 放开为**两段**（`schema.table`）或**三段**（`db.schema.table`），段字符集同既有规则（`SAFE_TABLE_SEGMENT`）；三段名 `physicalTable` 原样记录与落盘，validate 响应 `files[].physicalTable` 即该值——该 `table:` 值将**原样成为查询物理表名**；两段名行为逐字节不变；共享 `parseTableRef`（manifest 通道）语义不变。三段名 validate 的 schema 归属：首段或中段命中该连接 schemas 均可。段数非法时仍报 `422 OVERLAY_MISSING_TABLE`，文案更新为「两段或三段」。三段名 standalone 的引擎运行时实证（`sl_query`／`sl_read_source` 原样解析并执行成功）见 [`inbox/p191-task0/RECORD.md`](../../inbox/p191-task0/RECORD.md)。

**validate 同名 shadow 告警（P1-91，OQ-5）：** semanticSource 的 `sourceName` 命中该连接任一 Schema Manifest `tables` 键时，validate 响应 `warnings` 输出冲突信号（**不**因此置 `valid:false`）：

```jsonc
{ "code": "MANIFEST_SHADOW", "message": "...standalone shadow...allowManifestShadow:true...DELETE /api/semantic-assets/overlay/<conn>/<sourceName>", "filePath": "semantic-layer/<conn>/<sourceName>.yaml" }
```

后果说明：落盘后将**整体替换** manifest 定义（standalone shadow，catalog 不显示该文件）。batch（维护包）通道同样报 warnings，但**不硬阻断**。

`POST /api/semantic-assets/publish` 发布通过校验的语义资产，写入 release 记录；`GET /api/semantic-assets/releases` 查询 release 列表；`GET /api/semantic-assets/releases/:id/status` 查询单个 release 状态。

**publish 双 409 门禁（P1-91，D2）：** 发布窗口内复验两类待确认项——① 目标文件已存在且未带 `confirmOverwrite:true`；② shadow 冲突且未带 `allowManifestShadow:true`。任一阻断返回 409 且**保留 validation snapshot**（行为变更：原 409 会删除 snapshot 导致确认链死锁，现保留待既有 opportunistic prune 清理）。`data.pendingConfirmations` 一次列齐全部待确认项：

| 场景 | 错误码 | `pendingConfirmations` |
|---|---|---|
| 同时命中覆盖门禁与同名冲突 | `409 OVERLAY_MANIFEST_CONFLICT`（优先） | `["confirmOverwrite", "allowManifestShadow"]`（若另有 query-bind 风险则追加 `acknowledgeQueryBindRisk`） |
| 仅覆盖门禁 | `409 VALIDATION_GATE_FAILED` | `["confirmOverwrite"]`（同上可追加 query-bind） |
| 仅同名冲突 | `409 OVERLAY_MANIFEST_CONFLICT` | `["allowManifestShadow"]`（同上可追加 query-bind） |
| 仅 query-bind 风险未确认 | `409 QUERY_BIND_ACK_REQUIRED` | `["acknowledgeQueryBindRisk"]` |

同命中时 `data.nextSteps` 数组含追加端点（`POST /api/schema-manifests/<conn>/<schema>/tables`）、import（`POST /api/sources/<conn>/<schema>/<table>/import`）、组合确认重试与删除清理指引；调用方可**一次带齐确认布尔值**（`confirmOverwrite:true` ＋ `allowManifestShadow:true` ＋ 如需 `acknowledgeQueryBindRisk:true`）重试成交，避免连撞多次 409。publish 请求体新增可选布尔 `allowManifestShadow`／`acknowledgeQueryBindRisk`。batch（维护包）通道不硬阻断（validate 已报 warnings）。放行落盘后成功响应的 release 含 `shadowWarnings`：

```jsonc
{ "code": "MANIFEST_SHADOW", "message": "已确认覆盖同名 Manifest 表 ...；如需回落 manifest 定义，可走 DELETE /api/semantic-assets/overlay/<conn>/<sourceName>", "filePath": "semantic-layer/<conn>/<sourceName>.yaml" }
```

**query-bind 护栏（REQ-0126）：** `POST /api/semantic-assets/validate`（及单表 PUT／import／Catalog 上传共用的 `runSemanticTableCheck`）在既有 blocking 之外产出 **warnings** 与机器可读 `queryBindRisks`／`riskDigest`（如 `QUERY_BIND_REF_UNKNOWN`、`QUERY_BIND_TABLE_MISSING`、`QUERY_BIND_COLUMN_MISSING`、`QUERY_BIND_MANIFEST_EXPR`、`QUERY_BIND_DIALECT_HINT`、`QUERY_BIND_IMPORT_DROPPED`）。**不**因 query-bind 单独置 `valid:false`。非 batch `publish` 在 snapshot 含风险且未带 `acknowledgeQueryBindRisk:true` 时，把 `acknowledgeQueryBindRisk` 并入 `pendingConfirmations`；shadow 优先抛 `OVERLAY_MANIFEST_CONFLICT` 时 **仍须**在 `data.queryBindRisks` 透出风险摘要。确认成交后 release 审计含 `queryBindAcknowledged`／`queryBindRiskDigest`。文案与 WebUI 确认面不得暗示「已验证可查」。batch／计划摘要须可见 `queryBindRisks`，但 **不**因 query-bind 单独 409（OQ-1）。合同与 UAT：[`docs/specs/lucy-20261128-semantic-query-bind-guard-spec.md`](../../docs/specs/lucy-20261128-semantic-query-bind-guard-spec.md)、[`UAT-SUITE-QUERY-BIND-BLAST`](../../docs/qa/uat/suites/query-bind-blast/suite.md)。

> 分工（P1-90 交叉引用）：`POST /api/semantic-assets/publish` 的 overlay 通道＝**发布独立命名 source**（per-table overlay / standalone），**不是新表接收入口**；向既有 Schema 新增表走 `POST /api/schema-manifests/:conn/:schema/tables`（见「Schema Manifest 按表追加」节）。

`POST /api/semantic-assets/releases/:id/retry-semantic-execution` 按正式发布的管理员权限，重试这条失败发布的问数面装载。请求不需要 body。找不到发布记录返回 `404 RELEASE_NOT_FOUND`，状态不允许重试时返回 `409 SEMANTIC_RETRY_NOT_FAILED`，冷却期内返回 `429 SEMANTIC_RETRY_COOLING_DOWN` 并带 `Retry-After`。已有装载在途时返回 `reloadStatus: "already_running"`。其余结果报告 `releaseId`、`semanticExecutionStatus`、重载请求 ID 和开始／结束时间。

`POST /api/semantic-assets/export` 生成语义资产导出任务；`GET /api/semantic-assets/exports/:exportId/download` 下载指定导出产物。

`POST /api/semantic-assets/reindex` 手动触发 semantic-layer 索引重建，并把结果写入发布历史，供发布工作台和历史页展示。纯手动重建不生成批次前快照，也不能整批恢复。

`POST /api/semantic-assets/releases/:id/restore/preview` 对一条已有批次前快照的内容发布做恢复预检。它不写正式语义文件。返回 `previewId`、`planDigest`、目标、冲突和 verdict。预检 30 分钟后失效。

预检返回三个**互相独立**的分区，客户端必须分区展示，不得合并成一句「同步镜像」：

| 分区 | 字段 | 含义 |
|---|---|---|
| 本次恢复目标 | `targets[]`（含 `action`、当前摘要、恢复后摘要、ktx 视图摘要） | 本次恢复实际写入的文件 |
| 全局索引范围与既有待同步变更 | `fullIndexScope[]`、`knownPending[]`、`unknownCoverage` | 索引会扫到的全部文件、其中已知有差异的文件，以及**无法逐文件确认**的比例。Lucy 没有索引摘要账本，`unknownCoverage` 不会假装是 0 |
| 镜像同步写集 | `mirrorSyncWriteSet[]`（内容根路径、ktx 视图路径、两侧摘要） | 内容根与 ktx 视图之间已有的漂移。**不由本次恢复写入**，变化方向是镜像向内容根对齐，不进恢复日志 |

预检同时返回 `reindexMode`（`incremental` / `force`）、`semanticDeletionSet` 和 `readbackExpectations`。索引模式由**恢复前后合并模型差异**推导的语义删除集合决定：Manifest 原地回写删掉一张表也算语义删除，即使该文件本身仍是恢复目标。读回预期分两类——`table_gone` 断言整表不可检索不可读取；`extension_invisible` 断言业务扩展不可见但表结构仍然可见。

`POST /api/semantic-assets/releases/:id/restore` 的请求体只有 `previewId`、`planDigest` 和 `idempotencyKey`。服务端在 `semantic_restore` 发布窗口内重算基线并提交。成功时生成一条新的发布记录，来源记录保持原状。同一幂等键再次提交返回同一条恢复记录。

只读幂等查询发生在**取锁之前**：恢复锁覆盖后台重建索引直到终态，若在锁内查询，进行中的同键重放会先撞 `semantic_publish_busy` 而不是返回真实进行中的批次。取锁后完整重做三态判定。

`GET /api/semantic-assets/releases/:id/restore-package` 重新核验快照后下载只读恢复包。没有对应的上传接口。超过恢复包条目或体积上限时返回 `semantic_restore_package_limit`，不返回截断包。超限快照仍可在服务端恢复。

`GET /api/semantic-assets/releases/:id/restore-index-scope` 返回该恢复批次的**索引范围确认对象**：当前 ktx 实际扫描集合、当前镜像同步写集、`reindexMode` 与 `scopeDigest`。它只确认索引范围，**不重算内容恢复计划**——对来源批次预检会因恢复已落地而 CAS 冲突，对恢复批次预检等于构建反向恢复。

`POST /api/semantic-assets/releases/:id/restore-retry-index` 请求体只有 `scopeDigest` 和 `idempotencyKey`。它**不重复恢复写盘**，只重跑索引与必要的语义读回，沿用发布记录里的 `reindexMode`，保留原失败 attempt。范围与确认对象不一致时返回 `semantic_restore_plan_stale`，要求重新确认而不是重新恢复。

`terminalAuditPending=true` 的发布记录在列表、状态和 CSV 中显示为「生效待确认」，不把内部的已发布状态直接暴露出来。触发方式 `webui_restore` 与普通发布、强制重建索引分开筛选。

### 发布工作台三栏（发布工作台 Spec v0.2）

`GET /api/publish-workbench/evidence` 按**同一次影响模型**里的证据引用取回证据正文，供「确认同步索引并生效」侧栏就地查看某一条纳入原因。

| 项 | 约定 |
|---|---|
| 查询参数 | `ref`（必填）。引用由前缀加**逻辑路径**组成：前缀 `diff:` / `snapshot:` / `baseline:` |
| 路径边界 | 服务端**不接受**客户端传入的任意磁盘路径。引用必须落在当前快照或当前基线内；含 `..` 或绝对路径的引用一律视为不存在 |
| `diff:` | 返回该逻辑路径「当前内容 vs 可信生效版本」的 unified diff。当前文件已删除时返回删除差异；**无可信前版本**时返回「暂无可比较的生效版本」，不冒充对空串的差异 |
| `snapshot:` | 返回当前快照里该逻辑路径的正文 |
| `baseline:` | 返回当前基线里该逻辑路径的正文 |
| 200 | `{ ok: true, data: { kind, logicalPath, content } }` |
| 400 | `EVIDENCE_REF_REQUIRED`——缺少 `ref` |
| 404 | `EVIDENCE_NOT_FOUND`——证据不存在或已过期，需重新预览 |

证据引用来自 `GET /api/diff` 与批量发布 plan 返回的**同版本 `impact`**。快照或批次推进后旧引用失效，服务端返回 404 而不是给出过期正文。响应不返回磁盘绝对路径或凭据。

### 语义资产批量维护（L25-11）

`POST /api/semantic-assets/scopes` 把一组**完整表身份**（`connectionId` / `schema` / `table` 三元组）解析成不可变的范围快照：服务端按模型关系解析目标、派生只读依赖闭包并记录基线摘要。客户端不提供任何落盘路径；歧义或缺失身份整批阻断。快照绑定操作者与实例，30 分钟过期。

`POST /api/semantic-assets/check` 对一个范围快照启动**独立批量校验**（4 并发、单表 30 秒、任务 10 分钟），任务在后台执行、报告持久化；返回 `operationId`。`GET /api/semantic-assets/operations/:id` 轮询任务状态与逐表 verdict（`passed` / `failed` / `not_run` / `stale`），**不会重跑检查**；`POST /api/semantic-assets/operations/:id/cancel` 取消运行中的任务（已完成的检查结果保留）；`GET /api/semantic-assets/operations/:id/report.csv` 下载 CSV 报告（公式注入已转义）。

`POST /api/semantic-assets/export` 在 `packageKind=semantic-maintenance-package/v1` 且带 `scopeId` 时生成**语义维护包**：可编辑覆盖层 + 只读 Schema Manifest 上下文，服务端同时留存导出基线记录（7 天有效）。`POST /api/semantic-assets/validate` 上传该维护包时按服务端原记录逐项核验（entry 全集、role、主／共享身份、路径、target/base/baseline 摘要），只读内容被改、身份被改绑或跨实例一律整包拒绝；未改动的包导回为「无变化」，不创建发布、不索引其他待处理变更。

`GET /api/semantic-assets/plans/:validationId` 返回该批次的**完整计划**：本次导入候选 + 既有待同步磁盘变更 + 精确覆盖集合 + `planDigest`。索引是整批同步，不能按 Catalog 勾选伪装为局部生效。

**非 batch 快照错误码区分（P1-91，D3）：** `GET /api/semantic-assets/plans/:validationId` 对「snapshot 存在但非 batch」（普通 zip validate 产生的 legacy 快照）返回 `409 PLAN_PREVIEW_NOT_AVAILABLE`（message 说明该 validationId 无批量计划可预览；`data.nextSteps` 含 `confirmOverwrite:true` 重试 publish 与重新 validate），与「snapshot 不存在／已失效」的 `404 VALIDATION_SNAPSHOT_NOT_FOUND` 明确区分，不再把新鲜快照误报为已失效。

`POST /api/semantic-assets/publish` 接受 `validationId`、`planDigest`、精确覆盖集合与幂等键。服务端在发布窗口内重建完整计划并重算摘要：目标或依赖在预览后被改动、覆盖集合变化、或摘要不匹配，一律 `409 SEMANTIC_PLAN_DIGEST_MISMATCH`，必须重新预览确认。同一幂等键 + 同一计划返回同一个 release 且不重复写盘或索引；同一幂等键 + 不同计划返回 `409 SEMANTIC_IDEMPOTENCY_CONFLICT`。

请求：

```jsonc
{ "force": false }
```

响应：

```jsonc
{ "ok": true, "data": { "force": false, "reindex": { "ok": true, "exitCode": 0, "stdout": "...", "stderr": "" }, "release": { "id": "manual-reindex-..." } }}
```

若 `.ktx-ui/semantic-publish.lock` 存在，返回 `409 REINDEX_IN_PROGRESS`。

### per-table overlay 盘点与受控删除（P1-91／REQ-030-112）

per-table overlay 生命周期端点（P1-91／REQ-030-112）。合同回链：[`docs/specs/lucy-20261125-overlay-publish-guard-spec.md`](../../docs/specs/lucy-20261125-overlay-publish-guard-spec.md)。闭环「盘点 → 清理 → 回落 manifest」：误发 standalone 可经 API 发现并安全删除，不再只能 SSH 改服务器文件。

**per-table 文件分类：** `standalone`＝顶层含 `table:` 或 `sql:`（publish 通道产物，整体替换同名 manifest 投影）；`merge_overlay`＝不含 `table:`/`sql:`（WebUI 表编辑器／`PUT`/`import` 维护的业务指标口径，安全合并形态）。非法 YAML 存量文件按 `standalone` 上报 `physicalTable: null`。

#### `GET /api/semantic-assets/overlays?conn=<conn>`

只读盘点端点。`conn` 可选，缺省列全连接；未知查询参数 → `400 INVALID_OVERLAY_LIST_QUERY`。扫描 `semantic-layer/<conn>/<name>.yaml`，排除 `_schema/` 等子目录与隐藏文件。响应：

```jsonc
{ "ok": true, "data": { "items": [{
  "connectionId": "<conn>",
  "sourceName": "<source>",
  "filePath": "semantic-layer/<conn>/<source>.yaml",
  "kind": "standalone",
  "physicalTable": "db.schema.table",
  "shadowsManifest": true,
  "manifestPath": "semantic-layer/<conn>/_schema/<schema>.yaml"
}] } }
```

`physicalTable` 为 `string | null`；`shadowsManifest: true` 时附 `manifestPath`。鉴权与 `POST /api/semantic-assets/publish` 相同的管理员面。

#### `DELETE /api/semantic-assets/overlay/:conn/:sourceName`

受控删除端点。查询参数白名单 `{ dryRun, confirmBusinessOverlayDelete }`（`dryRun` 默认 `true`）；未知查询参数 → `400 INVALID_OVERLAY_DELETE_QUERY`（含 `data.nextSteps`）。

| 分支 | 响应 |
|---|---|
| 非法段／路径穿越／`_schema/` | `400 OVERLAY_DELETE_FORBIDDEN` |
| 文件不存在 | `404 OVERLAY_NOT_FOUND` |
| `merge_overlay` 且未确认 | `409 OVERLAY_BUSINESS_ENRICHMENT_PROTECTED`（`data.kind` ＋ `data.nextSteps` 指引 `confirmBusinessOverlayDelete=true`；删除将清空该表 grain/measures/segments） |
| `dryRun`（默认） | `200 { diff, files: [relPath], noChanges: false, kind, dryRun: true }`，不落盘 |
| `dryRun:false` 正式删除 | `200 { deleted: true, noChanges: false, deletedFiles: [relPath], kind, fallback, nextSteps: ["POST /api/semantic-assets/reindex"] }` |

`fallback` 文案：`standalone` → `"该表读取已回落 Schema Manifest 定义"`；`merge_overlay` → `"该表业务合并口径已清除"`。仅允许 `semantic-layer/<conn>/<sourceName>.yaml` per-table 文件。

**写管线：** 正式删除复用完整 L25-16 管线（ktx.yaml 写锁 → 展示写屏障 → 发布窗口 `semantic_overlay_delete` → 恢复日志 → 审计，`changeType: semantic_overlay_delete`，不含凭据与绝对路径）；删后执行 `reloadCatalog`，展示缓存即时刷新，该表读取回落 Schema Manifest 定义（standalone 删除时）。

### Eval / 质量评测

`GET /api/eval/domains` 返回 domain 列表与最近运行摘要；`GET /api/eval/domains/:domain` 返回单个 domain。

`GET /api/eval/cases/:domain` / `GET /api/eval/cases/:domain/:caseId` 读取 eval case。`POST /api/eval/cases/:domain` 新增 case；`PUT /api/eval/cases/:domain/:caseId` 更新 case，默认 dryRun；`DELETE` 删除 case。`POST /api/eval/cases/:domain/:caseId/confirm-review` 将该 case 的 `review_status` 置为 `active`，并把当前 `sourceMapVersion` 记入 `semantic_version_seen`（语义版本变更后需重新确认）。

`POST /api/eval/suites/import` 导入 Eval Suite YAML，默认 `dryRun:true`；`GET /api/eval/suites/:domain/download` 以 YAML 附件下载当前 domain 的 canonical suite，并在响应头返回 suite id/hash 与 runner command；`POST /api/eval/results/import` 导入离线 Result JSON，默认 `dryRun:true`，可选归档本地变体。

Suite 导入请求：

```jsonc
{ "filename": "kx_financial-eval-suite.yaml", "content": "metadata:\n  domain: kx_financial\n", "dryRun": true }
```

Result 导入请求：

```jsonc
{ "content": "{ \"run_id\": \"...\" }", "dryRun": true, "archiveLocalVariant": false }
```

常见错误码：`VALIDATION_FAILED` `RESULT_VALIDATION_FAILED` `BAD_REQUEST`。

`POST /api/eval/runs` 创建运行：

```jsonc
{ "domain": "superstore", "caseSelection": { "mode": "all" }, "ktxMcpUrl": "http://127.0.0.1:7879/mcp", "triggeredBy": "local-admin" }
```

运行查询：

- `GET /api/eval/runs`
- `GET /api/eval/runs/:runId`
- `GET /api/eval/runs/:runId/results`
- `GET /api/eval/runs/:runId/artifact?type=json|md`
- `GET /api/eval/runs/:runId/compare?with=<runId>`
- `GET /api/eval/runs/:runId/stream`（SSE）
- `POST /api/eval/runs/:runId/cancel`

Monitor：

- `GET /api/eval/monitor/trend?domain=&days=`
- `GET /api/eval/monitor/top-failures?domain=&days=&limit=`
- `GET /api/eval/monitor/drift-distribution?domain=&days=`
- `GET/PUT /api/eval/monitor/config`
- `GET/PUT /api/eval/monitor/threshold`
- `GET /api/eval/monitor/field?domain=&days=`（按 domain 绑定角色统计 access_log 调用 / 错误 / 拒绝，按 client family 分桶）

Field Questions：

- `GET /api/eval/field-questions`（返回 `field_question` 表全部记录，按 `updated_at` 倒序）
- `POST /api/eval/field-questions/extract`（请求体为现场提问包；抽取分组后落库，拒绝抽取时返回 `422`，成功返回 `data.inserted`）
- `POST /api/eval/field-questions/:id/promote`（返回用例草稿 `data.draft`；⚠️ 当前只返回内存草稿，**不写入 eval case**，用例仍需人工落地）

Journey Draft（REQ-030-020 最小面 / REQ-030-025 D9）：

- `POST /api/eval/drafts/from-journey`（请求体 `{ turnId }` 或 `{ journey }`，可选 `domain` / `write: true`；从审计问询旅程确定性反推 `tool_assertions`（含选表 regex 断言槽），题干为脱敏合成文本，`review_status: needs_review`；仅写 `inbox/eval-drafts/<domain>/<id>.yaml`，绝不自进 `evals/**` 或跑批；返回 `data.draft_yaml` / `data.draft_path` / `data.assertion_count` / `data.review_status` / `data.auto_registered: false` / `data.auto_batched: false`）

常见错误码：`RUNNER_BUSY` `RUN_NOT_FOUND` `RUNNER_PRECHECK_FAILED` `NO_CASES_SELECTED` `UNSUPPORTED_SELECTION_MODE`。

### R1 Observability

`GET /api/r1/observability?hours=24&slowMs=30000` 返回 Lucy R1 受控数据服务层的最小排障信号。该端点只读，不创建新的状态；数据来自 audit sqlite、eval runs sqlite 和 `LUCY_R1_HERMES_ACCURACY_REPORT` 指向的外部 Hermes 准确率报告。

响应摘要：

```jsonc
{ "ok": true, "data": {
  "generatedAt": "2026-07-02T00:00:00.000Z",
  "audit": {
    "traffic": {
      "businessCalls": 20,
      "okCalls": 18,
      "errorCalls": 1,
      "deniedCalls": 1,
      "successRate": 0.9,
      "errorRate": 0.05,
      "deniedRate": 0.05
    },
    "latency": { "p50Ms": 120, "p95Ms": 2000, "slowCalls": 1, "slowQueries": [] },
    "denials": [
      { "reason": "table_denied", "count": 1 },
      { "reason": "query_concurrency_exceeded", "count": 1 }
    ],
    "sourceErrors": [{ "source": "doris-r1.mart.ceo_metric_snapshot", "outcome": "error", "count": 1 }],
    "usage": { "tools": [], "roles": [], "tokens": [] }
  },
  "eval": {
    "latestRun": { "domain": "r1_doris_smoke", "passRate": 0.95 },
    "recent": { "runs": 3, "passRate": 0.96 }
  },
  "hermesQa": {
    "status": "passed",
    "agent": "hermes",
    "target": "lucy-mcp-proxy",
    "generatedBy": "scripts/smoke/lucy-r1-hermes-report.mjs",
    "dataset": "r1_doris_benchmark",
    "caseDataset": "r1_doris_benchmark",
    "accuracy": 0.96,
    "coreMetricAccuracy": 1,
    "securityPassRate": 1,
    "totalQuestions": 30,
    "minQuestions": 30,
    "tracedQuestions": 30,
    "uniqueTraces": 30,
    "lucyControlledQuestions": 30,
    "lucyMetadataQuestions": 29,
    "lucyRejectionQuestions": 1,
    "agentIdentityGatePassed": true,
    "targetIdentityGatePassed": true,
    "datasetIdentityGatePassed": true,
    "caseDatasetIdentityGatePassed": true,
    "perCaseIdentityGatePassed": true,
    "traceUniquenessGatePassed": true,
    "lucyControlledEvidenceGatePassed": true,
    "noDuplicateCasesGatePassed": true,
    "generatedByGatePassed": true,
    "threshold": 0.95
  },
  "releaseSignals": {
    "trafficObservable": true,
    "deniedReasonsObservable": true,
    "sourceErrorsObservable": true,
    "evalObservable": true,
    "hermesQuestionCountGatePassed": true,
    "hermesAccuracyGatePassed": true,
    "hermesCoreMetricGatePassed": true,
    "hermesSecurityGatePassed": true,
    "hermesTraceCoverageGatePassed": true,
    "hermesTraceUniquenessGatePassed": true,
    "hermesNoDuplicateCasesGatePassed": true,
    "hermesEvidenceCompletenessGatePassed": true,
    "hermesLucyControlledEvidenceGatePassed": true,
    "hermesPerCaseIdentityGatePassed": true,
    "hermesReportGatePassed": true
  }
}}
```

用途：回答 R1 runbook 中的核心问题：业务请求量、成功/错误/拒绝率、p50/p95、慢查询、source 失败分布、token/role 使用、Eval pass rate、Hermes QA accuracy，以及 Hermes 逐题结果是否具备 Lucy `_meta.lucy` provenance 或 policy/guardrail 受控拒绝证据。`trafficObservable` 只代表 `businessCalls > 0`，不把 MCP 握手或 `tools/list` 单独算作业务流量；`evalObservable` 代表最新 `r1_*` eval 已成功且 `passRate >= 0.95`，不只是存在 eval run。

### Help

`GET /api/help/handbook` 返回系统手册全量内容和元数据（支持 `ETag` / `If-None-Match` 304 缓存），供旧客户端与回退模式使用。该端点只读，不暴露 secret 文件。

`GET /api/help/nav` 返回按主题分组的轻量帮助导航树（`groups`、`defaultPageId`、`sectionToPage`、`legacySectionMap`、`etag`），支持 `ETag` 304 条件请求，供 `/help` 三栏文档界面首屏按需加载。

`GET /api/help/pages/:pageId` 返回单个帮助页面内容（含 `headings`、`prev`/`next`、规范路径与 `markdownUrl`）；当 `:pageId` 以 `.md` 结尾时返回 `text/markdown; charset=utf-8` 纯文本 Markdown，便于编码工具直接读取。支持按既有 section id 与 legacy section id 解析映射；不存在时返回 `404 ERR_HELP_PAGE_NOT_FOUND`。页面 JSON 可返回 `descriptionDuplicatesLead?: boolean`，仅用于隐藏重复导语。JSON 校验器在手册、品牌与页标识后加 `json-v2` 和实际响应摘要，与原文独立。

`GET /api/help/llms.txt` 与 `GET /api/help/llms-full.txt` 以 `text/plain; charset=utf-8` 返回免登录、机器可读的帮助文档索引与全量纯文本语料（均支持 `ETag` 304）。

`GET /api/help/search` 在手册标题和正文中剥离深链模板后，用同一份纯文本做只读多关键词匹配、排名与摘要，返回命中章节的 `sectionId`、`pageId`、`groupTitle`、标题与纯文本片段。

`GET /api/help/diagrams/:id` 返回一张产品架构图（HTML）。`:id` 只能取已登记的两个值之一：`lucy-architecture-diagram`（产品架构图）与 `lucy-docs-flows`（文档流转图）。未知 id 返回 404 `ERR_HELP_DIAGRAM_NOT_FOUND`；路径穿越尝试同样返回 404。该端点只读。

`GET /api/help/guide/*` 只提供已迁入 `/help` 的附件与旧链接兼容：旧版静态 HTML 页面（如 `integration-mcp-python-java.html`、`asking-better.html`、`mcp-reference.html`）返回 302 并重定向到对应的 `/help` 页面或 `/api/help/diagrams/:id`；Python／Java 代码以 `text/plain` 返回，查询参数以 `application/json` 返回，均通过 `Content-Disposition: attachment` 提供文件名。未登记的旧页面与样式表返回 HTTP 404 和 `ERR_HELP_GUIDE_ASSET_NOT_FOUND`。该端点为只读帮助入口。

### Admin / 访问治理

Agent 列表与详情：

- `GET /api/admin/agents?range=7d|14d|30d`：默认完整列表（兼容既有调用方）。窗口统计写入 `summary.range` 与每条 `stats.windowStart/windowEnd`。省略 `range` 时 API 仍为近 7 天；WebUI Agent 列表默认 `range=30d`，页头可切换 7 / 14 / 30 天。旧 `range=90d` 当作 30 天。兼容字段 `*Last7d` 表示**当前选中窗口**的计数，不是永远 7 天。
- `GET /api/admin/agents?view=roster`（P1-58）：保持旧完整名册表示，含身份、角色、`tokens[]`、完整 `effectivePermissions`、`version`/`meta.snapshotVersion`，不读取审计统计。
- `GET /api/admin/agents?view=roster&projection=summary`（P1-66）：显式摘要白名单。身份、角色、配置时间、`legacyWildcard`、响应时刻的 `credentialSummary`、同槽编译结果的 `permissionSummary` 与警告；不含 `tokens[]`、`effectivePermissions`、`allow`、`constraints`、`stats`。`meta.projection=summary`、`projectionVersion=1`，与 statistics 共用原快照版本，严格匹配后 join；统计不可覆盖当前凭据计数。可带 range 兼容忽略新参数的旧端，新端摘要不读审计窗口。空、重复、未知 projection 或未配 roster 返回 400 `BAD_REQUEST`。默认与旧 roster、单对象、effective-permissions 和写入合同保持。名称抽屉只读 `/:userId?range=7d`；编辑继续完整 fresh 读取。
- `GET /api/admin/agents/statistics?range=7d|14d|30d&refresh=true|false`（P1-58）：独立统计分区，返回 `agents[].stats`、`summary` 与 `meta.statisticsAsOf`（统计时间）。已完成结果可在读取完成后 5 秒内复用（`meta.cache=hit`）；`refresh=true` 绕过已完成缓存（`meta.cache=bypass`）。失败时指标为 `null`/`unavailable`，不造零。路由注册在 `/:userId` 之前。
- `GET /api/admin/agents/:userId?range=7d|14d|30d`
- `GET /api/admin/agents/:userId/effective-permissions`

写入路径是 Role Set（Spec 168）：

- `POST /api/admin/agents`：必须传 `agent.roles`（至少一个正式角色），拒绝 `agent.allow`。只传 `agent.role` 时当成单元素数组。参考模板不可直接绑定。
- `PATCH /api/admin/agents/:userId`：允许 `name`、`note`、`enabled`、`roles`、`constraints`。只传 `patch.role` 时当成单元素数组。写入角色集合时落盘删除 `role`。
- `GET` 返回解析后的 `roles`。恰好一个角色时附带 `role`。`role` 与 `roles` 同时存在于磁盘时返回 `roleResolutionError`。
- 角色变更的 dryRun 返回服务端 `effectivePermissions`。
- `DELETE /api/admin/agents/:userId`：删除 agent 前先撤销 token。

新建请求：

```jsonc
{ "dryRun": true, "agent": { "id": "wangwu", "name": "王五", "note": "市场部分析助理", "roles": ["kx_readonly"] }}
```

PATCH 请求：

```jsonc
{ "dryRun": true, "version": "mtime-hash", "patch": { "roles": ["kx_readonly", "analyst"], "enabled": true }}
```

拒绝：

- `agent.allow` / `patch.allow` → `LEGACY_ALLOW_READONLY`
- 缺角色，或空 `roles` 且没有旧 ACL → `ROLE_REQUIRED`
- 同时传 `role` 与 `roles` → `ROLE_AND_ROLES`
- 无效 role → `INVALID_ROLE`
- 参考模板 → `REFERENCE_TEMPLATE_NOT_ASSIGNABLE`
- 启用 legacy wildcard agent 且未分配 role → `LEGACY_WILDCARD_AGENT_REQUIRES_ROLE`

Token：

- `POST /api/admin/agents/:userId/tokens` 只在响应中返回一次明文 token，yaml/audit 只保存 hash。
- `POST /api/admin/agents/:userId/tokens/:label/renew` 只更新 `expires_at`（审计 `token_renew`）；响应不含明文；已撤销不可续。
- `DELETE /api/admin/agents/:userId/tokens/:label` 先写 `revoked_tokens`，再更新 yaml。

Access write status（P1-59，只读）：

- `GET /api/admin/access-write-status/:operationId` 按客户端 `operationId` 查询 Role／Agent 保存终态；需登录，仅原提交账号 UID 或 owner 可读。
- 响应 `data.outcome` 为 `committed`｜`not_committed`｜`unknown`；返回历史提交绑定的对象版本与配置摘要，不返回 Token／完整 YAML，也不用当前文件冒充本次成功。
- 无持久记录、intent 仍 `pending`、回执不完整或审计不可达时均为 `unknown`。

Roles：

- `GET /api/admin/roles?includeTemplates=true` 返回 yaml role 与内置模板合并后的列表、工具、连接、展开 source 数与 warnings；返回项含 `source: "yaml" | "template"`，id 冲突时 yaml role 优先。`includeTemplates=false` 时只返回 yaml role。
- 角色选择器使用 `includeTemplates=false&snapshot=1` 时，成功的分页响应额外返回 `data.snapshotVersion`，标识生成该页的角色目录快照。换页后版本不一致时，从第 1 页重新读取。默认名册响应仍为 `data.roles` 和 `data.page`，每页 50 行。
- `GET /api/admin/roles/:roleId` 返回单个 role 详情。
- `GET /api/admin/roles/:roleId/context-access` 读取角色的上下文可见范围，供详情页异步补齐。返回 `skillAccess`、`wikiAccess` 与 `contextPolicyVersion`。角色不存在返回 `404 ROLE_NOT_FOUND`。
- `POST /api/admin/roles/_preview` dryRun 预览 role 写入结果和权限展开。
- `POST /api/admin/roles/:roleId/copy` 基于已有 role 复制新 role，默认 dryRun。
- `GET /api/admin/agents/:userId/effective-permissions` 返回 role 展开后的 `tools`、`connections`、`sources`、`snapshotHash`、`sourceMapVersion`。

Audit：

- `GET /api/admin/config-audit`
- `GET /api/admin/config-audit/export.csv`
- `GET /api/admin/audit`
- `GET /api/admin/audit/status`：只读诊断。返回服务审计 SQLite 连接的 `foreign_keys`／`foreign_key_children`／`foreign_key_violations`，以及 `writeHealth`（含 `pendingWrites` 等），供 UAT／运维确认写入已排空与 FK 实际开启；不改库。
- `GET /api/admin/audit/sources`
- `GET /api/admin/audit/:id/sources`
- `GET /api/admin/audit/export`
- `GET /api/admin/audit/export-metadata`
- `GET /api/admin/audit/export-pack`
- `GET /api/admin/audit/turns`
- `GET /api/admin/audit/turns/export`
- `GET /api/admin/audit/turns/:turnId`
- `GET /api/admin/audit/facets`（REQ-0220 附录 A 只读分面计数与水位读取）
- `POST /api/admin/audit/conversation-turns/purge`
- `POST /api/admin/audit/args-summary/scrub`
- `GET /api/admin/audit/:id/effective-association`
- `GET /api/admin/audit/association-revisions`
- `POST /api/admin/audit/association-revisions`
- `GET /api/admin/audit/export-inquiry-pack`
- `GET /api/admin/audit/v2/export-metadata`
- `POST /api/agent-audit/events`（受控客户端 observation 上报；凭据取自 `X-Agent-Audit-Token` 头并由服务端解析，不依赖 admin session；缺失或无效返回 `401 CREDENTIAL_INVALID`）
- `GET /api/admin/mcp-tools`

`GET /api/admin/config-audit` 查询 `config_change_log`，用于追踪 WebUI 对 `ktx.yaml`、`webui/config/access.yaml` 等治理配置的写入记录。

Query：

- `targetId`：按目标 ID 精确过滤，例如 agent id 或 connection id。
- `filePath`：按文件路径模糊过滤。
- `limit`：默认 `50`，最大 `500`。
- `offset`：默认 `0`。

响应：

```jsonc
{ "ok": true, "data": {
  "total": 1,
  "actorMode": "single_local_admin",
  "actorNotice": "当前为单管理员模式，actor=local-admin 仅表示本机管理入口，不具备多人问责语义。",
  "entries": [{
    "id": 1,
    "ts": "2026-06-21T10:00:00.000Z",
    "actor": "local-admin",
    "sessionId": "session-1",
    "filePath": "webui/config/access.yaml",
    "changeType": "agent_patch",
    "targetId": "workhorse",
    "oldSummary": {},
    "newSummary": {},
    "diff": "...",
    "requestId": "req-1"
  }]
}}
```

`GET /api/admin/config-audit/export.csv` 使用与 `/api/admin/config-audit` 相同的 `targetId` / `filePath` 过滤条件导出 CSV；响应带 UTF-8 BOM 与 `Content-Disposition: attachment; filename="config-audit-YYYYMMDD.csv"`。

`GET /api/admin/audit/sources` 从访问日志中聚合被 MCP tool 触达的表，供审计来源筛选和治理面板使用。协议类工具调用不计入统计。

Lucy v0.25 / P0-4 §3.4：表以**完整身份** `连接.Schema.表` 标识。同名表在不同连接上**不合并**——两个连接可以各自持有同一个 `Schema.表`。有来源记录（`access_log_sources`）的调用按其真实连接计数；没有来源记录的历史调用归入显式的 `unknown` 连接，不编造连接名。

响应：

```jsonc
{ "ok": true, "data": {
  "connections": [{ "connection": "conn_a", "calls": 3 }],
  "schemas": [{ "schema": "dataforai", "calls": 3 }],
  "topTables": [{ "table": "conn_a.dataforai.superstore_orders", "calls": 3, "denied": 1 }],
  "deniedTables": [{ "table": "conn_a.dataforai.superstore_orders", "calls": 3, "denied": 1 }]
}}
```

`GET /api/admin/audit/:id/sources` 返回单条 access log 解析出的来源表明细。`:id` 为正整数 `access_log.id`；无来源记录时返回空数组，非法 id 返回 `400`。

响应：

```jsonc
{ "ok": true, "data": {
  "accessLogId": 1,
  "sources": [{
    "id": 1,
    "ts": "2026-06-29T10:00:00.000Z",
    "userId": "workhorse",
    "tool": "sl_read_source",
    "connectionId": "mysql-aliyun",
    "schemaName": "dataforai",
    "sourceName": "superstore_orders",
    "physicalTable": "dataforai.superstore_orders",
    "extractionMethod": "semantic-layer",
    "confidence": "high",
    "createdAt": "2026-06-29T10:00:00.000Z"
  }]
}}
```

`GET /api/admin/audit` 查询 MCP access log；支持按 user、tool、outcome、时间范围、tableSearch、sessionId、turnId、platform 过滤。默认不包含协议类工具调用；传 `includeProtocol=true` 可包含 `tools/list`、`initialize`、`notifications/initialized`。

### 因果诊断

`GET /api/admin/diagnostics/causal` 供已登录的所有者或运维读取持久化诊断记录。可按 `kind`、`faultDomain`、`operationId`、`requestId`、`reloadId`、`processRunId`、`sinceMs` 和 `limit` 筛选，返回 `entries`、`totalMatched`、`processRunId` 和 `limits`。

`GET /api/admin/diagnostics/incident-bundle` 仅管理员可调用，只读导出脱敏故障诊断包 `lucy-incident-bundle-<ts>.tar.gz`（有界缓冲组包）。查询参数 `hours` 默认 `2`、允许 `1..24`，超限返回 `400 DIAGNOSTIC_RANGE_EXCEEDED`；受 `withHeavyWorkPermit({ class: "diagnostic_bundle" })` 限流，并发许可耗尽返回 `503 DIAGNOSTIC_EXPORT_BUSY` 与 `Retry-After`；单文件超切片上限时正常返回并在 `manifest.json` 标记 `truncated: true`；非管理员返回 `403`。权威契约见 [REQ-0297 Spec](../../docs/specs/lucy-20261222-req0297-runtime-blackbox-diagnostics-and-incident-bundle-spec.md) D4。

`GET /api/admin/diagnostics/runtime-summary` 仅管理员可调用，同权限、同 `hours` 校验，返回 `processRunId`、`startedAt`、`uptimeS`、窗口、`lastUncleanExit`、`lastProcessExit`、`eventLoopStalls` 与 `accessLog` 摘要；不打包、不占 `diagnostic_bundle` 许可。

### 运维步骤（P1-68）

权威契约见 [运维步骤账 Spec](../../docs/specs/lucy-20261120-ops-step-journal-spec.md) §3.4。

- `GET /api/admin/ops-steps?opId=&op=&step=&state=`：沿用已登录管理员鉴权，只读。返回当前进程读模型：`inFlight`（进行中）、`history`（已结束，超过 2000 行或 1 小时截断并给出原因）及写健康（`stdoutWriteFailed`、`stdoutDroppedCount`、`fileWritable`、`fileDroppedCount`、`formatDroppedCount`、`historyResidual`）。四个查询参数均为精确匹配筛选，同时作用于 `inFlight` 与 `history`。

测试挡板（Spec D11）：仅当 `LUCY_OPS_STEP_UAT=1` 时注册，否则路由不存在（404）。只用于 UAT 托住步骤与注入故障，不得替代真实业务操作；挡板忙时返回 `409 OPS_STEP_UAT_BUSY`。

- `POST /api/admin/ops-step-uat/reset`：重置步骤账与挡板状态。
- `GET /api/admin/ops-step-uat/diagnostic-state`：读取诊断采集门的实时状态（`inFlight`／`skippedInFlight`／`lastFinishedAt`／`cooldownRemainingMs`／`backgroundEnabled`），用于 UAT 超时注入前确定性等待槽位与冷却窗清空。
- `POST /api/admin/ops-step-uat/diagnostic` `{ steps, holdMs, lifecycle? }`：按已登记诊断步骤（`read_project`／`read_ktx_yaml`／`read_catalog_reloads`／`read_reload_state`／`probe_execution`）启动一次可托住的诊断，`holdMs` 0–3,700,000，`lifecycle` 为 `production`（默认）或 `isolated`；返回 `202`。
- `POST /api/admin/ops-step-uat/sync-section` `{ holdMs? }`：先返回 `202 { opId }`，随后进入 `uat_sync_section` 同步段占住事件循环，`holdMs` 0–10,000（默认 10,000）。
- `POST /api/admin/ops-step-uat/background` `{ enabled }`：暂停或恢复后台诊断采集；暂停时等待在途采集结束后返回。
- `POST /api/admin/ops-step-uat/stdout-failure` `{ mode: "error" | "short" }`：为下一条步骤行注入一次标准输出写错误或短写。
- `POST /api/admin/ops-step-uat/read-failure` `{ mode: "error" | "delay", delayMs? }`：登记一次管理读故障并返回 `token`；带 `GET /api/admin/ops-steps?uatFault=<token>` 读取时生效，`delay` 的 `delayMs` 为 1–10,000。
- `POST /api/admin/ops-step-uat/console-probe`：写一条普通 console 日志，用于验证普通日志不受步骤行抑制影响。
- `POST /api/admin/ops-step-uat/display-hold` `{ holds: [{ kind, holdMs }] }`：设置 generation display 的进程内具名扣留（真实 Promise，非 HTTP mock）；`kind` 为 `build`／`metadata`／`digest`，`holdMs` 0–60,000；返回当前 holds。
- `GET /api/admin/ops-step-uat/display-hold`：读取当前 display 扣留列表。
- `DELETE /api/admin/ops-step-uat/display-hold`：清空全部 display 扣留。
- `POST /api/admin/ops-step-uat/role-save-hold`：设置一次角色或行策略写入在登记写入意图后、提交前的扣留，`holdMs` 为 0–30,000，默认 0。0 清除扣留；返回当前 `holdMs` 与 `oneShot: true`。
- `DELETE /api/admin/ops-step-uat/role-save-hold`：清除尚未消费的扣留，返回 `holdMs: 0`。

## Lucy v0.25 新增端点

### 行级策略预览（只读）

`POST /api/admin/roles/preview-row-policy`

在不落盘的前提下预览行级策略草稿的**最终行约束**。请求体含 `roleId` 与 `tables`；响应给出每个表的预览、字段目录装载状态与候选摘要。预览走与运行时**同一条编译路径**，并把 Agent 个人行限制一并纳入。

- 只读端点，**不进入发布协调器**，不写任何配置或审计终态。
- 响应含 `candidateDigest`（候选摘要）与 `basePolicyVersion`（基线版本），供确认前比对。
- 目录不可用、能力未知或预览失败时，响应给出可归因原因，**不得**用「全部行」掩盖运维故障。

### 审计正式导出（v2）

`GET /api/admin/audit/export-v2` 与 `GET /api/admin/audit/export-pack-v2`

L25-09 S06／§12.5 的正式导出路径。账本上界 `S` 由服务端从 canonical ledger 的已提交上界取得，**不得**取投影自身序号。导出须同时满足「投影追上 S」与「能给出 as-of S 的正确视图」，否则失败而不静默换用较新数据。

导出包清单含 `exported_by` / `export_reason` / `export_approval_ref` 与跨文件关系声明；清单校验重算每个文件的 sha256 并校验跨文件关联键，**不以哈希字符串长度代替内容校验**。

### 审计只读对账视图

`GET /api/admin/audit/reconciliation/inquiries/:turnId`、`GET /api/admin/audit/reconciliation/usage`、`GET /api/admin/audit/reconciliation/export`

L25-02、L25-03 的只读对账展示。所有响应携带同一 `reconciliationContext`：规范化筛选、时区、账本上界 `watermarkSeq=S`、快照、计量单位与规则版本。**请求超过 S 的新事件不得混入当前页面或导出。**

- 问询详情给出完整表清单（`连接.Schema.表`，同名表不合并）、轮次、调用与尝试、耗时、预算状态与归属质量。
- 用法对账给出配置 Token 数（启用／停用分列）与窗口内活跃 Token 数，以及四类差异集合；**只有真实 `budget_stopped` 凭据**才判定「问询预算已用尽」。
- 比率同时给出 N／D；D=0 或不可观测时**不得**显示 0% 或 100% 的确定结论。
- CSV 导出与页面同源，保留空值与空值原因、防公式注入、不导出凭据。

`GET /api/admin/audit/export` 使用与 `/api/admin/audit` 相同过滤条件导出**调用流水** CSV，并对 spreadsheet formula 前缀做转义。可选 `bom=1` 前缀 UTF-8 BOM。文件名为 `audit-calls-YYYYMMDD-HHmmss-000001.csv`，按 `Asia/Shanghai` 精确到秒并带流水号；CSV 保留原始 `ts`（UTC），并新增 `ts_local`（`YYYY-MM-DD HH:mm:ss`）用于人工阅读和 Excel 解析。用户可见名称不得称为「审计证据」。权威契约见 Spec 137 与 Spec 141。

`GET /api/admin/audit/export-metadata?kind=calls|turns` 下载 CSV 字段说明 JSON。响应 `schemaVersion="audit-csv-field-metadata/v1"`，包含 `timezone`、`filenamePattern`、`generatedAt` 与按 CSV 列顺序排列的 `fields[]`，每个字段说明 `name` / `label` / `format` / `description` / `trigger`。非法 `kind` 返回 `400 ERR_INVALID_AUDIT_METADATA_KIND`。

`GET /api/admin/audit/export-pack` 导出**审计证据包** zip（文件名 `audit-pack-YYYYMMDDTHHMMSSZ-<8hex>.zip`）。包内含 `access_log.csv`、`access_log_sources.csv`、`permission_snapshots.jsonl`、`auth_failure_log.csv`、`audit_maintenance_log.jsonl` 与 `manifest.json`。Manifest 记录标准化后的有效筛选、逐文件 `filterScope`、产品 VERSION、rowCount/SHA-256、容量上限和 snapshot/source 完整性缺口。默认最多 10000 行/64 MiB，超限返回 `413 ERR_AUDIT_EXPORT_TOO_LARGE`；下载响应 `Cache-Control: private, no-store`。SHA 仅用于完整性自检，不是防篡改签名。见 Spec 137。

`POST /api/admin/audit/args-summary/scrub` 删除历史 `access_log.args_summary` 中的 `question` / `questionPreview` / `intentSummary`。请求体 `{ dryRun?: boolean, reason?: string }`，默认 dry-run；apply 时 reason 必填，并在同一事务追加不含原文的 maintenance 事件。见 Spec 137 §7。

`GET /api/admin/audit/turns` 返回问答轮次视图，合并 inferred turns 与客户端显式上报的 conversation turns。支持 `user`、`since`、`until`、`source=inferred|reported|all`、`lookbackHours`、`limit`、`offset`；默认 `source=all`、`limit=50`，最大 `500`。响应额外包含当前筛选窗口的 `summary`：`reportedCount` / `inferredCount` / `reportedShare`（上报占比，0–1），便于观察可选原文上报覆盖率；漏报不是错误。

`GET /api/admin/audit/turns/export` 使用同一轮次筛选契约导出访问问询 CSV；可选 `bom=1`。文件名为 `audit-turns-YYYYMMDD-HHmmss-000001.csv`。导出保持 inferred/reported 来源标签，不把推断问题当作已上报原文；「开始时间」「结束时间」为本地时间，「开始时间 UTC」「结束时间 UTC」保留原始值。

响应：

```jsonc
{ "ok": true, "data": {
  "total": 1,
  "summary": { "reportedCount": 0, "inferredCount": 1, "reportedShare": 0 },
  "entries": [{
    "id": "inf_20260629_001",
    "source": "inferred",
    "userId": "workhorse",
    "startedAt": "2026-06-29T10:00:00.000Z",
    "endedAt": "2026-06-29T10:00:05.000Z",
    "businessCallCount": 2,
    "questionSummary": "查询销售额",
    "confidence": "medium",
    "tools": ["sl_read_source", "sl_query"],
    "sources": [{ "physicalTable": "dataforai.superstore_orders" }]
  }]
}}
```

`GET /api/admin/audit/turns/:turnId` 返回单个轮次详情。`inf_` 前缀查询 inferred turn，否则查询 reported conversation turn；不存在时返回 `404`。响应包含关联 access logs、sources、question summary/preview，以及 inferred turn 的 evidence。

`POST /api/admin/audit/conversation-turns/purge` 手动触发 conversation turn retention 清理。请求体支持 `retentionDays` 与 `dryRun`；返回删除计数与 cutoff 等清理结果。

请求：

```jsonc
{ "retentionDays": 30, "dryRun": true }
```

`GET /api/admin/trace/events` 查询 Trace / Evidence Kernel 的只读事件流。必须传 `traceId` 或 `turnId`；可选 `spanType`、`status`、`limit`。响应只返回已脱敏 metadata、policy decision、artifact hashes 与 evidence refs，不返回物理结果集明细、原始 SQL AST、未脱敏 Token/secret 或完整原始问题。

响应：

```jsonc
{ "ok": true, "data": {
  "events": [{
    "id": 1,
    "traceId": "trace_8b9d...",
    "spanId": "mcp_tools_call:lucy_query:trace_8b9d...",
    "spanType": "mcp_tools_call",
    "actorKind": "agent",
    "status": "ok",
    "startedAt": "2026-08-03T10:00:00.000Z",
    "requestId": "1",
    "metadata": { "tool_name": "lucy_query" }
  }],
  "evidence": [{
    "id": 1,
    "traceId": "trace_8b9d...",
    "evidenceKind": "access_policy",
    "evidenceRef": "lucy_query",
    "relation": "used"
  }]
}}
```

`GET /api/admin/mcp-tools` 返回当前已知 MCP tool 列表，并标记全局 deny 状态。

`GET /api/admin/mcp-runtime/status` 返回 Config、Catalog、Policy Runtime 与常驻 KTX MCP Execution Runtime 的分层状态；Catalog 同时返回 `lastByConnection` 的最近 reload 摘要。响应只包含 `ktx.yaml` 的 SHA-256 摘要和连接 ID，不返回密码、Token 或 `.ktx/secrets/**` 内容。执行层状态为 `unknown | ok | stale | unavailable | error`；MCP 上游可达但无法证明某连接已加载时必须返回 `unknown`，不得把独立 `ktx connection test` CLI 的成功当作运行时确认。

`POST /api/admin/mcp-runtime/canary` 请求体为 `{ connectionId, agentId?, sourceName?, mode? }`，其中 `mode` 为 `connection | tools_list | catalog | query`。响应逐项返回 `config`、`catalog`、`policy`、`execution_tools_list`、`execution_query` 检查及 `executionRuntimeAck`。当当前 KTX 版本无连接加载自省且当前配置摘要没有成功查询证据时，返回 `status="blocked"`、`executionRuntimeAck=false`、`decisionReason="execution_canary_blocked"`；上游不可达返回 `execution_runtime_unavailable`。

`POST /api/admin/mcp-runtime/reload` 请求体为 `{ connectionId?, reason? }`，均可选，`connectionId` 缺省表示全部连接。仅所有者可调用，且鉴权模式先于 owner 校验：鉴权模式非 `required` 返回 400 `AUTH_NOT_CONFIGURED`，未登录返回 401 `AUTH_REQUIRED`，非 owner 返回 403 `OWNER_REQUIRED`。成功返回 `{ ok: true, data: { requestId, reloadStatus, configVerification, mcpReachable?, requestedDigest, actualDigest?, startedAt, finishedAt?, durationMs?, detail? } }`，其中 `reloadStatus` 为 `succeeded | failed | already_running | unsupported`，`configVerification` 为 `verified | failed | unverified`——进程重启成功与配置连接级验证为**正交**两轴，不得互相替代。失败如实报告并允许修复后重试，**不回滚 `ktx.yaml`**。权威契约见 Spec 191 §6–§8。

### 界面使用（Spec 148）

`POST /api/admin/ui-usage/page-view` 记录一次 WebUI 页面打开。请求体 `{ "pathname": "/catalog" }`。走现有 WebUI 管理员鉴权；required 且未登录返回 401。成功 `{ ok: true, data: { recorded: true | false } }`（跳转路径可为 `recorded: false`）。非法路径返回 400，错误文案不回显路径。

`GET /api/admin/ui-usage/overview?hours=24|168` 返回界面使用聚合：`pageViews`、`visitorCount`、`activeMenuCount`、`unmappedViews`，以及 `groups` / `menus` / `pages` 排行（`{ id, label, visits }`）。仅接受 24 与 168，缺省或其他值按 168。`pageViewSeries` 只拆开 `pageViews`，见 Spec 166。权威契约见 Spec 148 与 Spec 166。

`POST /api/admin/ui-usage/catalog-navigation-event` 记录 `/catalog` P0 的匿名交互事件。请求体 `{ visitId, eventType, contextLevel? }`；只接受 Spec 152 定义的事件与层级枚举。事件只写本机审计库，不保存账户、URL、查询串、搜索词或业务对象名。成功返回 `{ ok: true, data: { recorded: true | false } }`；非法请求返回 `400 CATALOG_NAVIGATION_EVENT_INVALID`。

`GET /api/admin/ui-usage/catalog-navigation?hours=24|168` 返回 Spec 152 的聚合访问数、结果访问数、首个结果前语义操作分位数、动作计数与树选择层级；不返回事件明细或 `visitId`。窗口规则与界面使用聚合一致。

### 调用监控（Spec 143）

`GET /api/ops/call-monitor?range=1h|24h|7d|30d&slowMs=` 返回 MCP 业务工具调用的准实时聚合，以及同一窗口的分桶序列：吞吐、成功率 / 错误率 / 拒绝率、多数请求耗时（P95）、慢于多数请求计数、SLO 违规、Top 工具（≤10）、最近失败与拒绝短表（≤20）和 `series`。事实源为 `audit.sqlite` access_log，排除协议工具；响应不得包含 Eval / Hermes 字段。权威契约见 Spec 143 与 Spec 165。

### MCP Proxy

`POST /mcp` 在 7879 端口运行，使用 Bearer token 识别 agent，执行 ACL 裁决并写访问日志。代理工具包括 KTX MCP 上游工具和 `kx_catalog` 本地目录工具。

### 部署模式与首个所有者引导（企业安全 V-01 · A0 最小版）

`LUCY_DEPLOYMENT_MODE=customer|development`，缺省 `customer`，其他取值拒绝启动。`customer` 下 `GET /api/auth/status` 的 `mode` 永不为 `open`（无启用管理员 → `bootstrap`），`LUCY_WEBUI_AUTH=off` 不生效；`development` 保持原行为。

`POST /api/auth/bootstrap` 在 `customer` 模式下还需请求头 `X-Lucy-Bootstrap-Token`，对照 `LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE` 指向的 Secret 文件（`timingSafeEqual`）。新增错误码：

| 状态码 | 错误码 | 含义 |
|---|---|---|
| 503 | `BOOTSTRAP_NOT_PROVISIONED` | 未配置 `LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE`，或文件不可读 / 为空 |
| 401 | `BOOTSTRAP_TOKEN_INVALID` | 缺少或不匹配 `X-Lucy-Bootstrap-Token` |

持久限速、并发互斥与持久引导状态见企业安全 Spec §3.1 / T02。

### Wiki / Skill 对象授权与并发（企业安全 T05 / T06，取代 Spec 170 的全开放）

**授权事实源：** Skill frontmatter `roles_allowed`、Wiki frontmatter `allowed_roles`。缺失或 `[]` 无人可见；精确 `["*"]` 表示所有有效已分配 Role（不是匿名公开）；`*` 与 Role 混用、非数组、非字符串元素为损坏声明，保存 / 导入返回 `400 CONTEXT_ACL_INVALID`（Skill 为 `400 skill_roles_invalid`），运行时对象拒绝。`sl_refs`、Skill prerequisites、`visibility`、目录名均不授权。Agent 侧同一 Role 须同时匹配对象授权与通道（`wiki_search` / `wiki_read` / `lucy_skill_search` / `lucy_skill_read`）。

**Wiki 版本保护：**

| 端点 | 变更 |
|---|---|
| `GET /api/wiki` | 每条 `pages[]` 增加 `acl`（与单页相同），供文档库展示 Agent 可见范围 |
| `GET /api/wiki/:key` | 响应增加 `file_version`（`sha256:<hex>`，文件字节）与 `acl`（`missing` / `empty` / `all` / `roles` / `corrupt`）；`frontmatter.allowed_roles` 仅在声明合法时返回 |
| `PUT /api/wiki/:key`（`dryRun:false`） | 页面已存在时必须带 `expected_version`：缺失 `428 wiki_expected_version_required`，过期 `409 wiki_write_conflict`；`frontmatter.allowed_roles` 为空值之外的合法数组才改写授权，否则保留现有声明 |
| `POST /api/wiki/upload/preview` | 响应增加 `currentFileVersion` 与 `allowedRoles`；新页面无 ACL 时 `warnings` 提示无人可见 |
| `POST /api/wiki/upload/commit` | 覆盖已存在页面须带 `expected_version`（428 / 409 同上）；请求可带 `allowed_roles`（上传预检所选对象授权，含 `[]`）；未带时若上传内容也未声明 `allowed_roles` 则沿用页面当前授权（新建则无人可见） |
| `POST /api/wiki/:key/versions/:versionId/restore` | 恢复正文与属性，但**保留当前** `allowed_roles`，不复活历史上更宽的授权 |

Skill 写入沿用 `expected_version`（428 `skill_expected_version_required` / 409 `skill_write_conflict`）；`POST /api/skills`、`PUT /api/skills/:domain/:name` 现在写入请求中的 `roles_allowed`，新建缺省写 `roles_allowed: []`。

**Role 管理：**

| 状态码 | 错误码 | 含义 |
|---|---|---|
| 409 | `ROLE_REFERENCED_BY_CONTEXT` | 删除 Role 时仍有 Wiki / Skill 授权指向它；`error.detail` 为 `{ skills: [...], wiki: [...] }`（仅对象标识） |
| 409 | `ROLE_ID_RETIRED` | 已删除的 Role 标识永久退役（`role_id_tombstones`），创建 / 复制不可复用 |
| 409 | `ROLE_ID_HAS_CONTEXT_REFERENCES` | 新 Role 标识已出现在历史 ACL 中；清理引用，或在请求体显式带 `acknowledgeContextReferences:true` 后才创建 |
| 503 | `SECURITY_STORE_UNAVAILABLE` | 无法读取 / 写入退役状态，拒绝删除或创建 |

`GET /api/admin/roles/:roleId` 增加只读的 `wikiAccess`（与 `skillAccess` 同形）和 `contextPolicyVersion`。

**MCP 外部响应：** 对按 key / URI 指定的未授权、不存在、草稿、停用对象，`resources/read`、`prompts/get` 返回 JSON-RPC error `-32003`，`message` 与 `data.reason` 均为 `context_not_available`；`lucy_skill_read`、`wiki_read` 返回 `isError:true`，文本为 `context_not_available`。无正式 Role 的 legacy direct-allow Agent 返回 `context_role_required`。具体内部原因只进入受保护审计。

**管理侧导出：** `POST /api/semantic-assets/export` 在包含 Wiki / Skill 时向安全账本写入操作者记录（账本不可用返回 `503 SECURITY_STORE_UNAVAILABLE`）；它不是 Agent 通道。

**迁移工具：** `cd webui && npx tsx ../scripts/security/migrate-context-acl.mts --project-dir <dir> --dry-run` 输出仅含元数据的迁移报告（`inventoryDigest`、保留 / 显式全角色 / 待确认 / legacy Agent）；`--apply --owner <id> --expected-digest <digest> --decisions <file> --backup-dir <dir>` 仅 owner 可执行，整批预检通过后才写入，带加密备份与持久 journal。先在合成 fixture 上运行；对客户私有配置执行属部署授权范围。

### 业务 Wiki 访问权限管理（Spec 193 / Plan M66）

**授权事实源不变：** 业务 Wiki 的对象授权仍然只有文档 frontmatter `allowed_roles`。本节新增的端点**只**改写这一份声明：正文逐字保留，未知 frontmatter 字段及其值语义保留，不经过完整正文草稿往返。

#### 新增端点

```text
GET  /api/wiki/:key/access
POST /api/wiki/:key/access/preview
PUT  /api/wiki/:key/access
POST /api/wiki/access/batch/preview
POST /api/wiki/access/batch/commit
GET  /api/wiki/access/batches/:operationId
```

`GET /api/wiki/:key/access` → `data` 为授权摘要：

```ts
type WikiAccessSummary = {
  key: string;
  file_version: string;          // sha256:<hex>，文件字节
  acl: ObjectAcl;                // missing | empty | all | roles | corrupt
  declared_role_count: number | null;  // roles 取声明数；all/corrupt 为 null；missing/empty 为 0
  role_effects: Array<{
    role_id: string;
    known: boolean;              // 未知 Role 保留为 known=false，不映射同名新 Role
    discover_enabled: boolean;   // 该 Role 是否开通 wiki_search
    read_enabled: boolean;       // 该 Role 是否开通 wiki_read
    assigned_agent_count: number; // 实际绑定该正式 Role 的已启用 Agent 数
    assigned_agent_ids: string[];
  }>;
  declared_without_discover: number;
  declared_without_read: number;
  role_channel_version: string;  // 全局 Role/通道/Agent 绑定版本
  pending_change?: { operation_id: string; state: "pending" | "needs_review" };
};
```

`POST /api/wiki/:key/access/preview` 请求 `{ allowed_roles, expected_version }`，返回旧/新 ACL、`direction`（`narrow` / `widen` / `neutral`）、`noop`、Role 通道效果、`role_channel_version` 与 `preview_digest`。摘要绑定 key、当前 `file_version`、规范化候选 ACL 与全局 `role_channel_version`。

`PUT /api/wiki/:key/access` 请求 `{ allowed_roles, expected_version, preview_digest }`。服务端在共享写入队列内重算候选并核对摘要，不信任客户端回传的 direction。规范化后 ACL 无变化 → 返回 `status: "noop"`，不写文件、不新增版本、不写审计。

`POST /api/wiki/access/batch/preview` 请求 `{ items: [{ key, expected_version }], action }`，返回逐篇 `old/new/direction/noop`、汇总、`role_channel_version`、`plan_digest` 与 `operation_id`。`action` 只有两种：

```ts
type WikiBatchAccessAction =
  | { mode: "add"; role_ids: string[] }        // 并集；至少一个 Role；不接受 "*"
  | { mode: "replace"; allowed_roles: string[] }; // 精确值；可 [] 或 ["*"]，各自需独立确认
```

`POST /api/wiki/access/batch/commit` 请求 `{ operation_id, plan_digest, idempotency_key, items, action, confirmed_empty?, confirmed_all? }`。返回逐篇结果（`applied` / `noop` / `conflict` / `failed` / `not_run` / `needs_review`）。批量**不是**跨文件事务：已成功的文档不回滚。

`GET /api/wiki/access/batches/:operationId` 按 operation id 还原批量结果，页面刷新或断网后可恢复查看。

#### `GET /api/wiki` 的聚合授权字段

`GET /api/wiki` 在**一次**聚合响应中为每篇文档返回 `access`（`file_version`、规范化 `acl`、缺通道计数、pending 状态），并在响应顶层返回 `role_channel_version`。Role / Agent 配置在该请求内只读取一次；列表不嵌入正文、完整 Agent id 清单或逐 Role 效果明细，前端不得为每行再调用 access API。

#### 上传授权选择（`POST /api/wiki/upload/preview` / `commit`）

上传预检的 `data.access` 段包含：`current_acl`（目标不存在时为 `null`）、`uploaded_acl`、`final_acl`、`suggested_selection`、`direction`、`role_effects`、`declared_role_count`、缺通道计数、`role_channel_version`、`preview_digest` 与 `issues`。

提交必须携带**原始 Markdown**、明确的 `access` 选择、`confirmed_empty` / `confirmed_all`（按最终值）、`expected_version`（覆盖已有文档时）与 `preview_digest`：

```ts
type WikiUploadAccessSelection =
  | { mode: "preserve_current" }              // 仅覆盖已存在文档；逐字保留当前声明（含损坏声明）
  | { mode: "use_uploaded" }                  // 要求文件内声明合法
  | { mode: "set"; allowed_roles: string[] }; // 总是用规范化后的值替换
```

**不再接受**把预检返回的 `proposedMarkdown` 当作下一次上传源；缺少 `access` → `400 wiki_upload_access_required`（不提供静默沿用旧客户端行为的兼容分支）。

#### 既有写路径的并发基线

| 端点 | 变更 |
|---|---|
| `PUT /api/wiki/:key` | 已存在文档缺 `expected_version` → `428 wiki_expected_version_required`，过期 → `409 wiki_write_conflict`；同时改写 `allowed_roles` 时走统一的安全写入原语 |
| `POST /api/wiki/upload/commit` | 覆盖已存在页面须带 `expected_version`（428 / 409 同上）**以及** `access` 与 `preview_digest`；`mode=create` 要求目标不存在、`mode=replace` 要求目标存在且版本匹配，否则 `409 wiki_write_conflict`（不会自动互相转换） |
| `POST /api/wiki/:key/versions/:versionId/restore` | 须带 `expected_version`（428 / 409）；恢复正文但**保留当前** `allowed_roles`，不复活历史更宽授权 |
| `POST /api/wiki/:key/move` | 须带 `expected_version`（428 / 409） |
| `DELETE /api/wiki/:key` | 须带查询参数 `expected_version`（428 / 409） |
| `POST /api/wiki/directories/rename` | 预检返回逐文档 `fileVersion` 与 `preview_digest`；提交可带 `expected_versions` 与 `preview_digest`，队列内逐篇重验 |

#### 稳定错误码

| 状态码 | code | 含义 |
|---|---|---|
| 400 | `wiki_upload_access_required` | 上传 commit 缺少明确 access selection；零写入 |
| 400 | `wiki_batch_empty` | 服务端去重后没有文档 key |
| 400 | `wiki_batch_limit_exceeded` | 去重后超过 100 篇 |
| 400 | `wiki_batch_blocked` | 批量计划存在阻断性校验问题（例如 add 遇到损坏 ACL）；零写入 |
| 400 | `wiki_access_frontmatter_invalid` | 文档 frontmatter 无法解析或无法写回；零写入 |
| 400 | `CONTEXT_ACL_INVALID` | ACL 声明损坏或请求值非法（沿用既有契约） |
| 409 | `wiki_upload_preview_stale` | 上传候选、目标版本或授权效果已变化；零写入 |
| 409 | `wiki_expected_version_required` | 已存在文档的写操作缺少 `expected_version`（HTTP 428） |
| 409 | `wiki_access_preview_stale` | 单篇授权预检已过期 |
| 409 | `wiki_batch_preview_stale` | 批量提交前至少一项或角色图已过期；零写入、零 journal |
| 409 | `wiki_batch_idempotency_conflict` | 幂等 key 已绑定另一份 plan |
| 409 | `wiki_access_change_pending` | 对象存在未决扩权操作；该 key 的 Agent 搜索与读取继续拒绝，其他写路径被阻断 |
| 409 | `wiki_write_conflict` | 文档版本或目标存在状态冲突（沿用现有 Wiki 并发契约） |
| 503 | `config_audit_unavailable` | 配置审计 intent/terminal 不可用；不得返回成功 |
| 503 | `SECURITY_STORE_UNAVAILABLE` | 安全操作或 hold 投影不可用；保持拒绝 |

#### 扩权 hold 与批量 journal

* 任何 `direction=widen` 的授权变更先写 durable security operation，再写文档；hold 由 `.ktx-ui/security.sqlite` 的 per-key 投影派生。hold 存在或投影不可读时，该 Wiki key 的 Agent 搜索与读取**全部**拒绝。
* 目标字节已落盘但安全状态未提交时，恢复为 `needs_review` 并继续 hold；系统不自动重放扩权写入，也不自动确认扩权。
* 批量 journal 与幂等记录复用 `.ktx-ui/security.sqlite`（FULL 持久化、0600 权限），不另建含 ACL 明细的 JSON sidecar。journal 仅记录 key、版本、ACL 摘要、状态、actor、时间与稳定错误码，**不写正文、凭据或绝对主机路径**。
* access 端点与 journal 均不返回或存储 Markdown 正文与 Token。

#### 已知边界

* 队列与 hold 只覆盖 Lucy 支持的单实例、单副本部署；直接编辑 Wiki 文件、多个 WebUI 进程共享写入同一内容目录属于不支持的多写者拓扑，不提供跨进程 CAS 或分布式事务保证。
* 目录权限继承、Skill 批量授权、定时授权、审批流与移动目录时的权限重算不在本轮范围。

## Lucy v0.25 P1 梯队新增端点

本节登记 v0.25 P1 梯队（P1-1…P1-4）新增的 Admin 端点。权威契约见
[P1-1 行策略模板与按表反查 Spec](../../docs/specs/lucy-20261025-v0p25-row-policy-templates-and-view-spec.md)、
[P1-2 授权摘要 Spec](../../docs/specs/lucy-20261025-v0p25-access-authorization-summary-spec.md)、
[P1-3 访问关系图 Spec](187-access-relation-sankey-spec.md)、
[P1-4 Hive 直连 Spec](../../docs/specs/lucy-20261025-v0p25-hive-direct-connection-spec.md)。

四组端点共享同一套口径硬约束：

- **只读面不写配置**：`GET` 端点不进入发布协调器，不写任何配置或审计终态。
- **同源快照**：每个响应都发布 `configVersion` / `policyVersion` / `sourceMapVersion` / `capabilityDigest` 四元组；一次响应内不得混用两个世代。
- **计数口径唯一**：授权路径数（去重 `(Agent, Role, Connection, Schema, Table)`）与去重表数（规范源键四元组）是两个不同的数，任何字段不得互相冒充。
- **降级显式**：配置不可读 / 非法 / 路径不一致时返回 `unavailable` 与可归因原因，**不得**用空集合或 0 冒充「没有授权」。

### 语义任务绑定（REQ-030-114 Lane B）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/semantic-tasks/:conn/:source` | GET | 任务列表（治理视图，含 objects 与版本代次）。存储于 content root 的 `semantic-tasks/<conn>/<source>.tasks.json`。 |
| `/api/admin/semantic-tasks/:conn/:source` | POST | 发布任务："{ id, label, scope, purpose, objects: [{ kind: wiki|skill|semantic, ref }] }"。校验失败（400 INVALID_TASK）整批拒绝保留旧版本；同 id 同版本重复发布 409 TASK_ID_CONFLICT（force:true 视为修订，版本自增）。 |
| `/api/admin/semantic-tasks/:conn/:source/:taskId` | DELETE | 撤回任务（404 TASK_NOT_FOUND 当已撤回）。撤回后旧版本标识由 proxy 按当前代次判为 unknown。 |

### 行策略模板与按表反查（P1-1）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/row-policy/templates` | GET | 模板读取模型。Query：`connectionId` / `schema` / `sourceName`（三者齐全才做按表可用性判定）。响应含模板目录、引用关系、**不可绑定项及其原因**（原因在选择时即披露，不等到保存）、目录级 issue。 |
| `/api/admin/row-policy/templates/validate` | POST | 候选校验，**不落盘**。请求体 `{ operation }`。 |
| `/api/admin/row-policy/templates/batch` | POST | 批量模板读取模型（只读，REQ-0131）。请求体 `{ tables, onlyWithTemplates? }`；`tables` 超上限（600）返回 `400 ROW_POLICY_TEMPLATES_BATCH_LIMIT`；响应按规范源键给出 `items` 与 `missingCount`。 |
| `/api/admin/row-policy/templates` | POST | 新建模板。请求体 `{ name, description?, predicates, dryRun?, version?, candidateDigest? }`。默认 dryRun。 |
| `/api/admin/row-policy/templates/:name` | PATCH | 改名 / 改定义。请求体 `{ name?, description?, predicates, dryRun?, version?, candidateDigest? }`。默认 dryRun。 |
| `/api/admin/row-policy/templates/:name` | DELETE | 删除模板。**有引用时拒绝且零写入**；无引用可经 dry-run 保存。请求体 `{ dryRun?, version?, candidateDigest? }`。 |
| `/api/admin/row-policy/views/tables` | GET | 按表反查清单。Query：`connectionId` / `schema` / `sourceName` / `roleId` / `agentId` / `restricted`。表集合按**规范源键**去重，同名不同连接 / Schema 不合并。 |
| `/api/admin/row-policy/views/filter-options` | GET | 返回行权限视图的连接与 Schema 筛选项，以及 `snapshot`、`state`、`status` 和 `failures`。不展开逐表行级授予。 |
| `/api/admin/row-policy/views/table` | GET | 单表反查。Query：`connectionId` / `schema` / `sourceName`（三者齐全才定位单表）。响应含逐 Role 分支、Agent 个人行限制与最终行约束。 |
| `/api/admin/row-policy/downgrade/scan` | GET | REQ-0273：扫描持久配置中的 `row_policy.version >= 2`（可转换／阻断计数）。仅所有者。 |
| `/api/admin/row-policy/downgrade/enter` | POST | REQ-0273：进入受控降级维护写窗；存在不可转换 v2 时 `409`。仅所有者。 |
| `/api/admin/row-policy/downgrade/convert` | POST | REQ-0273：带维护凭据串行转换下一笔可无损 v2。请求体 `{ maintenanceToken }`。仅所有者。 |
| `/api/admin/row-policy/downgrade/complete` | POST | REQ-0273：复扫与摘要核验通过后退出降级写窗。请求体 `{ maintenanceToken }`。仅所有者。 |
| `/api/admin/row-policy/checkpoint` | GET／POST | REQ-0273：读取／写入恢复检查点（`checkpoint_seq`／哈希／快照）。仅所有者。 |
| `/api/admin/row-policy/checkpoint/preview-cutover` | POST | REQ-0273：预演切回完整性（断档／截断／哈希链／payload）。通过后冻结授权写。仅所有者。 |
| `/api/admin/row-policy/checkpoint/cutover` | POST | REQ-0273：零增量核验后正式切回；水位前进或完整性失败时阻断。仅所有者。 |

写入端点的共同约定：

- **候选摘要失效**：草稿变更后旧 `candidateDigest` 作废，必须重新 dry-run 才能正式保存。
- **回滚即失败**：写被回滚（`rolledBack === true`）时返回 `500 ROW_POLICY_TEMPLATE_WRITE_ROLLED_BACK`，**绝不**返回 `written: true`。
- **目录级与选择器级分离**：目录级 issue 降为 `templateWarnings` 不阻断写入；选择器级非法引用返回 `400`。
- 角色写入路径对模板引用的校验口径与本组端点一致（引用不可解析 → 400）。

### 行权限配置向导（REQ-0130）

权威 Spec：[行权限配置任务向导 Spec](../../docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md)。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/row-policy/setup-wizard` | POST | 行权限配置任务向导编排：复用 Role 新建 + Agent patch（inject）路径，门禁／确认／并发编辑契约与既有路径共享。请求体 `{ agentId, connectionId, schema, sourceName, roleId?, predicates, replaceRoles?, rowPolicyConfirmation? }`，默认 dryRun（dryRun-first）；确认只在 Role create 时消费，Agent PATCH 不重复消费。 |
| `/api/admin/row-policy/value-candidates` | GET | 谓词候选值。Query：`connectionId` / `schema` / `sourceName` / `field`（四者必填，缺省返回 `400`）。当前切片未接共享 DB 探针，恒定返回 `unavailable`，向导应手填取值（SC-08／SC-17）。 |

### 授权摘要（P1-2）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/authorization-summary/agent/:userId` | GET | Agent 的**已提交**授权摘要。Agent 不存在返回 `404 AGENT_NOT_FOUND`。 |
| `/api/admin/authorization-summary/role/:roleId` | GET | Role 的已提交授权摘要。Role 不存在返回 `404 ROLE_NOT_FOUND`。 |
| `/api/admin/authorization-summary/agent/:userId/preview` | POST | Agent **草稿候选**摘要。请求体 `{ name?, enabled?, role?, roles?, constraints? }`。草稿只在内存里 overlay，不落盘、不换已提交策略。 |
| `/api/admin/authorization-summary/role/:roleId/preview` | POST | Role 草稿候选摘要。请求体 `{ role }`。 |

- 响应为 `{ summary, candidateDigest }`；`candidateDigest` 是失效令牌：草稿一变，上一份候选摘要即失效，不得用于确认新草稿。
- 摘要内 `headline.grantPathCount`（授权路径数）与 `headline.tableCount`（去重表数）**分别表达**；`enabledTableCount` 在分母不可证明时为 `null`，**不是 0**。
- 行边界保留 `OR-of-AND` 结构：两个受限 Role 仍是两个 OR 分支，不折叠成 AND；Role 摘要不冒充 Agent 的 `FinalRows`。
- 授权摘要**不占独立侧栏导航位**：它是 Agent 详情页与 Role 详情页的只读投影，独立路由仅 URL 可达。

### 访问关系图（P1-3）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/access-map` | GET | 授权骨架 ＋ 访问内核的只读关系图。Query：`agent` / `role` / `token` / `table` / `connection` / `window` / `layer` / `trust` / `view` / `focus`。 |

- **非法参数值 → 400**，且**不**静默纠正成默认值（被悄悄改写的分享链接会让用户误以为「这个 Agent 没有授权路径」）。
- 响应含 `meta.grant`（授权面状态与四元组快照身份）、`meta.access`（访问面状态与口径）、`meta.counts`（`grantPaths` / `tables` / `accessPaths` / `grantUsers` 等，**四种计数分别表达**）、`meta.signals`（`dormantEdges` / `needsReviewEdges` / `confirmedUnauthorizedEdges`）、`meta.snapshotCoverage`（可关联快照数 / 需复核记录数 / 缺失或无效数 / 覆盖率）。
- **流守恒**：Role / Connection / Schema 等中间节点的入流授权路径数 ＝ 出流授权路径数（误差 0）；Agent 是源点、Table 是汇点、Token 是凭证叶（零流）。守恒自检失败返回 `500 ACCESS_MAP_BUILD_FAILED`，**不返回空图冒充正常结果**。
- **两档信号措辞**：需复核档文案**不得**出现「越权」二字；确凿越权档必须标注判定来源为**调用当时**的授权快照（`permission_snapshot_hash` 关联 `permission_snapshots`）。快照缺失、损坏或身份不一致时只保留「需复核」，不得升级为确凿越权，也不得把低覆盖率解释为低越权率。
- 端点为纯 GET：POST / PUT / DELETE 一律 404（只读旁路，不改配置、不改运行时授权）。

### Hive 直连配置面（REQ-0197）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/hive/connections` | GET | Hive 连接读取模型，并给出与 `ktx.yaml` 合并后的统一连接视图。配置不可读返回 `500 HIVE_CONFIG_UNREADABLE`；连接 id 冲突返回 `409 HIVE_CONNECTION_ID_CONFLICT`（**失败关闭**，不得靠隐藏一侧来消解冲突）。 |
| `/api/admin/hive/connections` | POST | 新建或整体替换一个连接。请求体 `{ connection, dryRun? }`。设为 `true` 时返回配置差异，预览期间配置零写入。设为 `false` 时先探测，再提交配置，基础认证支持单次 `credential` 输入。非法输入返回 `400 BAD_REQUEST`。 |
| `/api/admin/hive/connections/probe` | POST | 使用受管 Hive JDBC 执行器探测指定 HiveServer2。请求体 `{ connection, credential? }`，基础认证的临时密码仅通过 `credential` 传入，连接体保持凭据引用。成功返回 `serverVersion`。非法输入返回 `400 HIVE_CONNECTION_INVALID`，认证失败、网络故障、超过默认 8 秒探测期限分别返回 `422 HIVE_PROBE_AUTH_FAILED`、`422 HIVE_PROBE_NETWORK_FAILED`、`422 HIVE_PROBE_TIMEOUT`，其他探测失败返回 `422 HIVE_PROBE_FAILED`。 |
| `/api/admin/hive/connections/:id/test` | POST | 以已保存配置探测 HiveServer2，返回 `serverVersion`，探测失败使用与 `/probe` 同一分类。 |
| `/api/admin/hive/connections/:id/sync-metadata` | POST | 采集请求数据库的 Hive 表清单和分区画像，写入对应 Manifest 并返回三态画像。 |
| `/api/admin/hive/connections/:id` | DELETE | 删除一个连接。连接不存在返回 `404 hive_connection_not_found`。 |

- Hive 连接的读改写**整体在写锁内**完成，读到的旧值不得被并发写覆盖。
- 连接项校验含值级校验：LDAP url 携带明文口令等形态直接拒绝。
- **规范源名格式** `<schema>_<table>`（如 `finance_orders`）：Manifest 键与 overlay 文件名须遵循，不符即 `hive_source_name_mismatch` 显式报错。
- 受管执行器和编译桥分别处理只读执行与 SQL 编译。分进程写入通过策略／目录代次确认返回结果。认证状态和真实 HS2 验收记录见 REQ-0197 测试套件。

## Lucy v0.25 P2 梯队新增端点

### 可选 SMTP 通知（L25-05，S1／S2）

权威契约见 [可选 SMTP 通知 Spec](../../docs/specs/lucy-20261025-v0p25-smtp-notifications-spec.md) §7。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/notifications/status` | GET | 通知运行状态。**owner-only**，非 owner 返回 `403 OWNER_REQUIRED`，未登录返回 `401`。响应含 `enabled`、`state`（`disabled`／`unavailable`／`ok`／`degraded`）、`auditHealth`、`recipientCount`、队列计数与最近封闭错误码。**不返回 host、username、from、收件人或任何 secret**。 |
| `/api/admin/notifications/test` | POST | 提交一封测试邮件。**owner-only**，非 owner 返回 `403 OWNER_REQUIRED`，未登录返回 `401`。不需要请求体收件人——收件人固定为当前缓存 profile 的全部 `recipients`。配置有效且 enabled 时返回 `202 {ok:true,notificationId,status:"queued"}`，主文案为「测试邮件已加入发送队列」：只表示**已加入通知队列**，不表示 SMTP 已接受，也不表示收件箱已送达。配置不可用返回 `503 NOTIFICATION_UNAVAILABLE`；配置可用但通知队列暂不能收行返回 `503 NOTIFICATION_QUEUE_UNAVAILABLE`。 |
| `/api/admin/notifications/:id` | GET | 单条通知记录的状态。**owner-only**，非 owner 返回 `403 OWNER_REQUIRED`，未登录返回 `401`。返回 `id`、`eventType`、`status`（`queued`／`sending`／`sent`／`dead`）、`attempts`、各时间字段与 `lastErrorCode`。**不返回 payload 或收件人原文**。id 非正整数或记录不存在，均返回 `404 NOTIFICATION_NOT_FOUND`。 |

- 该路径**不进入公开 API 白名单**，也不在登录页出现；通知不是认证条件。
- 本端点不改变 `/api/health` 的主服务健康定义：`degraded` 只表示通知队列或发信异常。
- S2 起具备发送能力：投递由 outbox worker 异步执行，**本轮请求不等待 SMTP**。SMTP 服务器接受信件**不等于**最终送达收件箱——Lucy 只记录 SMTP 提交结果，不追踪退信、阅读或外部投递回执。
- 不提供重新发送同一行的写接口；owner 通过状态接口与单行查询观察 `queued`／`sending`／`sent`／`dead`。

## 登录账户职责与助手委托（REQ-0251）

以下入口仅限当前有效的所有者。职责分配以不可变账户标识为准，助手委托需要另行校验助手对象代次、有效期和工具授权。委托本身不授予数据问答权。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/admin/admins/duty-policy` | 获取策略、账户、端点和激活状态 |
| POST | `/api/admin/admins/duty-policy/preview` | 按 expected_generation 核对职责、未覆盖账户及明确停用清单 |
| POST | `/api/admin/admins/duty-policy/commit` | 提交预演过的整版策略 |
| POST | `/api/admin/admins/duty-policy/resume` | 以 operation_id、target_generation、digest 继续待激活操作 |
| POST | `/api/admin/admins/duty-policy/abort` | 按同一组字段中止待激活操作 |
| GET | `/api/admin/admins/mcp-delegations` | 查询策略及助手委托 |
| POST | `/api/admin/admins/mcp-delegations/create/preview` | 按 expected_policy_generation 核对关系、范围和到期时间 |
| POST | `/api/admin/admins/mcp-delegations/create/commit` | 创建已确认的委托 |
| POST | `/api/admin/admins/mcp-delegations/revoke/preview` | 核对策略代次、delegation_id 和 expected_revision |
| POST | `/api/admin/admins/mcp-delegations/revoke/commit` | 撤回指定委托 |

提交时保留原预演参数，补充 plan_id、confirm_digest、idempotency_key。预演有效期五分钟，进程重启或基线变化须重新预演。提交结果未知时先原键原参重试，按原操作号核对。pending_runtime 表示尚待激活，不能当作生效。参数错误返回 400，策略过期或幂等冲突返回 409，权威不可用返回 503。

首次从 legacy 切到 enforced 前，所有者须核对 GET 返回的 unavailable_routes。仍需清单内操作时应保留现状。确认可以停止后，预演和提交均须携带与当前清单一致的 acknowledged_unavailable_digest（取自 unavailable_digest）。缺失或过期返回 409 DUTY_CUTOVER_IMPACT。生效后不能直接降级为 legacy。

## 受托授权角色及行策略（REQ-0177）

本地文件权限模式下，所有者先通过角色权限页或角色管理 API 为配置助手分别授予治理工具，再从登录账户页建立限时委托。工具授权须在一条 `allow.ops` 中同时具备指定工具、`asset_kinds:["governance"]` 和对应的 `actions`。首次获写或失权后重新获写，须先吊销旧凭据再重签。独立读取工具 `gov_role_read`、`gov_row_policy_read` 单独授权，读取不会产生写入确认。

| MCP 工具 | 委托动作（view 为 change） | 预演参数 |
|---|---|---|
| `gov_role_apply`（兼容 `ops_role_apply`） | create、update | `{"target_id":"sales","action":"update","role":{"permission_model_version":2,"allow":{"tools":["data_query_run"],"connections":["sqlite-demo"],"tableSelectors":[{"connection":"sqlite-demo","schema":"main","names":["orders"],"row_access":"all"}]}}}` |
| `gov_row_policy_apply`（兼容 `ops_row_policy_apply`） | bind、unbind | `{"target_id":"sales","action":"bind","connection_id":"sqlite-demo","source":"main.orders","template":"east"}` |

`object_keys` 列目标角色，`role_ids` 列目标、复制来源和全部引用助手所用角色，`agent_ids` 列全部引用助手。复制时用 `create`，将 `role` 替换为 `copy_from` 指定来源角色。每条委托的 `connection_ids` 及 `allowed_sources` 需覆盖变更前后每种组合，例如 `{"connection_id":"sqlite-demo","source":"main.orders","capability":"data_query_run"}`。来源使用已启用、名称与物理表一致的显式选择器，工具支持 `data_query_run`、`data_query_explain`、`data_schema_get`、`data_catalog_list`。行策略另需 `allowed_row_policy_templates`，仅可绑定或解绑已批准的静态模板。宽包、控制面、内置角色及其他复杂授权请由所有者通过现有管理页面办理。

核对预演中的受影响助手及数据范围后，在原请求中补齐 `dry_run:false`、`plan_id`、`confirm_digest` 和 `idempotency_key`。仅 `operation_state:"succeeded"` 且 `runtimeAck:true` 表示已生效。回包丢失先按原键、原参数重放，未确认时请所有者核实原操作。变更角色或委托后重新预演。最后用原问数凭据分别复验获授和未授数据。

## 受托助手和凭据（REQ-0178）

本地文件权限模式和已启用进程内单写者的分离 Access WAL 模式支持单目标 MCP 工具 `gov_agent_apply`（兼容别名 `ops_agent_apply`）。所有者通过现有角色管理 API 授予一条完整的 `allow.ops`，其字段为 `tools: ["gov_agent_apply"]`、`asset_kinds: ["governance"]`、`actions: ["toggle"]`。首次获写遵守原凭据吊销与重签规则。再通过上述所有者委托入口授予 `(gov_agent_apply, toggle, change)`，`scope.object_keys` 与 `scope.agent_ids` 同时包含目标，`scope.role_ids` 覆盖其全部角色。受托人绑定站点账户时还须满足该账户的同一条有效职责范围。

预演传 `{"action":"toggle","target_id":"shop_reader","enabled":false}`。核对目标、角色和影响提示后原参补充 `dry_run:false`、`plan_id`、`confirm_digest` 和 `idempotency_key`。凭据、角色及个人行限制保持不变。停用后如需永久撤销凭据，所有者仍须另行吊销。仅 `operation_state:"succeeded"` 且 `runtimeAck:true` 证明本次变更完成，响应丢失沿用原键原参核对。重放返回历史回执，不能代替当前状态核对。未确认时先核对原操作，禁止换键重复写入。变更范围、委托或授权后重新预演。高危对象、需要审批的动作和不支持的存储模式交有权人员按既有 WebUI 路径办理。

同一工具可另授 `bind` 或 `constraints`，每项必须同时具备完整工具授权和同动作的有效委托。绑定传非空 `role_ids`，替换整个普通角色集。原角色和全部候选均须在当前一条委托内。个人限制传 `constraint: {connection_id,source,column,values}`，值为非空字符串列表，须落在同一条 `scope.allowed_constraints` 的 `allowed_values` 内。对该来源以 AND 追加等值或 IN 条件，保留其他条件，不能解除限制。

### 受托凭据操作

`gov_token_apply`（兼容 `ops_token_issue`）使用相同预演、确认、角色和目标核对。独立授予 `tools: ["gov_token_apply"]`、`asset_kinds: ["governance"]`、`actions` 及对应委托的 `change` 视图。仅支持具有生命周期标识的普通助手。在分离 Access WAL 模式下，委托操作复用控制进程的唯一权限写入器和 WAL 幂等记录。未确认运行生效前不会交付。未提交的预演在重启后失效，已提交的请求仍须以原键原参核对，重放不会再发送。只读分离模式及独立角色提交工作进程模式不支持该写入，不回退文件写入，请由有权人员使用支持此操作的管理入口。

| 动作 | 除 action、target_id 外的参数 | 结果 |
|---|---|---|
| issue | label、expires_at、recipient_uid、channel_id | 经私有端核实接收人，持久化且运行确认后仅首次发送。未配置或预检失败时停止签发 |
| renew | token_id、expires_at | 仅延长已有有限有效期，不改变密钥 |
| revoke | token_id | 预演不改变凭据，提交先持久化吊销。原会话和新请求均失效，已送达数据无法追回 |

从 `gov_token_read` 取得脱敏 token_id。新有效期使用未来 ISO 时间，最长 365 天。响应丢失用原参数及原幂等键核对。回执中的 `plaintext_already_delivered` 仅表示不可再取明文。以 `delivery` 区分 `not_sent`（已创建，未交付）、`unconfirmed`（已创建，接收未确认）、`received`（已交付，待验证）。本人须以新身份完成首问和越界拒绝对照。确认无法领取时先显式吊销，确认旧钥失效后以新键重新预演和签发。

### 仅可信宿主启用的本地私交协议

部署方在与服务隔离于模型及会话记录的受信环境内，显式配置绝对路径 `LUCY_PRIVATE_CREDENTIAL_DIR`。该目录不可为符号链接。宿主和服务使用同一专用系统身份，目录和目录内的 Unix 域套接字 `receiver.sock` 均仅限该身份访问。宿主须自行认证本人、核实在场及当前授权，并从可信配置取得目标标识、目标代次、接收人和通道，禁止使用对话内容建立或重定向映射。无此能力时禁用该环境变量，由所有者经既有签发页安全交接。

本地连接以换行分隔 JSON。服务发送 `verify`（type、challenge、target_id）。宿主仅在经核验的本人会话仍有效时回复原 challenge、verified 为 true 及预置的 target_id、target_generation、recipient_uid、channel_id。回复最长 2048 字节、等待上限 2 秒。预演和提交分别建连，提交在写入及发送前复核原连接。服务仅向该连接发送一次 `deliver`（type、operation_id、上述四个绑定字段及 token）。宿主收到后必须再次核对本人及绑定，任何变化立即丢弃。本人确认领取后返回 received 为 true、原 operation_id 和四个绑定字段。禁止写入模型上下文、会话、日志、遥测或公共通道。

## 受控指标写入（REQ-0253）

职责隔离生效后，普通未绑定草稿可携带 `Idempotency-Key` 直接保存。高影响操作先预演，再携带同一份内容、幂等键、`X-Gateway-Operation-Id` 和 `X-Gateway-Confirm-Digest` 确认。操作号兼容存量请求头，两者不一致时拒绝。更新或删除使用强 `If-Match`，新建使用 `If-None-Match: *`。结果未知时以原操作号查回，避免生成新键重复提交。

### 查回本人结果与接手未决变更

- `GET /api/metrics?operation_id=<id>` 仅供原主体查回。每次按现有职责重新检查原目标的回执读取权或完整维护权限。所有者身份不会自动取得其他人的回执。
- `GET /api/metrics?operation_id=<id>&recovery=inspect` 核对未决变更。仅当操作、跨域写入记录、代次与文件前后像均可核对时，按当前权限返回 `receipt.recovery_actions`。接手人看不到原人的身份、指标标识、导入行或原动作集合。此请求不执行恢复。
- 具备全部目标和来源所需权限的接手人可继续完成或还原。所有者接手其他人的操作时只能还原。经确认后提交 `POST /api/metrics?operation_id=<id>&recovery=complete` 或 `recovery=rollback`，请求体为 `{}`。服务端在锁内重新核权。未获授、无法核实或已结束的跨人接手不返回原回执。预演有效期只约束首次认领。

## 受托语义批次（REQ-0176）

`gov_semantic_publish` 和兼容名 `ops_semantic_publish` 共用同一操作。限本机文件权威。每个受影响连接必须有同时覆盖工具、连接、`semantic` 与 `publish` 两类资产的授权。另由所有者委托 `semantic.publish / consume / change`，范围只含一个 `object_keys` 项（暂存计划的 `validationId:planDigest`）与完整 `connection_ids`。校验报告不能代替暂存计划。

预演提交 `validation_id` 和非空 `targets`（各含 `connection_id`、`schema` 和 `table`）。核对完整影响后保持原参数，另加 `dry_run: false`、原 `plan_id`、`confirm_digest`、`authorization_digest` 及一次生成的 `idempotency_key`。受理后沿用原键和相同参数复核，不缩小实际执行集。先处理 `recovery_required`，遇到 `pending_activation` 或执行层正在重载时等待并复查。实际问数还要核对 `query_ready`、发布记录和原用户复问。来源筛选和 CSV 均使用 `mcp_publish` 对应的助手发布。

仅当原发布显示 `reindex_failed` 且已排除恢复义务，才可在原提交上增加 `retry_index: {release_id, failed_attempt_id}` 明确发起索引重试。使用原发布及其失败尝试标识，保留原始键、批次及全部摘要。受理后只用原提交参数复查，不再次附带重试指令。状态、权限、候选内容或完整范围变化时须重新核实，不能用手工同步产生的其他发布替代原回执。

## 外部数据加工成品暂存与血缘权限预填（REQ-0249，按需开关）

受 `modules.data_modeling.enabled` 开关控制（默认 `false`）；未开启时以下端点统一返回 `404 DATA_MODELING_MODULE_DISABLED`，不暴露任何外部加工入口。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/admin/data-modeling/staging` | GET | 列出外部加工成品暂存批次与待审计数（`enabled=false` 返回 `404 DATA_MODELING_MODULE_DISABLED`）。 |
| `/api/admin/data-modeling/staging/:batchId` | GET | 读取单个暂存批次详情及基于上游血缘与 `L25-14` 行策略模板计算的权限预填建议。 |
| `/api/admin/data-modeling/staging/:batchId/approve` | POST | 管理员审批并放行暂存批次；触发防误放行硬门闩拦截时返回 `422 row_policy_hard_gate_blocked`（需配置覆盖 `preserved_keys` 的行策略或显式确认豁免与原因），审批通过后执行发布结算、热重载并写入 D8 双主体 `config_change_log`。身份缺失返回 401。若返回 `503 staging_approval_audit_pending`，批准结果已保存，重试仅修复原审批审计。若返回 `400 staging_submission_audit_pending`，请原提交者按原键补齐审计。若返回 `400 staging_batch_incomplete`，须另键提交完整替代包。出现 `staging_batch_not_approvable` 时核对拒绝记录及未完成的结算状态。 |
| `/api/admin/data-modeling/status` | GET | 只读薄异步状态端点（REQ-0250 I3）：`enabled=false` 返回 `404 DATA_MODELING_MODULE_DISABLED`；开启时返回外部加工任务生命周期阶段、物理新鲜度水位与同步状态列表，本地批次优先关联最近的未拒绝记录。部分产品缺失、外部加工引擎不可达或超时时返回 `engineUnavailable: true` 与状态降级提示，单个产品 404 不触发全局熔断（不影响在线问数与健康探针）。 |

## 数据加工观察接口（REQ-0342）

管理会话 GET，前缀 `/api/admin/data-modeling/observe`。仅开启数据加工模块时注册。只接受本机部署配置的 HTTPS 目标。运行与检查的状态来自观察服务，消费审批取本地批次。详见[功能合同](../../docs/specs/lucy-20261228-modeling-observation-spec.md)。

| 资源 | 读取条件 | 浏览器返回 |
|---|---|---|
| `/capabilities` | 已登录、有宿主映射且受权的观察服务可达 | enabled、actions、localActions、leaseId、leaseMs。未开放时无可用权限 |
| `/scope` | 同一受权会话 | 可见动作与剩余租期。作用域、证书、委托票据均留在服务端 |
| `/system` | health.read | 组件状态、来源及采集时间 |
| `/products`、`/products/:product_id` | product.read 和产品授权 | 产品、质量证据、水位。lineage.read 才能读取来源。可核验且本地获权时附 publication |
| `/runs`、`/runs/:run_id` | 产品权及 run.read | 运行、步骤、尝试。交接单及追踪号筛选另需 events.read |
| `/runs/:run_id/tasks/:task_id/attempts/:attempt/logs` | 上述运行授权及 log.read，审计可写 | 仅一次尝试的允许模板，级别 all 或 warn_error |

除能力握手外，观察接口使用 `monitor.v1` 的 result、data、page、sources、error 和观测时间，删除提供方 scope 并附本次显示租期。跨页使用原条件和不透明 cursor。搜索词只允许放入 `X-Observe-Search`，按 UTF-8 百分号编码。错误无正文。401 重新登录，403 重新核验，404 不区分不可见和不存在，410 区分日志过期和游标失效，429 与 503 等待冷却，502 表示响应校验失败。读取不能触发送审、重跑或重载。

部署端同时设置 `LUCY_MODULE_DATA_MODELING_ENABLED=true`、`LUCY_OBSERVE_CONFIG` 所指的只读 JSON 文件及独立可写的审计路径。应用需要真实登录会话。示例标识与路径仅作说明。

```json
{
  "endpoint": "https://observation:8788",
  "issuer": "lucy",
  "audience": "moz-observe",
  "deploymentId": "demo",
  "keyFile": "/run/observe/client.key",
  "certFile": "/run/observe/client.crt",
  "caFile": "/run/observe/server-ca.crt",
  "signingKeyFile": "/run/observe/delegation.pkcs8",
  "auditFile": "/data/lucy/.ktx-ui/observe-audit.jsonl",
  "users": {
    "ops_01": {
      "subject": "ops_01",
      "accountUid": "replace-with-actual-account-uid",
      "epoch": 1,
      "products": ["p012"],
      "actions": ["product.read", "run.read"]
    }
  }
}
```

两端分别授予，按交集读取。账号重建需重新绑定不可变 UID。委托使用独立的 RS256 签名密钥和客户端证书。配置更新采用原子替换，每次修改授权递增 epoch。审计路径只允许服务账号写入。关闭模块后重启宿主，旧入口保留返回概览的出口，已发布资产及历史审计保留。

宿主产品列表在 data 中附 publication_counts。仅当首个返回即完整结果、有权读取本地审批且每个产品都具有唯一可核验批次时，由宿主统计 staged 与 published。界面此时可在这份完整快照内筛选。跨页、授权不明、无批次证明或部分结果时为 null，停用该筛选并保留工作台入口。
