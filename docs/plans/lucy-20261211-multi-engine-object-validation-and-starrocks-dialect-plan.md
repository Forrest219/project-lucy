# REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v1.0（终稿）** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0246**（P1，目标列车 **`v0.42.0`**） |
| 阶段 | S5 |
| 状态 | S5｜功能合同收口（scoped：21 文件／284 测试通过；委托人豁免 AMD 部署；[S5 收口记录](../reviews/2026-12-12-req0246-s5-closure-record.md)；两项硬前置为发布前事项；≠ 可上线） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-10`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [需求正文](../backlog/entries/REQ-0246-multi-engine-object-validation-and-starrocks-dialect.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) · [R1](../reviews/2026-12-11-req0246-adversarial-review-r1.md) · [R2](../reviews/2026-12-11-req0246-adversarial-review-r2.md) · [R3](../reviews/2026-12-11-req0246-adversarial-review-r3.md) · [S2 终稿确权](../reviews/2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](../reviews/2026-12-12-req0246-s3-development-authorization.md) · [S5 收口](../reviews/2026-12-12-req0246-s5-closure-record.md) · [S5 缺口（历史）](../reviews/2026-12-12-req0246-s5-gap-record.md) |

## 目标

为 SQL Server 补齐五个写入入口的发布前两段名缺失 `dbo` 拦截与运行时错误归因（D1–D2），为 StarRocks 补齐真实方言元数据透出（仅暴露列）、中文列名反引号静态校验与运行时语法报错自愈指引（D3–D4），消除生产工单 P2-1／P2-2 高频报错；同时闭合 R1 的 3 P0／9 P1／8 P2 与 R2 的 2 P0／5 P1／10 P2。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2），并逐项确认 Spec §8 开放项。
2. 委托人明示 `REQ-0246` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`；至少覆盖 SC-01–SC-10。
4. **样本补采（硬前置）**：
   - 从客户 StarRocks 报错日志中抽取 3–5 条 `Unexpected input '('` 对应的原始 `lucy_query` 入参与 KTX 编译 SQL，核实属于 LLM 入参写法问题还是 KTX 自身编译器缺陷；
   - 补采至少 1 条 SQL Server 中文 lcid 下的 208 报错原文；
   - 补采至少 1 份 KTX MCP 错误信封样本，实查是否透出驱动级错误号/SQLSTATE；
   - 采样结论必须在 S3 开发授权前回填 Spec D2/D4 词表；未回填不得开发；若采样推翻词表，按变更流程修订后再进入开发。
5. **KTX 键名实查（硬前置）**：实查 `@kaelio/ktx@0.16.x` 对连接级未知键 `known_schemas` 的容错；不可容忍时回退 `config/known-schemas.yaml` 并写明迁移口径。未实查不得写盘。
6. **只读账号验证**：确认 `sys.schemas` 只读枚举在 UAT `lucy_ro` 下可执行；不可执行时验证显式白名单与 fail-closed 路径。
7. **字段暴露合同对接**：确认 `nonAsciiColumns` 仅取自 `trimDiscoveryPayload` 裁剪后的列集；与 REQ-030-012 的 D21/D22 合同完成交叉登记。

## 实施步骤（未开工）

### Task 1：统一引擎解析 + 共享标识符解析 + `knownSchemas` 权威源（SC-01／SC-06）

