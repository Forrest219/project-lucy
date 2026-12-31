# REQ-0377 对抗性评审记录 · 2026-12-31

| 元数据 | 内容 |
|---|---|
| 评审对象 | REQ-0377：语义查询 SQL 编译与独立授权（`data_query_compile`） |
| 评审类型 | 独立对抗性评审（面向「是否可交付推进 S3 开发」的门禁复核） |
| 评审结论 | **NO-GO（退回修订，当前不可交付推进开发；建议自 S2 回调至 S1 修订后重审）** |
| 评审日期 | 2026-12-31（Asia/Shanghai） |
| 代码基线 | `origin/main` @ `20502561ca089bd4636e59930395f98b0dfdd939` |
| 审阅对象指纹（v1.0） | Spec `21a53d0da` · Plan `52619b915` · suite `bdfa8a25d` · cases `d4ebee5ac` · fixtures `4f3f69575` |
| 对象归档说明 | 原工作树 `inbox/20261231-req0377-query-compile`（分支 `docs/req0377-query-compile`）已于 2026-12-31 21:25 备份归档至 `inbox/tier2C-backup-20261231/20261231-req0377-query-compile.{diff,untracked.tar.gz}`；本文件按 `docs/reviews/` 正式格式先行落盘，恢复工作树后可直接迁入 `docs/reviews/2026-12-31-req0377-adversarial-review.md` |
| 授权边界 | 本次仅为只读对抗性评审与文档落盘，不修改任何运行代码，不授予开发、开线、实测或发布授权 |

---

## 1. 结论摘要

**结论：NO-GO（阻断项 5 项，高优设计隐患 4 项）。当前不应授予 REQ-0377 S3 开发授权。**

前一份评审记录（`docs/reviews/2026-12-31-req0377-contract-review.md`）中的 F1～F4 有效推动初稿收敛，但对照 `20502561c` 真实源码与仓库治理规则交叉核查后，发现以下 **5 项阻断级缺口** 尚未闭合：

1. **B1（架构/安全闭口断层）**：「仅普通基表、不含视图」与「仅从已发布快照解析、不探测业务库」在当前代码基线上缺少权威事实源，逻辑未闭环。
2. **B2（核心代码复用假设失真）**：`compile-bridge.ts` + `ast-check.ts` 存在 4 处 MySQL 8.4 真实断层（Hive 解析器安全盲区与检查不全、每次 spawn Python 无取消接口、入口漏拦截 `splitInquiryCaptureArgs` / `translateIncomingToolCall`、物理库名限定与默认 `limit` 冲突）。
3. **B3（发送屏障同步重验断层）**：核心流程第 5 步要求发送窗口「无 `await` 同步重验凭据有效期、授权、披露记录与发布版本」，但语义发布与行策略模板修改均未接入 `authorization-barrier.ts`，且现有权限与快照读取均为 `async`。
4. **B4（通配漏点、动态选择器与退版瘫痪风险）**：`acl.ts` 4 处 `knownTools` 通配点仅锚定 1 处；动态选择器（`prefix`/整 schema）与 `gov_role_apply` / RoleCopy 行为未封闭；旧版 `validateRoleShape` 严格白名单与 `compileRole` 未知工具整角色失败会在退版时连坐打挂双授角色的正常问数。
5. **B5（治理硬规范违规）**：Spec 缺失必填小节 `## Terminology Compliance` 且「生成 SQL」与既有术语冲突；`## 受影响画像` 缺 3 列不符合强制模板；原评审记录未逐项回答 `user-personas.md` §6.1 五问。

此外，按 `DEVELOPMENT.md` 第一性原理「先验证问题，再扩大投入」，在**尚未取得客户目标数据库方言/版本与至少一条脱敏查询样例**前，将 10～14.5（补齐阻断项后实估 14～18）人日投入到「MySQL 8.4 + 单表 + 直接 `SUM` + 仅 `eq` 过滤」的极窄合同，存在显著产品错配风险。

---

