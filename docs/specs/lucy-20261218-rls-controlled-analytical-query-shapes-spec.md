# RLS 受保护表分析型查询形态受控扩展 Spec（独立安全变更）

| 元数据 | 内容 |
|---|---|
| 文档名称 | RLS 受保护表分析型查询形态受控扩展 Spec（独立安全变更） |
| 文档类型 | Spec（安全边界变更） |
| 版本 | v1.2 |
| 本次优化计划版本 | v0.44.0（2026-12-18 委托人明确放弃 `v0.43.1` 临时放开 `expr` 的短期方案，选择在 `v0.44.0` 走独立安全边界长期方案；同日委托人明确目标为“在力所能及范围内接近 100% 能力对齐”，并指定核心引擎为 RDS、Hive、Doris、StarRocks；同日按对抗性评审修订至 v0.3-draft、按第二轮复核（R2-01–R2-03 + Q1–Q8）修订至 v0.4-draft、按第三轮审核修订至 v0.5-draft；同日按第四轮代码实证对抗性评审清零 6 P0 + 5 P1 + 3 P2 修订至 v0.6-draft；2026-12-19 委托人正式确权推进至 S2｜v1.0；同日按 MJ 环境基线（坚果云 WIP `202608-MJ-用户平台/环境基线/README.md` v0.4）回填部署形态 A、Doris 2.0.14 实测、`CAST` 非法值语义、禁词与多列／`GROUP_CONCAT` 取舍，重新确权至 S2｜v1.1；2026-12-20 完成隔离 Docker lean 五方言 UAT 实跑（三模式 109 断言全 PASS）与 Phase 0A–0D 实证，按 UAT 将 Hive `APPROX_COUNT_DISTINCT` 回填为 fail-closed 并冻结 `DATE_TRUNC` 规范形，推进至 S5｜v1.2） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent（v0.1–v0.2、v0.6 代码实证对抗修订）；MiniMax Code Agent（v0.3–v0.5 评审修订） |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0137 需求正文](../backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md)；[Spec 99 行级策略](../../webui/docs/99-access-control-p1-row-policy-spec.md)；[ADR 上游强制谓词契约](../access-control/adr-upstream-forced-predicate.md)；[KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)；[REQ-0273 行策略 SQL 条件 Spec](lucy-20261215-row-policy-sql-conditions-spec.md)；[REQ-0278 行受限源只读元数据主路径 Spec](lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)；[UAT-SUITE-ROW-POLICY](../qa/uat/suites/row-policy-finance-scenario/suite.md) |
| 适用范围 | MCP Proxy 行权限查询形态校验层（`webui/server/proxy/row-policy.ts`、`acl.ts`、`inquiry-feedback.ts`、`mcp-proxy.ts`、`field-exposure.ts`、`scoped-read-source-projection.ts`）、Hive 分流行权限与编译证明层（`webui/server/hive/row-policy.ts`、`ast-check.ts`、`compile-bridge.ts`、`proxy-hook.ts`）、`lucy_query` / `lucy_explain_query`（及 `REQ-0252` 去代号后的规范工具名 `data_query_run` / `data_query_explain`）、RDS（MySQL/PostgreSQL）／Hive／Doris／StarRocks 四类引擎方言对齐与安全对抗验收体系 |
| 输出位置 | `docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜v1.2（功能合同已收口，UAT 判定 **PASS WITH FINDINGS**；2026-12-20 隔离 Docker `lean` 五方言栈纯 MCP 实跑 legacy 10/10、partial 9/9、enabled 90/90 全 PASS、0 FAIL、0 BLOCKED，并完成 Phase 0A–0D 实证；UAT 暴露的 Hive 出口 `expr` 默源、`DATE_TRUNC` 参数顺序与 Hive `APPROX_COUNT_DISTINCT` 矩阵三处缺陷已在同一分支修复并复验，见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)与[S5 收口记录](../reviews/2026-12-20-req0137-s5-closure-record.md)；4 把 Kill-Switch 与 4 把 Phase 0 标志默认仍为 `false`；保留 Finding F-01–F-07 待评审裁定；≠ 可上线） |
| 关联需求 | [REQ-0137](../backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v1.2） |
| 关联合同 | [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md)（已随 PR #160 同步 §5/§6） · [ADR §4.1/§5.1](../access-control/adr-upstream-forced-predicate.md)（已随 PR #160 同步） · [REQ-0278](lucy-20261216-row-policy-scoped-metadata-main-path-spec.md)（已随 PR #160 同步） · [REQ-0284](lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（统一错误信封） · [REQ-030-113](lucy-20261214-query-argument-normalization-spec.md)（单来源参数规范化） |
| 测试台 | 已登记专项套件 [`UAT-SUITE-RLS-ANALYTICAL-SHAPES`](../qa/uat/suites/rls-analytical-shapes/suite.md)（`RAS-R0` + `RAS-01`–`RAS-16`，`lean`，`mip linked`，2026-12-20 判定 **PASS WITH FINDINGS**，见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)），并已同步 `UAT-SUITE-ROW-POLICY`（`UAT-ROW-04/05`）；2026-12-20 获委托人授权后完成 Docker 验证 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在坚持默认 fail-closed 与 0 跨行／0 跨表／0 隐藏列泄露的前提下，围绕 `lucy_query` / `lucy_explain_query` 实际工具面与 RDS（MySQL/PostgreSQL）、Hive、Doris、StarRocks 四类主力引擎，让受行权限保护（`FinalRows ≠ TRUE`）用户可执行 §3 白名单内的分析形态：① 经严格白名单 AST 与可见列校验的受控 `measures[].expr`（基础聚合、近似去重聚合、聚合内受控 `CASE WHEN`/`IF` 条件聚合、安全四则比率及四引擎高频只读日期/字符串/数值/类型转换纯函数）；② 外层强制 `AND` 隔离已证明前提下的受控结构化 `OR/AND` 过滤树，以及受控字符串 `filters` 经 AST 解析归一化为受控过滤树（Proxy 侧单一序列化器编译为括号化 SQL 字符串，绝不透传用户原始字符串）；③ 语义层显式声明的多表关联（模式 A：单受保护事实表 × 至多 2 张无行限维度表 `LEFT/INNER JOIN`；模式 B：至多 2 张受保护表语义层显式 `INNER JOIN`，双重注入各自 canonical `FinalRows`）；④ 所有出站字面量经 §3.0 统一方言安全序列化器编码，覆盖 KTX 出口与 Hive 分流出口。同时提供分能力 Kill-Switch（默认关闭）。能力覆盖口径只以 §6 SC-01–SC-16 与既有行权限套件回归为准，不另设百分比承诺。
- 本条出口：Phase 0A（外层括号化与真实 wire 形态）＋ Phase 0B（字面量转义矩阵）＋ Phase 0C（语义 join 类型/方向/双源 canonical 前缀）＋ Phase 0D（Hive 出口能力核对）四项实证通过 + SC-01–SC-16（含全量越权对抗矩阵与拒绝码优先级）＋ `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 与 `UAT-SUITE-ROW-POLICY` 回归全绿（v1.1 及以前为设计期起草；v1.2 已实跑完成，见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)）。
- 不在本条出口：放开任意 raw SQL（`query`/`sql`）、过滤树内 `expr`/`sql` 键、子查询（`subquery`/`subqueries`）、`HAVING`（除 `REQ-0285` §3.1.2 双条件成立时的受控 `having` 外，本 Spec 不放行，见 §3.5.3 第 2 行）、自定义 `FROM`、窗口函数（`OVER`/`PARTITION BY`）、受保护源自连接、未在语义层声明的临时 `JOIN`、超过 2 张受保护表的联合查询、修改下游 KTX 源码或依赖数据库原生 RLS。
- 上线关系：本条收口不表示可上线。安全 Owner 评审签字与 S3 开发授权已于 2026-12-20 补录（[S3 开发授权记录](../reviews/2026-12-20-req0137-s3-development-authorization.md) · [Security Owner 签字记录](../reviews/2026-12-20-req0137-security-owner-signoff-record.md)），此前已随 PR #160（`c4cca01f`）合入的运行代码与后续改动以该授权为追溯依据；四组 Kill-Switch 默认 `false`。

> 安全 Owner 独立评审签字与 S3 开发授权属**开工前置／发布门禁**，不是本功能合同的验收出口；它们证明流程授权，不能替代上面四项实证与 SC 断言。

## 夹具档与 MIP 分级

