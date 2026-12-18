# `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-18 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 稳定 ID | REQ-0284 |
| 目标版本 | v0.44.0（2026-12-18 委托人批准立项挂入 v0.44.0，推进至 S1） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（`v0.44.0` 同列车非核心；不入既有核心分母） |
| 状态 | S1｜配对 Spec 草案；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权（推进至 S1）；禁止在取得终稿确权（S2）与开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) SC-01–SC-10；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0284-orderby-alias-error-envelope`、PR 回 `main`）落地 `REQ-0284`：在 MCP 代理层支持 `order_by` / `orderBy` 引用 `dimensions[].name` 别名并将其接入既有授权链（还原先于 `REQ-030-113` 单来源限定与 `aclCheck`）、补全 Tool Schema 说明；在保留既有 `content[0].text` 可见文本与既有可信子树（`data.recovery` / `data.next_step` / `data.feedback` 等）的前提下，以加法合同在 `data` 中补齐本地拦截与上游透传错误缺失的统一结构化字段。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA，优先等待同列车 `REQ-030-113`（单来源参数规范化）与 `REQ-0252` Step A（统一注册表与错误信封中性化）就位，避免重复改造。
3. 核对 `webui/server/proxy/query-guardrails.ts`、`webui/server/proxy/mcp-proxy.ts` 与 `webui/server/proxy/inquiry-feedback.ts` 现有错误封装、公开枚举白名单与单测；记录 `inferSingleSourceQueryArgs` 先于 `aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs)`、`applyLucyCallGuard` 与 `planLucyDetailQuery` 的实际管线顺序，作为别名解析 hook 点与向后兼容边界。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/query-guardrails.ts`（与同列车 `REQ-030-113`、`REQ-0252`、`REQ-0212` 重叠）。
- **建议合入波次**：排在 `REQ-030-113`（单来源参数规范化）与 `REQ-0252` Step A（统一注册表与错误信封 `originLayer` 中性化）之后合入，直接复用两者的规范化管道与错误信封构造器，避免冲突与重复代码。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 1：排序别名解析并接入既有授权链（共享解析器）**
   - 位置：`webui/server/proxy/mcp-proxy.ts`（`inferSingleSourceQueryArgs` 调用点之前，`lucy_query` 与 `lucy_explain_query` 共用）、`webui/server/proxy/query-guardrails.ts`（`unqualifiedFields` / 跨表裸字段歧义扫描跳过规则）。
   - 内容：
     - 新增共享解析函数，同时处理规范 `order_by` 与别名 `orderBy`（两者同时出现且冲突沿用既有 fail-closed 规则），收集当前请求的 `dimensions[].name → field` 与 `measures[].name`，在 `inferSingleSourceQueryArgs` 与 `aclCheck` 之前确定性还原维度别名 `field`，并对命中项打标。
     - 维度/度量同名冲突或重复维度别名指向不同 `field` 时返回 `ambiguous_order_by_alias`（`failureDimension: "用法与语义"`）；无匹配别名且非规范字段返回 `invalid_order_by_field`；两者均零下游转发。
     - `inferSingleSourceQueryArgs` 在还原之后运行：不得把别名补全成 `source.别名`；已还原的规范裸字段照常参与单来源限定；`lucy_explain_query` 必须走同一解析器（其当前不经过 `lucy_query` 护栏分支且本地返回）。
     - `aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs)`、`normalizeSchemaPrefixedFieldRefs`、`applyLucyCallGuard`（别名命中项跳过跨表裸字段歧义扫描）、`planLucyDetailQuery`/`detailGrainViewIsCurrent`、`sharedCatalogCurrent` 重校验 / `beforeSourceInference` 原始拼写复查 / 撤销屏障全部以还原后的参数为准；目录代次变化导致别名依据失效时按既有规则重算或拒绝。
     - 审计同时记录原始排序摘要与规范化（含别名还原）后的排序摘要。
2. **Task 2：Tool Schema 描述补全**
   - 位置：工具注册表定义（`REQ-0252` 落地后的单一注册表或 `mcp-proxy.ts` 的 `semanticQueryInputProperties` / `lucyQueryTool` / `lucyExplainQueryTool`）。
   - 内容：更新 `lucy_query` 与 `lucy_explain_query` 的 `description`，以及 `order_by` / `orderBy` 属性与 `orderByRef` 的描述，明确支持维度/度量别名、`order_by` 与 `orderBy` 的规范/别名关系、维度字段仍要求 `source.field`（除非满足 `REQ-030-113` 单来源自动限定）及无度量明细前置条件；不新增排序项参数字段。
