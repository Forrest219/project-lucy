# 2026-12-08 — 高压稳定性加固验收（B3 快赢 `0dd5bb6a`）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 高压稳定性加固 UAT 跑次报告（B3 快赢候选 `0dd5bb6a`） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | Spec v0.3；快赢计划 [`evidence/20261208-1213-req0213-quickwin-s5-plan.md`](evidence/20261208-1213-req0213-quickwin-s5-plan.md)；B1 [`../2026-12-07-f83fa719-b1/report.md`](../2026-12-07-f83fa719-b1/report.md)；B2 [`../2026-12-07-621fa6aa-b2/report.md`](../2026-12-07-621fa6aa-b2/report.md)；本目录 `evidence/` |
| 适用范围 | `REQ-0213` 快赢收口取证（B3 + B4 数据门控双不开工 + HPH-08 FINDINGS）；≠ 可上线；≠ 合入主干 |
| 输出位置 | `docs/qa/uat/suites/high-pressure-hardening/runs/2026-12-08-0dd5bb6a-b3-qw/report.md` |
| Suite / REQ | `UAT-SUITE-HIGH-PRESSURE-HARDENING` / **REQ-0213** |
| 候选构建 | `gitSha=0dd5bb6a40e4f85461051a815c9b12dbb99ab4be`（`gitDirty=false`，分支 `feat/hph-b3-int`）｜`imageId=sha256:09937de476ca9f4472d39c0e3b3ef71001ee8ab2364bd87c89db6dfae32f7650`（`project-lucy:hph-b3-0dd5bb6a`） |
| 隔离栈 | Compose `lucy-hph-b1`；WebUI `http://127.0.0.1:55195`；MCP `http://127.0.0.1:57895/mcp`；`split + WAL`；默认 `2C/4Gi`（HWS-04 阶梯临时 `4C/4Gi`） |
| 口径裁定 | 委托人快赢路径 + 叉口 **A**（`upstreamDegraded` 不挡阶梯）；HPH-08／哨兵强杀豁免见 Findings |
| 总判定 | **PASS WITH FINDINGS**。必做臂均有判定；B4 双「不开工，附数据」。≠ 可上线 |
| 台账提交 | `lucy-v0.40` @ `a294dfc2`（`docs(REQ-0213): close high-pressure hardening to S5 via quick-win UAT`）；收口见 [reviews](../../../../../../reviews/2026-12-08-req0213-s5-closure-record.md) |

## 1. 分项矩阵

| 项 | 批次 | 判定 | 证据要点 |
|---|---|---|---|
| `HPH-R0`／`HPH-01`～`04`／`11`／`12` | B1 | **PASS**（引用） | [`f83fa719-b1`](../2026-12-07-f83fa719-b1/report.md) 8/8 |
| `HPH-07`／`HWS-01`／`HWS-02` | B2 | **PASS**（引用） | [`621fa6aa-b2`](../2026-12-07-621fa6aa-b2/report.md) |
| `HPH-08`／`HWS-06` | B2 | **PASS WITH FINDINGS** | 运行时主路径过线；脚本因历史 `RestartCount`／卷外 token 401 误 FAIL（委托人快赢批准不重做 10k 冷启） |
| `HPH-09` | B3 | **PASS** | 暖预览 P95 655 ms（≤1.5 s）；`eventLoop.p99` 最高 225.8 ms；[`hph09-measure-r2.json`](evidence/hph09-measure-r2.json) |
| Tier1 `HWS-01/02/03` | B3 数据闸 | **PASS** | [`tier1-summary.json`](evidence/tier1-summary.json) |
| `HPH-06`／`HWS-04` | B3 | **PASS WITH FINDINGS** | fork A：`highestPassingStep=C20`，`retentionPct=102.98`，`dataPlane5xx=0`，单 Token 30/30；[`hws04-hph06-4c4g-a6.json`](evidence/hws04-hph06-4c4g-a6.json)；DIAG [`DIAG-C20.md`](evidence/DIAG-C20.md) |
| `HWS-05` 冷突发 | Tier2 | **PASS WITH FINDINGS** | 20/20 正确、5xx=0、哨兵 PASS；`catalogBuilds=10≠1`（无 single-flight）→ FINDING；[`hws05-a1.json`](evidence/hws05-a1.json) |
| `HWS-05` 页面臂 | Tier2 | **PASS WITH FINDINGS** | pages 档两页 200 有数据、无 5xx；p99 84.7 ms；`maxMs≈2496` 致哨兵 `event_loop_max` FAIL → FINDING；[`hws05-pages-a1.json`](evidence/hws05-pages-a1.json) |
| `HPH-05`／T9 | B4 | **不开工，附数据** | pages 窗 `eventLoop.p99Ms=84.7≤250` |
| `HPH-10`／T10 | B4 | **不开工，附数据** | B2/B3 `HWS-02` PASS，无排队超时开工判据 |

## 2. Findings（不改判必做失败）

1. **跨 Token 上游 `ECONNRESET`／`KTX upstream unavailable`**：fork A 记 `upstreamDegraded`；无全局 query 上限（SC-06 残余缺口）。
2. **HWS-04 最高达标档 C20**（C35 因非 degraded wrong 未过）；C35 窗 RSS REPLACE（656≥640）与故障窗 p99 记 FINDING；故障窗强杀引起的 sentinel 违规豁免。
3. **目录共建无 single-flight**（`catalog-cache.ts`）：`catalogBuilds=10`；归 `REQ-0173` 类缺口，本快赢不改产品。
4. **`/admin/audit` 冷读阻塞事件循环 ~2.5 s**（`event_loop_max`）；同类历史见 2026-11-13 错题；T9 判据（p99>250）未触发。
5. **HPH-08／HWS-06 脚本误判**（B2 报告已述）。
6. **多 SHA 拼图**：B1=`f83fa719`，B2=`621fa6aa`，B3=`0dd5bb6a`；未合入 `lucy-v0.40`。

## 3. C3 数据门控

| 门控 | 判据 | 数据 | 结论 |
|---|---|---|---|
| T9（SC-05） | HWS-05 后 `eventLoop.p99Ms`>250 才开工 | pages 臂 max p99 **84.7 ms** | **不开工** |
| T10（SC-10） | HWS-02 仍排队超时 + 真夹具 | HWS-02 PASS（B2/B3） | **不开工** |

## 4. WebUI 计时（pages 臂，真实 Chrome）

| 页 | 文档 | 浏览器端 | API 最慢 | 5xx |
|---|---|---:|---:|---|
| `/admin/usage` | 200 | 1282 ms | `governance/agents` 285 ms | 0 |
| `/admin/audit` | 200 | 4065 ms | `audit/turns` 2496 ms | 0 |

截图：[`evidence/pages-a1-browser/`](evidence/pages-a1-browser/)。