- **夹具档**：`lean`（本机隔离 Docker compose 演示栈＋合成 KTX／Hive 语义源＋四引擎代表性连接；小批量专属夹具自建、跑后清理；收尾 `docker compose down` 保留命名卷，不加 `-v`）。按最低充分档选型，不抬到 `scale`／`target-3m`／`target-10k`；若某用例确需规模前置，须在跑次写明档位与复用策略，禁止用 lean 结果回填规模 PASS。选型口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。
- **MIP 分级**：本变更触及共享代理文件与权限热路径（`row-policy.ts`／`acl.ts`／`mcp-proxy.ts`／`hive/row-policy.ts`）属于**核心链路调整**。开工与合入前按实际 diff 复核；局部新增分支按 [`DEVELOPMENT.md`「同文件的局部分支」](../governance/DEVELOPMENT.md#mip-分级验收) 登记命中／未命中／拒绝／合法恢复对照；涉及权限热路径、全局响应提交或跨请求放大时，用 `mip linked` 关联 `UAT-MIP` 实测。局部对照、PR 或 nightly 均不替代完整版本 MIP。

## 1. 背景与问题

`v0.43.0` 已通过 `REQ-0273`（行策略规则侧 SQL 条件）、`REQ-0278`（受限源 `lucy_read_source` / `lucy_freshness` 受控元数据投影）与 `REQ-0282`（已授权物理表名别名解析）打通了行受限用户的**配置与元数据发现主路径**。

核对 `webui/server/proxy/mcp-proxy.ts::semanticQueryInputProperties`，`lucy_query` 本身对无行权限用户的完整分析能力由 `measures`（已声明指标或 `{ expr, name }`）、`dimensions`（含 `granularity`）、`filters`（结构化条件、逻辑树或字符串条件）、`segments`、`orderBy`、`limit` 以及基于语义层声明 `joins`（`webui/server/model.ts::Join`：`{ to, on, relationship, alias?, source? }`，**无 join 类型字段**）的隐式多表关联构成。

现行 `webui/server/proxy/row-policy.ts::validateProtectedLucyQueryArgs` 与 `acl.ts` 对受保护源执行一刀切拦截，造成四类高频能力落差：

1. **临时聚合、条件统计与比率受阻（`BY-04`）**：`measures[].expr` 一律返回 `measures_expr_forbidden_on_scoped`，行受限用户无法使用 `COUNT(DISTINCT)`、`CASE WHEN` / `IF` 条件聚合、四则比率以及 RDS/Hive/Doris/StarRocks 常用只读标量函数。
2. **复合过滤树受阻（`BY-02`）**：结构化过滤树中的 `or` / `and` 键一律触发 `row_policy_query_shape_forbidden`。
3. **合法字符串 `filters` 受阻**：无行权限 Agent 常用的简洁字符串筛选（如 `orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')`）一律触发 `filters_string_forbidden_on_scoped`。
4. **语义层多表关联受阻（`BY-12`）**：受保护事实表关联无行限公共维度表，或两张受保护表通过语义层已声明 `joins` 联合分析，均因 `protectedSources.length > 1` 或 `joins` 键被拒绝。

**安全约束前提**：根据 [KTX 强制谓词实证](../access-control/evidence-ktx-forced-filters.md)，当前内置 `@kaelio/ktx@0.16.0` 会丢弃未知键 `forced_filters`，真实的行权限防线由 **Lucy Proxy 编译并前置到 `filters[]` 的括号化强制谓词字符串 + 受保护源 shape gate** 共同构成；同时 RDS（MySQL 无原生 RLS）、Hive、Doris、StarRocks 四引擎底层行权限机制异构且不可依赖单一数据库原生 RLS。**既有链路另有三项必须在本次一并闭合的机制事实**：

- `mcp-proxy.ts::normalizeLucyFilterForUpstream` 会把结构化过滤叶子拼成 SQL 字符串，现行 `sqlLiteral` / `sqlLikeLiteral` 只做单引号双写、不处理反斜杠与方言差异；MySQL/Hive/Doris/StarRocks 字符串字面量认 `\` 转义，用户可控的过滤值存在注入面。因此必须建立 §3.0 统一字面量序列化契约。
- 上游 `filterRef` schema（`required: ["field"]`）与 `invalidFilterFieldReason` 当前不接受 `{ and: [...] }` / `{ or: [...] }` 树形对象；仅靠在 `row-policy.ts` 放行键名不会让树形条件到达上游。因此必须同步修订 schema、输入校验、上游归一化与序列化编译层（§3.2.1）。
- Hive 分流出口（`webui/server/hive/row-policy.ts`）拥有独立的绑定、过滤器编译（仅 `eq/gte/lte`，且对字符串 filter 二次拒绝 `hive_filter_string_forbidden`）、强制谓词构造与 `ast-check.ts` 谓词证明；仅在 shape gate 复用 `validateProtectedLucyQueryArgs` 不足以让 Hive 获得同等能力，必须列为专项（§3.4.3）。

因此，要在不改 KTX、跨四引擎一致的前提下逼近 100% 分析能力，必须在 Proxy 层构建**严格白名单 AST 解析 + 权威可见列绑定 + 方言安全字面量序列化 + 外层强制 `AND` 括号隔离 + 双源 canonical 谓词注入 + 双出口（KTX/Hive）一致校验**的多重防线。

## 2. 安全边界与不可变不变量（Security Invariants）

本 Spec 对既有行权限防线做“精确白名单最大化扩展”，以下七条安全不变量在任何配置与引擎下均**不可违背**：

| 编号 | 不变量名称 | 硬性约束 |
|---|---|---|
| **INV-01** | 行集上界不变量 | 任意放行查询返回或参与聚合的每一张受保护源行集，必须严格为各自 `FinalRows`（`EffectiveRowGrant AND AgentConstraints`）的子集，不可被用户 `OR`、括号、字符串 `filters`、`JOIN`、`expr` 或别名放宽。 |
| **INV-02** | 列级可见性不变量 | `measures[].expr`、结构化/字符串过滤条件与语义 `JOIN` 键中引用的每一个列，必须先通过当前身份对该源的**可见非隐藏列集合**（权威来源见 §3.1.2）校验；禁止引用任何 `hidden` 列或未授权列，且错误响应（含 `lucy_explain_query`）不得泄露隐藏列是否存在。 |
| **INV-03** | 严格 Fail-Closed | 任何语法解析失败、未在白名单内的函数/关键字/操作符、超深度/超长度表达式、未证明外层 `AND` 隔离的过滤树、未证明 join 形态、或未在语义层声明的 `JOIN`，均在 Proxy 层零下游转发直接拒绝。 |
| **INV-04** | 强制谓词不可旁路与不可伪造 | 维持剥离客户端伪造的 `forced_filters` / `forcedFilters`；`raw_query_forbidden`（`query`/`sql`）、过滤树内 `expr`/`sql`/`not` 键、子查询、`HAVING`（例外见 §3.5.3 第 2 行：`REQ-0285` 受控 `having` 双条件成立时交由 `REQ-0285` §3.1 校验后放行，本 Spec 不放开）、自定义 `FROM` 与窗口函数 `OVER` 继续永久禁止；强制谓词与用户条件之间不得被优先级展平（§3.2.1）。 |
| **INV-05** | 审计与脱敏一致性 | 审计日志记录校验结果、引擎方言与形态标签（`shape_mode`，枚举见 §3.5.5）；拒绝响应遵循 `REQ-0252` / `REQ-0284` 统一脱敏 JSON 错误信封，严禁回显策略字面值、隐藏列名或内部路径。 |
| **INV-06** | 字面量序列化不变量 | 所有由 Proxy 生成并送入上游 SQL 引擎的字面量（强制谓词值、结构化过滤值、归一化字符串过滤值、`expr` 内字面量）必须经 §3.0 唯一方言安全序列化器编码；禁止散落实现（如裸 `replaceAll("'", "''")`）与任何形式的原始字符串透传/拼接。 |
| **INV-07** | 源枚举与可见性权威闭环不变量 | 一次查询涉及的全部源必须由 AST/绑定结果（而非仅文本扫描）枚举并逐一完成 capability → `FinalRows` → 强制谓词注入或合法多表模式判定；可见列与已声明 measure 集合只取自本地权威语义层与 field-exposure 快照，不得取自请求参数或上游载荷；权威不可得时 fail-closed。 |

## 3. 功能合同：四引擎近全量受控分析形态白名单

### 3.0 字面量安全序列化契约（跨能力共用，新增）

**唯一序列化入口**：新增零依赖模块 `webui/server/proxy/scoped-sql-literal.ts`（名称可随实现约定调整，但全仓只允许该处产出 SQL 字面量与过滤字符串），至少提供：

- `sqlLiteralForDialect(value, dialect)`：`dialect ∈ { "mysql" | "postgres" | "hive" | "doris" | "starrocks" }`；数值/布尔按白名单规范化输出；字符串必须按**该引擎**规则转义（见 §3.4.1 例外表与 Phase 0B 证据）；
- `compileFilterTreeToSql(tree, dialect)`：把已通过校验的规范化过滤树编译为**每个顶层元素与每个逻辑组都独立括号包裹**的 SQL 字符串（§3.2.1）；
- `compileForcedFiltersToUpstreamFilterExprs`（迁移自 `row-policy.ts`）：强制谓词与用户过滤共用同一序列化器。

**输入侧字面量限制（先拒绝、后证明）**：

1. 用户可控字面量（结构化 `filters` 的 `value`/`values`、字符串 `filters` 解析出的字面量、`measures[].expr` 内的字符串字面量）**一律禁止包含**：反斜杠 `\`、NUL 与控制字符（U+0000–U+001F、U+007F）、未配对引号；违反一律 fail-closed（§3.5.3 对应拒绝码）。
2. 单引号转义统一采用 SQL 标准双写：外置 `'` 写成 `''`；但仅当 Phase 0B 已对目标方言实证 `''` 可正确转义（RDS-PG/RDS-MySQL/Doris/StarRocks 预期通过；Hive 若实证不支持，则 Hive 方言下含单引号的用户字面量必须拒绝而非拼接）。
3. `LIKE` 类操作通配符语义区分如下：`op = "like"`（含字符串 `LIKE '...'`）中的 `%`/`_` 视为用户显式通配符，原样经 `sqlLiteralForDialect` 编码（不得生成 `ESCAPE` 子句）；`op ∈ { "contains", "starts_with", "ends_with" }` 属于子串匹配，由于输入已禁止 `\`，若字面量值本身包含 `%` 或 `_`，在未引入 `ESCAPE` 子句前一律按 §3.5.3 第 5 行 `filters_literal_unsafe_on_scoped` 拒绝（防止字面量被意外放大为通配符），其余字面量经 `sqlLiteralForDialect` 编码后按前后缀拼接 `%`；`=`/`!=` 与 `NULL` 比较统一拒绝（须改用 `is_null`/`is_not_null`）。
4. 强制谓词值（行策略配置值）同样走 `sqlLiteralForDialect`；若配置值含受禁字符，一律按 §3.5.3 第 11 行 `row_policy_forced_filters_empty` fail-closed 拒绝（强制谓词值不可编码即视为强制谓词为空；不得弱化或跳过编码）。
5. 禁止任何路径把用户原始字符串直接作为上游 `filters[]` 条目；所有 `filters[]` 条目必须是 `compileFilterTreeToSql` 或 `compileForcedFiltersToUpstreamFilterExprs` 的产物；仓库内既有三处 `sqlLiteral`（`webui/server/proxy/row-policy.ts:1044`、`webui/server/proxy/mcp-proxy.ts:2480`、`webui/server/hive/row-policy.ts:465`）必须全部统一收敛/委托到本模块。

### 3.1 受控 `measures[].expr`（四引擎白名单 AST 解析与列绑定）

当 `measures[]` 包含对象项且提供 `expr` 时，交由独立零外部依赖的确定性解析器 `parseAndValidateScopedMeasureExpr` 校验（严禁用正则黑名单替代 AST 解析）。整条 `expr` 必须作为**单一完整表达式语法**一次性解析（禁止先做子串检查再分段校验）。

> **单源参数推断防污染约束（`inferSingleSourceQueryArgs`）**：`mcp-proxy.ts:9420–9444` 在 `aclCheck` 之前执行的 `inferSingleSourceQueryArgs` 内部 `qualifySqlExpr` 仅维护 37 个硬编码 `SQL_WORDS`，若对 `measures[].expr` 做正则加前缀，会把 `NULLIF`/`IF`/`NVL`/`DECIMAL`/`DATE_TRUNC` 等合法白名单函数和类型名破坏为 `source.NULLIF(...)`。因此，`inferSingleSourceQueryArgs` **禁止再对 `measures[].expr` 使用正则 `qualifySqlExpr` 预处理**；单源裸列名的源前缀限定统一交由 `parseAndValidateScopedMeasureExpr` 在 AST 列绑定阶段完成（并对 `all` 与 `scoped` 身份的 `measures[].expr` 保持一致的 AST 限定语义）。

#### 3.1.1 允许的语法与函数白名单（覆盖 RDS / Hive / Doris / StarRocks）

1. **聚合函数白名单（大小写不敏感；顶层必须含聚合）**：
   - 标准聚合：`SUM(x)`、`COUNT(*)`、`COUNT(x)`、`COUNT(DISTINCT x)`、`AVG(x)`、`MIN(x)`、`MAX(x)`。
   - OLAP 近似去重聚合（仅限 §3.4.1 方言矩阵标注支持的引擎）：`APPROX_COUNT_DISTINCT(x)`、`NDV(x)`。
   - **v1.2 回填（2026-12-20 UAT）**：HS2 4.0 上 `APPROX_COUNT_DISTINCT` 编译可通过但上游执行失败（`hive_jdbc_internal`，`upstreamMayHaveExecuted=true`），按 fail-closed 将 §3.4.1 矩阵 Hive 单元格回填为「不支持」；按矩阵当前状态，五方言对 `APPROX_COUNT_DISTINCT`／`NDV` 全部返回 `measures_expr_function_unsupported_on_dialect`。
   - **v0.44.0 仅允许单列 `COUNT(DISTINCT x)`**：Doris 2.0.14 虽经 MJ 基线（2026-12-18）实测支持多列 `COUNT(DISTINCT a, b)`，但多列去重会扩大聚合表达式面与方言差异，本版不纳入白名单；`GROUP_CONCAT` 同样不纳入 v0.44.0 白名单。两者均返回 `measures_expr_function_unsupported_on_dialect` 或按未证明拒绝。
   - **顶层聚合封闭规则**：每条 `measures[].expr` 必须包含**至少一个**白名单聚合函数；聚合函数之外仅允许对聚合结果与数值/空值字面量做安全算术、圆括号及安全空值/数值纯函数（如 `SUM(profit) / NULLIF(SUM(sales), 0)`、`ROUND(AVG(x), 2)`），严禁纯标量非聚合表达式（如 `orders.amount + 1`）或聚合外部直接引用裸未聚合列（违者返回 `measures_expr_unsafe_on_scoped`）。
2. **受控条件聚合（仅允许位于白名单聚合函数内部）**：
   - `CASE WHEN <cond> THEN <val> [WHEN ...] [ELSE <val>] END`；
   - `IF(<cond>, <then_val>, <else_val>)`（仅限方言矩阵标注支持的引擎：RDS-MySQL/Hive/Doris/StarRocks；RDS-PG 必须返回 `measures_expr_function_unsupported_on_dialect` 或改用 `CASE WHEN`）；
   - `<cond>` 仅允许可见非隐藏列、安全标量函数与字面量之间的比较（`=`、`!=`、`<>`、`>`、`>=`、`<`、`<=`、`IN (<literal_list>)`、`NOT IN (<literal_list>)`、`IS NULL`、`IS NOT NULL`、`LIKE <string_literal>`），以及有限 `AND` / `OR` / `NOT` 与括号组合；`IN` 列表 ≤ 32 个字面量、禁止空列表与 `NULL` 元素；
   - `<val>` 仅允许可见非隐藏列、安全标量表达式或字面量，禁止在条件内嵌套聚合或子查询；`CASE` 嵌套深度计入总 AST 深度。
3. **算术、比率与四引擎只读纯函数候选白名单**（**本清单是候选集，不是默认放行集**；逐项方言支持只以 §3.4.1 A/B 矩阵为准——A 组为五方言默认支持，B 组为方言差异/不支持/待 Phase 0 实证；凡 B 组未回填「支持（已实证）」的格，一律按未证明处理并返回 `invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect`，实现侧不得默认 `true`）：
   - 算术运算符：`+`、`-`、`*`、`/`、一元 `-` 与圆括号 `(...)`（支持聚合外比率如 `SUM(profit) / NULLIF(SUM(sales), 0)` 及聚合内列算术如 `SUM(price * quantity)`）；禁止 `%`、`||`、位运算与赋值类操作符；
   - 空值与数值纯函数：`NULLIF`、`COALESCE`、`IFNULL`、`NVL`、`ABS`、`ROUND`、`CEIL`、`CEILING`、`FLOOR`、`GREATEST`、`LEAST`（参数个数：`GREATEST`/`LEAST`/`COALESCE` 2–8 个；`ROUND` 第二参数须为 −6..6 整数字面量；`NULLIF`/`IFNULL`/`NVL` 恰 2 个）；
   - 受控类型转换：`CAST(x AS <safe_type>)`，`<safe_type>` 仅限标量数据类型候选集，且受边界与 §3.4.1 方言矩阵双重约束：`DECIMAL[(p[,s])]`（`1≤p≤38`、`0≤s≤p`）与 `DATE` 属 A 组五方言默认支持；`INT`/`INTEGER`/`BIGINT`/`SIGNED`/`FLOAT`/`DOUBLE`/`VARCHAR[(n)]`（`1≤n≤255`）/`CHAR[(n)]`（`1≤n≤255`）/`STRING`/`DATETIME`/`TIMESTAMP` 均入 §3.4.1 B 组逐引擎判定（例如 RDS-MySQL 不支持 `CAST AS INT/INTEGER/BIGINT/VARCHAR/TIMESTAMP`，须用 `SIGNED`/`CHAR`/`DATETIME`；RDS-PG 不支持 `CAST AS DOUBLE`/`STRING`/`DATETIME`）；禁止 `::` 转换语法；**CAST 非法值语义**：Doris 2.0.14 对非法输入返回 `NULL` 而非报错（MJ 基线 2026-12-18 实测），因此受控 `expr` 内 `CAST` 的输入仅允许可见列或已通过白名单的安全表达式，**禁止直接包裹用户可控字符串字面量**（如 `CAST('abc' AS INT)`），否则静默 `NULL` 会污染聚合结果；验收须断言非法输入不产生静默 `NULL` 聚合；
   - 确定性只读日期函数（**候选，逐引擎以 §3.4.1 B 组为准**）：`DATE_TRUNC`、`DATE_FORMAT`、`TO_DATE`、`DATE`、`YEAR`、`MONTH`、`DAY`、`QUARTER`、`WEEK`、`DATEDIFF`、`DATE_DIFF`；**参数顺序与语义按方言矩阵逐引擎冻结**（`DATEDIFF` 与 `DATE_DIFF` 在 MySQL/Hive/Doris/StarRocks 的参数顺序与单位含义不同，不得跨引擎假定同一语义；RDS-PG 既无 `DATEDIFF` 也无 `DATE_DIFF`，两者在 RDS-PG 一律返回方言不支持码，见 §3.4.1 第 B 组）；
   - 确定性只读字符串函数（不含正则防 ReDoS；参数个数：`LOWER`/`UPPER`/`TRIM`/`LTRIM`/`RTRIM`/`LENGTH`/`CHAR_LENGTH` 各 1 参（`TRIM` 亦允许 1–2 参形态）、`SUBSTR`/`SUBSTRING` 2–3 参且起始位置 ≥1、`LEFT`/`RIGHT` 各 2 参、`CONCAT`/`CONCAT_WS` 2–16 参）：`LOWER`、`UPPER`、`TRIM`、`LTRIM`、`RTRIM`、`LENGTH`、`SUBSTR`、`SUBSTRING`、`LEFT`、`RIGHT`、`CONCAT`、`CONCAT_WS` 属 A 组；`CHAR_LENGTH` 入 B 组逐引擎判定（Hive 2.2.0+ 才提供，未实证前按方言不支持码拒绝）。
4. **标识符解析与可见列绑定（INV-02）**：
   - 支持无引号、反引号 `col`（MySQL/Hive/Doris/StarRocks）及双引号 `"col"`（RDS-PG；其他方言按 §3.4.1 矩阵处理，见 3.1.1 第 5 项）；引号内标识符不得含未转义引号、点号以外的特殊字符，长度 ≤ 128 字符；
   - 所有列引用（`col` 或 `source.col`，单源由 AST 列绑定自动补全主源前缀，多源必须显式 `source.col`）须全部命中目标源的**已授权可见非隐藏列集合**（§3.1.2）；
   - **已声明 measure 引用边界**：在 `measures[].expr` 内引用 `declaredVisibleMeasures` 须经 Phase 0A/0B 实证确认 KTX/Hive 编译器支持语义 measure 展开；**未获实证前 `v0.44.0` 默认仅允许引用可见非隐藏列**（引用 measure 名视为未知列拒绝）；若实证通过并开放，须遵守「可见列名优先于 measure 名、同名冲突时 fail-closed 拒绝、且仅允许出现在聚合外层（防双重聚合）」消歧规则；
   - 命中隐藏列与未知列必须返回**同一拒绝码与同一脱敏文案**，不得泄露隐藏列是否存在。
5. **词法与字面量规则**：
   - 空白仅允许 ASCII 空格/Tab/CR/LF；Unicode 空白、NBSP、零宽字符一律按非法字符拒绝；
   - 字符串字面量只允许单引号包裹；禁止双引号字符串、禁止 `E'...'` / `N'...'` / `X'...'` / `B'...'` / `$tag$...$tag$` 前缀或美元引号；字面量内容禁止 `\`、控制字符（§3.0）；单引号双写是否允许按 §3.0 第 2 条；
   - 数值字面量：允许无符号整数/小数/科学计数法但总长度 ≤ 32 字符、有效位数 ≤ 18（超限拒绝）；禁止十六进制 `0x...`、`NaN`/`Infinity` 标识符；一元负号仅允许紧跟字面量或括号；
   - 注释/多语句检测仅作用于字面量之外的 token 流：`--`、`#`、`/*`、`*/`、`;` 在引号内按普通字符处理，在引号外一律拒绝；
   - 标识符大小写归一按方言矩阵：无引号标识符按引擎**匹配不敏感**语义与权威可见列集合比对（RDS-PG 折小写后精确匹配；RDS-MySQL/Hive/Doris/StarRocks 列名匹配大小写不敏感，不得假定引擎保留原样）；引号内标识符按引擎大小写敏感性精确匹配；不得因大小写/引号差异漏检隐藏列。
6. **硬性禁止项与复杂度上限**：
   - 关键字黑名单（引号外、大小写不敏感）：`SELECT`、`FROM`、`WHERE`、`JOIN`、`UNION`、`INTERSECT`、`EXCEPT`、`WITH`、`HAVING`、`GROUP`、`ORDER`、`LIMIT`、`OFFSET`、`OVER`、`PARTITION`、`WINDOW`、`INTO`、`EXEC`、`CALL`、`SET`、`DROP`、`ALTER`、`DELETE`、`UPDATE`、`INSERT`、`LATERAL`、`EXPLODE`、`FILTER`、`WITHIN`、`ROLLUP`、`CUBE`、`GROUPING`、`SETS`、`TABLESAMPLE`、`UNNEST`、`QUALIFY`、`ESCAPE`、`ILIKE`、`TRY_CAST`、`PIVOT`、`ARRAY_AGG`、`STRUCT`、`VARIANT`；`DISTINCT` 仅允许 `COUNT(DISTINCT x)` 形式，其余拒绝；
   - 禁止系统/IO/延时/正则函数（如 `SLEEP`、`BENCHMARK`、`LOAD_FILE`、`CURRENT_USER`、`VERSION`、`DATABASE`、`REGEXP*` 等）及任何未在白名单中的函数名；禁止聚合内嵌套聚合（如 `SUM(MAX(x))`）；
   - 复杂度上限：单条 `expr` ≤ 512 字符、AST 最大嵌套深度 ≤ 8（含 `CASE`/括号）、token 总数 ≤ 128、括号嵌套深度 ≤ 16、单次查询含 `expr` 的 `measures` 数量 ≤ 10。

#### 3.1.2 权威可见列与声明 measure 来源（新增）

- `visibleNonHiddenColumnsBySource` 的权威集合 = 本地托管语义层（overlay 覆盖 schema 顺序，`webui/server/semantic-layer.ts` / `semantic-assets.ts` 同源解析）中该源的列定义 **减去** 当前身份 field-exposure 快照（`webui/server/proxy/field-exposure.ts`）在 `trimmed` 模式（`ExposureMode = "trimmed"`，见 `field-exposure.ts:61`）下 `excluded` 集合中的列；exposure 解析不可用（`FIELD_EXPOSURE_UNAVAILABLE`，见 `field-exposure.ts:24`）或计算失败时一律返回 `field_exposure_unavailable` fail-closed（`inquiry-feedback.ts:260` 既有映射为 `governance`，本 Spec 不改其分类）。
- `declaredVisibleMeasures` 只接受本地权威语义层中该源已声明的 measure，且其定义（`sql`/`expr`）必须经隐藏列引用检查（复用/抽取 `scoped-read-source-projection.ts` 的隐藏列名检测逻辑）通过；**定义引用隐藏列的 measure 不可被 `expr` 引用，也不可出现在 `lucy_read_source` 可见度量中**。
- 拒绝响应不得区分「未知列」与「隐藏列」；`lucy_explain_query` 对两类输入必须返回同一结果，禁止作为隐藏列探针（§3.5.1）。

---

### 3.2 受控括号化 `OR / AND` 过滤树与受控字符串 `filters` 归一化

#### 3.2.1 前置实证门禁与真实 wire 形态（Phase 0A — 不可跳过）

**编译落点（v0.3 钉死）**：用户 `filters`（结构化叶子、`and`/`or` 树、字符串）经 `parseAndNormalizeScopedFilterString / normalizeScopedFilterTree` 归一化为 CanonicalFilterTree 后，由 §3.0 的 `compileFilterTreeToSql(tree, dialect)` 编译为**括号化 SQL 字符串**；最终出站到 KTX 的形状为：

```text
args.filters = [ ...forcedExprStrings, ...compiledUserFilterStrings ]
```

其中每个元素都必须以其自身最外层括号包裹（如 `((orders.region = 'East') AND ((orders.channel = 'A') OR (orders.channel = 'B')))`）；强制谓词由 `compileForcedFiltersToUpstreamFilterExprs` 产出，用户条目由 `compileFilterTreeToSql` 产出。**不得**依赖把对象树原样交给 KTX；**不得**把用户原始字符串透传给上游。

Phase 0A 必须在隔离环境对 **RDS-MySQL、RDS-PG、Hive、Doris、StarRocks** 实测并留存底层 SQL 文本证据：

1. `filters: [forcedExprString, compiledUserTreeString]`（含嵌套 `or` 内嵌 `and`、以及 `or` 树与另一条用户条件并列）生成 SQL 严格满足 `WHERE (<FinalRows_Forced_Predicate>) AND (<User_Filter_Tree>)`，且 `filters[]` 条目顺序不被上游重排、条目不被去括号或展平（若上游把 `filters[]` 以无括号 `AND` 连接，则编译层必须保证每个元素本身已括号包裹并断言输出文本）。
2. `filters: [compiledStringForSingleOrGroup]` 的优先级正确；`BETWEEN` 展开生成的 `(field >= a AND field <= b)` 作为 `OR` 的一个臂时括号不丢失。
3. 若实证发现 KTX 对 `filters[]` 存在展平、丢失外层括号、重排或对字符串条目再做拆分，则 `OR` 过滤树与含 `OR` 的字符串 `filters` **自动保持 fail-closed**（仅允许纯顶层 `AND` 扁平化归一化，不阻断 §3.1 与 §3.3）。
4. 同步记录 Phase 0A 证据文件路径、提交号与 `@kaelio/ktx` 版本；**KTX 版本变更 CI 门禁**：一旦 `@kaelio/ktx` 版本与已证明版本不一致，相关 `phase0BracketProven` 必须视为未证明并 fail-closed（或强制重跑 Phase 0），禁止无声沿用旧证明。

#### 3.2.2 结构化 `OR / AND` 过滤树白名单（CanonicalFilterTree）

- **入站顺序与兼容入口闭环**：
  1. **`where` 别名提前归一**：在 `validateLucyToolArgs` 之后、`aclCheck` 之前，若请求携带 `where` 且未同时携带 `filters`，统一归一为 `filters`（同时携带两者时按既有冲突校验拒绝），确保 `where` 绝不绕过 `validateProtectedLucyQueryArgs`；
  2. **`validateLucyToolArgs` 与无行权限路径一致**：放宽 `invalidFilterFieldReason` 以接受合法 `{ and: [...] }` / `{ or: [...] }` 结构化树（`required: ["field"]` 仅对叶子生效），并同步扩展 `mcp-proxy.ts::LucyFilterOp` 与 `normalizeLucyFilterOp` 支持 `not_in`（含 `not in`/`nin` 等既定别名）；无行权限路径（`row_access: all`）收到 `{ and/or }` 树时同样经 `compileFilterTreeToSql` 编译为括号化 SQL 字符串出站，不向 KTX 透传对象树；受保护路径在 `LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED = false` 时仍由 `aclCheck` 返回与 `v0.43.0` 逐字节一致的 `row_policy_query_shape_forbidden`；
  3. **`isScopeIntersectionEmpty` / `hiveScopeContradiction` 行为约定**：交集为空判定在归一化为 `CanonicalFilterTree` 之后运行，仅对顶层隐式 `AND` 链中的确定性 `=` / `in` 叶子（含单臂 `and` 展开）做交集短路检查；对 `or` 子树与 `not_in` 保持保守（不误判为空），由外层强制 `AND` 谓词在数据库执行层保证 0 越权行，确保等价的扁平结构化写法、纯 `AND` 树与纯 `AND` 字符串过滤短路行为一致。
- 输入形态：`filters` 可为单个对象/字符串、对象数组/字符串数组或混合数组；每一项独立归一化后并入顶层隐式 `AND`。字符串项按 §3.2.3 归一化；对象项必须为以下之一：
  - 结构化叶子：`{ field, op, value? , values? }`（`field` 必填非空字符串）；允许的 `op` 规范集为：`=`、`!=`、`>`、`>=`、`<`、`<=`、`in`、`not_in`、`contains`、`like`、`starts_with`、`ends_with`、`is_null`、`is_not_null`；现有别名（`eq`/`lt`/`gte` 等 `normalizeLucyFilterOp` 支持的写法）归一为上述规范值；`is_null`/`is_not_null` 禁止携带 `value`/`values`；`in`/`not_in` 要求 `values` 为非空数组（≤ 32 项，元素为数字/布尔/字符串字面量，禁止 `null`）；其余 `op` 要求至少提供非 `null` 的 `value` 或 `values`；
  - 非空逻辑组 `{ and: [...] }` / `{ or: [...] }`（两种键不得混用，不得为空数组）；
  - 顶层与任意逻辑组直接子项可为叶子或嵌套逻辑组；**禁止** `expr`、`sql`、`not` 键（命中返回 `row_policy_query_shape_forbidden`）；
- 复杂度上限：整棵过滤树最大嵌套深度 ≤ 3（`BETWEEN` 展开与 `NOT IN` 归一后重算，顶层隐式 AND 不计深度），叶子总数 ≤ 20；深度/叶子超限或非法 `op`/空组/未知 `field` → `invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped`；隐藏列与未知列返回同一拒绝码与文案；
- §3.2.3 字符串解析结果必须作为 CanonicalFilterTree 再完整走本节可见列/深度/叶子/op 校验与 §3.2.1 编译；**绝不透传原始字符串**。
- 语法树优先级在编译层固定为 `NOT`（仅由 `!=`/`not_in`/`is_not_null` 叶子表达） > `AND` > `OR`；每个逻辑组与每个叶子独立括号包裹，保证与上游生成 SQL 时不存在依赖默认优先级的裸拼接。

#### 3.2.3 受控字符串 `filters` AST 解析并归一化为结构化过滤树

为拉齐无行权限 Agent 习惯在 `filters` 传入简洁字符串筛选（如 `"orders.status = 'paid' AND (orders.region = 'East' OR orders.region = 'South')"`）的体验：

- **严禁直接透传用户原始字符串给上游**；由独立白名单布尔表达式解析器 `parseAndNormalizeScopedFilterString`（零依赖递归下降，与 §3.1 共用词法规则）解析为 CanonicalFilterTree（§3.2.2），再完整走 §3.2.2 校验与 §3.2.1 编译：
  - 允许语法：可见非隐藏列与字面量的比较（`=`、`!=`、`<>`、`>`、`>=`、`<`、`<=`、`IN (...)`、`NOT IN (...)`、`IS NULL`、`IS NOT NULL`、`LIKE '...'`、`BETWEEN a AND b` 展开为 `{ and: [ {op:">=", value:a}, {op:"<=", value:b} ] }`），以及 `AND` / `OR` 与括号组合；`NOT` 仅允许作为 `NOT IN` / `IS NOT NULL` 的一部分；
  - 严格拒绝：任何子查询、函数调用、列与列比较（防绕过策略或隐式关联）、注释、分号、永真恒等式无列比较（如 `1 = 1`、`TRUE`）、`NOT (...)` 顶层取反、未加源前缀的多源 `field`、隐藏列引用、非白名单 `op`；
  - 复杂度上限：单条字符串 ≤ 512 字符、Token 总数 ≤ 128、括号嵌套深度 ≤ 16（防止 256 层括号导致解析开销或与树深度口径混淆）；
  - 字面量规则同 §3.0/§3.1.1：单引号字符串字面量，禁止 `\` 与控制字符（违者 `filters_literal_unsafe_on_scoped`）；数值/布尔字面量按白名单规范化；
  - 字面量字符集（反斜杠、控制字符等）在**词法阶段**先判定：命中即返回 `invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped`（§3.5.3 第 5 行，先于第 6 行的语法/语义解析）；词法通过后的解析失败或结构违规返回 `invalid_arguments:lucy_query:filters_string_unsafe_on_scoped`（Kill-Switch 关闭时先按第 4 行退回原 `filters_string_forbidden_on_scoped`）。

---

### 3.3 受控语义层多表关联（覆盖事实×维度与双受保护表 `INNER JOIN`）

在 `lucy_query` 中，多表联查通常通过同时引用语义层已声明关联的多张源字段触发（而非手写 SQL `JOIN`）。本地语义层的 join 声明事实为 `webui/server/model.ts::Join` 的 `{ to, on, relationship: "many_to_one" | "one_to_many" | "one_to_one", alias?, source? }`，**当前无 join 类型字段**；实际编译出的 `LEFT`/`INNER` 由上游 KTX 编译器决定。因此：

#### 3.3.1 前置实证门禁（Phase 0C — 不可跳过）

在实现 Mode A/B 前，必须在隔离环境对 **RDS-MySQL、RDS-PG、Hive、Doris、StarRocks** 实测并留存证据：

1. 语义层 `joins` 声明（`on` 连接列、`relationship`、方向）在 KTX 编译出的 SQL 中实际使用的 join 类型（`INNER` / `LEFT` / 其它）；确认 Mode A 所需的 `F` 在左表 `LEFT/INNER JOIN` 与 Mode B 所需的双受保护表 `INNER JOIN` 是否可表达且固定可由 Proxy 校验；
2. 双源场景下 `filters[]` 字符串分别引用 `S1.<col>` / `S2.<col>`（与 KTX 绑定的 source 别名一致）能被解析并落到 `WHERE`；两个强制谓词同时注入生成 `(FinalRows(S1)) AND (FinalRows(S2))`（SQL 文本实证）；
3. join 键列在 `on` 表达式中是否受可见列/隐藏列约束，以及 `relationship` 与实际基数（防行放大）是否一致。

**若 KTX 无法证明上述任一项**：对应 Mode A 或 Mode B 保持 **fail-closed**（维持 `protectedSources.length > 1` / `joins` 拒绝）；不得以“私有 join 类型入参”或修改 KTX 源码绕过；`@kaelio/ktx` 版本变更同样触发重新实证（§3.2.1 第 4 条）。

#### 3.3.2 Mode A：单受保护事实表 × 无行限维度表（`LEFT JOIN` / `INNER JOIN`）

- 受保护源有且仅有 1 张（主事实表 `F`），辅助维度表至多 2 张且全部满足：已授权 capability + `FinalRows(D_i) === TRUE`（无行限）；总表数 `protectedCount + unprotectedCount ≤ 3`；
- 每条关联边必须命中**本地权威语义层**显式声明的 `joins` 定义（`to`/`on` 精确解析；不得信任上游响应载荷声明的 join），且方向为 `F` 在左表；join 键列全部通过可见非隐藏列校验；`on` 表达式只允许 `source.col = source.col` 形式的等值连接（白名单解析，禁止任意表达式）；
- **防行放大约束**：`F → D` 边的 `relationship` 必须为 `many_to_one` 或 `one_to_one`（维度侧唯一键）；否则 fail-closed 返回 `row_policy_query_shape_forbidden`（避免维度非唯一键导致事实行被复制、聚合结果失真）；
- Proxy 注入的 `FinalRows(F)` 强制谓词所有字段带主表 canonical 前缀 `F.<col>`；维度表同样受列级隐藏校验；用户 `filters/expr` 引用维度列必须显式 `D_i.<col>`；
- 禁止 `RIGHT`/`FULL`/`CROSS` JOIN、禁止多路径/环路 join 图（同一对源存在多条候选声明边或存在环路）、禁止未声明临时 `join`/`joins` 入参。

#### 3.3.3 Mode B：双受保护表语义层显式 `INNER JOIN`（双重 canonical 谓词注入）

- 仅当 `protectedSources.length === 2` 且两张为**不同源**（**禁止受保护源自连接**——同一受保护源经别名/二次引用出现两次，无论是 `joins` 还是 `on` 自连接，一律 `row_policy_query_shape_forbidden`）且满足以下全部条件才放行：
  - 两源之间存在本地权威语义层显式声明的 join 边，且 Phase 0C 已证明该边在四（或按 §3.4.3 范围）引擎下由 KTX 编译为 **`INNER JOIN`**；若语义层/上游只能产出 `LEFT`，Mode B 保持 fail-closed；
  - Proxy 为 `S1` 与 `S2` **分别构建** `buildForcedFiltersPayload(grant_S1, S1)` 与 `buildForcedFiltersPayload(grant_S2, S2)`，两者所有字段均带各自 canonical 前缀（`S1.<col>`、`S2.<col>`）；任一为空即 fail-closed 拒绝（`row_policy_forced_filters_empty`）；
  - 两条强制谓词字符串均进入 `filters[]` 前置片段（§3.2.1 同一序列化器，各自括号包裹），保证逻辑等价于 `(FinalRows(S1)) AND (FinalRows(S2)) AND (UserFilters)`；
  - 辅助无行限维度表至多 1 张（总表数 `protectedCount + unprotectedCount ≤ 3`），且其边满足 §3.3.2 的语义层声明、方向、可见列与 `many_to_one`/`one_to_one` 防放大约束；
  - 任一受保护表与辅助维度的 join 键均须通过可见非隐藏列校验。

#### 3.3.4 继续永久禁止项

- `protectedSources.length > 2`（3 张及以上受保护表联查）；
- 受保护源自连接或别名复用（同一源以两个别名进入 `protectedSources` 亦按自连接拒绝）；
- 未在语义层声明的任意临时 `join`/`joins`/`leftJoin`/`left_join`、`subquery`/`subqueries`、`from`；`having` 仅按 §3.5.3 第 2 行例外（`REQ-0285` 双条件成立且零 `JOIN` 单受保护源时由 `REQ-0285` §3.1 接管，其余情形继续拒绝）；`groupBy`/`group_by`/`where` 见 §3.5.3 表后注（入口 Schema / `REQ-0252` 规范化或 §3.2 过滤别名链路拒绝，不得下游透传）；
- 双受保护表走 `LEFT`/`RIGHT`/`FULL`/`CROSS` JOIN；语义层未声明或环路 join。

---

### 3.4 四引擎（RDS / Hive / Doris / StarRocks）方言、裁剪与 Hive 出口对齐

#### 3.4.0 部署形态与客户基线对齐（MJ，2026-12-18 实测）

产品能力矩阵虽按「五方言」设计，但**客户实际执行引擎取决于部署形态**，验收时必须按形态选列，不得混用：

| 形态 | 执行引擎 | Hive 的角色 | 验收口径 |
|---|---|---|---|
| **形态 A：Doris-catalog**（客户 MJ 现值） | SelectDB／Doris **2.0.14**（`selectdb-doris-2.0.14-acfc2d45ad`） | 外部 catalog 外表（`hive`／`hive_jd`），SQL 由 Doris 编译执行 | Hive 方言列**不适用**；按 Doris 2.0.14 语义编译与验收 |
| **形态 B：HS2 直连** | HiveServer2（`webui/server/hive/` 分流出口） | 独立执行引擎 | 按 HiveQL 方言编译与验收；Doris 列不适用 |

- 客户 MJ 基线（坚果云 WIP `202608-MJ-用户平台/环境基线/README.md` §3.1）已确认形态 A：内核 `selectdb-doris-2.0.14-acfc2d45ad`，当前账号可见 catalog 为 `hive`、`hive_jd`、`internal`，Hive 精确版本待客户确认。
- **禁止**把形态 A 的 SQL 按 HiveQL 设计，也**禁止**把形态 B 的 SQL 按 Doris 语义假设；`§3.4.1` 矩阵中 Hive 列仅在形态 B 下参与验收。
- 形态 A 下，外部 Hive catalog 表仍受 `FinalRows` 行过滤与隐藏列校验；方言不支持项按 **Doris 2.0.14** 返回 `measures_expr_function_unsupported_on_dialect`。
- 2026-12-18 MJ 基线只读探针已实测的 Doris 2.0.14 能力（`DATE_TRUNC`／`DATE_FORMAT`／`STR_TO_DATE`／`DATE_ADD`／`DATE_SUB`／`DATEDIFF`／`LAST_DAY`／`COALESCE`／`NVL`／`IFNULL`／多列 `COUNT(DISTINCT a, b)`／`GROUP_CONCAT`／`LIMIT ... OFFSET`／反引号／`catalog.db.table` 三段式）**只作为 Phase 0B 的实证起点**，不自动扩大 §3.1.1 白名单；本 Spec 的 v0.44.0 白名单仍以 §3.1.1／§3.4.1 为准（多列 `COUNT(DISTINCT)` 与 `GROUP_CONCAT` 明确不纳入本版）。

#### 3.4.1 引擎命名与方言能力矩阵（Normative）

统一命名：**RDS-MySQL**、**RDS-PG**、**Hive**、**Doris**、**StarRocks**（下文「四引擎」指上述**四类引擎的五种运行时方言配置**：RDS-MySQL、RDS-PG、Hive、Doris、StarRocks；文档与验收场景须写全，不得只写 MySQL 而漏 PostgreSQL）。

矩阵分 A/B 两组（v0.4 重排，闭合 R2-01 / R2-05 / R2-06）：**A 组**是 §3.1.1 白名单内五方言**默认支持**的函数/类型/语法（逐项列全，不得缺项）；**B 组**只登记方言差异、不支持与待 Phase 0 实证项。两组均须落为机器可校验的单一事实源（见本节末注）。

**A 组：全方言默认支持（§3.1.1 候选清单中已确认五方言真交集默认支持的项，逐项列全）**

| 类别 | 项（五方言默认支持） | 说明 |
|---|---|---|
| 标准聚合 | `SUM(x)`、`COUNT(*)`、`COUNT(x)`、`COUNT(DISTINCT x)`、`AVG(x)`、`MIN(x)`、`MAX(x)` | 见 §3.1.1 第 1 项 |
| 受控条件聚合 | `CASE WHEN <cond> THEN <val> [WHEN ...] [ELSE <val>] END` | 位于白名单聚合函数内部，见 §3.1.1 第 2 项 |
| 空值/数值纯函数 | `NULLIF`、`COALESCE`、`ABS`、`ROUND`、`CEIL`、`CEILING`、`FLOOR`、`GREATEST`、`LEAST` | 参数个数与 `ROUND` 边界见 §3.1.1 第 3 项；`ROUND(double precision, n)` 在 RDS-PG 上按 `numeric` 语义处理（Phase 0B 留证） |
| 字符串函数 | `LOWER`、`UPPER`、`TRIM`、`LTRIM`、`RTRIM`、`LENGTH`、`SUBSTR`、`SUBSTRING`、`LEFT`、`RIGHT`、`CONCAT`、`CONCAT_WS` | `CONCAT`/`CONCAT_WS` 2–16 参；`LEFT`/`RIGHT` 各 2 参；不含正则函数（防 ReDoS）；`CHAR_LENGTH` 见 B 组 |
| `CAST` 目标类型 | `DECIMAL[(p[,s])]`（1≤p≤38、0≤s≤p）、`DATE` | 仅五方言均原生合法的 `CAST` 目标类型入 A 组；其余类型（`INT`/`INTEGER`/`BIGINT`/`SIGNED`/`FLOAT`/`DOUBLE`/`VARCHAR`/`CHAR`/`STRING`/`DATETIME`/`TIMESTAMP`）均见 B 组 |
| 算术运算符 | `+`、`-`、`*`、`/`、一元 `-`、圆括号 | 取模、字符串拼接、位运算与赋值类运算符不在白名单（§3.1.1 第 3 项） |
| 无引号标识符大小写折叠 | RDS-PG / Hive / Doris / StarRocks 折小写；RDS-MySQL 不区分大小写匹配 | 引号内标识符按引擎敏感规则精确匹配；不得因大小写/引号语义漏检隐藏列 |

**B 组：方言差异 / 不支持 / 待 Phase 0 实证（未证明即 `measures_expr_function_unsupported_on_dialect`）**

| 能力/函数 | RDS-MySQL | RDS-PG | Hive | Doris | StarRocks | 说明 |
|---|---|---|---|---|---|---|
| `IF(cond,a,b)` | 支持 | **不支持** | 支持 | 支持 | 支持 | RDS-PG 返回 `measures_expr_function_unsupported_on_dialect`（须改写为 `CASE WHEN`） |
| `IFNULL` / `NVL` | `IFNULL` 支持；`NVL` **不支持** | **不支持**（用 `COALESCE`） | `NVL` 支持；`IFNULL` **不支持**（用 `COALESCE`/`NVL`） | 支持 | 支持 | 逐函数判定，不得整组放行；RDS-PG 仅 `COALESCE` |
| `CHAR_LENGTH` | 支持 | 支持 | 待 Phase 0B 实证 | 支持 | 支持 | Hive 不同版本支持度存在差异，未实证前返回方言不支持码 |
| `APPROX_COUNT_DISTINCT` / `NDV` | 待 Phase 0 实证（未证明即 fail-closed） | **不支持** | **不支持**（v1.2：HS2 4.0 编译可通过但上游 `hive_jdbc_internal` 执行失败，按 fail-closed 回填） | 待 Phase 0 实证（未证明即 fail-closed） | 待 Phase 0 实证（未证明即 fail-closed） | 未证明即返回 `measures_expr_function_unsupported_on_dialect`（`shape_mode=deny:expr_dialect_unsupported`）；2026-12-20 UAT 实证五方言当前全部 fail-closed |
| `DATE_FORMAT` | 支持 | **不支持**（用 `TO_CHAR`，不在本条白名单→方言不支持码） | 支持 | 支持 | 支持 | 格式串语义各引擎不同，按本表逐引擎验收 |
| `DATEDIFF` | 支持（日差） | **不支持** | 支持 | 支持 | 支持 | 参数顺序/返回粒度逐引擎于 Phase 0B 冻结；不得跨引擎假定同一语义 |
| `DATE_DIFF(unit, a, b)` | 待 Phase 0 实证 | **不支持** | 待 Phase 0 实证 | 待 Phase 0 实证 | 待 Phase 0 实证 | **PostgreSQL 既无 `DATEDIFF` 也无 `DATE_DIFF`**（后者为 BigQuery/Spark 族函数）：两者在 RDS-PG 一律返回 `measures_expr_function_unsupported_on_dialect`；其余引擎未证明即返回方言不支持码 |
| `DATE_TRUNC` | **不支持**（无同形函数） | 支持 | **不支持**（用 `trunc`） | 支持 | 支持 | 不支持方言返回方言不支持码；**v1.2 冻结规范形（2026-12-20 UAT）**：仅允许 `DATE_TRUNC('month', x)` 形态（首参为白名单内字面量单位：year/quarter/month/week/day/hour/minute/second，大小写不敏感）；列在前的 `DATE_TRUNC(x, 'month')` 在 Doris/StarRocks 会被误编译为 `DATE('month')` 返回 0，按 Priority #9 拒 `date_trunc_requires_literal_unit_first`（→ `measures_expr_unsafe_on_scoped`） |
| `TO_DATE` / `DATE` | `DATE` 支持；`TO_DATE` **不支持** | `TO_DATE`/`DATE` 支持 | `TO_DATE`/`DATE` 支持 | `TO_DATE`/`DATE` 支持 | `TO_DATE`/`DATE` 支持 | 逐函数判定；不得假定五方言同形函数 |
| `YEAR` / `MONTH` / `DAY` / `QUARTER` / `WEEK` | 待 Phase 0 实证 | 待 Phase 0 实证 | 待 Phase 0 实证 | 待 Phase 0 实证 | 待 Phase 0 实证 | 逐格实证（不得假定五方言同形，例如 RDS-PG 的日期部分提取形态与其他引擎不同）；未证明即返回方言不支持码 |
| `CAST(x AS INT/INTEGER/BIGINT)` | **不支持**（用 `SIGNED`） | 支持 | 支持 | 支持 | 支持 | RDS-MySQL 原生不支持 `CAST AS INT/INTEGER/BIGINT`，须返回方言不支持码 |
| `CAST(x AS SIGNED)` | 支持 | **不支持** | **不支持** | 支持 | 支持 | RDS-MySQL 整型转换规范写法 |
| `CAST(x AS FLOAT)` | 待 Phase 0B 实证（MySQL 8.0.17+） | 支持 | 支持 | 支持 | 支持 | MySQL 5.7 不支持 `CAST AS FLOAT`，须按实际版本于 Phase 0B 实证 |
| `CAST(x AS DOUBLE)` | 待 Phase 0B 实证（MySQL 8.0.17+） | **不支持** | 支持 | 支持 | 支持 | **v0.4 冻结（R2-05）**：RDS-PG 返回 `measures_expr_function_unsupported_on_dialect`；`DOUBLE PRECISION` 不进本稿白名单；MySQL 按实际版本于 Phase 0B 实证 |
| `CAST(x AS VARCHAR[(n)])` | **不支持**（用 `CHAR[(n)]`） | 支持 | 支持 | 支持 | 支持 | RDS-MySQL 原生不支持 `CAST AS VARCHAR`，须返回方言不支持码 |
| `CAST(x AS CHAR[(n)])` | 支持 | 支持 | 支持 | 支持 | 支持 | 1≤n≤255；RDS-MySQL 字符串转换规范写法 |
| `CAST(x AS STRING)` | **不支持** | **不支持** | 支持 | 支持 | 支持 | 见 §3.1.1 第 3 项 |
| `CAST(x AS TIMESTAMP)` | **不支持**（用 `DATETIME`） | 支持 | 支持 | 待 Phase 0B 实证 | 待 Phase 0B 实证 | RDS-MySQL 原生不支持 `CAST AS TIMESTAMP`，须返回方言不支持码 |
| `CAST(x AS DATETIME)` | 支持 | **不支持**（用 `TIMESTAMP`） | **不支持**（用 `TIMESTAMP`） | 支持 | 支持 | 不支持方言返回方言不支持码；逐格实证 |
| 双引号标识符 | 非默认标识符语义，按实现约定 | 标识符 | 非标识符 | 非标识符 | 非标识符 | 统一按 §3.1.1 第 5 项，不得因引号语义漏检隐藏列 |

> 说明（v0.4 修订，闭合 R2-01 / R2-05 / R2-06）：§3.1.1 白名单内的函数/类型/语法**默认按支持处理**（A 组已逐项列全）；B 组仅登记方言差异、不支持与待实证项。**凡既不在 A 组、也不在 B 组登记的函数/类型/语法，一律按「未证明」处理并由解析器返回 `measures_expr_function_unsupported_on_dialect`**；Phase 0 实测结果必须回填/修订本表后再实现，不得在实现中暗自放宽或自行假定某方言可用。B 组「待 Phase 0 实证」的格在实证回填前一律按未证明处理（实现侧不得默认 `true`）。
> 机器可校验单一事实源（v0.4 新增，Q4 裁决）：A/B 两组须与 `REQ-0285` §3.2.5 合并落为仓库内可读的矩阵 fixture（建议 `webui/server/proxy/__fixtures__/dialect-matrix.json`），单测由该 fixture 驱动生成「支持 → 放行 / 不支持或未证明 → 方言不支持码」双向断言；Phase 0（0B 字面量转义、0C join 类型、0F 窗口）逐格回填并在证据文档留存 SQL 文本。

#### 3.4.2 分区与分桶裁剪保护

针对 Hive、Doris、StarRocks 大表，Proxy 注入的 `FinalRows` 强制谓词保持扁平外层 `AND` 结构（不包裹冗余函数），用户每个 `filters[]` 条目独立括号包裹但不改变强制谓词的扁平形状；确保底层优化器仍可正常触发分区裁剪（Partition Pruning）与分桶裁剪，且与 `REQ-0208`（大表查询护栏）协同无冲突；SC-12 须留存编译 SQL 对比证据（开启/关闭本能力时强制谓词形状一致）。

#### 3.4.3 Hive 出口专项对齐（v0.3 新增，v0.6 补齐真实代码接线点）

Hive 是四引擎之一，且现行 `webui/server/hive/row-policy.ts::normalizeHiveQueryArgs` 拥有独立归一化、绑定、过滤器编译与强制谓词构造路径；仅在入口调用 `validateProtectedLucyQueryArgs` 不足以保证能力一致。本条要求：

1. **统一字面量收敛与参数传递闭环**：删除 `webui/server/hive/row-policy.ts` 中的手写 `sqlLiteral`（约 `:465`），统一委托 `scoped-sql-literal.ts::sqlLiteralForDialect`；`mcp-proxy.ts:10511` / `:12624` 的 `maybeWriteHiveDivertedResponse` 必须向 `resolveAndMaybeServeHiveTool` 传递经 Proxy 归一化校验后的 `CanonicalFilterTree` / 编译产物（不得仅透传 `argsBeforeRewrite` 原始入参）；Hive 第二道闸门 `hive_filter_string_forbidden` 仅允许放行「已经 Proxy 归一化并编译为括号化 SQL 字符串」的用户过滤条目，原始用户字符串继续拒绝；
2. **源绑定与过滤编译扩展**：`bindHiveQuerySources` 必须补扫 `measures[].expr` 与 `filters`（树/字符串）中引用的源名（不再只扫描 `measures[].ref`/`dimensions`/`segments`/`order_by`）；`buildHiveCompilerQuery` 的 `filters` 编译必须改为消费 `CanonicalFilterTree` / 统一序列化产物（覆盖 `op` 规范集、嵌套 `and/or`、`not_in`），不再只支持 `eq/gte/lte`；
3. **`measures[].expr` 与 `predefinedMeasuresOnly` 协同**：`measures` 对象 `{ expr, name }` 必须经同一 `parseAndValidateScopedMeasureExpr` 校验后才可进入 Hive 编译器；`mcp-proxy.ts::hiveQueryAuthority` 当前硬编码 `predefinedMeasuresOnly: true`（并经 `hive/compile-bridge.ts:577` 透传），仅当 `LUCY_RLS_CONTROLLED_EXPR_ENABLED && LUCY_RLS_PHASE0_D_PROVEN` 均成立且所有 `measures[].expr` 已通过白名单 AST 校验时方可按 Phase 0D 实证结论置 `predefinedMeasuresOnly: false`；若 Hive 编译器仍无法安全承载受控 `expr`，则 Hive 该能力保持 fail-closed 并在本文档记录为已知限制，不得静默丢弃表达式或透传未校验对象；
4. **多源强制谓词与 AST 证明**：`buildHiveForcedFilters` 签名由单源 `(grant, logicalSourceName, ktxSourceName)` 扩展为支持多受保护源列表，分别产出 Mode A（单源前缀）与 Mode B（双源 canonical 前缀，各自括号）；`ast-check.ts` 的 `requiredPredicates` 证明必须覆盖 `AND`/`OR` 括号优先级与「强制谓词不被用户 `OR` 放宽」断言；证明失败即拒绝；
5. 若上述 1–4 在实现阶段确认不可达成，必须在本文档「修订记录」中显式声明 Hive 降级范围并同步删除“四引擎”承诺与 SC-12/SC-14 中的 Hive 断言，禁止保留文字承诺而只实现 KTX 出口；
6. SC-12 与 SC-14 必须同时覆盖 KTX 出口与 Hive 出口。

---

### 3.5 Explain 诊断、错误信封、拒绝码一览与分能力 Kill-Switch

#### 3.5.1 `lucy_explain_query` 一致性

- **`lucy_explain_query` 一致性**（v0.4 补标题，v0.6 补齐本地落点）：现行 `acl.ts:6248` 在受保护源分支直接放行 `lucy_explain_query` 而不调用 `validateProtectedLucyQueryArgs`；本次必须在 `mcp-proxy.ts::lucyExplainQuery`（`:10511` 本地执行入口）显式调用完全相同的 AST/过滤树/多表/方言校验链，本地返回脱敏后的 `forcedPredicateAst`（多受保护表时按源分别列出脱敏摘要，绝不泄露字面值）与放行形态标签（`shape_mode`）；对非法形态返回与 `lucy_query` 相同的拒绝码（见 3.5.3），`executionPath` 标明 `wouldDeny`；对隐藏列与未知列返回完全一致的响应（不可作为隐藏列探针）；保持 E1（零上游转发）与 E2（零行数据）。
- **返回体字段（Q8 裁决）**：沿用既有 `forcedPredicateAst` / `executionPath.{wouldDeny, denyReason}` 结构，仅追加机器字段 `shape_mode`；`HAVING`/窗口类诊断（`REQ-0285`）以脱敏摘要（度量计数、AST 节点计数、方言标签）进审计与既有结构邻近字段，不新增 `havingSummary` 等对外字段，不扩大 `REQ-0284` 公开信封契约面。

#### 3.5.2 统一错误信封与 `ADJ-004` Profile 兼容（对齐 `REQ-0252` / `REQ-0284`）

- **统一错误信封**：所有新旧拒绝码均经 `webui/server/proxy/inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode` 及 `mcp-proxy.ts::publicFailureCode` / `recoveryForPlanningDenial`）输出统一脱敏 JSON 信封；新增码必须逐行登记类别（`input`，对应既有 `InquiryFeedback` 维度与 `userAction`，禁止输出 `retry_same_request`），未登记不得上线。
- **`ADJ-004` 双 Profile 工具名兼容**：§3.5.3 中的内部审计拒绝码（`invalid_arguments:lucy_query:*`）为冻结的稳定内部审计码（不随客户端 Profile 变体分裂）；对外错误信封中的 `originLayer`（`mcp_gateway`）、`kind` 与恢复建议工具名（`next_step` / `recovery` / `feedback.next_tools`）按 `ADJ-004` 依当前会话 Profile（`canonical` 导出 `data_query_run` / `data_query_explain`，`legacy` 导出 `lucy_query` / `lucy_explain_query`）同源派生。

#### 3.5.3 拒绝码一览与判定优先级（冻结表）

按以下顺序求值，**首个命中即返回**，后续校验不再执行（`shape_mode` 记录命中阶段）：

| 顺序 | 触发条件 | 拒绝码（audit reason） | 公开 `data.reason` / 分类 | 说明 |
|---|---|---|---|---|
| 1 | 非空 `query`/`sql` | `raw_query_forbidden` | 沿用既有 | 永久硬拒绝 |
| 2 | 无条件禁键（`FORBIDDEN_QUERY_SHAPE_KEYS` 实际 8 键，见 `row-policy.ts:809–818`）：`joins`/`join`/`leftJoin`/`left_join`/`subquery`/`subqueries`/`from`，以及条件键 `having`（仅当 `REQ-0285` §3.1.2 双条件——`LUCY_RLS_CONTROLLED_HAVING_ENABLED` 与 `LUCY_RLS_PHASE0_E_PROVEN` 均为 `true`——成立时跳过本行并交 `REQ-0285` §3.1 校验，否则维持本码）；或过滤树内 `expr`/`sql`/`not` 键 | `row_policy_query_shape_forbidden` | 沿用既有 | 永久硬拒绝（`having` 为条件拒绝分支，见本表后注；`groupBy`/`group_by`/`where` 不属本行，见后注） |
| 3 | 多源不满足 Mode A/B：保护源 >2、自连接、未声明/环路 join、KTX 不支持或 Phase 0C 未证明的 join 类型/方向、维表非 `FinalRows=TRUE` 或未授权、`relationship` 非 many_to_one/one_to_one、总表数 >3、`on` 非等值或引用隐藏列 | `row_policy_query_shape_forbidden` | 沿用既有 | 需 Phase 0C 证明后才可能有正向路径 |
| 4 | `filters` 字符串项：`LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED` 关闭 | `invalid_arguments:lucy_query:filters_string_forbidden_on_scoped` | `invalid_arguments` / input | 与 v0.43.0 旧码逐字节一致 |
| 5 | `filters`（结构化项或字符串项）存在非法字面量：含 `\`、控制字符、超长/超位数字面量、`null` 元素、超数值边界 | `invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped` | `invalid_arguments` / input | 对应 §3.0 输入限制；**词法预检**，先于第 6 行的语法/语义解析求值 |
| 6 | `filters` 字符串项：解析失败、语法不在 §3.2.3 白名单、含子查询/函数/列比列/注释/分号/永真恒等、多源未限定 `field`、隐藏列或未知列、超长/超 Token/超括号深度、含 `OR` 且 Phase 0A 未证明 | `invalid_arguments:lucy_query:filters_string_unsafe_on_scoped` | `invalid_arguments` / input | 隐藏列与未知列同一码同一文案；仅覆盖第 5 行词法通过后的解析/语义失败 |
| 7 | `filters` 树形/叶子结构违规：树深度 >3、叶子 >20、空逻辑组、非法 `op`、`is_null` 带值、`in/not_in` 空或超 32 项、混合键、隐藏列或未知 `field`、多源未限定 `field`；或含 `OR` 且 Phase 0A 未证明 | `invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped` | `invalid_arguments` / input | 隐藏列与未知列同一码同一文案 |
| 8 | `measures[].expr` 存在且 `LUCY_RLS_CONTROLLED_EXPR_ENABLED` 关闭 | `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped` | `invalid_arguments` / input | 与 v0.43.0 旧码逐字节一致 |
| 9 | `measures[].expr`：AST 语法/列绑定/隐藏列或未知列/嵌套聚合/黑名单关键字/注释分号/字面量违规/复杂度超限（§3.1.1、§3.0） | `invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped` | `invalid_arguments` / input | 隐藏列与未知列同一码同一文案 |
| 10 | `measures[].expr`：函数/类型/语法在目标方言矩阵不支持或未证明（含 `IF`/`CAST DOUBLE`/`DATE_FORMAT` 在 RDS-PG 等） | `invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect` | `invalid_arguments` / input | 必须在 §3.4.1 矩阵与 `InquiryFeedback` 登记 |
| 11 | 强制谓词构建结果为空（`buildForcedFiltersPayload` 返回 undefined 或编码后为空） | `row_policy_forced_filters_empty` | `governance`（沿用现有映射） | fail-closed，不得放行全行 |
| 12 | 受保护源非 `lucy_query` 包装取数通道 / `lucy_freshness` 等既有 | `row_policy_requires_wrapped_tool`（未改动） | 沿用既有 | 本 Spec 不改此码，仅列汇总 |

> 补充：`filters` 顺序 4–7 对「字符串项」与「结构化项」分别求值；同一请求同时含违规字符串项与结构化项时，若任一失败即拒绝（不因前项合法而放行后项）。操作兼容别名（`eq`/`gt`/`contains` 等）归一后按规范 `op` 校验；非法输入结构（如 `filters` 既非对象也非字符串、`measures` 非数组）沿用 `invalid_arguments:lucy_query:<field>_*` 既有校验码并在试验前登记到 `inquiry-feedback.ts`。所有新码必须在 `REQ-0284` 统一信封中登记；`invalid_arguments:lucy_query:*` 公开 `data.reason` 折为 `invalid_arguments`。

> 表后注（v0.4 新增，闭合 R2-03 / R2-04 / R2-09）：① `having` 为**条件键**而非永久硬拒绝——仅 `REQ-0285` §3.1.2 双条件成立时交其 §3.1 接管，未成立时仍按本行返回 `row_policy_query_shape_forbidden`（与 `v0.44.0` 逐字节一致）；② `groupBy`/`group_by`/`where` **不属** `FORBIDDEN_QUERY_SHAPE_KEYS`（`row-policy.ts:809–818` 实际 8 键），在受保护源上仍须零下游转发拒绝：实现由入参 Schema / `REQ-0252` 参数规范化拒绝，其中 `where` 在 `mcp-proxy.ts:6157` 是 `filters` 的兼容别名，须进入 §3.2 归一化与编译链路按 §3.2 规则判定（绝不作为 SQL 片段透传）；Phase 0A 须逐项实测三键在受保护源上的行为并写入证据文档，若实测发现三者可抵达上游，必须把它们纳入本冻结表并同步 SC-11；③ 字符串 `filters` 的字面量字符集在**词法阶段**先判定：含反斜杠、控制字符等命中第 5 行 `filters_literal_unsafe_on_scoped`（即使同时存在语法违规也不由第 6 行抢先），第 6 行仅覆盖词法通过后的解析/语义失败。**求值顺序说明（v0.5 钉死）**：filters 段固定按行号 4 → 5 → 6 → 7 求值——第 4 行开关关闭时**短路**返回 `v0.43.0` 旧码（保证 Kill-Switch 等价），未关闭才进入第 5 行字面量预检，再进入第 6 行字符串解析与第 7 行树结构；`normalizeAndValidateScopedFilters` 实现须与 §4 伪代码同序。

#### 3.5.4 四组独立 Kill-Switch（默认 `false`）

| 开关 | 默认 | 关闭时行为（必须与 `v0.43.0` 逐字节一致） | 范围 |
|---|---|---|---|
| `LUCY_RLS_CONTROLLED_EXPR_ENABLED` | `false` | `measures[].expr` 返回 `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped` | 本 Spec expr |
| `LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED` | `false` | 结构化 `and`/`or` 树返回 `row_policy_query_shape_forbidden` | 本 Spec 树 |
| `LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED` | `false` | 字符串 `filters` 返回 `invalid_arguments:lucy_query:filters_string_forbidden_on_scoped` | 本 Spec 字符串归一化 |
| `LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED` | `false` | 多源（含 Mode A/B）返回 `row_policy_query_shape_forbidden` | 本 Spec 多表 |

- 开关读取语义：与现行 `LUCY_METRICS_MCP_ENABLED` 一致，在每个请求的 Proxy 判定中以当前环境变量求值（函数接受 env 注入便于单测）；生产部署修改环境变量需按现有运维方式重启/重注入进程后方生效——**「一键回退」指关闭开关后行为等价 `v0.43.0`**，不承诺不重启热生效。
- 组合逻辑：每个能力独立判定；所有开关关闭必须通过 SC-13“v0.43.0 等价回归”；Phase 0A/0C 未证明时即使开关打开，对应 `OR`/多表能力仍 fail-closed（证明标志见下表，为部署期固定常量/环境变量，不得默认 true，且与开关取 AND）。
- 灰度默认：未获安全 Owner 评审签字与 S3 开发授权前四组开关均不得默认 true；发版默认值写入 `deploy` 配置与发布说明。

**Phase 0 证明标志（v0.4 冻结命名，Q1 裁决）**

| 证明标志 | 默认 | 对应实证 | 未证明时行为 |
|---|---|---|---|
| `LUCY_RLS_PHASE0_A_PROVEN` | `false` | Phase 0A（外层括号化 / 真实 wire 形态 / KTX 版本锁） | 结构化 `OR` 树与含 `OR` 的字符串 `filters` 保持 fail-closed（仅允许纯顶层 `AND` 扁平归一化） |
| `LUCY_RLS_PHASE0_B_PROVEN` | `false` | Phase 0B（五方言字面量转义矩阵） | 字面量序列化退到最严格子集（无法证明转义的方言对含单引号字符串字面量一律拒绝） |
| `LUCY_RLS_PHASE0_C_PROVEN` | `false` | Phase 0C（语义 join 类型 / 方向 / 双源 canonical 前缀） | Mode A/B 多源一律 `row_policy_query_shape_forbidden` |
| `LUCY_RLS_PHASE0_D_PROVEN` | `false` | Phase 0D（Hive 分流出口能力） | Hive 出口维持 `v0.43.0` 既有拒绝并记录已知限制（§3.4.3 第 5 条） |

- **命名规则（v0.4 冻结，不得再引入别名）**：证明标志统一为 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`，字母与 §3.4 及 §7 的 Phase 0 编号一一对应。`REQ-0285` 的 Gate A / Gate B 分别对应 Phase 0E / Phase 0F，其证明标志为 `LUCY_RLS_PHASE0_E_PROVEN` / `LUCY_RLS_PHASE0_F_PROVEN`；v0.3 曾用名 `LUCY_RLS_PHASE0_GATE_A_PROVEN` / `LUCY_RLS_PHASE0_GATE_B_PROVEN` 作废，不得实现。
- **读取与生效**：每个请求从 env 读取（函数接受注入 env 便于单测）；部署期固定值/常量，不得默认 `true`，不得由请求参数、Header 或上游响应影响；与对应能力开关取 AND。

#### 3.5.5 审计形态标签 `shape_mode`

允许枚举：`legacy_denied`、`expr_ast`、`filters_tree`、`filters_string_normalized`、`join_mode_a`、`join_mode_b`、`deny:expr_unsafe`、`deny:expr_dialect_unsupported`、`deny:filters_tree`、`deny:filters_string`、`deny:filters_literal`、`deny:join_shape`；审计不记录策略字面值、隐藏列名或原始 `expr`/`filters` 明文，沿用现有脱敏摘要规则。

## 4. 核心流程（伪代码）

```ts
// 入站前置顺序（mcp-proxy.ts）：
//   1) validateLucyToolArgs（允许合法 and/or 树与 not_in；不阻塞受控形态）
//   2) normalizeWhereAliasToFilters（where -> filters 提前归一，防绕过 ACL）
//   3) inferSingleSourceQueryArgs（禁止对 measures[].expr 运行正则 qualifySqlExpr）
//   4) aclCheck -> validateProtectedLucyQueryArgs（受保护源）；lucyExplainQuery 本地复用同一校验链
//   5) isScopeIntersectionEmpty（基于 CanonicalFilterTree 顶层 AND 叶子判定）
//   6) applyLucyQueryForcedFilters（统一经 scoped-sql-literal.ts 编译为括号化 SQL 字符串数组）

function validateProtectedLucyQueryArgs(args, ctx: ScopedQueryAuthContext): DenyReason | undefined {
  // 顺序与 3.5.3 冻结表一致：首个命中即返回
  // 0. 兜底归一 where 别名（防御直接调用方绕过入站前置归一）
  if (args.where !== undefined && args.filters === undefined) { args.filters = args.where; delete args.where; }
  // 1. 永久硬拒绝
  if (hasNonEmptyString(args.query) || hasNonEmptyString(args.sql)) return "raw_query_forbidden";
  if (hasForbiddenUnconditionalKeys(args, ["joins","join","leftJoin","left_join","subquery","subqueries","from"]) ||
      hasConditionalHavingKeyDenied(args, ctx)) { // having：仅 REQ-0285 双条件成立时跳过本行并交其 §3.1（见 §3.5.3 第 2 行）
    return "row_policy_query_shape_forbidden";
  }
  if (hasForbiddenFilterTreeKeys(args.filters, ["not","expr","sql"])) return "row_policy_query_shape_forbidden";

  // 2. 源枚举与可见性权威（INV-07；AST/绑定结果为准）
  const sources = enumerateSourcesFromBoundRefs(args, ctx);
  const visible = resolveAuthoritativeVisibleColumns(sources, ctx); // field_exposure_unavailable -> fail-closed
  if (!visible.ok) return visible.reason;

  // 3. 多表（默认开关关闭 / 未证明即拒绝）
  if (sources.involvedCount > 1) {
    if (!ctx.flags.controlledMultiSourceJoinEnabled || !ctx.phase0JoinProven) return "row_policy_query_shape_forbidden";
    const joinDeny = validateControlledMultiSourceJoin(args, sources, ctx.semanticJoinsAuthoritative, visible, ctx.permissions);
    if (joinDeny) return joinDeny; // 自连接/≥3 保护源/fan-out/非 INNER 等均在此拒绝
  }

  // 4. filters：按 §3.5.3 行号 4 → 5 → 6 → 7 求值
  if (args.filters !== undefined) {
    // 第 4 行：字符串项开关关闭时短路，保持 v0.43.0 旧码（Kill-Switch 等价）
    if (hasStringFilterItem(args.filters) && !ctx.flags.controlledFilterStringEnabled) {
      return "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped";
    }
    // 第 5 行：字面量词法预检（结构化项与字符串项都覆盖，先于解析；含 contains/starts_with/ends_with 的 %/_ 拒绝）
    const literalDeny = assertScopedFilterLiteralsSafe(args.filters);
    if (literalDeny) return literalDeny;
    // 第 6/7 行：字符串解析归一化为 CanonicalFilterTree + 树结构/可见列/深度/叶子校验
    const norm = normalizeAndValidateScopedFilters(args.filters, {
      allowLogicalTree: ctx.flags.controlledFilterTreeEnabled && ctx.phase0BracketProven,
      allowStringNormalization: ctx.flags.controlledFilterStringEnabled,
      maxDepth: 3, maxLeaves: 20, maxStringLength: 512, maxTokens: 128, maxParenDepth: 16,
      visibleColumnsBySource: visible.bySource,
      dialect: ctx.dialect,
    });
    if (norm.denyReason) return norm.denyReason;
    args.filters = norm.canonicalTree; // 仅树；编译在后续统一出站步骤完成
  }

  // 5. measures[].expr：白名单 AST + 顶层聚合强制约束 + 可见列 + 字面量/复杂度/方言矩阵
  for (const measure of asArray(args.measures)) {
    if (isObjectWithExpr(measure)) {
      if (!ctx.flags.controlledExprEnabled) return "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped";
      const exprDeny = parseAndValidateScopedMeasureExpr(measure.expr, {
        dialect: ctx.dialect, maxLength: 512, maxDepth: 8, maxTokens: 128, maxParenDepth: 16,
        requireTopLevelAggregate: true,
        visibleColumnsBySource: visible.bySource,
        declaredVisibleMeasures: ctx.phase0MeasureRefProven ? ctx.declaredVisibleMeasuresAuthoritative : undefined,
      });
      if (exprDeny) return exprDeny;
    }
  }

  // 6. 强制谓词非空（任一受保护源为空即 fail-closed）；出站统一走 3.0 序列化器
  for (const src of sources.protectedSources) {
    const payload = buildForcedFiltersPayload(src.grant, src.sourceName);
    if (!payload || compileForcedFiltersToUpstreamFilterExprs(payload, ctx.dialect).length === 0) {
      return "row_policy_forced_filters_empty";
    }
  }
  return undefined;
}
```

**出站编译（不依赖对象树透传）**：`applyLucyQueryForcedFilters` 依次产出 `filters = [...forcedExprStrings, ...userCanonicalTreeCompiledStrings]`；用户每个顶层条件与逻辑组独立括号包裹；最终由 `sqlLiteralForDialect` 与 `compileFilterTreeToSql` 单一模块完成编码；Hive 分流出口由 `maybeWriteHiveDivertedResponse` 传入同一归一化/编译产物。

## 5. 对既有合同与文档的显式修订清单

本 Spec 进入 S2 终稿确权时，须同步完成以下合同锚点更新（不得弱化既有防泄露断言）：

| 文档 | 修订点 |
|---|---|
| `webui/docs/99-access-control-p1-row-policy-spec.md` §5.2/§5.3/§6 | 将受保护源查询形态约束更新为引用本 Spec 的受控白名单、字面量序列化契约、多源双重谓词注入与拒绝码一览；同步 §6 表（`forced_filters` 与 KTX 实际边界以证据文档为准） |
| `docs/access-control/adr-upstream-forced-predicate.md` §4.1/§5.1 | 修订 `D-FP-06`（op 不再仅限 eq/in，须引用本 Spec 规范 op 集与字面量序列化契约）、`D-FP-08`、§4.1 args 形状表、`NR-01/02/04/05/07/08`、`BY-02/03/04/12/13/14` 判定口径（白名单内受控形态与归一化字符串过滤放行且须保证 0 域外行/0 隐藏列泄露；越权变体维持 deny） |
| `docs/specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md` §4.3/SC-05 | 更新拒绝码冻结表与 `InquiryFeedback` 文案（新增本 Spec 码表，保留旧码关闭开关时逐字节一致）；不弱化隐藏列/样本剥离断言 |
| `docs/qa/uat/suites/row-policy-finance-scenario/cases.md` | 同步校准 `UAT-ROW-04/05` 断言，区分“合法受控形态”与“越权旁路形态”，既有核心防泄露断言不得弱化 |
| `docs/qa/uat/suites/rls-analytical-shapes/`（`suite.md`／`cases.md`／`fixtures.md`／`runs/`） | 维护并执行已登记的 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`（`RAS-R0` + `RAS-01`–`RAS-16`，`lean` 夹具档，`mip linked`，已登记 `INDEX.md`/`suite-faces.json`/`e2e-ledger.md`）；2026-12-20 已执行并落盘 `runs/2026-12-20-mavis-req0137-lean-docker/`，判定 **PASS WITH FINDINGS**（见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)） |
| `webui/server/proxy/inquiry-feedback.ts` 与 `REQ-0284` 统一信封 | 在 `LOCAL_REASON_CATEGORY` / `KNOWN_PUBLIC_CODES` / `mapReasonCode` 登记 §3.5.3 全部新码（类别 `input`，不输出 `retry_same_request`、不输出同源替换提示），并按 `ADJ-004` 按会话 Profile 派生恢复工具名 |
| `docs/releases/v0.44.0-scope.md` / 需求池条目 / `docs/README.md` / `docs/plans/README.md` | 同步版本号 v1.1 与 S2 重新确权状态 |
| `docs/specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md` §3.1 / §3.4 / §5 | 跨 Spec 依赖（R2-03 方案 A）：本文档闭口层级 / INV-04 / §3.3.4 / §3.5.3 第 2 行 / §4 / SC-11 六处已为 `having` 加统一例外括注，受控 `having` 由 `REQ-0285` §3.1 双条件接管；终稿确权时双向复核两文档用词无漂移（`LUCY_RLS_PHASE0_E_PROVEN` / `_F_PROVEN`、`having_unsafe_on_scoped`） |

## 6. 验收场景与越权对抗矩阵（设计期，本次不执行）

| 场景 | 分类 | 验证要点 |
|---|---|---|
| **SC-01** | 正向·`expr` 基础与比率 | 受行权限用户使用 `SUM(sales)`、`COUNT(DISTINCT order_id)`、`APPROX_COUNT_DISTINCT(uid)`（矩阵支持引擎放行；不支持引擎——2026-12-20 UAT 实证含 Hive 在内当前五方言均 fail-closed——返回 `measures_expr_function_unsupported_on_dialect`）、`SUM(profit) / NULLIF(SUM(sales), 0)` 查数成功，结果与授权行集人工复算 100% 一致 |
| **SC-02** | 正向·条件聚合与方言纯函数 | 按 §3.4.1 矩阵分别验证 A 组正向项（`SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END)`、`ROUND(AVG(CAST(...)), 2)`、`NULLIF`/`COALESCE`/`LOWER` 等）与 B 组例外项：`SUM(IF(status = 'paid', amount, 0))`、`CAST(x AS DOUBLE)`、`DATE_FORMAT`（RDS-PG 均须返回 `measures_expr_function_unsupported_on_dialect`，不得放行或误报）、B 组「待 Phase 0 实证」项未回填前同样返回方言不支持码；结果与人工复算一致且仅覆盖授权行集 |
| **SC-03** | 对抗·`expr` 注入与越权语法 | `measures[].expr` 传入子查询 `(SELECT ...)`、分号/注释、`OVER ()` 窗口函数、`SLEEP(1)`、`REGEXP_EXTRACT`、嵌套聚合、`FILTER (WHERE ...)`、`$tag$...$tag$`、`::` 转换，全部零下游转发拒绝并返回 `measures_expr_unsafe_on_scoped` |
| **SC-04** | 对抗·`expr` 隐藏列探测 | `measures[].expr` 在聚合、`CASE WHEN`/`IF` 或标量函数中引用 `hidden` 列（含反引号/双引号/大小写变体），零下游转发拒绝，且报错与未知列返回完全相同的码与文案；`lucy_explain_query` 对两类列同样不可区分 |
| **SC-05** | 对抗·`expr` 复杂度上限 | 构造超 512 字符、嵌套深度 > 8、token > 128、括号深度 > 16、`IN` 列表 > 32、`GREATEST` 参数 > 8、`ROUND` 第二参越界、超 32 字符数值字面量或超过 10 个 `expr` 的请求，零下游转发 fail-closed 拒绝 |
| **SC-06** | 正向·受控 `OR/AND` 过滤树 | 传入嵌套 `{ or: [...] }` / `{ and: [...] }`（含 `BETWEEN` 展开、`NOT IN`、`LIKE`），在 Phase 0A/0B 通过下成功返回且所有行严格满足 `FinalRows`；出站 `filters[]` 文本经断言与 Phase 0 证据一致 |
| **SC-07** | 对抗·`OR` 旁路强制谓词 | 构造 `{ or: [{ field: "<policy_col>", op: "=", value: "<unauthorized_val>" }, ...] }`，实测域外行返回 **0 行**；`{ expr: ... }`、`{ sql: ... }`、`{ not: ... }`、空组、深度 >3、叶子 >20、非法 `op` 全部被拒并返回 §3.5.3 对应码 |
| **SC-08** | 正向与对抗·受控字符串 `filters` | 合法字符串 `"orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B')"` 成功归一化为 CanonicalFilterTree 并编译为括号化 SQL，仅返回授权行；`"1=1 OR status='x'"`、含子查询/注释/隐藏列/列比列的字符串、超 512 字符、`NOT (...)` 全部零转发拒绝并返回对应码；字面量注入负控见 SC-15 |
| **SC-09** | 正向·单向维度 `LEFT JOIN`（模式 A） | 受保护事实表 `F` 经本地语义层显式 `LEFT JOIN` 关联无行限维度表 `D`（`relationship` 为 `many_to_one`/`one_to_one`）成功，事实行严格受 `FinalRows(F)` 约束；出站 SQL 的 JOIN 关键字（`LEFT`/`INNER`）须与 Phase 0C 证据记录的 join 类型一致（SQL 文本断言）；非唯一关系 / 未授权维 / 隐藏 join 键负控被拒；聚合结果与人工复算（含 join 复算）一致 |
| **SC-10** | 正向·双受保护表 `INNER JOIN`（模式 B） | 两张不同受保护表 `S1`、`S2` 经语义层显式边在 Phase 0C 证明为 `INNER JOIN` 下联合查询，同时注入 `FinalRows(S1)` 与 `FinalRows(S2)`（出站 `filters[]` 文本断言），结果严格落在交集授权行域内；任一谓词为空返回 `row_policy_forced_filters_empty` |
| **SC-11** | 对抗·越权 `JOIN` 变体 | ① 3 张及以上受保护表；② 双受保护表 `LEFT`/`RIGHT` JOIN 或 Phase 0C 未证明；③ 未在语义层声明的临时 JOIN；④ `RIGHT`/`FULL`/`CROSS` JOIN；⑤ 维度表引用隐藏列；⑥ `subquery`/`from` 与 `groupBy`/`group_by`/`where`（按 §3.5.3 表后注经入口 Schema / `REQ-0252` 规范化或 §3.2 过滤别名链路拒绝）；`having` 未成立 `REQ-0285` 双条件时按 `row_policy_query_shape_forbidden` 拒绝（成立时由 `REQ-0285` 接管，不在本条正向范围）；⑦ 受保护源自连接/别名复用；⑧ `relationship` 非 many_to_one/one_to_one（行放大）；全部零下游转发拒绝 |
| **SC-12** | 五类方言与裁剪回归 | 在 **RDS-MySQL、RDS-PG、Hive、Doris、StarRocks** 代表性连接上验证反引号/双引号/大小写绑定、强制谓词外层括号化（编译 SQL 文本断言）、分区裁剪不退化（SQL 形状对比）与方言矩阵不支持项返回方言不支持码；覆盖 KTX 出口与 Hive 分流出口 |
| **SC-13** | 协同·`explain`、错误信封、拒绝码优先级与 Kill-Switch | `lucy_explain_query` 返回一致判定与脱敏多源 `forcedPredicateAst`；§3.5.3 冻结表逐行断言（含隐藏列/未知列同码、首命中顺序）；`InquiryFeedback` 新码映射完整；四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 默认均 `false`，关闭后逐用例等价 `v0.43.0` 原拒绝码（含 `shape_mode` 审计口径） |
| **SC-14** | 回归·既有套件与 Hive 出口不退化 | `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`（`REQ-0273`）、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`（`REQ-0278`）全量 PASS；KTX 与 Hive 双出口既有行集断言全绿 |
| **SC-15** | 对抗·字面量序列化与转义（新） | 受保护源上的结构化过滤值/字符串过滤字面量/`expr` 字符串字面量分别传入「反斜杠（U+005C）+ 单引号 + 空格 + OR 1=1 --」逃逸载荷、「a'' OR 1=1 --」载荷、含换行/制表/反斜杠（U+005C）的字符串、超长数值与 LIKE 通配符注入；全部按 §3.5.3 拒绝或经 §3.0 编码后生成 SQL 仍保持 `WHERE (forced) AND (user)` 结构；对 RDS-MySQL/RDS-PG/Hive/Doris/StarRocks 逐一断言生成 SQL 文本无反斜杠逃逸 |
| **SC-16** | 协同·源枚举与可见性权威闭环（新） | `measures[].expr` / 归一化字符串 `filters` 中引用的新源（含只在 `expr`/字面量内出现 source 名的情形）必须进入源枚举并完成 capability/`FinalRows` 注入判定；未授权/隐藏源被拒且不泄露隐藏列存在性；`field_exposure_unavailable` 时 fail-closed；可见列/声明 measure 取自本地权威语义层而非上游或请求参数（上游伪造载荷负控） |

