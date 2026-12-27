# REQ-0314 PR3 UAT 报告 — `ASPG-12`（`lean`）与全套件闭口汇总（`ASPG-R0`、`ASPG-01`–`ASPG-12`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR3 范围：`ASPG-12` / `SC-13` / `SC-14`；叠加 PR1 R3 + PR2 R6 完成全套件闭口） |
| 运行 ID | `2026-12-25-req0314-pr3-lean-aspg12` |
| 执行时间 | 2026-12-25 |
| 分支 / HEAD | `feat/req0314-pr3-p2-cleanup` / `a52e44f97b1e5b6689afff454bd7627e575a4700`（短 SHA `a52e44f9`，`gitDirty=false`） |
| 环境档位 | `lean`（`ASPG-12` 按 `cases.md` 规定为 `lean` 档 Vitest 黄金等价、EXPLAIN 与全量回归；PR3 不触及 WebUI 前端文件，2C/2Gi 百万行 `scale` 与真实前台 Chrome `1920×1080` `E1`–`E18` 证据承接 PR1 R3 `72c10c48` 与 PR2 R6 `3396c511`） |
| **最终判定** | **PASS** — `ASPG-12`（`SC-13`、`SC-14`）全部通过，叠合 PR1 R3（`ASPG-R0`、`ASPG-01`–`ASPG-07`、`E1`–`E9`）与 PR2 R6（`ASPG-08`–`ASPG-11`、`E10`–`E18`），套件全部 13 项用例与 18 项交互元素 100% 通过（功能合同收口 `S5`，≠ 可上线）。 |

## 1. PR3（`T10` / `SC-13` / `SC-14` / `ASPG-12`）实测证据

### 1.1 `ASPG-12` 分项验证（`webui/server/__tests__/req0314-pr3-p2-cleanup.test.ts`，25/25 PASS）

| 模块 | 改造内容 | 实测断言 | 结果 |
| --- | --- | --- | --- |
| `daily-question-kpi.ts` | 先执行时间窗内 `sessions` 聚合；0 会话跳过 `reportedSessions` 查库；有会话时仅对窗内 `session_id` 按 400 分块经 `json_each` 查询 `conversation_turns` | 历史存在大量窗外旧会话（含跨窗开始、窗内有调用的会话）时，KPI 全字段与全表基线 **100% 等价**；`EXPLAIN QUERY PLAN` 命中 `USING INDEX idx_ct_session`（无历史全表扫描）；空窗 0 次额外查询 | **PASS** |
| `ui-usage.ts` | 新增 `queryPageViewSeriesBuckets` + `buildPageViewSeriesFromBuckets`，使用 SQL `strftime('%s', ts)` + 毫秒截取与 `GROUP BY bucket` 聚合，仅返回 ≤24（24h）/ ≤7（168h）行；保留 `buildPageViewSeries` 兼容导出 | `hours=24` 与 `hours=168`、非整点/含毫秒 `now`、边界时间戳（`.000`/`.999`/`startIso`/`endIso`）及非法 `ts` 场景下，SQL 分桶与 `buildPageViewSeries` **逐桶比特级一致** | **PASS** |
| `live-tables.ts` / `schema-structure.ts` / `live-discovery.ts` / `table-list-pagination.ts` | 新增共享分页参数校验与转义（`limit` 1–2000 默认 500、token 上限 256 字符禁控制字符、方言级字面量与 `LIKE` 转义）；支持 MySQL/Postgres/SQL Server/ClickHouse/DuckDB 键集分页（`ORDER BY ... > cursor LIMIT limit+1`）与 SQLite/外部目录内存确定性分页；复用既有 `GET /api/connections/:connId/live-tables` 增加可选 `cursor`/`afterTable`/`limit`/`prefix` 参数；默认无分页调用 100% 保持 Spec 190 §8.1 `TABLE_LIST_MAX_ROWS = 10_000` fail-closed | 12,000 表模拟 Schema 多页遍历零重复/零漏表、`prefix` 前缀过滤准确、恶意 SQL 注入字符安全转义、非法 `limit`/冲突 `cursor` 返回 `400`、`previewSchemaStructurePage` 懒加载不触发 `too_large`、默认无分页仍严守 `TABLE_LIST_MAX_ROWS = 10_000`；`webui/docs/03-api-spec.md` 同步更新并通过 `lint:spec` | **PASS** |