## 2. 阻断项明细（Blocker）

### B1｜「仅普通基表、不含视图、不探测业务库」缺少权威事实源
- **合同引用**：`docs/specs/lucy-20261231-query-compile-spec.md` L59（「仅普通基表与直接列映射，不含视图、自定义 SQL、表达式列或隐藏依赖」）、L105（「仅从已发布快照解析指标依赖、字段、物理表、方言与行策略，不探测业务库」）。
- **源码实证**：
  - `webui/server/hive/source-closure.ts` L156–L180：语义层 `manifest` 与 `overlay` 结构中**没有** `table_type` / `objectType` 字段。
  - `webui/server/object-types-sidecar.ts` 与 `webui/server/proxy/mcp-proxy.ts` L4293–L4308：全仓唯一记录 `BASE TABLE / VIEW / MATERIALIZED VIEW` 的位置是独立 sidecar `.ktx-ui/object-types.json`（明确不写入 Schema Manifest），其独立于语义发布版本，带 24h 过期阈值（`OBJECT_TYPES_STALE_MS`），缺失或损坏时返回 `UNKNOWN`。
- **证伪与风险**：
  - 若依赖 `.ktx-ui/object-types.json` 且对 `UNKNOWN` / `stale: true` 执行 fail-closed，则未执行对象类型同步的新建夹具或 24h 后所有合法编译将全线 `compile_unsupported`；
  - 且 `.ktx-ui/object-types.json` 未纳入披露确认摘要绑定，物理表被改为视图后不会触发 `compile_stale`；
  - 若不依赖 sidecar，则在「不探测业务库」的硬约束下无法证明目标不是数据库视图。
- **闭合要求**：明确普通基表判定的唯一权威事实源（例如将经核验的 `objectType` 冻结进发布快照，或明示基于 sidecar 的刷新/过期/缺失策略），并将其纳入披露确认摘要与 `compile_stale` 失效触发条件。

### B2｜`compile-bridge.ts` 与 `ast-check.ts` 对 MySQL 8.4 存在 4 处真实代码断层
- **合同引用**：`docs/specs/lucy-20261231-query-compile-spec.md` L68、L77、L86、L89、L103–L108；`docs/plans/lucy-20261231-query-compile-plan.md` T2（仅估 1.5～2.5 人日）。
- **源码实证**：
  1. **`ast-check.ts` 为严格 Hive 解析器，对 MySQL 8.4 存在安全与语义盲区**：
     - `webui/server/hive/ast-check.ts` L120–L199：不识别 MySQL `#` 单行注释（报 `Unexpected character '#'`）；将 MySQL **条件执行注释 `/*!50000 ... */`** 当作普通块注释静默跳过，形成解析器与 MySQL 8.4 执行引擎的分歧面；将 `"` 固定作为字符串字面量且无条件按 `\` 转义，在 MySQL 默认模式 vs `NO_BACKSLASH_ESCAPES` / `ANSI_QUOTES` 下处理含 `'` 或 `\` 的过滤值存在语义偏移与转义风险（`cases.md` QC-05 亦未覆盖含 `\` 的字面量）。
     - `webui/server/hive/ast-check.ts` L1513–L1635：`checkHiveSql` 仅检查 `limit`、`physicalTables`、`hiddenColumns`、`requiredPredicates`，**未覆盖** Spec L107 承诺的 `GROUP BY` 集合一致、`ORDER BY` 键与方向一致、聚合仅限无 `DISTINCT`/算式的直接 `SUM`、**用户过滤谓词未丢失**、无 CTE/JOIN/子查询/HAVING。
  2. **`compileMysqlSemanticQuery` 每次 spawn Python 子进程且无外部取消能力**：
     - `webui/server/hive/compile-bridge.ts` L598–L645：每次调用都会 `spawn("ktx-daemon", ["semantic-query"])`（未传 `daemon` 时还先 `exec("ktx admin runtime status --json")`），且 `HiveCompileOptions` 无 `AbortSignal` / `cancel()` 支持。
     - `webui/server/proxy/authorization-barrier.ts` L82：`BarrierHandle.trackUpstream` 仅接受 `http.ClientRequest`，无法在客户端断连、撤权或取消时立即终止编译子进程（违背 Spec L108 与 QC-08）。同时未评估在 `2C/4Gi` 起步档位下并发 spawn Python 进程对同栈普通问数（R）MIP 预算的 CPU/内存抖动与限流策略。
  3. **入口参数链路遗漏 `splitInquiryCaptureArgs` 与 `translateIncomingToolCall` 拦截**：
     - `webui/server/proxy/mcp-proxy.ts` L9722–L9746：请求进入后先走 `splitInquiryCaptureArgs`（会剥离 `question`/`follow_up` 等内联捕获键）再走 `translateIncomingToolCall`（`webui/server/mcp/tool-profile.ts` L261 会把 `connection_id` 改名为 `connectionId`）。若未在 L9722 之前为 `data_query_compile` 短路拦截，客户端传入未知键 `question` 会被静默抽走而不按 Spec L68 拒绝，且原文会进入普通问询捕获。
  4. **默认 `limit` 与物理库名限定契约失配**：
     - `webui/server/hive/compile-bridge.ts` L567–L571：省略 `limit` 时默认取 `options.policy.maxLimit`，与 Spec L77「默认取当前工作负载默认值（`defaultLimit`）」矛盾。
     - Spec L86 示例将 `connection_id: "sales"` 直接写为 `FROM sales.orders`，未明确 `connection_id` 与 MySQL 物理 `database.table` 的映射关系，也未证实 `ktx-daemon` 编译 MySQL 时始终输出无歧义的 `database.table`（若输出裸表名，外部引擎默认库不同时直接失败或打错表）。
