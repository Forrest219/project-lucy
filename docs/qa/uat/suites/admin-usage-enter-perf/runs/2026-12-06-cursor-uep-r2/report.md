# UAT-SUITE-ADMIN-USAGE-ENTER-PERF 跑次 2026-12-06-cursor-uep-r2

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0159 使用概况进入性能 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Composer（S-scale Phase 1） |
| Suite | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` |
| 环境 | Docker demo **规模档**（`uat:scale-baseline` PASS；配置 Agent **565**；30d 活跃 Agent **555**）；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881/mcp`；容器 `compose-lucy-1`／`compose-demo-db-1`；镜像 digest **D** `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（`project-lucy:demo`）；gitSha 参考 `3c3afc45`（工作树可能 dirty，本跑次以镜像 id 为准）；账号自本机凭据文件读入（不复述）；真实前台 Chromium／Playwright **1920×1080**；浏览器与接口耗时分列；primaryReady 按 suite **v0.3** |
| 结果 | **PASS**（UEP-01…10 全绿；重点 **UEP-05** 冷 miss 网络 p50=**1506**ms≤2500、浏览器 p50=**1427**ms≤3000，n=5） |

## 总判

| 判定 | 说明 |
|---|---|
| **PASS** | 规模档达标；双 Tab 联合取证；冷 miss n=5 均在预算内；暖 SPA／投影／换窗／loading／health／无参全量／MCP 均有证据。≠ 功能合同收口；≠ 可上线；开发台仍 S4，本跑次只更新测试台。 |

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 1427 ms | 1506 ms |

> 上表取自本跑次 UEP-05 冷 miss（n=5，真实前台 Chromium／Playwright 1920×1080）中位数：browser `primaryReady` p50=1427 ms（范围 1329–1557 ms），`networkSettle` p50=1506 ms（范围 1410–1649 ms）。

相对 [20261202-uep-r1](../20261202-uep-r1/report.md)（网络 p50=4196／浏览器 p50=3526 **FAIL**）：本 digest 下冷路径已进入预算。

## 用例结果

| 用例 | 判定 | 证据摘要 |
|---|---|---|
| UEP-01 | PASS | Playwright：数据访问 primaryReady；`browserMs=52`；`uep01-access-ready.png` |
| UEP-02 | PASS | **SPA 侧栏点击**（`nav-link-admin-agents`→`nav-link-admin-governance`）：governance 三接口 **0**；`browserMs=22`≤300；`uep02-network.json`／`uep02-warm.png` |
| UEP-03 | PASS | agents `limit=10&projection=rank`：n=10、1440B；全量 565／226948B；体积 ↓**99.4%**；无 p95／topDenied 字段 |
| UEP-04 | PASS | 硬进 `?view=interface`：ui-usage **57ms**≤200；governance 三接口 **0**；`uep04-network.json`／`uep04-interface.png` |
| UEP-05 | **PASS** | n=5 冷 miss（1×`docker compose restart lucy` + 4×TTL>60s）：network p50=**1506**／browser p50=**1427**；样本见 `observations.jsonl`／`uep05-cold-*.png` |
| UEP-06 | PASS | 切界面使用仅 `ui-usage/overview`；切回数据访问无 ui-usage；`uep06-network.json` |
| UEP-07 | PASS | 7d→24h 见 `hours=24` 三请求；60s 内回 7d **0** 请求；`uep07-network.json` |
| UEP-08 | PASS | TTL miss 后并发 5 组三接口（墙钟 ≈1234–1237ms）；health×3=200、容器 healthy |
| UEP-09 | PASS | 慢网下 unknown 阶段有 loading、无 cards／无「暂无调用」假空态；`uep09-loading.png`／`observations-part2.jsonl` |
| UEP-10 | PASS | 无参 agents **565** 行；MCP `lucy_query` `sum(superstore_orders.sales)=1459476.0953`；导航两 Tab 可切换（part2 已覆盖） |

## UEP-05 冷样本（ms）

| # | 手段 | networkSettle | browser primaryReady | overview／agents／tokens 分列（自导航起） |
|---|---|---|---|---|
| 1 | restart | 1646 | 1553 | 1645／1645／1646 |
| 2 | TTL>60s | 1506 | 1427 | 1505／1506／1506 |
| 3 | TTL>60s | 1412 | 1329 | 1412／1412／1412 |
| 4 | TTL>60s | 1410 | 1334 | 1410／1410／1410 |
| 5 | TTL>60s | 1649 | 1557 | 1649／1648／1649 |
| **p50** | | **1506** | **1427** | — |

预算：网络 p50≤2500；浏览器 p50≤3000。**通过**。

## 产物

- `driver.mjs`／`driver-part2.mjs`／`driver.log`／`driver-part2.log`
- `observations.jsonl`／`observations-part2.jsonl`／`summary.json`／`env-meta.txt`／`image-digest.txt`
- Network：`uep02-network.json`／`uep04-network.json`／`uep06-network.json`／`uep07-network.json`
- MCP：`uep10-mcp.json`
- 截图：`uep01-access-ready.png`、`uep02-warm.png`、`uep04-interface.png`、`uep05-cold-1..5.png`、`uep09-loading.png`

## 备注

- part1 `driver.mjs` 在 UEP-05／UEP-03 成功后，于 UEP-09 CDP 节流导航竞态中断（`net::ERR_ABORTED`）；**UEP-01／02／04／06／07／08／09** 由 `driver-part2.mjs` 完整复跑通过。UEP-05 证据仅以 part1 `observations.jsonl` 为准。
- 未改产品运行代码；未 buildx／demo:upgrade／第二套 scale ensure；未开 Lane U／sqlite／0143iso；未提交 git。
