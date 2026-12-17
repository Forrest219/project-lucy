# UAT-SUITE-ROW-POLICY-SQL-CONDITIONS — 2026-12-16-80f2c892

> 后续跑次：终候选 `33bf71ab` 复验与 S5 收口见 [2026-12-17-33bf71ab](../2026-12-17-33bf71ab/report.md)。本报告为首轮底账，判定 **BLOCKED** 原样保留。

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0273 行级策略 SQL 条件 UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-16 |
| 撰写人 | Cursor Agent（UAT / S4.1） |
| 委托人 | xingchen |
| 基于材料 | Spec v0.5 · Plan v0.5 · suite/cases/fixtures · CONVENTIONS |
| 适用范围 | 隔离 Docker lean UAT；测试台判定真源 |
| 输出位置 | `docs/qa/uat/suites/row-policy-sql-conditions/runs/2026-12-16-80f2c892/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/feat-req0273-row-policy-sql` |
| 分支 | `feat/req0273-row-policy-sql` |
| 候选 SHA | `80f2c89220636fde98d1cabc2061648ccce90742`（short `80f2c892`） |
| 工作树脏 | 是（S4.2 修复与本跑次文档未提交时实测） |
| Lucy 版本 | `0.43.0` |
| KTX | `0.16.0`（runtime ready） |
| 候选镜像 | `project-lucy:req0273-uat` `sha256:fb140420e0e0ab12dcda3f735a682107c76d7df3de4deb207a5410e65f48464f` |
| 对照旧镜像 | `project-lucy:demo` `sha256:d8465b3a1e0f6c9815fbbee4e3782b084eaa51022b188f14b6dc7109cfd5a191`（未覆盖） |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/req0273-uat/docker-compose.override.yml` · project `lucy-uat-req0273` |
| Hive | `deploy/compose/docker-compose.hive-demo.yml` · project `lucy-uat-req0273-hive` · 容器 `lucy-uat-req0273-hive-hs2-1` |
| WebUI | `http://127.0.0.1:55193` |
| MCP | `http://127.0.0.1:57893/mcp` |
| MySQL host port | `53393` |
| 引擎 | MySQL（实库可用）／HiveServer2（实库可用；明细编译路径有失败） |
| 档位 | **lean**（未 seed target-10k；未伪造 `MIP_SCALE_PROFILE_SATISFIED`） |
| 数据卷 | `lucy-uat-req0273_lucy-demo-data` 保留 |
| 前端 bundle | `/assets/index-BJQFEIFB.js`（重建后） |
| 浏览器 | 真实前台 · 视口 **1920×1080** |

### 夹具真值（独立只读）

主夹具 120 行笛卡尔积。独立计数：示例 72 → +模板 CN 36 → +个人 A 18 → batch=1 得 9（id=`1,25,49,57,65,73,97,105,113`）→ 再筛 GDT 1 → other 0 → 叠加全部行角色仍限 A+batch1=30。Hive 示例跨分区合计 72；batch1+CN+A=9。证据：`evidence/final-closure-run.json` · `evidence/post-rebuild-mcp.json`。

## 1. 总判定

**BLOCKED**

必做项中 `SQL-12`（`UAT-MIP pr`／R0 规模基线）与 `SQL-17`（可转换降级写窗＋旧解析器直读）未能全真完成；`SQL-07` 明细冻结路径与若干配对臂仍有缺口。按 CONVENTIONS：必做无法全真 → 套件 `BLOCKED`；开发台停在 **S4.1**，禁止虚标 S5。

## 2. SQL-01 … SQL-18 逐项