- **闭合要求**：单列 MySQL 8.4 专用词法/AST 复核规格（禁止 `#`/`/*!...*/`/双引号歧义，覆盖全子句与用户谓词完整性及 `\` 转义矩阵）；为 `compile-bridge` 增加 `AbortSignal` 与 `daemon` 缓存/并发限额设计；在伪代码第 0/1 步明确于 `splitInquiryCaptureArgs` 前短路拦截；明确 `defaultLimit` 来源（`resolveQueryLimitPolicy`）与 `database.table` 物理限定校验规则；据此重估 T2 工作量。

### B3｜核心流程第 5 步「无 `await` 同步重验发布版本与披露记录」缺少底层支撑
- **合同引用**：`docs/specs/lucy-20261231-query-compile-spec.md` L108（「接纳后在同一受保护发送窗口重验凭据有效期、授权、披露记录和发布版本，要求 `sendAdmission` 明确 allow 且租约仍有效……最终检查与提交首字节之间不得 `await` 或释放保护」）。
- **源码实证**：
  - 全仓检索 `narrowAuthorization` 与 `fenceCommittedGuard`：调用方仅含 `admin/access-config.ts`、`admin/agents.ts`、`admin/tokens.ts`、`ops/delegated-token.ts`，**语义发布路径完全未接入发送屏障**。
  - `webui/server/proxy/authorization-barrier.ts` L258–L272：`sendAdmission()` 仅检查撤权序号与 narrowing guards，不检查 Token `expiresAt`、语义发布代次或披露记录摘要；而 `effectivePermissions()`、`loadSourceMap()`、`readAccessConfig()` 均为 `async` 异步读取。
  - 旁路变更源未纳入联动：行策略模板修改（`webui/server/proxy/acl.ts` L2941，改模板不改 Role 版本号）、独立行策略 PATCH（`webui/server/admin/roles.ts` L350）、`gov_row_policy_apply` 与 Agent 个人 `constraints` 修改均可改变最终行域或可披露内容，但 Spec/Plan 未说明它们如何同步推进内存代次与发送屏障。
- **闭合要求**：在 Spec 与 Plan（T3/T4）中明确进程内同步可读的权威内存代次与只读快照结构（覆盖凭据过期时间、角色授权与披露摘要、当前有效语义发布代次、行策略模板代次），明确语义发布与模板修改对同步代次的原子推进，以及与现有 `response_prepared` 账本（`webui/server/proxy/audit-reconcile.ts`）的对接方式。

### B4｜权限通配漏点、动态选择器边界不清与退版连坐瘫痪风险
- **合同引用**：`docs/specs/lucy-20261231-query-compile-spec.md` L57–L60；`docs/plans/lucy-20261231-query-compile-plan.md` 风险与恢复（退版）。
- **源码实证**：
  1. **通配点漏覆盖**：Spec L57 仅锚定 `webui/server/proxy/acl.ts` L3290–L3305，遗漏了同样使用 `policy.knownTools` 做通配展开或放行判定的 `acl.ts` L4897、L6819、L7432 三处。
  2. **动态选择器未写全**：除 `source_scope: "catalog_bound"` 外，现有 `tableSelectors` 还包括 v1 `prefix` 及省略 `names` 的整 schema 选择器（`webui/server/admin/roles.ts` L1121–L1138、`acl.ts` L1564/L1881）。Spec 未明确 Role 混含显式 `names` 与动态选择器时是整角色拒授还是按显式来源裁剪。
  3. **退版连坐瘫痪风险**：`v0.45.1` 的 `validateRoleShape`（`webui/server/admin/roles.ts` L1060–L1132）对 `role.*`、`role.allow.*`、`tableSelector.*` 执行**严格键白名单拒绝**，且 `compileRole`（`webui/server/proxy/acl.ts` L2913）遇到不在 `knownTools` 中的工具名会令**整条 Role 编译失败**（`role_resolution_failed`）。若在双授角色中同写 `lucy_query` + `data_query_compile` 并内嵌披露确认字段，退版前只要漏删任一角色的该字段/工具，回滚后连带打挂原有 `lucy_query` 正常问数。
  4. **其他写通道合同不完整**：未明确 `gov_role_apply`（`webui/server/ops/delegated-role.ts`）、RoleCopy（`roles.ts` L1946/L3564）、导入导出在面对已含 `data_query_compile` 角色时的具体语义（例如 RoleCopy 是剥离保存还是拒绝操作；`gov_role_apply` 修改同角色无关字段时如何校验不扩大且不静默失效）。
- **闭合要求**：补全 `acl.ts` 全部 4 处通配点约束；明确 `prefix` 与整 schema 选择器判定规则；明确披露确认记录存储选型（优先评估与 `access.yaml` Role 字段解耦的独立存储或配套机器预检退版脚本，防止退版破坏双授角色旧主路径）；明确 `gov_role_apply` / RoleCopy / 导入导出的确定性规则。

### B5｜治理硬规范违规（须先修文档形态再重审）
- **规则依据**：`docs/governance/DEVELOPMENT.md` L284–L298（必填 `## Terminology Compliance`）、`docs/governance/spec-and-ledger-governance.md` L384/L396/L450–L451、`docs/governance/user-personas.md` §5.1 与 §6.1。
- **违规事实**：
  1. **缺失 `## Terminology Compliance` 小节，且「生成 SQL」术语冲突**：Spec 全文无 `## Terminology Compliance`；交互合同 L128 宣称「本条新增：生成 SQL」，但 `webui/docs/00-product-terminology-standard.md` L774 已将 `生成 SQL` 登记为 `Generated SQL`（名词：调用流水 `generated_sql` 列）。直接复用作角色工具能力名会导致「能力名称」与「审计列名」一词两用冲突。
  2. **`## 受影响画像` 形态不合规**：Spec L111–L118 仅有 3 列（`画像 | 判定 | 影响与验收`），不符合 `user-personas.md` §5.1 强制 6 列模板（缺少「变更前体验」「变更后体验」「负向时的补偿路径」）。
  3. **原评审未履行 `user-personas.md` §6.1 五问**：`docs/reviews/2026-12-31-req0377-contract-review.md` 未逐项回答五问即签发 S2 PASS，不符合 §6.1/§6.2 硬门禁。
