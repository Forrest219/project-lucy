# 高压稳定性加固 Spec（503／504 故障族的工作量上限、准入与隔离）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 高压稳定性加固 Spec |
| 文档类型 / 版本 | Spec（功能合同，伞形编排）／**v0.5** |
| 日期 / 目标版本 | 2026-12-07／`v0.40.0` |
| 功能编号 / 优先级 | **REQ-0213**／**P0**（0.40 核心·波次 2·规模闸挂靠） |
| 台账号 | 无。挂常青需求池 `REQ-0213` |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（v0.4，2026-12-08 快赢）。测试台 [UAT-SUITE-HIGH-PRESSURE-HARDENING](../qa/uat/suites/high-pressure-hardening/suite.md) **PASS WITH FINDINGS**（[0dd5bb6a-b3-qw](../qa/uat/suites/high-pressure-hardening/runs/2026-12-08-0dd5bb6a-b3-qw/report.md)；B4 双不开工附数据；叉口 A）。[收口记录](../reviews/2026-12-08-req0213-s5-closure-record.md)。≠ 可上线 |
| 收口范围 | SC-01～SC-12 均有判定（含 B4「不开工，附数据」与约定 FINDINGS）；不含合入主干、规模闸关门、`REQ-0202` 整套 S5 |
| 授权边界 | B0–B3 已确权并取证；B4 按数据门控不开工（无需改运行代码）；快赢叉口 A／HPH-08 FINDINGS 经委托人 2026-12-08 批准；子代理不得私改本 Spec |
| 需求来源 | [REQ-0213](../backlog/entries/REQ-0213-high-pressure-hardening.md)；[20261204 问题反馈](../backlog/entries/REQ-0213-high-pressure-hardening.md#来源与背景)（客户 0.35 行级策略页 504）；[REQ-0202](../backlog/entries/REQ-0202-high-watermark-503-504-stress-suite.md)；[单次 PATCH 剖析](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md) |
| 实施主体 | `webui/src/lib/rowPolicy*`、`webui/server/admin/row-policy*`、`webui/server/runtime/heavy-work-capacity.ts`、`webui/server/proxy/mcp-proxy.ts`；第 7～11 项由各自 Spec 承载 |
| 配对计划 | [`docs/plans/lucy-20261207-high-pressure-hardening-plan.md`](../plans/lucy-20261207-high-pressure-hardening-plan.md) |
| 测试台 | [`UAT-SUITE-HIGH-PRESSURE-HARDENING`](../qa/uat/suites/high-pressure-hardening/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.5 | 2026-12-09：按[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §7.1 与 §7.2 F-01，§3 加「去向」列：SC-01–SC-09、SC-12 的合同与验收逐字迁往新所有者的具名 SC；B1–B3 代码在 `feat/hph-*` 分支、未合入 `lucy-v0.41`，按 D2 由新所有者重做，本条证据仅作参照；SC-10、SC-11 不迁移。阶段与状态行不改 |
| v0.4 | 2026-12-08：快赢收口升 S5。B3 候选 `0dd5bb6a`＋B1/B2 拼图；测试台 PASS WITH FINDINGS；B4 T9/T10 不开工附数据；台账提交 `a294dfc2`（`lucy-v0.40`）；见 [收口记录](../reviews/2026-12-08-req0213-s5-closure-record.md) |
| v0.3 | 2026-12-07：B2 取证落盘（`feat/hph-b2-int` `621fa6aa`，ksxc APPROVED）。跑次见 [`2026-12-07-621fa6aa-b2`](../qa/uat/suites/high-pressure-hardening/runs/2026-12-07-621fa6aa-b2/report.md)。阶段仍为 `S3｜实施部分落地`，待委托人确权 B3 |
| v0.2 | 2026-12-07：B1 实施与隔离 Docker 取证完成（`feat/hph-b1-int` `f83fa719`，含 `SC-01`/`SC-02`/`SC-03`+H-C/`SC-04`/`SC-11`/`SC-12`+H-B）；跑次见 [`2026-12-07-f83fa719-b1`](../qa/uat/suites/high-pressure-hardening/runs/2026-12-07-f83fa719-b1/report.md)；推进至 `S3｜实施部分落地`，待委托人确权 B2 |
| v0.1-draft | 2026-12-07：B1 确权冻结阈值（请求预算 25 秒；交互重活通道运行 2／等待 8／等待上限 5 秒；超预算 `408 REQUEST_BUDGET_EXCEEDED`）。伞形 Spec 初稿。定义 `SC-01`–`SC-12` 与批次 B1–B4；第 1～6、12 项合同写于本文，第 7～11 项指向原 Spec 的补充章节。草案阈值需在 B1 确权时冻结 |

## 闭口层级

- 层级：功能合同
- 本条承诺：把一次管理操作或一次 MCP 握手所能占用事件循环与上游的工作量，限定在「有上限、可排队、可中止、可合并」的范围内；失败时用 Lucy 自己的结构化错误一次到位，而不是被外层网关超时后重试放大。覆盖客户现场与历史上的 503／504 故障族。
- 本条出口：`SC-01`–`SC-12`（映射套件 `HPH-01`–`HPH-12`）。第 5、10 项为数据门控项，按 B3 数据决定是否开工；不开工则登记「不开工，附数据」，不算失败。
- 不在本条出口：KTX 引擎池化（`REQ-0139`）；探针路径与 Helm 超时；导航 IA；12/04 反馈中的明细粒度与来源歧义缺陷；客户 K8s 出包与现场复测；宣称可上线。
- 上线关系：本条收口不表示可上线；本条收口也不表示 0.40 核心完成。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条新增两条用户可见错误文案：请求预算耗尽（提示稍后重试并带请求编号）与任务较多（沿用既有 `WORKLOAD_CAPACITY_BUSY` 文案「任务较多，请稍后重试。」）。预算耗尽文案在 B1 实施前登记进术语标准，措辞草案为「本次计算耗时过长，已停止。请稍后重试，或缩小范围。（请求编号：…）」。`交互重活`、`同键合并`、`分道准入` 为内部工程术语，不出现在 UI。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条复用现有行级策略页的加载态、错误态与「重试」按钮，只改变失败后是否自动重试及错误文案的来源。
- 不改变：页面路由、页头动作、表单控件、空态、确认面与按钮层级。导航 IA 不动。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号） | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 管理端重预览或写入占满事件循环时，同窗 MCP 握手排队数十秒、查询顶到期限 | 重活被准入与截止限住，同窗握手与问数不被拖垮 | ↑ | `SC-03`、`SC-06`、`SC-07`、`SC-08` | — |
| P2 治理方 | 宽角色行级策略页卡 60 秒后 504，页面再转圈数分钟，服务端算 4 遍 | 一次失败即显示原因与重试；同一草稿不重复计算；超限排队而非拖垮全站 | ↑ | `SC-01`、`SC-02`、`SC-03`、`SC-04`、`SC-09` | — |
| P3 运维方 | 事件循环 p99 数秒致探针超时、Pod 被摘；进程替换难归因 | 重活有上限与计数；连续负载替换有同编排归因报告 | ↑ | `SC-03`、`SC-05`、`SC-08`、`SC-12` | — |
| P4 管理层 | 504／503 反复，稳定性缺乏证据 | 每批在 `runs/` 留证，数据门控项有明确开工判据 | ＝ | `SC-01`–`SC-12` | — |

无 `↓` 项。准入类约束的合法逃生路径见下一节。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 合法治理员的主任务是否仍可完成？ | 是。单个用户单次打开宽角色、预览、保存必须一次通过；准入上限不得在单用户串行场景触发 `429`。 |
| 2 | 拒绝／限流是否有逃生路径？ | 是。`429` 带 `Retry-After` 且前台保留草稿；预算耗尽返回可重试错误并建议缩小范围（单表 `requestedOnly`）。 |
| 3 | 验收是否同时覆盖约束生效与合法用户可用？ | 是。每个用例分「超限被限」与「单用户合法一次通过」两臂，MCP 同窗事实行必验。 |
| 4 | 是否可能把合法 MCP 问数变成不可用？ | 不得。`SC-06` 分道准入不得降低单 Token 合法单并发的成功率，C20→C50 吞吐保有率 ≥ 90%。 |

## 1. 机制与证据

| 观察 | 代码事实（2026-12-07 核对 `lucy-v0.40`） | 对应项 |
|---|---|---|
| 一次 504 变成数分钟转圈 | `webui/src/app/App.tsx` 为默认 `new QueryClient()`；`rowPolicyPreview.ts` 与 `RoleRowPolicyPanel.tsx` 的批量模板查询均未关闭重试 | `SC-01` |
| 服务端先于网关不会失败 | `row-policy-routes.ts` 预览仅在客户端断开时中止；`templates/batch` 无自有截止 | `SC-02` |
| 多人或多标签同时打开宽角色会占满事件循环 | `heavy-work-capacity.ts` 只管 `audit_rebuild`／`audit_export`／`schema_discovery`，预览与模板批量不受并发限制 | `SC-03` |
| 同一草稿重复算 | 只有请求内 `roleCompileMemo`，无跨请求合并 | `SC-04` |
| `livez` 也要等 1.5–3 秒 | 权限编译与全量 YAML 摘要仍在主循环；worker 仅用于 YAML 解析、Agent 统计、审计重建、追踪维护 | `SC-05` |
| `initialize` 叠加 38–148 秒 | `mcp-proxy.ts` 仅 `UPSTREAM_INITIALIZE_MAX_CONCURRENT=20`、`QUESTION_BUDGET_ABS_EXEC_MS=120_000` | `SC-06` |
| 连续负载 RSS 越线 | fix6／fix7 跑次两次进程替换，仅记为风险，无同编排对照 | `SC-12` |

## 2. 核心流程（伪代码）

```text
// SC-02 + SC-03 + SC-04：交互重活入口（预览、模板批量）
handleInteractiveHeavy(request, key, compute):
  budget = REQUEST_BUDGET_MS            // 草案 25 000，必须小于网关 60 000
  signal = abortAfter(budget, request.clientGone)
  inflight = singleFlight.get(key)      // key = 操作者 + 角色 + 候选摘要 + 模式 + 表集摘要
  if inflight: return await inflight    // SC-04：合并计算；previewProof 仍按请求各自签发
  permit = interactiveLane.acquire(waitMax = 5 000, queueMax = 8, runMax = 2)
  if permit is busy: return 429 WORKLOAD_CAPACITY_BUSY + Retry-After   // SC-03
  try:
    result = await singleFlight.run(key, () => compute(signal))
    return result
  catch BudgetExceeded:
    return 408 REQUEST_BUDGET_EXCEEDED + Retry-After + requestId        // SC-02，Lucy JSON，非网关 HTML
  finally:
    permit.release()

// SC-01：前端
onRowPolicyHeavyPostError(error):
  retry = false                          // 重 POST 不自动重试
  show(userFacingApiErrorMessage(error)) + 显示「重试」按钮               // 由用户决定
  keep(draft)

// SC-06：MCP 上游分道
admitUpstream(call, token):
  lane = classify(call)                  // initialize／目录 | 查询 | 读表
  if lane.running(token) >= PER_TOKEN_CAP[lane]: queue(token, lane, queueBudget)
  if queue timeout: return 结构化可重试错误，不占上游
```

## 3. 验收项矩阵（`SC-01`–`SC-12`）

阈值为草案，B1 确权时冻结。统一基线：隔离 Docker、`split + WAL`、`target-3m`、`2C/4Gi`，全程伴随 `stability-sentinel --mode=gate`；WebUI 臂用真实前台 Chrome `1920×1080`，浏览器耗时与 API 耗时分列；同窗必验纯 MCP 事实行。

| SC | 套件用例 | 批次 | 合同 | 通过门槛 | 去向（v0.5，统一架构合同 §7.1） |
|---|---|---|---|---|---|
| **SC-01** | `HPH-01` | B1 | 行级策略页的 `preview-row-policy` 与 `templates/batch` 失败后不自动重试，批量模板请求携带 `AbortSignal`；不改全局 `QueryClient` 默认值 | 注入 504／503 后该类请求只发 1 次；响应到达 1 秒内出现失败态与「重试」；点「重试」恰发 1 次；单用户合法打开宽角色一次成功 | 前端重试纪律→ REQ-030-096 SC-11（F-02）；服务端取消路径→ REQ-0171 SC-11。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-02** | `HPH-02` | B1 | 预览与模板批量设请求级预算（草案 25 秒）；超时协作中止，返回 `408 REQUEST_BUDGET_EXCEEDED`（Lucy JSON，带 `Retry-After` 与请求编号）。选 `408` 以免计入网关 `502/503/504` 哨兵；最终状态码在确权时冻结 | 超大夹具下零网关 504；中止后控制面 RSS 在 30 秒内回落；合法 200 表预览仍 200 且不被预算误杀 | REQ-0171 SC-11「重型读预算与协作中止」（GOV3-09b）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-03** | `HPH-03` | B1 | 新增独立「交互重活」通道，不与 `audit_*`／`schema_discovery` 共用 `HEAVY_MAX_RUNNING_TOTAL=2`（运行 2、等待 8、等待上限 5 秒，超出返回 `429 WORKLOAD_CAPACITY_BUSY`）；同时补齐 split 剖面的 576 MiB `controlAdmissionPaused` 拦截覆盖（H-C）：暂停期间除既有治理 GET 外，对重治理 POST／变更（`preview-row-policy`、`setup-wizard`、`.../preview`、`SPLIT_WAL_ROLE_DESCRIPTION_WRITE`、`SPLIT_WAL_MUTATIONS`）同样返回 `429 WORKLOAD_CAPACITY_BUSY`＋`Retry-After`，不拦登录／引导、`access-write-status` 查询、探针与纯 MCP 数据面 | 6 路并发宽角色预览：超限者 `429`＋`Retry-After`，已受理者均 `200`；暂停标记置位时重 POST／PATCH 返回 `429`、清除后恢复 `200`；同窗列表读 `DISPLAY_SNAPSHOT_BUSY` = 0；单用户串行零 `429` | REQ-0171 SC-10「统一准入」（GOV3-03）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-04** | `HPH-04` | B1 | 同键（操作者、角色、候选摘要、模式、表集摘要）并发请求合并为一次计算；`previewProof` 仍按请求各自签发，不跨操作者共享 | 5 并发同键预览：编译与目录读取各 1 次；各自拿到独立 `previewProof`；不同键互不合并 | REQ-0172 SC2-06（WRC2-06）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-05** | `HPH-05` | B4（数据门控） | 权限编译与全量摘要移入 `worker_threads`，复用 `yaml-parse-async.ts` 模式 | 仅当 B3 后 HWS-05 的 `eventLoop.p99Ms` 仍 > 250 ms 才开工；开工后 p99 ≤ 250 ms，`livez` 在重预览期间 ≤ 500 ms | REQ-0172 SC2-20（条件 SC）。B4 未开工、无代码；"B3 后"前置改挂 REQ-0172 SC2-18 与 REQ-0171 SC-12 |
| **SC-06** | `HPH-06` | B3 | MCP 上游按 `initialize`／目录、查询、读表分道准入，加每 Token 并发上限与排队预算；不做引擎池化 | HWS-04 的 C20→C50：数据面 `502/503/504` = 0，故障窗吞吐保有率 ≥ 90%；单 Token 合法单并发成功率不降 | REQ-0171 SC-12「数据面分道准入」。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-07** | `HPH-07` | B2 | 写入只读、只解析一次权威快照（D171-07），合同写于 [REQ-0171 Spec §D171-07](lucy-20261202-control-data-plane-decoupling-spec.md) | 整份访问配置的全量处理次数由 11 降到 ≤ 2；冷底线写窗进程树峰值 RSS < 576 MiB、连续 10 轮写入零替换；新增「预览暴发后底线」臂（85 次暖预览 → 空闲回落 → 严格保存，追踪行固定 ≤ 500,000）零进程替换 | REQ-0173 SC-09「整份文档读写去重」（HPH-07 作参照）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-08** | `HPH-08` | B2 | 冷启动全量编译与目录重载分批让出（D171-06），合同写于 REQ-0171 Spec §D171-06 | `target-10k` 冷启动一次就绪，零 `webui-replace`／`startup_deadline`；对应 HWS-06 | REQ-0173 SC-10「冷启动分批与编译后 manifest」（HPH-08 作参照）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-09** | `HPH-09` | B3 | 预览按「角色到成员」索引求影响面，逐表循环分片让出（依赖 `SC-02`～`SC-04` 已合入），合同写于 [REQ-0172 Spec §预览摘要化](lucy-20261202-wide-role-cartesian-elimination-spec.md) | 暖预览 P95 ≤ 1.5 秒（沿用 WRC SC-03）；预览期间 `eventLoop.p99Ms` ≤ 250 ms | REQ-0172 v2 §5.7、SC2-18（WRC2-01、06）。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |
| **SC-10** | `HPH-10` | B4（数据门控） | 快确认权威证明与锁内计时，按 [快确认 Plan](../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md) | 仅当 B2 后 HWS-02 并发写仍排队超时、且有真实发布基线夹具才开工；锁内 P95 ≤ 100 ms、40 个有效样本 | 不迁移：快确认 Plan（数据门控） |
| **SC-11** | `HPH-11` | B1 | 推断问询补算已按 [REQ-030-059 Spec §8](lucy-20261117-inferred-turn-rebuild-yield-spec.md) 实现分页与分片。本条只在 0.40 候选上复测，不重复开发；复测失败再修 | 百万行审计冷补算期间 `eventLoop.p99Ms` ≤ 250 ms，`readyz` 100% `200`（对应 HWS-05）。失败则登记缺陷并另行授权 | 不迁移：REQ-030-059（既有所有者） |
| **SC-12** | `HPH-12` | B1 | 连续负载 RSS 越线诊断归因，并收口已确权的写尾 helper 保护小项（H-B／T2b）：写响应关闭后设短静默窗（5 秒），且 `background-slot` 在 split 主进程自身 RSS 达软上限（450 MiB）时延后周期性 helper 子进程（受既有 `MAX_DEFERRED_TICKS` 防饿死兜底约束） | 归因报告指明替换阶段与归属；写后静默窗与 RSS 软门控单测通过；「预览暴发后底线 → 严格保存」同编排对照下写尾不再叠启 helper 子进程（追踪行固定 ≤ 500,000） | REQ-0171 SC-13「后台软门与写尾静默窗」。代码未合入 `lucy-v0.41`，按 D2 由所有者重做 |

## 4. 批次编排与关口

| 批次 | 内容 | 开工条件 | 出口 |
|---|---|---|---|
| B0 | 本 Spec 套件（文档） | 已授权 | 委托人确权 B1 |
| B1 | `SC-01`～`SC-04`、`SC-11` 复测、`SC-12` 诊断 | B1 范围确权 | `typecheck`、`test:equivalence` 绿；串行跑 HWS-01／03 与 `HPH-01`～`HPH-04`；委托人确权 B2 |
| B2 | `SC-07`、`SC-08`（REQ-0171） | B2 确权 | 串行跑 HWS-01／02／06；委托人确权 B3 |
| B3 | `SC-09`、`SC-06` | B3 确权，`SC-02`～`SC-04` 已合入 | 完整跑 REQ-0202 Tier 1–2 作为数据闸 |
| B4 | `SC-05`、`SC-10`（数据门控） | B3 数据达到各自开工判据，并获确权 | 不满足判据则登记「不开工，附数据」 |

每批结束同步三台账：Spec 状态行、需求池阶段码、测试台 `runs/` 与 `INDEX.md`。

## 5. 风险

- 准入上限偏紧会误伤合法单用户操作；每个用例必含「单用户一次通过」臂。
- `SC-04` 合并若误跨操作者会泄漏 `previewProof`；键必须含操作者与身份。
- `408` 与客户端、网关对该状态码的处理需在 B1 前核对；不通过则改选 `429` 子码或 `503` 并同步调整哨兵口径。
- `SC-05`、`SC-10` 改动大、风险高，因此设为数据门控，宁可不做也不先做。
