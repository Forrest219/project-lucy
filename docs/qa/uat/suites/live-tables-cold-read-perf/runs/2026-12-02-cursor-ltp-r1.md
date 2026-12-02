# UAT-SUITE-LIVE-TABLES-COLD-READ-PERF — 2026-12-02 cursor ltp-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-LIVE-TABLES-COLD-READ-PERF 跑次 ltp-r1 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-LIVE-TABLES-COLD-READ-PERF`（REQ-0166） |
| 跑次 | `2026-12-02-cursor-ltp-r1` |
| 环境 | 同 [dws-r1](../../continuous-discovery-webui-switch/runs/2026-12-02-cursor-dws-r1.md)：Docker demo lean 平滑升级后；WebUI `:55176`；MCP `:57881`；真实前台 Chrome 1920×1080 |
| 目标连接 | `slow-mysql`／`slow_gauge`（metadata channel 可用的普通 MySQL）；并行对照 `demo-mysql`／`dataforai` |
| 本跑次判定 | **PASS**（LTP-01～08） |
| 证据 | [20261202-ltp-r1/](./20261202-ltp-r1/)＋共享 [dws-r1 observations](../../continuous-discovery-webui-switch/runs/20261202-dws-r1/) |

## 结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| LTP-01 | **PASS** | 感知成功后 `docker compose restart lucy` 清内存；API×5 全部 `servedFrom=snapshot`，p50 **22 ms**≤300；无 `readChannel`（未连库）。浏览器暖 listReady p50 **17 ms**≤500（后续命中 mem／RQ） |
| LTP-02 | **PASS** | `refresh=1` 后 API×5 全部 `memory_cache`，p50 **23 ms**≤300；前台展开 listReady p50 **37 ms** 且多次 **0×live-tables** |
| LTP-03 | **PASS** | 感知关闭；手动冷读×5 全部 `readChannel=metadata`；API p50 **837 ms**≤2000 |
| LTP-04 | **PASS** | 有缓存时 `refresh=1` → `servedFrom=live`，`readChannel=metadata`；表集合 `gauge_fact` |
| LTP-05 | **PASS** | 日志 `liveTablesChannel`：`metadata`×7；本窗 `ktx` automatic 0。automatic 隔离与满页守恒另有落地单测 |
| LTP-06 | **PASS** | 两连接并行 live miss；随后 health×3＝200 |
| LTP-07 | **PASS** | 前台注入 `CONNECTION_FAILED`；展开区文案「无法连接数据库」；「读取中...」结束（`ltp07.png`） |
| LTP-08 | **PASS** | 连接概览可达；MCP `lucy_query` `order_count=1000`（demo_agent 短时 Token，报告不落明文） |

### LTP-01 API 样本（清内存后）

| i | apiMs | servedFrom |
|---|---|---|
| 1 | 35 | snapshot |
| 2 | 26 | snapshot |
| 3 | 22 | snapshot |
| 4 | 22 | snapshot |
| 5 | 21 | snapshot |

### LTP-03 冷读样本

| i | apiMs | readChannel |
|---|---|---|
| 1 | 764 | metadata |
| 2 | 1775 | metadata |
| 3 | 1736 | metadata |
| 4 | 837 | metadata |
| 5 | 434 | metadata |

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 37 ms | 23 ms |
| LTP-01 暖展开 p50 | 前台 | 17 ms | 22 ms（snapshot API） |
| LTP-02 暖展开 p50 | 前台 | 37 ms | 23 ms（memory_cache API） |
| LTP-03 冷 API p50 | API | — | 837 ms |
| LTP-07 失败展开 | 前台 | 即时 | 注入响应 |

## 备注

- `demo-mysql` 本环境手动冷读曾落 `ktx_fallback`（channel unavailable）；验收主样本改用 `slow-mysql`（普通 MySQL，channel 成功）。
- 入口与计数 UI 合同由 REQ-0167 DWS-12 覆盖。

## 不可主张

- ≠ 功能合同收口；≠ 可上线
