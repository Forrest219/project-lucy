# REQ-0377 S5 功能合同收口记录（2026-12-31）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-0377](../backlog/entries/REQ-0377-query-compile.md)（P1 · v0.46.0 非核心） |
| Spec / Plan | [Spec v1.1](../specs/lucy-20261231-query-compile-spec.md) · [Plan v1.1](../plans/lucy-20261231-query-compile-plan.md) |
| 独立终审（S2） | [原审](../reviews/2026-12-31-req0377-contract-review.md) → [对抗性评审退回](../reviews/2026-12-31-req0377-adversarial-review.md) → [v1.1 复审通过恢复 S2](../reviews/2026-12-31-req0377-reassessment.md) |
| 开发与提交链路 | 分支 `feat/req0377-query-compile`（S2 基线 `docs/req0377-query-compile` `b5a028cb9`）：`b7465491e`（S3 授权）→ `66b0af570`（T1–T2a 工具注册/独立 ACL/披露摘要/基表证据与路由）→ `9e193a7c0`（T2b 语义计划/MySQL 8.4 与 Doris 2.0.14 双严格方言 AST 证明/资源隔离）→ `b0296e52a`（T3 管理 API 披露预览确认/失效传播/退版预检/WebUI E1–E10）→ `2db08a27c`（T4 原始信封预检/单体与 split+WAL 同步发送屏障/ledger 最终送达门禁/审计与用量隔离）→ `92553b1dd`（实栈 UAT 暴露的 4 项缺陷修复与回归测试） |
| UAT 套件与跑次 | `UAT-SUITE-QUERY-COMPILE` · [2026-12-31 Docker lean 全真跑次报告](../qa/uat/suites/query-compile/runs/2026-12-31-claude-docker-lean/report.md) |
| 结论 | **S5｜功能合同已收口（UAT PASS WITH GAP）**；本条收口不表示可上线，不替代 Release Gate 与客户现场验证 |

## 收口依据

1. **隔离 Docker `lean`（`2C/4Gi`，MySQL 8.4.13 + KTX 0.16.0）实机全真验收通过**（最终候选镜像 `project-lucy:req0377-uat` · `sha256:2494070c683f35cbd481ea8b11cbcda673b9b0a80f497fc3e19ddb37b728ee81`，对应提交 `92553b1dd`，`v0.46.0`）：
   - **Day-0 与零执行硬证**：完成 v2 基表证据同步（`orders=BASE TABLE`，`v_orders=VIEW` 拒绝）、Admin API 预览/确认/回读、纯 MCP `data_query_compile` 返回严格五字段 `{executed:false, dialect:"mysql", sql, semantic_version, trace_id}` 且无 rows/cursor；**MySQL `mysql.general_log` 传感器实证 C 编译窗口业务查询为 `0` 条**（R 对照查询可见 `1` 条）；独立执行器 `X` 在错库 `wrong_db` 原样运行产物得 `East 151.00`，与 `R` 及手算一致；撤权后 C 两枚凭据立即 `tool_forbidden`，重授后恢复。
   - **真实纯 MCP 客户端（QC-01）**：Claude Code `2.1.346`（无 WebUI 登录，`--strict-mcp-config`）自然语言请求实测仅调用 1 次 `mcp__lucy__data_query_compile`（6,212 ms），返回标准五字段载荷。
   - **真实前台 Chrome 浏览器（E1–E10，1920×1080，`headless=false`）**：Chrome `159.0.8154.113` 全量实测 E1–E10 并落盘 6 张脱敏截图，页面错误 `0`；导航到 `primaryReady` `93 ms`，切换编译至披露预览可交互 `139 ms`，确认保存到回读 `4,453 ms`；API 耗时分列（预览 `49–120 ms`、创建 `580 ms`、PATCH 确认 `565–709 ms`、回读 `2–300 ms`）；E9 语义 v2→stale→重签→`X=302.00`、恢复 v1→stale→重签→`X=151.00` 全链贯通。
   - **权限、入参、MySQL 方言、管理写与审计零泄漏**：C/R/B/N/M/W/L/P/A 权限矩阵、原始 JSON-RPC 重复键/批/畸形报文与 29 项非法入参、MySQL 8.4 四种 `sql_mode` 下 `O'Brien` 往返（`1.23`）、Y 臂 MJ-A/MJ-B（`40.00`/`80.00`）、G-deny 403、真实 409、operationId 幂等重放/冲突、复制剥离、导出/导入守卫、退版预检（66 阻断项）全部实测通过；468 条 live `access_log` 编译行 `violations=0`，敏感可空列全 NULL，合成过滤标记全库/日志 `0` 命中，`ops_calls` 编译行 `0`，账本相位 `received→request_admitted→response_prepared→response_delivered`。
   - **实栈首败与闭环修复**：实栈 UAT 暴露并现场修复 4 项真实缺陷（语义规范列类型兼容、行策略确认候选剥离 `compileDisclosure`、KTX 0.16.0 编译桥载荷与位置默认 `ORDER BY`/隐式 `ASC` 处理、多来源定向刷新与确认 ack 顺序），全部补齐回归测试后重建镜像完整重验（首败记录保留于跑次报告）。
   - **本地 MIP 对照**：2C/4Gi 下 `R` 空闲 p50 `660 ms` / p95 `921 ms` vs 与 `C` 并发 p50 `597 ms` / p95 `823 ms`，`C` 成功 p50 `492 ms` / 拒绝 `19 ms` / 恢复 `454 ms`，无错误及容量拒绝；已关联 `UAT-MIP`。
2. **代码与治理门禁**：`tsc --noEmit` 0 错误、`webui pretest`（6 项 lint）与 `webui build` 通过、REQ-0377 全部 5 个测试文件 **135/135** 通过（含 T1–T4 自动化、Doris 三路径/分区/AST 变异与 split+WAL 同步点故障注入）、`lint:server-sync-io`、`lint:spec`、`lint:spec-suite`、`lint:version` 全绿。
3. **显式留存 GAP（不伪造为现场 PASS）**：
   - 本机无 Doris 2.0.14 FE/BE 与 Kerberos HMS `hive`/`hive_jd` 容器（D/H1/H2 未现场执行，已由本机自动化覆盖路由/分区/三段渲染与 AST 证明，未以 MySQL 代验）；
   - MJ 客户现场外部执行会话 `sql_mode`/目录/权限未取得现场核实（上线与客户适配前必核）；
   - H（Hive 既有诊断）/T（已发布模板）/F（冻结明细）缺少本机已授权 Hive 夹具未做现场回归；
   - 正式 release 级 MIP（20/50 路、SOAK、LONG_FOLLOW）、split+WAL 多进程现场切换与旧版二进制实机回退留待发布取证层。
4. **环境清理**：`docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/req0377-uat-2c4g.override.yml -p lucy-req0377-uat down` 已完成（`ps -a` 为空，保留 named volume）；临时凭据目录 `inbox/req0377-uat-secrets/` 已清除。
