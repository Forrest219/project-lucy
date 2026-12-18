# `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 本次优化计划版本 | v0.44.0（2026-12-18 委托人批准新立项并挂入 v0.44.0，推进至 S1） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 基于材料 | [REQ-0284 需求正文](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md)；[REQ-030-113 查询参数推断与歧义修复 Spec](lucy-20261214-query-argument-normalization-spec.md)；[REQ-0252 单一工具注册表与无感去代号 Spec](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)；[REQ-0212 纯明细同步索引引导 Spec](lucy-20261218-detail-query-sync-index-guidance-spec.md)；2026-12-18 Comate × Lucy 调用日志复盘（会话 `2b3d1e67`） |
| 适用范围 | MCP Proxy 查询参数规范化（`lucy_query`、`lucy_explain_query`）、Tool Schema 描述及全量 MCP 错误返回信封 |
| 输出位置 | `docs/specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。2026-12-18 委托人批准挂入 `v0.44.0` 并起草 Spec 推进至 S1；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0284](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) |
| 关联合同 | [REQ-030-113](lucy-20261214-query-argument-normalization-spec.md)（单来源裸字段推断） · [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)（错误信封 `originLayer` 中性化） · [REQ-0212](lucy-20261218-detail-query-sync-index-guidance-spec.md)（纯明细拒绝回执） |
| 测试台 | [UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE](../qa/uat/suites/orderby-alias-error-envelope/suite.md)（NOT RUN） |

## 闭口层级

- 层级：功能合同
- 本条承诺：① `lucy_query` 与 `lucy_explain_query` 支持在 `orderBy[].field` 中引用当前查询已声明的 `dimensions[].name` 别名（与 `measures[].name` 对齐），在代理规划层确定性还原为规范维度字段后再执行完整授权与下发；② 补齐 `lucy_query` / `lucy_explain_query` Tool Schema 中关于 `orderBy` 与无度量明细约束的清晰描述；③ 消除 MCP 代理本地拦截与上游透传错误之间纯文本/JSON 混用，统一输出结构化错误信封。
- 本条出口：SC-01–SC-08（均为后续验收设计，本次不执行）。
- 不在本条出口：单来源上下文下未限定裸字段的自动补全（归同列车 `REQ-030-113`）；修改下游 KTX 查询引擎语法；放宽任何表/列 ACL、行权限或字段暴露检查；纯明细发布权威与 WebUI 同步引导（归同列车 `REQ-0212`）。
- 上线关系：本条收口不表示可上线。

## 1. 背景与问题

2026-12-18 Comate × Lucy 会话日志（`2b3d1e67`）暴露出两类高频影响 AI 客户端首查成功率的契约缺口：

1. **`orderBy` 别名支持不对称**：
   - 序号 #05：`measures` 声明 `{"expr": "count(distinct ads_token_flow_path.doc_key)", "name": "单据数"}`，`orderBy` 写 `{"field": "单据数", "direction": "desc"}` 成功返回。
   - 序号 #06：`dimensions` 声明 `{"field": "ads_token_flow_path.flow_type", "name": "流程类型"}`，`orderBy` 写 `{"field": "流程类型", "direction": "asc"}`，却在耗时 2,214 ms 透传至下游引擎后报错 `ORDER BY field '流程类型' is not a recognized measure or dimension in this query`。
   - `lucy_query` 的 Tool Schema 仅笼统提示 `Use source-qualified measures, dimensions, filters, segments, and order fields`，未说明度量别名与维度别名的差异。
2. **MCP 错误信封格式分裂**：
   - 同一次会话中，`ambiguous_field`（#07）返回结构化 JSON（`{"reason":"ambiguous_field","repair":...,"failureDimension":"用法与语义"}`），而下游透传错误（#06）与明细预检拒绝（#10–#25）返回纯文本 `MCP tool failed: ...`。客户端无法通过统一解析逻辑识别错误码、是否可重试（`retryable`）及修复建议（`repair`）。

## 2. 功能合同

### 2.1 `orderBy` 维度别名确定性还原

1. **解析范围与优先级**：
   - 仅作用于 `lucy_query` 与 `lucy_explain_query` 的结构化 `orderBy` 数组。
   - 构建当前查询的局部别名表：收集 `dimensions` 中所有显式非空 `name → field` 映射，以及 `measures` 中所有显式非空 `name` 集合。
   - 当 `orderBy[i].field` 精确匹配某个 `dimensions[].name` 且不与 `measures[].name` 同名冲突时：
     - **跳过跨表裸字段歧义扫描**（避免把已知局部维度别名误判为 `ambiguous_field`）；
     - 在授权检查与下游转发前，确定性还原为该维度声明的规范 `field`（若该维度本身在 `REQ-030-113` 下经单来源规范化，则使用规范化后的全限定 `source.field`）；
     - 若维度声明含 `granularity`，保持与该维度项一致的排序绑定。
2. **冲突与异常的确定性拒绝**：
   - 若同一查询内 `dimensions[].name` 与 `measures[].name` 存在同名冲突且被 `orderBy` 引用，或 `dimensions` 内重复声明同一 `name` 且指向不同 `field`，在代理层直接拒绝（`reason: "ambiguous_order_by_alias"`），提示改用全限定字段名或消除重复别名，零下游转发。
   - 若 `orderBy[].field` 既不是规范字段、也不在当前查询的维度/度量别名集合内，在代理层或上游失败归一化阶段返回明确 `reason: "invalid_order_by_field"` 与可用字段/别名修复提示，避免盲目透传 2 秒后返回模糊纯文本。
3. **授权零放宽**：
   - 别名还原只改变引用表达，不授予任何权限；还原后的 `source.field` 必须完整经过表/列 ACL、行策略、字段暴露与明细粒度校验。
   - 审计记录保留原始 `orderBy` 摘要与规范化后 `orderBy` 摘要。

### 2.2 Tool Schema 描述补全

- 在 `lucy_query` 与 `lucy_explain_query` 的 `description` 及 `orderBy` 属性描述中明确说明：
  - `orderBy[].field` 可写规范字段名（`source.field`）、`measures[].name` 别名或 `dimensions[].name` 别名；
  - 维度字段本身仍要求 `source.field`（除非满足 `REQ-030-113` 单来源自动限定）；
  - 无度量纯明细查询受已确认发布代次与行级字段暴露约束。

### 2.3 MCP 错误信封一致性

1. **统一结构化载荷**：
   - 代理层本地拦截（鉴权、护栏、参数校验、明细预检）与上游执行引擎透传错误，在 `isError: true` 时统一输出同一 JSON 信封格式（对齐 `REQ-0252` 的 `originLayer` 中性化要求）：
     - `reason`：稳定机器错误码（如 `ambiguous_field`、`invalid_order_by_field`、`field_exposure_unavailable`、`upstream_query_error`）
     - `message`：面向人类/Agent 的简洁可读说明（脱敏，不含内部路径或堆栈）
     - `repair`：可执行修复建议（无安全修复动作时明确指出需联系管理员或调整查询形态）
     - `retryable`：布尔值（区分改参可重试 vs 环境未就绪不可盲试）
     - `failureDimension`：错误分类维度（沿用既有分类口径）
     - `trace_id`：同次调用追踪号
     - `originLayer`：中性化来源层标识（对齐 `REQ-0252`）
2. **上游纯文本错误归一化**：
   - 当下游执行引擎返回纯文本错误（如 `ORDER BY field '...' is not a recognized measure or dimension in this query`）时，代理层不得直接以裸文本抛给 MCP 客户端，须封装为上述统一 JSON 信封并映射对应 `reason` 与 `repair`。
3. **兼容与安全**：
   - 对既有调用方读取 `content[0].text` 的场景，序列化后的 JSON 文本直接作为 `content[0].text` 返回，确保向后可解析；同时不泄露未授权表名、列值或凭据。

## 核心流程（伪代码）

```text
function normalizeOrderByAndEnvelope(req, authCtx, catalog):
  // 1. 构建当前查询的局部别名表（仅限当前请求，不跨会话猜测）
  dimAliasMap = map(req.dimensions, d -> [d.name, d.field]) // 忽略空 name
  measureAliases = set(req.measures, m -> m.name)

  for item in req.orderBy:
    if item.field in dimAliasMap:
      if item.field in measureAliases or hasDuplicateDimAlias(req.dimensions, item.field):
        return buildStructuredMcpError({
          reason: "ambiguous_order_by_alias",
          retryable: false,
          failureDimension: "用法与语义",
          repair: "排序别名同时命中维度与度量或存在重复别名，请改用全限定字段名 source.field。",
          trace_id: req.traceId
        })
      // 确定性还原为规范维度字段，跳过跨表裸字段歧义扫描
      item.field = dimAliasMap[item.field]

  // 2. 还原后的规范字段完整走原授权与护栏校验（零权限放宽）
  guard = runGuardrailsAndAcl(req, authCtx, catalog)
  if guard.denied:
    return buildStructuredMcpError(guard.denial)

  // 3. 转发下游执行引擎；若下游返回纯文本错误，统一归一化为结构化 JSON 信封
  upstream = forwardToUpstream(req)
  if upstream.isError:
    return normalizeUpstreamErrorToStructuredEnvelope(upstream.rawError, req.traceId)
  return upstream.result
