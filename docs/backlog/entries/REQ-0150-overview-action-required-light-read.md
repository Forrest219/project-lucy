# REQ-0150 系统概览待处理事项轻量读取

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0150` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 委托人 2026-12-01 定稿并开发授权；2026-12-02 明示功能合同收口。阶段以 Spec 头部为准（**S5**）。扫描绝对墙钟外挂 [REQ-0156](REQ-0156-publish-content-scan-hotpath.md)。可上线仍未授权 |

## 来源与背景

2026-12-01，委托人在本机 Docker demo（`:55176`）发现 `/overview`「待处理事项」区域打开／刷新卡顿。浏览器前台 10 次「刷新首页数据」实测：待处理事项就绪 p50 ≈ 997ms、avg ≈ 1071ms；同窗 `/api/diff` p50 ≈ 699ms、avg ≈ 743ms、max ≈ 1115ms。

已核实根因：系统概览只用 `changedFiles.length`（待发布文件数），但 `GET /api/diff` 对每个 pending 文件调用 `buildPendingChangedFiles` 读入完整 diff 正文，并附带 impact 模型。规模档约 **540** 个待发布文件时，响应约 **270–390KiB**，且客户端声明 `Accept-Encoding: gzip` 时仍可能拿不到压缩。`actionRegion` 门禁等待 `sourcesQuery + diffQuery`，因此整块「待处理事项」被完整 diff 拖住。

关联次要大包（本条可不根治，但不得因本条变差）：`/api/sources` ≈ 289KiB（561 表）、Agent identity 摘要解码后 ≈ 277KiB（约 508 Agent）。

## 期望方向

- 系统概览「待处理事项」只读轻量摘要（待发布文件数／digest／必要计数），**不**为计数下载每文件 diff 正文。
- 发布工作台等需要全文 diff／证据的路径继续可用；完整 `/api/diff`（或等价）保留给那些入口。
- 客户端接受 gzip／br 时，轻量摘要与完整 diff 响应均应压缩。
- 规模档上刷新后，「待处理事项」浏览器就绪与轻量接口耗时分列，并满足 Spec 预算。
- 计数口径与完整 pending 快照一致（不得为了快而少报／多报）。

## 边界与关联

- 不改导航信息架构；不新增一级分组、二级菜单或页内分页 Tab。
- 不改写发布工作台的证据阅读合同；不把完整 diff 从工作台拿掉。
- 不把腾讯云小数据或 lean 空 pending 当作规模通过证据。
- 问数主路径（纯 MCP）不得因本条变不可用。
- 不与 [REQ-0151](REQ-0151-role-detail-overview-light-read.md)（Role 详情概览轻量读取）重叠。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261201-overview-action-required-light-read-spec.md) · [Plan](../../plans/lucy-20261201-overview-action-required-light-read-plan.md) · [UAT](../../qa/uat/suites/overview-action-light/suite.md) · [收口](../../reviews/2026-12-02-req0150-s5-closure-record.md)
- 差集下期：[REQ-0156](REQ-0156-publish-content-scan-hotpath.md)
