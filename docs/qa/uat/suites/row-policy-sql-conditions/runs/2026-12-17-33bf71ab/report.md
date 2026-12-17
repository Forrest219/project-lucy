# UAT-SUITE-ROW-POLICY-SQL-CONDITIONS — 2026-12-17-33bf71ab

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0273 行级策略 SQL 条件 UAT S5 收口跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | MiniMax Code（UAT / S5 收口） |
| 委托人 | xingchen |
| 基于材料 | Spec v0.5 · Plan v0.5 · suite/cases/fixtures · CONVENTIONS |
| 适用范围 | 隔离 Docker lean UAT；测试台判定真源；功能合同收口（S5） |
| 输出位置 | `docs/qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md` |

首轮底账：[2026-12-16-80f2c892](../2026-12-16-80f2c892/report.md)（候选 `80f2c892`，**BLOCKED**，原样保留不改写）。本跑次是终候选 `33bf71ab` 的复验与 S5 收口跑次。

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/feat-req0273-row-policy-sql` |
| 分支 | `feat/req0273-row-policy-sql` |
| 候选 SHA | `33bf71ab7fd6adebec01903b0ea6a363f55d2541`（short `33bf71ab`） |
| 工作树脏 | 否（镜像构建时 `LUCY_GIT_DIRTY=false`；本报告与文档改动在镜像构建后落盘，不入候选镜像） |
| Lucy 版本 | `0.43.0` |
| KTX | `0.16.0`（runtime ready） |
| 候选镜像 | `project-lucy:req0273-uat` `sha256:5dfd478aaf5b4abc0ef9c54eab0dc6e2411f032c36c12f07a6ee2c15193421b5` |
| 对照旧镜像 | `project-lucy:qcf-v043-baseline`（＝`project-lucy:demo`）`sha256:d8465b3a1e0f6c9815fbbee4e3782b084eaa51022b188f14b6dc7109cfd5a191`；直读时自报 `lucyVersion=0.42.0`、`gitSha=dfa99a2e` |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/req0273-uat/docker-compose.override.yml` · project `lucy-uat-req0273` |
| Hive | `deploy/compose/docker-compose.hive-demo.yml` · project `lucy-uat-req0273-hive` · 容器 `lucy-uat-req0273-hive-hs2-1`（规模基线 `UAT_SCALE_HS2_CONTAINER=lucy-uat-hive-hs2`） |
| WebUI | `http://127.0.0.1:55193` |
| MCP | `http://127.0.0.1:57893/mcp` |
| MySQL host port | `53393` |
| 引擎 | MySQL（实库）／HiveServer2（实库；聚合与冻结明细均可用） |
| 档位 | **lean**，且 R0 规模基线全维度 PASS（未伪造 scale 标记） |
| 数据卷 | `lucy-uat-req0273_lucy-demo-data` 保留 |
| 前端 bundle | `/assets/index-_wfAQ7Wk.js` |
| 浏览器 | 前台有头 Chrome · 视口 **1920×1080**（计时跑次）；故障注入跑次为系统 Chrome headless 1440×900 |

### 夹具真值（独立只读）

主夹具 120 行笛卡尔积（MySQL 侧独立 SQL 与 Hive 侧 beeline 均重跑）：示例 72 → 模板 CN 36 → 个人 A 18 → 批 1 得 9（id=`1,25,49,57,65,73,97,105,113`）→ GDT 例外 1 → 其他账号 0 → 叠加全行角色 30；Hive 跨分区示例 72、批 1 9。证据：`evidence/final-closure-run.json`（`TRUTH`）。

## 1. 总判定

**PASS WITH FINDINGS**（S5｜功能合同已收口；≠ 可上线；≠ 发布取证）

