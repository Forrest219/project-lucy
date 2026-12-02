# UAT-SUITE-ROLE-OVERVIEW-LIGHT — 2026-12-02 cursor ROL r2（Spec v1.5／套件 v0.4）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ROLE-OVERVIEW-LIGHT`（REQ-0151） |
| 跑次 | `2026-12-02-cursor-rol-r2` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline:ensure` 退出 0）；连接数 **12** ≥8；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`；真实 Playwright Chromium **1920×1080**（浏览器臂，非仅接口） |
| 目标 Role | `uat_role_meta_search`；SC-09B 对照 Role 由列表选取非本 Role |
| 指纹 | `gitSha=instanceGitSha=367827b86aa8b39adcf6c6629e4204f99371879c`；`gitDirty=true`；`lucyVersion=0.35.0` |
| 合同 | Spec **v1.5**／套件 **v0.4** |
| 套件总判 | **FAIL**（**ROL-08** `enrichmentReady−primaryReady` p50=**1439ms** ＞700）。其余 ROL-01–07／09 **PASS**。≠ Spec S5；≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据 | `inbox/uat-rol-0151/browser-results-v15.json` · `rol-09a-spa.json` · `browser-uat-v15.log` |

## 前置

| 项 | 结果 |
|---|---|
| `uat:scale-baseline:ensure` | **PASS**（Hive SKIPPED） |
| 连接数 | **12** |
| Docker | 重建后曾短暂 `SERVICE_DRAINING`／restart；取证在 **healthy＋ktx ready** 稳定窗执行 |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| ROL-01 | **PASS** | 硬进 ×10；`primaryReady` p50=**322ms** ≤500。样本 ms：`[330,1688,297,715,322,307,276,366,312,417]` |
| ROL-02 | **PASS** | 概览 0×`/tables`；focus 后仍 0；概览 **0×`mcp-tools`** |
| ROL-03 | **PASS** | SPA `candidatesReady` p50=**208ms**；deep link p50=**699ms**（均 ≤1200） |
| ROL-04 | **PASS** | 关键 GET 无 skill／wiki 字段；`context-access` 分离；关键 GET p50=**234ms** ≤300 |
| ROL-05 | **PASS** | 授权摘要标题可见；summary API 200 |
| ROL-06 | **PASS** | **主路径落稳**（仅 critical GET＋authorization-summary）p50=**790ms** ≤800。**p95=12033／max=15012**（run9／10 尖峰：争用／冷路径，主路径集外 enrichment 迟到导致等待窗拉长——已分列，未计入 p50 口径外请求）。0×`/tables`；0×概览 `mcp-tools` |
| ROL-07 | **PASS** | MCP `lucy_query` `demo-mysql`／`superstore_orders.order_count` → `[[1000]]` |
| ROL-08 | **FAIL** | 调度：有网轮次 start≥primaryReady（≤50ms）**PASS**；自动加载 **PASS**；骨架可见 **PASS**；**就绪**有网轮次 `enrichmentMinusPrimary` p50=**1439** ＞700（样本 `[691,1439,3566,1462,1525,1413,1680,340]`）。服务端方案 a（mtime 快照）有代码／单测证据，但墙钟未达预算 |
| ROL-09 | **PASS** | **A 臂（SPA）**：列表↔概览点击 ×5，**5／5 FE cache hit**（0×context-access，enrichment 瞬时）。初跑误用 `page.goto` 清堆作废，以 `rol-09a-spa.json` 为准。**B 臂**：`cache:no-store` fetch 冷 p50=324 → 暖 p50=**160** ≤70%×冷 且近 150ms 门槛 |

## ROL-08 缺口

侧栏 enrichment 在主栏后调度与骨架已到位，但规模档下 `context-access` 首次／非缓存完成仍常 **1.4s+**（相对 primaryReady）。需继续压服务端快照命中率／首扫成本，或复核 700ms 预算是否与规模档 Wiki／Skill 水位匹配——**不得**在本跑次自行放宽。

## 不可主张

- 不得主张套件 **PASS**／Spec **S5**／功能合同收口／可上线
- 不得用 r1 旧合同或本跑 ROL-08 FAIL 冒充全绿
