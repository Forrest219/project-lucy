# 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）架构与功能 Spec |
| 文档类型 | Spec（功能合同） |
| 版本 | v0.2-draft |
| 撰写日期 | 2026-12-06 |
| 目标版本 | Phase 1：`0.45.0`（W3 弹性目标 Stretch）· Phase 2：`0.50.0`（复用 `0.45 P1-1 CertifiedQueryContract`）；前置依赖 `0.40.0` 五道闸（尤其是 REQ-0171） |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 阶段 | S1 |
| 状态 | S1｜v0.2-draft 草案（已登记 REQ-0198 入常青需求池并与 [0.45/0.50 飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) v0.2 对齐分波：Phase 1 为 0.45-W3 弹性目标，Phase 2 定档 0.50；未终稿确权，未获开发授权；不入 0.40 核心分母；≠ 功能合同收口；≠ UAT PASS；≠ 可上线） |
| 授权边界 | 仅用于为 0.45 版本留下定位边界、架构引子与功能合同骨架；**不授权改动任何运行代码**，不改 `docs/releases/v0.40.0-scope.md`，不触碰 WebUI 主导航 IA |
| 撰写人 | Gemini |
| 委托人 | zhangxingchen |
| 配对计划 | [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) |
| 基于材料 | [`docs/governance/vision.md`](../governance/vision.md) v1.6（§1.2 差异化主张、§3 系统架构、§5 明确不做）；[`docs/roadmap/lucy-20261204-lucy-0-40-core-direction.md`](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) v0.3；[`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md`](lucy-20261202-control-data-plane-decoupling-spec.md) v1.0（REQ-0171）；[`webui/docs/07-mcp-auth-proxy-spec.md`](../../webui/docs/07-mcp-auth-proxy-spec.md) v1.5/v1.6 |
| 输出位置 | `docs/specs/lucy-20261206-governed-semantic-data-api-spec.md` |

## 修订记录

- `v0.2-draft`（2026-12-06）：依跨版本容量审阅与委托人拍板修订——对齐 [AI 准确率飞轮路线图](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md) v0.2，将 Phase 1（基础无状态只读语义 API）定为 `0.45-W3` 弹性目标（Stretch），将 Phase 2（Named Semantic Endpoint 固化）后移至 `0.50` 并统一复用 `0.45 P1-1` 的 `CertifiedQueryContract`；修正 §5 中与常青池已挂号状态不一致的旧措辞。
- `v0.1-draft`（2026-12-06）：初稿落盘。确立受治理语义数据 API 的产品定位、相对传统数据服务平台的差异化主张、防逆向升级四条硬边界、与 0.40 三进程隔离架构（REQ-0171）的衔接方式、核心执行伪代码与分阶段演进路线。

## 1. 背景与定位边界

### 1.1 问题陈述

Lucy 当前以 KTX（`@kaelio/ktx`）为语义编译与查询执行内核，通过 Lucy MCP Proxy（`:7879`）向 Claude Code、Codex、Cursor、Hermes 等宿主 Agent 暴露受治理的数据问答能力。在企业真实落地中，除 AI 客户端外，还存在大量 **Python 数据脚本、Java 业务系统、定时调度与企业自研工作流**需要访问同一批经 Lucy 对齐的数据与指标。

在缺少标准 HTTP 数据 API 时，第三方程序只有两条坏路径：

1. **回退直连数据库**：打破 `vision.md` §4「不直连数据库」红线，导致语义口径分叉、表级 ACL 与 Row Policy 失守、审计链断裂；
2. **硬接有状态 MCP 协议**：业务代码被迫实现 `initialize` 握手、`Mcp-Session-Id` 维护与 JSON-RPC/SSE 帧解码，既背负不必要的协议复杂度，又容易产生非合规客户端排障成本（见 `07-mcp-auth-proxy-spec.md` §4.3／§6.1.3）。

### 1.2 差异化主张（为什么不是又一个 Cube / Hasura / SQL 网关）

