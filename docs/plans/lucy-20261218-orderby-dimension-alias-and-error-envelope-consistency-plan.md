# `lucy_query` 排序维度别名支持与 MCP 错误信封一致性 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.6-draft |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0284 |
| 目标版本 | v0.44.0（2026-12-18 委托人批准立项挂入 v0.44.0，推进至 S1） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（`v0.44.0` 同列车非核心；不入既有核心分母） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · ADJ-004 |
| 状态 | S4.1｜配对 Spec v0.6-draft（2026-12-19 PR #160 `c4cca01f` 已合入 `main`：`order-by-alias.ts`、单测与错误信封代码落地；独立 S2 终审签字记录待补录；UAT：NOT RUN；≠ 可上线） |
| 授权边界 | 运行代码已随 PR #160（`c4cca01f`）合入 `main`；须补录独立 S2 终审签字并完成 UAT 后方可宣告 S5；≠ 可上线 |
| 验收 | [Spec](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) SC-01–SC-10；全部未执行 |
| 测试台 | [UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE](../qa/uat/suites/orderby-alias-error-envelope/suite.md) · [cases](../qa/uat/suites/orderby-alias-error-envelope/cases.md) · [fixtures](../qa/uat/suites/orderby-alias-error-envelope/fixtures.md)（NOT RUN） |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0284-orderby-alias-error-envelope`、PR 回 `main`）落地 `REQ-0284`：

- **子合同 A**：冻结参数/计划对象与纯规划 `planQuery` + 单次执行 `executeOnce` 分离、`executionPlan`、阶段 1–7（含阶段 5.5 与 6.2 适配后安全复验、`REQ-0263` 保留在授权后阶段 6.2），实现互斥穷尽判定表（E1–E10）、类型化字段引用统一消费者、正向可见列事实源与隐藏/未知公开等价类、逐引擎支持矩阵与单次重验，补全双 Profile Tool Schema 描述；
- **子合同 B**：以 `REQ-0259` 失败投影为唯一生产者，按逐载体 JSON 路径矩阵补齐统一信封字段与六项审计/反馈映射，冻结可信适配器分类合同（禁止文本猜测），并与 `REQ-0212` 按 `REQ-0235`/`REQ-0236` 基线联合完成明细拒绝受控修订。

## 开工前置

1. 须先完成 Spec 终稿确权（`S2`）并由委托人另发运行代码开发授权（`S3`）。
2. 从最新 `origin/main` 拉取基线并记录完整 SHA、批准基线、KTX 版本、授权存储形态与 `permission_model_version`／`row_policy.version`；核对共享热点文件无未合入冲突。
3. **同车依赖就位**（`docs/releases/v0.44.0-scope.md` 已冻结主线）：
   - 第一波：`REQ-0200`（工具鉴权先于参数诊断）、`REQ-0205`（双 Profile 独立校验器）。
   - 第二波：`REQ-0252 Step A`（统一 `ToolRegistry` 与内部注册表收口；**不含**默认 Profile 切换与 `originLayer` 中性化）。
   - `REQ-030-113`（单来源参数规范化）须先于本条别名绑定实现合入或与本条共享同一管道（S3 开线时记录批准基线与先后；本条不另写推断器，不改范围单 0200/0205→Step A→Step B 主线）。
   - 对外中性化与双 Profile 验收（SC-07 `originLayer`、SC-08 canonical 面）绑定 **`REQ-0252 Step B`** 候选；内部能力可在 Step A+`REQ-030-113` 后开发。
4. 与 `REQ-0212` 确认 §2.6 联合合同（含 `REQ-0235`/`REQ-0236` 基线、四类发布权威细化子码、`recovery`/`next_step.retryable` 域语义）在双方 Spec/Plan/suite 已一致（本轮已同步）。
5. **实际 diff 风险复核（开工与合入前各一次）**：列出是否触及 `acl.ts`、`field-exposure.ts`、共享授权屏障、全局响应提交/共享失败投影等路径；若命中按 `DEVELOPMENT.md:224–239` 与 `CONVENTIONS.md:33–35` 升级 `mip linked`，不得仅以 `mip local` 替代。

## 夹具档与复用策略（最低充分档）

- 默认 **`lean`**（本机隔离 Docker `deploy/compose/docker-compose.demo.yml`，独立 Compose 项目名 `lucy-uat-req0284` 与端口；不启用 `target-10k`/`scale`）。
- 优先复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与既有 named volume；仅在不满足确定性数据/隐藏列/多来源同名/明细未同步场景时自建小批量隔离夹具（隔离栈内，不入库）。
- 改前/候选使用**各自独立数据卷或不可变快照**（避免撤权/同步/授权编辑污染对照）；跑后撤销临时 MCP token/凭据、恢复测试配置。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/mcp-proxy.ts`、`lucy-query-normalization.ts`、`query-guardrails.ts`、`inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts`、`source-ambiguity-gate.ts`、`acl.ts`、`field-exposure.ts`、`detail-recovery.ts`、`question-experience.ts`、`schema-prefixed-field-reference.ts`、`webui/server/hive/*`、`plain-mysql-detail-compile.ts`（与同列车 `REQ-030-113`、`REQ-0252`、`REQ-0212` 及既有 `REQ-0263`/`REQ-0235`/`REQ-0236` 重叠）。
- **建议合入波次**：`REQ-0200`／`REQ-0205` → `REQ-030-113` → `REQ-0252 Step A` → **本条内部能力（参数对象/类型化引用/别名绑定/安全复验/新码登记/受控修订）** → `REQ-0252 Step B`（默认 canonical 与 `originLayer` 中性化）→ 本条 SC-07/SC-08 对外验收；`REQ-0212` 与子合同 B 共用同一信封载体同批或紧邻串行合入。每波合入后同步基线再推进下一条，禁止一次 PR 混入多条。

