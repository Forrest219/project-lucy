# REQ-0246：多引擎对象名校验与 StarRocks 方言兼容加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 Spec |
| 文档类型 / 版本 | 产品功能合同（多引擎兼容与发布校验加固）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-12-11／**v0.42.0**（核心止血） |
| 功能编号 / 优先级 | **REQ-0246**／**P1** |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权；禁止改运行代码；目标列车 v0.42.0） |
| 需求来源 | 生产运维工单 `Lucy平台问题工单-20261211.md`（P2-1 SQL Server 缺 `dbo` 30 次；P2-2 StarRocks 中文列名与括号语法报错 37 + 26 次） |
| 关联合同 | [SQL Server 表身份对齐](lucy-20261030-sqlserver-table-identity-spec.md) · [SQL Server 通用连接认证](lucy-20261206-sqlserver-connection-full-loop-spec.md) · [StarRocks R1 支持计划](starrocks-r1-support-plan.md) |
| 需求正文 | [REQ-0246](../backlog/entries/REQ-0246-multi-engine-object-validation-and-starrocks-dialect.md) |
| 配套 Plan | [lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |

## 交互合同豁免

- 原因：本条为语义发布前置校验、MCP 源元数据方言提示及上游引擎错误结构化分类，不改变用户可见 WebUI 表面，不修改导航 IA（冻结 7 分组／27 入口），不新增 MCP 工具。
- 不改变：既有 `lucy_query` 与 `lucy_read_source` 工具签名与成功数据形状不变；MySQL／PostgreSQL／ClickHouse／Doris 等其他连接行为零变化。

## 闭口层级

- 层级：功能合同
- 本条承诺：① SQL Server 连接在语义发布前校验强制拦截缺 schema 段的两段物理表名（`db.table`），返回稳定错误码与三段名建议（`db.dbo.table`），并补充运行时 `Invalid object name` 诊断归因；② StarRocks 连接在 `lucy_read_source` 透出方言与非 ASCII 列名反引号提示，在发布校验拦截明显非法标识符/方言配置，并在 `lucy_query` 运行时将 StarRocks 标识符报错与 `Unexpected input '('` 归类为结构化自愈指引，阻断 Agent 盲目重复重试。
- 本条出口：SC-01–SC-06（单元＋集成自动化＋隔离 Docker 实测）。
- 不在本条出口：修改 KTX 源码或重写 KTX 内部生成的任意 SQL AST；自动改写客户磁盘上存量的 SQL Server 语义 YAML；新增独立 StarRocks 驱动（`project.ts` 保持当前映射策略或另立引擎认证 Spec）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| 术语 | 含义 |
|---|---|
| **`SQLSERVER_SCHEMA_SEGMENT_MISSING`** | 语义发布前校验错误码：SQL Server 连接下的语义 source 物理 `table` 仅含两段（`<db>.<table>`）而缺失 `<schema>` 段（通常为 `dbo`）时阻断发布 |
| **`starrocks_dialect_hint`** | `lucy_read_source` 面向 StarRocks 连接返回的结构化方言提示块，标明连接实际为 StarRocks（而非纯 MySQL）及含中文/特殊字符列名的引用规范 |
| **`upstream_dialect_error`** | 本条新增的错误细分标签（审计与提示层）：区分于泛化的 `upstream_error`，专门标记 SQL Server 对象名缺段或 StarRocks 标识符/语法不兼容报错，并附带单步纠错建议 |

## 受影响画像

| 画像 | 影响 | 可观测判据 | 负向补偿 |
|---|---|---|---|
| P1 问数方 | `↑` | 面对 StarRocks 中文列名表时 Agent 提前获得方言提示，首次查询成功率提升；遇到方言报错时立刻获得可执行的改写建议而非反复撞 `budget_stop` | 不适用 |
| P2 治理方 | `＝` | 发布 SQL Server 语义文件时若遗漏 `dbo` 段，发布前即收到精确报错和修正示例，避免上线后才在生产暴露 `Invalid object name` | 不适用（前置纠错优于线上报错） |
| P3 运维方 | `↑` | 审计日志中 SQL Server 缺段与 StarRocks 方言报错从泛化 `upstream_error` 中剥离，可直接定位需治理的语义文件或表清单 | 不适用 |
| P4 管理层 | `↑` | 消除生产工单中 93 次可预防的多引擎语法/命名报错，提升多源混部环境的整体问数可靠性 | 不适用 |

## 第一性原理检查（主路径可用性优先）

1. **前置校验优先于运行时兜底**：SQL Server 缺 `dbo` 的根因是语义资产物理名配置不完整，必须在发布入口拦住新脏配置；对存量已发布的脏配置不静默猜测替换（避免跨 schema 误查同名表，如 `analytics.t` vs `dbo.t`），只做精准诊断提示。
2. **诚实声明引擎差异**：`webui/server/project.ts`（第 456／474 行）因 KTX 驱动复用将 `starrocks` 映射为 `mysql`，但 StarRocks 在反引号、中文列名与部分括号/函数语法上与 MySQL 存在差异；在元数据层诚实披露 `dialect: "starrocks"` 与引用约束，比让 LLM 误以为是标准 MySQL 更符合第一性原理。
3. **零副作用隔离**：全部校验与方言提示严格按连接类型（`sqlserver`／`mssql`、`starrocks`）门控，对其他数据库零开销、零行为变更。

## 1. 现状问题（生产工单实测）

1. **SQL Server 两段名缺 `dbo`（P2-1，30 次）**：工单出现 `Invalid object name 'BIDM.dm_app_test_voucher_sum'`、`BIODS.uss_instance_info`。SQL Server 跨库访问或未设默认 schema 时要求三段名 `db.schema.table`（默认 schema 为 `dbo`）；当前发布校验未拦截两段名，导致错误语义配置流入运行态。
2. **StarRocks 中文列名与语法报错（P2-2，37 + 26 = 63 次）**：
   - 中文列名未加反引号或反引号位置错误引发 37 次语法报错；
   - `Unexpected input '('` 报错 26 次（多见于 LLM 生成 MySQL 风格子查询/函数或表达式拼装与 StarRocks 语法冲突）。
   - 当前 `webui/server/project.ts` 将 `starrocks` 映射为 `mysql`，导致工具元数据与错误提示均未告知 Agent 当前引擎为 StarRocks 及其语法约束。

## 2. 关键设计裁决（D1–D4）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 SQL Server 发布前物理表名段数校验** | 语义正式发布校验链针对 `sqlserver`／`mssql` 连接的 source（含独立 overlay 与 Manifest 条目）检查物理 `table` 字段：允许单段表名（依赖连接默认库与 schema，或按既有 Manifest 规则）或三段名（`<db>.<schema>.<table>`）；若为**两段名**且第一段非已知 schema（或与连接数据库名/常见库名前缀匹配，如 `BIDM.xxx`、`BIODS.xxx`），拒绝发布并返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING`，给出三段名修正建议（如 `BIDM.dbo.dm_app_test_voucher_sum`）。 | 不自动静默改写为 `.dbo.`（防非 `dbo` schema 误指）；三段名（含方括号转义 `[BIDM].[dbo].[t]`）直接放行；非 SQL Server 连接不触发。 |
| **D2 SQL Server 运行时 `Invalid object name` 诊断归因** | `lucy_query` 捕获 SQL Server 上游 `Invalid object name '<db>.<table>'`（两段名特征）时，保留失败状态（不静默重试改表），但在错误响应 `hint` 中明确指出“疑似缺失 schema 段（如 `dbo`），请通知治理方检查语义资产 `table:` 三段名配置”，审计 `detail` 标记 `upstream_dialect_error:sqlserver_missing_schema`。 | 不改变原有 `ok: false` 判定；不泄露凭据或堆栈。 |
| **D3 StarRocks 方言元数据透出与中文列名提示** | 对连接配置原始类型为 `starrocks` 的源（即便底层 `project.ts` 映射到 `mysql` 引擎），`lucy_read_source` 透出 `dialect: "starrocks"` 与 `starrocks_dialect_hint`；若该源包含非 ASCII（如中文）列名或含空格/符号列名，在字段清单与提示中显式标注需使用反引号 `` `列名` ``，并提示避免不兼容的嵌套括号表达式。 | 不改变 `project.ts` 传给 KTX 的驱动映射（避免破坏既有连接可用性）；纯 MySQL 连接不透出 StarRocks 提示。 |
| **D4 StarRocks 代理层标识符检查与错误自愈指引** | ① 语义发布校验对 StarRocks 源的度量/派生表达式中明显未闭合反引号做静态拦截；② `lucy_query` 捕获 StarRocks 上游报错匹配中文列名/反引号词法错或 `Unexpected input '('` 时，返回 `retryable: true` 与针对性改写 `hint`（区分“中文列名请用反引号包裹”与“检查括号/函数写法，改用简单单层聚合或 StarRocks 标准函数”），审计 `detail` 标记 `upstream_dialect_error:starrocks_syntax`。 | 不在代理层强行正则改写用户 SQL（防语义篡改）；若 KTX 编译层自身对中文列生成非法 SQL，归档复现样本并转 KTX 上游缺陷单，不在本条私改 KTX。 |

## 3. 核心流程（伪代码）

```text
// D1 — SQL Server 发布前两段名拦截
function validateSqlServerTableIdentity(connType, tableRef, knownSchemas):
  if connType not in ["sqlserver", "mssql"]: return ok()
  segments = splitQualifiedIdentifiers(tableRef)   // 兼容 [db].[dbo].[t]
  if segments.length == 2 && !knownSchemas.has(segments[0].toLowerCase()):
    return reject(
      code = "SQLSERVER_SCHEMA_SEGMENT_MISSING",
      hint = `SQL Server 物理表名 "${tableRef}" 疑似缺少 schema 段，请显式填写三段名（例如 ${segments[0]}.dbo.${segments[1]}）`
    )
  return ok()

// D3 — StarRocks lucy_read_source 方言提示
function enrichReadSourceMeta(connConfig, sourceMeta):
  if connConfig.rawType == "starrocks":
    nonAsciiCols = sourceMeta.columns.filter(c => /[^\x00-\x7F]|\s/.test(c.name))
    sourceMeta.dialect = "starrocks"
    sourceMeta.dialectHint = {
      engine: "starrocks",
      quoteChar: "`",
      nonAsciiColumns: nonAsciiCols.map(c => c.name),
      guidance: nonAsciiCols.length > 0
        ? "StarRocks 源含中文/特殊列名，引用时须使用反引号包裹；避免 MySQL 专有嵌套括号语法。"
        : "当前源为 StarRocks 方言，请使用 StarRocks 标准聚合与函数语法。"
    }
  return sourceMeta

