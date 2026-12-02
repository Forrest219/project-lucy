# UAT-SUITE-ADMIN-USAGE-ENTER-PERF 跑次 20261202-uep-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0159 使用概况进入性能 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` |
| 环境 | Docker demo 规模档（`uat:scale-baseline` PASS；配置 Agent **509**）；WebUI `http://127.0.0.1:55176`；账号 `xingchen`；真实前台 Chrome／Playwright 1920×1080 |
| 结果 | **FAIL**（阻塞：UEP-05／SC-05 冷 miss 超预算） |

## 总判

| 判定 | 说明 |
|---|---|
| **FAIL** | UEP-05 服务端缓存未命中：三接口墙钟 **p50=4196 ms＞2500**；浏览器 primaryReady **p50=3526 ms＞3000**（n=5）。不得主张套件 PASS。 |

暖路径、投影、Tab 隔离、换窗、诚实 loading、health、无参全量、MCP 问数均有证据通过；冷路径仍被 **overview 聚合**拖住（分列 miss：overview≈2.42s、agents-rank≈0.73s、tokens≈0.52s），并行墙钟在负载下进一步恶化。

## 用例结果

| 用例 | 判定 | 证据摘要 |
|---|---|---|
| UEP-01 | PASS | Playwright：数据访问 primaryReady 可复现；Cursor 浏览器 SPA 进页 ready（`stats=刚刚`）截图 |
| UEP-02 | PASS | **SPA 侧栏点击**回 `/admin/usage`：governance 三接口 **0 请求**；browserMs=65≤300；`uep02-network.json` |
| UEP-03 | PASS | agents `limit=10&projection=rank`：n=10、1424B；全量 509／204410B；体积 ↓**99.3%**；无 p95／topDenied 字段 |
| UEP-04 | PASS | 硬进 `?view=interface`：ui-usage **53ms**；governance 三接口 **0**；`uep04-network.json` |
| UEP-05 | **FAIL** | n=5 冷 miss（1×重启 + 4×TTL>60s）：network p50=**4196**／browser p50=**3526**；样本见 `observations.jsonl`／`uep05-cold-*.png` |
| UEP-06 | PASS | 切界面使用仅 `ui-usage/overview`；切回数据访问无 ui-usage；`uep06-network.json` |
| UEP-07 | PASS | 7d→24h 见 `hours=24` 三请求；60s 内回 7d **0** 请求；`uep07-network.json` |
| UEP-08 | PASS | TTL miss 后并发 5 组三接口；health×3=200、容器 healthy；同键构建≤1 另有单测 `governance-agents-rank-projection` |
| UEP-09 | PASS | 慢网下 unknown 阶段见 `governance-stats-loading`；无 cards／无「暂无调用」假空态；`observations-part2.jsonl` |
| UEP-10 | PASS | 无参 agents **509** 行；MCP `lucy_query` sum(superstore_orders.sales)=1459476.0953 成功；导航两 Tab 可切换（浏览器截图） |

## 冷路径分列（诊断，非放宽）

TTL 过期后串行 miss（curl）：

| 接口 | time_total | bytes |
|---|---|---|
| overview?hours=168 | **2.42 s** | 5226 |
| agents?limit=10&projection=rank | 0.73 s | 1424 |
| tokens?hours=168 | 0.52 s | 5198 |

结论：agents 投影已明显快于历史全量；**overview 仍是冷预算主矛盾**。按 Plan 步骤 4：**禁止放宽 SC-05**，须继续优化 overview（及必要时 tokens）后再重跑 UEP-05。

## 产物

- `driver.mjs`／`driver-part2.mjs`／`driver.log`／`driver-part2.log`
- `observations.jsonl`／`observations-part2.jsonl`
- `uep02-network.json`／`uep04-network.json`／`uep06-network.json`／`uep07-network.json`
- 截图：`uep01-access-ready.png`、`uep04-interface.png`、`uep05-cold-*.png`、`uep09-loading.png`、`uep02-warm.png`

## 下一步

1. 授权开发续作：收紧 overview 冷路径（多路 SQLite／daily-question-kpi）至三接口并行墙钟稳定 ≤2.5s。
2. 重跑 UEP-05 n≥5；全绿前套件保持 **FAIL**。
