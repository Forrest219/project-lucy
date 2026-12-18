# UAT-SUITE-REQ0282-READ-SOURCE-ALIAS — 2026-12-17-req0282-lean

| 元数据 | 内容 |
|---|---|
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | KSXC Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../../../../../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [suite](../../suite.md) · [cases](../../cases.md) · [fixtures](../../fixtures.md) |
| 适用范围 | 隔离 Docker `lean` 纯 MCP 面；SC-01–SC-08；≠ 可上线；SC-09 未跑 |
| 输出位置 | `docs/qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-lean/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/feat-req0282-read-source-alias-fix` |
| 分支 | `feat/req0282-read-source-alias-fix`（基于 `origin/main`） |
| 候选 SHA | `2062db43408861371c8540ebe603c7d1db15d797`（`lucy_read_source` 解析前置提交；UAT 脚本与文档在构建后落盘） |
| 镜像 | `project-lucy:demo`，`gitDirty=false`，`lucyVersion=0.43.0`，KTX `0.16.0` |
| 栈 | `lucy-uat-req0282`；WebUI `:55382`，MCP `:57992`，MySQL `:53322` |
| 档位 | `lean`（未抬档） |
| 清理 | 跑次结束 `docker compose down`（保留 named volume `lucy-uat-req0282_lucy-demo-data`） |

## 1. 总判定

**PASS**（SC-01–SC-08 纯 MCP 面；开发台阶段 **S4.1**：SC-09 待 `REQ-0278` 合入后联合验收；≠ 可上线）。

> 2026-12-18 注：本跑次为历史记录；其中「SC-09 整体仍 NOT RUN／状态保持 `S4.1`／继续阻断 `v0.43.0` 发布」的判断已作废，不得当作现值——SC-09 已于 [2026-12-18 联合跑次](../2026-12-18-req0282-sc09-joint/report.md) PASS，功能合同已收口 `S5`。

## 2. 逐项

| 用例 | 判定 | 实测摘要 |
|---|---|---|
| R0 | **PASS** | `initialize` 200；`tools/list` 暴露 `nameKind: {type:"string", enum:["source","table"]}`；owner bootstrap + `demo_agent` token 签发成功 |
| SC-08-semantic | **PASS** | 200，`isError !== true`，`sourceName=superstore_orders` |
| SC-08-physical | **PASS** | 传 `dataforai.superstore_orders` 200，返回同一份结构 |
| SC-08-conn-source | **PASS** | 传 `demo-mysql.superstore_orders` 200（修复前被 ACL 原参数误拒） |
| SC-08-namekind-source | **PASS** | `nameKind:"source"` 200；上游执行参数仅 `{connectionId, sourceName}` |
| SC-08-namekind-table | **PASS** | `nameKind:"table"` 200 |
| SC-08-identical | **PASS** | 五种写法响应体 `uniqueBodies=1` |
| SC-08-unknown | **PASS** | 未发布名 `isError:true`、`reason=source_not_found`、回显零名称 |
| SC-08-unknown-category | **PASS** | `data.feedback.category="input"` |
| SC-08-schema-miss | **PASS** | 显式 `schema:"ops"` 走统一 `source_not_found` |
| SC-08-bad-namekind | **PASS** | `nameKind:"physical"` → `invalid_arguments`，零上游 |
| SC-08-conflict | **PASS** | `sourceName`/`table` 冲突 → `invalid_arguments`，零上游 |
| SC-07-lucy-query | **PASS** | `lucy_query` 聚合 `total_sales` 200 且非错误（1.1s） |

## 3. 回归与缺口

- 定向单测：`req0282-read-source-resolution.test.ts` 17/17；`query-guardrails`／`ambiguous-source-hint`／`ambiguity-catalog-share`／`mcp-proxy-smoke` 80/80；全量 server 套件 7361 通过（2 个既有 flaky 单独复跑通过）。
- `tsc --noEmit` exit 0；spec lint／skip-ledger／server-sync-io 门禁 PASS。
- **SC-09**：`REQ-0278` 后已合入 `main`；KTX 臂另见 [2026-12-17-req0282-sc09-ktx](../2026-12-17-req0282-sc09-ktx/report.md)（10/10 PASS）。Hive 出口、隐藏列/样本快照与并发注入仍未覆盖，按 Spec §3.4.3 本条只能登记 `S4.1`（该判断已作废，不得当作现值；见 §1 2026-12-18 注）。
- 未评 WebUI（本条纯 MCP 面）；`MIP` 按核心链路调整在定向单测与纯 MCP 对照中记录，未做万表档。

## 4. 受影响场景 MIP 对照（`mip: local`）

同一隔离栈、同一 `demo_agent` 身份、同一 `superstore_orders` 数据（`lean` 档），逐请求记录真实纯 MCP 端到端耗时（`fetch` 起止 incl. proxy 解析／鉴权／KTX／Hive 返回）：

| 场景 | 输入写法 | 结果 | 候选耗时 | 对照（语义名基线） | 调用次数 |
|---|---|---|---|---|---|
| 基线 | `sourceName: "superstore_orders"` | 200 非错误 | 50 ms | — | 1 |
| 物理表名 | `sourceName: "dataforai.superstore_orders"` | 200 非错误 | 40 ms | −10 ms | 1 |
| `conn.source` | `sourceName: "demo-mysql.superstore_orders"` | 200 非错误 | 38 ms | −12 ms | 1 |
| `nameKind:"source"` | 语义名＋钉选 | 200 非错误 | 40 ms | −10 ms | 1 |
| `nameKind:"table"` | 物理名＋钉选 | 200 非错误 | 38 ms | −12 ms | 1 |
| 未知名 | `dataforai.not_published` | `source_not_found` | 20 ms | — | 0 上游 |
| Schema 不匹配 | `schema:"ops"` | `source_not_found` | 21 ms | — | 0 上游 |
| 非法 `nameKind` | `nameKind:"physical"` | `invalid_arguments` | 12 ms | — | 0 上游 |
| 别名冲突 | `sourceName`／`table` 冲突 | `invalid_arguments` | 14 ms | — | 0 上游 |
| `lucy_query` 回归 | 聚合 `total_sales` | 200 非错误 | 1057 ms | 历史 demo 同源聚合量级 | 1 |

结论：五种合法写法耗时同量级（38–50 ms，差异在噪声内），拒绝路径均零上游执行；未观察到共享缓存失效或跨请求放大，故维持 `mip: local`，未升级全量 MIP 场景集。

| MCP 计时 | 合法请求（语义名基线 vs 物理名／`conn.source`／`nameKind`） | 50 ms | 38–50 ms |
| MCP 计时 | 拒绝请求（未知名／Schema 不匹配／非法参数） | 50 ms | 12–21 ms |
