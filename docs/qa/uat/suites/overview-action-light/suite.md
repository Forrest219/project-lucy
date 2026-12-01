# UAT-SUITE-OVERVIEW-ACTION-LIGHT 系统概览待处理事项轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-OVERVIEW-ACTION-LIGHT |
| 文档类型 | Test Report |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-OVERVIEW-ACTION-LIGHT` |
| 总账 | REQ-0150 |
| 关联 | [Spec](../../../../specs/lucy-20261201-overview-action-required-light-read-spec.md) · [Plan](../../../../plans/lucy-20261201-overview-action-required-light-read-plan.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且实例待发布文件数 **≥ 200**。真实前台 Chrome 1920×1080。浏览器 `primaryReady` 与接口耗时分列。OAL-07 含一次已授权 MCP 问数。lean、pending＜200、腾讯云小数据不能主张通过 |
| 测试台 | [INDEX](../../INDEX.md)。尚无跑次 |
| 定稿 | 委托人 2026-12-01 明示「授权定稿 spec 套件」。本 suite v0.2 随 Spec／Plan v1.1 锁定。开发授权已获得、实现已落地；UAT 未执行——登记不等于执行 |
| 结果 | NOT RUN |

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
| OAL-02 | SC-02 | 见下节「OAL-02 最小证据形态」；三项齐全才可主张通过 |
| OAL-03 | SC-03 | 轻量 `pendingFileCount`／digest 与完整 pending 快照一致 |
| OAL-04 | SC-04 | 发布工作台或完整 diff 入口至少一条非空 diff（前置满足时） |
| OAL-05 | SC-05 | 轻量与完整响应在 Accept-Encoding 含 gzip／br 时带 `Content-Encoding`（路径须已扩进压缩 hook；不得假设统一压缩中间件） |
| OAL-06 | SC-06 | 刷新后系统状态摘要与 MCP 接入区仍可用 |
| OAL-07 | SC-07 | 一次已授权纯 MCP 问数成功 |

## OAL-02 最小证据形态（钉死）

以下 **三项全部** 写入当次跑次（或跑次可链到的单测报告）；缺一不可。禁止「只看响应体积／空 `diff` 字符串」单独结案。

1. **单测 spy（必做）**：针对轻量摘要处理函数／路由，断言请求处理过程中 **不调用** `buildPendingChangedFiles`，且 **不调用** `readPublishEvidence(…, "diff")`（或等价 evidence 读入口）。完整 `/api/diff`（或 full 视图）对照路径至少保留一次调用，证明 spy 未误伤工作台。
2. **跑次响应形态（必做）**：规模档实打轻量摘要，记录解码体积 ≤8KiB，且 JSON **无**每文件 `diff` 字段（或合同约定的投影下根本不出现 `files[].diff`）。
3. **跑次时延（必做）**：同窗轻量摘要 `apiMs` p50 ≤100ms（≥10 次，与浏览器 `primaryReady` 分列）。若去掉 evidence 读后 p50 仍稳定＞100ms，本用例不得自行 PASS／放宽；跑次写明实测分位，按 Plan 风险出口 **回到委托人裁决**。

## 跑次

尚无。登记不等于执行。
