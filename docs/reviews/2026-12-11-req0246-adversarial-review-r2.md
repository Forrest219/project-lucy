全部证据收集完毕。汇总裁决与报告。

---

# REQ-0246 第 2 轮对抗性评审报告（红队 · 只读）

## 一、裁决：**BLOCK**

v0.2 对 R1 的 3 个 P0 的**合同层修复是真实的**（非措辞粉饰），F-01/F-02/F-03 的修复方向在现有代码结构上可落地。但 v0.2 引入/残留了 **2 个新的 P0 级漏洞**：① F-05 针对的“新建表脏名生成器”实际走 `writeSchemaManifestAppend` 这条**第五发布入口**，而 v0.2 的四入口清单与 SC-08 均未覆盖它——按清单实现可通过全部 SC 却放开工单场景的再生；② D3 的 `nonAsciiColumns` 未与字段暴露裁剪求交，按 SC-03 字面实现会把**已被 ACL 裁剪隐藏的中文列名**回吐给 Agent，与 REQ-030-012 的元数据最小化合同正面冲突。另有 5 个 P1 未闭合。必须先修再进 S2。

---

## 二、R1 闭合核对表（F-01–F-20）

| ID | R1 级别 | 裁定 | 证据与说明 |
|---|---|---|---|
| F-01 | P0 | **CLOSED** | 组合输出合同已写死：spec.md:21、126-129（两段∈knownSchemas 不产反向 warning；∉则拒绝；三段不产反向），SC-01 spec.md:251 明确“不得出现反向 warning”，SC-10 spec.md:260 要求旧断言改写 diff 清单。可实现：`detectL1QueryBindWarnings`（webui/server/semantic-query-bind.ts:222-228）severity 体系支持 blocking（semantic-query-bind.ts:6-10），调用方持有 conn（webui/server/semantic-checks.ts:440-446）。残余缺口转入新发现 R2-4（ack 越权）与 R2-8（engine/driver 判定基线）。 |
| F-02 | P0 | **CLOSED** | 权威来源/禁止来源/fail-closed 已写死：spec.md:22、107-113；SC-06 spec.md:256 含自污染反例。探针先例成立：`SQLSERVER_SCHEMA_EXISTS_SQL`（webui/server/live-tables.ts:113）、`defaultPresenceCheck` 预算模式（webui/server/project.ts:2365-2412）。残余：`known_schemas` 键名未过 KTX 实查门（新发现 R2-3）。 |
| F-03 | P0 | **CLOSED** | 方括号移出出口并显式拒绝：spec.md:23、104、272；SC-01 仅点分样例（spec.md:251）。与全仓解析器一致：`ENABLED_TABLE_NAME_RE`（webui/src/lib/enabled-table-identity.ts:28-30）、`parseQualifiedTable`（webui/server/semantic-identity.ts:171-179）、`parseOverlayTableRef`（webui/server/semantic-assets.ts:686-693）。 |
| F-04 | P1 | **CLOSED** | 单段名删除：spec.md:24、101；与 `validateEnabledTables` 非 sqlite/duckdb 两/三段强制（webui/server/enabled-tables.ts:393-407）及 REQ-0196 D2（docs/specs/lucy-20261030-sqlserver-table-identity-spec.md「D2」）对齐。 |
| F-05 | P1 | **PARTIAL** | 合同已写（spec.md:25、115-118；SC-07 spec.md:257），读路径保留逻辑名的口径明确（`tableYaml` 回退在 webui/server/semantic-layer.ts:313，:750 只读）。**但**“追加写入”的实际入口 `writeSchemaManifestAppend`（webui/server/schema-manifest-append.ts:204，含独立 `withPublishCoordinator`＋`openPromotingContentRelease` 窗口）不在四入口清单（spec.md:123）与 SC-08（spec.md:258）中 → 新发现 R2-1（P0）。 |
| F-06 | P1 | **PARTIAL** | 上限与降级已写（spec.md:26、176；SC-04 spec.md:254）。**但**状态机制不可推导：伪代码 `questionState.dialectFingerprints`（spec.md:240-244）在代码中不存在；点名复用的 `REPEAT_REJECTION_HINT` 模式实为 **60s TTL 二元“刚拒绝过”标记**（webui/server/proxy/rejection-guard.ts:85-118、137-140），不是每问询计数器；指纹键缺 identity 维度（spec.md:176）→ 跨租户串扰；“无 turnId”回退未定义（预算侧先例是 `scope:<credential/session>`，webui/server/proxy/question-experience.ts:559-563）→ 新发现 R2-5（P1）。 |
| F-07 | P1 | **CLOSED** | 顺序合同已写（spec.md:27、175）。可实现：pushdown 守卫在 mcp-proxy.ts:5963-6010 整体替换 body，D4 分类先行的插入点存在；`decisionReason` 组装在 mcp-proxy.ts:6060-6064。残余：`classifyFailure` 对 errorDetail 文本的独立复测（webui/server/proxy/question-experience.ts:1588）会让审计 `failureDimension` 仍报“过滤条件下推”（R2-9，P2）；SC-04 的 STRUCT( 用例须含 `AS field` 才真正进入守卫分支（矩阵增量）。 |
| F-08 | P1 | **CLOSED** | 注入点后置＋fail-closed 保留固定提示已写（spec.md:28、158）。机制核对：trim 失败时代理整体替换响应体且当前**无** `detail` 键（webui/server/proxy/mcp-proxy.ts:5937-5946），需 additive 补 `result.detail`——可行但落点未锚定（R2-12，P2）。 |
| F-09 | P1 | **PARTIAL** | 结构化优先/恰好两段/三段反例已写（spec.md:29、133-135；SC-02 spec.md:252）。**但**“结构化错误码通道”的可达性未验证：全代理无任何读取上游结构化错误号的先例（检索 sqlstate/errorNumber 无命中），Plan 开工前置（plan.md:21-25）只采样文本原文、未实查 KTX 错误信封形状；若信封无 error number，中文环境按 spec.md:135 退回泛化 `upstream_error`——**工单 30 次报错在其实际发生环境中仍不归因**。SC-02“中文 lcid 文本不得误归因”与 D2“208 但文本非英文仍归因”（spec.md:135）表述相抵（R2-6）。 |
| F-10 | P1 | **CLOSED** | 引擎隔离＋采样回填硬前置（spec.md:30、172、265；plan.md:22-24“采样结论必须回填…才允许 S2 终稿确权”），R1 §3.8 的顺序颠倒已修正。 |
| F-11 | P1 | **CLOSED** | 落点写死且实测兼容：`upstream_dialect_error:*` 不撞任何既有分类集合（audit-trace-span.ts:179-221 各集合均为全等/其他前缀），outcome=error 时经 fall-through 精确产出 `reason_code=upstream_error`、`error_category=upstream_failed`（webui/server/proxy/audit-trace-span.ts:236-260）；`redactReasonParam` 自动过 `redactAuditText`＋128 字节（audit-trace-span.ts:23、170-174；webui/server/security/redaction.ts:37）。`upstream_dialect_error:sqlserver_missing_schema`（42B）/`…starrocks_unexpected_paren`（47B）均 ≤128。 |
| F-12 | P1 | **CLOSED** | SC-10 显式清单（spec.md:260），全部套件实存：`enabled-table-identity.test.ts`、`semantic-query-bind-guard.test.ts`（旧断言在 ：151）、`mcp-proxy-audit-meta.test.ts`、`api.semantic-assets.publish.test.ts`（webui/server/__tests__/）、REQ-0196 UAT（docs/qa/uat/INDEX.md:63）。 |
| F-13 | P2 | **CLOSED**（含缺口） | maskDdl 语义复用＋四载体＋报错内容已写（spec.md:166-167；SC-05 spec.md:255；`maskDdl` 实存 webui/server/hive/doris-partition-profile.ts:58-100，未导出需复制语义——Plan 已按“复用语义”表述）。缺口：载体清单漏 overlay `columns[].expr` 与 `joins[].expr`（两处均为真实表达式载体，见 webui/server/semantic-query-bind.ts:64-77）→ R2-11（P2）。 |
| F-14 | P2 | **CLOSED** | `engine === "starrocks"` 含 `-mysql` 与显式 engine（spec.md:30、142），与 `connectionEngine`（webui/server/project.ts:451-453）一致。 |
| F-15 | P2 | **PARTIAL** | 时点/幂等/并发已写且可落地：两直接写路径的窗口结构核实（semantic-layer.ts:961-976、1371-1385，校验可插在 `openPromotingContentRelease` 之前；抛错即无 promoting/journal 残留）；publishSemanticAssets 的 recovery 前置检查先于锁（semantic-assets.ts:3569-3575）。缺口同 R2-1（第五入口缺席）。 |
| F-16 | P2 | **CLOSED** | 单一常量源已写（spec.md:111）。失准点：被引对齐物 `SQLSERVER_SYSTEM_SCHEMAS`（live-tables.ts:104）**不含 `dbo`**（R2-13，P2）。 |
| F-17 | P2 | **CLOSED** | 固定模板＋redact＋结构化字段已写（spec.md:157-158、286；SC-09 spec.md:259）。hint 本体仍无字节上限数值（R2-10）。 |
| F-18 | P2 | **CLOSED** | `SQLSERVER_AMBIGUOUS_TWO_PART` 已入术语表与矩阵（spec.md:60、97、284）。投放通道未锚定（R2-10）。 |
| F-19 | P2 | **CLOSED** | additive 表述＋MySQL 零键反例（spec.md:35-38、253）。 |
| F20 | P2 | **CLOSED** | 四段/临时表显式拒绝（spec.md:59、102-103、272）。 |

---

## 三、新增发现表

### P0

| ID | 攻击场景 | v0.2 为什么仍挡不住 | 必须补的合同/测试 | 建议修复 |
|---|---|---|---|---|
| **R2-1** | 治理方经 `POST /api/schema-manifests/BIDM/_schema/tables` 追加新表且不填 `table:`（append 节点仅做 TABLE_NAME_MISMATCH／OVERLAY_ONLY_KEY 校验，`table` 可缺省，webui/server/schema-manifest-append.ts:158-170、204-260）。Manifest 落盘后运行时物理名回退为逻辑名 `BIDM.dm_x`（REQ-0196 D1），30 次 `Invalid object name` 场景原样再生。 | spec.md:123 四入口清单与 SC-08（spec.md:258）均不含该入口；而 F-05 自己写“Manifest/**追加写入**…返回 SQLSERVER_PHYSICAL_TABLE_REQUIRED”（spec.md:117）——同一份 Spec 对“追加”是否设门自相矛盾。该路径不经 `runSemanticTableCheck`（该函数仅 batch/assets 调用），也不经 ack 校验。 | ① D1/F-15 入口清单改为五入口（补 `writeSchemaManifestAppend`）；② SC-08 增加 append 用例；③ 合同写明校验插在该入口 `withPublishCoordinator` 内、`openPromotingContentRelease`（schema-manifest-append.ts:214）之前；④ 集成测试：append 无 `table:` → 400 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`＋无 promoting/journal；append 三段名放行并与启用表闭环。 | 在 `planSchemaManifestAppend`（预览期）与 `writeSchemaManifestAppend`（窗口内、open 之前）双点挂同一共享校验函数；SQL Server 之外的引擎行为不变。 |
| **R2-2** | 治理方对 StarRocks 源启用字段暴露裁剪，隐藏敏感中文列（如「身份证号」）；Agent 调 `lucy_read_source`，`dialectHint.nonAsciiColumns` 把被裁剪列名原样回吐，Agent 据此构造后续探测——绕过 REQ-030-012 D21/D22 的元数据最小化（`stripUnexposedColumnsFromArray`，webui/server/proxy/field-exposure.ts:1064-1066；trim 失败时“绝不返回原始载荷”，field-exposure-discovery.ts:81-108）。 | spec.md:157 仅按“列名形态”（非 ASCII/空格/符号）定义清单，未与暴露判定求交；伪代码 spec.md:214 的 `sourceMeta.columns` 未指明取裁剪前还是裁剪后；SC-03（spec.md:253）反而把“trimmed 载荷仍含 hint＋精确清单”定为验收——按字面实现即泄密。 | ① D3 增加硬条款：`nonAsciiColumns` 必须派生自**裁剪后**仍暴露的列集；② SC-03 增加反例：被暴露策略排除的中文列不得出现在 hint（成功、trimmed、fail-closed 三形态）；③ 与 REQ-030-012 的关联合同在元数据表登记。 | hint 构建从 `trimDiscoveryPayload` 返回的 payload 取列；fail-closed 形态维持“固定提示、无列名清单”（已写，保留）。 |

### P1

| ID | 攻击场景 | v0.2 为什么仍挡不住 | 必须补的合同/测试 | 建议修复 |
|---|---|---|---|---|
| **R2-3** | `known_schemas` 作为 ktx.yaml 连接新键落盘后，KTX 运行时对连接配置做严格解析（或未来版本收紧）→ 整条连接加载失败，波及该连接全部查询——比“发布被拒”严重一个量级。 | Plan 开工前置（plan.md:21-25）没有 KTX 键名实查项；而治理先例明确要求此类实查（REQ-0196 v1.1：“写入 ktx.yaml 的精确键名以开工前置实查 @kaelio/ktx@0.16.0 … 为准”，docs/specs/lucy-20261206-sqlserver-connection-full-loop-spec.md:21、59②）。 | 开工前置新增：实查 KTX 对连接级未知键的容错（含 `-mysql` 变体路径）；不可容忍时的备选承载（Lucy 侧独立配置文件/注释锚点）与迁移口径；SC-06 增加“含 known_schemas 的 ktx.yaml 被 KTX 正常加载”断言。 | 仿 REQ-0196 先例写“键名实查门禁”，未实查不得写盘。 |
| **R2-4** | 单表保存路径对 query-bind 风险设有 `acknowledgeQueryBindRisk` 越权通道（webui/server/semantic-assets.ts:3493-3526：`acknowledgeQueryBindRisk` 为 true 直接放行 warning 族）。若实现者把 D1 拒绝落进 `QUERY_BIND_WARNING_CODES` 族（F-01 条文的自然读法），客户端带 `ack:true` 重发即洗白，与 D1“拒绝发布”和 SC-08 幂等冲突。 | spec.md:128 写“与 D1 一致地拒绝（不是 warning）”但未指明落点层级与 bypass 关系；`collectQueryBindRisks` 只收集 warning 族（semantic-query-bind.ts:359-376），blocking 原因在该路径不阻断——两层语义未拼合。 | 合同写死：D1 拒绝由窗口内门禁**无条件**执行，不可被任何 ack 越过；query-bind 改写层只负责移除反向 warning（可另发不可 ack 的信号）。测试：`ack:true` 提交两段脏名仍被拒。 | 拒绝的唯一执行点＝发布窗口门禁；`SQLSERVER_SCHEMA_SEGMENT_MISSING` 不进 QUERY_BIND_WARNING_CODES。 |
| **R2-5** | 见 F-06 PARTIAL。并发/跨问题/跨租户三向攻击：60s TTL 复用使 Q2 在 Q1 失败 60 秒内直接吃到降级提示（跨问题泄漏）；无 turnId 的裸 MCP 客户端永不收敛或全局共享计数；伪代码键缺 identity（spec.md:176、240-244）→ 用户 A 的失败消耗用户 B 的 hint 配额。 | “每问询”与 60s TTL 二选一都写不出来：复用模式是二元标记不是计数器；`questionState` 不存在；无 turnId 回退未定义（预算先例 question-experience.ts:559-563 可借鉴但 Spec 未引）。 | 写死：状态作用域（建议 turn 级，键＝identityId＋turnScope＋connectionId＋sourceName＋归一化错误指纹；无 turnId 回退 credential/session 级）；TTL/淘汰；单实例假设显式声明（同 QuestionBudget D-24 口径）；SC-04 增加跨问题重置、跨租户隔离、无 turnId 三用例。 | 若坚持复用 rejection-guard 载体，需为其扩展计数能力并改 Spec 措辞为“每作用域”；否则改为 turn 级独立计数器。 |
| **R2-6** | 客户为中文 lcid（工单实际环境）：若 KTX 错误信封不含结构化 error number，则按 spec.md:135 退回泛化 `upstream_error` → P4 画像宣称“消除 93 次报错”在该环境不可兑现；同时 SC-02 的“中文 lcid 文本不得误归因”可被读成“中文文本一律不归因”，与 D2 矛盾。 | 结构化通道可达性零验证（见 F-09 PARTIAL）；采样项只采“报错原文”，未采“信封结构”。 | ① 开工前置增加：实查 KTX MCP 错误信封是否透出驱动级错误号/SQLSTATE，并冻结样本信封形状；② 无结构化通道时，明确要么从中文样本归纳受控词表（回填 D2）、要么显式接受不归因并修改 P4 判据；③ SC-02 措辞改为“无结构化码且非已知形态→不归因（泛化 upstream_error），中文样本命中已知形态→按合同归因”。 | 把“结构化码优先”从假设升级为经验证的前置事实。 |
| **R2-7** | D2/D4 命中后，`recoveryForUpstreamResponse` 仍会按既有口径计算 `retry_same_request`（webui/server/proxy/detail-recovery.ts:59-77），且 `withRecovery` 只在 `data.recovery` **不存在**时写入（detail-recovery.ts:79-92）。方言处理器若自行先写 `data.recovery={hint}`，标准字段（action/traceId/executionStatus）整体丢失；若后写，hint 被跳过。Agent 面前出现“retryable:false＋请重试原请求”或“改写重试＋retry_same_request”的自相矛盾指引（R1 §3.6 未闭合，v0.2 changelog 未处理）。 | spec.md:136 只定义了 `hint` 的位置，未定义 `recovery.action` 的取值与写入顺序。 | 合同写死：方言命中时 recovery 对象的完整形状——D2 建议 `action:"handoff"`（治理方改资产）、D4 建议 `action:"fix_input"`；hint 合入既有 recovery 而非替换；traceId 保留；`_meta.lucy.recovery` 镜像机制指明实现点（可参照 `data:{reason,retryable}`＋`_meta.lucy` 双写先例，mcp-proxy.ts:10703）。测试：SC-02/SC-04 断言 action、traceId、hint 三者共存。 | 在 mcp-proxy 的 recovery 组装点前置方言分类并合并字段。 |

### P2

| ID | 发现 | 证据 |
|---|---|---|
| R2-8 | D1 门禁按 `conn.engine ∈ [sqlserver, mssql]` 判定，query-bind 按 driver 子串判定（`engineToken`，semantic-query-bind.ts:175-179）；`connectionEngine` 显式 engine 优先（project.ts:451-453）。`driver: sqlserver`＋`engine: mysql` 的错配连接会被 D1 跳过却被 QUERY_BIND 警告——两层判定基线应统一为一个引擎解析函数。 | spec.md:190-191 vs semantic-query-bind.ts:175-179 |
| R2-9 | 方言命中后审计 `failureDimension` 仍可能为“过滤条件下推”（`classifyFailure` 用 errorDetail 文本复测 `isFilterPushdownText`，question-experience.ts:1588），与 `decision_reason=upstream_dialect_error:*` 并存 → 运维报表双信号矛盾。 | spec.md:175 vs question-experience.ts:1588 |
| R2-10 | `SQLSERVER_AMBIGUOUS_TWO_PART` 的投放通道未锚定（PUT 源路由响应无 warnings 字段，index.ts:1523-1560；“warning 进入…审计”（spec.md:284）对发布路径无对应审计通道——`auditedWriteFile` 不承载校验 warning）；`nonAsciiColumns`“长度有界”（spec.md:157）与 hint 均无数值上限（仅 `reason_param` 有 128B）。 | spec.md:284、157 |
| R2-11 | 反引号静态扫描载体清单漏 overlay `columns[].expr` 与 `joins[].expr`（均为 `collectReferencedColumns` 认定的真实载体）。 | spec.md:165 vs semantic-query-bind.ts:64-77 |
| R2-12 | D3 additive 字段与 fail-closed `detail.dialectHint` 未锚定到实际信封路径（当前 fail-closed 响应体无 `detail` 键，mcp-proxy.ts:5937-5946；`_meta.lucy` 结构先例在 mcp-proxy.ts:5467）。 | spec.md:158 |
| R2-13 | “统一从单一常量源导出（与 live-tables.ts:104 对齐）”：被引常量无 `dbo`，字面对齐会使内置兜底缺最常用 schema（实际影响被 fail-closed 分支吸收，但表述失准）。 | spec.md:111 vs live-tables.ts:104 |
| R2-14 | D1 活体探针在发布锁内执行：`withPublishCoordinator` 串行化全部内容写（semantic-layer.ts:961-964），每次保存一次 `sys.schemas` 往返（无缓存条款、无预算数值）；悬挂连接可拖住全局发布窗口至探针超时。 | spec.md:109、184 |
| R2-15 | 门禁无灰度/急停开关（对照 `filterPushdownGuardEnabled` 先例）；fail-closed 主路径逃生存在（三段名/显式 table/白名单），故仅列观察项：建议声明“开关仅用于回滚、默认开启”。 | spec.md 全文无开关条款 |
| R2-16 | `mssql` driver：新门禁视为 SQL Server，但 `isSqlServerDriver`（大小写不敏感对齐）只认 `sqlserver`（enabled-table-identity.ts:33-35）——两合同对同一连接的“SQL Server 认定”不一致（存量问题，本条放大了影响面）。 | spec.md:93 vs enabled-table-identity.ts:33-35 |
| R2-17 | 静态指令“Retry the same fingerprint at most once”（mcp-proxy.ts:3425）与“第 2 次仍注入完整 hint”的设计需在 instructions/diff 清单中一并声明，避免两套重试口径各说各话。 | spec.md:176 vs mcp-proxy.ts:3425 |

---

## 四、Spec 内部矛盾 / 不可测试表述（单列）

1. **F-05“追加写入阻断”（spec.md:117）vs 四入口清单无 append（spec.md:123）**——同一 Spec 对第五入口一有一无（R2-1）。
2. **D2“结构化码 208 但文本非英文仍归因”（spec.md:135）vs SC-02“中文 lcid 文本不得误归因”（spec.md:252）**——歧义，需改写。
3. **“每问询最多 2 次”（spec.md:176）vs 复用 60s TTL 模式（rejection-guard.ts:85-118）**——两种时间域不可兼得（R2-5）。
4. **伪代码收敛键 `(connectionId, sourceName, fingerprint)` 无 identity（spec.md:176、240-244）**——多租户下不可实现为所写。
5. **“长度有界”（spec.md:157）无数值**——不可证伪。
6. **“warning 进入发布结果与审计”（spec.md:284）**——发布路径 warning 的审计落点不存在（R2-10）。
7. **“与 live-tables.ts:104 对齐”（spec.md:111）**——被引常量无 `dbo`（R2-13）。
8. **SC-03“精确清单”未定义列源（spec.md:253）**——两种实现都“通过”验收，其中一种泄密（R2-2）。
9. 伪代码 `resolvePhysicalTableOrReject` 末行 `return entry.table || ...`（spec.md:209）在 SQL Server 分支已不可达，仅为死代码噪音（建议删除以免误读为放行路径）。

---

## 五、最小对抗性测试矩阵增量（仅列 R1 未覆盖或需改写）

| # | 用例 | 输入 | 期望 |
|---|---|---|---|
| T-A | **append 入口拦截（P0）** | `POST /api/schema-manifests/<conn>/<schema>/tables`，sqlserver，节点无 `table:` | 400 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`；无 promoting/journal；dryRun 同样拒绝预览放行 |
| T-B | append 三段名放行 | 同上，`table: BIDM.dbo.t` | 写入成功；启用表闭环正常 |
| T-C | **暴露反例（P0）** | StarRocks 源启用裁剪，敏感中文列被排除 | 成功/trimmed 形态的 `nonAsciiColumns` 均不含该列；fail-closed 无列清单 |
| T-D | fail-closed 落点 | 字段暴露 fail-closed | 按合同锚定位置（如 `result.detail.dialectHint`）出现固定提示，无列名 |
| T-E | known_schemas KTX 兼容 | 含 `known_schemas` 的 ktx.yaml | KTX 正常加载该连接并完成一次真实查询（实查门禁的回归化） |
| T-F | 收敛作用域 | 同指纹跨两个问询／跨两个身份／无 turnId | 跨问询计数重置（若裁定 turn 级）；跨身份互不影响；无 turnId 走声明的回退作用域 |
| T-G | 结构化通道 | 冻结 KTX 错误信封样本 | 有 error number→结构化归因；无→按合同降级路径（非猜测） |
| T-H | ack 越权反例 | 两段脏名＋`acknowledgeQueryBindRisk:true` | 仍被 D1 门禁拒绝 |
| T-I | recovery 形状 | D2/D4 命中 | `data.recovery` 同时含合同 `action`、`hint`、`traceId`；`withRecovery` 不覆盖；`_meta.lucy.recovery.hint` 镜像存在 |
| T-J | SC-04 强化 | 错误文本 `... AS field ... STRUCT(`（真正满足守卫触发条件） | 返回方言 hint 而非下推 hint |
| T-K | 审计一致性 | 同 T-J | `failureDimension ≠ 过滤条件下推`（或合同声明其保留并说明双信号口径） |
| T-L | 载体补全 | overlay `columns[].expr`／`joins[].expr` 未闭合反引号 | 拒绝 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` |
| T-M | 非目标引擎发布回归 | doris/mysql 连接提交两段 `table:` | 发布门禁行为与现网一致（把 R1-T8 从 query-bind 扩到发布门禁） |
| T-N | 探针预算 | `sys.schemas` 探针悬挂 | 发布在声明预算内被拒（`SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`），锁及时释放，其他写入不受阻 |

---

## 六、需要委托人拍板的开放问题

1. **第五入口**：确认 `writeSchemaManifestAppend` 纳入门禁清单（四改五），SC-08/Plan Task 5 同步改写。
2. **D1 拒绝可否被 ack**：建议不可（唯一执行点＝窗口门禁）；若允许 ack 越权须给出审计留痕与补偿条款。
3. **收敛作用域**：turn 级（含无 turnId 回退）还是 60s TTL；跨问询是否重置。
4. **结构化错误码不可达时的取舍**：中文样本归纳受控词表，还是显式接受不归因（影响 P4 判据成立性）。
5. **D2/D4 的 `recovery.action` 取值**（建议 D2=handoff、D4=fix_input）。
6. **`nonAsciiColumns` 是否一律仅含暴露后列集**（建议是）＋列数/字节上限数值。
7. **known_schemas 若 KTX 不容忍未知键**：改放 Lucy 侧配置还是别的承载。
8. **`SQLSERVER_AMBIGUOUS_TWO_PART` 的响应通道字段名与“进入审计”的具体落点**。

---

## 七、进入第 3 轮前必须改完的最小集合

1. **R2-1（P0）**：append 入口入清单＋`SQLSERVER_PHYSICAL_TABLE_REQUIRED` 落点＋SC-08 增补（消除 F-05/四入口自相矛盾）。
2. **R2-2（P0）**：D3 列源钉死为裁剪后列集＋SC-03 反例＋术语表登记与 REQ-030-012 的衔接。
3. **R2-3＋R2-6（P1）**：开工前置补两条实查（KTX `known_schemas` 键名容忍性；上游错误信封结构化错误码可达性），并把结论回填 D2/SC-02 措辞。
4. **R2-5（P1）**：收敛状态机制写死（作用域、键含 identity、无 turnId 回退、单实例假设），伪代码与复用模式二选一。
5. **R2-4＋R2-7（P1）**：D1 拒绝的 bypass 语义、recovery.action/withRecovery 合并规则写明并配断言。
6. 第四节 1/2/8 三处表述消歧（append、中文 lcid、warning 通道）。

以上评审全程只读，未修改任何文件。