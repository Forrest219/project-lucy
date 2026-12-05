# 系统概览待处理事项轻量读取

| 元数据 | 内容 |
|---|---|
| 文档名称 | 系统概览待处理事项轻量读取 |
| 文档类型 | Spec |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 浏览器前台计时与 API 交叉验证；对抗 F1–F3；UAT r1；2026-12-02 委托人明示收口并将扫描加速另立新条 |
| 适用范围 | 功能合同。**S5 功能合同已收口（2026-12-02）**。不代表可上线；扫描绝对墙钟归 REQ-0156 |
| 输出位置 | docs/specs/lucy-20261201-overview-action-required-light-read-spec.md |
| 稳定 ID | REQ-0150 |
| 台账号 | 无 |
| 阶段 | S5.func |
| 状态 | **S5.func｜v1.2；功能合同已收口（2026-12-02）**。UAT r1 按 v1.2 关闭 SC-01–07（[收口](../reviews/2026-12-02-req0150-s5-closure-record.md) · [oal-r1](../qa/uat/suites/overview-action-light/runs/2026-12-01-cursor-oal-r1.md)）。扫描底噪绝对预算外挂 REQ-0156。**≠ 可上线** |
| 授权边界 | 委托人已授权定稿并开发（2026-12-01）；2026-12-02 明示「收口本 spec，新起新的 spec 入需求池，下一期优化」。导航不改。可上线仍未授权（发布取证另走 X_REL） |
| 收口范围 | 功能合同 SC-01–SC-07（v1.2）。不含发布内容扫描增量／跨请求快照缓存；不含可上线 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-01 初稿。冻结轻量摘要合同、完整 diff 保留边界、规模档预算与测试台套件。委托人授权起草。开发授权未获得。 |
| v1.1 | 2026-12-01 吸收对抗 F1–F3：澄清无统一压缩中间件（SC-05＝扩 REQ-0145 路径集）；伪代码去掉易误导的「共用扫描」；100ms 预算不达标须回委托人裁决（本条不加跨请求缓存）；OAL-02「未读全文」证据钉死在 suite。SC-01–07 编号与意图不变。同日委托人明示「授权定稿 spec 套件」——终稿确权锁定本版。阶段 S3。开发授权未获得。 |
| v1.2 | 2026-12-02 委托人裁决收口：SC-02 硬门保留 spy＋≤8KiB＋无每文件 diff；**移出**轻量接口绝对 ≤100ms（扫描底噪）至 REQ-0156。本条出口以 UAT r1 在修订合同下关闭。阶段 **S5**。 |
## 背景

`/overview`「待处理事项」展示三类交付待办：待补语义、待发布文件、近 30 天无评测。其中「待发布文件」计数来自 `GET /api/diff` 的 `files.length`。

该接口为发布工作台准备了每文件 `diff` 正文与 impact 模型。系统概览却整包取回。规模档约 540 个待发布文件时，浏览器 10 次刷新测得待处理事项就绪 p50 ≈ 1s，且几乎总是卡在 `/api/diff`（p50 ≈ 0.7s，解码体积约 270–390KiB，无可靠 gzip）。

## 闭口层级

- 层级：功能合同
- 本条承诺：系统概览「待处理事项」用轻量摘要取得待发布计数与相关 digest，不为计数下载每文件 diff 正文；发布工作台仍能取得完整 pending 证据；规模档刷新后待处理事项 `primaryReady` 在预算内就绪，计数与完整快照一致。
- 本条出口：SC-01 至 SC-07（**v1.2**）在测试台有跑次且判定通过。
- 不在本条出口：发布内容全量扫描／哈希的绝对墙钟优化（mtime 增量哈希、跨请求快照缓存等——见 **REQ-0156**）；根治 `/api/sources` 全表清单体积、Agent 名册编译从 O(全集) 收成 O(一页)、发布工作台虚拟滚动、绝对全站性能基线、客户现场墙钟、新菜单或页内分页 Tab、可上线。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数不经过系统概览待办区 | 问数路径不变 | ＝ | SC-07 | — |
| P2 治理方 | 打开／刷新概览要等完整 diff，待办区约 1s 才出 | 待办区读轻量摘要，预算内就绪；点进发布工作台仍能看全文 diff | ↑ | SC-01、SC-02、SC-03、SC-04、SC-05 | — |
| P3 运维方 | 同治理方；刷新按钮体感卡顿 | 刷新后待办区更快；健康摘要与 MCP 接入仍可用 | ↑ | SC-01、SC-06 | — |
| P4 管理层 | 不操作该区 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 概览不再为计数拉取每文件 diff | 发布工作台／既有完整 pending 读路径仍返回文件列表与 diff／证据 |
| 轻量摘要省略正文 | 计数与 `pendingDigest`（或合同约定的等价 digest）与完整快照一致；点「打开发布工作台」可核对明细 |

