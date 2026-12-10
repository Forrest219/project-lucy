# REQ-0239｜无度量明细的限定字段引用与错误回执

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文与方案草案 |
| 稳定 ID | `REQ-0239` |
| 来源 | 2026-12-10，Hive 明细回归 FE-07，关联 LUCY-017 |
| 类型与优先级 | 事故修复，P1，不入既有核心分母 |
| 阶段 | S5 |
| 目标版本 | 短期 v0.41.0，长期待定 |
| 授权边界 | 委托人已授权 0.41 最小止血及 OrbStack 验收。长期方案待定 |

## MCP 合同核对

- R1 合同的 `lucy_query` 示例用 `source.field` 表达维度、结构化过滤和排序。它声明 `lucy_explain_query` 采用相同输入。会话指导也给出同样写法。现行公开合同未承诺字段可写成 `schema.source.field` 或 `schema.table.column`。Catalog 返回 `schema`、`sourceName` 和物理 `table`，代理用完整来源键做授权。这些字段和内部身份键各有用途。 [R1 工具合同](../../../webui/docs/09-lucy-r1-mcp-tool-contract.md#lucy_query) · [代理表名提取](../../../webui/docs/07-mcp-auth-proxy-spec.md#6-表名提取逻辑) · [会话指导](../../../webui/config/data-qa-instructions.md)
- 2026-12-10 在 OrbStack 镜像 `3445b52b` 上重新读取实际 `tools/list`，两个工具的维度和排序 `field` 均为非空字符串，Schema 没有规定限定名语法。两个工具的运行时 Schema 均未声明顶层 `sourceName`，虽然 R1 示例含该参数。止血方案不依赖该参数能消歧。 [OrbStack 修复前回放](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-req0239-orbstack/evidence/fe07-before-fix.json)
- FE-07 在同一授权、同一有效粒度和 `proven` 世代上，三段式的 query、explain 均返回 `definition_or_generation_unavailable`。其 query 回执建议治理方接手。改用两段式后返回 50 行并与 Doris 直查一致。已证实的缺陷是**输入引用问题被分类为发布世代不可用**。三段式成功执行属于待明确的新合同。 [逐次取证](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-req0239-orbstack/evidence/fe07-before-fix.json)

## v0.41 最小止血

建议保持 `source.field` 为受支持写法。在 `lucy_query`、`lucy_explain_query` 共用的无度量明细路径识别已进入明细规划的三段式字段和冲突引用，区分输入错误、权限拒绝和真实发布失配。检查结构化维度、过滤和排序中的引用，包含 `orderBy` 兼容别名。对字符串过滤沿用现有严格解析入口，止血范围仅处理该入口能明确识别的字段引用。禁止靠字符串全局替换改写过滤值或表达式。

1. **合法来源且短名可以安全重试**：回 `isError: true`，建议理由码 `invalid_arguments:<tool>:field_reference_format_unsupported`。只有在当前权限与已提交来源映射中，能证明长短引用绑定同一完整来源键时，才提示用 Catalog 中的 `sourceName.field` 重试。编辑请求后仍走正常授权和明细规划。
2. **同名、无权或引用冲突**：无权连接、表、字段沿用既有授权拒绝。短名不能唯一且安全指向同一来源时，不建议去掉 schema。仅展示当前身份有权查看的已配置入口。若无唯一可用入口，保留可追踪回执，由治理方配置唯一语义名或可用连接后从纯 MCP 重试。保留现有合法短名请求的可用性。
3. **回执与下游影响**：可由调用方改写的格式错误复用现有 `recovery`，采用 `owner=asker`、`action=fix_input`、`phase=not_started`、`executionStatus=not_executed` 与同次 `traceId`。无权请求保持权限回执，不附越权改写建议。真正的发布不可用仍使用现有治理接手回执。对拒绝项检查审计及上游调用，无执行 SQL。

另一个短期选项是自动把当前可见且唯一的三段式转成短名。这个选项扩大了 0.41 运行合同，要求规划、授权和执行都验证同一绑定，建议留给长期方案。仅修改帮助文案会保留现有错误回执，无法让客户端按错误类型恢复。

## 长期修复

在 R1 合同和运行时 Schema 描述中明确两种字段引用语法。短名是 `sourceName.field`，三段式是 `schema.sourceName.field`，其中 `sourceName` 取自语义目录。物理表名与语义源名不同时，物理表名别名是否支持另行定义。连接仍通过 `connectionId` 指定。字段引用覆盖维度、排序、结构化过滤和已支持的字符串表达式语法。度量、过滤、segment 等各形态逐项声明支持范围，并保持已支持的表达式行为。

统一解析后把 `(connectionId, schema, sourceName, physicalTable)` 与字段绑定传给表和列授权、行策略、粒度、字段曝光、规划与执行。三段式精确匹配 schema，不退回同名短源，也不跨连接查找。短名有多个合法目标时，引导调用方选用明确的三段式字段。若执行引擎无法保持绑定，安全拒绝并给出可执行的下一步。query 和 explain 共用解析及判定，explain 仍只做规划。错误分类区分格式、歧义、授权、曝光、发布证明和内部异常，关联同次 Trace ID。内部异常诊断与 REQ-0235 D2 对齐。

## OrbStack 验收矩阵

复用最低充分的 Docker lean 夹具。准备同连接两个 schema 中的同名来源以及另一连接的同名对照。各表使用不同哨兵行，语义名与物理表名设一组可区分样本。用能访问 A、能访问 B、能访问两者、两者均无权的角色验证表、列及行范围。通过纯 MCP 核对 JSON-RPC 请求 ID、工具回执、Trace ID、审计和 Doris 直查。记录是否有上游查询、query 的表及结果、explain 的 `plan_only` 和 `executed: false`。缩短名称后不得以返回行数相同代替对账。

| 用例 | 输入及权限 | 0.41 止血通过条件 | 长期通过条件 |
|---|---|---|---|
| FQ-01 短名主路径 | 授权单一源，原 FE-07 字段改用短名。query、explain 各一笔 | query 与 Doris 对账，explain 输出可用规划且不执行 | 两个结果与止血版一致 |
| FQ-02 三段式原题 | 原 FE-07，已发布粒度，`proven` | query、explain 都给出格式回执。原身份按提示改用短名成功。出错请求没有执行 SQL | 原请求直接成功，与 FQ-01 的来源和结果一致 |
| FQ-03 同名按授权选源 | A/B 同逻辑名，A 与 B 分别测试只授权一方的身份 | 授权目标保留短名或已配置的唯一纯 MCP 入口。禁止把显式指向无权目标的请求改指授权目标。拒绝回执无未授权候选及查询 SQL | 授权目标的三段式分别返回各自哨兵行，显式无权目标保持拒绝 |
| FQ-04 多授权与跨范围 | 双授权、无授权、同名跨连接、错误 schema，以及物理名与语义名不同 | 有歧义的短名不给出可自动重试的改写。无权或错误范围不回退，授权对照请求可用 | 三段式单独命中 A/B，短名歧义给出仅含授权选项的可执行澄清。错误范围不命中其他源 |
| FQ-05 混合字段与行列约束 | 维度、结构化过滤、可解析字符串过滤、排序及兼容别名分别覆盖长短名。加入隐藏字段和实际行策略收窄对照 | 各字段位置的格式回执一致。冲突引用不猜测。已授权短名访问仅返回可见列、可授权行 | 同一来源的混合引用等价。不同来源或别名冲突按明示合同处理。行列策略与绑定一致 |
| FQ-06 错误分类与非执行 | 分别触发格式错误、权限拒绝、已知发布失配和缺粒度。恢复发布后用同一合法请求复验 | 格式错误可修正输入，权限拒绝保持既有口径，发布失配可治理接手，缺粒度保留专用原因。回执与同次审计一致 | 加验解析歧义和受控内部异常。每类回执可区分，恢复发布后两种合法引用均可用 |
| FQ-07 旧客户端回归 | 短名聚合、短名明细、读源、explain 和行数围栏对照 | 原客户端按原工具调用取数并对账，旧拒绝解析器正常读取现有信封 | 原调用继续通过，新增语法在公开合同、实际 Schema 描述和运行行为间一致 |

初始 OrbStack 跑次为 FQ-01／02 的基线。修复候选的 FQ-01–07 逐题结果以 [OrbStack 跑次](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-req0239-orbstack/report.md) 为准，现场联验沿用发布门禁。

## 关联

- [常青需求池](../README.md) · [测试台与回放证据](../../qa/uat/INDEX.md#req-0239-orbstack)
- [REQ-0236 已知发布失配恢复](REQ-0236-hive-partition-detail-recovery.md) · [REQ-0235 内部诊断](REQ-0235-semantic-generation-observability-fix.md)