依据 [`vision.md`](../governance/vision.md) §1.2「**口径、权限、语境是模型之外的资产——模型换代，它们不变**」，Lucy 的 Data API **不是**通用 SQL-to-API 数据中台，而是 **Semantic Contract + Shared Policy Runtime 的确定性只读投递面**：

| 维度 | 传统数据服务 / 语义 API 平台 | Lucy 受治理语义数据 API（0.45 定位） |
|---|---|---|
| **接口生产方式** | 工程师手写 SQL / YAML / GraphQL Schema 建模发布 | **MCP 探索对齐 → Eval 验证 → 固化为带版本的 Named Semantic Endpoint**（Phase 2）＋ 受控结构化语义查询（Phase 1） |
| **返回契约** | 纯业务行数据（`rows`） | **数据 + 可信证明 `_meta`**（`policyVersion`、`permissionSnapshotHash`、数据新鲜度、生效行策略摘要、口径 caveat） |
| **治理与权限** | 独立 API 网关权限体系，与 AI 问数割裂 | **与 MCP / Live Report 共享同一套 Policy Runtime**（Token、Role、Row Policy、`authorization-barrier`、审计同源实时生效） |
| **质量保障** | 人工联调与静态接口测试 | **绑定 Quality Pack / Eval 门禁**，底层表或语义变更引发口径漂移时可检出、可回溯 |

### 1.3 防止「逆向升级」的四条硬边界

1. **协议平级、内核归一**：HTTP Data API 与 MCP Proxy 并列为 **Shared Policy Runtime 之上的薄协议适配层**，共享身份、Role 索引求值、`forced_filters`、撤销屏障与审计；**严禁**绕过语义层直连数据库，**严禁**修改 `@kaelio/ktx` 上游源码。
2. **禁止原生 SQL 透传与写操作**：绝不暴露 `sql_execution` 或任意自定义 SQL 执行入口；所有数据源访问维持严格只读，继承 `vision.md` §5（不做跨源 Join、不做列级脱敏、不做高并发 OLTP 交易接口）。
3. **独立配额与背压隔离（保护 MCP 主路径）**：Data API 必须拥有独立并发池、限流池与单次返回行数上限；外部 Python/Java 脚本发生重试风暴或高频轮询时，仅触发 API 侧 `429`／`503`，**绝不挤占 MCP 在线问数资源**。
4. **OpenAPI 契约先行，克制多语言 SDK 厚度**：权威交付物是标准 **OpenAPI 3.1 规范**；Python 与 Java 仅提供极薄的生成式或轻量 Client（Bearer 鉴权、超时重试、强类型 `_meta` 解析），不在多语言 SDK 中堆积业务逻辑。

## 闭口层级

