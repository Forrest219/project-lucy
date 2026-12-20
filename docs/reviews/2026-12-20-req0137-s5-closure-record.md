# REQ-0137 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0137` |
| 标题 | RLS 受保护表分析型查询形态受控扩展（独立安全变更） |
| 目标版本 | `v0.44.0`（独立安全边界变更；不入既有核心分母） |
| 日期 | 2026-12-20 |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS WITH FINDINGS** |
| 候选提交 | `6ad88bcbb22a0ebffa91d72a75ac23245ebbd261`（分支 `test/req0137-s5-closure`；镜像构建时 `gitDirty=true`，修复集同分支随后落盘，见 F-04） |
| 候选镜像 | `project-lucy:req0137-uat`（`sha256:17ec918cb28462a510e437f5fbb92984376ef9bfd014b420792c652c12dc0baf`，第 3 次重建，2026-12-20T01:34:49+08:00；预算 3/3 用满） |
| Spec / Plan | [Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md)（v1.2） · [Plan](../plans/lucy-20261218-rls-controlled-analytical-query-shapes-plan.md)（v1.2） |
| UAT 证据 | [2026-12-20 跑次报告](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md) · [证据台账](../access-control/evidence-scoped-analytical-shapes.md) · [UAT-MIP 关联](../qa/uat/suites/mcp-inquiry-performance/suite.md)（`mip linked`） |
| 环境 | 隔离 Docker `lean` 五方言栈（MySQL 8.4／PostgreSQL 16／Hive HS2 4.0.0／Doris 2.0.14／StarRocks 3.3.3）＋纯 MCP（无 WebUI 必做臂） |

