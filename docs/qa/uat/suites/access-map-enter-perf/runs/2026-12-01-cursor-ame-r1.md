# UAT-SUITE-ACCESS-MAP-ENTER-PERF — 2026-12-01 cursor ame-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ACCESS-MAP-ENTER-PERF 跑次 ame-r1 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-ACCESS-MAP-ENTER-PERF`（REQ-0154） |
| 跑次 | `2026-12-01-cursor-ame-r1` |
| 环境 | 本机 Docker demo **scale**（`uat:scale-baseline` 退出 0）。WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`。真实前台 Chrome 1920×1080（Playwright `headless:false` `channel:chrome`） |
| 指纹 | 容器 `gitSha=a5fe5230f459a88bb886b8c065dc89d36e22b41c` `gitDirty=true` `lucyVersion=0.35.0`；工作树 dirty |
| 套件总判 | **FAIL**（AME-05 冷启动 API／浏览器 p50 超 SC-05 预算；其余 AME-01/02/03/04/06/07/08 **PASS**）。≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | [20261201-ame-r1/](./20261201-ame-r1/)（`driver.mjs`／`driver-followup.mjs`／`observations.jsonl`／截图／`ame-03-docker-logs.txt`／`ame-08-mcp-query.json`） |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| AME-01 | **PASS** | SPA 离开「系统概览」再进「访问关系图」×6；至 `access-map-resident-line` wall **p50=40ms**（17/22/24/40/41/46）。截图 `ame-01-warm-*.png` |
| AME-02 | **PASS** | **路径 B**：暖进入窗口内 **0 条** `/api/admin/access-map`（observations `apiHits:0`×6）。**路径 A** 同窗暖 API wall p50≈**16ms**（14–46ms，n=7）≤300ms |
| AME-03 | **PASS** | TTL 后并发 5：皆 200；walls≈4142–4168ms；docker 日志 **1×** `coalesced:false buildDurationMs=3985` ＋ **4×** `coalesced:true`；health×3=200；容器 Health=healthy；`StartedAt` 未变（无重启）。见 `ame-03-docker-logs.txt` |
| AME-04 | **PASS** | miss／hit `meta.counts` 一致：agents=180 roles=70 connections=12 tables=552 edges=814 grantPaths=1553 accessPaths=7；浏览器 resident-line／图区可见（`ame-cold-first.png`） |
| AME-05 | **FAIL** | 强制 miss：API p50 **8134ms**（follow-up n=5：7477/8134/7759/15296/8476）＞6000；quiet 复测 p50 **7181ms** 仍＞6000。浏览器 primaryReady p50 **9025ms**（6392–9865）＞7000。见 `report-followup.json`／`ame-05-quiet-api.json`／`ame-05b-cold-*.png` |
| AME-06 | **PASS** | 默认成功 HTTP **无 `pathRefs` 键**；编码体积 **1090348 B ≈ 1.040MB** ＜1.10MB |
| AME-07 | **PASS** | 点「近 24 小时」→ 新请求 `/api/admin/access-map?window=24h`；窗口起止由 7d 变为约 24h；URL `?window=24h`。截图 `ame-07-retest.png`（首轮因 `placeholderData` 过早采样假阴，复测纠正） |
| AME-08 | **PASS** | MCP `lucy_query` `superstore_orders.total_sales` → `1459476.0953`（`ame-08-mcp-query.json`）。浏览器「对照访问日志」`access-map-audit-deeplink` → `/admin/audit?view=calls&hours=24&…`（`ame-08-audit.png`） |

## 计时分列（摘要）

| 面 | 指标 | 值 |
|---|---|---|
| 浏览器暖进入（AME-01） | wall→resident-line p50 | 40ms |
| 暖 API（AME-02 A） | GET access-map p50 | ≈16ms |
| 暖网络（AME-02 B） | access-map 请求数／进入 | 0 |
| 冷 API（AME-05） | miss wall p50 | 8134ms（quiet 7181ms） |
| 冷浏览器（AME-05） | primaryReady p50 | 9025ms |
| 载荷（AME-06） | bytes / pathRefs | 1.040MB / 无键 |

## 不可主张

- 不得主张整套 **PASS** 或 SC-05 达标
- 不得把暖进入成功写成冷启动已优化达标
- ≠ Spec 功能合同收口；≠ 可上线
