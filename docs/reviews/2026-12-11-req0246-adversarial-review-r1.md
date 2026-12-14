# REQ-0246 第 1 轮对抗性评审（红队 · 只读）

## 一、裁决：**BLOCK**

两个刚性功能方向本身成立，但当前 Spec v0.1-draft 存在 3 个 P0 级漏洞：**D1 与既有发布校验链正面冲突**、**knownSchemas 存在自污染回路（工单原始脏名会被白名单放行）**、**SC-01 的方括号样例与全仓 5 处标识符解析器矛盾导致验收不可实现**。按当前文本开工，SC-01–SC-06 无法同时成立。必须先修合同再进 S2。

---

## 二、发现表

### P0（阻断级）

| ID | 严重度 | 位置 | 攻击场景 | 当前 Spec 为什么挡不住 | 必须补的合同/测试 | 建议修复 |
|---|---|---|---|---|---|---|
| F-01 | P0 | `webui/server/semantic-query-bind.ts:219-236`；Spec D1（spec.md:68） | 治理方按 SC-01 把 `BIDM.dm_x` 改成三段名 `BIDM.dbo.dm_x` 发布；同一校验链里的既有 `QUERY_BIND_DIALECT_HINT` 立刻产出警告「SQL Server 连接期望两段物理表名（schema.table），当前为 3 段」，Doris 检查（同文件 :229-234）也依赖两段=普通、三段=catalog 的旧语义 | Spec 全文未出现 `QUERY_BIND_DIALECT_HINT`，D1 与 REQ-0126 的方向判定直接相反：一个说三段才对，一个说两段才对。SC-01「校验通过」在同一响应里必然伴随一条反向警告，验收自相矛盾 | SC 新增「组合输出合同」：同一发布校验结果中 D1 判定与 `QUERY_BIND_DIALECT_HINT` 的最终文案必须一致；补集成测试断言三段名修正后 hint 文案不再反向 | 在 `detectL1QueryBindWarnings` 中按 D1 新语义重写 SQL Server 分支（两段且首段∉knownSchemas→blocking，两段且首段∈knownSchemas→ok，三段→ok），并把 Doris 分支的旧文案保留为 Doris 专属 |
| F-02 | P0 | `webui/server/project.ts:546-553` + `webui/src/lib/enabled-table-identity.ts:40-43`；Plan 风险表（plan.md:59） | 已发布的脏配置 `enabled_tables: [BIDM.dm_app_test_voucher_sum]` 使 `schemaInferredFromEnabledTable` 返回 `BIDM` 并入 `conn.schemas`；D1 的 knownSchemas 若按 Plan「从连接配置…动态收集」实现，`knownSchemas.has("bidm")` 为真 → **工单原始 30 次报错的同名两段名被发布门禁放行**。脏数据自己给脏数据洗白 | Spec 伪代码（spec.md:77-90）只定义 `knownSchemas` 参数，从未定义其来源约束；Plan 的缓解方向恰好指向被污染的来源 | 合同必须写死：knownSchemas 权威来源＝对该连接**默认库**执行 `sys.schemas` 枚举（`webui/server/live-tables.ts:104,113` 已有按名探测先例，无全量枚举，需新增只读探针）＋显式配置白名单；**禁止**从 `conn.schemas`/`enabled_tables` 派生。测试：构造含脏两段名 enabled_tables 的 ktx.yaml，断言其首段不得进入 knownSchemas | 仿照 `defaultPresenceCheck`（project.ts:2365-2412）的预算/超时模式实现 schema 枚举；枚举失败时的 fail-open/closed 需明确（建议：两段名+枚举不可用 → 拒绝发布，独立错误码） |
| F-03 | P0 | `webui/src/lib/enabled-table-identity.ts:28-31`、`webui/server/semantic-identity.ts:172-176`、`webui/server/semantic-assets.ts:551,686-693`、`webui/server/enabled-tables.ts:396-407`；Spec D1 失败边界与 SC-01（spec.md:68,118） | D1 宣称三段名（含 `[BIDM].[dbo].[t]`）「直接放行」，SC-01 把方括号三段名当验收样例。但全仓 5 处解析/门禁的正则只认 `[A-Za-z_][A-Za-z0-9_]*` 点分段：方括号名在 `parseQualifiedTable` 返回 null（被当成没写物理名）、`ENABLED_TABLE_NAME_RE` 直接 `INVALID_ENABLED_TABLE`、`SCHEMA_NOT_CONFIGURED` 拒绝 | Spec 假设「方括号放行」是一个本地改动，实际是横跨语义身份索引、enabled_tables 校验、资产上传、查询绑定的全局标识符语法变更；REQ-0196 已固化的 D1/D2 合同（`docs/specs/lucy-20261030-sqlserver-table-identity-spec.md:32,48`）都建立在点分两/三段语法上 | 二选一并写入合同： 方括号支持单独立项，SC-01 删除方括号样例； D1 在发布边界把方括号名**规范化改写**为点分三段名并给出明确改写合同＋幂等测试 | 推荐在本条采用：SC-01 仅测点分三段名；方括号转义列为 Spec「不在本条出口」，避免 REQ-0196 回归 |

