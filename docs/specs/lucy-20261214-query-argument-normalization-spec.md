# 查询参数推断与歧义修复 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v1.0 |
| 日期 / 功能编号 | 2026-12-14 / P1-92／REQ-030-113 |
| 目标版本 | v0.44.0 · 不入核心分母 |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（**PASS WITH FINDINGS**，`mip local`；≠ 可上线；≠ 发布取证）。PR #160（`c4cca01f`）＋`de5ae9aa5` 回归修复；2027-01-01 隔离 Docker `lean` + Claude Code 2.1.346（候选 `de5ae9aa`，`gitDirty=false`）：协议面 49/49 PASS，Claude Code QAN-07 零旁路且 07a/07c/07d 撤权恢复/07e 固定报文与恢复全过；同日委托人批准将 07b/07e 宿主先澄清/暂停调为观察项；见 [2027-01-01 跑次](../qa/uat/suites/query-argument-normalization/runs/2027-01-01-isolated-lean-qan-claude-code/report.md) 与 [S5 收口记录](../reviews/2027-01-01-req030-113-s5-closure-record.md)。 |
| 终审 | 2026-12-14 · [Codex CLI 终审记录](../reviews/2026-12-14-req030-113-114-spec-final-review.md) · 2027-01-01 [S5 收口裁决](../reviews/2027-01-01-req030-113-s5-closure-record.md) |
| 授权边界 | 运行代码与单测已合入（PR #160 ＋ `de5ae9aa5`）；2027-01-01 委托人批准按 Claude Code 实测结果收口 S5（07b/07e 宿主先澄清/暂停降观察项）；≠ 可上线。 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 环境与复用 | Docker lean，优先复用已有卷，仅自建小批量隔离夹具。 |
| 台账号 | 无 |
| 需求与计划 | [需求正文](../backlog/entries/REQ-030-113-query-argument-normalization.md) · [实施 Plan](../plans/lucy-20261214-query-argument-normalization-plan.md) · [UAT](../qa/uat/suites/query-argument-normalization/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：唯一来源自动限定，多来源安全修复并可复制重放。
- 本条出口：SC-01–08 必做全过，独立 UAT、局部性能对照、恢复及清理证据齐全。按 [MIP 分级验收](../governance/DEVELOPMENT.md#mip-分级验收)执行 `mip local`。仅规范查询参数，QAN-08 保留显式、推断、拒绝与重放的耗时和调用对照。
- 不在本条出口：另一专项的实现、[098](lucy-20261123-default-business-context-adoption-spec.md) 的整体采纳判定、WebUI、部署变更、所有模型效果保证。
- 上线关系：本条收口不表示可上线。

## 用户问题与现状

[098 三轮记录](../qa/uat/suites/context-content/runs/2026-12-13-kimi-s3-uat.md)的 r2 同时可见 superstore 和订单源，r3 缩为单来源。后者只证明窄路径。现有 [代理](../../webui/server/proxy/mcp-proxy.ts) 的 inferSingleSourceQueryArgs 已做部分限定，按来源名去重和仅在 normalizedCount 大于零时应用改写均需验证。现有三个单测不能证明执行权限、真实结果或修复可用。

## 合同与边界

1. 仅处理 `lucy_query`、`lucy_explain_query`。以当前身份和授权快照的连接、目录／库及规范来源标识组成唯一键。先约束显式连接与来源，再取可用集合。缺连接时跨连接同名仍是两个候选。显式名称、已限定引用与连接冲突时禁止改投其他来源。合法显式多表请求沿原有联接与授权路径，不将裸字段批量套到首表。
2. 单一候选才可补来源，即使没有字段发生变化也应用。只限定架构已确认的裸度量、维度、分段、结构化过滤和排序字段；已限定引用和结果别名保持。对象表达式仅在确认为语义键且不丢失别名、聚合或其他选项时转为等价形式。临时表达式只改能按语法解析且可绑定的列节点，保留函数、引号、类型和常量。未知表达式走原验证，禁止正则猜测。在同一身份、授权快照和来源版本下，每种输入再次规范化后目标、参数与语义均相同。比较规范结构，保留有序数组与别名，不依赖 JSON 对象键顺序或请求 ID。
3. 多候选不按名称相似度、历史会话或排序猜测。缺来源用 `explicit_table_required:<empty>`，来源已定而字段歧义用 `ambiguous_field`。沿用原错误载体，给出当前缺项、下一步以及可直接提交的工具参数 JSON。多选时按可见候选分列完整示例，只列能验证的字段组合。无法形成合法组合时引导读取可见目录与来源，不生成虚构示例。零候选或禁用对象沿原拒绝语义，禁止泄露不可见名称或存在性。
4. 修复示例从原请求复制并仅补必要限定，保留原过滤、排序、分页、聚合、别名，不回显凭据。仅在当前会话返回；日志脱敏。用户明确选例才重新调用，重新验权。首个预期歧义拒绝与选例重放分别计数，不能抵销自然题首查错误。
5. 推断不授予权限。最终执行前沿原路径校验完整授权分支、字段、行策略、预算及生效版本。资料不可得时不扩权，原本合法的显式路径仍按自身规则处理。审计关联原始参数摘要、规范参数摘要、推断结果、策略版本、拒绝与重放，禁止记录敏感值。无新增模型调用、全库扫描或写入。

### 用户如何选来源

- 先按明确的来源约束核对规范身份。多个获授权来源中只有一个支持某裸字段，仍不得仅凭字段猜用户意图；只给可执行候选的例子，其余引导核对。显式且合法的多来源目标沿原路径，不把业务上明确要求比较两份数据的请求强制改成二选一。
- 固定报文被拒绝时，服务端仅用当前有权看见的名称、覆盖范围和业务描述区分候选。不要显示内部策略、隐藏来源或未经核实的业务含义。宿主在自然问句缺少范围时先澄清，用户可回答“全区那份”。保留日期、地区和统计口径，不要求提供表名、连接 ID 或改写 JSON。若同名、同范围且无获授权的业务差异，说明现有信息不足以确定来源，指出需要补充的业务依据并暂停。用户重复已知范围时不循环追问，不猜选、不展示隐藏名称、不要求提供内部 ID。暂停仅约束自然对话。固定报文仍须由服务端独立判歧义并拒绝。获得新的可见业务差异并明确目标后，重新验权并首次执行。
- 用户确认后按当前权限重新解析；确认对象已失效时拒绝改投，允许选择仍可见目标。服务端与宿主不得跨会话、身份或授权代次自动复用候选、示例或原始过滤值。用户自行重新提交完整显式参数视作新请求，即便字节相同也按当前策略重新解析和验权，不继承旧授权。用户明确选来源不代表同意更换任务或授予知识权限。
- 首查指每个业务子查询第一次实际调用 `lucy_query`，包含被拒绝的请求。目录、来源读取与只读解释独立记录，不能用探针伪装查询或掩盖独立的解释错误。明确澄清不算重试，首查失败后的成功不得覆盖原失败。


## 核心流程（伪代码）

~~~text
resolve(request, identity):
  candidates = scopedVisibleSources(identity, explicitConstraints(request))
  if explicitOrMultiSource(request): validateTargetsOrStop(request)
  else if uniqueCanonicalKey(candidates): bindMissingSource(request, candidates.only)
  else: return authorizedRepairOrDenial(request, candidates)
  normalized = qualifyVerifiedReferencesOnly(request)
  return existingAuthorizationAndExecution(identity, normalized)
~~~

## 验收

| 编号 | 必做结果 | [独立步骤与判定](../qa/uat/suites/query-argument-normalization/cases.md) |
|---|---|---|
| SC-01 | 唯一来源与显式查询等价 | `UAT-QAN-01` |
| SC-02 | 表达式和字段保真 | `UAT-QAN-02` |
| SC-03 | 歧义修复可重放 | `UAT-QAN-03` |
| SC-04 | 跨连接同名与显式联接 | `UAT-QAN-04` |
| SC-05 | 拒绝、行域与恢复 | `UAT-QAN-05` |
| SC-06 | 合法复杂表达式与失败提示 | `UAT-QAN-06` |
| SC-07 | 业务语言消歧、不可区分时暂停、恢复首查及合法多来源对照 | `UAT-QAN-07` |
| SC-08 | 性能、兼容性与证据完整性 | `UAT-QAN-08` |

**证据边界**。按[098 联合验收](../qa/uat/suites/context-content/cases.md#联合验收与证据归属)登记首查、交付、采用和用户澄清。固定报文预期拒绝通过不抵销自然题首查错误。本条不以 098 先通过为前提。

## 受影响画像

| 画像 | 预计 | 前后变化与核对依据 |
|---|---|---|
| 问数方 | ↑ | 裸字段失败后手工摸索 → 唯一目标直查、同名来源按业务范围澄清（SC-01／03／07） |
| 治理方 | ＝ | 显式和推断请求遵循同一策略，授权范围保持（SC-05） |
| 运维方 | ＝ | 继续按请求关联排查，无新增常驻服务，额外耗时与失败分支可查（SC-08） |
| 管理层 | ＝ | 现有统计基线与可见范围保持，验收同时保留成功与失败分母（SC-07／08） |

## 架构与兼容性

按[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)复核 MCP v0.7-draft 的兼容边界、权限 v1.0 的执行授权和治理面 v1.1 的生效边界。不新增工具或另建授权发布路径。工具名按当前会话公开名称解析。终审已复核版本与 [ADR](../governance/arch-decisions.md)，未裁定草案不视为已批准。

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 无。使用来源、度量、字段与权限。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面，仅涉及 MCP 协议。
- 不改变：页面、主导航、分页 Tab、表单、提示与可见 DOM。