首轮 `80f2c892` 记 **BLOCKED** 的三处必做缺口已在本候选闭合：SQL-12 R0 规模基线与 `UAT-MIP pr`（MCP 对照 lane）、SQL-17 三步降级维护写窗与旧解析器直读、SQL-07 Hive 冻结明细路径；E16／E22 浏览器故障注入与恢复同时通过。SQL-01 至 SQL-18 逐项均有终候选证据，或合同允许的隔离替身／定向单测证据（见 §2、§6）。本判定不主张正式 P95、不主张相对基线，也不替代发布取证；保留观察项与未验证范围见 §6。

## 2. SQL-01 … SQL-18 逐项

| 用例 | 判定 | 实测摘要 | 证据 |
|---|---|---|---|
| SQL-01 | **PASS** | 7 种形态 preview 200（单元素、带引号字符串、带括号正组、混合 AND／OR、负整数与小数、`source.field` 限定）；`uat_rp_sql_example` 回读 v2／2 组／无 `sql_condition`；三次重存稳定；旧配置无损禁用见 F-05 | `remaining-closure.json` SQL-01；`final-closure-run.json` SQL-01／SQL-09；定向单测 |
| SQL-02 | **PASS** | 语法／`row_policy_group_not_dnf`／空列表／NULL（`row_policy_type_mismatch`）／中文与关键字标识符／未知字段 逐项稳定拒因零泄漏；空组 `row_policy_sql_syntax_error`，跨来源／度量／不支持引擎 `row_policy_field_unresolved`；类型不匹配 preview 200＋dry save 400 `INVALID_ROLE` 零泄漏；未认证写入 401 `AUTH_REQUIRED` 且策略版本仍 v2 | `final-closure-run.json` SQL-02；`remaining-closure.json` SQL-02；`extended-arms.json` SQL-02-typeMismatch |
| SQL-03 | **PASS WITH FINDINGS** | E1–E27 有前台与故障注入证据（E7／E8 无独立前台证据，见 F-02）；终候选复跑 E16／E22 与 4 个前台里程碑计时；其余 E 项沿用首轮候选 | 本报告 §4；`browser-fault-e16-e22.json`；`browser-closure-timing.json`；[首轮报告](../2026-12-16-80f2c892/report.md) §3 |
| SQL-04 | **PASS** | default 完整预览 `tables=1`／127 ms；`requestedOnly` 不签确认 `tables=1`／124 ms；`confirmationOnly` `tables=0` 且 `confirmation=true`／116 ms；双标志确认优先／131 ms | `final-closure-run.json` SQL-04 |
| SQL-05 | **PASS** | 逐步真值：示例 72 → 模板 CN 72 → 个人 A 36 → 批 1 得 9（id 真值 `1,25,49,57,65,73,97,105,113`）→ GDT 例外 1 → 其他账号 0 → 叠加全行角色 30；Hive 跨分区 72、批 1 9 | `final-closure-run.json` TRUTH／SQL-05；`remaining-closure.json` SQL-07；`extended-arms.json` |
| SQL-06 | **PASS** | MySQL 纯 MCP：示例聚合 72；批 1 明细 id 精确 9 行；空串渠道 24；脚本形状说明见 F-03 | `remaining-closure.json` SQL-06；`final-closure-run.json` SQL-06 |
| SQL-07 | **PASS** | Hive 聚合 72／36／9；冻结明细路径命中且 id 与 MySQL 逐项一致（9 行）；缺分区 `hive_partition_predicate_required` fail-closed；隔离替身 4 类负例 `jdbcInvokeCount=0`；脚本形状说明见 F-03 | `extended-arms.json` SQL-07-hiveDetail；`remaining-closure.json` SQL-07；`req0273-hive-detail-and-doubles.test.ts` |
| SQL-08 | **PASS** | 撤权前 72 → 撤权后拒绝 0 行（`tool_is_error`）→ 恢复后 72 | `final-closure-run.json` SQL-08 |
| SQL-09 | **PASS** | 三次重存 v2／2 组无 `sql_condition`；旧客户端全量覆盖 commit 409 `ROW_POLICY_PREVIEW_REQUIRED`，版本仍 2／2 组；重启后 v2／2 组持久；旧模板 404；Agent 约束写入 `not_in` 400 `row_policy_op_forbidden`；复制路径见 F-05 | `final-closure-run.json` SQL-09；`extended-arms.json` SQL-09；`remaining-closure.json` SQL-09 |
| SQL-10 | **PASS** | 审计 entries 无 `NOT IN` 原文、无账号字面量、无 generatedSql 账号；`forced_filters` 骨架 `redacted:true`；审计字段扫描命中 0 | `final-closure-run.json` SQL-10；`browser-fault-e16-e22.json`；首轮 `audit-leak-fields.json` |
| SQL-11 | **PASS** | 不可转换 v2 阻断降级入口 409 `downgrade_blocked_non_convertible_v2`（scan v2 13／blocking 8／convertible 5）；可转换隔离栈三步写窗完成且 `readyForLegacyVersion=true`；旧解析器直读 fail-closed | `remaining-closure.json` SQL-17；`isolated-downgrade.json`；`legacy-direct-read.json` |
| SQL-12 | **PASS** | 输入硬上限两引擎边界／超一值全对（8192/8193 B、深度 8/9、列表 100/101、单值 256/257 B、累计 512/513，`row_policy_limit_exceeded`）；执行限额 16 分支与 32 谓词边界／超一；R0 规模基线 PASS；`UAT-MIP pr` MCP lane 340/340 absolute PASS（`SEED_ONLY`）。见 F-01／F-04 | `final-closure-run.json` SQL-12；`remaining-closure.json` SQL-12；`mip-scale-precheck-r5/r6/r7.txt`；`mip-pr-r2-summary.json` |
| SQL-13 | **PASS** | 带 proof／无 proof 双路径：影响个人限制后旧确认 409 `ROW_POLICY_PREVIEW_REQUIRED`；无关角色保存后可复用（draft 200／commit 200） | `final-closure-run.json` SQL-13；首轮 `sql13-paired.json` |
| SQL-14 | **PASS** | 两角色跨工具同来源：AB／BA 双序均 56 且 `same=true`；Explain `redacted=true` 含 `digests`／`sources`；未授权工具读取被拒 | `final-closure-run.json` SQL-14；首轮 `retest-sc14-sc18b.json` |
| SQL-15 | **PASS** | Explain `forcedPredicateAst`：`redacted:true`、`digests`、`sources[armCount 2／predicateCount 2]`、`or.length=2`、叶子 `{field,op,redacted,valueCount}`、`finalRowsNonTrue=true`、无账号字面量 | `final-closure-run.json` SQL-15 |
| SQL-16 | **PASS** | 边界表 8 点独立真值比对一致（前导零、引号、前后空格、空串、小数、负数、大小写）；绑定表实查 count 1；元数据与排序规则保守判定见 F-05 | `extended-arms.json` SQL-16.bound.*；`final-closure-run.json` SQL-16；定向单测 |
| SQL-17 | **PASS** | 外部加载混合 `predicates+any_of` → `row_policy_invalid_key`；扫描 v2 13／blocking 8／convertible 5；enter 409 `downgrade_blocked_non_convertible_v2`；隔离可转换降级 8/8（`postDigest` 严格等于预推 `expectedPostDigest`、v2 残留 0、`readyForLegacyVersion=true`）；旧解析器直读 7/7（受影响身份聚合与明细均 `role_resolution_failed:legacy_v2_role:row_policy_invalid_key`、rowCount 0；无关来源仍可查）。转换期篡改见 F-05 | `remaining-closure.json` SQL-17；`isolated-downgrade.json`；`legacy-direct-read.json` |
| SQL-18 | **PASS** | checkpoint 200（seq 92、hash 与 sha 齐备）、preview 200、查询期间 72、cutover 200；同 operationId 未二次提交、异候选被拒 409；四类完整性阻断与冻结写见 F-06 | `final-closure-run.json` SQL-18；首轮 `retest-sc14-sc18b.json`／`sql18-gap.json`；定向单测 |