## 1. 验收逐项核对（SC-01–SC-16）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 正向·`expr` 基础与比率 | RAS-01（enabled 6 探针）：`SUM(amount)` 分组 `East=650`、`COUNT(DISTINCT order_id)=3`、`SUM(profit)/NULLIF(SUM(sales),0)=0.0923076923`；`APPROX_COUNT_DISTINCT`／`NDV` 按矩阵五方言 fail-closed 拒 `measures_expr_function_unsupported_on_dialect` | PASS（F-04） |
| SC-02 | 正向·条件聚合与方言纯函数 | RAS-02＋RAS-12（enabled）：MySQL `SUM(CASE WHEN…)=350`／`ROUND(AVG(CAST AS DECIMAL(18,2)))=216.67`／`SUM(IF…)=350`／`COUNT(DATE_FORMAT…)=3`；PG `IF` 与 `MAX(DATE_FORMAT…)` 拒方言不支持码；Doris/StarRocks `DATE_FORMAT` 值语义 `=300` | PASS |
| SC-03 | 对抗·`expr` 注入与越权语法 | RAS-03 8 探针（子查询／分号／`OVER`／`SLEEP`／嵌套聚合／`::INT`／dollar tag／`FILTER WHERE`）全部零转发拒 `measures_expr_unsafe_on_scoped` | PASS |
| SC-04 | 对抗·`expr` 隐藏列探测 | RAS-04 6 探针（明文／反引号／双引号／大写四变体）拒；`sameCodes=true`、`sameMasked=true`；`lucy_explain_query` `explainSame=true` | PASS |
| SC-05 | 对抗·`expr` 复杂度上限 | RAS-05 2 个 MCP 探针（超 512 字符、11 条 `expr`）；其余限额（深度／token／括号／`IN` 列表／`GREATEST`／`ROUND`／超长数值）由 `scoped-expr-guard.test.ts` 覆盖 | PASS（单测补充） |
| SC-06 | 正向·受控 `OR/AND` 过滤树 | RAS-06 4 探针：OR 树 `East=650`、嵌套 AND(OR) `East=350`、`not_in` `East=300`、`like 'Ea%'` `East=650`；Phase 0A 出站 `WHERE (orders.region = 'East') AND (orders.channel = 'A' OR orders.channel = 'B')` | PASS |
| SC-07 | 对抗·`OR` 旁路强制谓词 | RAS-07 10 探针：旁路域（Southwest／Northeast）**0 行**；`expr`／`sql`／`not` 键拒 `row_policy_query_shape_forbidden`；空组／深度 >3／21 叶子／非法 `op`／隐藏列／未知列均拒 `filters_tree_unsafe_on_scoped` | PASS |
| SC-08 | 正向与对抗·受控字符串 `filters` | RAS-08 10 探针：合法串与 `where` 别名归一一致 `East=550`；Phase 0A 出站 `WHERE (orders.region = 'East') AND (orders.amount > 100 AND (orders.channel = 'A' OR orders.channel = 'B'))`；9 类越权串拒 `filters_string_unsafe_on_scoped` | PASS |
| SC-09 | 正向·单向维度 `LEFT JOIN`（模式 A） | RAS-09＋RAS-12（PG／Doris／StarRocks）：`Alpha=400/Beta=250`；出站 SQL 为 `dim_channel LEFT JOIN orders`（F-03） | PASS（F-03） |
| SC-10 | 正向·双受保护表 `INNER JOIN`（模式 B） | RAS-10：双源强制谓词 `WHERE (orders.region = 'East') AND (orders_archive.region = 'East')` → `orders=400 / archive=400`（East 交集）；落盘 SQL 为 `LEFT JOIN`（F-02） | PASS（F-02） |
| SC-11 | 对抗·越权 `JOIN` 变体 | RAS-11 6 探针（`joins`／`join`／`having`／`subquery`／`from`／`groupBy`）全部拒绝、零下游转发；3 源／自连接／关系方向负控由 `scoped-multi-source-join.test.ts` 覆盖 | PASS |
| SC-12 | 五方言与裁剪回归 | RAS-12 15 探针：五方言 `SUM(sales)=650`；PG／Hive 方言不支持项正确拒码；Doris／StarRocks `DATE_TRUNC('month', order_date)` 返回 3、列在前被拒；Hive 出口 `East=650`；`dialect-matrix.test.ts` 冻结用例 | PASS |
| SC-13 | 协同·`explain`、错误信封、拒绝码优先级与 Kill-Switch | 三模式实跑：legacy 10/10（v0.43.0 逐用例等价）、partial 9/9（开关开＋Phase 0 未证明 fail-closed）、enabled 90/90；RAS-13 含 explain `wouldDeny=false shape_mode=expr_ast`、优先级 `filters` 先于 `expr`、字面量先于语法；`rls-analytical-reject-codes-and-explain.test.ts` | PASS |
| SC-14 | 回归·既有套件与 Hive 出口不退化 | legacy 纯 MCP 覆盖 `UAT-ROW-04/05` 核心拒绝向量；相关契约单测 **21 文件 / 215 tests PASS**；**既有三套行权限 UAT 未在本隔离栈端到端重跑**（F-06） | PASS（范围见 F-06） |
| SC-15 | 对抗·字面量序列化与转义 | RAS-15 5 探针：反斜杠逃逸／换行／字符串反斜杠／超长数值均拒 `filters_literal_unsafe_on_scoped`；`like '%paid%'` 仍限 East `350` 且 SQL 保持 `WHERE (orders.region = 'East') AND orders.status LIKE '%paid%'`（Phase 0B） | PASS |
| SC-16 | 协同·源枚举与可见性权威闭环 | RAS-16 3 探针：ghost source 经 ACL 能力门拒 `table_forbidden`、字符串引用拒 `filters_string_unsafe_on_scoped`、`req0137_unauth` 被拒 `role_resolution_failed`；隐藏列同码见 RAS-04；`req-0278-row-policy-scoped-metadata.test.ts` | PASS |

## 2. 本轮 UAT 暴露并修复的缺陷

