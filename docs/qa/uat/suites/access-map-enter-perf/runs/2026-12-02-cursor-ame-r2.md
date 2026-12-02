# UAT-SUITE-ACCESS-MAP-ENTER-PERF — 2026-12-02 cursor ame-r2

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ACCESS-MAP-ENTER-PERF 跑次 ame-r2 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-ACCESS-MAP-ENTER-PERF`（REQ-0154） |
| 跑次 | `2026-12-02-cursor-ame-r2` |
| 环境 | 本机 Docker demo **scale**（`uat:scale-baseline` 退出 0）。WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`。真实前台 Chrome 1920×1080（Playwright `headless:false` `channel:chrome`） |
| 指纹 | 容器 `gitSha=367827b86aa8b39adcf6c6629e4204f99371879c` `gitDirty=true` `lucyVersion=0.35.0`；工作树 dirty |
| 套件总判 | **PASS**（AME-01–08 全绿；真实前台 Chrome）。相对 [ame-r1](./2026-12-01-cursor-ame-r1.md) 冷启动已进预算。≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | [20261202-ame-r2/](./20261202-ame-r2/)（`driver.mjs`／`observations.jsonl`／`report.json`／截图／`ame-03-docker-logs.txt`／`ame-02-network-evidence.json`／`ame-08-mcp-query.json`） |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| AME-01 | **PASS** | SPA 离开再进 ×6；resident-line wall **p50=40ms**（39–49）。截图 `ame-01-warm-*.png` |
| AME-02 | **PASS** | **路径 B**：暖进入 **0** 条 `/api/admin/access-map`（`ame-02-network-evidence.json`）。**路径 A**：暖 API p50=**19ms** |
| AME-03 | **PASS** | TTL 后并发 5：皆 200；walls≈3365–3392ms（spread 27ms）；日志 coalesced×4；health×3=200；Health=healthy；StartedAt 未变 |
| AME-04 | **PASS** | miss／hit `meta.counts` 一致；resident-line／图区可见（`ame-cold-first.png`） |
| AME-05 | **PASS** | 强制 miss：API p50=**1485ms**（1281–3564）≤6000；浏览器 primaryReady p50=**1831ms**（1318–1891）≤7000。`ame-05-cold-*.png` |
| AME-06 | **PASS** | 无 `pathRefs` 键；**1104998 B ≈ 1.054MB** ＜1.10MB |
| AME-07 | **PASS** | 「近 24 小时」→ 新请求 `?window=24h`；窗口文案更新。`ame-07-filter.png` |
| AME-08 | **PASS** | MCP `total_sales=1459476.0953`；「对照访问日志」深链至 `/admin/audit?view=calls&hours=24&…`（`ame-08-audit.png`） |

## 计时分列（摘要）

| 面 | 指标 | 值 |
|---|---|---|
| 浏览器暖进入（AME-01） | wall→resident-line p50 | 40ms |
| 暖 API（AME-02 A） | GET access-map p50 | 19ms |
| 暖网络（AME-02 B） | access-map 请求／进入 | 0 |
| 冷 API（AME-05） | miss wall p50 | 1485ms |
| 冷浏览器（AME-05） | primaryReady p50 | 1831ms |
| 载荷（AME-06） | bytes / pathRefs | 1.054MB / 无键 |

## 相对 ame-r1

| 项 | ame-r1 | ame-r2 |
|---|---|---|
| 套件总判 | FAIL（AME-05） | **PASS** |
| 冷 API p50 | ≈8.1s | **1.5s** |
| 冷浏览器 p50 | ≈9.0s | **1.8s** |
| 暖进入 p50 | ≈40ms | 40ms |

## 不可主张

- ≠ Spec 功能合同收口（开发台状态另改）；≠ 可上线
- 不得把 lean／缩授权面结果回填为本跑次

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 1831 ms | 1485 ms |

AME-05 冷进入，取页面 primaryReady 与 API p50。