## 3. UAT-MIP pr（MCP 对照 lane）

| 项 | 结果 |
|---|---|
| 触发／lane | `pr`／`mcp`（`mip-mxqe1awv-emx3ds`） |
| 样本 | 17 组 × 20 = **340** attempts |
| 绝对判据 | 17/17 组 `absolute PASS`；`correct 20/20`、`failed 0`、超时 0 |
| 相对判据 | 首次无已接受基线 → 整体 **`SEED_ONLY`**（不主张中位数或相对回退放行） |
| 候选指纹 | `git:33bf71ab7fd6adebec01903b0ea6a363f55d2541` |
| 尝试摘要 | `sha256:1d2ec122cd6e18985bd72504a93811a3dfadf3b7191338f44a25190f90b45aba`（340 行 `attempts.ndjson` 位于 gitignored `inbox/req0273-uat/evidence/mip-pr/mip-mxqe1awv-emx3ds/`，不入库） |
| 规模基线 R0 | 跑前 `r5`／注入身份后 `r6`／恢复后 `r7` 均 16/16 维度 PASS（含 Hive 605 表、角色 215、Agent 505、凭据 1511） |
| SQL-12／MIP 主张 | 绝对上限达标（MCP lane）；**不主张正式 P95 或 Agent lane**（F-01） |
| 证据 | [`evidence/mip-pr-r2-summary.json`](evidence/mip-pr-r2-summary.json) · [`mip-scale-precheck-r5.txt`](evidence/mip-scale-precheck-r5.txt) · [`r6`](evidence/mip-scale-precheck-r6.txt) · [`r7`](evidence/mip-scale-precheck-r7.txt) |

