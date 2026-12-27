# 非 MCP 系统功能契约与内置标识去项目名化迁移 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.4 |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP ADR-04 · AR-04 · ADJ-001 · ADJ-003 · ADJ-004 · ADJ-005 |
| 稳定 ID | REQ-0262 |
| 日期 | 2026-12-25 |
| 目标版本 | v0.45.0 |
| 本次优化计划版本 | v0.45.0 |
| 优先级 | P0／P1／P2 分级（按「人类＋Agent 显性可见＝P0，隐性底层协议＝P1，SQLite 等纯内部存储＝P2」原则分波推进） |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-25 Wave P0 [收口记录](../reviews/2026-12-25-req0262-wave-p0-s5-closure-record.md) PASS WITH FINDINGS + Wave P1 [收口记录](../reviews/2026-12-25-req0262-wave-p1-s5-closure-record.md) UAT PASS 6/6；Wave P2 留远期 Backlog；≠ 可上线） |
| 台账号 | 无 |
| 授权边界 | 仅授权 Spec／Plan 文档定稿与评审；禁止在取得委托人 S3 开发授权前修改运行时代码、迁移现网 `access.yaml` 或执行 UAT |
| 需求正文 | [REQ-0262](../backlog/entries/REQ-0262-system-functional-contracts-decodenaming.md) |
| 配对 Plan | [Plan](../plans/lucy-20261212-system-contracts-decodenaming-plan.md) |
| 姊妹与上位合同 | [REQ-0252 单一工具注册表](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [MCP 总纲 ADR-04](../design/design-2026-12-11-mcp-capability-architecture-spec.md#8-待评审拍板的-4-个架构决策点adr-checkpoints) · [权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [术语标准 §2.7](../../webui/docs/00-product-terminology-standard.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：系统内的非 MCP 功能协议契约（Eval YAML／结果 Schema、HTTP 协议头与会话 Cookie、版本探测 API 字段、`access.yaml` 内置角色与遥测连接 ID、查询编译技术列及错误信封层标识）全部收敛至与品牌无关的领域中性标准标识，并在兼容窗内通过双轨解析、会话无感续接与幂等迁移器保持存量合法评测包、自动化脚本、登录会话及纯 MCP 授权主路径零中断成交。
- 本条出口：SC-01–SC-10，覆盖 Eval 新旧字段双读单写与异值冲突拒绝、HTTP 头／Cookie 升级续接与登出双清、`/api/version` 双写、`access.yaml` v2→v3 内置 ID 预检与原子迁移（防双倍授权／防删除保护绕过）、编译技术列与错误信封中性化及品牌配置正交不变性。
- 不在本条出口：MCP 工具名／Resource URI／`serverInfo.name`／全响应面工具名同源派生及 MCP 工具错误回执层标识（`originLayer: "mcp_gateway"`／`kind: "gateway_*"`）——已按 [ADJ-004](../governance/arch-decisions.md) 统一由 `v0.44.0` P0 姊妹合同 `REQ-0252` 先行承接；WebUI 展示层可配置白标（归 `v0.43.0` P0 合同 `REQ-0261`）、宿主机 `LUCY_*` 环境变量改名（待正式商业产品定名后按 P1 双读切换）、Wave P2（SQLite 物理表列名等纯内部存储）的强制当版合入，以及整候选跨模块发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 背景与 P0／P1／P2 可见性分级范围

系统功能契约不应包含内部研发代号 `lucy`，同时**绝不能随客户在 WebUI 配置的品牌名称动态变化**（否则客户修改品牌将导致评测 YAML 校验失败、HTTP Header 失配或 `access.yaml` 角色失效）。

依据项目基本原则——**「凡是人类用户（WebUI／配置文档）或 Agent（工具调用／上下文／回执）显性可见的地方为 P0；日常不可见的底层协议、存储（如 SQLite）与内部实现为 P1 和 P2」**——本条在 `REQ-0252`（P0，MCP 工具与 URI 去代号）基础上，将剩余系统契约按 **Wave P0 → Wave P1 → Wave P2** 严格分级：

| 优先级波次 | 可见性判据 | 覆盖契约域与现行代号 | 目标领域中性标识 | 演进与兼容策略 |
|---|---|---|---|---|
| **Wave P0**<br>*(显性可见面，最高优)* | **Agent 或人类治理者直接读写／可见**：Agent 在 `catalog`、工具入参与 `Current Identity` 中显性看到；治理者在 WebUI 角色连接页与 Eval YAML 中显性看到 | 1. **内置角色与遥测连接 ID**：`lucy_admin`、`lucy_ops_reader`、`lucy_config`、`lucy_ops_probe_reader`；连接／目录 `lucy-ops`（现网锚点：`webui/server/proxy/acl.ts:1895`、`admin/roles.ts:815`、`admin/ensure-system-formal-roles-cli.ts:20`）<br>2. **非 MCP／控制面残余错误层标识核对**：MCP 工具错误信封 `originLayer`／`kind` 已按 `ADJ-004` 随 `v0.44.0` `REQ-0252` 落地（`webui/server/proxy/timeout-diagnostics.ts:67-68,1556`），本波核对评测／管理 REST 回执层枚举一致性<br>3. **Eval YAML 显性协议键**：`lucy_eval_schema_version`、`kind: lucy_eval_suite`、`lucy_eval_result_version`、`lucy_offline_batch`（现网锚点：`webui/server/eval/suite-schema.ts:132-141`）<br>4. **客户端接入包身份**：`client-skills/lucy-connect` 包身份名（`release.json` `name`）与安装目录名（REQ-0254 SC-21 登记的残留面；状态目录归 Wave P2） | 1. `system_catalog_explorer`、`system_usage_analyst`、`template_config_operator`、`template_ops_observer`；连接 `platform-telemetry`<br>2. `originLayer: "mcp_gateway"`、`kind: "gateway_inactivity_timeout"`／`"gateway_hard_deadline"`（与 `0.44` `REQ-0252` 保持唯一标准枚举）<br>3. `eval_schema_version`、`kind: eval_suite`、`eval_result_version`、`offline_batch`<br>4. **规则冻结、命名挂窗口（2026-12-25 委托人裁定）**：本条冻结双读兼容与 `manifestSha256` 归属校验规则，具体中性包名随 `REQ-0261` `brandSlug` 与 `REQ-0254` 公开发布窗口落定，不阻塞本条 S2 | **优先交付**：`access.yaml` v2→v3 预检原子迁移＋运行时双 ID 同权映射；核对全栈错误信封与 `0.44` 中性枚举一致；Eval 双读单写＋冲突 400 拒绝；客户端包身份随 REQ-0254 公开发布窗口迁移，存量安装凭 `manifestSha256` 归属校验平滑升级 |
| **Wave P1**<br>*(隐性传输与编译面，次优)* | **WebUI 界面与 Agent 上下文不可见**，仅出现在 HTTP 网络头、Cookie、运维探测 JSON 键或已剥离的 SQL 编译中间列 | 1. **HTTP 头与 Cookie（与 `webui/config/codename-freeze-baseline.json` 34 项冻名基线头 1:1 账面闭合）**：<br>   - 入站生产头（10 项）：`X-Lucy-Bootstrap-Token`（`auth/bootstrap-token.ts`）、`x-lucy-turn-id`（`proxy/turn-correlation.ts`、`proxy/mcp-proxy.ts`）、`x-lucy-session-id`（`proxy/mcp-proxy.ts:1655,15153`）、`x-lucy-platform`（`proxy/mcp-proxy.ts:1656`、`admin/mcp-playground.ts:194`）、`x-lucy-device-name`（`proxy/request-client-meta.ts:82`）、`x-lucy-question-continue`（`proxy/mcp-proxy.ts:11171`）、`x-lucy-attempt-id`／`x-lucy-event-id`／`x-lucy-operation-id`（`proxy/ingress-registry.ts:138-140`、`admin/audit.ts:1550`），及冻名基线预留头 `X-Lucy-Host-Attestation`（现网生产代码暂未实装，启用时直接走双读）<br>   - 出站生产头（15 项）：`X-Lucy-Display-*` 6 项（`entry-performance-timing.ts:46-51`）、`X-Lucy-Busy-Reason`（`display-http.ts:66`、`index.ts:1464`）、`X-Lucy-Runner-Command`／`X-Lucy-Suite-Id`／`X-Lucy-Suite-Hash`（`eval/suite-import.ts:576-578`）、`X-Lucy-Export-Row-Count`／`X-Lucy-Export-Next-Cursor`／`X-Lucy-Audit-Enriched-Turns`／`x-lucy-audit-upper-seq`（`admin/audit.ts:5342-5656,6402,6503`）、`x-lucy-request-id`（`webui/src/lib/apiClient.ts:92`，已优先读标准 `x-request-id`、旧头仅兼容回退）<br>   - Cookie（2 项）：`lucy_admin_session`（`auth/session.ts:8`）／`lucy_oidc_transaction`（`auth/oidc-routes.ts:23`）<br>2. **版本探测 JSON 键**：`lucyVersion`<br>3. **编译内部剥离列**：`_lucy_detail_count`（`proxy/detail-result-projection.ts:12`） | 1. 入站 `X-Gateway-Bootstrap-Token`、`X-Gateway-Turn-Id`、`X-Gateway-Session-Id`、`X-Gateway-Platform`、`X-Gateway-Device-Name`、`X-Gateway-Question-Continue`、`X-Gateway-Attempt-Id`、`X-Gateway-Event-Id`、`X-Gateway-Operation-Id`、`X-Gateway-Host-Attestation`；出站 `X-Console-Display-*`、`X-Console-Busy-Reason`、`X-Eval-Runner-Command`、`X-Eval-Suite-Id`、`X-Eval-Suite-Hash`、`X-Audit-Export-Row-Count`、`X-Audit-Export-Next-Cursor`、`X-Audit-Enriched-Turns`、`X-Audit-Upper-Seq`、`X-Request-Id`；Cookie `console_admin_session`／`console_oidc_transaction`<br>2. `productVersion`（与 `lucyVersion` 双写）<br>3. `_detail_row_count` | **排在 Wave P0 之后交付**：入站双读（异值冲突 400）、出站双写过渡并同步削减 `codename-freeze-baseline.json`；Cookie 升级无感续接＋**登出双清**；编译列投影层剥离 |
| **Wave P2**<br>*(纯内部存储、IPC 与测试脚手架面，低优后置)* | **外部完全不可见**的本地物理存储列、进程间私有线头、测试脚手架头与内部代码符号 | 1. **SQLite 物理表列名**：`access_log` 表 `lucy_session_id`／`lucy_turn_id`／`lucy_platform`；`eval` 表 `lucy_meta_raw`<br>2. **内部进程 IPC 线头与测试／UAT 脚手架头（与冻名基线其余 9 项闭合）**：内部 UDS 线头 `x-lucy-ipc-error`（`ipc/uds-provider.ts:50`）；测试／UAT 专用头 `x-lucy-uat-projection-lag`（`admin/audit.ts:4363`，生产默认忽略）、`x-lucy-actor`、`x-lucy-trace-id`、`x-lucy-server-duration-ms`、`x-lucy-observer-*` 4 项（均位于 `scripts/e2e/`）<br>3. **内部进程状态文件与代码符号**：`lucy-mcp-proxy.state.json`、TS 内部类型如 `LucySpanTypeView`、`~/.config/lucy-connect` 客户端私有状态目录（REQ-0254 SC-21 残留面） | 1. `session_id`／`turn_id`／`client_platform`／`engine_meta_raw`（随未来存储新表／归档视图演进）<br>2. 内部 UDS 线头与测试夹具头随 IPC／E2E 框架重构自然收敛并从冻名基线摘除<br>3. 状态目录改中性名（随 REQ-0261 定名与 REQ-0254 发布窗口自然演进）；TS 内部类型随模块重构自然收敛 | **低优 Backlog（不阻塞 `0.45` P0／P1 收口）**：严禁为改内部列名对存量生产 SQLite 大表强跑锁表 `ALTER TABLE`；仅在未来大版本存储 schema 轮转时通过兼容视图或新分表自然演进 |

> **附：宿主机运维环境变量 `LUCY_*`（P1，待正式产品定名触发）**：环境变量与镜像／Chart 名属于正式商业产品命名空间（不宜改成易撞名的泛化 `APP_*`），待正式产品名称确定后按 **P1** 增加新前缀优先、旧 `LUCY_*` 回退的双读兼容层。

## 2. 分域详细规范

### 2.1 Eval YAML 与结果 JSON 双读单写合同

- 解析器对套件与离线结果执行规范化提取：
  - `schemaVersion = resolveAliasPair(doc, "eval_schema_version", "lucy_eval_schema_version")`
  - `suiteKind = resolveAliasPair(doc, "kind", { canonical: "eval_suite", legacy: "lucy_eval_suite" })`
  - `resultVersion = resolveAliasPair(json, "eval_result_version", "lucy_eval_result_version")`
  - `runnerKind = resolveAliasPair(json.runner, "kind", { canonical: "offline_batch", legacy: "lucy_offline_batch" })`
- **冲突关闭与真值表**：同一文档同时包含新旧两个字段且值不等价时（含显式空值／类型不同），立即报 `CONFLICTING_SCHEMA_ALIAS`（API 返回 400、CLI 评测器非零退出），严禁静默选边；新旧两键同存且值语义恒等时仅作兼容读并在单写输出时折叠为中性键。
- **单写输出与哈希稳定性**：WebUI 导出评测集与 `offline-batch` 运行器写出结果文件时，仅输出中性规范字段（要求下游评测消费者升级至 `v0.45.0+`；对旧套件做归一化哈希计算时，先将别名键规范化为中性键再计算 `X-Eval-Suite-Hash`，确保存量 YAML 与去代号后 YAML 的内容哈希稳定可比）。

### 2.2 HTTP 头、会话 Cookie 与版本探测双轨合同

1. **入站请求头解析（Wave P1 全部 10 项 `X-Gateway-*` ← `X-Lucy-*`，含 `Bootstrap-Token`、`Turn-Id`、`Session-Id`、`Platform`、`Device-Name`、`Question-Continue`、`Attempt-Id`、`Event-Id`、`Operation-Id` 及预留 `Host-Attestation`）**：
   - 若仅携带新头或仅携带旧 `X-Lucy-*` 头，按对应值正常处理；
   - 若同一请求同时携带新头与旧头：两值逐字节完全相等时放行（敏感凭据头使用常量时间比较），**两值不一致时立即 fail-closed 返回 400 `AMBIGUOUS_PROTOCOL_HEADER`**（错误响应与日志仅记录头名与错误码，严禁回显原始 Token／Attestation 值）。
2. **出站响应头与版本 JSON**：
   - `/api/version` 与 `/api/health` 同时输出 `productVersion: "<X.Y.Z>"` 与兼容字段 `lucyVersion: "<X.Y.Z>"`（两字段值恒等，源自同一 `VERSION` 事实源）；WebUI `VersionInfo` 优先读取 `productVersion`。
   - 展示降级头（`X-Console-Display-*`、`X-Console-Busy-Reason`）、Eval 头（`X-Eval-Runner-Command`／`X-Eval-Suite-Id`／`X-Eval-Suite-Hash`）与审计导出／序位头（`X-Audit-Export-*`、`X-Audit-Enriched-Turns`、`X-Audit-Upper-Seq`）在 `v0.45.0` 服务端双写新旧头，前端 `apiClient.ts`／`displayState.ts`／`downloadApiFile.ts`／`CaseList.tsx` 优先读新头、回退旧头；`X-Request-Id` 延续标准头优先、`x-lucy-request-id` 兼容回退。Wave P1 完成后须同步与 `webui/config/codename-freeze-baseline.json`（34 项 `headers` 基线）逐项对账削减。
3. **会话与 OIDC 事务 Cookie 安全过渡**：
   - 认证守卫先读取 `console_admin_session`，缺失时回退读取旧 `lucy_admin_session`；若请求同时携带两个会话 Cookie，且有效主体不一致、或其中任一 Cookie 在服务端已吊销／过期而另一 Cookie 看似有效，一律 fail-closed 拒绝并同时清除双 Cookie，要求重新登录。
   - 认证前 OIDC 事务 Cookie（`console_oidc_transaction` ← `lucy_oidc_transaction`）携带 `state`／`nonce`／PKCE verifier：若回调同时携带双 Cookie 且任意 `state`／`nonce`／verifier 不一致，立即中止回调、拒绝登录并双清 Cookie（防登录 CSRF／会话固定）。
   - 新登录与会话续期仅签发 `console_admin_session`；**`POST /api/auth/logout` 必须以与旧 Cookie 签发时完全一致的 `Domain`／`Path`／`SameSite`／`Secure`／`HttpOnly` 属性，同时对 `console_admin_session` 与旧 `lucy_admin_session` 下发过期清除指令**，彻底杜绝幽灵会话漏洞。

### 2.3 内置角色 ID 与遥测连接／目录迁移合同（`access.yaml` v2 → v3）

1. **唯一规范映射表（冻结）**：
   - `lucy_admin` → `system_catalog_explorer`（全启用表数据探索角色；继续受 `isDeleteProtectedRole` 删除保护与高权限绑定警示约束）
   - `lucy_ops_reader` → `system_usage_analyst`（平台用量只读分析角色；绑定连接同步指向 `platform-telemetry`）
   - `lucy_config` → `template_config_operator`（连接与语义配置治理标准模板；保留固定 `allow.ops` 复制校验合同）
   - `lucy_ops_probe_reader` → `template_ops_observer`（运维只读探针标准模板）
   - 内置遥测连接与语义／Wiki／Skill 目录：`lucy-ops` → `platform-telemetry`
2. **安全与一致性不变量**：
   - **禁止新旧 ID 碰撞扩权（冲突真值表）**：若一份配置文件中同时定义了 `lucy_admin` 与 `system_catalog_explorer`（或任一对新旧内置 ID）：定义不等价时，配置校验与迁移器必须 fail-closed 拒绝加载／拒绝自动覆盖并输出可操作差异；定义逐项语义等价时，迁移器幂等去重为唯一中性 ID；
   - **保护规则同源**：`isDeleteProtectedRole`、高权限绑定黄条警示、`template_config_operator` 固定授权面复制校验、以及排除遥测连接不混入业务 `catalog_bound: ["*"]` 的隔离边界，对新旧 ID 完全等价生效；
   - **原子幂等迁移、版本落点与 `REQ-0171` WAL 权威同步／回滚合同**：
     - **版本标识不混淆**：现网 `webui/server/proxy/acl.ts:1758-1759` 仅存在 Role 级 `permission_model_version: 1 | 2`（无文件根级 `schema_version`）；本条 v2→v3 迁移以**文件根级显式字段 `builtin_id_schema_version: 3`**（缺省视为 `2`）标记内置 ID 迁移代次，严禁改写或混淆 Role 级 `permission_model_version`。
     - **与 `REQ-0171` WAL 权威单轨同步**：在已启用 `REQ-0171` 控制面 WAL／SQLite 权威的实例上（`webui/server/admin/roles.ts:4110` 明确非 legacy 模式下禁止回读 legacy `access.yaml`），迁移器必须在单实例配置写锁内**同步重写并提交权威状态（WAL／SQLite 投影＋`access.yaml`＋`ktx.yaml`＋`semantic-layer/platform-telemetry` 映射）**，触发受控重编译并逐位核验迁移前后 `EffectivePermissions` 等价；禁止只改磁盘 `access.yaml` 导致 WAL 权威与文件双轨分裂。
     - **审计与可验证回滚**：迁移写入配置审计并持久化带时间戳的 v2 回滚快照（`access.yaml.v2.bak` 及对应 WAL 权威检查点元数据）；若 `v0.45.0` 需回退至 `v0.44.x`，提供显式、审计化的 `v3→v2` 降级命令同步回滚文件与 WAL 权威并复核权限等价；中途任意一步失败均保持原 v2 权威与文件完整可用。

## 核心流程（伪代码）

```text
resolveHeaderPairOrReject400(headers, canonicalName, legacyName):
  c = headers[canonicalName]
  l = headers[legacyName]
  if c is present and l is present:
    if c != l:
      throw HttpError(400, "AMBIGUOUS_PROTOCOL_HEADER")
    return c
  return c ?? l ?? null

readSessionClaimsDualCookie(request):
  cNew = parseCookie(request, "console_admin_session")
  cOld = parseCookie(request, "lucy_admin_session")
  if cNew and cOld:
    claimsNew = verifySession(cNew)
    claimsOld = verifySession(cOld)
    if not equivalentPrincipal(claimsNew, claimsOld):
      return null # fail-closed on conflicting dual cookies
    return claimsNew
  return verifySession(cNew ?? cOld)

handleLogout(reply):
  expireCookie(reply, "console_admin_session")
  expireCookie(reply, "lucy_admin_session") # prevent ghost re-authentication

parseEvalSuiteDualSchema(doc):
  ver = resolveAliasOrThrowConflict(doc, "eval_schema_version", "lucy_eval_schema_version")
  kind = resolveKindOrThrowConflict(doc.kind, "eval_suite", "lucy_eval_suite")
  return validateEvalCases(doc, ver, kind)

migrateBuiltInIdsV2ToV3(projectRoot):
  underSingleInstanceConfigLock(projectRoot):
    snapshot = loadAuthoritativeAccessAndKtxState(projectRoot) # WAL authority when wired, else access.yaml
    if snapshot.builtin_id_schema_version == 3:
      return idempotentNoOp()
    for (legacyId, canonicalId) in FROZEN_BUILTIN_ID_MAP:
      if snapshot.hasBoth(legacyId, canonicalId) and not semanticallyEqual(legacyId, canonicalId):
        abortMigrationWithActionableDiff(legacyId, canonicalId)
    transformed = rewriteBuiltInRolesAgentsAndTelemetryConnection(snapshot, FROZEN_BUILTIN_ID_MAP)
    transformed.builtin_id_schema_version = 3 # keep role.permission_model_version untouched
    verifyEffectivePermissionsInvariant(snapshot, transformed) # bit-for-bit equivalent effective ACL
    atomicCommitAuthorityAndFilesWithBackupAndAudit(projectRoot, transformed) # WAL + access.yaml + ktx.yaml + telemetry dir
```

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|---|
| P1 问数方 | 问数面：绑定 `lucy_admin`／`lucy_ops_reader` 的 Agent 及携带 `X-Lucy-Turn-Id` 的宿主依赖旧代号标识；报告面：未触碰 | 问数面：兼容窗内新旧 Role ID、连接 ID 与请求头同权工作，原 Token 零重签、查数真值与行级围栏零退化；报告面：不变 | ＝ | SC-02、SC-06、SC-07、SC-09；主路径无感知平滑过渡 |
| P2 治理方 | 内置角色 `lucy_admin` 极易被误认为 WebUI 站点管理员，编写 Eval YAML 必须记忆内部代号 `lucy_eval_schema_version` | 内置角色机器 ID 语义自解释（`system_catalog_explorer`），Eval 支持干净的 `eval_schema_version` 且旧评测包继续可导入 | ↑ | SC-01、SC-05、SC-06 |
| P3 运维方 | 探测 `/api/version`、自动化脚本及内置遥测库均耦合 `lucy` 代号，升级担心会话掉线或配置断裂 | `/api/version` 双写 `productVersion`，Cookie 升级续接且登出双清，`access.yaml` v3 迁移器带冲突预检与备份回滚，宿主机 `LUCY_*` 环境变量不折腾 | ↑ | SC-02、SC-03、SC-04、SC-06 |
| P4 管理层 | 安全审计、错误回执与评测报告 JSON 中多处出现内部项目代号，影响正式商业产品交付规范性 | 导出报告、错误信封与权限模型全面采用行业标准中性术语，与企业品牌独立解耦 | ↑ | SC-01、SC-04、SC-08 |

## 夹具与验证边界

- 最低充分档：`lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），优先复用本机已有 Docker named volume，配合自建小型 v2 `access.yaml`／`eval` 迁移夹具，禁止触发万表重灌。
- Compose 生命周期：使用 `docker compose -f deploy/compose/<file>.yml -p <project>` 管理，一次性迁移预检验证使用 `run --rm`，验证结束执行 `docker compose down` 保留卷。
- 验证分层：Day-0 必含「v2 存量配置升级后原 Agent Token 第一笔纯 MCP 查询成交＋授权写保存一笔角色变更不打死运行时＋登出双 Cookie 清除负控」。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md` (including §2.7 品牌与功能协议解耦规范).

New terms:
- None（本条仅将机器侧协议字段、HTTP 头、Cookie 及内置 Role／连接机器 ID 迁移为中性英文标识符；面向用户的中文主术语保持「全启用表」「产品版本」「质量评测」等既有登记词不变）。

任何在 WebUI 只读详情或错误诊断中展示的新旧机器 ID（如 `system_catalog_explorer`、`platform-telemetry`、`eval_schema_version`）继续遵守 `translate="no"` 与 `notranslate` 翻译防御。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为文件 Schema、HTTP 协议头／Cookie、API 字段与后台配置机器 ID 的双轨去代号契约，前端既有页面结构、导航与中文标签保持不变。
- 不改变：现有页面路由、一级／二级导航菜单、页内分页 Tab、表单交互与按钮层级。

## 3. 验收与完成定义（SC-01–SC-10）

| ID | 验收标准（可证伪断言） | 验证形态 |
|---|---|---|
| SC-01 | **Eval Schema 双读单写与冲突拒绝**：导入仅含 `eval_schema_version`／`eval_suite` 的新 YAML 与仅含 `lucy_eval_schema_version`／`lucy_eval_suite` 的存量 YAML 均校验通过且解析结果等价；同文件同时写新旧键且值冲突时 400 拒绝；导出与离线评测结果 JSON 仅写出中性字段。 | 单测 + Eval 导入导出集成测试 |
| SC-02 | **HTTP 协议头双读双写与防走私**：`X-Gateway-Bootstrap-Token`、`X-Gateway-Turn-Id`、`X-Gateway-Host-Attestation` 与旧 `X-Lucy-*` 单独传入均生效；新旧头同时传入但值不一致时 fail-closed 返回 400 `AMBIGUOUS_PROTOCOL_HEADER`；降级响应头双写且前端优先解析 `X-Console-Display-*`。 | 服务端安全单测 + 接口集成测试 |
| SC-03 | **Cookie 升级无感续接与登出双清（防幽灵会话）**：仅带有效旧 `lucy_admin_session` 的请求可正常鉴权续接；同时带不同主体的新旧双 Cookie 时拒绝访问；调用登出接口后，响应 `Set-Cookie` 同时清除 `console_admin_session` 与 `lucy_admin_session`，后续仅重放旧 Cookie 必须返回 401。OIDC 事务 Cookie 同理。 | 认证单测 + Docker 升级会话测试 |
| SC-04 | **版本探测端点双写**：`GET /api/version` 与 `GET /api/health` 同时返回 `productVersion` 与 `lucyVersion`，两者值严格等于 `VERSION` 真值。 | 接口单测 |
| SC-05 | **内置角色保护与模板规则同源**：`system_catalog_explorer` 与迁移前 `lucy_admin` 同样触发不可删除保护、高权限绑定警示及排除遥测连接边界（业务 `catalog_bound: ["*"]` 绝不自动获得 `platform-telemetry` 访问权）；`template_config_operator` 保持 `lucy_config` 固定 `allow.ops` 复制合同。 | ACL 与管理 API 单测 |
| SC-06 | **`access.yaml` v2→v3 原子幂等迁移与冲突关闭**：对含 4 类内置角色引用及 `lucy-ops` 连接绑定的 v2 配置执行迁移，迁移前后所有 Agent 的 `EffectivePermissions` 逐项等价且原 Token 纯 MCP 查数直接成交；重复执行幂等；若新旧 ID 同时存在且定义冲突，预检拒绝迁移且原文件字节零改动。 | 迁移器单测 + Docker 纯 MCP 前后对照 |
| SC-07 | **治理与遥测问数连续性**：绑定 `system_usage_analyst`（或兼容期 `lucy_ops_reader`）的 Agent 可正常查询 `platform-telemetry`（原 `lucy-ops`）用量源并获得准确统计，未获授遥测连接的业务 Agent 访问 `platform-telemetry` 被严格拒绝。 | Docker 纯 MCP 正负控 |
| SC-08 | **编译技术列与错误信封中性化**：无度量明细投影内部使用 `_detail_row_count` 且最终返回行不泄漏内部技术列；超时与网关层错误信封 `originLayer` 输出 `"mcp_gateway"`、`kind` 输出 `"gateway_inactivity_timeout"`／`"gateway_hard_deadline"`。 | Proxy 单测 |
| SC-09 | **与客户品牌配置（`branding.yaml`）正交不变性**：修改 `/admin/branding` 任意产品名称与 `brandSlug` 后，上述 Eval 协议键、HTTP 头名、Cookie 名、内置 Role／连接 ID 与错误枚举 100% 恒定不变。 | 跨模块正交单测 |
| SC-10 | `lint:spec-docs`、`lint:spec`、`lint:terminology`、`lint:ia-boundary` 全绿通过；Wave P0／P1 实施不对存量 SQLite 表执行锁表物理列重命名（SQLite 物理列归 Wave P2 远期无锁演进）。 | 静态门禁与 Schema 快照检查 |

## 4. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.4 | 2026-12-25 | 对照 `main @ 2a8feae9` 补齐现网代码锚点，并与 `webui/config/codename-freeze-baseline.json`（34 项 `x-lucy-*` 冻名基线头）完成 1:1 全量盘点与 Wave P1／P2 归类（补齐 11 个现网小写 `x-lucy-*` 生产头并注明 `X-Lucy-Host-Attestation` 为预留头）；§2.3 补齐 `builtin_id_schema_version: 3` 落点（不混淆 role 级 `permission_model_version`）及 `REQ-0171` WAL 权威同步／回滚合同；固化委托人 2026-12-25 对 Wave P0 第 4 项「冻结规则、命名挂窗口」裁定；经独立终审与复核闭合全部 Major 后推进至 **S2 终稿确权**（未获 S3 开发授权） |
| v0.3-draft | 2026-12-17 | 按 `ADJ-004` 同步与已提前至 `v0.44.0` 的姊妹合同 `REQ-0252` 边界：MCP 工具错误信封 `originLayer`／`kind` 去代号随 `REQ-0252` 在 `0.44` 先行落地，本条在 `v0.45.0` 承接内置角色／遥测连接 ID v3 迁移、Eval Schema、接入包身份与 Wave P1／P2 并做全栈一致性复核；维持 S1 草案 |
| v0.2-draft | 2026-12-12 | 联动 REQ-0260／REQ-0254 套件审阅修订并按架构 v0.7 §2.2 可见性分级归位：Wave P0 补「客户端接入包身份」（`lucy-connect` 包名与安装目录），`~/.config/lucy-connect` 状态目录归 Wave P2；目标与兼容策略同步；仅文档修订，不改运行代码、未执行 UAT |
| v0.1-draft | 2026-12-12 | 承接委托人批准的 `v0.45.0` 长期演进方案起草非 MCP 系统功能契约与内置标识去代号 Spec（与 REQ-0252 构成双姊妹闭环）；仅文档落盘，未改运行代码、未执行 UAT |