## 范围

路由：`/overview`（系统概览；`Onboarding` 页）。

- 系统概览「待处理事项」中「待发布」条目的数据源改为轻量摘要（独立路径或带明确投影参数的既有路由均可，须在 Plan 写清）。摘要至少包含：待发布文件数、`pendingDigest`（或与现行发布门禁同口径的 digest）、以及页面现有文案所需的最小字段。**不得**包含每文件 `diff` 正文，也不得为组装该摘要而同步读齐全部 evidence diff。
- `buildActionRequiredItems` 的待发布计数改读上述摘要。语义缺口仍可来自既有 `/api/sources`；评测缺口仍可来自 `/api/eval/runs/summary`。本条不要求拆分 sources／eval。
- 发布工作台、发布差异核对、以及任何需要全文 diff／evidence 的入口，继续使用完整 pending 读路径（现行 `GET /api/diff` 或其显式 `view=full`／等价）。完整路径行为不得被摘要投影静默掏空。
- 客户端请求声明接受 `gzip` 或 `br` 时，轻量摘要与完整 `/api/diff`（或等价）响应须带对应 `Content-Encoding`。实现依赖扩 REQ-0145 路径集合式 `onSend` hook（`ADMIN_LIST_COMPRESS_PATHS` 或抽共享路径表）；仓库**无**统一压缩中间件。
- 导航不改。不新增一级分组、二级菜单或页内分页 Tab。不改 `webui/src/app/navigation.ts` 与 `webui/docs/06-navigation-ia.md`。

## 非目标

- 不把 `/api/sources` 收成分页或摘要投影（可另立条目）。
- 不把 Agent identity／roster 再压缩（P1-66／REQ-0145 另账）。
- 不改待处理事项的三类产品文案口径（待补语义／待发布／近 30 天无评测），只改数据获取重量。
- 不删除完整 diff 能力，不强迫工作台改走摘要。
- 不用 lean 空 pending 或腾讯云小数据主张规模通过。

## 验收标准

规模前置：本机 Docker **规模档**，且实例上待发布文件数 **≥ 200**（实测基线约 540；不足则该规模用例 `BLOCKED`，不得降夹具冒充）。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。

- SC-01：从 `/overview` 点击「刷新首页数据」后，「待处理事项」区域 `primaryReady`（标题「待处理事项」可见，且出现待办行或「暂无待处理」类空态，且非「正在加载」）p50 ≤ **300ms**（至少 10 次）。接口耗时另列，不代入该主指标。
- SC-02：同窗轻量摘要解码后体积 ≤ **8KiB**；响应 JSON **不含**任何每文件 `diff` 字段。**「未读全文」**须同时满足：单测 spy 证明不调用 `buildPendingChangedFiles`／`readPublishEvidence(…, "diff")`，以及测试台 OAL-02 跑次形态取证；禁止只靠空字符串或体积伪装。跑次须**分列记录**轻量 `apiMs` 作观测。**绝对 ≤100ms 不再作为本条硬门**（v1.2 委托人裁决：540 档扫描底噪外挂 [REQ-0156](../backlog/entries/REQ-0156-publish-content-scan-hotpath.md)；本条不加跨请求缓存）。
- SC-03：轻量摘要给出的待发布文件数，与同世代完整 pending 读路径的 `files.length`（或 impact `counts.files`）一致；`pendingDigest`（或合同等价 digest）一致。
- SC-04：打开发布工作台（或现行完整 diff 入口）仍能取得至少一条非空 `diff` 正文（当 pending ≥ 1 且该文件有可比较生效版本时）；不得因本条变成「只有计数没有证据」。
- SC-05：客户端 `Accept-Encoding` 含 `gzip` 或 `br` 时，轻量摘要与完整 `/api/diff`（或等价）响应的 `Content-Encoding` 为对应算法之一（跑次抓响应头）。实现路径是扩 REQ-0145 的路径集合式压缩 hook；**不存在**统一压缩中间件可「只验响应头」交差。
- SC-06：系统状态摘要与 MCP 接入区在刷新后仍可用（不因摘要切换而整页错误或永久 pending）。
- SC-07：一次已授权纯 MCP 问数成功。