## 4. 浏览器 E1–E27（1920×1080 · 分列计时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---:|---:|
| WebUI 证据 | 前台 | 239 ms | 3 ms |

上表为终候选前台有头 Chrome（1920×1080）`/admin/roles/new?tab=rowPolicy` 导航→行级策略面板可见，同窗 API `/api/connections` 3 ms（`evidence/browser-closure-timing.json`）。同跑次其余里程碑与故障注入见下表；页面耗时＝导航→关键内容可见，API＝同窗 resource timing。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 | 观测 |
|---|---|---|---:|---|
| E1／E2 新建角色→行级策略面板可见（`/admin/roles/new?tab=rowPolicy`） | 前台 | 239 ms | 3 ms | `consoleErrors` 空 |
| E19／E22（恢复后）行权限视图→表清单可见（`/admin/row-policies`） | 前台 | 341 ms | 312 ms（`views/tables`） | 恢复后表清单 18 行 |
| E19 单表详情→身份标题可见（深链 `demo-mysql/dataforai/uat_rp_sql_fact`） | 前台 | 812 ms | 324 ms＋124 ms（`views/tables`／`views/table`） | 身份标题含来源名 |
| E16 邻近 角色概览→说明输入可见（`/admin/roles/uat_rp_sql_none?tab=overview`） | 前台 | 223 ms | 140 ms＋87 ms（角色 GET／`/api/connections`） | — |
| E22 表清单读失败→重试恢复 | 故障注入（系统 Chrome headless 1440×900） | 注入 6 次 503 → 点「重试」1 次成功 → 18 行 | 未分列计时 | 截图 `e22-list-error.png`／`e22-list-recovered.png` |
| E22 单表详情读失败→重试恢复 | 故障注入（同上） | 注入 4 次 503 → 点「重试」1 次成功 | 未分列计时 | 截图 `e22-detail-error.png`／`e22-detail-recovered.png` |
| E16 保存回执 `persisted:true／runtimeAck:false` → 待确认 → 再次核对恢复 | 故障注入（同上） | 自动轮询 14 次（outcome `committed`）→ 点「再次核对保存结果」1 次 → 面板与 dirty bar 清除、说明持久化 | 真实 `GET /api/admin/access-write-status/:operationId` 返回 `committed` | 截图 `e16-activating-state.png`／`e16-pending-state.png`／`e16-recovered-state.png` |

