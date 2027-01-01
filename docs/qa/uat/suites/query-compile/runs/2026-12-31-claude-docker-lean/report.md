# REQ-0377 UAT-SUITE-QUERY-COMPILE · 2026-12-31 真实 Docker + 前台浏览器 + 纯 MCP + MySQL 8.4 外部执行跑次

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-COMPILE` v1.1 · strict · WebUI / API / MCP · MIP linked |
| 总账 | [REQ-0377](../../../../backlog/entries/REQ-0377-query-compile.md) · P1 · v0.46.0 非核心 |
| Spec / Plan | [Spec](../../../../specs/lucy-20261231-query-compile-spec.md) · [Plan](../../../../plans/lucy-20261231-query-compile-plan.md) |
| 执行时间窗 | 2026-12-31 17:52 UTC — 2026-12-31 18:52 UTC（北京 2027-01-01 01:52 — 02:52 CST） |
| 执行代理 | Claude Code（Batch 5 / T5） |
| 最终判定 | **PASS WITH GAP**（全部本机强制 Docker / MySQL 8.4 / 前台 Chrome / 纯 MCP / 管理 API / 审计 / 本地 MIP / 自动化检查通过；Doris 2.0.14 FE/BE、Kerberos HMS `hive`/`hive_jd`、MJ 客户外部会话及正式 release 级 MIP 为环境缺口，见「Gap / 边界」） |

## 候选与环境

| 项 | 值 |
|---|---|
| 最终候选镜像 | `project-lucy:req0377-uat` · `sha256:2494070c683f35cbd481ea8b11cbcda673b9b0a80f497fc3e19ddb37b728ee81` |
| 源码基线 | 构建时刻 `gitSha=2db08a27c901f50f661b3a6d495b2cd28724a6cf` · `gitDirty=true`（实栈 UAT 修复后已完整提交为 `92553b1dd`） |
| 产品 / KTX | `productVersion=0.46.0` · `bundledKtxVersion=0.16.0` |
| Compose | 项目 `lucy-req0377-uat` · `deploy/compose/docker-compose.demo.yml` + `inbox/req0377-uat-2c4g.override.yml`（2C/4Gi） |
| 端口 | WebUI `127.0.0.1:55276` · MCP `127.0.0.1:57981/mcp` · MySQL `127.0.0.1:53406` |
| MySQL | `mysql:8.4` · `8.4.13` · `general_log=ON / log_output=TABLE` · `sql_mode=ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION` |
| 真实前台浏览器 | Google Chrome `159.0.8154.113` · Playwright `1.62.1` · `channel=chrome` · `headless=false` · 视口 `1920×1080` |
| 真实纯 MCP 客户端 | Claude Code `2.1.346`（`--strict-mcp-config`、未登录 WebUI） |
| 数据基线 | 合成 `dataforai.orders / returns / daily` + 视图 `v_orders` + 错库 `wrong_db.orders`（同名异值 East paid `9999.00`）；`orders` East paid SUM = `151.00`、West paid = `700.00`、`amount_v2` East paid = `302.00`、`returns` = `9.00`、`daily` k=4（`2026-01-01`=40.00、`2026-01-02`=80.00、`2026-01-08`=320.00） |
| 证据目录（不入库） | `inbox/req0377-uat-evidence/`：`phase-a-setup.json`、`phase-b-day0.json`、`phase-c-browser.json`、`phase-d-1-qc.json`、`phase-d-2-misc.json`、`phase-d-claude-qc01.json`、`candidate-metadata.json`；辅助脚本在 `inbox/req0377-uat-scripts/` |

## 首次失败与 UAT 中修复的真实缺陷（保留首轮失败记录）

| # | 首轮现象（真实栈） | 根因 | 修复与回归 | 重建镜像 |
|---|---|---|---|---|
| 1 | 真实发布语义层后授权/编译全部 `compile_unsupported`；语义层上传 SQL 类型被 KTX 契约拒绝（`columns.N.type` 仅允许 `string|number|time|boolean`） | `planner.ts` 只识别 SQL 类型（`decimal(12,2)`/`int`/`date` 等），真实语义层发布产物只有规范粗类型 `number/time/string/boolean` | `classifyCompileColumnType`/`parseNumericColumnBounds` 兼容规范类型（`number`→decimal 安全整数界，`time`→date-capable）；T2b 新增回归测试 | `66c26c21` → `078cbf36` |
| 2 | 带行策略且已确认 SQL 编译披露的角色执行任何 PATCH 预览确认保存都返回 `409 candidate_mismatch` | 保存侧行策略候选仍含服务端私有 `compileDisclosure`，而客户端草稿（GET 回读已剥离）不含该字段 | 行策略确认候选剥离服务端管理的 `compileDisclosure`；T3 新增「双字段角色 PATCH 行策略确认」回归测试 | `078cbf36` → `eb4582b9` |
| 3 | 纯 MCP 编译返回 `compile_unavailable`；手工调用 KTX 0.16.0 daemon 暴露 `grain must be non-empty`、`SemanticQuery.filters` 需 SQL 字符串；随后 AST 证明拒绝 KTX 默认 `ORDER BY 1` 与省略 `ASC` 的升序排序 | 编译桥载荷使用空 `grain`、对象型 filters；AST 解析器要求显式 ASC 且不接受 KTX 0.16.0 对分组查询确定性追加的 `ORDER BY 1..n` | `buildMinimalBridgeSource` 输出非空 `grain`；新增 `buildBridgeQueryForPlan` 从服务端已验证谓词渲染 `field op 'literal'`；AST 接受 SQL 隐式 ASC，并仅接受与分组维度完全一致的 KTX 位置默认排序、最终规范化 SQL 不携带未请求 ORDER BY；T2b 增加桥载荷与 ORDER BY 回归测试 | `eb4582b9` → `82a4ae9a` |
| 4 | QC-14 双来源角色刷新单一失效来源失败 `409 COMPILE_REFRESH_REQUIRED`，且失败后旧确认被「复活」为 valid；仅改描述也会把已 stale 的确认重新置为 valid | `verifyAndBuildCompileDisclosure` 在完整性校验前先写确认 ack，且 refresh 子集把未请求但已有有效绑定的来源当缺预览；`resolveCompileCommitCandidate` 无 intent 分支对所有保留绑定无条件 ack | 先完成全部校验再仅 ack 本次确认来源；refresh 子集允许保留已有绑定的非目标来源；无 intent 的普通编辑只对写前已 valid 的绑定且在本次写入确引发失效时重 ack；T3 新增 3 个回归测试（定向刷新/失败不复活/只改描述不复活）；随后仅做 TypeScript 收窄常量别名修正（`tsc --noEmit` 通过，无运行时变更） | `82a4ae9a` → `9ac8d40e` → `2494070c`（最终） |

重建均通过 `scripts/upgrade/upgrade-lucy.sh` 执行（`LUCY_MCP_COMPAT=0` 显式跳过兼容 hook；volumes 全程保留；末次构建 600s 内核预算成功，`preserve check ok`）。最终候选 `2494070c` 上完整重跑 Day-0 / 前台浏览器 E1–E10 / D-1 / D-2 / 真实 Claude Code 纯 MCP 客户端。

## 代码门禁（最终源码）

- `npm --prefix webui run typecheck`：通过（`tsc --noEmit` 0 错误）
- `npm --prefix webui run pretest`：通过（button-feedback gate + design-system lint：DS-R1~R5 全 0）
- `npm --prefix webui run build`：通过（Vite + precompress）
- REQ-0377 全部 vitest 套件：**5 files / 135 tests passed**（T1-T2a、T2b、T3 Admin、T4 Proxy、T3 UI；新增回归测试均纳入）
- 本轮修改面：`webui/server/compile/{planner,runner,dialect-ast,admin,handler}.ts`、`webui/server/admin/roles.ts`、`webui/server/__tests__/req0377-t2b-compiler-ast-runner.test.ts`、`webui/server/__tests__/req0377-t3-admin-disclosure-rollback.test.ts`

## Day-0 关键证据（QC-09 发权 / 纯 MCP 编译零执行 / X 外部执行）

| 步骤 | 结果 | 证据级别 |
|---|---|---|
| 基表证据 | `orders=BASE TABLE / mysql_information_schema / syncStatus=complete`；`v_orders=VIEW` 被编译授权预览拒绝 `400 COMPILE_UNSUPPORTED table_type_not_base:VIEW` | Docker 实测 |
| 管理 API 预览/确认/回读（C） | 预览 `compilePreview` 含物理映射 `dataforai.orders`、公式 `amount_sum=SUM(amount)`、可见列、East 行谓词、64 位 SHA-256 定义摘要；确认后 `compileStatus=valid`，GET 回读不下发可写 `compileDisclosure` | Docker 实测 |
| 纯 MCP C `tools/list` | 仅 `data_query_compile`，动态 `limit.maximum=1000` | 真实纯 MCP |
| 纯 MCP C 编译 | 成功；唯一文本载荷严格五字段 `{executed:false, dialect:"mysql", sql, semantic_version:"rel_…", trace_id}`；两段反引号限定 `` `dataforai`.`orders` ``；无 rows/cursor；`semantic_version` 与发布快照一致 | 真实纯 MCP |
| C 编译期间数据库侧传感器 | `mysql.general_log` 清空后窗口：Lucy 业务语句 `0` 条（全过程仅 Connect/Quit）；同法 R 已知查询传感器可见 `1` 条业务 SELECT（证明观测链有效） | Docker 实测（MySQL 数据库侧语句记录） |
| C 调 `data_query_run` | 被拒绝（授权拒绝，`isError=true`），窗口内 Lucy 业务语句 `0` 条 | 真实纯 MCP + Docker 实测 |
| X 外部执行（默认库 `wrong_db`） | 在独立 MySQL 执行器把 C 产物原样执行（`-D wrong_db`）：`East = 151.00`；直接用错误默认库同名表计算得 `9999.00`，证明两段限定有效 | Docker 实测 |
| 撤销与重授 | 撤销 `data_query_compile` 后 C 两枚凭据（t1/t2）工具列表均无 compile、直调均 `tool_forbidden`；预览+确认重授后 C 恢复成功，窗口内业务语句 `0` 条 | 真实纯 MCP + Docker 实测 |

## 真实前台浏览器 E1–E10（Chrome 159，1920×1080，`headless=false`）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 4453 ms | 580 ms |

- 浏览器计时（`performance.now` / host 端到端）：新建角色导航到 primaryReady `93 ms`（页面时间线 `92 ms`）；显式切换 SQL 编译到披露预览可交互 `139 ms`；确认保存到新角色回读就绪 `4453 ms`。
- API 计时（与浏览器分列，响应层 `request.timing().responseEnd`）：编译披露预览 POST `49–120 ms`（末次 112 ms）；确认创建 POST `580 ms`；异步编辑 PATCH 预览 dryRun `10–101 ms`；PATCH 确认保存 `565–709 ms`；角色详情 GET `2–300 ms`（末次回读 `53 ms`）。
- 页面错误：`0`。

| 元素 | 实测结果 | 截图 |
|---|---|---|
| E1 首访 `/admin/roles/new` | `SQL 编译` 独立未勾选；文案“可看到物理表和公式，不执行查询。其他工具仍按各自授权生效”可见；点击业务问答/只读问答预设均不自动勾选编译项 | [e1-new-role.png](e1-new-role.png) |
| E2 空范围 | 未选具体表时编译复选框禁用并提示“请选择具体适用数据范围”；选 `orders` 后可用 | — |
| E3 加载 | 延迟真实 GET `/api/admin/roles/uat_c_compile_orders_east`：显示“角色详情”加载态，不出现虚假“已选 0 个”；响应后回显编译已勾选 | — |
| E4 错误与冲突 | 注入 500（4 次重试后）显示 `role-detail-load-error` 与重试按钮，重试后授权保留；第二管理会话并发 PATCH 后浏览器保存收到真实 `409 VERSION_CONFLICT`，显示冲突恢复面板且保留草稿 | [e4-conflict.png](e4-conflict.png) |
| E5 0 候选 | 拦截 `/api/admin/mcp-tools` 返回空：显示“当前没有可选的 MCP 工具候选；已保存的授权保持不变，不会因保存被清空”；恢复候选并刷新后原授权仍在 | — |
| E6 回读/只读模板/撤销 | 重开角色回显编译勾选、状态“有效”、工具标识 `translate="no"` + `notranslate`；模板角色 `wiki_only` 只读且提供“基于此模板创建 Role”；独立双授权角色点击“撤销 SQL 编译”后预览显示“仅撤销目标键”，确认保存后 API 回读工具仅剩 `data_query_run`、`compileStatus=[]` | [e6-e7-readback.png](e6-e7-readback.png) |
| E7 保存后回读 | 保存后跳转 `/admin/roles/:roleId` 可回读，`data_query_compile` 勾选、`compileStatus=valid`，工具名与物理表标识均带翻译防御 | [e6-e7-readback.png](e6-e7-readback.png) |
| E8 披露确认 | 面板展示物理表 `dataforai.orders`、公式 `amount_sum = SUM(amount)`、可见列、行条件“全行”、64 位摘要；物理标识 `translate="no"`/`notranslate`。未勾确认直接保存不发确认写、不开复核抽屉；取消不提交；改范围（加 `returns`）立即清空旧预览并按 2 来源重预览，减回 `orders` 后重新 1 来源；确认+复核+保存落盘 | [e8-disclosure-preview.png](e8-disclosure-preview.png) |
| E9 版本失效重签 | 语义发布 v2（`amount_sum=SUM(amount_v2)`）后角色回读 `orders` 为 `stale`（“待重新确认 / definition_mismatch”）；点击“重新确认失效来源”预览显示 `amount_v2`，确认保存后 `valid`；X 执行新 SQL 得 `302.00`。恢复 v1（`SUM(amount)`）后再次 `stale`，重新确认后 `valid`；X 执行得 `151.00` | [e9-stale-reconfirm.png](e9-stale-reconfirm.png) |
| E10 批量选择 | “全选（不含 SQL 编译）”勾选集合不含 `data_query_compile` 且按钮随后禁用；显式勾选编译后点击业务问答预设/全选仍保留显式编译选择；可独立取消勾选 | [e10-bulk-select.png](e10-bulk-select.png) |

## QC-01～18 矩阵

| 用例 | 判定 | 证据级别与实测 |
|---|---|---|
| QC-01 | PASS | **真实纯 MCP（Claude Code 2.1.346）**：无 WebUI 登录，`--strict-mcp-config --tools '' --allowedTools mcp__lucy__data_query_compile`；轨迹仅 1 次工具调用 `mcp__lucy__data_query_compile`；载荷严格五字段，`executed=false`、`dialect=mysql`、SQL 两段限定、`semantic_version=rel_20261231_185029_518_e48fc5ae`、`trace_id` 可查；无 rows/cursor；耗时 6212 ms。**Docker 实测**：同请求在 C 窗口 `mysql.general_log` 业务语句 `0` 条，无执行回退。 |
| QC-02 | PASS | **Docker 实测**：A 全区按金额降序 `limit=1` → X 原样执行 `West 700.00`，A `data_query_run` 同值 `700.00`；核心题 X=`East 151.00`、R 查询=`East 151.00`、手算真值=`151.00`；R 查询返回 SQL 无内部列；X 使用 `wrong_db` 默认库仍命中 `dataforai.orders`。 |
| QC-03 | PASS | **Docker 实测 + 真实纯 MCP**：四象限 C=允许/拒绝、R=拒绝/允许、B=允许/允许、N=拒绝/拒绝；N 目录/元数据可读且无样例值；M 编译 `orders` 允许、编译 `returns` 拒绝、查询 `returns`=`9.00`、初始查询 `orders` 拒绝；为 M 增删可查 `orders` 角色后权限即时变化且恢复；P 加同源全行→`compile_stale`（与 East 确认失配）、换成 West→`compile_unsupported`（East OR West 不支持）、恢复 East→可用；W 历史通配 Agent 与 L 业务预设均不出现 compile、直调 `tool_forbidden`；通配 `*`/无工具/prefix/`catalog_bound`/通配 names 角色配置均 `400 INVALID_ROLE` 拒绝。 |
| QC-04 | PASS | **Docker 实测**：仅编译身份 C 直调 `data_query_run / data_query_explain / data_catalog_list / data_schema_get / data_detail_fetch / data_template_run / data_session_begin / data_session_continue / wiki_search / skill_search` 全部 `isError=true`，无业务数据、SQL 副本或 rows 泄漏；N 目录只返回源名/表/描述/grain，无样例行值、枚举值或统计。未部署独立 Data API，本机不适用。 |
| QC-05 | PASS | **Docker 实测**：原始信封 6 类攻击（编译名首/尾重复 `name`、重复 `arguments`、`field` 嵌套解码同名键、含编译的批请求、畸形报文）全部协议层拒绝（400，`-32602` / `-32600` / `-32700`），无 SQL、无上游转发；29 项非法入参（未知键 `execute/sql/execution_mode`、别名 `connectionId`、空/重复/短名/临时表达式/多来源 measures、limit 0/1001/1.5/字符串/null、未知/隐藏/短名 dimension、隐藏列 filter、显式 null、非法 op、未投影/重复 order_by、非法日期、缺半开区间、>31 天、eq 混用、未知连接等）全部稳定拒绝且无 SQL；合法边界：省略 limit→`LIMIT 100`、最大 `1000`、排序合法、单引号值 `O''Brien`；矩阵窗口 Lucy 业务语句 `0` 条。**本机自动化**：T4 原始信封与 T2b 词法/AST 变异矩阵通过。 |
| QC-06 | PASS | **Docker 实测**：隐藏列 dimension/filter、未知指标拒绝；多谓词行策略编译授权预览 `400 COMPILE_UNSUPPORTED multiple_predicates_unsupported`；隐藏列行策略 `400 COMPILE_UNSUPPORTED row_predicate_column_not_visible`；VIEW `v_orders` 拒绝；缺披露确认与候选桩遗漏行谓词/错误表/未绑定参数/多语句/超长等分支由 **本机自动化** T2b/T3/T4 全覆盖。 |
| QC-07 | PASS | **Docker 实测**：撤权后 C 两凭据立即拒绝；重授成功；语义 v2 后 C `compile_stale`、重确认后 X=`302.00`；恢复 v1 后仍 `stale`、重确认后 X=`151.00`；定向刷新只重签目标来源。**本机自动化**：T4 发送屏障/快照/撤权取消/最终写入门禁、T3 失效传播与并发冲突（122→135 测试）通过。 |
| QC-08 | PASS | **本机自动化**（主）：T2b/T4 覆盖 1 运行+2 等候+超额拒绝、同主体重复拒绝、daemon 发现缓存、等待 1s/总 10s、取消/超时/断连/队列满/审计接纳失败/进程退出/close 缺失隔离与恢复。**Docker 实测（局部）**：2C/4Gi 上 C 并发 10 次与 R 并发 7 次全部成功无错误/隔离告警，拒绝与恢复可用；未在生产钩子关闭的栈上注入确定性超时/崩溃故障。 |
| QC-09 | PASS | **真实前台 Chrome**：E1–E10 全部实测（见上表与截图）。**Docker 实测（管理 API）**：G-deny 操作者编译预览 `403 COMPILE_PERMISSION_REQUIRED` 且响应无预览/SQL/物理映射泄漏；并发保存真实 `409 VERSION_CONFLICT`；同 `operationId` 同内容重放 `200` 同回执，同 `operationId` 异内容 `409 COMPILE_PREVIEW_CONFLICT`；已消费预览令牌 PATCH 重用 `409 COMPILE_PREVIEW_CONSUMED`；复制双授权角色剥离 compile/绑定并带提示、复制纯编译角色 `400 COMPILE_STRIPPED_EMPTY_TOOLS`；导出不含 `compileDisclosure`/preview token 并标注需重确认，普通导入携带 compile/绑定 `COMPILE_IMPORT_FORBIDDEN`、干净导入通过。**边界**：现有角色校验要求至少保留一个有效工具，纯编译角色撤销编译需同时保留合法工具或先解除引用后删除角色（Day-0 撤销窗口保留 `data_query_run`，重授恢复纯编译）。 |
| QC-10 | PASS WITH GAP | **真实纯 MCP + Docker 实测**：legacy profile 下 C 工具列表空、直调编译 `tool_forbidden`，B legacy 列表不投影 compile、直调拒绝；同凭据 canonical 列表与编译正常；R legacy `lucy_query` 问数结果仍为 `151.00`。**GAP**：Hive 既有诊断夹具（H）与模板（T）/冻结明细（F）需要本机不存在的已授权 Hive 夹具，未做现场回归；原查询主路径不受影响已实测。 |
| QC-11 | PASS | **Docker 实测 + 数据库侧 + 本机自动化**：审计库 468 条 `data_query_compile` 行逐列核对 `violations=0`，所有敏感可空列（`tables/args_summary/args_exec/query_hash/query_length/query_operation/query_preview/query_artifact_ref/generated_sql/sql_text/sql_sha256/sql_original_bytes/error_detail/response_row_count/response_column_count/response_truncated/av_*` 等）全 NULL；`execution_status=not_executed`、`sql_sent=no`、`sql_exec=not_executed`、`sql_missing_reason=tool_not_applicable`；成功/拒绝（`invalid_arguments`、`tool_forbidden`、`compile_stale`）分支均核对。唯一合成过滤标记扫描审计库全部表/视图命中 `0`，`access_log_sources` 无 compile 行，`http-access.jsonl`/`causal-diagnostics.jsonl`/容器日志命中 `0`。`ops_calls` 与 `ops_call_tables` 视图中 compile 行 `0`（总 ops_calls 261 行），`usage` 分类排除由 T4 单测验证。安全账本成功编译行相位为 `received → request_admitted → response_prepared → response_delivered`（投影 `delivered, data_query_compile, 200`）。取消路径审计由 T4 自动化覆盖。 |
| QC-12 | PASS WITH GAP | **Docker 实测**：多轮候选镜像重建均保留 named volume（`preserve check ok`，最新 `volume preserved=true`）；升级后 legacy W/L 无隐式编译授权；真实线上配置运行退版预检 `safe=false`，`66` 个阻断项（`residual_compile_tool`、`residual_compile_disclosure`、`unmounted_compile_role`）按预期阻止旧加载器读取不安全配置。**本机自动化**：T3 `executeCompileRollbackCleanup` 清理、旧版加载器/AST 离线验证、残留回读与并发角色保留测试通过。**GAP**：未执行真实旧镜像二进制回退切换（会破坏本次 UAT 夹具与隔离环境）。 |
| QC-13 | PASS | **Docker 实测**：v2 object-types sidecar 精确记录 `BASE TABLE`/`VIEW`、evidence kind、`syncStatus=complete`、观测时间与单调序号；VIEW 拒绝；语义公式漂移仅目标来源 stale 并重签。**本机自动化**：T1/T2a/T2b 覆盖 24h 过期、未来时钟、损坏、空、分页不覆盖、失败同步阻断旧证、迟到写、类型冲突/表改视图、同定义刷新恢复与 20h 告警；业务编译/预览无在线探测。 |
| QC-14 | PASS | **Docker 实测**：双来源角色 `orders+returns`；仅改 `returns` 描述后两来源保持 `valid` 且摘要/确认时间不变（无全量重签）；改 `orders` 公式为 `SUM(amount_v2)` 后仅 `orders` stale（`definition_mismatch`）、`returns` 保持 valid；恢复旧内容 `SUM(amount)` 后 `orders` 仍 stale（`source_invalidated:semantic_publish_changed`），旧确认不复活；随后只刷新 `orders`（PATCH 成功），`orders` 新确认时间/授权版本递增，`returns` 确认时间与版本保持不变；导出/导入守卫见 QC-09。**本机自动化**：T3 语义实质差异比较、证据漂移与方向性失效传播测试通过；本轮修复了定向刷新与确认 ack 复活缺陷。 |
| QC-15 | PASS WITH GAP | **Docker 实测（Y 臂）**：MJ-A（`daily.dt='2026-01-01'`, `limit=1`）X 执行 `40.00`、R 查询 `40.00`；MJ-B（`gte 2026-01-01 / lt 2026-01-08`, 维度 `daily.dt`, 升序, `limit=8`）X 执行 `[["2026-01-01","40.00"],["2026-01-02","80.00"]]`，R 查询同两日/同值（日期以 ISO 零点序列化，规范化后一致）；无日期过滤时 X=`440.00`（MySQL 两段限定无外部目录分区约束）；未知键拒绝、>31 天范围拒绝。X 强制以 `wrong_db` 为默认库仍精确命中 `dataforai`，同名异值库 `9999.00` 未污染结果。**GAP**：D（Doris internal）、H1（HMS 普通认证）、H2（HMS Kerberos）无本机 Doris 2.0.14 FE/BE 与 `hive`/`hive_jd` 容器，未现场执行；路由标记/三段限定/分区裁剪/无有效分区拒绝由 T2b 自动化覆盖。 |
| QC-16 | PASS WITH GAP | **Docker 实测（MySQL 8.4）**：单引号合成值 `O'Brien` 编译 SQL 含 `'O''Brien'`；在 `default`、`ANSI_QUOTES`、`NO_BACKSLASH_ESCAPES`、`ANSI_QUOTES,NO_BACKSLASH_ESCAPES` 四模式下，字面量往返均为 `O'Brien`，X 原样执行产物均得 `East,1.23`（真实行数据）；省略上限 `100`、显式上限 `1000`、合法升序/降序及完整 AST 变异对照通过。**本机自动化**：T2b 双方言受限词法/语法、DISTINCT/计算表达式/子查询/JOIN/CTE/UNION/HAVING/窗口/OFILE/OFFSET/多余或缺失节点变异拒绝、Doris 会话模式与渲染测试通过。**GAP**：Doris 2.0.14 现场引擎未在本机运行。 |
| QC-17 | PASS | **Docker 实测（单进程）**：access_log 编译行隔离、`ops_calls` 排除、安全账本 `request_admitted/response_prepared/response_delivered` 相位与投影核对通过；`usage` 独立编译计数与查询成功/ops_calls 隔离由 T4 自动化验证。**本机自动化**：T4 split+WAL 单发送权威、PREPARE/ACK、崩溃恢复、prepared 后重检、最终写入口同步门禁、取消清理、审计接纳失败等确定性同步点测试全部通过；本机 lean 栈未启用 split+WAL 多进程部署（生产测试钩子默认关闭），不宣称完成现场多进程 WAL 实测。 |
| QC-18 | PASS WITH GAP | **证据边界**：本报告明确区分本机合成数据/真实 Docker 实测、本机自动化与客户环境缺口；未把 MJ 历史调用或站点样例当成本次客户现场验收。**GAP**：MJ 客户现场 Doris 引擎与外部执行会话 `sql_mode` 未能验证（见 Gap）。 |

## MCP 计时与 UAT-MIP 关联专项

本机 `2C/4Gi` Docker lean 栈同身份实测（`C` = 仅编译 `uat_c`，`R` = 仅查询 `uat_r`；Walk-up 1 次后计时；时间含客户端 HTTP 往返，响应层 `ms`；全部请求无错误）：

| 计时项 | 场景 | 对照 | 候选 |
|---|---|---|---|
| MCP 计时 | R `data_query_run` p50（n=7；对照=空闲，候选=与 C 编译并发） | 660 ms | 597 ms |
| MCP 计时 | R `data_query_run` p95（n=7；对照=空闲，候选=与 C 编译并发） | 921 ms | 823 ms |
| MCP 计时 | C 编译成功 p50（n=7；对照=常规成功，候选=与 R 并发） | 492 ms | 549 ms |
| MCP 计时 | C 拒绝与恢复 p50（n=5；对照=拒绝 `data_query_run`，候选=恢复后编译成功） | 19 ms | 454 ms |

补充样本（单次跑次）：C 编译成功 p95 `677 ms`；C 拒绝 p95 `75 ms`；C 拒绝后恢复成功 p50 `454 ms` / p95 `472 ms`；C 与 R 并发编译成功 p50 `549 ms` / p95 `631 ms`；R 空闲 n=7 min `402 ms` / p50 `660 ms` / p95 `921 ms` / max `921 ms` / avg `621 ms`；并发与拒绝恢复期间 R 与 C 均 `allOk=true`，无容量拒绝、无隔离槽位告警（落盘证据 `inbox/req0377-uat-evidence/phase-d-2-misc.json`）。计时为单机单次样本，仅用于本机对照与回归观察，不替代正式 release 分位判定。

### UAT-MIP 关联专项

已链接 [UAT-MIP 关联专项](../../../mcp-inquiry-performance/suite.md)（`UAT-SUITE-MCP-INQUIRY-PERF`）。本次按同栈同身份记录合法问数、拒绝、恢复与编译并发下的耗时/调用数/错误，对照项覆盖成功/拒绝/传输失败/实际取数区分；完整 `UAT-MIP-01～15` 正式样本、20/50 路与 SOAK/LONG_FOLLOW 属 release 级门禁，本跑次 **未执行（GAP）**，沿用专项既有 `BLOCKED/SEED_ONLY` 状态，不以本机小样本替代正式判定。

## Gap / 边界（未伪造为 PASS）

| 缺口项 | 状态 | 本机可替代证据（单独标注，不冒充现场） |
|---|---|---|
| 现场 Apache Doris 2.0.14 / SelectDB FE/BE 与 `internal`/`hive`/`hive_jd` Catalog | **GAP**（本机无 Doris/Kerberos HMS 容器；未把 MySQL 代验为 Doris） | 本机自动化 T2b 覆盖 3 段/2 段路由标记、内部/外部分区证据、无有效分区拒绝、Doris 方言渲染与独立重解析、AST 全量对照 |
| MJ 客户外部执行会话实际版本/sql_mode/时区/目录支持/外部身份数据范围 | **GAP**（未取得客户现场会话，S3/上线前需现场核实） | 本机 MySQL 8.4 四模式字面量往返；无客户会话证据，不宣称现场可用 |
| H（Hive 既有诊断）、T（已发布模板）、F（冻结明细）现场回归 | **GAP**（无本机已授权 Hive UAT 夹具） | 原查询主路径、legacy/canonical 与 R 问数回归实测通过；H/T/F 未执行现场回归 |
| 正式 release 级 MIP（20/50 路、SOAK、LONG_FOLLOW、正式基线） | **GAP**（本跑次仅本机对照与 linked 引用） | 本跑次 MCP 计时表 + `phase-d-2-misc.json` 样本 |
| split+WAL 多进程部署现场实测、进程崩溃/审计接纳故障注入 | **GAP（现场）**；本机自动化 PASS | T2b/T4 确定性同步点与故障注入单测 135 项全通过 |
| 真实旧版本二进制回退切换 | **GAP**（未切换 UAT 隔离栈；仅运行线上配置退版预检并阻断） | T3 清理/旧加载器离线验证自动化 |
| 纯编译空角色（仅删除唯一工具）保存 | **边界**：现有角色校验要求至少一个有效工具；可通过保留合法工具撤销编译，或解除引用后删除角色（未放宽全局空工具规则） | Day-0 撤销/重授已实测两枚 C 凭据立即失效与恢复 |

## 清场与保密

- Compose 已按 [fixtures 环境约定](../../fixtures.md) 执行 `docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/req0377-uat-2c4g.override.yml -p lucy-req0377-uat down`：`ps -a` 为空，named volume `lucy-req0377-uat_lucy-demo-data` 保留；无裸 `docker run`。
- `inbox/req0377-uat-secrets/` 已清空并移除（含临时 MCP 配置、镜像/浏览器凭据、X 执行器密码、管理员密码与 Token 明文）；证据文件密钥扫描 `0` 泄漏；截图无凭据、Cookie、令牌或连接串。
- 本报告只保留合成数据、计数、摘要与脱敏追踪索引；未记录真实客户 SQL、业务值、完整请求日志或凭据。