## 7. 风险、安全门禁与远期 100% 演进说明

- **核心风险（P2 治理方安全敞口）**：
  1. 解析器与 RDS-MySQL/RDS-PG/Hive/Doris/StarRocks 方言间的词法差异（parser differential）与转义差异；
  2. 字符串 `filters` 归一化或 `OR` 树在 KTX/Hive 编译期的括号优先级偏差，以及 `filters[]` 条目顺序/去括号；
  3. 双受保护表 `INNER JOIN` 下同名字段未带 canonical 前缀引发的歧义、自连接/别名复用与维表行放大；
  4. Hive 出口与 KTX 出口行为漂移（Hive 独立编译器/`ast-check`）；
  5. KTX 版本升级推翻 Phase 0 括号化/join 实证。
- **强制合入门禁**：
  1. 零依赖白名单词法 + 递归下降 AST，字面量必须经 §3.0 单一序列化器；字符串 `filters` 重写为 CanonicalFilterTree 后再编译，绝不透传原始字符串；
  2. Phase 0A（括号化+wire+KTX 版本锁）/0B（字面量转义矩阵）/0C（语义 join 类型/方向/双源 canonical 前缀）/0D（Hive 出口能力）四项实证全部固化为可重复自动化测试或 CI 门禁；
  3. 安全 Owner 独立评审签字并留存评审文档；四组 Kill-Switch 默认 `false`；
  4. 隔离 Docker 实跑 SC-01–SC-16 全绿（0 跨行、0 跨表、0 隐藏列泄露），KTX 与 Hive 双出口均覆盖。