首轮候选 `80f2c892` 的前台证据（E1–E6／E9–E15／E17／E18／E19–E21／E23–E27 与角色概览 `not in` 展示）保留在[首轮报告](../2026-12-16-80f2c892/report.md) §3，未在终候选逐项重扫；**E7／E8 首轮报告未列出行，本跑次也未补验**（F-02）。

## 5. 首轮阻塞项闭环对照

| 首轮阻塞（`80f2c892`） | 终候选证据（`33bf71ab`） | 结论 |
|---|---|---|
| SQL-12 MIP R0 规模 9 项 FAIL、Hive beeline SKIPPED | `mip-scale-precheck-r5/r6/r7.txt` 16/16 维度 PASS；`UAT_SCALE_HS2_CONTAINER=lucy-uat-hive-hs2` | **已闭合** |
| SQL-17 可转换三步写窗与旧解析器直读未完成 | `isolated-downgrade.json` 8/8；`legacy-direct-read.json` 7/7 | **已闭合** |
| SQL-07 Hive 明细冻结 `hive_compile_process_failed` | `extended-arms.json` SQL-07-hiveDetail `hiveOk=true`、9 行 id 与 MySQL 逐项一致；`remaining-closure.json` SQL-07 `freezeOk=true` | **已闭合**（`f412663e`／`33bf71ab`） |
| E16 运行待确认未截到、E22 读失败重试未证伪 | `browser-fault-e16-e22.json`：`e16.pass=true`、`e22.pass=true`、`consoleErrors` 空、7 张截图 | **已闭合** |
| SQL-01／02／09／11／16 若干臂 | 终候选 `final-closure-run.json`、`remaining-closure.json`、`extended-arms.json` | **已闭合**（保留 F-05） |

## 6. 未验证范围与观察项（Findings）

| 编号 | 范围 | 说明 |
|---|---|---|
| F-01 | SQL-12／UAT-MIP | `pr` 档仅跑 MCP 对照 lane（17 组×20，340/340、`absolute PASS`），首次无已接受基线故整体 `SEED_ONLY`；**不主张中位数相对判定、不主张正式 P95、未跑 Agent lane（≥3）**。 |
| F-02 | SQL-03／E1–E27 | 全量 E 前台扫为候选 `80f2c892`（首轮报告 §3 列出 E1／E2／E3／E4／E5／E6／E9–E15／E17／E18／E19–E21／E23–E27 与角色概览展示，**未含 E7／E8 两行**）；终候选 `33bf71ab` 复跑 E16／E22（故障注入，headless 1440×900）与 4 个前台里程碑计时（1920×1080），其余 E 项未逐项重扫。**E7**（新建角色候选预览局部成功不得跳过全量确认）与 **E8**（「应用」不落库、确认保存防重复）仍缺独立前台证据，仅由 `role-detail-row-policy-save.test.tsx`（无 confirmation 拒存、回滚／待确认不当成功）与 `req0273-sql-apply-preview.test.tsx` 覆盖相邻行为。 |
| F-03 | SQL-06／07 脚本形状 | 终候选 `final-closure-run.json` 中 `SQL-06.detailOk`／`SQL-07.freezeOk` 为 false，原因为该脚本 `dimensions:["…"]` 字符串数组形状不符 MCP schema（17–20 ms 即被拒），非产品失败；同候选 `remaining-closure.json`（`detailOk=true`、`freezeOk=true`，均 9 行 id）与 `extended-arms.json`（`hiveOk=true`、`hiveCount=9`）以合法 `dimensions:[{field}]` 形状通过。 |
| F-04 | SQL-12 执行限额轴 | 实库覆盖输入硬上限（两引擎）与执行限额 16 分支／32 谓词（超一返回 `INVALID_ROLE`，轴名 `count/limit` 由 `row-policy-save-normalize.test.ts` 断言 `predicates_per_dnf_arm` 33/32）；**16 个人限制、64 组、512 总量**与 **4 MiB 编译输出兜底**由定向单测（`agent-constraints-ac-p15.test.ts`、`p1-hive-compile-bridge.test.ts` 参数化超限）覆盖，未在 UAT 实机构造对应载荷。 |
| F-05 | SQL-01／02／09／16／17 细项 | 旧配置无损禁用（混合类型旧列表／不安全标识符）、元数据与排序规则保守判定由 `req0273-row-policy-sql.test.ts` 覆盖；降级期并发漂移与末笔后篡改阻断由 `req0273-downgrade-and-recovery.test.ts` 覆盖（隔离栈只跑成功路径）；只读身份写入在 UAT 记录为未认证 `PATCH` → 401 `AUTH_REQUIRED`；SQL-09 复制在 dry 后直接 commit 被拒 409 `ROW_POLICY_PREVIEW_REQUIRED`（源角色不变），完整复制成交引用首轮浏览器 E15。 |
| F-06 | SQL-18 终候选负例 | 终候选 `final-closure-run.json` 的 tamper 注入因 `spawnSync docker ENOBUFS`（脚本层环境错误）未完成；cutover 200、查询 72 正常。四类完整性阻断（`recovery_log_hash_chain_broken`／`recovery_log_tail_truncated`／`recovery_log_sequence_gap`／`recovery_replay_payload_incomplete`）、冻结写 `recovery_cutover_write_frozen`、同 operationId 重放与冲突由首轮 `retest-sc14-sc18b.json`／`sql18-gap.json` 与定向单测覆盖。 |