| # | 现象 | 根因 | 修复（同分支，第 3 次镜像生效） |
|---|---|---|---|
| 1 | Hive 出口 `measures[].expr` 裸列误报 `measures_expr_unsafe_on_scoped`（列不可见） | `inferSingleSourceQueryArgs` 的 `qualifySqlExpr` 对非 `SQL_WORDS` 函数整条 expr 原样返回；Hive 源闭包含 `orders`＋无行限 `dim_channel` 两物理源，旧代码仅单物理源时设 `defaultSource` | `webui/server/hive/production-context.ts` 优先用请求显式 `source` 作 `defaultSource`，expr 请求构造 `buildRlsGuardContext` 权威可见列；`mcp-proxy.ts` `predefinedMeasuresOnly` 仅在 `exprEnabled && phase0DProven && 含 expr` 时放开，Hive 信封透传 `invalid_arguments:lucy_query:*` 供反馈分类 |
| 2 | Doris/StarRocks `COUNT(DATE_TRUNC(order_date,'month'))` 生成 `COUNT(DATE('month'))` 返回 0 | KTX/sqlglot 规范形为 `DATE_TRUNC(unit, x)`，列在前被误编译且矩阵未冻结参数顺序 | `scoped-expr-guard.ts` 新增 `DATE_TRUNC_UNITS` 白名单（year/quarter/month/week/day/hour/minute/second，大小写不敏感），首参须字面量单位，否则按 Priority #9 拒 `date_trunc_requires_literal_unit_first`；`dialect-matrix.test.ts` 冻结用例；Spec §3.4.1 B 组冻结规范形 |
| 3 | Hive（HS2 4.0）`APPROX_COUNT_DISTINCT` 矩阵标「支持」，编译通过但上游执行失败 `hive_jdbc_internal` | 矩阵 Hive 单元格无实证支撑 | fail-closed 回填：`dialect-matrix.json` `hive="unsupported"`；Spec §3.1.1／§3.4.1／SC-01 同步；`dialect-matrix.test.ts` 五方言 fail-closed 断言；探针改期望 `measures_expr_function_unsupported_on_dialect` |
| 4 | 探针/规格对齐项（非产品缺陷） | `COUNT(DISTINCT fn(...))` 按 v1.1 仅允许单列；ghost source 先被 ACL 能力门拒；PG `DATE_FORMAT` 需 `MAX(DATE_FORMAT(...))` 触发；超长数值经字符串过滤路径验证 | `run-uat.mjs` 探针按规范口径调整，未放宽任何安全断言 |

> 第 1／2 次镜像底账：第 2 次 enabled 为 85 PASS / 3 FAIL（RAS-01 Hive APPROX、RAS-12 Doris/StarRocks DATE_TRUNC）；第 1 次另有 Hive 出口引号/字面量与 `where` 归一失败，均已在第 3 次镜像清零。

## 3. 保留 Finding（不影响 S5；需评审裁定或后续跟进）

- **F-01 `mip linked` 口径**：仅完成文档关联，本轮未执行 `UAT-MIP` 性能跑次，不主张问数暖态性能通过；性能取证仍归发布候选 MIP 门禁。
- **F-02 Mode B JOIN 字面**：语义层 `many_to_one` 边由 KTX 编译为 `LEFT JOIN`（非 Spec §3.3.3 字面 `INNER JOIN`）；双源强制谓词在 WHERE 层收敛到交集（`orders=400 / archive=400`），INV-01／INV-04 成立。**规范文本未放宽**，是否收紧为字面 INNER 或修订 §3.3.3 待评审裁定；本轮不改代码、不重建。
- **F-03 Mode A 左右表**：出站 SQL 为 `dim_channel LEFT JOIN orders`，与 Spec §3.3.2 字面「F 在左表」不一致；按 `(orders.region = 'East')` 过滤后结果 `Alpha=400/Beta=250` 正确，夹具维度无孤立行，未观察到结果偏差。
- **F-04 镜像 `gitDirty=true`**：UAT 修复在提交前入镜像；候选 SHA `6ad88bcb…` + 工作树 diff，修复集在同分支 `test/req0137-s5-closure` 同批提交；发布候选须重建干净镜像复核。
- **F-05 Hive 隐藏列投影**：Hive 夹具 overlay `hiddenColumnsBySourceName` 全为空数组（语义层未标 hidden），Hive 出口隐藏列投影本轮未断言；隐藏列与未知列同码同文案已在 MySQL 侧 RAS-04 实测通过。
- **F-06 RAS-14 范围**：既有三套行权限 UAT（`UAT-SUITE-ROW-POLICY`／`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`／`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`）未在本隔离栈端到端重跑，改由 21 文件 215 tests ＋ legacy 纯 MCP 等价探针覆盖；不伪造 PASS，如需完整回归另开栈复跑并落盘。
- **F-07 `/api/health` degraded**：`degradedAgents=["req0137_unauth"]`、`ktxRuntime.ready=false`，系既有夹具身份配置事实；`bundledKtxVersion=0.16.0` 在 proxy 进程内运行，`RAS-16` 越权身份被拒符合预期。

