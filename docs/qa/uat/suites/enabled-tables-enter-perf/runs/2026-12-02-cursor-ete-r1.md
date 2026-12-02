# UAT-SUITE-ENABLED-TABLES-ENTER-PERF — 2026-12-02 cursor ete-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ENABLED-TABLES-ENTER-PERF 跑次 ete-r1 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF`（REQ-0158） |
| 跑次 | `2026-12-02-cursor-ete-r1` |
| 环境 | 本机 Docker demo **scale**（`uat:scale-baseline` 退出 0；连接 **12**≥8）。WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`。真实前台 Chrome 1920×1080（Playwright `headless:false` `channel:chrome`） |
| 指纹 | 容器 `gitSha=367827b86aa8…` `gitDirty=true` `lucyVersion=0.35.0`；`/api/health` ok（status degraded，既有 UAT Agent 策略态，非本条阻塞） |
| 强制 miss | **digest_mtime_touch**：`touch /data/lucy/semantic-layer/<conn>/_schema/*.yaml`（authoring 可写路径；Spec 口径 2） |
| 套件总判 | **FAIL**（ETE-05 冷启动网络／浏览器 p50 超 SC-05；安静复测仍超。其余 ETE-01～04／06～08 **PASS**）。≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | [20261202-ete-r1/](./20261202-ete-r1/)（`driver.mjs`／`driver-followup.mjs`／`observations*.jsonl`／截图／`ete-03-docker-logs.txt`／`ete-08-mcp-query.json`／`report.json`） |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| ETE-01 | **PASS** | SPA 离开「系统概览」再进「启用表范围」×6；至 primaryReady（`pl-whitelist-filter-area` 可见且无 `whitelist-tables-loading-*`）wall **p50=104ms**（55–115）。截图 `ete-01-warm-*.png` |
| ETE-02 | **PASS** | **与 ETE-01 同窗**。路径 B：6／6 次暖进入 **0 条** `/api/connections/*/tables`（`ete-02-network-evidence.json`） |
| ETE-03 | **PASS** | digest miss 后并发 5× `GET .../demo-mysql/tables`：皆 200；容器日志 **diskScans=1**（`cacheHit:false,coalesced:false`）＋ **cacheHit:true×4**；health×3=200；Health=healthy；StartedAt 未变。见 `ete-03-docker-logs.txt` |
| ETE-04 | **PASS** | miss／hit 键集合一致（tables=5）；PUT enabled-tables 200 后 GET 键仍一致（写旁路无脏读）。`ete-04-docker-logs.txt` |
| ETE-05 | **FAIL** | 强制 miss＋硬导航×5。首轮网络落定 p50 **2295ms**＞2000；浏览器 primaryReady p50 **2352ms**≤2500。**安静复测**（权威）：网络 p50 **4467ms**／浏览器 p50 **4498ms**，均超预算。见 `ete-05-quiet.json`／`ete-05-quiet-*.png`／`ete-05-cold-*.png` |
| ETE-06 | **PASS** | Playwright 将 `demo-mysql/tables` 置 500：出现 `whitelist-tables-error-demo-mysql`（「表清单读取失败，请重试」）；该连接无 `whitelist-missing-manifest-title-*`；筛选区仍可见。`ete-06-honesty.png` |
| ETE-07 | **PASS** | 连接筛选→`demo-mysql`：仅 1 个该连接 group、otherGroups=0；改回全部→82 groups。`ete-07-filter-*.png` |
| ETE-08 | **PASS** | 浏览器导航入口可达（`ete-08-nav.png`）；MCP `lucy_query` `superstore_orders.total_sales`→`1459476.0953`（`ete-08-mcp-query.json`；cutoff `not_checked` 已披露） |

## 计时分列（摘要）

| 面 | 指标 | 值 |
|---|---|---|
| 浏览器暖进入（ETE-01） | wall→primaryReady p50 | 104ms |
| 暖网络（ETE-02 B） | `/tables` 请求数／进入 | 0（×6） |
| 冷网络（ETE-05 quiet） | 全部 `/tables` 落定 p50 | **4467ms**（预算 ≤2000） |
| 冷浏览器（ETE-05 quiet） | primaryReady p50 | **4498ms**（预算 ≤2500） |
| 并发单飞（ETE-03） | diskScans | 1 |

## 不可主张

- 不得主张整套 **PASS** 或 SC-05 达标
- 不得把暖进入（ETE-01∧ETE-02）成功写成冷启动已优化达标
- ≠ Spec 功能合同收口；≠ 可上线