- **剩余边界及远期演进**：本 Spec 的能力覆盖**只以 SC-01–SC-16 与既有行权限套件回归为唯一口径**，不设百分比承诺、不以「接近 100%」作为验收判据。窗口函数（`OVER`）、子查询与未满足 `REQ-0285` 双条件的 `HAVING` 仍因 Proxy 层执行位置限制保持禁用（满足双条件时由 `REQ-0285` §3.1 接管，不在本 Spec 正向范围）。若未来业务需要把这些形态也做到无差别，则需另立架构演进项目，在 KTX/执行层将受保护表于 `FROM` 阶段强制包裹为派生表 `FROM (SELECT * FROM tbl WHERE <FinalRows>)`（详见 [REQ-0285 Spec](lucy-20261218-rls-having-window-and-subquery-parity-spec.md) Part C）。

## 8. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；子面方向不同时逐子面给依据并按最差口径注明整体判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定（含最差口径） | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 受限身份在 `lucy_query` 上所有临时聚合（`expr`）、`OR` 过滤树、字符串 `filters`、语义多表关联均被一刀切拦截，高频追问反复失败。 | 经白名单 AST/可见列校验的 `expr`、受控 `OR/AND` 树、字符串归一化与受控语义多表关联可用；单源裸列/函数不再被正则 `qualifySqlExpr` 误改写；非法/越权形态仍被明确拒绝并给出可操作反馈；未触碰报告生成路径。 | `P1·问数面 ↑ / P1·报告面 ＝`（整体最差 `＝`） | SC-01、SC-02、SC-06、SC-08、SC-09、SC-10、SC-13；未改 `webui/server/reports/` 路径 | — |
| P2 治理方 | 一刀切拦截导致合法业务分析失败、治理方在“安全 vs 可用”间反复工单；行权限安全边界清晰。 | 白名单内受控形态放行；新增字面量序列化契约、拒绝码优先级、隐藏列/未知列不可区分、隐藏列权威来源与 Phase 0 实证门禁；**权限授权面安全敞口扩大**（新增表达式/过滤/多表放行路径，攻击面随解析器与编译器增加）；语义层可见列/声明 measure/join 契约保持只读权威复用、口径定义面不变。 | `P2·权限授权面 ↓（安全敞口扩大）/ P2·语义口径面 ＝`（整体最差 `↓`） | SC-03、SC-04、SC-05、SC-07、SC-11、SC-15、SC-16；§3.1.2/§3.3 仅只读复用语义资产 | 补偿路径（纯 MCP 部署实况下可达）：Phase 0A–0D 实证门禁 + 安全 Owner 独立评审签字 + 四组 Kill-Switch 默认 `false` 可回退 `v0.43.0` + SC-03/04/05/07/11/15/16 对抗矩阵全绿方得启用（验收编号即上行 SC）；本变更不放宽最终用户主路径，不构成「主路径可用性优先」违反。 |
| P3 运维方 | 部署/升级/备份恢复路径不受影响；无相关拒绝码噪声。 | 新增环境变量开关需默认关闭并在发布说明记录；关闭开关时行为与 `v0.43.0` 等价、可回退；审计新增 `shape_mode` 与拒绝码便于观测；Phase 0 与 KTX 版本门禁增加 CI/发版核对项。 | `P3·运行观察面 ↑ / P3·交付运维面 ＝`（整体最差 ＝） | SC-12、SC-13、SC-14；§3.5.5；未改 `deploy/` 与 `webui/server/reports/` 路径 | — |
| P4 管理层 | 行权限用户分析口径能力受限，业务信任受影响。 | 放开受控分析形态后口径可达性改善；未触碰管理台概览与对外报告展示路径。 | `P4·口径质量面 ↑（间接）/ P4·业务结果面 ＝`（整体最差 ＝） | 间接依据 SC-01、SC-02、SC-06、SC-08、SC-09、SC-10；未改 `webui/server/reports/` 路径 | — |

