# UAT-SUITE-ACCESS-MAP-ENTER-PERF 访问关系图进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ACCESS-MAP-ENTER-PERF |
| 文档类型 | Test Report |
| 版本 | v1.0（定稿，2026-12-01 委托人明示「授权修订，定稿」） |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-ACCESS-MAP-ENTER-PERF` |
| 总账 | REQ-0154 |
| 关联 | [Spec](../../../../specs/lucy-20261201-access-map-enter-perf-spec.md) · [Plan](../../../../plans/lucy-20261201-access-map-enter-perf-plan.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0）。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。AME-08 含一次已授权 MCP 问数。lean／缩授权面／清规模 Agent 才达标 → 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。跑次 [2026-12-02-cursor-ame-r2](runs/2026-12-02-cursor-ame-r2.md) |
| 结果 | **PASS**（2026-12-02 ame-r2：AME-01–08 全绿；真实前台 Chrome／scale。≠ 功能合同收口；≠ 可上线） |

## 判定

- 暖进入 wall p50＞800ms，或暖路径仍每次全量打满数秒 → 失败。
- 只验 API、不在前台确认 resident-line／图区 → 不得通过。
- 规模档未达标却主张 PASS → BLOCKED／作废。
- 同键并发导致 health 掉线或全量构建次数＞1 → 失败（SC-03）。
- 默认 HTTP 响应仍出现 `pathRefs` 键（含 `[]`）或体积 ≥1.10MB → 失败（SC-06）；现场放宽阈值 → 失败。
- 改筛选后仍显示上一筛选缓存不换键 → 失败（SC-07）。
- AME-02 走「未发网络」却无 Network 导出／录屏证 0 条 access-map → 失败（不可打假）。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| AME-01 | SC-01 | 规模档：TTL 内离开再进 ≥5 次；至 `access-map-resident-line` wall p50≤800ms |
| AME-02 | SC-02 | **二选一且须留证**：(A) 同窗暖 API p50≤300ms（分列记录）；或 (B) 该测量窗口 DevTools Network **导出或录屏**证明 **0 条** URL 含 `/api/admin/access-map` 的请求，且 resident-line 已可见。口头／CR 不算 |
| AME-03 | SC-03 | 缓存未命中时**同进程**并发 5 个相同默认查询；全量构建 ≤1；皆 200；随后 health×3＝200 且容器 healthy |
| AME-04 | SC-04 | HTTP 响应 `meta.counts` 与 miss／hit 或优化前金样本一致；图区或合法空态可见 |
| AME-05 | SC-05 | 强制 miss：API p50≤6000ms（≥5）；浏览器 primaryReady p50≤7000ms |
| AME-06 | SC-06 | 默认成功 HTTP 响应**无 `pathRefs` 键**（不是 `[]`）；编码体积 ＜1.10MB（推导见 Spec；超标须 Spec 修订） |
| AME-07 | SC-07 | 改 `window` 或 `inquiryKind` 后发新请求；resident-line 与筛选一致 |
| AME-08 | SC-08 | 一次已授权问数成功；「对照访问日志」入口仍可用 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-02-cursor-ame-r2](runs/2026-12-02-cursor-ame-r2.md) | **PASS** | scale + 真实前台 Chrome。AME-01–08 全绿；暖 p50≈40ms／0 网络；冷 API p50≈1.5s、浏览器 p50≈1.8s |
| [2026-12-01-cursor-ame-r1](runs/2026-12-01-cursor-ame-r1.md) | **FAIL** | scale + 真实前台 Chrome。暖进入／单飞／载荷／筛选／MCP 绿；AME-05 冷 API p50≈8.1s、浏览器 p50≈9.0s 超 SC-05 |
