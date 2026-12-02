# UAT-SUITE-OVERVIEW-ACTION-LIGHT — 2026-12-01 cursor OAL r1

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-OVERVIEW-ACTION-LIGHT`（REQ-0150） |
| 跑次 | `2026-12-01-cursor-oal-r1` |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline:ensure` 退出 0）；pendingFileCount=**540** ≥200；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`；真实前台 Chrome **1920×1080**（`visibility=visible`） |
| 指纹 | `gitSha=instanceGitSha=a5fe5230f459a88bb886b8c065dc89d36e22b41c`；`worktreeGitDirty=true`；`instanceGitDirty=true`；`lucyVersion=0.35.0` |
| 套件总判 | **当时（Spec v1.1）NOT PASS**（OAL-02 绝对 ≤100ms）。**2026-12-02 按 Spec v1.2／suite v0.3 重判为合同 PASS**：绝对时延外挂 REQ-0156；收口见 [S5 记录](../../../../reviews/2026-12-02-req0150-s5-closure-record.md)。实测数字不改写。≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | `inbox/uat-oal-20261201/` |

## 前置

| 项 | 结果 |
|---|---|
| `npm run uat:scale-baseline:ensure` | **PASS**（MySQL／角色／Agent／凭据／Wiki／Skill／审计等已达标；Hive SKIPPED） |
| 待发布文件 | UI＋API 均为 **540** |
| 登录 | 前台 `xingchen` → `/overview` |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| OAL-01 | **PASS** | 前台「刷新首页数据」×10；`primaryReady`（click→待处理事项仍显 pending≥200 且 MCP 区可见）p50=**254.4ms** ≤300；与接口分列。样本 ms：`[239.5,240.2,252.6,253.5,254.4,268.5,270.4,270.5,289.9,324]` |
| OAL-02 | **PASS**（v1.2 重判） | spy／形态 **齐**；`apiMs` p50=**101.3ms** **观测**（绝对预算→REQ-0156） |
| OAL-03 | **PASS** | summary `pendingFileCount=540`＝full `files.length=540`；`pendingDigest` 双方均为 `81aab3dcd5067ed0172e13afbe70f972863a90cbafaa89abb29c7e5d2d3842ce`（`inbox/uat-oal-20261201/digest-match.json`） |
| OAL-04 | **PASS** | `/publish/workbench`：540 待同步；点开 `semantic-layer/demo-mysql/_schema/dataforai.yaml`，右侧「变更详情」统一 diff 可见（`---`／`+++` 生效版 vs 当前内容）；API 侧 nonempty diff 540／540，样本 diff_len=9428。截图 `inbox/uat-oal-20261201/workbench-nonempty-diff.png` |
| OAL-05 | **PASS** | `Accept-Encoding: gzip` → 轻量／完整均 `content-encoding: gzip`；`br` 亦有 `content-encoding: br`（路径已进压缩 hook） |
| OAL-06 | **PASS** | 刷新后「待处理事项」＋「MCP 接入」（复制 MCP 配置）仍可见；系统状态摘要「核心接入链路可用…」仍在 |
| OAL-07 | **PASS** | 已授权 MCP `lucy_query`：`connectionId=demo-mysql`，`sum(superstore_orders.sales)` → `1459476.0953`（1 行） |

## OAL-02 最小证据形态

1. **单测 spy**：**PASS** — `cd webui && npx vitest run server/__tests__/api.diff-summary.test.ts` → **6/6**（断言轻量路径不走 `buildPendingChangedFiles`／`readPublishEvidence(...,"diff")`；完整 `/api/diff` 对照仍调用）。
2. **跑次响应形态**：**PASS** — `GET /api/diff-summary` 解码 **166B** ≤8KiB；JSON 仅 `pendingFileCount`／`pendingDigest`／`complete`／`baselineState`，**无** `files[]`／每文件 `diff`。完整 `/api/diff` 解码约 **388517B**。
3. **跑次时延（观测）** — gzip 同窗墙钟（warmup 2 + n=15）轻量 `apiMs`（ms）：`[85.3,87.3,90.7,91.5,91.8,94.3,94.6,101.3,102.2,102.4,114.1,116.2,126.3,130.0,130.1]`；**p50=101.3**、p95=130.1、avg≈103.9。委托人 2026-12-02 裁决外挂 **REQ-0156**；本跑次数字保留。

浏览器 Resource Timing 中同次刷新的 `/api/diff-summary` duration p50≈243ms（含与其他首页请求争用），**不**替代上列墙钟 `apiMs`；仅作分列对照。

## 浏览器 `primaryReady`（OAL-01）

| 轮次 | primaryReadyMs | Resource `/api/diff-summary` durationMs | decodedBodySize |
|---:|---:|---:|---:|
| 1 | 324.0 | 307.1 | 166 |
| 2 | 270.4 | 258.4 | 166 |
| 3 | 253.5 | 243.4 | 166 |
| 4 | 270.5 | 264.4 | 166 |
| 5 | 289.9 | 272.6 | 166 |
| 6 | 252.6 | 240.4 | 166 |
| 7 | 254.4 | 242.9 | 166 |
| 8 | 268.5 | 264.3 | 166 |
| 9 | 239.5 | 230.9 | 166 |
| 10 | 240.2 | 236.0 | 166 |

## 不可主张

- 不得主张可上线／发布取证完成
- 不得把本条收口写成「扫描已优化到 ≤100ms」——该能力属 REQ-0156