## 实施任务拆分（待 S2 确权与 S3 开发授权后执行）

1. **Task 0：参数对象、纯规划/单次执行分离与执行计划收口（子合同 A 前置）**
   - 位置：`lucy-query-normalization.ts`、`mcp-proxy.ts`、`schema-prefixed-field-reference.ts`。
   - 内容：显式区分 `originalArgs`/`canonicalArgs`/`BindingPlan`（含 `originalKey`）/`executionPlan`（含 `detailPlan` 与 `resolvedSourceIdentities` 4 元组，不引入虚构 `leaseId`/`sendPermit`）；后续只读 `order_by`；把 `REQ-030-113` 限定在阶段 4（仅可见来源，协同保留 `{expr,name}`/`{field,name}` 对象形态不降级为裸字符串），**不将 `REQ-0263` 三段式前移至 ACL 前**（保留其授权后路径为阶段 6.2，规范化后重建 `finalRefs` 并执行 `checkCaliberBindingGate()`）；拆分纯 `planQuery()`（无 dispatch/无结算/不写审计盘）与唯一 `executeOnce(executionPlan)`（发送前撤权 barrier 复核，外层生命周期终态经 `bindQuestionBudgetSettlement()` 单次结算与单条审计）；`executionPlan.effectiveArgs` 含强制行过滤/明细粒度展开/技术度量/阶段 6.3 适配后全量复验；重验只调 `planQuery`，来源身份变化返回已登记 `ambiguous_field` 停绑；逐引擎统计编译/执行计数。
2. **Task 1：别名表、确定性绑定与阶段 5.5 安全复验（子合同 A）**
   - 位置：新增共享模块（建议 `webui/server/proxy/order-by-alias.ts`）+ `mcp-proxy.ts` 接入；`query-guardrails.ts` 消费绑定结果。
   - 内容：按 Spec §2.2.3 互斥穷尽 1–8 行判定表与 E1–E10 实现（成功行 3/6，拒绝行 1/2/4/5/7，行 8 走既有）；声明比较键统一 trim、区分大小写、保留原值；`dottedDeclarationNames` 独立集合；目标身份在阶段 4 规范化后比较；度量 `expr` 重复裁决；阶段 5.5 对绑定结果全量对象/字符/方向/来源限定复验（E8 非法目标零下游）；成功绑定幂等以 E9 场景实现（`BindingPlan` 保留 `boundFromAlias`，不重解释已绑字段；客户端不可注入）；终态单条审计含双摘要/不可生成原因。
