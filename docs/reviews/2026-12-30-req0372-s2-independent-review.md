# REQ-0372 S2 独立对抗终审与闭合记录

| 元数据 | 内容 |
|---|---|
| 评审对象 | `REQ-0372`（指标绑定规范来源输出、`data_query_run` 字符串过滤前缀规范化、上游错误留痕与 `op=between` 契约对齐） |
| 关联文档 | [需求正文](../backlog/entries/REQ-0372-string-filter-prefix-and-between-contract.md) · [Spec v1.0](../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [Plan v1.0](../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md) · [UAT 套件](../qa/uat/suites/req0372-string-filter-prefix-and-between/suite.md) |
| 评审日期 | 2026-12-30（Asia/Shanghai） |
| 评审方式 | 独立只读对抗评审子代理（对照 `main` `f6e21572b` 源码逐行核验）＋ 逐项闭合复核 |
| 最终结论 | **PASS（S2 终稿确权，全部 5 Blocker / 5 Major / 3 Minor 已闭合；未授予 S3 开发授权）** |

## 1. 评审轮次概览

| 轮次 | 结论 | 发现统计 | 说明 |
|---|---|---|---|
| R1（首轮独立对抗终审） | **BLOCKED** | 5 Blocker · 5 Major · 3 Minor | 对照 `acl.ts`、`mcp-proxy.ts`、`scoped-filter-guard.ts`、`query-guardrails.ts`、`metric-tools.ts`、`caliber-binding.ts`、`query-artifact-capture.ts`、`inquiry-feedback.ts` 等源码逐行核验，精准发现执行序、安全净化、闭集枚举、四画像复合子面与台账镜像缺口 |
| R2（闭合修订复核） | **PASS（S2 确权）** | 0 阻断残留 | 全部 13 条意见在 Spec v1.0、Plan v1.0、需求正文、UAT 套件与三台账镜像中逐条闭合，并通过全套机器门禁校验 |

## 2. 逐项审查意见与闭合追踪

| # | 级别 | 审查项与代码核对依据 | 闭合修订动作 | 状态 |
|---|---|---|---|---|
| B1 | Blocker | RLS `scoped-filter-guard` 在 `aclCheck` 内执行（`acl.ts:6953`），若 `between` 留到 ACL 后展开将导致 SC-05 ③ 必败；且 `mcp-proxy.ts:11567` 用 `decision.normalizedArgs` 覆写 `toolArgs`、`validateUnprotectedLucyFilterSemantics`（`:11121`）早于 `normalizeSchemaPrefixedFieldRefs`（`:11142`） | Spec §2.1 & 伪代码将纯语法 `validateAndExpandBetweenFilters`（零目录/权限探测）前移至 `aclCheck` 前（紧随 `:9928`），理顺 `decision.normalizedArgs` 合并与 `:11121` 顺序，并明示 `forwardAuthorizedLucyQuery`（`:15898`）不在本条范围 | **已闭合** |
| B2 | Blocker | `lucy_explain_query` 于 `mcp-proxy.ts:12317` 即返回，早于 `:14044` `applyLucyCallGuard`，且 `applyLucyCallGuard`（`query-guardrails.ts:1129`）对 `lucy_explain_query` 无操作；RLS `explain` 走 `wouldDeny` 诊断结构 | Spec §4 & Plan T5 明确导出 `evaluateExplainFilterFieldGuard` 于 `:12317` 前复用 fenced/strict 目录校验非受保护 `explain`，保留 RLS `explain` 的 `allowed: true` + `executionPath.wouldDeny` 合同，并扩展 `lucyExplainQuery` 接收 `filter_diagnostics` 上下文 | **已闭合** |
| B3 | Blocker | 嵌套 `{ and }`/`{ or }` 内 `between` 无法被 `plain-mysql-detail-compile.ts`、`detail-fetch-filters.ts` 与非树 `hive/row-policy.ts` 编译，冻结明细仍要求 `partitionKey` 用 `=`/`IN`，且 RLS `{ and: [{ or: [between] }] }` 展开后 `maxDepth = 4 > 3` | Spec §2.4 以精确的五路径支持矩阵替代泛化承诺，显式界定平铺/`and`/`or` 深度上限（`maxDepth <= 3`）与冻结明细 `partitionKey` 既有边界；同步更新 SC-05/SC-10 | **已闭合** |
| B4 | Blocker | 新增 `sqlMissingReason = "upstream_compile_failed_no_sql"` 违反 `REQ-0219 D8` 闭集 `SqlMissingReason`（`query-artifact-capture.ts:154-160`）并破坏 `io-sql-a3-paths.test.ts:91`，且 KTX 0.16.0 所有错误均不返回 `sql`，不得据此编造因果 | Spec §5.2 维持 `REQ-0219 D8` 闭集不变（无 SQL 继续记 `"upstream_no_sql"`），仅通过正控白名单分类器写入 `decisionReason = "upstream_filter_compile_error"`；SC-07 增加 `io-sql-a3-paths.test.ts` 回归门禁 | **已闭合** |
| B5 | Blocker | 对未净化 `originalUpstreamBody` 传 `origin: "local"` 会绕过上游净化透出原始 `data`（`mcp-proxy.ts:5390, 5519`）；`failureCategory`/`traceId` 会被 `SAFE_DATA_KEYS`/`scrubUpstreamValue` 剥离；未知错硬编码 `retryable: false` 与 `observedRecovery` 冲突；分类器缺少精确白名单 | Spec §5.3 强制沿用两阶段先 `origin: "upstream"` 净化再 `origin: "local"` 细化路径；明确更新 `SAFE_DATA_KEYS`/`LOCAL_MACHINE_KEYS`；未知错 `retryable` 与 `observedRecovery` 对齐；枚举 `classifyUpstreamFilterCompileError` 精确白名单与强制排除（超时/断连/权限/资源上限）模式 | **已闭合** |
| M1 | Major | G0 `uniqueLowercase` 破坏混合大小写 `sourceName`；legacy 兜底 `resolveCanonicalSourceKey` 按语义名查而非物理表；三段 `measure_ref` 未验 `schema`；缺少异步 `sourceMap` 注入说明 | Spec §1 & 伪代码改为按 `.toLowerCase()` 去重但保留原大小写 `sourceName` 与 `matchedSchema`；三段 `measure_ref` 须同时匹配 `schema` 与 `sourceName`；legacy 兜底按物理表/两段名唯一查找并支持 `options.sourceMap` 注入 | **已闭合** |
| M2 | Major | 放宽 `parseFilterStringField` 存在口径绑定绕过风险；`qualifiedDetailFieldHint` 未鉴权构成 `AUTH-03` 侧信道；`runSemanticReadRevalidation` 仅在 `orderedAggregate` 规范化；`normalizedCount` 兼容与词法反斜杠/科学计数法边界 | Spec §3 独立新建 `filter-lexical-scanner.ts` 不放宽 `parseFilterStringField`，`collectFilterFields` 仅增结构化树递归；重构权限作用域化的 `qualifiedFieldReferenceHint`；维护重验从原始快照覆盖全部 `lucy_query`；保留 `normalizedCount` 兼容并新增 `rewrittenRefCount`；补齐转义反斜杠、科学计数法与函数调用词法规则 | **已闭合** |
| M3 | Major | `query-guardrails.ts:601` 跳过顶层单字符串 `filters`；列比对区分大小写；`applyLucyCallGuard` 在 `forced_filters` 注入后执行，扫描字符串过滤可能误杀 RLS 隐藏列 | Spec §3.4 放宽支持单字符串 `filters`、SQL 列名大小写无关比对、跳过 `fn (` 空格，并强制仅对 `forced_filters` 注入前的 `userFiltersSnapshot` 执行护栏 | **已闭合** |
| M4 | Major | 严格 `enum` 缺 `eq`/`gte`/`lte` 会破坏严格客户端；`inquiry-feedback.ts:1994` `preservedReason` 缺新子码会吞掉定制指引；`respondInvalidArguments` 的 `data.reason` 经 `publicFailureCode` 截断 | Spec §2.5 在 `enum` 中保留 `eq`/`ne`/`gt`/`gte`/`lt`/`lte` 兼容别名；将 `filters_between_bounds_invalid` 与 `filters_op_unsupported` 纳入 `preservedReason`/`LOCAL_REASON_CATEGORY`/`detail-recovery.ts`；明确 `data.reason` vs `detail_reason` vs `audit.decisionReason` 口径 | **已闭合** |
| M5 | Major | Spec 第 10 行相对链接失效；`docs/backlog/README.md`、`docs/README.md`、`docs/plans/README.md` 镜像过期；缺少 `INDEX.md` 与 `e2e-ledger.md` 登记 | 修正 Spec 相对链接，同批同步更新全部 5 份台账/索引与 `docs/backlog/README.md#p0-0451` 增补说明，并过全套 lint 门禁 | **已闭合** |
| m1–m3 | Minor | 字面量长度上限引用无实名常量；`errorDetail` 改写前路径不仅含 `finalizeDecodedFailure`；`fixtures.md` 需诚实区分 Docker `lean` 与组件单测证据等级 | 明示单端字符串上限 `512` 字符；明确在 `applyDialectRecovery`/`withRecovery`/`finalizeDecodedFailure` 前采样原始上游载荷；`suite.md`/`cases.md`/`fixtures.md` 诚实分列 Docker 实栈与组件单测证据等级 | **已闭合** |

## 3. 治理专项复核

| 审查项 | 结论 | 核对依据 | 意见 |
|---|---|---|---|
| 受影响画像判定（4 画像 + §6.1 五问） | **通过** | Spec「受影响画像」；SC-01～SC-11；`user-personas.md` §2/§4/§6.1 | 已补齐跨子面复合判定（`P1·问数面 ↑／P1·报告面 ＝`、`P3·运行观察面 ↑／P3·交付运维面 ＝`），`＝` 行标明未触碰文件与路径；无未补偿 `↓` 风险 |
| 产品问题验证两问（`spec-and-ledger-governance.md` S2） | **通过** | 需求正文「来源与背景」；Spec §2.4、§5.2；2026-12-30 工单与 18:09 提示词截图 | 证据充分支撑 G0–G5 范围（过度承诺项 B3/B4 已收窄对齐源码事实）；推翻判据已明确登记（现网日志反证与 S3 TDD 既有合同冲突门禁） |
| 架构对齐与安全边界（落盘清单第 24 条） | **通过** | `MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02/03/04/06/08` | 严守零侧信道、两阶段上游净化、RLS `REQ-0137` 与 `REQ-0219 D8` 闭集；无 WebUI 导航 IA 变更 |

## 4. 授权边界声明

本记录构成 `REQ-0372` 的 **S2 终稿确权**（设计冻结）。**终稿确权 ≠ 开发授权**：在委托人明示授予 S3 开发授权前，禁止修改任何运行代码或合入实现。