## 7. 本候选修复

| 提交 | 内容 |
|---|---|
| `26db039d` | S4.2 展示／核对字段修复（授权摘要 `not_in` 渲染、拒因补充「请核对字段」、DNF 预览提示、确认四路径与脱敏等） |
| `f412663e` | 列类型校验接入（preview／agent constraints 零字面量泄漏）与 Hive 明细查询适配（冻结明细编译路径） |
| `33bf71ab` | Hive 明细计数别名改为 HS2 可解析形式（修复 `hive_compile_process_failed`） |

聚焦 vitest（首轮已记）：`row-grant-preview`／`row-policy-dnf-preview`／`req0273-sql-apply-preview`／`p1-authorization-summary` 72/72；本轮新增单测：`req0273-row-policy-sql`、`req0273-downgrade-and-recovery`、`req0273-hive-detail-and-doubles`、`req0273-preview-and-operator-routes`。

## 8. 运行注记

- 一键收口 `run-s41-full-closure.sh`（r10，日志 `inbox/req0273-uat/logs/s41-full-closure-r10-004701.log`）：[1/6] 重建镜像、[2/6] health、[2.5/6] Doris FE/BE、[3/6] 规模基线 PASS、[3.5/6] Hive＋夹具真值、[4/6] `remaining-closure`＋`closure-extended-arms` 15/15、[5/6] E16／E22、[6/6] 隔离降级 8/8，六步 EXIT 0。
- 首轮复跑 `final-closure-run.mjs` 时，`secrets/mcp-tokens.json` 中两枚查询令牌已于 `2026-12-16T20:10Z` 过期导致 MCP 401；重新签发 7 天令牌后于 `2026-12-17T00:03:48Z` 复跑成功（`final-closure-run.json` `health.gitSha=33bf71ab`）。
- MIP 跑前注入的 compat／perf 夹具身份已按备份恢复并重启；`/api/health` 报 `status=ok`、`gitSha=33bf71ab`、`gitDirty=false`、KTX ready、`policy.healthy=true`、`degradedAgents=[]`；规模基线 `r7` 复检 PASS。

## 9. 安全

报告与 `evidence/` 不含明文令牌、口令或策略账号字面量；`inbox/req0273-uat/secrets/` 位于 gitignored 目录（`0600`），仅记录用途，不入库。截图仅为本机 1920×1080／1440×900 治理面渲染结果。