3. **Task 2：类型化字段引用统一消费者与隐藏/未知等价类（子合同 A）**
   - 位置：`field-exposure.ts`、`acl.ts`、`query-guardrails.ts`、`source-ambiguity-gate.ts`、`detail-grain.ts`、`mcp-proxy.ts`。
   - 内容：实现 Spec §2.2.4 `finalRefs` 类型与提取边界（语义度量键/结果别名/物理列/表达式依赖分流，不可解析表达式走既有拒绝合同不放行）；所有消费者统一消费；度量表达式依赖完整授权/曝光；收窄含点 `name`/`Object.values` 粗放采集；按 §2.2.5 扩展曝光快照/接口提供当前 `(identity,connection,source,generation)` **正向可见列清单**（缺失/失败 fail-closed `field_exposure_unavailable`；按来源/身份独立判定裁剪，不受他源裁剪影响；`excluded_by_exposure`/`not_in_visible_allowlist`/`unresolvable_ref` → 同 `field_not_exposed` 同文案零下游、内部类别入受保护审计）；不做目录补证。
4. **Task 3：入口覆盖接线（子合同 A）**
   - 位置：`mcp-proxy.ts` 各分支、`webui/server/hive/row-policy.ts`/`execution.ts`、`plain-mysql-detail-compile.ts`。
   - 内容：按 Spec §2.3 入口矩阵逐项登记并改造：普通 KTX query、`lucy_explain_query`/`data_query_explain` 按 `capabilityId` 路由的独立提前分支（`executed:false`/零 SQL/`isError` 保持省略）、Hive query/explain（不得使用 `argsBeforeRewrite`；保留 `name` 投影名或既有约定）、本地 MySQL 原表明细（不得使用 `argsBeforeRewrite`；重复投影名按既有规则确定性拒绝并纳入断言）、恢复/重验（从 `originalArgs` + 当前快照重跑阶段 1–6.3）、明细规划与原表编译。
5. **Task 4：Tool Schema 描述补全（子合同 A）**
   - 位置：`REQ-0252 Step A` 工具注册表定义（未合入前临时 `mcp-proxy.ts` 的 `lucyQueryTool`/`lucyExplainQueryTool`/`semanticQueryInputProperties`）。
   - 内容：按 Spec §2.4 五点更新 `description` 与 `orderBy`/`order_by` 属性描述；工具名按会话 Profile 用 `formatToolNameForSession` 渲染；保留旧名 `tools/call` 直调别名与 `X-MCP-Tool-Profile: legacy` 逃生；旧名未授权直调与 `lucy_explain_query` 独立授权按既有语义。
6. **Task 5：统一失败信封增量、逐载体矩阵与六项映射（子合同 B）**
   - 位置：`inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts`、`question-experience.ts`、`detail-recovery.ts`、`mcp-proxy.ts`（既有失败投影链路，不新建第二生产者）。
   - 内容：
     - 按 §2.5.1 逐载体矩阵核验/补齐每个载体的 `feedback` 唯一落位与机器字段补齐位置（含 `data` 缺失/非对象、JSON-RPC error、非 RPC、预算/控制面、explain 成功、SSE/坏包/投影失败）；本地安全标量与上游不可信占位区分；成功省略 `isError`；
     - §2.5.2 字段：`message`/`repair`/`failureDimension`/`trace_id`/`originLayer` 登记本地可信白名单（`LOCAL_MACHINE_KEYS`/`SAFE_DATA_KEYS`/`mergeRenderedFailure` 保留集）；`feedback` 不进入文本 JSON 通道；`trace_id` 仅可信上下文；`retryable` 不重定义全局语义，不覆盖既有 `retryable`/`recovery`；`originLayer` 仅公开信封，内部 `timeout-diagnostics` 观测层不动；
     - §2.5.3 六项映射：先 golden 回归冻结既有 reason 生产者（含 `row_policy_*`、`field_not_exposed`、`explicit_table_required:*`、`invalid_arguments:*`）现状分类不改；新码按表登记（新码入 `VALIDATION_REASONS`/`validation_failed`；`upstream_query_error` 入 `UPSTREAM_ERROR_REASONS`/`upstream_error`/unknown）；`REQ-0252` 冲突码映射由共同合同持有（对外 `reason:"invalid_arguments"`、审计 `reason_param` 保留 `order_by_conflict`、`CONFLICTING_ARGUMENT_ALIAS` 协议标签）；非法 Profile 头断言 HTTP 400 + `INVALID_TOOL_PROFILE_HEADER`；终态审计覆盖早拒绝/explain/重验/执行。
     - 审计既有文本判定（`question-experience.ts` 等）不误判新码/上游伪造文本，补负控。