3. **Task 3：加法式 MCP 错误信封与上游纯文本错误归一化**
   - 位置：`webui/server/proxy/mcp-proxy.ts`（`jsonRpcToolResult`、`renderFailureBody`、`respondInvalidArguments`、ACL/护栏拒绝路径、上游失败最终化路径）、`webui/server/proxy/inquiry-feedback.ts`（公开码表与脱敏白名单）。
   - 内容：
     - 保留既有 `content[0].text` 可见文本与中文前缀（`Access denied:` / `Invalid arguments:`），保留 `data.recovery` / `data.next_step` / `data.feedback` / 预算续问凭证 / 部分结果等可信子树；不做破坏式重建，不改 JSON-RPC 承载选择。
     - 在 `result.data` 中**补齐**缺失的统一字段：`reason`、`message`、`repair`、`retryable`（与既有 `recovery` / `next_step` / `feedback.retryable` 自洽）、`failureDimension`（沿用 `"用法与语义" | "参数不合法" | "系统可用性"`）、`traceId`（camelCase，**不使用** `trace_id`）、`originLayer`（遵循 `REQ-0252` 公开层名表，不输出内部代号）；已存在同名可信字段时保留既有值。
     - 在 `inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` 与公开码表（`KNOWN_CODE_PREFIXES` / `publicFailureCode`）登记 `ambiguous_order_by_alias`、`invalid_order_by_field`、`invalid_field_reference`、`invalid_measure_reference`、`write_operation_forbidden`、`raw_sql_forbidden`、`subquery_in_measure_forbidden`、`cross_connection_reference_forbidden`、`upstream_query_error`；下游未知码统一回落为 `upstream_query_error`。
     - 上游纯文本/确定性校验错误归一化并透传原因：映射不存在列/字段、不存在 measure、写操作夹带、未知排序字段至精确公开码与 `retryable: false`，禁止吞因退化为“失败原因尚未确认…请重试”；原始 SQL、measure 内子查询、跨连接引用按能力/语法限制归类，不再错报“无访问权限”；上游原文只进审计，继续经 `scrubUpstreamValue` / 公开枚举白名单脱敏。
     - 拒绝响应载荷止血：清理 `lucy_query` / `lucy_explain_query` / `entity_details` 等拒绝路径中附带全量连接和全量 source 清单的逻辑，单条错误 `data` 载荷预算 ≤ 4 KB。
     - 与 `REQ-0212` 明细拒绝回执共用同一加法字段约定（`REQ-0212` 的 `data.recovery` / `next_step.retryable` 不被覆盖）；既有单测（`detail-recovery.test.ts`、`sqlite-detail-grain-publish.test.ts`、`mcp-proxy-acl.test.ts`、`inquiry-feedback` 相关）按加法字段更新断言，保留预算续问、未知执行状态与反馈冲突判定回归。
4. **Task 4：单测与隔离 Docker UAT 套件**
   - 新增 `UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`，覆盖 SC-01–SC-10 及与 `REQ-030-113`、`REQ-0212` 的组合回归；新增「别名还原先于单来源限定」顺序回归、「已知错误透传与归类诚实」回归（SC-09）与「拒绝响应零全量清单附带」载荷回归（SC-10）。

## 验收

- 必过单元测试：覆盖中英文维度别名排序、`order_by` 与 `orderBy` 两种拼写、维度/度量混合排序、别名冲突拦截、无权字段零放宽、别名还原 → `inferSingleSourceQueryArgs` → `aclCheck` → `applyLucyCallGuard` 顺序断言、加法信封字段补齐与既有 `content[0].text` / `recovery` / `next_step` / `feedback` 子树保留、上游确定性错误透传与 `retryable: false`、能力/语法限制不误报“无权限”、拒绝响应零全量清单与 ≤ 4 KB 载荷断言，以及 `tools/list` Schema 描述断言。
- 必过隔离 Docker UAT（`UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`）：SC-01–SC-10 全量通过，含与 `REQ-030-113` 联动的单来源裸字段+别名排序回归。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0284-orderby-alias-error-envelope` PR 合入 `main`，不改 `VERSION`，不建 `lucy-v0.44` 分支。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`。
- 配对 UAT 套件实跑 PASS 并落盘收口记录后，方可申请升级至 `S5`。

## 风险

- **别名还原与授权链顺序错位**：若别名还原晚于 `inferSingleSourceQueryArgs`（该函数会对裸字段 `order_by` / `orderBy` 直接加 `sourceName.` 前缀），别名会被改写成 `source.别名` 而无法还原；若晚于 `aclCheck` / `applyLucyCallGuard` / 明细规划，则可能绕过字段暴露检查。应对：强制把共享解析器挂在 `inferSingleSourceQueryArgs` 之前、`aclCheck` 之前，并用顺序单测与 SC-05 越权场景锁定。
- **既有客户端依赖纯文本子串与可信子树**：旧脚本可能用正则匹配 `MCP tool failed:` / `Access denied:` 文本，或读取 `data.recovery` / `data.next_step` / `data.feedback`。应对：采用加法合同，保留 `content[0].text` 与可信子树，只在 `data` 补齐缺失字段，并在 `REQ-0205` 双 Profile 回归中核对兼容性。
- **与 `REQ-030-113` 规范化顺序冲突**：若维度本身为单来源裸字段且带别名，须先完成别名还原（还原为维度声明的规范字段），再由 `REQ-030-113` 做单来源限定；顺序颠倒会把别名误补全。应对：在联合单测 SC-03 中锁死「先别名还原、后单来源限定」顺序，且单来源限定不得改写未命中别名的排序项。
