# `main` `662110f1` 现场复验与销项清单（Runbook）

> 创建日期：2026-12-20（Asia/Shanghai）
> 目标版本/提交：`main` @ `662110f1c89c0c7ebe705676147699fd09993a47`（含 `PR #173` / `#174` / `#175`）
> 覆盖范围：`BUG-TRACKER` 中全部 **`18` 条 `待验证`** 项目（**P0: 8 + P0-2 `sn` 冒烟、P1: 7、P2: 2**）
> 销项规则：每条须同时记录 **修复版本/SHA + 验证环境 + 脱敏原始回执/截图**，全部核验通过后方可把台账状态由 `待验证` 推进为 **`已关闭`**。

---

## 一、P0 关键闭环（8 项）

| 台账 ID | 关联 PR / 提交 | 必验场景与通过标准 | 所需证据 |
|---|---|---|---|
| **`LUCY-022`** | `REQ-0273`/`0137`/`0278` | 施加受控表 `qa_rowperm_orders`（12 行），按正确载荷（`sql_condition` 或 `version:2 + any_of`）保存回读；受限身份调 `lucy_read_source` 正常返回元数据，查询行集精确等于 `[1,4,7,8,9,10]`（6 行） | 保存回读 JSON + 双身份 MCP 回执 |
| **`LUCY-021`** | `REQ-0289` / `PR #174` (`24802da1`) | ① `hours=24` 与 `hours=168` 正式对账返回 200 且 `asOfProof.ok=true`；② 调用 `GET /api/admin/audit/reconciliation/export?pack=closure_v1&hours=168&limit=50` 输出四维 CSV（业务方/助手/表/资产）与 `completenessExplanation`；③ 缺 `ledger_seq` 时仍 409 fail-closed | API 响应 JSON + `closure_v1` 导出摘要 |
| **`LUCY-031`** | `REQ-0292` / `PR #173` (`3ff4e0e6`) | ① `GET /api/admin/semantic-execution/status` 可见 `waitingDigest` / `waitingGeneration` / `releaseContext`；② 按 `docs/runbooks/semantic-execution-stale-recovery.md` 执行 `reindex` + `recover(reverify)` 可解闸；③ **P0-2 冒烟**：用授权身份查 `dwd_cost_gpu_server_price_info_dtl.sn`（`dt=2026-12-09`）正常返回无 hidden 报错 | status 前后对比 JSON + `sn` 查询回执 |
| **`LUCY-036`** | `REQ-0282` + `REQ-0278` | 客户环境分别用规范短名与限定物理表名（`库名.表名`）调用 `lucy_read_source`，均成功返回表结构 | 两种 `sourceName` MCP 回执 |
| **`LUCY-027`** | `REQ-0286` + `REQ-0212` | 升级/重启后核验 `detailReadiness` 只读自检状态与 WebUI 提示；待发布 0 时零变更重索引显式展示「已重新确认代次；无内容变更」，原纯明细恢复成交 | 自检 API JSON + WebUI 截图 + 明细回执 |
| **`LUCY-012`** | F01 / `d8c3f097` | 正式导出在投影追平 `1→0`、S 后新事件下不再误拒 409（保留 G6 完整导出延期说明） | 导出结果与状态码记录 |
| **`LUCY-013`** | F02 / `784e7f7e` | SelectDB/Hive 慢合法语法拒绝后仍继续回退后续成功语法，正常返回字段（保留 D5 边界说明） | 字段读取响应 + 耗时日志 |
| **`LUCY-014`** | AUDIT-01 / `2e02d367` | 30 天滚动窗口重建后同一调用 ID 归属唯一、详情编号与流水一致 | 前后问询详情对照 |
| **`LUCY-015`** | F04 / `2e02d367` | 宽表/多表混合权限场景整批 `deferred` 后客户端缩批收敛完成 | 完成态截图/日志 |

---

## 二、已修 P1 快验（7 项）

| 台账 ID | 关联 PR / 提交 | 必验场景与通过标准 |
|---|---|---|
| **`LUCY-028`** | `REQ-0291`+`0279`+`0284` / `PR #175` (`662110f1`) | ① `filters[].field` 传 `retention_summary_full.valid_rows` → 查库前拦截、`filter_field_is_segment`、`retryable=false`、审计不记 `upstream_error`；② 传 `install_date` → `invalid_filter_field`、`retryable=false`；③ 传 `install_day` 或改用 `segments` 正常返回 |
| **`LUCY-002`** | `f71453dc`/`cbcf10b8` | 跨 schema 同短名表全量保存与 Source Map 编译不再报 `duplicate_source_name` |
| **`LUCY-003`** | `REQ-0183` / `30dee401` | 原两表逐行无度量明细采用元数据 grain 正常返回行数据与 SQL |
| **`LUCY-023`** | `cb0eb8d1` | 调用筛选页面两类来源 × 三种结果组合计数清晰，不再默认混列独立鉴权失败 |
| **`LUCY-024`** | `REQ-0261` | 刷新/重登/跨页后浏览器标题、Favicon、通知主题与正文均同步企业品牌 |
| **`LUCY-025`** | `REQ-0260` | 帮助中心抬头、导航与正文不再残留内部名称 `Project Lucy` |
| **`LUCY-034`** | `REQ-0246` | SQL Server 清理两段名配置后查询无 `Invalid object name`；StarRocks 中文列名/反引号查询正常 |

---

## 三、已修 P2 快验（2 项）

| 台账 ID | 关联提交 | 必验场景与通过标准 |
|---|---|---|
| **`LUCY-026`** | `cb0eb8d1` | Excel 导入合并表头（如 `A1:B1`）提示精确区间并建议取消合并；普通空列提示保持不变 |
| **`LUCY-035`** | `REQ-0281` | WebUI 新建/编辑 Agent 弹窗角色选择器支持搜索、分组与安全批量选择，长名可读 |

---

## 四、回传格式（供批量销项）

QA 执行后请按如下格式回传（每条 1 行即可）：

```text
LUCY-xxx | PASS/FAIL/BLOCKED | 环境与SHA | 证据文件路径或关键回执摘录
```
