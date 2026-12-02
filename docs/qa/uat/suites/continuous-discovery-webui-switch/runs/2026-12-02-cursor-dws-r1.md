# UAT-SUITE-DISCOVERY-WEBUI-SWITCH — 2026-12-02 cursor dws-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-DISCOVERY-WEBUI-SWITCH 跑次 dws-r1 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-DISCOVERY-WEBUI-SWITCH`（REQ-0167） |
| 跑次 | `2026-12-02-cursor-dws-r1` |
| 环境 | 本机 Docker demo **lean** 平滑 `demo:upgrade`（volume 保留；含既有规模水位残量）。WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`。鉴权 **required**。真实前台 Chrome 1920×1080（Playwright `headless:false` `channel:chrome`） |
| 目标连接 | `slow-mysql`／`slow_gauge`（合格 MySQL）；对照 `demo-mysql`；`lucy-ops`＝ops_evidence |
| 本跑次判定 | **PASS**（DWS-01～12） |
| 证据 | [20261202-dws-r1/](./20261202-dws-r1/)（`driver.mjs`／`driver-followup.mjs`／`observations.jsonl`／`verdicts.json`／截图） |

## 方法

1. `BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（preserve）。容器 `gitSha=3ddbb0ead87c…`；关键源码与 host 哈希一致。
2. Owner `xingchen`／operator `p184second`（本跑次临时重置密码，仅用于 DWS-03）。
3. 前台 Playwright 驱动主路径；API／日志补停扫与并发写入；MCP 用新签发的 `demo_agent` 短时 Token（报告不落明文）。

## 结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| DWS-01 | **PASS** | Owner 打开 `discovery-enable-slow-mysql` → PUT 200；GET `enabled=true`；开关 checked |
| DWS-02 | **PASS** | 开启态改 15 分钟 PUT；关闭态 interval disabled；force 改间隔 **0×新增 PUT** |
| DWS-03 | **PASS** | operator：开关 disabled；文案「仅所有者可调整持续感知配置」；0×PUT |
| DWS-04 | **PASS** | 注入 PUT 500；开关保持原 checked；Toast「UAT injected failure」 |
| DWS-05 | **PASS** | 关闭后 GET `enabled=false`；观察 **36361 ms**；配置保持关闭。进程内旧轮次一致性由落地单测覆盖 |
| DWS-06 | **PASS** | 并发 PUT A／B：A `intervalMs=900000`，B 保持 `enabled=false` |
| DWS-07 | **PASS** | 开启后行内可见「尚未感知／上次感知／感知失败」类文案之一 |
| DWS-08 | **PASS** | 连接概览可达；MCP `lucy_catalog` OK；`lucy_query` `superstore_orders.order_count=1000` |
| DWS-09 | **PASS** | `discovery-config-lucy-ops` 计数 **0** |
| DWS-10 | **PASS** | follow-up：`aria-label=更多 Schema 操作：slow_gauge` 可点；维护链接含 `connection=slow-mysql&schema=slow_gauge` |
| DWS-11 | **PASS** | 单卡仅 1 条 `discovery-config-slow-mysql` |
| DWS-12 | **PASS** | 按钮「1 张表」；展开 listReady **169 ms**；面板见 `gauge_fact`；计数来自 live-schemas |

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 169 ms | 110 ms |
| 连接概览就绪 | 前台 | 2679 ms | — |
| DWS-12 listReady（有表） | 前台 | 169 ms | 未分列（缓存命中可能） |
| DWS-05 停扫观察窗 | 前台+API | 36361 ms | GET enabled=false |

## 环境备注

- 打开连接概览时若并发连通测试过多，曾触发 Node OOM 重启；本跑次证据均取自 healthy 窗口。
- mcp-compat 门禁因 demo Token 缺失 exit 2，与本套件判定无关。

## 不可主张

- ≠ 功能合同收口；≠ 可上线
- 不替代 REQ-0166 性能门槛与 MySQL 通道隔离结论
