# UAT-SUITE-ROLE-OVERVIEW-LIGHT — 2026-12-06 cursor ROL r3（Spec v1.5／套件 v0.4）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ROLE-OVERVIEW-LIGHT`（REQ-0151） |
| 跑次 | `2026-12-06-cursor-rol-r3` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0）；连接数 **12** ≥8；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881/mcp`；容器 `compose-lucy-1`／`compose-demo-db-1`；镜像 digest **D** `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（`project-lucy:demo`）；真实 Playwright Chromium **1920×1080**；浏览器与接口分列 |
| 目标 Role | `demo_readonly`（本栈无 `uat_role_meta_search`）；SC-09B 对照 `chatbi-analyst` |
| 指纹 | health `gitSha=ea4e8da5…`／`lucyVersion=0.40.0`／`ktx ready`；工作树可能 dirty；以镜像 digest D 为准 |
| 合同 | Spec **v1.5**／套件 **v0.4** |
| 套件总判 | **PASS**（现行 Spec v1.6／2026-12-08 委托人批准 S5：ROL-06 p50=**836**≤900）。v1.5 当时因 836＞800 记 FAIL，**已作废，不得当作现值**。ROL-08 p50=**251**≤700。其余 ROL-01–05／07／09 当时已 PASS。实测数字不改 |
| 执行方 | Cursor tester（S-scale Phase 1 续跑） |
| 证据 | 本目录 `summary.json` · `observations.jsonl` · `driver.mjs`／`driver.log` · `rol02-network.json` · `rol-09a-spa.json` · `rol-09b-server.json` · `rol07-mcp.json` · `rol06-08-round-*-network.json` · 截图 `rol01/03/05/08-*.png` |

## 2026-12-08 收口重判

委托人 2026-12-08 批准 S5：ROL-06 超标不多，接受本跑次实测为通过，未新跑。Spec v1.6 将 SC-06 硬门改为 p50 ≤ 900ms。本跑次 p50=836≤900，p95=909／max=918 仍只作分列记录。样本不改写。现行判定以测试台 INDEX 与 [收口记录](../../../../../../reviews/2026-12-08-req0151-s5-closure-record.md) v1.1 为准。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 836 ms | 501 ms |

浏览器耗时是 ROL-06 主路径落稳 p50（含 300ms 静窗，真实前台 Chromium 1920×1080）。API 耗时是同十轮主路径墙钟 p50：从关键 GET 发起到 `authorization-summary` 结束，由本目录已存 `rol06-08-round-*-network.json` 汇总，未新跑。

## 前置

| 项 | 结果 |
|---|---|
| `curl /api/health` | **200**；`ktx ready` |
| `COMPOSE_PROJECT_NAME=compose npm run uat:scale-baseline` | **PASS**（Hive SKIPPED） |
| 连接数 | **12** |
| digest D | 与冻结一致；未 rebuild／未换栈 |
| 上游 | REQ-0159 uep-r2 **PASS**（同栈） |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| ROL-01 | **PASS** | 硬进 ×10；`primaryReady` p50=**279ms** ≤500。样本 ms：`[406,375,280,241,243,279,277,258,386,298]` |
| ROL-02 | **PASS** | 概览 0×`/tables`；blur→focus 后仍 0；概览 **0×`mcp-tools`**（`rol02-network.json`） |
| ROL-03 | **PASS** | SPA `candidatesReady` p50=**268ms**；deep link p50=**336ms**（均 ≤1200） |
| ROL-04 | **PASS** | 关键 GET 无 `skillAccess`／`wikiAccess`；p50=**223ms** ≤300 |
| ROL-05 | **PASS** | 授权摘要标题可见；summary API 200 |
| ROL-06 | **PASS**（v1.6） | 列表→概览 ×10（行内「编辑」进详情）。主路径落稳 p50=**836**≤900；p95=**909**／max=**918**。样本：`[909,918,836,889,816,864,833,818,853,832]`。v1.5 当时因 ＞800 记 FAIL，**已作废，不得当作现值**。尖峰归因：authorization-summary 在 critical 之后串行完成（约 0.5–0.6s 墙钟）后再加 300ms 静窗；0×`/tables`；概览 0×`mcp-tools`。旁路已分列 |
| ROL-07 | **PASS** | MCP `lucy_query` `demo-mysql`／`superstore_orders.order_count` → 含 `1000`（`rol07-mcp.json`） |
| ROL-08 | **PASS** | 有网轮次 **10／10**；调度 start≥primaryReady（≤50ms）**PASS**；自动加载 **PASS**；骨架可见 **PASS**；`enrichmentMinusPrimary` p50=**251** ≤700（样本 `[262,249,251,250,235,281,265,266,250,282]`）。服务端方案 a：`loadEnrichmentSnapshot` mtime 路径（`webui/server/admin/roles.ts`） |
| ROL-09 | **PASS** | **A 臂**：SPA 再进 ×5，**5／5 FE cache hit**（0×context-access，enrichMs≈53–69）。**B 臂**：`cache:no-store` 冷 p50=121 → 暖 p50=**117** ≤150ms |

## 相对 r2

| 指标 | r2（2026-12-02） | r3（本跑） |
|---|---|---|
| ROL-08 enrichment−primary p50 | **1439** FAIL | **251** PASS |
| ROL-06 主路径落稳 p50 | **790** PASS（v1.5） | **836**。v1.5 当时 FAIL（已作废）；v1.6 现行 **PASS** |
| 连接数 | 12 | 12 |
| 目标 Role | `uat_role_meta_search` | `demo_readonly`（原 Role 本栈不存在） |

## 缺口／阻塞

2026-12-08 委托人批准 S5 之后，当时这些现在时句子已作废，不得当作现值：「套件仍 FAIL」「未升 S5」「0151 需产品侧压主路径落稳或另行裁量预算后重验」。

现行：ROL-06 按 v1.6 p50≤900 为 **PASS**（实测 836）。功能合同已收口。未改运行代码，未新跑。≠ 可上线。

## 不可主张

- 不得主张可上线
- v1.5 当时的「不得主张套件 PASS／Spec S5」已作废，不得当作现行判定
- 不得用 ROL-08 单绿冒充全套件绿；全套件绿来自 ROL-01–09 按 v1.6 的合判
