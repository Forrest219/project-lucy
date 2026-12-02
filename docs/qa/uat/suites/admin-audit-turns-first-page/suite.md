# UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE 访问日志问询列表第一页打开

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE |
| 文档类型 | Test Report |
| 版本 | v1.0（定稿，2026-12-01 委托人明示确权） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` |
| 总账 | REQ-0153 |
| 关联 | [Spec](../../../../specs/lucy-20261201-admin-audit-turns-first-page-spec.md) · [Plan](../../../../plans/lucy-20261201-admin-audit-turns-first-page-plan.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且默认 7 天窗口内 `inferred_turns ≥ 10_000`。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。AAT-08 含一次已授权 MCP 问数。AAT-02 取证：服务端以 `LUCY_AUDIT_LIST_PROBE_HEADERS=1` 启动时，列表响应携带 `X-Lucy-Audit-Enriched-Turns`（本次请求的事实 enrich 集合大小，须 ≤ 页大小）；UAT 脚本不得 import 服务端内存变量。lean／改默认 24h 才达标 → 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。最近跑次 [2026-12-02-cursor-aat-r13](runs/2026-12-02-cursor-aat-r13.md) |
| 结果 | **PASS**（2026-12-02 aat-r13；AAT-01–08 全绿。≠ 功能合同收口；≠ 可上线） |

## 判定

- 第一页响应或画面出现第 51 行问询，失败。
- 只验接口行数、不在前台确认表格／侧栏，不得通过。
- 规模档不足 1 万 7 天 inferred，或靠改成 24h 才进预算 → BLOCKED／失败（不得 PASS）。
- 能证明列表路径仍对 ≥10_000 问询做与本页同级 enrich → 失败（SC-02）。
- 深链 meta 必须等列表成功才出现 → 失败（SC-05）。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| AAT-01 | SC-01 | 规模档默认 7d：turns 第一页 ≤50 行；API p50≤800ms（≥5 次）；浏览器进页至表可见 p50≤1500ms；两种耗时分列 |
| AAT-02 | SC-02 | 探针／日志／单测证明本页 enrich 集合大小 ≤50（或同阶），未对 ≥10_000 问询做同级 enrich |
| AAT-03 | SC-03 | 搜索／key 命中默认序第 51 条之后的问询，并能打开详情侧栏 |
| AAT-04 | SC-04 | 响应 `total`／`kindCounts` 为筛选后全集口径，且第一页仍满足 AAT-01 预算 |
| AAT-05 | SC-05 | 深链 `?turnId=`：meta 卡 wall p50≤500ms；允许列表仍 loading |
| AAT-06 | SC-06 | 列表就绪后点行：meta wall p50≤200ms |
| AAT-07 | SC-07 | 跑次 URL／截图证明未改默认 7d 预设（或无 range 时行为为 7d） |
| AAT-08 | SC-08 | 一次已授权问数成功；筛选／翻页／导出入口仍可用 |

## 跑次

| 跑次 | 结果 | 说明 |
|---|---|---|
| [2026-12-02-cursor-aat-r13](runs/2026-12-02-cursor-aat-r13.md) | **PASS** | 规模档；Docker 重建后复验；真实前台 Chrome；AAT-01–08 全绿。登记≠功能合同收口。 |
| [2026-12-01-cursor-aat-r10](runs/2026-12-01-cursor-aat-r10.md) | **PASS** | 规模档；真实前台 Chrome；AAT-01–08 全绿。登记≠功能合同收口。 |