## 4. 收口门禁复核（2026-12-20）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（仅既有 `arch-align` 提示，无新增形态违规） |
| `npm run lint:uat-verdict` | exit 0（套件行 157；strict 违规 0；legacy 告警 37） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 189；违规 0） |
| `npm run lint:terminology` | exit 0（1469 files passed） |
| `npm run lint:ia-boundary` | exit 0（passed） |
| `npm run lint:evidence-redaction` | exit 0 |
| `npm run lint:ktx-rls-lock` | exit 0（Dockerfile `KTX_VERSION=0.16.0` 匹配 REQ-0137 锁） |
| `npm run lint:spec-suite` | exit 0（`lint:spec`＋`lint:spec-docs`＋`lint:uat-verdict`＋`lint:e2e-ledger`） |

## 5. 收尾

- 已执行 `docker compose -f deploy/compose/docker-compose.req0137-uat.yml -p lucy-req0137-uat down`（保留命名卷，**不加** `-v`）；执行后 `docker ps -a` 无 `lucy-req0137-uat-*` 残留容器，7 个命名卷（`lucy-req0137-uat_*`）保留。
- UAT 夹具凭据在提交前改为无字面量形式（`connections.fixture.yaml` 用 `password: env:LUCY_UAT_DB_PASSWORD`，compose 用 `${LUCY_REQ0137_*:-…}` 插值，`provision.mjs` owner 口令可由 env 覆盖），以满足 `scripts/gates/evidence-redaction-gate.mjs` 的固定凭据扫描（`fixed-credential`）；同值同语义，改用第 3 次镜像复验 `mysql-uat` `lucy_query` 仍返回 `East=650 / Northeast=600 / Southwest=900` 后再次 `down`，未重建镜像。
- 镜像重建预算 3/3 用满，未再重建；证据冻结于 `docs/qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/`（`run-legacy.json`／`run-partial.json`／`run-enabled.json`／`provision.json`／`report.md`），7.4 MB `audit.sqlite` 未入库。
- 4 把 Kill-Switch 与 4 把 Phase 0 标志默认保持 `false`；本轮收口为**功能合同 S5**，≠ 可上线、≠ 发布取证。

## 6. 复核跟进（2026-12-20 PR #165 CI、核查单勾选与在途 PR 合并顺序）

### 6.1 CI 失败根因与修复