## 核心流程（伪代码）

```text
打开或刷新 /overview:
  并行发出既有 project／sources／agents／eval 读取（本条不强制改）
  待发布计数改为请求 lightPendingSummary
  actionRegion 等待 sources + lightPendingSummary（不再等待完整 files[].diff）
  用 lightPendingSummary.pendingFileCount 填入 buildActionRequiredItems.pendingPublishFiles

lightPendingSummary 服务端:
  每次请求各自 scanPublishContent + readPublishPendingSnapshot
  （overview 与工作台是独立 HTTP 请求；本条不加跨请求 mtime 快照缓存，故无「天然共用扫描」）
  返回 { pendingFileCount: snapshot.changes.length, pendingDigest, …最小字段 }
  禁止调用 buildPendingChangedFiles／readPublishEvidence(…, "diff") 来拼本响应
  可选：附带 impact.counts 的轻量计数；若附带，不得为摘要再展开全文 diff
  若客户端 Accept-Encoding 含 gzip|br → 经路径集合式 onSend 压缩（扩 REQ-0145 hook，非全局中间件）

完整 pending 读路径（发布工作台等）:
  保持现行：files[] 含 status 与 diff／证据
  不得被 overview 的投影参数污染成默认无 diff
  若客户端 Accept-Encoding 含 gzip|br → 同上路径集合式压缩（须把本路径写入集合）

计数一致性:
  同一 pending 世代内:
    light.pendingFileCount == full.files.length
    light.pendingDigest == full.pendingDigest
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

「待处理事项」「系统概览」「发布工作台」「语义资产」「评测」沿用既有文案。轻量摘要、pending digest 为实现／接口用语，不进入用户可见新概念。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/20-patterns-page-layout.md`
- `webui/docs/design-system/10-components-button.md`

### What This Change Follows

待处理事项继续用现有 `AsyncRegion` 加载／错误／成功态。页头「刷新首页数据」保持现有按钮层级。不新造卡片体系。

### Exceptions (If Any)

无。不新增设计系统组件。

### Follow-up Needed

无。

## 交互合同

- 路由：/overview
- 基准页：/catalog
- 一件事：打开或刷新系统概览时，尽快看到真实的待处理事项计数，并仍能进入发布工作台核对明细。
- 状态：首访：页头可见，待处理事项进入加载或已有摘要；空：三类计数均为 0 时展示既有「无待办」文案；加载：摘要未返回前显示加载，不铺假计数；错误：摘要失败写明原因并可重试；0 条：无待办时写明原因；成功：展示与完整快照一致的计数；部分：系统状态降级提示与待办区可同时可见
- 主动作：页头「刷新首页数据」保持既有一个 primary；待办行内 CTA 不做第二个 primary
- 决定信息：可见待发布文件数（及既有语义／评测条目）；需要正文时走发布工作台
- 术语：待处理事项、发布工作台、语义资产、评测均已登记或沿用产品文案
- 台账：无新台账
- 状态维度：错误与成功、空与成功在同一状态维度不得互相否定

## 元素清单

- E1｜/overview｜首访｜页头｜打开后可见「系统概览」页头与刷新控件
- E2｜/overview｜主动作｜页头｜「刷新首页数据」保持既有一个 primary；待办行内 CTA 不做第二个 primary
- E3｜/overview｜空｜待处理事项｜尚无摘要结果前不展示假计数；首访加载态承接
- E4｜/overview｜加载｜待处理事项｜摘要未返回时显示加载，不显示假的待发布件数
- E5｜/overview｜错误｜待处理事项｜摘要失败写明原因，并可重试
- E6｜/overview｜0 条｜待处理事项｜无待办时沿用既有空态文案
- E7｜/overview｜成功｜待处理事项｜展示与完整快照一致的待发布计数（及既有其他条目）
- E8｜/overview｜部分｜待处理事项｜降级／刷新失败提示与待办内容可同时可见
- E9｜/overview｜决定信息｜待处理事项｜可见待发布件数，并保留进入发布工作台的链接

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
