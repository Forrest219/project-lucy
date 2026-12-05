# 系统概览待处理事项轻量读取 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 系统概览待处理事项轻量读取 Plan |
| 文档类型 | Plan |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-overview-action-required-light-read-spec.md) v1.2；UAT r1；2026-12-02 收口裁决 |
| 适用范围 | 配对 Spec **S5 功能合同已收口**。扫描绝对墙钟归 REQ-0156。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261201-overview-action-required-light-read-plan.md |
| 稳定 ID | REQ-0150 |
| 状态 | **S5.func｜v1.2；功能合同已收口（2026-12-02）**。见 [收口](../reviews/2026-12-02-req0150-s5-closure-record.md)。**≠ 可上线** |
| 授权边界 | 配对 Spec 为 S5。可上线仍未授权 |
| 验收 | SC-01 至 SC-07（v1.2）；测试台 oal-r1 |
## 目标

系统概览「待处理事项」不为待发布计数下载每文件 diff；规模档刷新后待办区在预算内就绪；发布工作台仍能读完整证据；计数与 digest 与完整快照一致。

## 开工前置

- 终稿已定稿（委托人 2026-12-01「授权定稿 spec 套件」）。开发授权已获得（同日 Claude Code 提示词），本条运行代码已改。
- 验收使用本机 Docker **规模档**，且待发布文件数 ≥ 200。lean 空 pending 与腾讯云小数据不能当作通过。
- 不改导航。

## 实施顺序

开发授权已获得（2026-12-01），本段已按下列顺序执行。

1. 新增或投影轻量 pending 摘要读路径（推荐独立 `GET` 或明确 `view=summary`／`projection=summary`，避免默认掏空完整 `/api/diff`）。服务端只返回计数与 digest 等最小字段；**禁止**为该路径调用 `buildPendingChangedFiles`／按文件读 diff evidence。每次请求各自做 `scanPublishContent`＋`readPublishPendingSnapshot`（overview 与工作台是两个独立请求；本条**不加**跨请求 mtime 快照缓存）。
2. `Onboarding`／`diffQuery` 改为消费轻量摘要填 `pendingPublishFiles`；`actionRegion` 不再等待完整 `files[].diff`。
3. 完整 `/api/diff`（或显式 full 视图）保留给发布工作台与证据入口；回归确认至少一条非空 diff。
4. **SC-05 压缩（无统一压缩中间件）**：仓库现状是 REQ-0145 的路径集合式 `onSend` hook（`webui/server/admin/admin-list-compression.ts`，`ADMIN_LIST_COMPRESS_PATHS` 硬编码 6 条 admin 名单路径）；`/api/diff` 与拟议轻量摘要路径均不在集合内。实现须**扩路径集**（把轻量摘要路径＋完整 `/api/diff` 写入该 Set，或抽成共享路径表后挂同一 hook），**不得**假设已有全局 gzip／br 中间件、不得只「跑次看响应头」假装已压缩。顺带决定该模块是否改名脱掉 `admin` 前缀（例如迁到 `response-compression.ts`／泛化函数名）；改名非功能合同必做，但须在实现笔记写清「扩集／改名」二选一结果，避免后来者再找不存在的统一压缩。同步 `brotliCompressSync` 在 270–390KiB 完整 diff 上会短暂占事件循环——沿用 REQ-0145 模式即可，实现时留意，不另开 Spec。
5. 补服务端／客户端单测：摘要无 diff 字段、**spy 断言轻量路径不调用** `buildPendingChangedFiles`／`readPublishEvidence(…, "diff")`、计数与 digest 对齐、完整路径仍有 diff。
6. 测试台执行 `UAT-SUITE-OVERVIEW-ACTION-LIGHT`（浏览器＋计时分列；OAL-02 证据形态见 suite）。

## 验收

对应 Spec 的 SC-01 至 SC-07，测试台为 `UAT-SUITE-OVERVIEW-ACTION-LIGHT` 的 OAL-01 至 OAL-07。未跑完不得把本条写成通过。

## 完成定义

- 概览刷新后待处理事项 `primaryReady` p50 ≤ 300ms（规模档、pending ≥ 200、≥10 次）。
- 轻量摘要解码 ≤ 8KiB、无每文件 diff 组装（spy＋形态）；绝对 ≤100ms 外挂 REQ-0156。
- 轻量计数／digest 与完整快照一致。
- 发布工作台仍能看到非空 diff（有可比较生效版本时）。
- 接受压缩时响应带 `Content-Encoding`。
- 一次已授权 MCP 问数成功。

## 风险

- 若用查询参数投影却默认变成无 diff，会打穿发布工作台。完整路径必须显式、默认可证。
- 若摘要仍同步 `mapLimit` 读 evidence，体积变小但时延不降。必须以 suite 钉死的「未读全文」证据为证，不能只看空字符串或体积。
- **扫描底噪**：轻量路径仍每次 `scanPublishContent`＋`readPublishPendingSnapshot`；本条**不加**跨请求缓存。UAT r1 轻量 `apiMs` p50≈101ms。委托人 2026-12-02 裁决：**另立 REQ-0156** 做下一期增量哈希／短缓存；本条 v1.2 收口不再以绝对 ≤100ms 为硬门。
- 计数若来自过期缓存而 digest 已变，会出现少报／多报。摘要与完整路径须同世代快照口径；本条不加跨请求缓存，故同进程连续两次请求仍可能各扫一次。
- `/api/sources` 与 Agent 大包仍可能拖慢整页其他区；本条不把它们算进待处理事项主指标，但不得因本条回归变差到整页不可用。
- 误以为存在「统一压缩中间件」会漏做 SC-05。压缩工作量是扩 `ADMIN_LIST_COMPRESS_PATHS`（或等价路径表）＋可选去 `admin` 前缀改名，见实施顺序第 4 步。

## 浏览器验证

- 路由：/overview
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：docs/reviews/2026-12-02-req0150-s5-closure-record.md