- **闭合要求**：补写 `## Terminology Compliance` 并消解「生成 SQL」术语冲突（改用与 `Generated SQL` 区分明确的能力术语，或同步修订术语标准）；按 6 列模板重写 `## 受影响画像`，并如实评估高频语义发布触发重确认对 P2·权限授权面与 P1·问数面的影响。

---

## 3. 高优设计隐患与投入风险（Major）

| 编号 | 隐患与事实 | 建议处置 |
|---|---|---|
| M1 | **全局发布版本绑定导致无关表发版连坐 `compile_stale`**：Spec L59–L60 将披露确认绑定至全局/连接级发布版本（如 `pub-17`）。修改无关表描述导致快照升至 `pub-18` 时，所有已确认 `orders` 的编译角色将集体失配中断，迫使管理员逐角色重确认 | 披露确认改为绑定**来源级规范化定义摘要**（物理映射 + 可见列集 + 允许的 SUM 定义 + 基表证据 + 规范化行策略摘要），仅在实质披露内容变更时失配；响应仍返回当前 `semantic_version` 供溯源 |
| M2 | **缺少客户侧最小问题验证，存在产品错配风险**（`DEVELOPMENT.md#problem-validation`）：需求正文 L15–L16 承认尚未取得客户目标方言与脱敏查询。首期合同将 `filters[].op` 锁死在仅 `eq`（无 `>=`/`<=`/`between`/`in`）、仅单表直接 `SUM`、仅 MySQL 8.4；只要真实业务题带日期区间或使用其他引擎，投入 14～18 人日即可能 0 可用 | 在授予 S3 开发授权前，先取得客户目标方言/版本、SQL 模式与至少 1 条脱敏查询样例，复核首期范围是否需调整（或显式拍板仅做基准原型） |
| M3 | **关键 API、Schema、审计白名单与组件改造仍停留在散文层**：缺两步预览确认 API 的路径/请求响应字段/过期策略；缺 `order_by` 按已选指标排序的精确写法（`orders.amount_sum` vs `amount_sum`）与数值型 filter 类型边界；缺 `access_log` 各列置空/编码白名单及 `usage`/`ops_calls` 统计排除口径；`RoleToolGrants.tsx` 当前按 legacy 名分组且仅持 `string[]`，与每来源披露确认区（E8/E9）及空范围交互（E2 vs E8）的耦合面被低估 | 在 Spec 补齐 API/JSON Schema/审计列映射与前端交互状态表，并按真实改动面重估工时（预计由 10～14.5 人日上修至 14～18 人日） |
| M4 | **版本列车容量与 PR 合并门禁前置**：`v0.46.0` 已超 5 项 Spec 容量黄灯提示线；合入当前 `main`（`VERSION=0.45.1`）时会触发 `Future-version merge gate`（REQ-0331） | 重估工时后与 `v0.46.0` 可用容量余量一并报版本负责人裁定；提交 PR 时按 REQ-0331 准备白名单审批人确认 |

