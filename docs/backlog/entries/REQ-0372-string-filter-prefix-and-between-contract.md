# REQ-0372：指标绑定规范来源输出、`data_query_run` 字符串过滤前缀规范化、上游错误留痕与 `op=between` 契约对齐

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0372` |
| 类型 | `缺陷`（主路径可用性修复：指标来源输出、查询入参规范化、失败可诊断性与过滤契约对齐） |
| 优先级 | `P1`（不入既有核心分母；2026-12-30 委托人批准升级并纳入 `v0.45.1` 定稿） |
| 阶段 | `S5`（功能合同已收口，见[收口记录](../../reviews/2026-12-30-req0372-s5-closure-record.md)；≠ 可上线） |
| 目标版本 | `v0.45.1`（2026-12-30 委托人批准纳入；不改写开发中原开线单，在[需求池增量节](../README.md#p0-0451)同步登记） |
| 独立终审 | [REQ-0372 S2 独立对抗终审与闭合记录](../../reviews/2026-12-30-req0372-s2-independent-review.md) · 2026-12-30（5 Blocker + 5 Major + 3 Minor 全清零） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-30 委托人批准纳入 `v0.45.1`、完成 S2 独立终审，并明示授予 **S3 开发授权**（含代码实施、单测与隔离验收；切版与生产部署另行授权） |

## 来源与背景

- 任务：2026-12-30（北京时间），消费侧纯 MCP Agent `Claudecode-hz`（`lucy_admin`、`ops`）通过现网入口 `mopassmcp.matrixback.com/mcp`（会话 `inquiryNo: 85193`）查询 `doris-main` 连接的语义源 `dm_uid_info_i_d`（物理表 `dm.dm_uid_info_i_d`），先调用 `metric_get` 获取指标绑定，再调用 `data_query_run` 对 `cn_spend_yuan` / `count(uid)` 执行按日期区间过滤的聚合查询；出处为 2026-12-30 Mopass MCP 工单（4 条 trace：`trace_062af7cb-8799-447e-8239-d0b0d9e7a4e4`、`trace_d188e9ec-0780-4653-aea8-aa49d3e1cb2d`、`trace_95f3be59-2897-47d2-add6-bd134f64fc32`、`trace_67699c65-c502-4644-87b5-9b7314fe3ccb`）及同日 18:09（北京时间）现场交付侧发给用户的 5 条手工规避提示词截图。
- 证据：
  1. 期望与实得：前置 `metric_get`、`data_session_begin` 与等价结构化条件的 `data_query_explain` 均放行；但 `metric_get` 返回的绑定含物理表名 `dm.dm_uid_info_i_d`，叠加上游 `data_schema_get` 读源失败（`LUCY-044` / `REQ-0282`），Agent 沿用带 `dm.` 前缀的度量与长度 123–126 字节的字符串 `filters` 调 `data_query_run`，4 次均在 2.4–3.7s 后报 `upstream_error`（无 `generatedSql`），对外仅回兜底文案「失败原因尚未确认」，审计 `errorDetail` 占位约 333 bytes；尝试结构化 `op=between`、`value=[起, 止]` 被本地拦为 `invalid_arguments:lucy_query:filters_op_unsupported`。同源对照中，手工改为结构化 `>=`/`<=` + `dm_uid_info_i_d.<field>`（21 行）、`count(dm_uid_info_i_d.uid)` + 结构化日期（`468966`）、或短名字符串 `dt between ... and ...`（`468966`）均正常返回。
  2. 实际用户损失：18:09 交付侧被迫向最终用户发送 5 条底层协议级手工提示词（教用户手动去掉 `dm.`、禁用字符串 `filters`、禁用 `between`、自己把日期拆成 `>=`/`<=`、禁止宿主把无原因失败改写成「系统繁忙」或用近似结果代替），直接违背 `DEVELOPMENT.md`「主路径可用性优先」原则（口头改问法／只改提示词不得冒充正式修复），伤害业务方对口径与平台的信任。
  3. 源码核对（证据等级：`源码推断`，尚缺现网 `/api/version`、`/api/health` 及 KTX/Doris 原始错误日志）：在 `main`（`f6e21572b`）中定位到 6 处完整闭环缺口（G0–G5）——
     - **G0**：`webui/server/proxy/metric-tools.ts:311-315, 455` 原样返回 `metric.binding.source`（如 `dm.dm_uid_info_i_d`），未按已授权 `permissions` / 权威 `sourceMap` 解析规范语义 `sourceName` 与可直接查数的 `query_measure_ref`；
     - **G1**：`caliber-binding.ts:381-391` 的 `parseFilterStringField` 漏掉 `between`/`not between`/`is null`/`is not null` 与前导括号；`schema-prefixed-field-reference.ts:84-101` 仅改写首字段且含前导空格切片偏移；
     - **G2**：`schema-prefixed-field-reference.ts:114-169` 未处理 `measures`（字符串与 `expr`），聚合查询遇 `unresolvable` 静默原样放行；`mcp-proxy.ts:3301-3303` 仅拦无 `measures` 明细且未按调用方权限裁剪提示；
     - **G3**：`query-guardrails.ts:569-601` 忽略字符串 `filters` 与顶层单字符串形态，且未区分代理注入的 RLS `forced_filters`；
     - **G4**：`mcp-proxy.ts:8267-8273` 先 `finalizeDecodedFailure` 覆写响应体，`:8339-8354` 再从覆写后 `body` 计算 `replaceExternalErrorDetail` 导致审计摘要哈希失真（`bytes≈333` 为兜底中文文案长度），且上游过滤编译错缺少受控归因与结构化错误码字段；
     - **G5**：`mcp-proxy.ts:2044-2057, 2760-2825, 3183-3184, 3802-3875` 未支持结构化 `op=between`、Schema 未声明 `filters[].op` 枚举、`lucyExplainQuery` 无字符串过滤风险提示且不执行过滤字段护栏。
  4. 可推翻当前判断的对照：若现网运行版本早于 `REQ-0263` 或 KTX/Doris 原始日志证实 4 次 `upstream_error` 与 `dm.` 前缀无关（如 Doris 数据类型/超时），则需修正现网事件归因；若 S3 的 TDD 基线测试发现任何合同选择与既有 `REQ-0242`/`REQ-0263`/`REQ-0137`/`REQ-0219`/`REQ-0259` 契约冲突或产生 RLS 隐藏列侧信道，须立即暂停并修订合同。本仓 `main` 上 G0–G5 六处缺陷均客观可复现，且 18:09 人工提示词已证明用户在纯 MCP 主路径上实打实受损。
- 决定：2026-12-30 完成独立对抗终审并闭合全部 5 Blocker / 5 Major / 3 Minor，推进至 **S2 终稿已确权**，纳入 `v0.45.1` 待 S3 开发授权（与在途 P0 `REQ-0282` / `LUCY-044` 形成闭环）；现网 `/api/version` 与 KTX/Doris 日志补采归现场取证复核，不阻断产品侧 S2 确权与本机隔离验证。

## 任务与依据

- 用户或 Agent 的任务、消费侧或治理侧、原本可达的主路径：消费侧纯 MCP Agent（P1 问数方）按标准路径 `metric_search`/`metric_get` → `data_query_run`（或 `data_query_explain`）完成带日期区间过滤的业务问数；修复目标是在不依赖任何人工避坑提示词的前提下，输出端直接给规范 `sourceName`，输入端无缝接纳合法 `schema.source.col` 复合字符串过滤、`measures` 与结构化 `op=between`，非法入参在执行前返回可读错误码与可执行下一步。
- [愿景](../../governance/vision.md) §1、§5、§6 及适用的架构和设计依据：对齐愿景 §1「高信息密度、可核对、可自愈的受治理 MCP 消费契约」与 §4「护栏拒绝必给自愈或逃生出口」；不放开原始 SQL 或绕过只读/RLS 隔离（§5）；对齐 [架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) `AR-02`、`AR-05`、`MCP §6.3`、`AUTH-02/03/04/06/08`。
- 保留、推迟或舍弃的内容，批准记录或待裁定事项：
  - 2026-12-30 委托人已批准：补入 G0（`metric_search`/`metric_get` 规范来源输出）、优先级上调为 `P1`、锁定 `op=between` 采用方案 A（ACL 前纯语法展开为 `gte` + `lte` 双原子条件）、推进 Spec 定稿并归入 `v0.45.1`；
  - 保留既有安全红线：`REQ-0242` 指标零侧信道、`REQ-0263` 权威 `sourceMap` 校验与 `AUTH-03` 无权/不存在不可区分、`REQ-0219 D8` 闭集 `SqlMissingReason`（保留 `"upstream_no_sql"`）与审计脱敏、`REQ-0233`/`REQ-0259` 零原文泄露与两阶段先净化再细化、`REQ-0137` 受保护表严格 RLS 门禁与 `maxDepth <= 3`；
  - 不纳入：不修改 KTX 上游源码、不修复 `data_schema_get` 读源失败（归同列车 `REQ-0282`）、不改动 `forwardAuthorizedLucyQuery`（`mcp-proxy.ts:15898` 历史旁路转发入口）、不改动 WebUI 页面或导航 IA。
- 可观察的改善、拒绝与合法路径验收：`metric_get` / `metric_search` 直接输出保留原大小写的规范 `sourceName`；带合法 `schema.` 前缀的复合字符串过滤与 `measures` 单次成交；结构化 `op=between` 按逐路径矩阵闭区间准确执行；非法前缀/字段/坏 `between` 边界执行前返回明确输入错误码与修复指引；审计 `errorDetail` 摘要真实对应改写前上游原始错误；`explain` 与 `run` 口径一致并披露字符串过滤风险。

## 期望方向（非实现承诺）

- 输出端：`metric_search` / `metric_get` 仅在调用方已获授权且能唯一解析规范 `sourceName` 时，规范化 `source` / `binding.source` 与匹配 schema 的三段 `measure_ref`，并补充 `query_measure_ref`。
- 输入端：在 `aclCheck` 之前纯语法校验并展开结构化 `op=between` 为 `gte`/`lte` 双原子条件，补全兼容别名的 Tool Schema `enum`；在 `aclCheck` 之后以独立词法扫描器规范化复合字符串 `filters` 与 `measures` 中的合法 `schema.source.col`（跳过字面量与注释守住 `LUCY-004`），取消聚合查询不可解析前缀静默放行，扩展 `guardFilterFields` 仅扫描用户提交的字符串 `filters`；`data_query_explain` 复用同一前置护栏并输出 `filter_diagnostics`。
- 可观测与自愈端：在任意响应体改写前采样原始上游载荷计算审计 `replaceExternalErrorDetail`；维持 `REQ-0219` 的 `sqlMissingReason = "upstream_no_sql"`，通过严格白名单分类器产出 `decisionReason = "upstream_filter_compile_error"`，遵循先净化再细化两阶段投影，确保未知上游错误兼容 `observedRecovery` 且 `data` 稳定携带结构化错误码字段。

## 非目标与边界

- 不向调用方或审计热库明文透出未脱敏的 KTX/Doris 原始报错字符串（严守 `REQ-0219` / `REQ-0233` / `REQ-0259` 防泄密红线）。
- 不放宽 RLS 受保护表的字符串过滤限制（`REQ-0137` 保持生效）、不改 `REQ-0219 D8` `SqlMissingReason` 枚举、不修改 KTX 源码、不新增 MCP 工具、不改动 WebUI 界面或导航 IA。
- 未获 S3 开发授权前，不得修改任何运行代码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261230-string-filter-prefix-and-between-contract-spec.md) · [Plan](../../plans/lucy-20261230-string-filter-prefix-and-between-contract-plan.md)
- 独立终审：[2026-12-30 S2 独立对抗终审](../../reviews/2026-12-30-req0372-s2-independent-review.md)
- 测试台套件：[UAT-SUITE-REQ0372-STRING-FILTER-PREFIX-AND-BETWEEN](../../qa/uat/suites/req0372-string-filter-prefix-and-between/suite.md)
- 协同与既有合同：[REQ-0282](REQ-0282-lucy-read-source-qualified-name-alias-resolution.md)（同列车 `data_schema_get` 修复）· [REQ-0242](../../specs/lucy-20261211-metric-binding-mcp-spec.md)（指标 MCP 只读发现）· [REQ-0263](REQ-0263-schema-prefixed-field-reference.md)（schema 前缀规范化）· [REQ-0291](REQ-0291-query-filter-field-validation-and-segment-misuse.md)（过滤字段前置校验）· [REQ-0284](REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md)（错误信封一致性）· [REQ-0137](REQ-0137-rls-controlled-analytical-query-shapes.md)（RLS 过滤树与字符串门禁）· [REQ-0259](../../specs/lucy-20261212-inquiry-failure-feedback-spec.md)（失败解释与恢复指引）