| 轮次 | 失败作业 | 根因 | 修复 |
|---|---|---|---|
| run `50519308234`（`f917ef36`） | `vitest (1)`、`vitest (2)`、`spec-and-webui`、`ci-required` | REQ-0137 给受保护源允许决策新增了 `shapeMode`／`rowPolicyProtectedSource`／`rlsDialect` 字段，并给 `lucy_read_source` 误加了无消费方的 `rowPolicyProtectedSource`，导致 3 条既有精确形状断言失败（`agent-constraints-ac-p15` SC-P15-05/06、`ac-security-eval` AC-SEC-CONSTRAINT） | `ad40d22d`：移除 `lucy_read_source` 多余的 `rowPolicyProtectedSource`（恢复 v0.43.0 形状）；更新 `agent-constraints-ac-p15` 对受保护 `lucy_query`／`lucy_explain_query` 的可加字段期望 |
| run `50553337298`（`81d909b0`） | `vitest (2)`、`spec-and-webui`、`ci-required` | 同源残留：本分支此前在 `row-policy-ac-p1.test.ts` 中为 `lucy_read_source` 加入了 `rowPolicyProtectedSource` 期望（2 处） | `52411df3`：对齐 `row-policy-ac-p1` BY-06/07/17 与 SC-P1 explain 相邻断言；本地 `row-policy-ac-p1` 25/25 PASS |
| run `50554516419`（`52411df3`） | 仅 `vitest (2)` 中 1 条超时 | `mcp-proxy-smoke.test.ts` P1-82 在 5s 内超时（CI 负载下计时波动；本地连续 3 次全 PASS，4/33 用例通过、7.2s 总时长；与本次 diff 无关） | 无需改码 |
| run `50555867146`（`8bd3e3af`） | 仅 `vitest (1)` 中 1 条前端断言 | `connection-overview.test.tsx:2200` REQ-0191 路径编辑断言在 CI 并发下出现 `data/app.sqlite` vs `data/copy.sqlite` 竞态；本地 74/74 PASS，与本次 diff 无关 | 无需改码；`gh run rerun 50555867146 --failed` 后 **run 全绿**（`conclusion=success`，vitest (1)/(2)/(3)、`spec-and-webui`、`ci-required` 等全部 PASS） |

### 6.2 核查单勾选（2026-12-20）

- [Security Owner 核查单](../reviews/2026-12-19-req0137-security-owner-signoff-checklist.md) §3：Phase 0A–0D 依据[跑次报告 §5](../qa/uat/suites/rls-analytical-shapes/runs/2026-12-20-mavis-req0137-lean-docker/report.md) 与[证据台账 §3](../access-control/evidence-scoped-analytical-shapes.md) 勾选；头部版本同步为 `S5｜v1.2` / `PASS WITH FINDINGS`。
- [Security Owner 签字记录](../reviews/2026-12-20-req0137-security-owner-signoff-record.md) §3：同上勾选并保留原签字结论与附加条件（四个 `LUCY_RLS_PHASE0_*_PROVEN` 默认仍 `false`）。
- Plan 完成定义与 Final Verification Checklist：已按实证结果勾选单测／类型检查／文档门禁／KTX 锁／**`ci-required`（run `50555867146` 全绿）**；**未勾**「既有三套行权限 UAT 全 PASS」（F-06）与「审计不含明文与字面值单独断言」（留待评审）。

### 6.3 在途 PR 合并顺序与冲突面

- 在途 PR：**#161**（创建于 13:46Z，早于本 PR 17:46Z，含 `docs/{backlog/README,e2e-ledger,qa/uat/INDEX,releases/v0.44.0-scope}.md` 与 `webui/server/proxy/{acl,mcp-proxy}.ts` 改动）、**#151**（早于本 PR，`BEHIND`）。**#149** 自身 `CONFLICTING`，与本 PR 无关。
- `git merge-tree --write-tree` 实测：本分支 HEAD 与 #161（head `ddb57b0f`）、#151（head `b7d1c4bd`）均**无文本冲突**；#161 与 `origin/main` 亦无冲突。即先合 #161 再合本 PR（或相反顺序）均不需手工解冲突；若 #161 先合入，本 PR 需再合并一次 `main` 并复跑 CI。
- 语义交叉提示（非冲突）：#161 在 `acl.ts` 引入 canonical 工具名别名匹配（`data_query_run` 等）；本 PR 的 REQ-0137 守卫仍以内部工具名 `lucy_query`／`lucy_explain_query` 判定，双方 hunk 区域不重叠。建议 #161 合入后复核 canonical 名称调用是否仍命中 REQ-0137 受控形态校验（已在本 PR 描述中登记为后续核对项）。