```

## 3. 验收场景（设计期，本次不执行）

| 场景 | 验证要点 |
|---|---|
| SC-01 中文/英文维度别名排序 | `dimensions` 声明 `name: "流程类型"`，`orderBy` 引用 `"流程类型"`，代理层还原为规范字段并成功返回正确排序结果 |
| SC-02 维度与度量混合别名排序 | 同一查询中 `orderBy` 同时引用 `dimensions[].name` 与 `measures[].name`，查询与 `explain` 均成功 |
| SC-03 与 `REQ-030-113` 协同 | 单来源下维度裸字段经 `REQ-030-113` 限定后，`orderBy` 引用其 `name` 别名正确解析，不误报 `ambiguous_field` |
| SC-04 别名冲突确定性拦截 | 维度别名与度量别名同名或重复维度别名被 `orderBy` 引用时，代理层零下游转发即返回 `ambiguous_order_by_alias` 结构化信封 |
| SC-05 授权零放宽 | 指向无权字段或未暴露字段的维度别名在还原后仍被 ACL / `field_not_exposed` 拦截 |
| SC-06 上游纯文本错误信封归一化 | 模拟下游返回纯文本校验/执行错误，MCP 响应统一输出含 `reason`/`message`/`repair`/`retryable`/`trace_id` 的结构化 JSON |
| SC-07 本地与上游错误信封同构 | 抽检 `ambiguous_field`、`invalid_order_by_field`、`field_exposure_unavailable` 与上游错误，均满足统一 JSON Schema 且无裸文本泄露 |
| SC-08 Schema 描述一致性 | `tools/list` 返回的 `lucy_query` / `lucy_explain_query` 描述准确反映 `orderBy` 别名规则与约束 |
