# UAT-SUITE-OVERVIEW-ACTION-LIGHT — 2026-12-02 cursor OAL r2

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-OVERVIEW-ACTION-LIGHT`（REQ-0150） |
| 跑次 | `2026-12-02-cursor-oal-r2` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline:ensure` 退出 0）；pendingFileCount=**540** ≥200；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`；真实前台 Chrome **1920×1080**（`visibility=visible`） |
| 指纹 | `instanceGitSha=367827b86aa8b39adcf6c6629e4204f99371879c`；`instanceGitDirty=true`；工作树 `gitSha=d7f6cf609c47f08c3c242d1b454188a857448cb7`（dirty）；`lucyVersion=0.35.0` |
| 套件总判 | **PASS**（suite v0.3／Spec v1.2：OAL-01–07 关闭；绝对 ≤100ms 仍仅观测／外挂 REQ-0156）。开发台已 **S5**。≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | `inbox/uat-oal-20261202-r2/` |
| 相对 r1 | 重建后复验；`primaryReady` 按「待处理事项」区就绪（非整钮五路全完）分列 |

## 前置

| 项 | 结果 |
|---|---|
| compose-lucy | `healthy`（重建后约数十秒内就绪） |
| `npm run uat:scale-baseline:ensure` | **PASS** |
| 待发布文件 | UI＋API **540** |
| 登录 | 前台 `xingchen` → `/overview` |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| OAL-01 | **PASS** | 前台「刷新首页数据」×10；待处理事项区 `primaryReady` p50=**241.2ms** ≤300。样本 ms：`[100.2,201.0,218.9,238.2,241.2,256.5,292.4,1000.1,1000.4,1259.8]`（含尾部争用长尾；p50 仍达标） |
| OAL-02 | **PASS** | spy **6/6**；解码 **166B**、无 `files[].diff`；墙钟 `apiMs` p50=**21.5ms**（n=15，观测；非 v0.3 硬门） |
| OAL-03 | **PASS** | count=540 双方一致；`pendingDigest=81aab3dcd5067ed0172e13afbe70f972863a90cbafaa89abb29c7e5d2d3842ce` 一致 |
| OAL-04 | **PASS** | `/publish/workbench` 点开 `dataforai.yaml`，右侧统一 diff 可见（`hasUnified=true`）；截图 `inbox/uat-oal-20261202-r2/workbench-nonempty-diff.png`。API nonempty diff 540／540 |
| OAL-05 | **PASS** | gzip／br 均有 `content-encoding` |
| OAL-06 | **PASS** | 刷新后待处理事项＋MCP 接入（复制 MCP 配置）仍可见 |
| OAL-07 | **PASS** | MCP `lucy_query`：`sum(superstore_orders.sales)` → `1459476.0953` |

## OAL-02 证据

1. **单测 spy**：`cd webui && npx vitest run server/__tests__/api.diff-summary.test.ts` → 6/6  
2. **形态**：`inbox/uat-oal-20261202-r2/diff-summary.json`（166B）  
3. **时延观测**：墙钟 ms `[16.8,17.2,18.3,18.3,18.4,19.3,20.2,21.5,26.1,26.7,26.8,27.1,28.2,136.2,274.0]`；p50=21.5（重建后热路径明显低于 r1≈101；**不**据此主张 REQ-0156 已交付）

浏览器 Resource Timing 中 `/api/diff-summary` duration 与 `primaryReady` 分列（争用下可高于墙钟）。

## 不可主张

- ≠ 可上线／发布取证完成  
- 不得把本跑次墙钟改善写成 REQ-0156 已实现

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 241.2 ms | 21.5 ms |

OAL-01 刷新后待处理事项就绪与 OAL-02 同跑 API 墙钟，均取 p50，分别观测。