7. **Task 6：可信上游分类合同（子合同 B）**
   - 位置：`webui/server/proxy/upstream-dialect.ts`、Hive 适配器错误分类、代理上游错误处理。
   - 内容：实现 `TrustedUpstreamFailure` 类型、四级优先级（本地→登记适配器→既有方言/恢复域→unknown）与生产映射表（初始为空；真实纯文本 ORDER BY 失败→`upstream_query_error`+`unknown`；测试 adapter `uat-test-upstream` 默认关闭/生产禁用并与生产表物理分离）；禁止字符串/正则/上游自报 `data.reason` 提升或覆盖恢复/审计/体验指标；纯文本归一化经 `REQ-0259`；计数分层（本地 0/0/0；上游恰好 1 次转发，分别记录转发/编译/DB 执行）；`invalid_order_by_field` 仅上游分类臂按 1 次转发。
8. **Task 7：与 `REQ-0212`/`REQ-0235`/`REQ-0236` 联合接线（子合同 B）**
   - 位置：`mcp-proxy.ts` 明细预检/planning/explain 路径、`detail-grain.ts`、`detail-recovery.ts`、`inquiry-feedback.ts`。
   - 内容：保留既有 `detail_reason` 映射与 `detail_grain_internal_error` D2（`PublishedContentUnavailableError` 保持 `definition_or_generation_unavailable`，不归入 D2）；`detail-grain.ts` 透传 `proof.reason`；实现 `REQ-0212` 31 proof reasons + 9 stages + D2 穷举映射（fixture 机器校验）；`recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed",traceId}`；`next_step.retryable:true` 唯一表述；`recovery_pending` 引导先关闭恢复、禁止一键同步 CTA（避免 409）；MCP 热路径使用 generation 绑定来源级缓存不每次全扫 `readPublishPendingSnapshot`；explain 早返回且仅四类子码附 `detailExecutable:false`；`grain_not_exposed` 既有 detail_reason/无 recovery 保持；管理端提示按 `owner|operator` 角色模型与 `pendingDigest` 实现并有真实前台浏览器验收。
9. **Task 8：单测与隔离 Docker UAT 实跑**
   - 单测（`webui/server/proxy/` 新增/扩展 Vitest）：Spec §2.2 表驱动 E1–E8 与边界矩阵；类型化引用/曝光等价类/四组裁剪身份测试（合法混合排序、隐藏表达式依赖、同名真实列、无关来源裁剪配置）；幂等与 `BindingPlan` 反例、恢复竞态、入口矩阵各引擎臂、逐载体信封 Schema、六项映射、可信分类负控、双 Profile Schema。
   - UAT：按 [suite](../qa/uat/suites/orderby-alias-error-envelope/suite.md) + [cases](../qa/uat/suites/orderby-alias-error-envelope/cases.md) 执行 OAE-R0、OAE-01～OAE-10（映射 SC-01～SC-10）；`mip local`（或按风险门升级 `mip linked`）对照使用隔离快照；核心回归臂全过；清理含凭据撤销与配置恢复证明。

## 验收