### 1.2 `SC-14` 安全边界与全量回归

| 检查项 | 实测结果 |
| --- | --- |
| 核心 `SC-13` + `SC-14` 回归（6 文件：`req0314-pr3-p2-cleanup`、`req0314-audit-sql-pagination`、`req0314-pr2-site-wide-guardrails`、`audit-inquiry-trace-contract`、`audit-inquiry-trace-watermark`、`req0301-audit-trace-read-worker`） | **89/89 PASS**（只读 Worker 保持 `{ readonly: true, fileMustExist: true }`、无 HMAC 密钥或 `SecurityStore` 写句柄） |
| 扩展关联回归（21 文件，含 KPI / ui-usage / live-tables / schema-structure / live-discovery 全套） | **362/362 PASS** |
| 类型检查（`cd webui && ./node_modules/.bin/tsc --noEmit`） | **PASS**（0 errors） |
| 同步 I/O 门禁（`node scripts/lint/server-sync-io-gate.mjs`） | **PASS**（579 文件，0 新增同步 I/O） |
| 接口规格门禁（`node scripts/lint-spec.mjs`） | **PASS**（241 条注册 REST 路由全对齐） |

## 2. 全套件闭口汇总（PR1 + PR2 + PR3）

| 波次 | 候选提交 | 覆盖用例与交互元素 | 跑次报告 | 结论 |
| --- | --- | --- | --- | --- |
| PR1（Wave 1–2：`T1`–`T5`） | `72c10c48` | `ASPG-R0`、`ASPG-01`–`ASPG-07`；真实前台 Chrome `1920×1080` `E1`–`E9`；4 管理员 5 分钟稳态 `/api/livez` P99 `146.3 ms`、0 OOM、0 重启 | [PR1 R3 报告](../2026-12-25-req0314-pr1-scale-r3/report.md) | **PASS** |
| PR2（Wave 3：`T6`–`T9`） | `3396c511` | `ASPG-08`–`ASPG-11`；真实前台 Chrome `1920×1080` `E10`–`E18`；冷 30d map `2.39 s`/`livez` P99 `86.4 ms`，sources P95 `109.2 ms`，6 项流式导出与监控/治理/对账全部 `< 200 ms` `livez` P99，`confirmed_stall=0`，临时 ZIP 泄漏 `0` | [PR2 R6 报告](../2026-12-25-req0314-pr2-scale-r6/report.md) | **PASS** |
| PR3（Wave 4：`T10`） | `a52e44f9` | `ASPG-12`（`SC-13` / `SC-14`，`lean` 档，零前端改动） | 本报告 | **PASS** |

## 3. WebUI 证据（承接 PR1 R3 `E1`–`E9` 与 PR2 R6 `E10`–`E18`，PR3 无前端文件变更）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 2090 ms | 2066 ms |

> 代表值承接 PR1 R3（`/admin/audit` 30 天 Turns 首次加载，前台 Chrome `1920×1080` 浏览器 `2090 ms` / 独立冷 Worker 同窗 API `2066 ms`）与 PR2 R6（`/admin/access-map` 30 天实时数据表 `2014 ms` / 页面 API `2005 ms`，30 天实时关系图 `1304 ms` / `1291 ms`）；`E1`–`E18` 逐项验证汇总见 [`docs/reviews/2026-12-25-req0314-browser-verification.md`](../../../../../reviews/2026-12-25-req0314-browser-verification.md)。PR3 仅涉及服务端读路径与接口文档，未修改任何 WebUI 前端组件。

## 4. 脱敏与判定

- 本报告不含任何密钥、令牌、密码或 Cookie 原文。
- **最终判定：PASS**（`ASPG-R0` 及 `ASPG-01`–`ASPG-12` 全通过；`REQ-0314` 推进至 `S5` 功能合同收口，≠ 可上线）。
