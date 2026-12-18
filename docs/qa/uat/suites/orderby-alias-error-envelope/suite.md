# UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE — `lucy_query` 排序维度别名支持与 MCP 错误信封一致性

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0284 · [Spec](../../../../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [Plan](../../../../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) |
| 当前判定 | **NOT RUN** · v0.1-draft，套件初稿已登记，未执行（未获开发授权） |
| 必做面 | MCP · strict · Docker lean |
| 性能 | `mip exempt` · 本套件验证代理层排序别名还原、Schema 描述与错误信封一致性，不主张热路径性能 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、Git SHA 与 `tools/list` 原始 Schema；准备两类授权身份（单源可见 Agent、多源可见含同名列 Agent）及至少 1 张含中/英文业务维度与度量的测试表。
2. **维度别名排序与冲突拦截（SC-01～SC-05）**：通过真实 `/mcp` 执行 `lucy_query` 与 `lucy_explain_query`，逐项覆盖中文维度别名（如 `"流程类型"`）、英文维度别名、维度+度量混合别名、与 `REQ-030-113` 单来源裸字段协同、维度/度量同名冲突拦截及指向无权/未暴露字段的越权负控。
3. **错误信封一致性、归类诚实与载荷边界校验（SC-06～SC-10）**：触发上游纯文本校验错误、不存在字段/measure、measure 夹带写操作、原始 SQL、measure 内子查询、跨连接引用、`entity_details` 被拒、本地 `ambiguous_field`、`invalid_order_by_field` 与 `field_exposure_unavailable`，断言全部 `isError: true` 响应在保留既有可读文本与既有可信子树的前提下补齐统一脱敏字段；已知请求错误透传明确原因且 `retryable: false`（不提示“失败原因尚未确认…请重试”）；能力/语法限制不误报“无访问权限”；拒绝响应不附带全量连接/source 清单且 `data` 载荷 ≤ 4 KB；并核对 `tools/list` 描述完整准确。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| OAE-01 | SC-01 | `dimensions` 声明中文/英文 `name`，`orderBy` 引用该别名，代理还原为规范字段并成功返回正确排序结果 |
| OAE-02 | SC-02 | `orderBy` 同时引用 `dimensions[].name` 与 `measures[].name`，`lucy_query` 与 `lucy_explain_query` 均成交 |
| OAE-03 | SC-03 | 单来源下维度声明为裸字段时先别名还原、再由 `REQ-030-113` 单来源限定，`orderBy` 引用其 `name` 别名解析为 `source.field`，不误报 `ambiguous_field` |
| OAE-04 | SC-04 | 维度别名与度量别名同名或重复维度别名被 `orderBy` 引用时，零下游转发即返回 `ambiguous_order_by_alias` 结构化信封 |
| OAE-05 | SC-05 | 指向无权字段或未暴露字段的维度别名还原后仍被 ACL / `field_not_exposed` 拦截（零权限放宽） |
| OAE-06 | SC-06 | 上游返回纯文本校验/执行错误时，MCP 响应保留既有 `content[0].text` 可读文本与既有可信子树，并在 `data` 补齐 `reason`/`message`/`repair`/`retryable`/`failureDimension`/`traceId`/`originLayer`（无 `trace_id`）；未知上游码回落为 `upstream_query_error` |
| OAE-07 | SC-07 | 抽检本地护栏、明细预检与上游错误四类失败响应，均补齐同一组 `data` 统一字段且不覆盖既有可信子树与 `content[0].text` 可见文本，无裸文本泄漏、无内部模块代号 |
| OAE-08 | SC-08 | `tools/list` 中 `lucy_query` / `lucy_explain_query` 描述准确写明 `orderBy` 别名支持规则与纯明细约束 |
| OAE-09 | SC-09 | 触发不存在字段/measure、measure 夹带写操作、原始 SQL、measure 内子查询、跨连接引用 6 类夹具：前 3 类透传精确脱敏原因码与 `retryable: false`（不返回“请重试”），后 3 类按能力/语法限制归类（不误报“无访问权限”），写操作零数据变更 |
| OAE-10 | SC-10 | 抽检原始 SQL、子查询、跨连接引用与 `entity_details` 被拒响应：不含全量连接清单或全量 source 列表，且单条错误 `data` 载荷 ≤ 4 KB |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留每条用例的脱敏 MCP 报文、审计原参/规范参摘要、独立 SQL 真值对照与 JSON Schema 校验输出。逐项全过且清理完成才可登记 PASS。