| 用例 | 判定 | 实测摘要 | 证据 |
|---|---|---|---|
| SQL-01 | **BLOCKED** | 多形态 preview 200；保存／回读／再编辑与旧小数无损禁用未闭环 | `remaining-closure.json` SQL-01；浏览器 E6／E10 部分 |
| SQL-02 | **BLOCKED** | 语法／非 DNF／空列表／NULL／未知字段／空组／跨来源等稳定拒因；只读治理身份写入未齐 | `final-closure-run.json`／`remaining-closure.json` |
| SQL-03 | **BLOCKED** | E1–E15／E17／E19–E21／E23–E27 有前台证据；E16 运行待确认未截到；E22 读失败重试未独立证伪 | 下文浏览器表 |
| SQL-04 | **PASS** | default／requestedOnly／confirmationOnly／双标志优先级符合合同 | `final-closure-run.json` SQL-04 |
| SQL-05 | **PASS** | 逐步真值与 MCP 聚合对齐；模板单独绑定后 36／18／9 路径成立 | `final-closure-run.json`／`followup-*` |
| SQL-06 | **PASS** | 重建后 MySQL 明细 id 精确匹配 9 行；聚合 9；示例聚合 72 | `post-rebuild-mcp.json` |
| SQL-07 | **BLOCKED** | Hive 聚合 batch1+CN+A=9、跨分区示例 72、缺分区 `hive_partition_predicate_required`；明细冻结路径 `hive_compile_process_failed`；隔离 doubles 未齐 | `post-rebuild-mcp.json`／`final-closure-run.json` |
| SQL-08 | **PASS** | 撤权后查询拒绝、恢复后 72；Explain／审计脱敏另见 SQL-15 | `final-closure-run.json` SQL-08 |
| SQL-09 | **BLOCKED** | 三次重存稳定；复制成功；重启持久化与旧模板／个人限制拒新语法未闭环 | `final-closure-run.json`／复制 API |
| SQL-10 | **PASS** | 审计／Explain forcedFilters 无策略字面量；骨架 `redacted:true` | `final-closure-run.json` SQL-10；`audit-leak-fields.json` |
| SQL-11 | **BLOCKED** | 与 SQL-17 同阻塞：不可转换 v2 阻断进入；可转换写窗未跑完 | `remaining-closure.json` SQL-17 |
| SQL-12 | **BLOCKED** | 输入硬上限边界／超一值 preview 拒因齐全；**`uat:scale-baseline` 9 项 FAIL**，`UAT-MIP pr` R0 未达，禁止主张中位数／绝对上限达标 | `mip-scale-precheck-r3.txt`；`final-closure-run.json` SQL-12 |
| SQL-13 | **PASS** | 个人限制变更后旧确认拒；无关角色描述变更后可复用；浏览器冲突面保留草稿 | `sql13-paired.json`；浏览器 E13 |
| SQL-14 | **PASS** | 跨工具同来源矩阵双序均为 56；Explain 脱敏 | `retest-sc14-sc18b.json`／`matrix-effective.json` |
| SQL-15 | **PASS** | forcedFilters 骨架＋leaf `{field,op,valueCount,redacted}`；无 SQL／账号字面量泄漏 | `final-closure-run.json` SQL-15 |
| SQL-16 | **BLOCKED** | 边界表独立真值已记；MCP 逐对与元数据漂移拒绝未齐 | `remaining-closure.json` SQL-16 |
| SQL-17 | **BLOCKED** | 扫描 v2>0／blocking>0；enter `downgrade_blocked_non_convertible_v2`；可转换维护写窗、末笔篡改、旧 0.42 直读未完成 | `remaining-closure.json`／`final-closure-run.json` |
| SQL-18 | **PASS** | checkpoint／preview／hash／trunc／payload／gap 负例阻断；正向 cutover；冻结写；同 operationId 不重复提交 | `retest-sc14-sc18b.json`／`sql18-gap.json`／`remaining-closure.json` |

## 3. 浏览器 E1–E27（1920×1080 · 分列计时）