---

## 4. `user-personas.md` §6.1 强制五问逐项核对

| # | 审查项 | 核对结论 | 依据与意见 |
|---|---|---|---|
| 1 | 触及哪几个画像的哪几个子面？ | 触及 **P1·问数面**、**P2·权限授权面**、**P2·语义口径面**、**P3·运行观察面**、**P3·交付运维面**、**P4·口径质量面** | MCP 工具面（`mcp-proxy.ts`）、角色编辑器与两步确认（`RoleToolGrants.tsx` / `roles.ts`）、语义发布失效联动（`source-closure.ts`）、编译进程资源与退版流程（`compile-bridge.ts` / `acl.ts`）、审计统计隔离（`audit.ts`） |
| 2 | 各画像变更前后的可观察行为？ | **退回（形态缺项）** | Spec 仅用 3 列表格简写结论，未分别写明 4 画像变更前后的可观察行为，不符合 `user-personas.md` §5.1 |
| 3 | 判 `↓` 的补偿路径、部署实况与验收编号？ | **退回（存在未披露负向）** | 按当前全局发布版本绑定设计（M1），无关表发版会令已授编译角色集中 `compile_stale`，对 **P2·权限授权面**（重确认负担）与 **P1·问数面**（业务系统中断）均构成潜在局部 `↓`，且退版存在连坐打挂风险（B4），但 Spec 全部标为 `↑`/`＝` 而未给补偿路径 |
| 4 | 是否触发 §4.4「最差口径」或「产品级复核」？ | **触发（需修订消除或显式裁定）** | 若维持「全局发布版本失配」，P1·问数面与 P2·权限授权面将触发最差口径与产品级复核；改为来源级定义摘要绑定（M1）并在 Spec 写明失效后重确认路径与补偿验收后，可消除非必要的全量中断 |
| 5 | 是否存在漏检画像？ | **存在子面漏检** | P3 仅写了「沿用现有追踪和资源管理（＝）」，漏检了 **P3·交付运维面**（每次请求 spawn Python 子进程的资源预算管理，以及退版前须逐角色清除编译授权否则旧版 `compileRole` 失败的运维约束） |