- 层级：功能合同
- 本条承诺：授权的第三方程序（Python／Java 等 HTTP 客户端）可通过 Lucy 独立数据面暴露的无状态只读语义数据 API（`/api/v1/data/*`）完成目录发现、结构化语义查询与已固化语义端点调用；请求强制经过与 MCP 完全等价的 Token 鉴权、Role 索引 ACL、Row Policy（`forced_filters`）、撤销发送屏障与先持久后释放审计，返回带可信证明 `_meta` 的 JSON 响应，并在独立并发与限流隔离下保证不拖垮 MCP 在线问数主路径。
- 本条出口：SC-01 至 SC-08，覆盖隔离 Docker 环境下的权限等价回归、原生 SQL 拒绝、`_meta` 契约校验、撤权屏障双面一致性、API 过载压测下 MCP 主路径零退化验证、OpenAPI 3.1 契约校验与 Python／Java 轻量客户端实机冒烟。
- 不在本条出口：0.40 五道闸既有合同（REQ-0171／0172／0173／万表／4 类连接 `verified`，Hive 已移至 0.45）；原生 SQL 透传或写操作；跨数据源联邦 Join；高并发 OLTP 缓存网关；多副本水平扩展（归 REQ-0139）；修改 `@kaelio/ktx` 上游源码；客户现场离线出包与整库发布取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；当前为 S1 草案，验收编号指向本文 §6 `SC-01`–`SC-08`。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：仅能通过有状态 MCP 客户端问数；Python／Java 等业务系统无法消费同一套口径，或被迫硬接 MCP 会话协议；**报告面**：仅能查看托管 Live Report | **问数面**：纯 MCP 主路径行为零退化（独立配额隔离保护）；第三方程序与业务系统可通过无状态只读语义 API 与轻客户端消费同一套口径并读取 `_meta` 可信证明；**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-03`、`SC-05`、`SC-07` | — |
| P2 治理方 | **语义口径面**：已对齐的语义层与可信查询仅能被 MCP 消费；**权限授权面**：无需为外部程序维护独立网关，但也无法向非 MCP 系统安全授出同一 Role／Row Policy | **语义口径面**：同一份语义层自动同步服务 MCP 与 Data API（Phase 2 可将已过 Eval 的查询固化为 Named Endpoint）；**权限授权面**：复用既有 Role、ACL、Row Policy 与 Token 生命周期，无需学习第二套权限模型（仅新增可选通道粒度开关） | P2·语义口径面 ↑／P2·权限授权面 ↑ | `SC-01`、`SC-02`、`SC-04`、`SC-08` | — |
| P3 运维方 | **交付运维面**：单机 7879 仅承载 MCP 流量，无对外 REST 数据面背压配置；**运行观察面**：审计仅覆盖 MCP 工具与 Live Report | **交付运维面**：Data API 复用 0.40 独立数据面进程与既定端口/路由前缀，提供独立配额参数与 OpenAPI 契约；**运行观察面**：所有 API 请求写入同一 `access_log`（带 `channel='data_api'`、完整 `policyVersion` 与 `permission_snapshot_hash`） | P3·交付运维面 ＝／P3·运行观察面 ↑ | `SC-05`、`SC-06`、`SC-08` | — |
| P4 管理层 | 难以证明业务系统与 AI Agent 使用的是同一套签字口径，也无法统一审计第三方取数 | AI 问数、托管报告与第三方 Python／Java 系统三端同源消费唯一语义契约，审计与口径覆盖率可统一追溯 | P4·口径质量面 ↑／P4·业务结果面 ↑ | `SC-03`、`SC-08` | — |

无 `↓` 项。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。`/mcp` 协议路径、端口、Token 用法与既有工具语义保持 100% 兼容；Data API 挂载于独立路径前缀 `/api/v1/data/*` 并受独立并发/限流池隔离，防止反向拖死 MCP 主路径。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。当 Data API 触发限流（`429`）、行数超限或权限拒绝（`403`）时，返回结构化错误码、`retryAfterMs` 或明确缩小查询范围的可执行提示，不返回误导性故障文案；纯 MCP 通道不受 API 限流连带影响。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-02`/`SC-04`/`SC-05` 验原生 SQL 拒绝、越权／行策略收窄即时拦截与 API 过载触发 `429`；`SC-01`/`SC-05`/`SC-07` 验合法 Python／Java 查询成交且同期 MCP 主路径零退化。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。隔离 Docker 夹具内置可复跑 demo 数据源与 Python／Java 轻量客户端测试脚本，零外部云依赖即可全真验证。 |

## 2. 目标架构（衔接 0.40 三进程隔离底座）

本能力建立在 **0.40 REQ-0171（单机控制面与数据面隔离）** 之上，不引入第四个常驻进程，而是在独立数据面进程内新增与 MCP 平级的薄 HTTP 协议适配器：

```mermaid
flowchart TB
  subgraph Clients["多端消费者"]
    Agent["Host Agent<br/>Claude Code / Codex / Cursor"]
    ExtApp["第三方系统<br/>Python / Java / Workflow"]
    Admin["治理方<br/>WebUI / OpenAPI"]
  end

  subgraph DataPlane["lucy-data-plane（独立数据面进程 :7879）"]
    McpAdapter["MCP Protocol Adapter<br/>/mcp（有状态 JSON-RPC / SSE）"]
    ApiAdapter["Data API Protocol Adapter<br/>/api/v1/data/*（无状态 REST / JSON）<br/>独立并发池 · 限流 · 行上限"]
    Policy["Shared Policy Runtime<br/>Token 鉴权 · RolePolicyIndex · Row Policy<br/>authorization-barrier · 审计写入"]
    McpAdapter --> Policy
    ApiAdapter --> Policy
  end

  subgraph ControlPlane["lucy-control-plane（唯一控制面写者 :5174）"]
    AdminApi["WebUI / 管理 API<br/>Role · Token · 语义发布 · Trusted Query 发布"]
    Store[("SQLite WAL 权威存储<br/>roles / agents / tokens / guards<br/>named_endpoints / audit")]
    AdminApi --> Store
  end

  KTX["ktx-daemon（127.0.0.1:7878）<br/>内部只读语义查询执行引擎"]
  DB[("数据源<br/>MySQL / PG / SQLite / CH / DuckDB / MSSQL / Hive")]

  Agent -->|"MCP + Bearer Token"| McpAdapter
  ExtApp -->|"HTTPS REST + Bearer Token"| ApiAdapter
  Admin --> AdminApi
  ControlPlane -->|"UDS 连续代次同步 + 保护确认"| Policy
  Policy -->|"内部 KTX Session 池 + forced_filters"| KTX
  KTX --> DB
```

### 2.1 关键架构决策（D1–D6）

| 编号 | 裁决 | 说明与边界 |
|---|---|---|
| **D1 复用 7879 数据面进程，独立路径前缀与配额池** | Data API 挂载在独立数据面进程（`:7879`）的 `/api/v1/data/*` 前缀下，**不落入控制面 `:5174`**，保证控制面重载或故障时不中断第三方取数；同时在数据面内划分独立并发信号量（`LUCY_DATA_API_MAX_CONCURRENCY`）与令牌桶限流，确保 API 流量峰值永远无法耗尽 MCP 问数配额。 | 禁止将 Data API 直接挂到 `:7878`（KTX）；禁止让 Data API 共享无隔离的全局请求队列。 |
| **D2 权限代数 100% 同源，通道授予显式可控** | 复用既有 `Role`、`Agent`、`Token`、`RolePolicyIndex` 与 `forced_filters` 行级策略；在 Token／Role 通道属性上支持显式声明允许的消费通道（`channels: ["mcp"]` / `["data_api"]` / `["mcp", "data_api"]`，默认存量 Token 仅 `["mcp"]`，**不得静默为存量 MCP Token 扩大外部 REST 暴露面**）。 | 存量 MCP Token 在未显式开启 `data_api` 通道前，调用 `/api/v1/data/*` 一律 fail-closed 返回 `403 CHANNEL_FORBIDDEN`。 |
| **D3 两阶段端点形态（先语义查询，后固化端点）** | **Phase 1（0.45 首发基线）**：① `GET /api/v1/data/catalog`（等价 `lucy_catalog`，返回当前 Token 可见的数据域、源与字段语义）；② `POST /api/v1/data/query`（等价 `lucy_query` 的无状态结构化语义查询，只接受 `connectionId`、`measures`、`dimensions`、`filters`、`orderBy`、`limit`）；③ `GET /api/v1/data/openapi.json`（标准 OpenAPI 3.1 契约）。**Phase 2（价值跃迁）**：`POST /api/v1/data/endpoints/:endpointId/run`（Named Semantic Endpoint，绑定已过 Eval 的 Query Pack 版本与白名单入参 Schema，将 MCP 探索成果固化为确定性接口）。 | 任何阶段均**不提供**裸 SQL 参数字段；请求体携带未声明字段严格按 schema 校验拒绝（`400 INVALID_QUERY_CONTRACT`）。 |
| **D4 响应体原生携带可信证明 `_meta`** | 所有成功响应统一采用 `{ data: { columns, rows, rowCount, truncated }, meta: { requestId, policyVersion, permissionSnapshotHash, sourceMapVersion, rowPolicyApplied, freshness, caveats, executionMs } }` 信封格式，让 Python／Java 调用方不仅拿到数据，还能以程序化方式断言口径版本、新鲜度与行级过滤状态。 | 严禁在正常响应或错误响应中泄露底层数据库凭据、KTX 内部报错原文或未授权表名。 |
| **D5 撤销发送屏障与背压双面一致** | Data API 复用 REQ-0171 与 `07-mcp-auth-proxy-spec.md` §4.5 的 `authorization-barrier`：在准入前读取 `policyRev`、在向上游转发前与向 HTTP 响应写出前复核版本；若 Token 被吊销或 Role 权限被收窄，尚未写出字节返回 `403 AUTHORIZATION_REVOKED`，已进入流式写出则立即切断连接。 | 严禁为 Data API 引入绕过 `authorization-barrier` 的旁路缓存。 |
| **D6 内部 KTX Session 池化与审计统一归因** | 由于外部 REST 请求无状态，数据面通过内部 `upstream-session` 池代持与 KTX `:7878` 的传输会话（按 `(agentId, tokenHash)` 隔离，不跨主体共享）；所有调用写入同一 `access_log`（扩展 `channel = 'data_api'`、`endpoint_id`），复用既有审计查询、导出与冷归档链路。 | 禁止将上游 KTX 的 `Mcp-Session-Id` 暴露给外部 REST 客户端。 |

## 3. 核心流程（伪代码）

```text
# 1. 无状态语义数据 API 请求管线（lucy-data-plane /api/v1/data/query & /endpoints/:id/run）
onDataApiRequest(req, res):
  # Step 1: 独立并发与限流隔离（先于业务求值，保护 MCP 主路径）
  lease = dataApiQuotaPool.tryAcquire(req.clientIp, req.tokenPrefix)
  if not lease.ok:
    return writeJsonError(res, 429, "DATA_API_RATE_LIMITED", { retryAfterMs: lease.retryAfterMs })

  try:
    # Step 2: 身份鉴权与通道门禁（fail-closed，存量 MCP-only Token 默认拒绝）
    identity = identifyBearerToken(req.headers.authorization)
    if not identity or identity.revoked or identity.expired:
      auditAuthFailure("data_api", req, identity)
      return writeJsonError(res, 401, "UNAUTHORIZED")
    if "data_api" not in identity.allowedChannels:
      auditAccessDenied("data_api", identity, "channel_forbidden")
      return writeJsonError(res, 403, "CHANNEL_FORBIDDEN")

    # Step 3: 契约解析与严格 Schema 校验（禁止原生 SQL 字段）
    if req.path == "/api/v1/data/query":
      queryContract = parseAndValidateStrictSemanticQuery(req.body, maxLimit = DATA_API_MAX_ROWS)
      toolName = "lucy_query"
    else if req.path matches "/api/v1/data/endpoints/:id/run":
      endpoint = loadPublishedNamedEndpoint(req.params.id, req.body.version)
      if not endpoint or endpoint.status != "active":
        return writeJsonError(res, 404, "ENDPOINT_NOT_FOUND")
      queryContract = bindNamedEndpointParams(endpoint, req.body.params)
      toolName = "lucy_query"

    # Step 4: 读取不可变策略快照并执行 Shared Policy Runtime 裁决（与 MCP 完全同源）
    snap = currentPolicySnapshot
    if isTokenRevoked(snap, identity.tokenId) or blockedByActiveGuard(identity, toolName, queryContract):
      auditAccessDenied("data_api", identity, "authorization_revoked", snap)
      return writeJsonError(res, 403, "AUTHORIZATION_REVOKED")

    decision = evaluateByRoleIndexAndRewrite(snap, identity, toolName, queryContract)
    if not decision.allowed:
      auditAccessDenied("data_api", identity, decision.reason, snap)
      return writeJsonError(res, 403, mapDecisionToHttpCode(decision.reason))

    # Step 5: 经内部 KTX Session 池执行语义查询（注入 forced_filters，仅只读）
    upstreamResult = executeKtxSemanticQueryWithInternalSession(
      identity = identity,
      rewrittenArgs = decision.rewrittenArgs,   # 含强制行策略 forced_filters 与行上限
      timeoutMs = DATA_API_QUERY_TIMEOUT_MS
    )

    # Step 6: 发送前屏障复核（防执行期间撤权／收窄穿透）
    if isTokenRevoked(currentPolicySnapshot, identity.tokenId)
       or blockedByActiveGuard(identity, toolName, queryContract)
       or not isScopeRetained(currentPolicySnapshot, identity, toolName, queryContract, decision):
      auditAccessDenied("data_api", identity, "authorization_revoked_inflight", currentPolicySnapshot)
      return writeJsonError(res, 403, "AUTHORIZATION_REVOKED")

    # Step 7: 组装带可信证明 _meta 的标准响应并落审计
    payload = buildDataApiEnvelope(
      rows = upstreamResult.rows,
      columns = upstreamResult.columns,
      truncated = upstreamResult.truncated,
      meta = {
        requestId: req.requestId,
        policyVersion: snap.rev,
        permissionSnapshotHash: decision.permissionSnapshotHash,
        sourceMapVersion: snap.deps.sourceMapVersion,
        rowPolicyApplied: decision.rowPolicyApplied,
        freshness: resolveSourceFreshness(decision.canonicalSources),
        caveats: resolveSourceCaveats(decision.canonicalSources),
        executionMs: elapsedMs()
      }
    )
    auditAccessOk("data_api", identity, toolName, decision, snap, elapsedMs())
    return writeJson(res, 200, payload)
  finally:
    lease.release()

# 2. Phase 2：Named Semantic Endpoint 固化发布（lucy-control-plane）
onPublishNamedEndpoint(actor, endpointDraft):
  assertAdminOrAuthorizedPublisher(actor)
  validateSemanticQueryContract(endpointDraft.queryTemplate)
  validateParamSchema(endpointDraft.paramSchema)
  # 可选门禁：绑定至少 1 条通过的 Eval Case 证明口径已对齐
  if endpointDraft.requireEvalGate:
    assertBoundEvalCasePassed(endpointDraft.evalCaseIds, currentSourceMapVersion)
  commitNamedEndpointInControlPlaneStore(endpointDraft)
  syncEndpointCatalogToDataPlane()
```

## 4. Python / Java 接入策略（薄客户端优先）

- **标准契约**：由数据面／控制面统一导出 **OpenAPI 3.1**（`GET /api/v1/data/openapi.json`），所有请求体、响应体、`_meta` 字段与错误码均为强类型定义。
- **Python 接入**：提供极薄的 `lucy-client` 示例／轻量包（基于标准 `httpx`，≤300 行），封装 Bearer Token、幂等/超时重试、`_meta` 校验与 `to_pandas()` / `to_dicts()` 转换。
- **Java 接入**：提供基于 OpenAPI Generator 生成的强类型 DTO + 标准 `java.net.http.HttpClient` 极薄封装（无重框架绑定，兼容 Spring Boot / 独立批处理任务）。
- **明确不做**：不在 0.45 维护带本地 SQL 解析、本地缓存状态机或复杂连接池的厚重多语言 SDK。

## 5. 分阶段演进与 0.40 → 0.45 → 0.50 衔接节奏

| 阶段 | 目标版本 | 核心范围 | 前置依赖 |
|---|---|---|---|
| **准备期（当前）** | `0.40` 期间 | 已预占 `REQ-0198` 入常青需求池并冻结架构引子草案；`0.40` 核心未收口前不占用五道闸研发带宽 | 无（不占用 0.40 五道闸研发带宽） |
| **Phase 1：受治理只读语义 API 基线** | `0.45` Wave 3（弹性 Stretch） | 数据面 `/api/v1/data/catalog`、`/api/v1/data/query`、`/api/v1/data/openapi.json`；通道显式授权；独立配额/背压隔离；`_meta` 可信证明；Python／Java 轻量接入样例与实机冒烟（带宽不足可无损并入 `0.50`） | **0.40 REQ-0171（控制面/数据面隔离）与五道闸完成** |
| **Phase 2：Named Semantic Endpoint（MCP → API 闭环）** | `0.50`（P2-0） | 复用 `0.45 P1-1` 的 `CertifiedQueryContract`，支持将已过 Canary 验证的查询固化为带版本号的 `/api/v1/data/endpoints/:id/run`；按需评审是否引入 WebUI 管理入口（需独立导航 IA 确认） | Phase 1 收口 + `0.45 P1-1 CertifiedQueryContract` 与 Canary 门禁就绪 |

## 6. 验收标准（草案骨架，S2 终稿确权时冻结具体阈值）

| ID | 必做验收 |
|---|---|
| SC-01 | 授权且开启 `data_api` 通道的 Token 调用 `GET /api/v1/data/catalog` 与 `POST /api/v1/data/query`，返回结果与同一 Role／Row Policy 通过 MCP `lucy_catalog`／`lucy_query` 的返回数据 100% 等价；存量未开启 `data_api` 通道的 MCP Token 默认返回 `403 CHANNEL_FORBIDDEN` |
| SC-02 | 任何尝试传入原生 SQL 字段、非法未声明字段、写语句或越权连接／表名的请求，一律在 Policy Runtime 阶段 fail-closed 拒绝（`400`／`403`），零上游 KTX 执行，且审计记 `outcome = 'denied'` |
| SC-03 | 所有成功响应均包含完整可验证的 `meta` 字段（`requestId`、`policyVersion`、`permissionSnapshotHash`、`sourceMapVersion`、`rowPolicyApplied`、`freshness`、`caveats`、`executionMs`），且不泄露数据库凭据或 KTX 内部报错原文 |
| SC-04 | 权限收窄、Row Policy 收紧或 Token 吊销时，`authorization-barrier` 对 MCP 与 Data API 同步生效：在途受影响请求在写出前返回 `403 AUTHORIZATION_REVOKED`，已开始输出则切断连接，与 REQ-0171 撤权保护语义一致 |
| SC-05 | 在隔离 Docker `2C/2Gi` 环境下，对 `/api/v1/data/query` 注入超配额高频并发流量（触发 API 侧 `429 DATA_API_RATE_LIMITED`），同期持续执行的 MCP 在线问数主路径保持零非预期 `502/503`、零非预期 SSE 断连，延迟满足既有基线门槛 |
| SC-06 | 在控制面（`:5174`）重启或高压期间，已就绪的数据面 `/api/v1/data/*` 合法查询继续成交，复用 REQ-0171 控制面/数据面故障隔离能力 |
| SC-07 | 提供合法可校验的 `GET /api/v1/data/openapi.json`（OpenAPI 3.1），并通过隔离 Docker 中的最小 Python 与 Java 客户端冒烟脚本完成鉴权、查询、`_meta` 断言与错误码处理验证 |
| SC-08 | 所有 Data API 成功与拒绝调用完整写入 `access_log`（含 `channel = 'data_api'`、`policy_version`、`permission_snapshot_hash`、`decision_reason`），可在既有审计查询与导出中按通道过滤复盘 |

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本 Spec（S1 草案／0.45 Phase 1）仅定义独立数据面受治理语义数据 API、OpenAPI 3.1 契约与权限运行时适配，不新增或修改任何 WebUI 页面、路由与主导航。
- 不改变：WebUI 页面、一级／二级导航、页内分页 Tab、组件、按钮、表单及现有 WebUI 错误提示（若 0.45 Phase 2 决定引入 WebUI 入口，须在进入 S2 终稿确权前补齐交互合同并取得委托人导航 IA 独立确认）。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- `Data API`（建议中文主术语：`语义数据 API`；禁止文案：`万能 SQL 接口`、`直连网关`）— 待 0.45 正式立项入池前在 `webui/docs/00-product-terminology-standard.md` 登记
- `Named Semantic Endpoint`（建议中文主术语：`固化语义端点`；Phase 2 引入）— 同上，待 Phase 2 定稿前登记
- 其余术语沿用既有已登记词汇（`Role`、`Agent`、`Token`、`Row Policy`、`Schema Manifest`、`Eval`、`MCP`）；技术标识、路由与错误码在未来任何 UI 展示中均须加 `translate="no"` 与 `className="notranslate"`