- **单测必过**：Task 8 全部矩阵（含 E11 规范字段正控、E9 幂等、来源变化 `ambiguous_field`）；新码在 `inquiry-feedback.ts`、`audit-classification.ts`、`audit-trace-span.ts` 登记且未登记码被门禁拦截；golden 既有分类不漂移；终态单条审计。
- **隔离 Docker UAT 必过**（`UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`）：OAE-R0 与 OAE-01～OAE-10 全量通过（SC-01～SC-10），含：
  - `mip local`（实际 diff 命中热路径则为 `mip linked`，链接真实关联套件/基线/结果，缺失证据或退化阻断）对照：改前/候选独立快照、同身份同数据、各 10 轮交替、MCP/API 分列计时、调用次数、错误与恢复；
  - 确定性数据集 + 独立 SQL 有序真值（主键并列/唯一第二排序键/有效 `limit`/分页边界）；
  - 幂等 `N(N(x))=N(x)`（规范化输出+BindingPlan 再入纯函数）、反向声明顺序等价、阶段 5.5 安全复验负控；
  - 授权零放宽、隐藏/未知配对逐项一致、撤权竞态、零下游转发；
  - 逐载体信封与六项审计映射；
  - 双 Profile 能力子集 + `REQ-0205` 完整工具面独立验证；
  - 明细联合合同与既有 `REQ-0259`/`REQ-0205`/`REQ-0212`/`REQ-030-113`/`REQ-0236`/`REQ-0235` 核心回归臂**全部通过；任一项 FAIL 阻断 S5**。
- **子合同分列判定**：A（SC-01～05、08、10）与 B（SC-06、07、09、10）分别给结论，任一未过不得申请 S5。
- **核心回归臂**：`UAT-SUITE-INQUIRY-FAILURE-FEEDBACK` 关键臂、`REQ-0205` 双 Profile、`UAT-SUITE-DETAIL-SYNC-GUIDANCE`、`UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION`、`REQ-0235`/`REQ-0236` 明细恢复回归；任一 FAIL 或未执行且无授权豁免即阻断 S5。

## 完成定义

- 所有改动通过单任务短分支 `feat/req0284-orderby-alias-error-envelope` PR 合入 `main`，不改 `VERSION`，不建 `lucy-v0.44` 分支。
- 必检全绿：`npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate`、`ci-required`；证据脱敏门禁不出现新增违规。
- 配对 UAT 套件实跑 PASS/PASS WITH FINDINGS 并落盘收口记录后，方可申请升级至 `S5`。
- 清理证明：临时 token/凭据已撤销、测试配置已恢复、`docker compose down` 保卷记录、无遗留无主容器。

## 风险

| 风险 | 应对 |
|---|---|
| 别名还原与 ACL/曝光/推断顺序错位或通过别名扩大排序表达 | 冻结 Spec §2.1 阶段 3/4/5/5.5/6 与类型化引用 `finalRefs`；SC-01/02/03/05 对抗锁死零下游 |
| 带点/重复/幂等反例 | `dottedDeclarationNames` 独立集合、统一比较键/目标身份、`BindingPlan` 纯函数与 `bindingPlan` 反例（E2/E3/E4/E7/E8） |
| 第二套规范化/错误生产器 | 复用 `canonicalizeLucyQueryArgs`、统一阶段 4、`REQ-0259` 唯一投影链路 |
| 隐藏/未知不可区分承诺落空 | §2.2.5 公开等价类 + 裁剪身份正向证明 + 配对 query/explain 断言 + 内部类别审计；不查目录补证 |
| 既有载体/唯一 feedback/成功 isError 冲突 | §2.5.1 逐载体 JSON 路径矩阵 + 白名单登记 + 负控 |
| retryable/recovery 与既有域冲突 | 不重定义全局语义；新码冻结表；§2.6 以 REQ-0235/0236 为基线；联合单测锁死 |
| 错误码/审计映射漂移 | §2.5.3 六项映射表；`REQ-0137` 同表；`REQ-0285`（v0.44.x）若合入同表；未登记门禁拦截 |
| 热点文件多线冲突 | 按 §2.7 波次串行合入；每波后同步最新 `origin/main`；不混合多条需求 |
| 性能风险判定不足 | 开工/合入前实际 diff 风险复核；命中权限热路径或共享响应提交升级 `mip linked` |
| KTX 版本行为变化 | 记录 KTX 版本；初始无结构化分类时走 `unknown`；适配器映射按版本锁 fixture；不得文本猜测 |
