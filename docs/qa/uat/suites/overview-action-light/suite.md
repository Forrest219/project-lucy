# UAT-SUITE-OVERVIEW-ACTION-LIGHT 系统概览待处理事项轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-OVERVIEW-ACTION-LIGHT |
| 文档类型 | Test Report |
| 版本 | v0.3 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-OVERVIEW-ACTION-LIGHT` |
| 总账 | REQ-0150 |
| 关联 | [Spec](../../../../specs/lucy-20261201-overview-action-required-light-read-spec.md) · [Plan](../../../../plans/lucy-20261201-overview-action-required-light-read-plan.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且实例待发布文件数 **≥ 200**。真实前台 Chrome 1920×1080。浏览器 `primaryReady` 与接口耗时分列。OAL-07 含一次已授权 MCP 问数。lean、pending＜200、腾讯云小数据不能主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。跑次 [2026-12-02-cursor-oal-r2](runs/2026-12-02-cursor-oal-r2.md) · [2026-12-01-cursor-oal-r1](runs/2026-12-01-cursor-oal-r1.md) |
| 定稿 | 委托人 2026-12-01 定稿套件；2026-12-02 Spec v1.2 收口后本 suite 升 v0.3（绝对 ≤100ms 外挂 REQ-0156） |
| 结果 | **PASS**（v0.3／Spec v1.2：r2 重建复验关闭 OAL-01–07；绝对 ≤100ms 外挂 REQ-0156。开发台 **S5**。≠ 可上线） |

## 判定

- 概览刷新后待处理事项仍依赖完整 `files[].diff` 组装，或轻量响应解码＞8KiB，失败。
- 只验接口、不在前台确认待处理事项可见与计时，不得通过。
- 轻量计数／digest 与同世代完整 pending 不一致，失败。
- 完整 diff 入口在 pending≥1 且有可比较生效版本时拿不到非空 diff，失败。
- 客户端声明 gzip／br 时轻量或完整响应仍无 `Content-Encoding`，失败。
- OAL-02 缺下方「未读全文」最小证据形态任一项，失败（不得只靠响应体积冒充）。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| OAL-01 | SC-01 | 规模档 pending≥200。前台刷新 ≥10 次。「待处理事项」`primaryReady` p50 ≤300ms；与接口耗时分列 |
| OAL-02 | SC-02 | 见下节；spy＋形态硬门；时延仅观测（REQ-0156） |
| OAL-03 | SC-03 | 轻量 `pendingFileCount`／digest 与完整 pending 快照一致 |
| OAL-04 | SC-04 | 发布工作台或完整 diff 入口至少一条非空 diff（前置满足时） |
| OAL-05 | SC-05 | 轻量与完整响应在 Accept-Encoding 含 gzip／br 时带 `Content-Encoding`（路径须已扩进压缩 hook；不得假设统一压缩中间件） |
| OAL-06 | SC-06 | 刷新后系统状态摘要与 MCP 接入区仍可用 |
| OAL-07 | SC-07 | 一次已授权纯 MCP 问数成功 |

## OAL-02 最小证据形态（钉死；对齐 Spec v1.2）

以下 **前两项** 为硬门；第 3 项为观测（绝对预算归 REQ-0156）。禁止「只看响应体积／空 `diff` 字符串」单独结案。

1. **单测 spy（必做）**：针对轻量摘要处理函数／路由，断言请求处理过程中 **不调用** `buildPendingChangedFiles`，且 **不调用** `readPublishEvidence(…, "diff")`（或等价 evidence 读入口）。完整 `/api/diff`（或 full 视图）对照路径至少保留一次调用，证明 spy 未误伤工作台。
2. **跑次响应形态（必做）**：规模档实打轻量摘要，记录解码体积 ≤8KiB，且 JSON **无**每文件 `diff` 字段（或合同约定的投影下根本不出现 `files[].diff`）。
3. **跑次时延（观测）**：同窗轻量摘要 `apiMs` 与浏览器 `primaryReady` **分列记录**。绝对 ≤100ms **不是**本套件 v0.3 硬门（委托人 2026-12-02 外挂 REQ-0156）。

## 跑次

| 跑次 | 结果 | 说明 |
|---|---|---|
| [2026-12-02-cursor-oal-r2](runs/2026-12-02-cursor-oal-r2.md) | **PASS** | 重建后复验；pending=540；primaryReady p50≈241ms；spy＋166B；apiMs p50≈21.5ms 观测 |
| [2026-12-01-cursor-oal-r1](runs/2026-12-01-cursor-oal-r1.md) | **PASS**（按 Spec v1.2／suite v0.3 重判） | 规模档 pending=540；primaryReady p50≈254ms；spy＋166B 形态过；apiMs≈101ms 观测外挂 REQ-0156 |