- 文件：新增 `webui/server/semantic-table-name.ts`；`webui/server/project.ts`、`webui/server/live-tables.ts`、`webui/server/semantic-layer.ts`、`webui/server/semantic-assets.ts`、`webui/server/semantic-batch-service.ts`、`webui/server/schema-manifest-append.ts`、`webui/server/semantic-query-bind.ts`。
- 改动：
  - `resolveConnectionEngine(conn)` 单一纯函数（显式 engine 优先；`mssql`→`sqlserver`；`starrocks-mysql`→`starrocks`；Doris 独立；`detectL1QueryBindWarnings` 入参改传 conn/engine，不得只传 driver）；
  - SQL Server 点分对象名矩阵：两段/三段放行规则；单段/四段/临时表/方括号/空段/控制字符统一 `SQLSERVER_OBJECT_NAME_INVALID`；
  - `knownSchemas` 只来自 live `sys.schemas`＋`known_schemas`（或 `config/known-schemas.yaml`）＋统一内置常量；禁止 `conn.schemas`/`enabled_tables` 派生；
  - 探针 2s/10s 预算、60s 缓存；枚举失败两段名 `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；
  - 改写 `semantic-query-bind.ts` SQL Server 分支，消除与 D1 相反的 `QUERY_BIND_DIALECT_HINT`；
  - warning 通道：`data.warnings`＋`newSummary.warningCodes`。
- 单测：SC-01 矩阵、SC-06 自污染/枚举失败/白名单、引擎解析一致性、探针预算。

### Task 2：五入口发布门禁 + 缺省回退 + 不可 ack 越权（SC-07／SC-08）

- 文件：`webui/server/semantic-layer.ts`（`writeSourcePatch`、`writeSourceYamlImport`）、`webui/server/schema-manifest-append.ts`（`planSchemaManifestAppend`、`writeSchemaManifestAppend`）、`webui/server/semantic-batch-service.ts`、`webui/server/semantic-assets.ts`。
- 改动：
  - 五入口在各自发布互斥临界区内（`withPublishCoordinator` 或 publish-workbench lock）、`openPromotingContentRelease`／`createRecoveryJournal` 之前共用同一门禁；
  - SQL Server 缺省 `table:` → `SQLSERVER_PHYSICAL_TABLE_REQUIRED`（dryRun 与正式写入同拒）；
  - D1 拒绝无条件执行，任何 `acknowledgeQueryBindRisk` 不得越权；`SQLSERVER_SCHEMA_SEGMENT_MISSING` 不进 `QUERY_BIND_WARNING_CODES`；
  - 幂等：未改动脏文件重复发布仍拒绝；并发双发均拒绝；无 `promoting`/journal 残留；
  - 回滚开关 `LUCY_SQLSERVER_TABLE_IDENTITY_GATE`（默认开，关闭审计 `gate_disabled`）。
- 集成测试：SC-07 append 三态、SC-08 五入口/并发/幂等/回滚开关。

### Task 3：SQL Server 运行时归因与 recovery 形状（SC-02／SC-09）

- 文件：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/detail-recovery.ts`、`webui/server/proxy/audit-trace-span.ts`、`webui/server/proxy/question-experience.ts`。
- 改动：
  - `extractUpstreamSqlServerErrorNumber` 结构化码优先；文本兜底仅“恰好两段”且排除方括号段；三段名不命中；**命中前按 D1 同源 `knownSchemas` 交叉核对（三段名／首段∈knownSchemas 的两段名不归因）**；无结构化码且不命中受控中文形态时退回泛化 `upstream_error`；
  - `data.recovery={owner:"governance",action:"handoff",phase:"executing",executionStatus:"failed",traceId,hint}`；`data.retryable=false`；`_meta.lucy.recovery.hint`＋`_meta.lucy.retryable` 镜像；
  - `withRecovery` 合并规则：保留既有 recovery，仅补缺省字段；traceId 必须保留；
  - 审计 `decision_reason`/`reason_param` 固定标签；`failureDimension=用法与语义`（方言标签优先于文本复测）。
- 单测：SC-02（208/三段反例/中文 lcid/无结构化码）、SC-09 脱敏与长度。

### Task 4：StarRocks 方言元数据与字段暴露求交（SC-03）

