# RLS 受保护表分析型查询形态受控扩展 Plan（独立安全变更）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.2 |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0137 |
| 配对的 Spec | [Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.2） |
| 目标版本 | v0.44.0（2026-12-18 委托人选择长期安全方案挂入 `v0.44.0`，并明确目标为在 RDS/Hive/Doris/StarRocks 上实现接近 100% 分析能力对齐；同日按第一轮对抗性评审升级至 v0.3-draft、按第二轮复核修订至 v0.4-draft、按第三轮审核修订至 v0.5-draft；同日按第四轮代码实证对抗性评审清零 6 P0 + 5 P1 + 3 P2 修订至 v0.6-draft；2026-12-19 委托人正式确权推进至 S2｜v1.0；同日按 MJ 环境基线（坚果云 WIP `202608-MJ-用户平台/环境基线/README.md` v0.4）回填部署形态 A、Doris 2.0.14 实测、`CAST` 非法值语义、禁词与多列／`GROUP_CONCAT` 取舍，重新确权至 S2｜v1.1；2026-12-20 完成隔离 Docker lean 五方言 UAT 实跑（三模式 109 断言全 PASS）与 Phase 0A–0D 实证，推进至 S5｜v1.2） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（独立安全边界变更；不入既有核心分母） |
| 状态 | S5｜v1.2（功能合同已收口，UAT 判定 **PASS WITH FINDINGS**；2026-12-20 隔离 Docker `lean` 五方言栈纯 MCP 实跑 legacy 10/10、partial 9/9、enabled 90/90 全 PASS 并完成 Phase 0A–0D 实证，见[跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md)与[S5 收口记录](../reviews/2026-12-20-req0137-s5-closure-record.md)；4 把 Kill-Switch 与 4 把 Phase 0 标志默认 `false`；保留 Finding F-01–F-07 待评审裁定；≠ 可上线） |
| 授权边界 | PR #160（`c4cca01f`）已合入 `main`；2026-12-20 委托人明示补录 [S3 开发授权记录](../reviews/2026-12-20-req0137-s3-development-authorization.md) 与 [Security Owner 签字记录](../reviews/2026-12-20-req0137-security-owner-signoff-record.md)，批准刷新三台账并授权执行 Docker 验证；未完成 Phase 0A–0D 实机证明前禁止默认开启任何开关 |
| 验收 | [Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.2）SC-01–SC-16 ＋ `UAT-SUITE-ROW-POLICY` 回归；本地单测 21 文件/215 tests 与 `typecheck` PASS（见 `docs/access-control/evidence-scoped-analytical-shapes.md`）；Docker 实机 UAT legacy 10／partial 9／enabled 90 全 PASS（RAS-14 既有三套行权限 UAT 端到端未重跑，见 F-06） |
| 关联后续 Spec | [REQ-0285 Spec](../specs/lucy-20261218-rls-having-window-and-subquery-parity-spec.md)（v1.0（S2）；`HAVING`/窗口/子查询，不在本 Plan 范围，本 Plan 仅需保证 `shape_mode` 枚举可被其同 commit 扩展） |

## 夹具档与 MIP 分级

- **夹具档**：`lean`（本机隔离 Docker compose 演示栈＋合成 KTX／Hive 语义源＋四引擎代表性连接；小批量专属夹具自建、跑后清理；收尾 `docker compose down` 保留命名卷，不加 `-v`）。按最低充分档选型，不抬到 `scale`／`target-3m`／`target-10k`；若某用例确需规模前置，须在跑次写明档位与复用策略，禁止用 lean 结果回填规模 PASS。选型口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。
- **MIP 分级**：本变更触及共享代理文件与权限热路径（`row-policy.ts`／`acl.ts`／`mcp-proxy.ts`／`hive/row-policy.ts`）属于**核心链路调整**。开工与合入前按实际 diff 复核；局部新增分支按 [`DEVELOPMENT.md`「同文件的局部分支」](../governance/DEVELOPMENT.md#mip-分级验收) 登记命中／未命中／拒绝／合法恢复对照；涉及权限热路径、全局响应提交或跨请求放大时，用 `mip linked` 关联 `UAT-MIP` 实测。局部对照、PR 或 nightly 均不替代完整版本 MIP。

## Non-negotiable boundaries

1. **不修改未获授权的代码面**：本轮仅文档修订；S2 终稿确权、安全 Owner 独立评审签字与 S3 开发授权齐备前，禁止修改任何运行时代码、测试或配置。
2. **不改 KTX 源码、不改 `VERSION`**：所有依赖 KTX 的行为必须先由 Phase 0 实证；实证不成立即在 Proxy 侧 fail-closed，不得以"临时放宽"或"内存后过滤"绕过。
3. **不弱化既有防泄露断言**：隐藏列不可见、0 跨行／0 跨表、隐藏列与未知列同码同文案（含 `lucy_explain_query`）不得放宽；不得删改既有 UAT 的越权对抗用例来"让新能力通过"。
4. **不破坏 `v0.43.0` 基线语义**：四组 Kill-Switch 默认 `false`；全部关闭时必须逐用例等价 `v0.43.0` 原拒绝码与文案（SC-13）。
5. **不引入第二套转义逻辑**：字面量只能经新增 `scoped-sql-literal.ts` 的 `sqlLiteralForDialect` 编码；既有三处 `sqlLiteral`（`row-policy.ts:1044`、`mcp-proxy.ts:2480`、`hive/row-policy.ts:465`）必须全部委托或删除，禁止并存多种行为。
6. **不使用正则/关键字黑名单替代白名单 AST**：`expr` 与字符串 `filters` 必须是词法 + 递归下降 AST；解析异常一律 fail-closed。
7. **不向 KTX/Hive 上游透传原始字符串或对象过滤树**：过滤条件必须先在 Proxy 归一化为 `CanonicalFilterTree` 并由 `compileFilterTreeToSql` 编译为括号化 SQL 字符串数组（与 `applyLucyQueryForcedFilters` 出站形态一致）。
8. **不放开本 Plan 范围外的形态**：子查询、`HAVING`（`REQ-0285` §3.1.2 双条件成立时由 `REQ-0285` §3.1 接管，本 Plan 不实现）、窗口函数（`OVER`）、`FORBIDDEN_QUERY_SHAPE_KEYS` 内其余禁键、`not`/`expr`/`sql` 过滤键、受保护源自连接与 ≥3 张受保护表均保持永久拒绝；`REQ-0285` 能力不在本 Plan 实现。
9. **Hive 与 KTX 双出口同一白名单**：不得只改 KTX 出口而遗漏 `webui/server/hive/` 分流出口（Phase 0D 实证前不得宣称已覆盖）。
10. **不触碰主工作树与其他 worktree**：实现仅在从最新 `origin/main` 切出的单任务短分支 `feat/req0137-rls-analytical-shapes` 进行；不推送、不合并、不改历史。
11. **Kill-Switch 与 Phase 0 证明标志不得默认 `true`**：开关读取语义为每请求环境变量求值（可注入 env 单测）；证明标志统一命名 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`（本 Plan 涉及 `_A`/`_B`/`_C`/`_D`；`REQ-0285` 的 `_E`/`_F` 不在本 Plan 范围），由部署期固定值与对应能力开关取 AND，不得默认 `true`。
12. **commit 规范**：按 `feat(webui):` / `test(webui):` / `docs(access-control):` 前缀逐任务提交，单任务单提交，不在同一提交混入跨任务改动。

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0137-rls-analytical-shapes`、PR 回 `main`）落地 `REQ-0137`：围绕 RDS（MySQL/PostgreSQL）、Hive、Doris、StarRocks 四类主力引擎（五方言命名：RDS-MySQL、RDS-PG、Hive、Doris、StarRocks），在不弱化 `FinalRows` 行隔离与列级隐藏边界的前提下，实现：
① 经白名单 AST 与权威可见列绑定校验的受控 `measures[].expr`（四引擎只读纯函数与 `IF`/`CASE WHEN`、方言能力矩阵）；
② 受控 `OR/AND` 过滤树与受控字符串 `filters` 归一化为 `CanonicalFilterTree`，再由单一 SQL 字面量序列化器编译为括号化出站字符串；
③ 受控语义层多源关联（Mode A 单受保护事实表 × 无行限维度表；Mode B 双受保护表显式 `INNER JOIN` 双重 canonical 谓词注入，禁止自连接与行放大）；
④ 覆盖 KTX 出口与 Hive 分流出口的同一白名单校验、Explain 一致判定、拒绝码优先级冻结表与四组 Kill-Switch；
将受行权限用户的分析能力拉齐至接近无行权限水平。

## 开工前置

1. **文档与安全门禁**：本条 Spec（v1.0）已于 2026-12-19 完成 S2 终稿确权；仍须取得安全 Owner 独立评审签字，并获得委托人另发的 S3 运行代码开发授权。
2. **基线核对**：先等待同列车前置依赖 `REQ-0252`（统一工具注册表）、`REQ-030-113`（单来源参数规范化）、`REQ-0284`（`orderBy` 别名与统一错误信封）合入 `main`；随后从最新 `origin/main` 开单任务短分支 `feat/req0137-rls-analytical-shapes`，确认基线已包含 `v0.43.0` 的 `REQ-0273`、`REQ-0278`、`REQ-0282` 与上述三项前置依赖；记录批准的基线完整 SHA 与 KTX 版本。前置未合入前不得开分支，也不得用「确认已包含」代替等待。
3. **Phase 0A — 括号化、真实 wire 形态与 KTX 版本门禁（不可跳过）**：
   - 实测 bundled `@kaelio/ktx@0.16.0`（或实际部署版本）在五方言下对 `filters` 多元素字符串数组、嵌套 `OR/AND` 与双源 `S1.<col>` / `S2.<col>` 谓词生成的底层 SQL；确认出站 `filters` 形态为 `[...forcedExprStrings, ...compiledUserFilterStrings]`（每条独立括号包裹），且最终生成 `WHERE (<forced>) AND (<user>)`。
   - 结论与 SQL 文本证据落盘**新建** `docs/access-control/evidence-scoped-analytical-shapes.md`（`evidence-ktx-forced-filters.md` 已标注为 Gate C 历史证据，只保留原签字与矩阵，不追加新证据），并记录被测 KTX 版本哈希。
   - 门禁：仅当证实括号不展平、顺序不被 KTX 重排/去括号时解锁 Task 2 的 `OR` 分支与任务 3 的字符串树编译；否则 `OR` 与字符串归一化在 Proxy 侧保持 fail-closed，不阻断其余任务。
4. **Phase 0B — 字面量转义矩阵（不可跳过）**：在 RDS-MySQL、RDS-PG、Hive、Doris、StarRocks 实测 `sqlLiteralForDialect` 的候选实现（单引号双写 + 反斜杠与输入字符集约束）：确认对含反引号/双引号/单引号/反斜杠/控制字符/超长数值的输入，生成 SQL 在五种 NO_BACKSLASH_ESCAPES 与默认模式下的安全行为；证据落盘；结论决定 `scoped-sql-literal.ts` 的输入禁用字符集（含反斜杠与控制字符）与转义策略。**客户 MJ 基线（2026-12-18，Doris 2.0.14）已提供 `DATE_TRUNC`／`DATE_FORMAT`／`DATEDIFF`／`COALESCE`／`NVL`／`IFNULL`／`CAST` 非法值返回 `NULL` 等只读实证，Phase 0B 须以此为起点，但仍需补齐字面量转义矩阵的负面用例；多列 `COUNT(DISTINCT a, b)` 与 `GROUP_CONCAT` 虽实测可用，v0.44.0 不纳入白名单。**
5. **Phase 0C — 语义层 join 类型/方向实证（不可跳过）**：`webui/server/model.ts::Join` 当前仅有 `{ to, on, relationship: many_to_one|one_to_many|one_to_one, alias?, source? }`，**无 join 类型字段**。需实测 KTX 对语义层 join 生成的 SQL 是 `INNER` 还是 `LEFT`（按 `relationship` 与方向），据此裁决：① Mode A 仅允许 `many_to_one`/`one_to_one`（防行放大）且实证生成 `LEFT`/`INNER`；② Mode B（双受保护表）仅在实证 KTX 生成 `INNER JOIN` 且双源 canonical 前缀谓词同时生效时方可放行；③ 结论不成立则两模式均不得进入 Task 4 实现，仅保留拒绝路径。
6. **Phase 0D — Hive 分流出口能力实证（不可跳过）**：确认 `webui/server/hive/` 出口（`row-policy.ts::normalizeHiveQueryArgs`、`buildHiveForcedFilters`、`buildHiveCompilerQuery`、`ast-check.ts`、`compile-bridge.ts`、`proxy-hook.ts`）能承载括号化字符串数组、树形归一化结果、双源 canonical 前缀与 `sqlLiteralForDialect` 输出；若 Hive 出口使用不同 AST/编译器从而无法等价，则本 Plan 在 Hive 出口保持更严格的 fail-closed 白名单子集，并必须在 Spec §3.4.3 与证据文档中逐项记录。
7. **KTX 版本 CI 门禁**：在 `.github/workflows/lucy-ci.yml` 增加步骤——将实际锁定的 `@kaelio/ktx` 版本与 Phase 0 证据记录的版本比对；不一致则 CI 失败且 Phase 0 证明标志保持 `false`。

## Context for Developer

- **现有校验主链**：`webui/server/proxy/row-policy.ts` `validateProtectedLucyQueryArgs`（:826）→ `FORBIDDEN_QUERY_SHAPE_KEYS`（:809）→ `FORBIDDEN_FILTER_TREE_KEYS`（:820）→ `buildForcedFiltersPayload`（:787）→ `compileForcedFiltersToUpstreamFilterExprs`（:1055）→ `applyLucyQueryForcedFilters`（:1225）与 `isScopeIntersectionEmpty`。当前出站为 `forcedExprStrings` 数组前置；仓库内存在三处并存的仅单引号双写 `sqlLiteral`（`row-policy.ts:1044`、`mcp-proxy.ts:2480`、`hive/row-policy.ts:465`）——必须全部收敛到新增的 `scoped-sql-literal.ts`。
- **Schema、单源推断与入站归一化**：`webui/server/proxy/mcp-proxy.ts` `semanticQueryInputProperties`（:1887）中 `filterRef` 的 `required: ["field"]` 阻断了树形 `{and/or}` 节点；`inferSingleSourceQueryArgs`（:2362，在 `:9425` 先于 `aclCheck` 执行）内 `qualifySqlExpr` 仅含 37 个硬编码 `SQL_WORDS`，必须停止对 `measures[].expr` 做正则改写；`where` 别名（`:6157`）须在 `aclCheck` 之前归一为 `filters`；`normalizeLucyFilterOp` 需补 `not_in`；`normalizeLucyFilterForUpstream`（:2560）目前只接受单叶对象，无行权限路径收到树形 `filters` 时同样须经 `compileFilterTreeToSql` 编译；`invalidFilterFieldReason`（:2777）与 `invalidLucyQueryShapeReason`（:2822）需接入新码与 `CanonicalFilterTree` 形态。
- **多源与源枚举**：`webui/server/proxy/acl.ts` `protectedSources`（:6199–6245；当前 `protectedSources.length > 1` 即拒并落 `:6238`，且 `:6248` 对 `lucy_explain_query` 直接放行未跑 shape 校验），`extractTables`（:3163）、`collectMetricRefs`（:876）、`addTableRefsFromText`（:778）为源枚举既有实现，必须把 `expr` 与归一化字符串 `filters` 中出现的源纳入枚举（INV-07）。
- **权威可见列与声明 measure**：`webui/server/proxy/field-exposure.ts` 的 `trimmed/excluded` 与 `FIELD_EXPOSURE_UNAVAILABLE`（:24）；`scoped-read-source-projection.ts` 的 `buildLocalAuthoritativeSource`（:324）。权威可见列与声明 measure 只能取自本地语义层 + schema 扣减结果，严禁取自上游响应或请求参数；取得失败时 fail-closed。
- **Hive 出口**：`webui/server/hive/row-policy.ts` `normalizeHiveQueryArgs`（:131）、`bindHiveQuerySources`（需补扫 `measures[].expr` 与 `filters`）、`buildHiveForcedFilters`（:294，需支持多源）、`buildHiveCompilerQuery`（:381）、`hive_filter_string_forbidden`（:452）、`sqlLiteral`（:465）；`mcp-proxy.ts` 中 `hiveQueryAuthority`（硬编码 `predefinedMeasuresOnly: true`）与 `maybeWriteHiveDivertedResponse`（`:10511`/`:12624`，当前传 `argsBeforeRewrite`）；配合 `ast-check.ts`、`compile-bridge.ts`（`:577`）、`proxy-hook.ts`。
- **语义层 `Join`**：`webui/server/model.ts` :32–38，`relationship` 为 `many_to_one | one_to_many | one_to_one`，无 join 类型字段（Phase 0C 处理）。
- **错误信封**：`webui/server/proxy/inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` / `KNOWN_PUBLIC_CODES` / `mapReasonCode` 及 `mcp-proxy.ts::publicFailureCode` / `recoveryForPlanningDenial` 需逐行登记新码（类别 `input`，不输出 `retry_same_request` 与同源替换提示，且按 `ADJ-004` 按会话 Profile 派生恢复工具名）。
- **编码约定**：新模块保持零第三方依赖；所有判定函数接受可注入的 `env`/依赖对象以利单测；不做网络/磁盘 I/O；不引入正则黑名单；保持现有注释与命名风格；样式与 lint 以 `webui` 现有脚本为准。

## Codex Direct Prompt

```text
你在 project-lucy 仓库的单任务短分支 feat/req0137-rls-analytical-shapes 上实现 REQ-0137（Spec/Plan 均 v1.0，S2 已确权；须取得安全 Owner 签字与 S3 开发授权后才允许执行）。
必读：docs/specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md（§3.0、§3.1.1、§3.1.2、§3.2、§3.3、§3.4、§3.5、§4）、docs/plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md 的 Non-negotiable boundaries 与 Phase 0A–0D 证据。
硬约束：不改 KTX 源码、不改 VERSION、不改 docs/specs 下的既有合同除非任务明确要求；不弱化任何既有 UAT 防泄露断言；字面量只走 scoped-sql-literal.ts 的 sqlLiteralForDialect；expr 与字符串 filters 必须白名单 AST（禁止正则黑名单）；出站 filters 必须为括号化 SQL 字符串数组（不传对象树、不传原始字符串）；Kill-Switch 默认 false 且全部关闭时与 v0.43.0 拒绝码逐字节一致；隐藏列与未知列同码同文案；Hive 与 KTX 双出口同一白名单；不为通过测试而删除用例或跳过断言。
执行顺序：按 Task 1 → Task 8 串行，每个 Task 结束运行对应单测并单独提交（commit 前缀见各 Task）。
输出要求：逐 Task 汇报改动文件、测试命令与结果、遗留项；若 Phase 0 证据不支持某能力，保持 fail-closed 并在汇报中显式说明，不得擅自放行。
```

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/row-policy.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/hive/row-policy.ts`。
- **建议合入波次**：排在同列车 `REQ-0252`（统一工具注册表）、`REQ-030-113`（单来源参数规范化）与 `REQ-0284`（`orderBy` 别名与统一错误信封）之后作为独立安全波次合入，直接复用单来源字段规范化与统一错误信封，避免与 `v0.43.0` 已合入的 `REQ-0273` / `REQ-0278` / `REQ-0282` 产生冲突或回归。
- **冲突预防**：Task 1 新增独立模块不触碰热点文件共享区间；Task 3/4/6 对 `row-policy.ts`/`mcp-proxy.ts`/`acl.ts` 的改动限定在任务指定的函数区间，禁止顺带重构相邻代码。

## 文件面清单（Files）

| 类型 | 文件 | 涉及符号／区间 | 变更要点 |
|---|---|---|---|
| 新增 | `webui/server/proxy/scoped-sql-literal.ts` | `sqlLiteralForDialect`、`compileFilterTreeToSql`、`assertSafeLiteralInput` | §3.0 字面量安全序列化：按方言转义单引号；输入禁用反斜杠/控制字符/超长数值；统一 `LIKE` 通配符处理；严禁裸 `replaceAll` 双写 |
| 新增 | `webui/server/proxy/scoped-expr-guard.ts` | `parseAndValidateScopedMeasureExpr`、`parseScopedMeasureExprAst`、`serializeScopedExprAstCanonically`、`WindowNode`（预留） | §3.1.1 白名单分词 + 递归下降 AST（强制顶层含聚合函数）；§3.1.2 权威可见列绑定（`declaredVisibleMeasures` 默认关闭待实证）；§3.4.1 方言矩阵；复杂度上限；`OVER` 在 v0.44.0 为黑名单关键字（预留 AST 节点供 `REQ-0285` 同构扩展） |
| 新增 | `webui/server/proxy/scoped-filter-guard.ts` | `CanonicalFilterTree`（类型）、`normalizeAndValidateScopedFilters`、`parseAndNormalizeScopedFilterString`、`compileCanonicalFilterTreeToSql` | §3.2.2 规范 op 集（含 `not_in`）；§3.2.3 字符串归一化（深度 ≤3、叶子 ≤20、超长 ≤512/Token ≤128/括号 ≤16）；隐藏列/未知列同码；树/字符串绝不透传 |
| 修改 | `webui/server/proxy/row-policy.ts` | `sqlLiteral`（:1044）、`compileForcedFiltersToUpstreamFilterExprs`（:1055）、`applyLucyQueryForcedFilters`（:1225）、`validateProtectedLucyQueryArgs`（:826）、`isScopeIntersectionEmpty`、`FORBIDDEN_QUERY_SHAPE_KEYS`（:809）、`FORBIDDEN_FILTER_TREE_KEYS`（:820） | 旧 `sqlLiteral` 委托/删除到 `scoped-sql-literal.ts`；`applyLucyQueryForcedFilters` 输出 `[...forcedExprStrings, ...compiledUserFilterStrings]` 且每条括号包裹；`isScopeIntersectionEmpty` 适配 `CanonicalFilterTree` 顶层 `AND` 叶子；接入 filter guard；**`FORBIDDEN_FILTER_TREE_KEYS` 必须从 `{or, and, not, expr, sql}` 收窄为 `{not, expr, sql}`（或在受控树开关打开时跳过 `or`/`and`），否则 §3.2 的树形 filters 无法到达编译层**；`FORBIDDEN_QUERY_SHAPE_KEYS` 8 键在 Phase 0A 证明前保持不变 |
| 修改 | `webui/server/proxy/mcp-proxy.ts` | `semanticQueryInputProperties`（:1887，`filterRef` 支持树形 `and/or`）、`inferSingleSourceQueryArgs`（:2362，停止正则 `qualifySqlExpr` 改写 `measures[].expr`）、`normalizeLucyFilterOp`（补 `not_in`）、`normalizeLucyFilterForUpstream`（:2560）、`lucyQueryUpstreamArgs`（:2588）、`sqlLiteral`（:2480）、`invalidFilterFieldReason`（:2777）、`invalidLucyQueryShapeReason`（:2822）、`where` 归一（:6157）、`hiveQueryAuthority`、`maybeWriteHiveDivertedResponse`（:10511/:12624） | `filterRef` 改为 `oneOf: leaf | and/or`（required `field` 仅对叶子）；`where` 在 `aclCheck` 前归一为 `filters`；字符串/树归一化交给 `scoped-filter-guard.ts`（无行权限树形同样编译为括号化 SQL 字符串）；旧 `sqlLiteral` 委托；Hive 分流传入编译后产物与条件 `predefinedMeasuresOnly`；新码接入 |
| 修改 | `webui/server/proxy/acl.ts` | `protectedSources`（:6199–6245）、`extractTables`（:3163）、`collectMetricRefs`（:876）、`addTableRefsFromText`（:778） | Mode A/B 条件放行（仅 Phase 0C 证明后）；双受保护表各自注入 canonical 谓词；≥3 保护源/自连接/别名复用/非等值 `on`/隐藏 `on` 列一律拒绝；`expr`/归一化字符串中出现的源纳入枚举（INV-07） |
| 修改 | `webui/server/proxy/field-exposure.ts`、`webui/server/proxy/scoped-read-source-projection.ts` | `FIELD_EXPOSURE_UNAVAILABLE`（:24）、`trimmed/excluded`、`buildLocalAuthoritativeSource`（:324） | 提供权威可见列与声明 measure 的只读查询接口给 expr/filter guard；失败即 `field_exposure_unavailable` fail-closed；隐藏列与未知列同码同文案 |
| 修改 | `webui/server/proxy/inquiry-feedback.ts` | `LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode` | 登记 `measures_expr_unsafe_on_scoped`、`measures_expr_function_unsupported_on_dialect`、`filters_string_unsafe_on_scoped`、`filters_literal_unsafe_on_scoped`、`filters_tree_unsafe_on_scoped`；类别 `input`，无 `retry_same_request`，恢复工具名按 `ADJ-004` 依会话 Profile 派生 |
| 修改 | `webui/server/proxy/row-policy.ts` / `mcp-proxy.ts`（Explain 与审计） | `lucyExplainQuery`（`:10511` 本地显式调用 `validateProtectedLucyQueryArgs`）、`shape_mode` 审计 | §3.5.1/§3.5.5：同校验链、脱敏 `forcedPredicateAst`、多源分源摘要、`shape_mode` 枚举、`wouldDeny` |
| 修改 | `webui/server/hive/row-policy.ts` | `normalizeHiveQueryArgs`（:131）、`bindHiveQuerySources`、`buildHiveForcedFilters`（:294，支持多源）、`buildHiveCompilerQuery`（:381）、`hiveScopeContradiction`、`hive_filter_string_forbidden`（:452）、`sqlLiteral`（:465） | §3.4.3 Hive 出口专项：删除手写 `sqlLiteral` 委托 `sqlLiteralForDialect`；`bindHiveQuerySources` 补扫 `expr`/`filters`；字符串过滤归一化后编译；拒绝码与 Proxy 同码同文案、未知/隐藏列同码 |
| 修改 | `webui/server/hive/ast-check.ts`、`compile-bridge.ts`、`proxy-hook.ts` | AST 判定与查询装配（含 `compile-bridge.ts:577` `predefined_measures_only`） | 白名单子树与 `sqlLiteralForDialect` 输出在 Hive 出口等价；能力不足时子集 fail-closed（Phase 0D 记录） |
| 只读核对 | `webui/server/model.ts` | `Join`（:32–38） | Phase 0C 结论记录；除非评审通过不扩张 `Join` 类型 |
| 新增 | `webui/server/proxy/__fixtures__/dialect-matrix.json` | 方言矩阵单一事实源（Q4） | Spec §3.4.1 A/B 两组 + `REQ-0285` §3.2.5 的机器可读版本；单测由 fixture 驱动「支持 → 放行 / 不支持或未证明 → 方言不支持码」双向断言；Phase 0 逐格回填 |
| 修改 | `webui/server/proxy/row-policy.ts` / `mcp-proxy.ts`（开关与证明标志） | 四组 `LUCY_RLS_CONTROLLED_*_ENABLED`、`LUCY_RLS_PHASE0_A_PROVEN` / `_B_PROVEN` / `_C_PROVEN` / `_D_PROVEN` | 开关与证明标志均默认 `false`、每请求 env 求值（可注入 env 单测）、证明标志与对应能力开关取 AND；命名规则见 Spec §3.5.4（`_GATE_A_`/`_GATE_B_` 作废） |
| 新增测试 | `webui/server/proxy/scoped-sql-literal.test.ts`、`scoped-expr-guard.test.ts`、`scoped-filter-guard.test.ts`、`dialect-matrix.test.ts` | — | 字面量转义矩阵、AST 白名单/注入对抗、树与字符串归一化、拒绝码优先级 |
| 修改测试 | 既有 `row-policy*.test.ts`、`mcp-proxy*.test.ts`、`acl*.test.ts`、`hive/*.test.ts` | 对应新增用例 | 覆盖 SC-01–SC-16 单测与回归（含 `planLucyDetailQuery` 与 `inferSingleSourceQueryArgs` 边界）；不改弱既有断言 |
| 修改 | `webui/docs/99-access-control-p1-row-policy-spec.md` | §5.2/§5.3/§6 | 引用 Spec §3.0–§3.5 契约与拒绝码冻结表；不弱化防泄露断言 |
| 修改 | `docs/access-control/adr-upstream-forced-predicate.md` | §4.1/§5.1 | `D-FP-06`（`op` 集与字面量序列化）、`D-FP-08`、args 形状表、`NR-01/02/04/05/07/08`、`BY-02/03/04/12/13/14` 判定口径 |
| 修改 | `docs/specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md` | §4.3/SC-05 | 拒绝码冻结表与 `InquiryFeedback` 文案登记新码（旧码关闭开关时逐字节一致） |
| 修改 | `docs/qa/uat/suites/row-policy-finance-scenario/cases.md` | `UAT-ROW-04/05` | 区分"合法受控形态"与"越权旁路形态"；既有核心防泄露断言不得弱化 |
| 新增 | `docs/access-control/evidence-scoped-analytical-shapes.md` | Phase 0A/0B/0C/0D 证据 | 新建证据文档（`evidence-ktx-forced-filters.md` 为 Gate C 历史证据，不追加）；SQL 文本、KTX 版本哈希、五方言/双出口结果 |
| 更新/执行 | `docs/qa/uat/suites/rls-analytical-shapes/suite.md`、`cases.md`、`fixtures.md`；新增 `runs/` | `UAT-SUITE-RLS-ANALYTICAL-SHAPES` | 已登记套件按 S3 实测结果更新并落盘 `runs/` 跑次报告（`lean` 夹具档；`suite-faces.json` 与 `INDEX.md` 已同步登记） |
| 修改 | `.github/workflows/lucy-ci.yml` | KTX 版本锁步骤 | Phase 0A 记录版本与实际锁定版本比对；漂移即失败且证明标志保持 `false` |
| 修改 | `docs/governance/test-layers-and-release-gates.md` | §2 Current Commands、§8 CI Mapping | 登记 KTX 版本锁命令/CI 步骤（落盘清单第 8 条）；若仅现有 job 内步骤，写明 job 名与命令 |
| 修改 | `docs/releases/v0.44.0-scope.md`、需求池条目、索引 | 版本与摘要 | 同步 v1.0 与 S2 确权状态 |

## 实施任务拆分（S2 已确权；待安全 Owner 评审与 S3 开发授权后执行）

### Task 1：方言感知字面量安全序列化模块

- **Files**：新增 `webui/server/proxy/scoped-sql-literal.ts`、`scoped-sql-literal.test.ts`；修改 `webui/server/proxy/row-policy.ts`（`sqlLiteral` :1044、`compileForcedFiltersToUpstreamFilterExprs` :1055）、`webui/server/proxy/mcp-proxy.ts`（`sqlLiteral` :2480、`normalizeLucyFilterForUpstream` :2560 中的 `sqlLiteral` 调用点）、`webui/server/hive/row-policy.ts`（`sqlLiteral` :465）。
- **Steps**：按 Spec §3.0 与 Phase 0B 结论实现 `sqlLiteralForDialect`（单引号双写 + 反斜杠/控制字符/超长数值输入拒绝）、`assertSafeLiteralInput`、`compileFilterTreeToSql`；把三处旧 `sqlLiteral` 全部改为委托到新模块并删除重复实现；实现 `LIKE` 与 `contains`/`starts_with`/`ends_with` 的 `%`/`_` 处理规则（后三者遇 `%`/`_` 拒绝，见 §3.0 第 3 条）；不改任何拒绝码。
- **Expected**：旧测试行为不变（关闭开关时不改变任何既有拒绝码与文案）；新增单测覆盖反斜杠逃逸、单引号双写、控制字符、超长数值、LIKE 通配符与五方言转义断言。
- **Commit**：`feat(webui): add dialect-aware scoped SQL literal serializer`

### Task 2：受控 `measures[].expr` 白名单 AST 与权威可见列绑定

- **Files**：新增 `webui/server/proxy/scoped-expr-guard.ts`、`scoped-expr-guard.test.ts`、`webui/server/proxy/__fixtures__/dialect-matrix.json`、`dialect-matrix.test.ts`；修改 `webui/server/proxy/field-exposure.ts`、`scoped-read-source-projection.ts`、`row-policy.ts`（`validateProtectedLucyQueryArgs` :826）、`mcp-proxy.ts`（`inferSingleSourceQueryArgs` :2362）。
- **Steps**：实现白名单词法 + 递归下降 AST（标准聚合、`CASE WHEN`/`IF`、比率、只读纯函数、`CAST`，**强制顶层含至少一个白名单聚合函数**）；改造 `inferSingleSourceQueryArgs` 停止对 `measures[].expr` 使用正则 `qualifySqlExpr`，由 AST 列绑定完成单源前缀限定；接入 `field-exposure` 权威可见列（`declaredVisibleMeasures` 未实证前默认关闭，`field_exposure_unavailable` fail-closed）；创建并读取 `__fixtures__/dialect-matrix.json`（不在代码中硬编码支持/不支持）：A 组仅含五方言真交集，B 组例外项按矩阵返回方言不支持码（RDS-MySQL 不支持 `CAST AS INT/INTEGER/BIGINT/VARCHAR/TIMESTAMP`；Hive 的 `CHAR_LENGTH` 存在版本差异，未实证前拒绝，`LEFT`/`RIGHT` 保留 A 组；RDS-PG 不支持 `IF`/`IFNULL`/`NVL`/`NDV`/`DATE_FORMAT`/`CAST AS DOUBLE`/`DATEDIFF`/`DATE_DIFF`；B 组「待 Phase 0 实证」项未回填前一律返回方言不支持码）；按客户 MJ 基线（2026-12-18，Doris 2.0.14）回填形态 A 的实测项，**多列 `COUNT(DISTINCT a, b)` 与 `GROUP_CONCAT` 不纳入 v0.44.0 白名单**，`CAST` 非法值返回 `NULL` 须按 §3.1.1 防污染（禁止包裹用户可控字符串字面量）；禁词表须包含 `ILIKE`/`TRY_CAST`/`PIVOT`/`ARRAY_AGG`/`STRUCT`/`VARIANT`；实现复杂度上限与 `OVER` 等禁词拒绝；接入 `LUCY_RLS_CONTROLLED_EXPR_ENABLED`（默认 false；关闭时维持 `measures_expr_forbidden_on_scoped`）；隐藏列与未知列同码同文案。
- **Expected**：SC-01–SC-05 对应单测通过；单源 `SUM(profit) / NULLIF(SUM(sales), 0)`、`CAST(x AS DECIMAL(10,2))` 不被 `inferSingleSourceQueryArgs` 破坏；关闭开关时与 `v0.43.0` 逐字节一致；`expr` 含子查询/注释/分号/`::`/窗口/纯非聚合标量全部拒绝。
- **Commit**：`feat(webui): add scoped measure expr AST guard with visible-column binding`

### Task 3：受控过滤树、字符串归一化与入站 Schema

- **Files**：新增 `webui/server/proxy/scoped-filter-guard.ts`、`scoped-filter-guard.test.ts`；修改 `webui/server/proxy/mcp-proxy.ts`（`semanticQueryInputProperties` :1887、`normalizeLucyFilterOp`、`normalizeLucyFilterForUpstream` :2560、`invalidFilterFieldReason` :2777、`invalidLucyQueryShapeReason` :2822、`where` 提前归一 :6157）、`webui/server/proxy/row-policy.ts`（`validateProtectedLucyQueryArgs` :826、`isScopeIntersectionEmpty`、`applyLucyQueryForcedFilters` :1225）。
- **Steps**：`filterRef` Schema 支持树形 `and/or`（required `field` 仅对叶子）；在 `aclCheck` 前完成 `where`→`filters` 提前归一；扩展 `LucyFilterOp` 与 `normalizeLucyFilterOp` 支持 `not_in`；实现 `CanonicalFilterTree` 归一化（深度 ≤3、叶子 ≤20、规范 op 含 `not_in`、空逻辑组/非法 op/`is_null` 带值/`in` 超 32 项或含 `null` 拒绝）；实现字符串 `filters` 白名单解析并重写为树（绝不透传原文）；实现 `compileCanonicalFilterTreeToSql` 与 `applyLucyQueryForcedFilters` 出站 `[...forced, ...user]` 括号化数组（无行权限路径收到树形 `filters` 同样编译为括号化 SQL 字符串）；更新 `isScopeIntersectionEmpty` 支持从 `CanonicalFilterTree` 顶层 `AND` 叶子抽取确定性 `=`/`in` 约束；接入 `LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED` 与 `LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED`；Phase 0A 未证明时 `OR` 与字符串归一化 fail-closed；§3.5.3 第 2 行仅覆盖 `FORBIDDEN_QUERY_SHAPE_KEYS` 实际 8 键，Phase 0A 逐项实测 `groupBy`/`group_by`/`where` 在受保护源上的行为并留证。
- **Expected**：SC-06–SC-08 对应单测通过；`where` 别名无法绕过受控校验；出站 `filters` 文本断言与 Phase 0A 证据一致；`1=1`、子查询、注释、隐藏列、列比列、超长输入全部拒绝；关闭开关时旧码逐字节一致。
- **Commit**：`feat(webui): normalize scoped filters into canonical tree and compile with serializer`

### Task 4：受控语义层多源关联（Mode A / Mode B）

- **Files**：修改 `webui/server/proxy/acl.ts`（`protectedSources` :6199–6245、`extractTables` :3163、`collectMetricRefs` :876、`addTableRefsFromText` :778）、`webui/server/proxy/row-policy.ts`；新增/修改 `acl*.test.ts`。
- **Steps**：按 Phase 0C 结论实现（仅证明通过时解锁）：Mode A 单受保护事实表 × 至多 2 张无行限维度表，仅 `many_to_one`/`one_to_one`，维表须 `FinalRows = TRUE` 且已授权；Mode B 至多 2 张受保护表显式 `INNER JOIN`，分别构建带 canonical 前缀的 `FinalRows` 并以顶层 `AND` 同时注入（任一为空即 `row_policy_forced_filters_empty`）；继续拒绝 ≥3 张受保护表、双受保护表 `LEFT`/`RIGHT`、未声明临时 `JOIN`、`RIGHT`/`FULL`/`CROSS`、受保护源自连接/别名复用、非等值 `on`、`on` 引用隐藏列、总表数 >3；把 `expr`/归一化字符串 `filters` 中出现的源纳入源枚举（INV-07）；接入 `LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED`。
- **Expected**：SC-09–SC-11 对应单测通过；双源出站 `filters` 同时含两个 canonical 前缀谓词；任一谓词为空即拒（不返回全行）；关闭开关时多源一律 `row_policy_query_shape_forbidden`。
- **Commit**：`feat(webui): add controlled multi-source join modes with dual forced predicates`

### Task 5：Hive 分流出口对齐

- **Files**：修改 `webui/server/hive/row-policy.ts`（`normalizeHiveQueryArgs` :131、`bindHiveQuerySources`、`buildHiveForcedFilters` :294、`buildHiveCompilerQuery` :381、`hiveScopeContradiction`、`hive_filter_string_forbidden` :452）、`webui/server/hive/ast-check.ts`、`compile-bridge.ts`（:577）、`proxy-hook.ts`、`webui/server/proxy/mcp-proxy.ts`（`hiveQueryAuthority`、`maybeWriteHiveDivertedResponse` :10511/:12624）；新增/修改 `hive/*.test.ts`。
- **Steps**：按 Phase 0D 结论对齐：`maybeWriteHiveDivertedResponse` 传递经 Proxy 归一化校验后的产物而非裸 `argsBeforeRewrite`；`bindHiveQuerySources` 补扫 `measures[].expr` 与 `filters`；`buildHiveForcedFilters` 支持 Mode A/B 多受保护源；`hiveQueryAuthority.predefinedMeasuresOnly` 仅在 `LUCY_RLS_CONTROLLED_EXPR_ENABLED && LUCY_RLS_PHASE0_D_PROVEN` 且 AST 校验通过时按实证结论放宽；字符串 `filters` 归一化后编译、树形出站与 KTX 出口同构、拒绝码与 Proxy 同码同文案（含隐藏列/未知列不可区分）、强制谓词仍在 `WHERE`；补 `planLucyDetailQuery` 与 Hive 分流/`lucy_explain_query` 边界回归断言；能力不足处保留更严格 fail-closed 子集并在证据文档记录。
- **Expected**：SC-12 与 SC-14 中 Hive 出口对应断言通过；同一恶意请求在 KTX 与 Hive 两出口返回同码同文案；既有 Hive 行集断言全绿。
- **Commit**：`feat(webui): align hive row-policy exit with scoped analytical guards`

### Task 6：Explain、Kill-Switch、拒绝码优先级与审计标签

- **Files**：修改 `webui/server/proxy/inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode`）、`webui/server/proxy/acl.ts`、`webui/server/proxy/mcp-proxy.ts`（`lucyExplainQuery` :10511、`publicFailureCode`、`recoveryForPlanningDenial`）、`webui/server/proxy/row-policy.ts`；对应测试。
- **Steps**：在 `mcp-proxy.ts::lucyExplainQuery` 本地入口显式调用同一 `validateProtectedLucyQueryArgs` 校验链（弥补 `acl.ts:6248` 直放行），支持多受保护表脱敏 `forcedPredicateAst` 与 `wouldDeny`；实现四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 证明标志（默认均 `false`、每请求 env 求值、可注入 env、证明标志与对应开关取 AND；命名按 Spec §3.5.4 / Q1，不得引入 `_GATE_A_`/`_GATE_B_` 别名）；实现 §3.5.3 冻结表 1–12 行的首命中顺序与五类新拒绝码；在 `inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY`/`KNOWN_PUBLIC_CODES` 登记 5 个新码（类别 `input`、无 `retry_same_request`，恢复工具名按 `ADJ-004` 依会话 Profile 派生）；实现 `shape_mode` 枚举；审计脱敏（不记策略字面值、隐藏列名、原始 `expr`/`filters` 明文）。
- **Expected**：SC-12（方言与裁剪回归）、SC-13、SC-16 对应单测通过；§3.5.3 每行均有独立断言（含隐藏列/未知列同码与首命中顺序）；四组开关全关时 SC-13 与 `v0.43.0` 等价回归通过。
- **Commit**：`feat(webui): wire rls analytical reject codes, kill switches and explain diagnostics`

### Task 7：合同文档同步修订

- **Files**：修改 `webui/docs/99-access-control-p1-row-policy-spec.md` §5/§6、`docs/access-control/adr-upstream-forced-predicate.md` §4.1/§5.1、`docs/specs/lucy-20261216-row-policy-scoped-metadata-main-path-spec.md` §4.3/SC-05、`docs/qa/uat/suites/row-policy-finance-scenario/cases.md`（`UAT-ROW-04/05`）、`docs/governance/test-layers-and-release-gates.md`；新增 `docs/access-control/evidence-scoped-analytical-shapes.md`。
- **Steps**：逐项落盘 Spec §5 修订清单（不改弱既有防泄露断言；拒绝码冻结表保留旧码关闭时逐字节一致；ADR 的 `NR`/`BY` 判定口径同步）；把 Phase 0A–0D 证据写入证据文档（含 KTX 版本哈希与 SQL 文本）。
- **Expected**：文档内拒绝码与 §3.5.3 一致、跨文档无漂移；`npm run lint:spec-docs` 通过。
- **Commit**：`docs(access-control): sync row policy contracts for controlled analytical shapes`

### Task 8：UAT 套件与 CI 门禁

- **Files**：更新 `docs/qa/uat/suites/rls-analytical-shapes/suite.md`、`cases.md`、`fixtures.md` 并新增 `runs/` 跑次记录；修改 `.github/workflows/lucy-ci.yml`；如有需要修改 `webui` 测试配置。
- **Steps**：编写覆盖 SC-01–SC-16 的隔离 Docker UAT 套件（`UAT-SUITE-RLS-ANALYTICAL-SHAPES`），覆盖 RDS-MySQL/RDS-PG/Hive/Doris/StarRocks 五方言与 KTX/Hive 双出口；加入 KTX 版本锁步骤与 Kill-Switch 默认值检查；编写既有三套行权限 UAT 的全量回归执行记录。
- **Expected**：隔离 Docker 实跑 SC-01–SC-16 全绿（0 跨行、0 跨表、0 隐藏列泄露）；`UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA` 全量 PASS；CI 门禁生效且默认值断言通过。
- **Commit**：`test(webui): add rls analytical shapes uat suite and ktx version lock`

## 验收与对抗矩阵

- **单测与对抗测试**：覆盖五方言白名单 AST 正向用例、`expr`/字符串 `filters` 注入对抗（`1=1`、子查询、注释、隐藏列、反斜杠与引号转义）、`OR` 旁路对抗、双受保护表 `INNER JOIN` 双重行过滤及越权 `JOIN` 变体拒绝、拒绝码优先级逐行断言、Kill-Switch 回退、隐藏列与未知列不可区分。
- **隔离 Docker UAT**：新建 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 跑通 Spec SC-01–SC-16（0 跨行、0 跨表、0 隐藏列泄露），并全量回归 `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`；KTX 与 Hive 双出口均覆盖。

## 风险与缓解

- **四引擎方言解析差异（Parser Differential）**：严格最小白名单分词 + 递归下降 AST（禁止正则黑名单），不放开正则函数与系统 UDF，解析异常一律 fail-closed，并在五方言实测代表 SQL；方言矩阵（Spec §3.4.1）逐项登记不支持项。
- **字面量转义差异（反斜杠模式）**：由 `scoped-sql-literal.ts` 单一序列化器 + Phase 0B 矩阵缓解；输入禁用反斜杠与控制字符；禁止裸 `replaceAll` 双写；旧 `sqlLiteral` 全部收敛。
- **字符串 `filters` 透传风险**：绝不透传原始字符串，强制先 AST 解析归一化为 `CanonicalFilterTree` 再由 `compileFilterTreeToSql` 编译为括号化 SQL。
- **过滤树/多元素 `filters` 被上游展平**：Phase 0A 实证 + KTX 版本 CI 门禁；未证明时 `OR` 与字符串归一化 fail-closed。
- **双受保护表 `JOIN` 语义漂移与行放大**：Phase 0C 实证 KTX 输出 `INNER` 方可放行 Mode B；Mode A 限 `many_to_one`/`one_to_one`；禁止受保护源自连接与别名复用。
- **Hive 出口漂移**：Phase 0D 实证 + 双出口同码同文案断言（SC-14）。
- **可见列权威缺失**：`field_exposure_unavailable` 时 fail-closed，不降级为"无隐藏列"。
- **线上紧急回退**：四组独立 Kill-Switch（`LUCY_RLS_CONTROLLED_*_ENABLED`，默认 `false`）支持按能力关闭后行为等价 `v0.43.0`；Phase 0 证明标志与开关取 AND。
- **KTX 升级推翻实证**：CI 版本锁；版本漂移则证明标志保持 `false` 且 CI 失败。
- **跨 Spec 命名与措辞漂移**：证明标志统一为 `LUCY_RLS_PHASE0_<LETTER>_PROVEN`（本 Plan 用 `_A`–`_D`，`REQ-0285` 用 `_E`–`_F`）；`having` 例外只在 Spec 的六处统一括注中登记（闭口层级 / INV-04 / §3.3.4 / §3.5.3 第 2 行 / §4 / SC-11）；Reviewer Checklist 已含跨 Spec 一致性核对项。

## 完成定义

- [x] Phase 0A（括号化 + wire + KTX 版本）、0B（字面量转义）、0C（语义 join 类型/方向与双源前缀）、0D（Hive 出口能力）证据落盘，且安全 Owner 完成独立评审签字；（2026-12-20：[跑次报告 §5](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md) · [证据台账 §3](../access-control/evidence-scoped-analytical-shapes.md) · [签字记录](../reviews/2026-12-20-req0137-security-owner-signoff-record.md)；F-02/F-03 字面差异保留 Finding）
- [x] Task 1–8 代码、合同文档与 UAT 套件全部落地且无未授权改动（不改 `VERSION`，不改 KTX 源码，不触碰主工作树）；
- [x] `npm run lint:spec-suite`、`npm run lint:spec-docs`、`npm run lint:status-vocab`、`npm run lint:version`、`spec-and-webui`、`docker-smoke` 及 `ci-required` 全绿；K8s 门禁仅在明确发布取证/客户交付任务中另行执行，不纳入日常功能完成定义；（2026-12-20：本地 lint／typecheck 全 exit 0；PR #165 CI run `50555867146` 全绿，见[收口记录 §6](../reviews/2026-12-20-req0137-s5-closure-record.md)）
- [ ] 隔离 Docker 环境实跑 SC-01–SC-16 与既有三套行权限 UAT 套件全 PASS，零跨行／零跨表／零隐藏列泄露；KTX 与 Hive 双出口均覆盖；（**未全勾**：SC-01–SC-16 与 KTX/Hive 双出口已 PASS；既有三套行权限 UAT 未在本隔离栈端到端重跑，见 Finding F-06）
- [x] 四组 Kill-Switch 与四个 Phase 0 证明标志（`LUCY_RLS_PHASE0_A/B/C/D_PROVEN`）默认均 `false` 且全部关闭时 SC-13 等价回归通过；命名与 Spec §3.5.4 及 `REQ-0285` 的 `_E`/`_F` 一致；KTX 版本锁 CI 步骤生效；（2026-12-20：legacy 10/10 PASS、`lint:ktx-rls-lock` exit 0）
- [ ] `lucy_explain_query` 与 `lucy_query` 对隐藏列/未知列返回完全一致响应；审计不含明文与字面值。（隐藏列/未知列同码同文案含 explain 不可区分已由 RAS-04 实测；审计脱敏未在本轮 UAT 单独断言，留待评审复核）

## Final Verification Checklist

- [x] 单测：`cd webui && npx vitest run server/proxy/scoped-sql-literal.test.ts server/proxy/scoped-expr-guard.test.ts server/proxy/scoped-filter-guard.test.ts server/proxy/row-policy*.test.ts server/proxy/acl*.test.ts server/hive/*.test.ts` 全绿；（2026-12-20 3 files / 18 tests PASS；另 21 文件 / 215 tests PASS）
- [x] 类型检查：`cd webui && npm run typecheck` 通过；
- [x] 文档门禁：`npm run lint:spec-suite`、`npm run lint:spec-docs`、`npm run lint:status-vocab`、`npm run lint:inventory-stage`、`npm run lint:version` 全绿；（2026-12-20 复跑全 exit 0）
- [ ] 隔离 Docker：`UAT-SUITE-RLS-ANALYTICAL-SHAPES`（SC-01–SC-16）＋既有三套行权限 UAT 全 PASS，跑次记录落盘 `docs/qa/uat/suites/rls-analytical-shapes/runs/`；（**未全勾**：本套件三模式全 PASS 已落盘；既有三套行权限 UAT 未端到端重跑，见 Finding F-06）
- [x] Kill-Switch 与证明标志默认值检查：四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 与四个 `LUCY_RLS_PHASE0_A/B/C/D_PROVEN` 默认均 `false`，全关时与 `v0.43.0` 拒绝码/文案逐字节一致；方言矩阵 fixture（`__fixtures__/dialect-matrix.json`）与 Spec §3.4.1 / `REQ-0285` §3.2.5 双向一致；（2026-12-20：legacy 10/10、`dialect-matrix.test.ts` 通过）
- [x] KTX 版本锁 CI 步骤存在且与证据文档记录版本一致；（`lint:ktx-rls-lock` exit 0，`KTX_VERSION=0.16.0`）
- [x] `git status --porcelain` 仅含本任务预期文件，无未跟踪临时产物。

## Reviewer Checklist

- [ ] **跨 Spec/跨 Plan 用词一致性**：拒绝码、`shape_mode` 枚举、引擎五方言命名（RDS-MySQL、RDS-PG、Hive、Doris、StarRocks）、`LUCY_RLS_CONTROLLED_*_ENABLED` 与 Phase 0 证明标志命名（`LUCY_RLS_PHASE0_<LETTER>_PROVEN`：本 Plan `_A`–`_D`、`REQ-0285` `_E`–`_F`，不得出现 `_GATE_A_`/`_GATE_B_` 别名）在 Spec §3.5.3/§3.5.4/§3.5.5、Plan 文件面、`REQ-0285` Spec §3.6、`Spec 99`、ADR 之间无漂移；`having` 例外在 Spec 六处括注与 `REQ-0285` §3.1 之间口径一致；
- [ ] **方言矩阵单一事实源**：Spec §3.4.1 A/B 两组、`REQ-0285` §3.2.5 与 `__fixtures__/dialect-matrix.json` 三者内容一致；单测双向断言由 fixture 驱动，未证明格无实现侧默认 `true`；
- [ ] **wire 形态对得上**：Plan/实现与 Spec §3.2.1（`[...forcedExprStrings, ...compiledUserFilterStrings]`、括号包裹）及 `applyLucyQueryForcedFilters` 真实出站一致；不存在"对象树直传上游"的残留假设；
- [ ] **安全边界未被弱化**：隐藏列与未知列同码同文案（含 `lucy_explain_query` 与 Hive 出口）；四组开关关闭时逐字节等价 `v0.43.0`；无内存后过滤；不放开子查询/`HAVING`/窗口/自连接/≥3 保护源；
- [ ] **字面量单源**：仓库内不再存在第二套手写单引号双写；所有字面量经 `sqlLiteralForDialect`；反斜杠与控制字符被拒绝；
- [ ] **Schema 与运行时校验分离**：`filterRef` 树形 schema 与 `validateProtectedLucyQueryArgs` 运行时判定一致；客户端伪造不受 Schema 限制；
- [ ] **Hive 出口覆盖**：`normalizeHiveQueryArgs`、`buildHiveCompilerQuery`、`ast-check.ts` 与 KTX 出口同白名单；Phase 0D 证据存在；
- [ ] **join 类型实证**：Mode B 仅在 Phase 0C 证明 KTX 输出 `INNER` 后存在正向路径；Mode A 限 `many_to_one`/`one_to_one`；自连接/别名复用被拒；
- [ ] **Linter 能力核对**：运行 `lint:spec-suite`/`lint:spec-docs` 等实际输出（不只看文档声称）；确认这些 linter 不能覆盖安全逻辑，对抗逻辑必须有单测与 UAT 断言支撑；
- [ ] **commit 规范**：逐任务提交前缀正确（`feat(webui):`/`test(webui):`/`docs(access-control):`），单提交内无跨任务混改；未改 `VERSION` 与 KTX；
- [ ] **证据与授权**：Evidence 文档含 Phase 0A–0D SQL 文本与 KTX 版本哈希；安全 Owner 评审签字与 S3 开发授权已发生才允许出现运行时代码改动；
- [ ] **工作树纪律**：仅在独立 worktree/短分支改动，主工作树与其它 worktree 未被触碰；未推送远端。