---

## 5. 治理落盘清单与原评审复核

| 审查项 | 结论 | 核对依据 | 说明 |
|---|---|---|---|
| 机器门禁（`lint:spec-docs` / `lint:e2e-ledger`） | 通过（不替代人工复核） | 2026-12-31 实跑 `node scripts/lint-spec-docs.mjs --file` 与 `npm run lint:e2e-ledger` 均通过 | 机器门禁不检查缺失 `## Terminology Compliance`、不校验 `## 受影响画像` 列结构、不核对底层代码复用断层 |
| 原评审 F1～F4 复核 | 部分有效，签发 S2 过早 | `docs/reviews/2026-12-31-req0377-contract-review.md` | F1～F4 指出的 4 组问题均属实且推动了改进，但遗漏 B1～B5 与 M1～M3，不足以支撑 S2 冻结与推进 S3 开发 |
| 导航 IA 变更（落盘清单第 21 条） | 无变更（通过） | Spec L27、L122、L155 | 复用 `/admin/roles/new`、`/admin/roles/:roleId`，不增删一级/二级菜单或页内分页 Tab |

---

## 6. 推进开发前的 Must-Fix 清单

1. **客户侧前提验证**：取得客户目标方言/版本、SQL 模式与至少 1 条脱敏查询样例，核对首期极窄范围是否真能交付客户价值（M2）。
2. **修复文档硬形态**：补齐 `## Terminology Compliance` 并解决「生成 SQL」术语冲突；按 6 列模板重写 `## 受影响画像` 并补齐子面分析（B5）。
3. **闭合 4 项技术架构断层**：
   - 定型 `BASE TABLE` 权威事实源与缺失/过期策略（B1）；
   - 补齐 MySQL 8.4 专用 AST/转义复核规格、`compile-bridge` `AbortSignal` 与并发预算、`splitInquiryCaptureArgs` 前置短路、`defaultLimit` 与物理库名限定规则（B2）；
   - 补齐发送窗口「无 `await` 同步重验」的内存代次模型，将语义发布与行策略模板修改接入同步代次推进（B3）；
   - 改为**来源级定义摘要绑定**避免连坐 `compile_stale`（M1）；覆盖 `acl.ts` 全部 4 处通配点、动态选择器（`prefix`/整 schema）、`gov_role_apply`/RoleCopy 规则，明确独立存储或退版机器预检以防双授角色瘫痪（B4）。
4. **补齐可编码契约与重估容量**：给出两步预览确认 API 契约、完整入参 JSON Schema、`access_log` 白名单列映射与前端组件边界，重估工时后复审 S2，再由委托人裁定是否授予 S3 开发授权（M3、M4）。