- 文件：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/field-exposure-discovery.ts`、`webui/server/proxy/field-exposure.ts`。
- 改动：
  - `engine === "starrocks"` 时在 `lucy_read_source` 响应同节点新增 `dialect`/`dialectHint`；
  - `nonAsciiColumns` 仅取自 trim 后列集；被裁剪列不得出现（成功/trimmed/fail-closed 三形态）；
  - 上限：≤50 项、序列化 ≤4 KiB；`guidance` ≤512B；超限稳定截断；
  - fail-closed 在 `result.detail.dialectHint` 给固定提示（无列名）；纯 MySQL 零键。
- 单测：SC-03 五形态（中文列/无中文列/纯 MySQL/trimmed/fail-closed）＋暴露反例。

### Task 5：StarRocks 静态反引号与运行时自愈收敛（SC-04／SC-05）

- 文件：`webui/server/semantic-layer.ts`、`webui/server/semantic-query-bind.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/question-experience.ts`。
- 改动：
  - 复用 `maskDdl` 语义，覆盖 `columns[].expr`（Manifest＋overlay）、`measures[].expr`、`segments[].expr`、`joins[].on`、`joins[].expr`；错误码 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED`；
  - 运行时分类 `Unexpected input '('` 与标识符词法错；D4 先于/独立于过滤下推守卫；`classifyFailure` 优先方言标签；
  - 收敛：turn 级作用域（无 turnId 回退 credential/session），键含 identity＋connectionId＋sourceName＋指纹；LRU 1024、TTL 30min、单实例；第 3 次 `retryable:false`＋治理方提示；
  - `data.recovery.action="fix_input"`、`data.retryable`、`_meta` 镜像。