重建后 bundle `index-BJQFEIFB.js`。页面耗时＝导航／点击→关键内容可见；API＝同窗 resource timing。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 | 判定 |
|---|---|---:|---:|---|
| E1／E2 新建行策略首访／空引导 | 前台 | nav≈26 ms | tables／templates 12–70 ms | PASS |
| E3 字段加载禁用 | 前台＋延迟 | 观测到「正在读取字段…」且应用禁用 | source GET 延迟下可见 | PASS |
| E4 语法错误保留草稿 | 前台 | ≈2540 ms | preview ≈14–77 ms | PASS（`row_policy_sql_syntax_error; position 18`） |
| E5 未知字段＋「请核对字段」 | 前台 | ≈4087 ms | preview ≈32 ms | PASS |
| E6 新建回读分组 | 前台／API | — | create／GET | PASS（既有 `uat_rp_sql_browser_f` v2／2 groups） |
| E9 新渠道／未知渠道例外 | 前台 | ≈2449 ms | preview ≈35–39 ms | PASS |
| E10 多 OR 禁用简单表单 | 前台 | — | — | PASS（「无法无损切回简单表单」） |
| E11 空白拒存＋显式清除 | 前台 | ≈3524 ms | — | PASS |
| E12 草稿变化废弃旧确认 | 前台＋延迟 | 在途预览被切回后未贴模板摘要 | preview ≈29 ms | PASS（迟到响应未覆盖当前稿） |
| E13 并发冲突保留草稿 | 前台 | ≈6524 ms | PATCH ≈20–22 ms | PASS（三栏对比＋「重新预览」） |
| E14 零 Agent 不宣称全部行 | 前台 | — | — | PASS |
| E15 复制不改源 | 前台／API | ≈3609 ms（历史） | GET 23–37 ms | PASS |
| E16 运行待确认 | 前台 | — | — | **BLOCKED**（未截到待确认态） |
| E17 移除须确认／取消保留 | 前台 | — | — | PASS（既有） |
| E18 影响范围对比 | 前台 | — | — | PASS WITH FINDINGS（结构化变化可见；YAML diff 入口在） |
| E19–E21／E23–E27 行权限视图 | 前台 | 导航可见 ≈7515 ms | tables 203／filter 205／detail 47 ms | PASS（不属于／等于、模板、并集、个人限制分区、只读） |
| E22 读失败重试 | 前台 | — | — | **BLOCKED**（缺真实读失败＋重试入口） |
| 角色概览 `not in` 展示 | 前台 | — | auth-summary ≈12 ms | PASS（`channel_name not in [GDT,OCEAN]`） |

## 4. UAT-MIP pr

| 项 | 结果 |
|---|---|
| 命令 | `UAT_LUCY_CONTAINER=lucy-uat-req0273-lucy-1 UAT_DEMO_DB_CONTAINER=lucy-uat-req0273-demo-db-1 UAT_SCALE_HS2_CONTAINER=lucy-uat-req0273-hive-hs2-1 LUCY_MCP_URL=http://127.0.0.1:57893/mcp npm run uat:scale-baseline` |
| R0 规模 | **FAIL**（9 项低于基线；Hive beeline SKIPPED） |
| 后续 01..06／08／09 | **未执行**（R0 不过不得续跑） |
| SQL-12／MIP 主张 | **BLOCKED** |
| 证据 | [`evidence/mip-scale-precheck-r3.txt`](evidence/mip-scale-precheck-r3.txt) |

## 5. S4.2 缺陷与复验

本跑次修复并复验（均已进候选镜像 `fb140420…`）：

- 授权摘要／行授予预览：`not_in` 渲染为 `field not in [...]`
- 应用拒因追加「请核对字段」
- DNF 预览补充「新渠道默认可见；未知渠道与 NULL 只有满足例外分支才可见。」
- 既有：preview／confirmation／matrix union／recovery／audit 脱敏等

聚焦 vitest（本机会话）：`row-grant-preview`／`row-policy-dnf-preview`／`req0273-sql-apply-preview`／`p1-authorization-summary` **72/72**。

## 6. 阻塞清单（禁止 S5）

1. **SQL-12／MIP**：lean 栈规模基线未达标；不得伪造 scale。
2. **SQL-17／11**：不可转换 v2 阻断降级入口；可转换三步写窗与旧解析器直读未完成。
3. **SQL-07**：Hive 明细冻结路径编译失败；隔离 doubles 未齐。
4. **SQL-01／02／09／16／E16／E22**：见上表 BLOCKED 臂。

## 7. 安全

报告与 `evidence/` 不含明文令牌、密码或策略敏感原文；业务账号字面量仅在治理只读展示与夹具真值对照中出现，符合 SC-15 允许返回业务字段的边界。