// D2 & D4 — 上游方言错误归因（不篡改 SQL，不吞错）
function classifyUpstreamDialectError(connRawType, errMessage):
  if connRawType in ["sqlserver", "mssql"] && /Invalid object name '[^'.]+\.[^'.]+'/.test(errMessage):
    return { tag: "upstream_dialect_error:sqlserver_missing_schema", retryable: false, hint: "..." }
  if connRawType == "starrocks":
    if /Unexpected input '\('/i.test(errMessage):
      return { tag: "upstream_dialect_error:starrocks_unexpected_paren", retryable: true, hint: "..." }
    if /Getting analyzing error|mismatched input|extraneous input/i.test(errMessage):
      return { tag: "upstream_dialect_error:starrocks_identifier_quote", retryable: true, hint: "..." }
  return null
```

## 4. 验收标准（SC-01–SC-06）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | SQL Server 两段名发布拦截：在 SQL Server 连接下提交 `table: BIDM.dm_app_test_voucher_sum` 的语义变更，发布校验返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING` 与三段名建议；改为 `BIDM.dbo.dm_app_test_voucher_sum` 或 `[BIDM].[dbo].[dm_app_test_voucher_sum]` 后校验通过；标准两段 `dbo.dm_app_test_voucher_sum`（首段在 schema 白名单）放行。 | 单测＋集成测试 |
| **SC-02** | SQL Server 运行时错误归因：模拟上游返回 `Invalid object name 'BIODS.uss_instance_info'`，`lucy_query` 保持失败并在响应 `hint` 与审计 `detail` 给出 `sqlserver_missing_schema` 诊断。 | 单测 |
| **SC-03** | StarRocks 方言提示透出：StarRocks 源（底层映射 `mysql`）经 `lucy_read_source` 返回 `dialect: "starrocks"` 与 `dialectHint`，且准确列出中文列名；纯 MySQL 源不透出 StarRocks 提示。 | 单测 |
| **SC-04** | StarRocks 语法报错结构化指引：模拟 StarRocks 上游返回 `Unexpected input '('` 与中文列名词法报错，`lucy_query` 返回 `retryable: true` 与对应改写 `hint`，审计记 `upstream_dialect_error:*`。 | 单测＋集成测试 |
| **SC-05** | StarRocks 发布前反引号静态检查：StarRocks overlay 表达式存在未闭合反引号时，发布前校验拒绝并指明字段名。 | 单测 |
| **SC-06** | 全引擎零回归：既有 SQL Server（`REQ-0196`）、MySQL、Doris 语义发布与查数 vitest 全绿。 | 既有 vitest 回归 |

## 5. 夹具档位声明

- 最小充分档位：**`lean`**（本条涉及语义校验规则、元数据透出与错误分类，隔离 Docker `lean` 栈＋模拟/实机 SQL Server 与 StarRocks 错误样本即可完成全链路验收）。

## Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-11 初稿：承接生产工单 P2-1（SQL Server 缺 `dbo` 30 次）与 P2-2（StarRocks 中文列名与括号语法报错 63 次），定档 `v0.42.0`。 |
