# UAT-SUITE-ENABLED-TABLES-ENTER-PERF 启用表范围进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ENABLED-TABLES-ENTER-PERF |
| 文档类型 | Test Report |
| 版本 | v1.0（定稿，2026-12-02 委托人明示「授权定稿」） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF` |
| 总账 | REQ-0158 |
| 关联 | [Spec](../../../../specs/lucy-20261202-enabled-tables-enter-perf-spec.md) v1.0 · [Plan](../../../../plans/lucy-20261202-enabled-tables-enter-perf-plan.md) v1.0 |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且可见连接数 **≥ 8**。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。ETE-08 含一次已授权 MCP 问数。lean／删 UAT 连接／缩 Manifest 才达标 → 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **PASS**（2026-12-02：ete-r1 覆盖 ETE-01～04／06～08；ete-r2 复测 warm＋ETE-05 SPA/TTL 冷路径 PASS。真实前台 Chrome＋Playwright。开发台 **S3**。≠ 功能合同收口；≠ 可上线） |

## 判定

- **暖进入通过 ⟺ ETE-01 与 ETE-02 同时 PASS**。仅壳就绪（ETE-01）而网络仍打满全部 `/tables` → **不得**主张暖进入通过。
- 只验 API、不在前台确认 primaryReady → 不得通过。
- 规模档未达标或连接＜8 却主张 PASS → BLOCKED／作废。
- 同连接并发导致 health 掉线或扫盘次数＞1 → 失败（ETE-03）。
- ETE-02 走「未发 `/tables`」却无 Network 导出／录屏证 0 条 → 失败。
- ETE-03／04／05 未写明强制 miss 口径（探针清空／digest 失效／TTL 过期）→ BLOCKED。
- 冷启动网络落定 p50＞2000ms 或浏览器 p50＞2500ms → 失败（ETE-05）。
- pending／error 被伪造成缺 Manifest／无效启用 → 失败（ETE-06／P1-80）。
- 登记不等于执行。

## primaryReady

- `[data-testid=pl-whitelist-filter-area]` 可见；且
- **不存在** `[data-testid^=whitelist-tables-loading-]`；且
- 正文不出现「正在加载连接列表…」。  
- **不计** `whitelist-display-degraded-notice` 上的「正在读取表清单…」（sources 展示态，非本条 tables 合同）。

## 强制 miss（ETE-03／04／05）

跑次须明示其一：

1. 进程内清空 catalog 读缓存（探针／可注入 cache）；或
2. 修改该连接 `_schema` Manifest 使 digest 变化；或
3. 等待 TTL（≤60s）过期后再请求。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| ETE-01 | SC-01 | 规模档：tables staleTime 内离开再进 ≥5 次；至 primaryReady wall p50≤800ms。单独绿不够 |
| ETE-02 | SC-02 | **与 ETE-01 同窗必验**。二选一留证：(A) Network **0 条** `/tables`；或 (B) 全部 `/tables` ≤300ms。**不**要求按筛选缩减连接集合。口头／CR 不算 |
| ETE-03 | SC-03 | **强制 miss** 后同进程并发 5 个相同 `GET .../<conn>/tables`；扫盘 ≤1；皆 200；health×3＝200 且容器 healthy |
| ETE-04 | SC-04 | 同一连接 miss／hit（或金样本）键集合一致；写旁路校验无脏读 |
| ETE-05 | SC-05 | **强制 miss**：全部可见连接 `/tables` 网络落定 p50≤**2000ms**（≥5）；浏览器 primaryReady p50≤**2500ms** |
| ETE-06 | SC-06 | 一连接 tables 失败／挂起时不伪造成缺 Manifest；一次合法预览或保存可达 |
| ETE-07 | SC-07 | 改连接筛选到单连接后再回全部（前端过滤即可）；保存或 invalidate 后可见更新 |
| ETE-08 | SC-08 | 一次已授权问数成功；导航「启用表范围」入口仍可达 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-02-cursor-ete-r1](./runs/2026-12-02-cursor-ete-r1.md) | 部分 PASS／ETE-05 FAIL | 硬 goto 冷路径超 SC-05；其余 ETE PASS。证据 [20261202-ete-r1/](./runs/20261202-ete-r1/) |
| [2026-12-02-cursor-ete-r2](./runs/2026-12-02-cursor-ete-r2.md) | **PASS**（ETE-05／warm） | SPA＋TTL 冷路径：网络 p50 **404ms**／浏览器 p50 **749ms**；warm 0×`/tables` p50 **280ms**。证据 [20261202-ete-r2/](./runs/20261202-ete-r2/) |