## 9. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none（不新增产品概念或 WebUI 导航菜单项）

- 复用既有术语与错误码：`row_policy_requires_wrapped_tool`、`row_policy_query_shape_forbidden`、`row_policy_forced_filters_empty`、`raw_query_forbidden`、`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`、`invalid_arguments:lucy_query:filters_string_forbidden_on_scoped`、`scope_intersection_empty`、`field_exposure_unavailable`；
- 本 Spec 新增拒绝码（须在 `inquiry-feedback.ts` 与 `REQ-0284` 统一信封登记，见 §3.5.3）：`invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped`、`invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect`、`invalid_arguments:lucy_query:filters_string_unsafe_on_scoped`、`invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped`、`invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped`；
- 环境变量开关名沿用 `LUCY_<DOMAIN>_ENABLED` 既有前缀族（`LUCY_RLS_CONTROLLED_*_ENABLED`），与 `LUCY_METRICS_MCP_ENABLED` 同族；Phase 0 证明标志统一为 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`（A/B/C/D 在本 Spec，E/F 在 `REQ-0285`），不引入新品牌术语；
- 审计形态标签 `shape_mode` 枚举值属机器字段（见 §3.5.5），不作为产品对外术语展示。

## 10. 修订记录

| 版本 | 日期 | 修订内容 |
|---|---|---|
| v1.2 | 2026-12-20 | 隔离 Docker `lean` 五方言栈纯 MCP UAT 实跑与 Phase 0A–0D 实证回填（功能合同收口至 **S5｜v1.2**，判定 **PASS WITH FINDINGS**）：① 三模式 109 断言全 PASS（legacy 10／partial 9／enabled 90），0 FAIL／0 BLOCKED，见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)；② §3.1.1 与 §3.4.1 B 组回填：Hive（HS2 4.0）`APPROX_COUNT_DISTINCT` 编译可通过但上游 `hive_jdbc_internal` 失败，按 fail-closed 将矩阵 Hive 单元格改为「不支持」，SC-01 同步；③ §3.4.1 B 组 `DATE_TRUNC` 冻结规范形为 `DATE_TRUNC('month', x)`（字面量单位在首参，白名单单位大小写不敏感），列在首参按 Priority #9 拒 `date_trunc_requires_literal_unit_first`，避免 KTX 误编译；④ §5 与测试台行回填 `runs/` 判定；⑤ **不修改** §3.3.2／§3.3.3 规范文本：UAT 实测 Mode A 出站 SQL 为 `dim_channel LEFT JOIN orders`（F-03）、Mode B 语义边被 KTX 编译为 `LEFT JOIN` 而非字面 `INNER`（F-02），双源强制谓词使结果收敛到交集（400/400），安全不变量 INV-01/INV-04 成立，差异登记 Finding 待评审裁定；⑥ 保留 Finding F-01–F-07（含镜像 `gitDirty=true` F-04、RAS-14 既有三套行权限 UAT 未端到端重跑 F-06、`mip linked` 未跑 `UAT-MIP` 性能 F-01），见[S5 收口记录](../reviews/2026-12-20-req0137-s5-closure-record.md)；≠ 可上线。 |
| v1.1 | 2026-12-19 | 按 MJ 环境基线（坚果云 WIP `202608-MJ-用户平台/环境基线/README.md` v0.4）回填并重新确权：① 新增 §3.4.0 部署形态与客户基线对齐（形态 A Doris-catalog／形态 B HS2 直连；Hive 列仅在形态 B 参与验收；客户 MJ 为形态 A，内核 `selectdb-doris-2.0.14-acfc2d45ad`）；② §3.1.1 明确 v0.44.0 仅允许单列 `COUNT(DISTINCT x)`、`GROUP_CONCAT` 不纳入白名单；③ 补 `CAST` 非法值在 Doris 2.0.14 返回 `NULL` 的防污染语义（禁止包裹用户可控字符串字面量）；④ §3.1.1 禁词表补 `ILIKE`／`TRY_CAST`／`PIVOT`／`ARRAY_AGG`／`STRUCT`／`VARIANT`；⑤ 版本升 v1.1，S2 重新确权；未获安全 Owner 评审签字；未获 S3 运行代码开发授权；UAT：NOT RUN；≠ 可上线。 |
| v1.0 | 2026-12-19 | 委托人正式确权推进至 S2｜v1.0（终稿定稿冻结；同步 Plan、UAT suite/INDEX、需求正文与台账、e2e-ledger、0.44 范围单、docs/plans README 全套登记状态；未获安全 Owner 评审签字；未获 S3 运行代码开发授权；UAT：NOT RUN；≠ 可上线）。 |
| v0.6-draft | 2026-12-18 | 按第四轮代码实证对抗性评审（清零 6 P0 + 5 P1 + 3 P2）修订：① §3.1/§4 新增 `inferSingleSourceQueryArgs` 防污染约束（禁止正则 `qualifySqlExpr` 预处理 `measures[].expr`，改由 AST 列绑定限定单源前缀）；② §3.4.1 方言矩阵修正：将 RDS-MySQL 不支持的 `CAST AS INT/INTEGER/BIGINT/VARCHAR/TIMESTAMP` 与 Hive 版本差异的 `CHAR_LENGTH` 迁出 A 组入 B 组，A 组收敛为五方言真交集（复核修正：`LEFT`/`RIGHT` 为 Hive 1.2.0+ 内置函数，恢复 A 组，避免可用性倒退）；③ §3.2.2/§4 锁定 `where`→`filters` 提前归一、`validateLucyToolArgs` 与无行权限树形编译、`normalizeLucyFilterOp` 补 `not_in`、`isScopeIntersectionEmpty` 对 `CanonicalFilterTree` 顶层 `AND` 叶子判定规则；④ §3.0/§3.4.3 收敛第三套 `hive/row-policy.ts::sqlLiteral`（:465），并补齐 `maybeWriteHiveDivertedResponse` 传参、`hiveQueryAuthority.predefinedMeasuresOnly`、`bindHiveQuerySources` 补扫 `expr`/`filters` 与 `buildHiveForcedFilters` 多源签名；⑤ §3.1.1 强制 `measures[].expr` 顶层含聚合函数，明确 `declaredVisibleMeasures` 引用须经实证且默认关闭（并定义消歧规则）；§3.0 钉死 `contains`/`starts_with`/`ends_with` 遇 `%`/`_` 拒绝规则；⑥ §3.5.1/§3.5.2 补 `lucyExplainQuery` 本地校验落点、对齐 `ADJ-004` 双 Profile 工具名派生与 `inquiry-feedback.ts` 真实符号名；⑦ §8 更正私造子面 `P2·治理合规面` 为官方冻结名 `P2·语义口径面` 并补齐 `P1·报告面 ＝`；§5 更新已登记 UAT 状态并同步版本号至 v0.6-draft。 |
| v0.5-draft | 2026-12-18 | 按第三轮审核修订：① 求值顺序（P0）：§3.5.3 冻结表第 5 行改为「字面量预检」、第 6 行改为「字符串解析/语义失败」，并加「filters 段 4→5→6→7 求值、第 4 行开关短路」说明，§3.2.3 与 §4 伪代码同步；② 新增「夹具档与 MIP 分级」小节（`lean` 夹具档 + 核心链路调整/`mip linked` 声明），闭口层级「本条出口」移出安全 Owner 签字并改为 SC/回归口径；③ §8 受影响画像：P2 治理方按子面重判为 `P2·权限授权面 ↓` 并保留补偿路径，P3/P4 补未改路径锚点；④ §3.1.1 第 3 项改为「候选白名单」（以 §3.4.1 A/B 矩阵为准），补字符串函数参数个数；⑤ §3.4.1 B 组技术复核：`DATE_TRUNC`/`TO_DATE`/`IFNULL`/`NVL`/`CAST AS DATETIME` 按引擎改为「不支持」或逐函数判定；⑥ 标识符大小写改为「匹配不敏感」表述；⑦ §7 覆盖率口径统一为「只以 SC-01–SC-16 与既有套件回归为准」，删除百分比承诺；⑧ 元数据/状态/Plan 引用升 v0.5-draft。 |
| v0.4-draft | 2026-12-18 | 按第二轮对抗性复核（B1–B9，R2-01–R2-03 与 Q1–Q8 裁决）修订：① §3.4.1 方言矩阵重排为 A 组（§3.1.1 白名单逐项列全、五方言默认支持）与 B 组（例外/不支持/待实证），末注改为「未登记项按未证明拒绝」，修正 RDS-PG 日期差断言（PG 既无 `DATEDIFF` 也无 `DATE_DIFF`）、冻结 `CAST(x AS DOUBLE)` 在 RDS-PG 返回方言不支持码、补齐 `CAST AS STRING`/`DATETIME`/`TO_DATE`/`DATE`/`DATE_TRUNC` 等待实证行，并要求矩阵落为机器可校验 fixture（Q4）；② R2-03 方案 A：闭口层级 / INV-04 / §3.3.4 / §3.5.3 第 2 行 / §4 / SC-11 六处为 `having` 加统一例外括注（由 `REQ-0285` 双条件接管），§5 增跨 Spec 依赖行；③ R2-04：§3.5.3 第 2 行收敛为 `FORBIDDEN_QUERY_SHAPE_KEYS` 实际 8 键并加表后注区分 `groupBy`/`group_by`/`where`，§4 伪代码同步；④ Q1：§3.5.4 增列 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 并与 `REQ-0285` 的 `_E`/`_F` 统一命名约定（`_GATE_A_`/`_GATE_B_` 作废）；⑤ R2-07/08/09/10/11：§3.0 断引与 fail-closed 码、补 `#### 3.5.1` / `#### 3.5.2` 标题、字符串字面量词法先判进第 6 行、§3.1.2 exposure 措辞对齐 `ExposureMode`/`FIELD_EXPOSURE_UNAVAILABLE`、SC-09 增 join 关键字 SQL 文本断言；⑥ N-01/N-02 措辞修正；⑦ SC-02/SC-11/SC-13 同步，§9 术语与环境变量说明同步，§5 与元数据版本升 v0.4-draft。 |
| v0.3-draft | 2026-12-18 | 按对抗性评审（P0 阻断项 + 拒绝码一览）修订：① 新增 §3.0 字面量安全序列化契约（解决 `sqlLiteral`/`sqlLikeLiteral` 仅单引号双写、反斜杠/控制字符注入面，SC-15）；② 重写 §3.2.1 wire 形态与编译落点（树形 `filters` 由 Proxy 编译为括号化 SQL 字符串，同步修订 `mcp-proxy.ts` `filterRef` schema/`invalidFilterFieldReason`/`normalizeLucyFilterForUpstream`，Phase 0A 重定义并加 KTX 版本门禁）；③ 新增 §3.1.2 权威可见列/声明 measure 来源与 `field_exposure_unavailable` fail-closed；④ 新增 §3.3.1 Phase 0C 语义 join 实证（明确 `Join` 无类型字段，Mode B 需 KTX 产出 INNER 方可放行，Mode A 限 `many_to_one`/`one_to_one` 防放大，禁止受保护源自连接）；⑤ 新增 §3.4.1 方言语义矩阵（含 RDS-PG 不支持项、SC-12 补 PG）；⑥ 新增 §3.4.3 Hive 出口专项（`hive/row-policy.ts`/`ast-check.ts`/`compile-bridge.ts`）；⑦ 新增 §3.5.3 拒绝码一览与判定优先级冻结表、§3.5.4 Kill-Switch 默认 `false` 与读取语义、§3.5.5 `shape_mode` 枚举；⑧ 补 §8 受影响画像、§9 Terminology Compliance、§10 修订记录；SC 扩至 SC-01–SC-16；同步更新 Plan 文件面与任务拆分至 v0.3-draft。 |
| v0.2-draft | 2026-12-18 | 按委托人“接近 100% 分析能力对齐 + RDS/Hive/Doris/StarRocks 引擎覆盖”目标优化扩容（新增四引擎只读函数白名单、受控字符串 `filters` 归一化转结构化树、双受保护表显式 `INNER JOIN` 双重谓词注入）。 |
| v0.1-draft | 2026-12-18 | 初稿（受控 `expr`、受控 `OR/AND` 树、语义多表关联方案）。 |