### P1（高危，须在终稿前闭合）

| ID | 严重度 | 位置 | 攻击场景 | 当前 Spec 为什么挡不住 | 必须补的合同/测试 | 建议修复 |
|---|---|---|---|---|---|---|
| F-04 | P1 | `webui/server/enabled-tables.ts:393-407`；Spec D1「允许单段表名」（spec.md:68） | 用户按 Spec 填单段 `table: orders`，发布校验按 D1 放行，但 `putEnabledTables` 对非 sqlite/duckdb 驱动一律要求两/三段 → `INVALID_ENABLED_TABLE`，启用主路径死锁 | 「或按既有 Manifest 规则」是一句不可执行的含糊表述；SC-01 无单段名用例 | 明确：SQL Server 单段名**不在本条出口**（维持两/三段），或给出全链路（含 enabled_tables）改造方案＋SC 用例 | 从 D1 删除单段名表述，与 REQ-0196 D2 口径对齐 |
| F-05 | P1 | `webui/server/semantic-layer.ts:313` | `tableYaml` 的默认回退 `table: ${schema}.${table}` 正是工单脏名生成器：Manifest schema 目录名为库名（BIDM）时，任何未显式填 `table:` 的新表默认产出 `BIDM.dm_x`，随即被 D1 拒绝——治理方遇到「自己没写过物理名却被拦」的不可解释报错 | Spec 只拦截「用户提交的两段名」，未定义**系统默认回退生成**的两段名如何分类与提示 | SC 新增：SQL Server 连接新建无 `table:` 的表 → 发布前得到指向「请显式填写三段物理名」的专用提示（区别于手填错误码），且默认值本身不得静默落盘 | 对 sqlserver 连接把默认回退改为「缺省即校验失败+定向 nextSteps」，或在追加端点强制要求显式 `table:` |
| F-06 | P1 | Spec D2/D4（spec.md:70-75）；`webui/server/proxy/mcp-proxy.ts:3352-3356,3424` | D4 标 `retryable: true` 但无重试上限；instructions 又教 Agent「失败→续查→重试」。LLM 按 hint 改写仍失败时形成「改写→失败→续查→再改写」循环，把 93 次工单变成预算内无限重试，恰与「阻断盲目重复重试」的目标相反 | Spec 未定义同签名重复失败的收敛机制 | 合同：同 (connectionId, sourceName, 归一化错误指纹) 的方言错误每问询最多注入 N 次（建议 1–2 次）完整 hint，之后降级为 `retryable:false` +「请联系治理方」固定文案；SC-04 补「第 N+1 次返回不可重试」断言 | 复用既有重复拒绝机制（`mcp-proxy.ts:7134` `REPEAT_REJECTION_HINT` 模式）作为载体 |
| F-07 | P1 | `webui/server/proxy/question-experience.ts:1546-1552`、`webui/server/proxy/mcp-proxy.ts:5964-6011` | StarRocks 报错文本若含 `STRUCT(`/`AS field`（LLM 常见误用恰好也是括号语法），现有过滤下推守卫在 D4 之前把响应整体替换成下推 hint，方言归因被吞 | Spec 未定义 D4 分类与 filter-pushdown 守卫的先后与互斥关系 | 合同写明执行顺序：D4 归因优先于/独立于 pushdown 守卫；SC 新增「中文列名＋STRUCT( 报错」用例，断言返回的是 `upstream_dialect_error:starrocks_*` 而非过滤下推 hint | 在 D4 分类命中时跳过 pushdown 替换（或先分类后守卫） |
| F-08 | P1 | `webui/server/proxy/field-exposure-discovery.ts:60-111`、`webui/server/proxy/mcp-proxy.ts:5913-5960` | D3 的 `dialectHint` 若注入在 read_source 载荷里，随后字段暴露裁剪（trimDiscoveryPayload）可能整体替换/丢弃 payload；fail-closed 路径直接换成 `FIELD_EXPOSURE_UNAVAILABLE`，方言提示消失 | SC-03 只测「返回 dialect 与 hint」，未约束与字段暴露裁剪的叠加 | SC-03 扩展：在字段暴露 trimmed 与 fail-closed 两种形态下断言 hint 的存续策略（trimmed→保留；fail-closed→明确放弃并说明） | hint 注入放在 trim 之后（对 trimmed.payload 追加），fail-closed 场景在 `detail` 附带固定方言提示 |
| F-09 | P1 | Spec D2 伪代码（spec.md:96）；`webui/server/live-tables.ts:209,225-227`（既有错误文本匹配先例全为英文） | `/Invalid object name '[^'.]+\.[^'.]+'/` 有两类失效： SQL Server 208 报错文本随客户端 lcid 本地化（中文环境非 "Invalid object name"）； 该正则同样命中三段名报错（如 `db.schema.t` 整串被引号包住），把「非缺段」误归因为缺段 | 归因只靠 message 文本且未声明语言/形态假设；开工前置#4 只采样 StarRocks，未采样 SQL Server 本地化报错 | 补采样（开工前置追加）：SQL Server 客户端中文 lcid 下的 208 报错原文；若驱动/上游可提供 error number（208）或结构化 code，分类必须优先结构化字段，文本匹配仅兜底；SC-02 补三段名报错**不**命中 `sqlserver_missing_schema` 的反例 | 分类函数签名增加上游结构化错误码通道；文本正则收紧为「引号内恰好两段」判定 |
| F-10 | P1 | Spec D4 伪代码（spec.md:97-100） | `Getting analyzing error` 是 Apache Doris/Hive 生态常见文案、`mismatched input` 是 Hive/Spark 系；把它归入 StarRocks 分支可能把 Doris 连接的报错也打上 starrocks 标签（若 gate 依据的是引擎而非连接原始类型，尚可豁免——但伪代码写的是 `connRawType == "starrocks"`，而 Doris 引擎同样走 mysql 协议族，实现者容易顺手放宽） | 分类词表未区分引擎边界，且开工前置#4 的采样结果被放在「先实现后验证」的倒置顺序 | 合同：D4 分类仅对 `engine === "starrocks"`（含 `driver: starrocks-mysql`，`project.ts:456`）生效；Doris 报错词表独立维护；开工前置#4 结论必须回填词表后才允许终稿确权 | 词表按引擎隔离＋样本回填门 |
| F-11 | P1 | Spec D2/D4「审计 detail 标记」（spec.md:70,75）；`webui/server/proxy/audit-trace-span.ts:23-66,166-260` | `upstream_dialect_error:*` 落审计的位置未定义。现有机制里 `decisionReason` → `reason_param`（`mapReasonCode` 对未知 reason 在 outcome=error 时仍映射为 `upstream_error`，tag 进 param，audit-trace-span.ts:238-260）是一条无需改表/改 `REASON_CODES` 的可行通道；但若实现者新加 ReasonCode，会撞 C8 `reason_unknown`，或新加 attrs 键撞 `ATTR_WHITELIST` 白名单 | Spec 未指明存储字段与约束，验收「审计记 upstream_dialect_error:*」不可证伪 | 合同：tag 落 `decision_reason`/`reason_param`（固定 ASCII 前缀，≤128 字节天然满足 `MAX_REASON_PARAM_BYTES`），`reason_code` 维持 `upstream_error`、`error_category` 维持 `upstream_failed`；SC-02/SC-04 断言上述三字段精确值 | 在 Terminology 表补一行「审计落点」说明 |
| F-12 | P1 | Spec SC-06（spec.md:123） | 「既有 vitest 全绿」不可证伪：未点名套件与新增断言。`QUERY_BIND_DIALECT_HINT` 现有测试断言两段=期望，D1 落地后该断言**必然翻红**——按当前文本，SC-06 与 D1 互相拆台 | 同 F-01 | SC-06 改为：点名 `enabled-table-identity`、`semantic-query-bind`、`proxy-audit`、REQ-0196 回归四个定向套件＋「D1 落地后 QUERY_BIND 旧断言已按新语义改写」的 diff 清单 | 用显式清单替换「全绿」表述 |

### P2（改善项）

| ID | 严重度 | 位置 | 说明与建议 |
|---|---|---|---|
| F-13 | P2 | Spec D4-①；`webui/server/hive/doris-partition-profile.ts:59-117,132-140` | 「未闭合反引号」检查若按奇偶计数实现，会被 `` 转义（合法）与单引号字符串里的反引号（合法）误伤。仓库已有正确先例 `maskDdl`（处理 `''` 双写、`\` 转义、`` 转义、括号深度）。合同应指明复用该扫描器语义，并覆盖 measures/segments/joins.on/manifest columns[].expr 全部表达式载体，报错带 sourceName+字段名 |
| F-14 | P2 | `webui/server/project.ts:451,456` | 「原始类型 starrocks」应定义为 `engine === "starrocks"`（含 `driver: starrocks-mysql` 与显式 `engine:` 配置两种来源），伪代码只写 `== "starrocks"` 会漏掉 `-mysql` 变体 |
| F-15 | P2 | `webui/server/semantic-layer.ts:956,1377`、`webui/server/semantic-assets.ts:3102` | 发布拦截必须发生在 `withPublishCoordinator` 窗口内 **`openPromotingContentRelease` 之前**（预览/构建阶段），否则被拒发布会留下 `promoting` 残留与恢复日志噪音；且需声明幂等：对已落盘的未改动脏文件重复发布时 gate 行为（建议：unchanged→仍拒绝，避免「重发即洗白」）。发布注入点需枚举四条入口：writeSourcePatch、writeSourceYamlImport、semantic-batch-service、semantic-assets upload |
| F-16 | P2 | `webui/server/live-tables.ts:104` vs plan.md:59 | 两份内置 schema 清单不一致：live-tables 有 `information_schema`，Plan 只有 `dbo/sys/guest`。统一为单一常量源 |
| F-17 | P2 | Spec D3/D4 hint 文案 | hint 必须是服务端固定模板；列名（数据侧可控）回显进 hint/审计时须过 `redactAuditText`（`webui/server/security/redaction.ts:37`）与 span 属性白名单（`audit-trace-span.ts:107-141`，`sanitizeSpanAttrs` 丢弃非白名单键）。避免审计注入/日志注入 |
| F-18 | P2 | Spec SC-01 | 两段名首段∈knownSchemas 时放行的判定，本质是「接受 schema.table 解释」；需在错误码体系里保留一个 warning 通道（如 `SQLSERVER_AMBIGUOUS_TWO_PART`，non-blocking）让治理方事后可审计歧义配置，否则误用 `db.table` 且恰与库内 schema 同名的场景无任何痕迹 |
| F-19 | P2 | Spec 交互合同豁免（spec.md:15-18） | 「不改变成功数据形状」与 D3 新增 `dialect`/`dialectHint` 字段表面冲突——应把豁免表述改为「additive 字段，既有键不动」，并声明 StarRocks 提示对纯 MySQL 连接的零出现由 SC-03 反例锁定 |
| F-20 | P2 | Spec D1 | 四段名（链接服务器 `server.db.schema.t`）与临时表（`#t`/`##t`）应显式列入「不在本条出口/明确拒绝并给出独立错误码」，当前沉默会导致它们落进通用 INVALID 分支，运维无法归因 |

---

## 三、Spec 内部矛盾或不可测试表述（单列）

1. **D1 vs REQ-0126**：D1 说 SQL Server 三段名正确；`semantic-query-bind.ts:224-226` 说两段才期望。同一发布校验链内两个方向相反的信号（F-01）。
2. **D1「允许单段」 vs `enabled-tables.ts:396-407`**：非 sqlite/duckdb 驱动拒绝单段启用名，D1 的单段名是死条文（F-04）。
3. **D1 失败边界「方括号三段名直接放行」 vs 全仓标识符正则族**：5 处解析器（F-03 列举）都无法解析方括号；SC-01 用它当验收样例＝验收不可实现。
4. **SC-01「首段在 schema 白名单放行」**：白名单来源未定义（Plan 指向被污染的 `conn.schemas`），且「两段=schema.table」是发布期不可验证的解释假设。
5. **SC-02「响应 `hint`」**：`lucy_query` 失败响应当前没有 hint 字段契约（检索全 proxy 无此通道），字段名/位置（content text？`data.recovery`？`_meta`？）未定义。
6. **SC-04 `retryable: true` vs `recovery.action`**：`detail-recovery.ts:59-77` 对已执行失败给出 `retry_same_request`（原样重试），D4 hint 要求「改写后重试」——两个自愈通道语义矛盾，Agent 无所适从。
7. **D2「两段名特征」正则 vs 三段名报错**：伪代码正则会把三段名报错误归因为缺段（F-09），与 D2 自述「三段名放行」矛盾。
8. **D4 词表先于采样**：开工前置#4 要先定性 `Unexpected input '('` 归因，但 D4 分类词表已写死——顺序颠倒，词表可能被采样推翻。
9. **SC-06「全绿」**：未点名套件，且与 F-01 的既有断言冲突（F-12）。
10. **Plan 风险表 knownSchemas「优先从连接配置收集」 vs Spec 伪代码 knownSchemas 形参**：两处对同一概念给出不同且其中之一有害的定义（F-02）。

---

## 四、最小对抗性测试矩阵

| # | 用例 | 输入 | 期望 |
|---|---|---|---|
| T1 | 工单原始脏名拦截 | sqlserver 连接，`table: BIDM.dm_app_test_voucher_sum` | 拒绝，`SQLSERVER_SCHEMA_SEGMENT_MISSING`＋三段名建议 |
| T2 | 已知 schema 两段名 | `table: dbo.orders`，live `sys.schemas` 含 dbo | 放行（+歧义 warning，若采纳 F-18） |
| T3 | **knownSchemas 自污染反例（P0）** | ktx.yaml `enabled_tables` 含 `BIDM.dm_x`，live `sys.schemas` **不含** BIDM | 仍拒绝；断言 knownSchemas 不含 `bidm` |
| T4 | 枚举失败 fail-closed | `sys.schemas` 探针超时/无权限，提交两段名 | 拒绝，独立错误码（非静默放行） |
| T5 | 三段名组合输出 | `table: BIDM.dbo.dm_x` | 校验通过且**无**「期望两段」反向警告（F-01） |
| T6 | 三段名报错不误归因 | 上游 `Invalid object name 'db.schema.t'`（三段） | 不打 `sqlserver_missing_schema` 标签 |
| T7 | 本地化报错 | 上游 208 中文 lcid 报错文本 | 结构化错误码优先；无结构化时按既定降级，不产生错误 hint |
| T8 | 非目标引擎零影响 | mysql/doris 连接提交两段名 | 行为与现网逐字节一致（回归断言） |
| T9 | 单段名合同 | `table: orders`（sqlserver） | 按 F-04 裁决后的行为（拒绝或全链路支持），不得「校验过、启用死」 |
| T10 | 默认回退撞门禁 | sqlserver 新表不填 `table:`（schema 目录名=BIDM） | 得到「请显式填写三段物理名」定向提示，非通用两段名错误码（F-05） |
| T11 | StarRocks 方言透出 | `driver: starrocks`，源含中文列 | `dialect:"starrocks"`＋`dialectHint.nonAsciiColumns` 精确清单 |
| T12 | starrocks-mysql 变体 | `driver: starrocks-mysql` | 同 T11（F-14） |
| T13 | 纯 MySQL 零泄漏 | `driver: mysql` 源 | 响应无任何 dialect/dialectHint 键 |
| T14 | hint 与字段暴露裁剪叠加 | 启用 trimmed 暴露策略的 StarRocks 源 | trimmed 载荷仍含 hint；fail-closed 路径 detail 含固定提示（F-08） |
| T15 | `Unexpected input '('` 归因 | 模拟该报错 | `retryable:true`＋括号改写 hint＋审计 `reason_param=upstream_dialect_error:starrocks_unexpected_paren`、`reason_code=upstream_error` |
| T16 | 重试收敛（P0 邻接） | 同一错误指纹第 3 次触发 | `retryable:false`＋治理方提示；审计保留历史标记（F-06） |
| T17 | pushdown 守卫冲突 | 报错文本含 `STRUCT(` 且为 StarRocks 连接 | 返回方言归因而非过滤下推 hint（F-07） |
| T18 | 反引号静态校验 | overlay measure expr：含 `` 转义的反引号名 | 放行（合法转义，复用 maskDdl 语义） |
| T19 | 反引号静态校验-未闭合 | expr 含奇数个实际开闭反引号 | 拒绝，报错含 sourceName+字段名 |
| T20 | 审计安全 | hint/审计字段含中文列名与单引号payload | `reason_param` 过 redact 链、≤128 字节、无凭据/堆栈/原文 SQL |
| T21 | 并发发布幂等 | 同一脏两段名文件并发双发 | 两次均拒绝；无 `promoting` 残留、无 journal 记录（F-15） |
| T22 | 发布四入口一致性 | 同一脏名分别走 patch/import/batch/assets 上传 | 四入口全部拦截、同一错误码 |

---

## 五、需要委托人拍板的开放问题

1. **方括号三段名**：本条只放行点分三段名（推荐，SC-01 删方括号样例），还是立项做全仓标识符语法统一？
2. **knownSchemas 权威源**：确认「live `sys.schemas` 枚举＋显式白名单、禁用 `conn.schemas` 派生」，以及枚举失败时 fail-closed（拒绝发布）是否符合运维预期。
3. **单段名**：从 D1 删除，还是作为全链路功能立项？
4. **存量脏配置治理出口**：是否单独立项「两段名扫描报告＋批量改写工具」（本条只做拦截+运行时归因，存量靠 D2 提示逐个修）？
5. **`retryable` 收敛上限**：方言错误 hint 每问询注入次数上限（1 次还是 2 次）。
6. **`Unexpected input '('` 归因回填**：开工前置#4 若证实为 KTX 编译器缺陷，代理层提示文案与 KTX Issue 的验收归属如何分割。
7. **审计落点**：确认 `upstream_dialect_error:*` 走 `decision_reason/reason_param`（零迁移）而非新增列/新 ReasonCode。
8. **歧义两段名 warning 通道**（F-18）是否纳入本条合同。

---

**结论重申**：F-01/F-02/F-03 三个 P0 互为放大——不修 F-02，工单原始 30 次报错同名配置可绕过新门禁；不修 F-01，修正动作本身触发反向警告；不修 F-03，SC-01 无法执行。建议 Spec 升 v0.2 后再约第 2 轮评审。本次评审未修改任何文件。