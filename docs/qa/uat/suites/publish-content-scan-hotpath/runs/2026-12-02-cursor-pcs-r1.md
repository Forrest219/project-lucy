# UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH — 2026-12-02 cursor PCS r1

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`（REQ-0156） |
| 跑次 | `2026-12-02-cursor-pcs-r1` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline:ensure` 退出 0；已达标 skip）；pendingFileCount=**541** ≥200；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`；真实前台 Chrome（Cursor IDE browser）**1920×1080** |
| 指纹 | 容器 `gitSha=367827b86aa8b39adcf6c6629e4204f99371879c`／`gitDirty=true`／`lucyVersion=0.35.0`；工作树 `d7f6cf609c47f08c3c242d1b454188a857448cb7`（dirty） |
| 套件总判 | **PASS**（PCS-01–07 关闭）。开发台仍 **S3**。≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | `inbox/uat-pcs-20261202/` |

## 前置

| 项 | 结果 |
|---|---|
| compose-lucy | `healthy`（WebUI `:55176`／MCP `:57881`） |
| `npm run uat:scale-baseline:ensure` | **PASS**（baseline_ok_with_marker；Wiki 501／Skill 127／Agent 足凭据 500 等） |
| 待发布文件 | UI＋API **541** |
| 登录 | 前台 `xingchen` → `/overview` → `/publish/workbench` |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| PCS-01 | **PASS** | 冷扫同窗 n=15（restart 清缓存后）：`cold_p50=41.1ms`（first=14367.1）。热命中 quiet 窗 warmup2＋n=15：`hot_quiet2_p50=18.2ms` ≤40 **且** ≤ `41.1×50%=20.55`。争用窗 `hot_p50=49.9` 记污染样本、不采信。`inbox/uat-pcs-20261202/api-timing.json` |
| PCS-02 | **PASS** | vitest `publish-scan-hotpath.test.ts`：改／增删／racy／baselineGeneration 推进；**16/16 PASS** |
| PCS-03 | **PASS** | 同单测：`capturePublishConsumption`／`detectPublishConsumptionDrift`／index 写闸 `bypassCache` 源码锚点；无假零；allow-hit 两处保留 |
| PCS-04 | **PASS** | 前台 `/publish/workbench`：**541** 待同步；点开 `dataforai.yaml` 右侧「变更详情」统一 diff（`---`／`+++`／生效版本 vs 当前内容）可见。截图 `inbox/uat-pcs-20261202/browser/workbench-nonempty-diff.png`。API `/api/diff` nonempty **541**/541；样本 diff_len=9428 |
| PCS-05 | **PASS** | `Accept-Encoding: gzip` → `Content-Encoding: gzip`（raw 151／decoded 166B）；`br` → `Content-Encoding: br`（raw 130）。`diff-summary.json` |
| PCS-06 | **PASS** | MCP `lucy_query`：`superstore_orders.total_sales`＋`active_rows` → **1459476.0953**（user-lucy-demo） |
| PCS-07 | **PASS** | API evidence 连续 5 次 `diff:…/dataforai.yaml`：`[13.8,16.8,12.9,14.6,15.0]ms`（相对冷扫 first≈14s 显著下降）；单测「evidence reuse」spy 同绿。前台连续打开 dataforai／demo-superstore 抽屉 diff 均可见 |

## 浏览器（与 API 分列）

| 面 | 计时／观察 |
|---|---|
| `/overview` | 待处理事项可见「**541** 个待发布文件」；截图 `browser/overview-pending-541.png`。「刷新首页数据」×10：DOM `primaryReady`（541 已在页）p50≈**52.1ms**；Resource Timing `/api/diff-summary` duration 样本中位约 **150–156ms**（与墙钟 `apiMs` 分列；争用可高于 quiet 热路径） |
| `/publish/workbench` | 列表 **541**；非空 unified diff 抽屉；二次打开 evidence 抽屉即时可见 |

## 不可主张

- ≠ 功能合同收口／Spec **S5**／可上线／发布取证完成  
- 争用窗热样本不得改写 SC-01 安静窗结论

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 52.1 ms | 150–156 ms |

首页刷新：待处理事项就绪 p50 与同窗 `/api/diff-summary` Resource Timing，均约数。