- 单测：SC-04（跨问询重置/跨租户隔离/无 turnId/第 3 次/AS field+STRUCT(/failureDimension）、SC-05（六载体/合法转义/未闭合）。

### Task 6：全引擎回归与隔离 Docker `lean` 验证（SC-10）

- 跑 `enabled-table-identity.test.ts`、`semantic-query-bind-guard.test.ts`、`mcp-proxy-audit-meta.test.ts`、`api.semantic-assets.publish.test.ts`、REQ-0196 `sqlserver-connection-full-loop` 套件；在隔离 Docker `lean` 栈完成 SC-01–SC-10 验收。
- 输出 `QUERY_BIND_DIALECT_HINT` 旧断言改写 diff 清单与 `data-qa-instructions.md` 重试口径同步 diff，证明不是绕过回归。

## 验收

`SC-01`–`SC-10` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 对抗性评审收敛

| 轮次 | 裁决 | 处理 |
|---|---|---|
| R1（2026-12-11） | **BLOCK**（3 P0／9 P1／8 P2） | 已回写 Spec/Plan v0.2：knownSchemas 禁止自污染、D1 与 QUERY_BIND 组合输出、方括号/单段/四段边界、缺省回退、重试收敛、下推守卫顺序、trim 后注入、本地化归因、审计落点、显式回归清单 |
| R2（2026-12-11） | **BLOCK**（2 P0／5 P1／10 P2） | 已回写 Spec/Plan v0.3：第五入口 append、`nonAsciiColumns` 与暴露求交、KTX 键名实查、D1 不可 ack 越权、收敛作用域/键/回退、结构化码可达性、recovery.action 合并与 `_meta` 镜像、warning 通道/载体/预算/开关等 P2 |
| R3（2026-12-11，终局） | **PASS WITH FINDINGS**（0 P0／1 P1／12 P2） | 已回写 Spec/Plan v0.4：D2 与 D1 的 `knownSchemas` 交叉核对＋SC-02 双反例；五入口窗口改述、mssql 归一表述与 L1 签名、指纹/串行化、warning 形状、StarRocks 回滚开关、SC-10 代码镜像、标识符字符集、错误信封路径、单次发布聚合预算、guidance 文案取齐。R2 的 2 P0／5 P1 均经源码级验证真实闭合 |
| S2（2026-12-12） | **终稿确权** | Spec/Plan v1.0 定稿；R1–R3 全部裁决冻结；两项 S3 硬前置（样本回填、KTX 键名实查）登记为开发授权生效条件；开发授权（S3）未发 |
| S3（2026-12-12） | **开发中** | 委托人明示授权多 Agent 开发、Docker 构建与测试、推进 S5；两项硬前置转为 S5 收口证据；按文件域拆分 Agent A–D |
| S4.1（2026-12-12） | **UAT 阻塞** | 代码落地、镜像构建 PASS、全量静态回归 10023 passed；隔离 Docker UAT 因 SQL Server 镜像拉取超时／StarRocks amd64 宿主限制未执行；S5 未收口 |
| S5（2026-12-12） | **功能合同收口（scoped）** | 委托人明示不要求 AMD 部署、以自动化测试通过收口 S5；21 文件／284 测试通过（exit 0）；UAT 跑次 BLOCKED 保留为历史；两项硬前置为发布前事项；≠ 可上线 |

## 风险

| 风险 | 缓解 |
|---|---|
| SQL Server 客户使用自定义非 `dbo` schema 名导致两段名校验误报 | 只信 live `sys.schemas`＋显式白名单；禁止 `conn.schemas`/`enabled_tables` 派生；枚举失败 fail-closed |
| `known_schemas` 被 KTX 严格解析拒绝 | 开工前置 #5 实查；不可容忍时回退 `config/known-schemas.yaml` |
| `Unexpected input '('` 部分源于 KTX 内部 SQL 生成器 | 开工前置 #4 先抽样定性；本条不在代理层篡改 SQL；若确认 KTX 缺陷则联动 KTX 升级并用代理提示止血 |
| 缺省 `table:` 阻断影响既有导入流程 | 错误信息给出明确 nextSteps；UAT 覆盖五入口 |
| 重试收敛误伤正常重试 | 仅对同一键计数；第 3 次降级；跨问询重置；跨身份隔离 |
| 方言提示泄露被裁剪列名 | `nonAsciiColumns` 仅取自 trim 后列集；SC-03 反例锁定 |
| 审计回显列名造成日志注入 | 固定模板＋`redactAuditText`＋列数/字节上限；列名仅进结构化字段 |
| 发布锁内探针拖慢写入 | 60s 缓存＋2s/10s 预算；超时 fail-closed；回滚开关 |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为服务端发布校验与 MCP 代理层合同。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-11 初稿：Task 1–4，对应 SC-01–SC-06。 |
| v0.2-draft | 2026-12-11 第 1 轮对抗性评审后修订：Task 拆为 6 项，覆盖 SC-01–SC-10；增加 knownSchemas 权威源、自污染反例、缺省回退、重试收敛、下推守卫顺序、trim 后注入、本地化归因、审计落点、四入口并发幂等、显式回归清单；样本补采升级为硬前置。 |
| v0.3-draft | 2026-12-11 第 2 轮对抗性评审后修订：五入口（补 append）、`nonAsciiColumns` 与暴露求交、KTX 键名实查、D1 不可 ack 越权、收敛作用域/键/无 turnId 回退、结构化码可达性、recovery.action 合并与 `_meta` 镜像、warning 通道/载体/探针预算/回滚开关、`failureDimension` 一致性、`mssql` 统一认定、指令口径同步。 |
| v0.4-draft | 2026-12-11 第 3 轮（终局）对抗性评审后修订：R3-1 D2 交叉核对＋SC-02 双反例；五入口窗口改述、mssql 归一与 L1 签名、指纹定义与按键串行化、warning 项形状、StarRocks 回滚开关、SC-10 代码镜像行、标识符字符集、错误信封路径、单次发布聚合预算、guidance 文案取齐；R3 裁决 PASS WITH FINDINGS，完成开工前置实查后可进入 S2 终稿确权。 |
| v1.0 | 2026-12-12 终稿定稿：冻结 R1–R3 全部裁决与 Task 1–6／SC-01–SC-10；登记 S2 确权记录与两项 S3 硬前置；不改变 v0.4 合同内容。 |
