# 发布内容扫描热路径（文件级增量哈希）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 发布内容扫描热路径（文件级增量哈希） |
| 文档类型 | Spec |
| 版本 | v1.0.1（定稿实施基线） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [REQ-0150 收口](../reviews/2026-12-02-req0150-s5-closure-record.md)；[oal-r1](../qa/uat/suites/overview-action-light/runs/2026-12-01-cursor-oal-r1.md)；[REQ-0156 S1 评审 R1](../reviews/2026-12-02-req0156-spec-review-round1.md)；[定稿确权／开发授权](../reviews/2026-12-02-req0156-v1-authorization.md)；授权复核反对意见处置；委托人 2026-12-02 明示「授权优化和定稿 Spec／Plan」 |
| 适用范围 | 功能合同。**定稿实施基线＝本版 v1.0.1**。终稿已确权；**优化开发授权已获得**（可改运行代码）。≠ UAT PASS；≠ 功能合同收口；≠ 可上线 |
| 输出位置 | docs/specs/lucy-20261202-publish-content-scan-hotpath-spec.md |
| 稳定 ID | REQ-0156 |
| 台账号 | 无 |
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收（2026-12-05）。终稿已确权；开发授权已获得（委托人 2026-12-02「授权优化」）。实现已落地。规模档 UAT PASS（[pcs-r1](../qa/uat/suites/publish-content-scan-hotpath/runs/2026-12-02-cursor-pcs-r1.md)，PCS-01–07）。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 终稿确权、授权复核处置与**优化开发授权**均已发生（见 [授权记录](../reviews/2026-12-02-req0156-v1-authorization.md)）。设计以本版为冻结基线；实现中若触发 SC-01 本底＞30ms 回议闸，须委托人另批改硬门，不得静默放宽。UAT 跑次另安排；收口须核心 SC 全绿（SC-06 附带，见下） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-02 自 REQ-0150 差集入池起草。候选方向：mtime+size 增量哈希与／或进程内短快照缓存。绝对墙钟硬门待终稿钉死。 |
| v0.2 | 2026-12-02 按 [评审 R1](../reviews/2026-12-02-req0156-spec-review-round1.md) 修订：淘汰短 TTL／内容根 mtime；收敛为带 racy 防护的文件级增量哈希；写前／发布核验强制旁路；`diff-summary` 与 `diff` 共享增量层；补齐画像 §5.1；纳入串行 I/O／baseline 双读；强化 SC-01–SC-03 测试口径。 |
| v0.2.1 | 2026-12-02 同步调用链探查：仅 `/overview` 与 `/publish/workbench` 触达；白名单纳入 `GET /api/publish-workbench/evidence` 与 `GET /api/semantic-assets/plans/:validationId`；划清四读写热路径 vs 三处强制旁路；理性框定 overview 整页刷新预期。 |
| v1.0 | 2026-12-02 定稿：SC-01 热命中 p50 ≤40ms **且** ≤同窗冷扫 p50 的 50%；`RACY_WINDOW_MS=2000`；清理 Design System 文案；登记 `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`；终稿确权＋开发授权 → **S3**。 |
| v1.0.1 | 2026-12-02 授权复核：`computeManualReindexExecutionSets` 纳入旁路；L3755／L3867 显式允许命中；冷扫同窗同 n=15；SC-06 降为附带回归；SC-01 加「纯 540×stat 本底＞30ms → 回委托人」闸，**不**预先放宽 40ms。同日委托人明示「授权优化和定稿 Spec／Plan」→ **定稿实施基线**，优化开发可开工。 |

## 背景

[REQ-0150](../backlog/entries/REQ-0150-overview-action-required-light-read.md) 已收口：系统概览「待处理事项」改读 `GET /api/diff-summary`（解码约 166B，spy 证明不读每文件 diff），规模档 `primaryReady` p50≈254ms 达标。

轻量路径仍每次执行 `scanPublishContent`：遍历内容树并对**每个**接受文件做 `stat`＋`readFile`＋整文件 SHA-256，再经 `readPublishPendingSnapshot` 与 baseline 比对。UAT r1 轻量接口墙钟 p50≈**101ms**。REQ-0150 v1.2 已将该绝对预算外挂本条。

现行实现额外开销（评审 R1／调用链探查实查）：

- `walkContentDir`（`publish-workbench-state.ts` L288–323）对规模档约 540 文件**全串行** `stat`＋`readFile`＋SHA-256。
- `readPublishPendingSnapshot`（同文件 L638–639）先 `readPublishBaselineIssue` 读解析 `baseline.json`，再 `readPublishBaseline` 再读解析一次。
- `readPublishEvidence`（`publish-impact.ts` L187）在未传入 `scan` 时每次 `scanPublishContent` 全量重扫；`GET /api/publish-workbench/evidence`（`index.ts` ≈L1840）当前未复用既有 scan → 工作台每点开一条证据即全量扫约 540 文件。

## 闭口层级

- 层级：功能合同
- 本条承诺：在**不破坏** pending 计数／`pendingDigest` 与完整 `/api/diff` 同世代一致性的前提下，降低发布内容扫描在**白名单只读热路径**（见下节）上的墙钟；写前／漂移／reindex 复核强制旁路。
- 本条出口：测试台套件 `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH` 中 **SC-01–SC-05、SC-07** 跑次判定通过；**SC-06** 为附带主路径回归（红时不得单独否本条收口，须证为本变更引入的回归）。
- 不在本条出口：重开 REQ-0150「概览不得为计数拉全文 diff」；把 `/overview` 整页五路并行（sources／agents／eval 等）整体压进 100ms（oal-r1：diff-summary 单接口≈101ms，但浏览器 duration p50≈243ms／`primaryReady`≈254ms——本条只降扫描底噪与争用，不承诺整页 ≤100ms）；导航 IA；客户现场墙钟；可上线。
- 上线关系：本条收口不表示可上线

## WebUI 影响面（白名单）

沿 `scanPublishContent`／`readPublishPendingSnapshot` → 后端路由 → 前端组件完整调用链：**仅 2 个 WebUI 页面**触达本机制。全局顶栏／侧边栏以及语义层、Wiki、连接管理、权限、审计、评测、发布历史等**其余页面均不触达**。

| 页面（路由） | 前端调用点与接口 | 触发场景 | 接入后效果 | 收益 |
|---|---|---|---|---|
| 系统概览（`/overview`，别名 `/onboarding`） | `Onboarding.tsx` → `GET /api/diff-summary` | 首屏、点「刷新首页数据」 | 该接口几乎全部耗时在 `scanPublishContent`（oal-r1 单接口 p50≈101ms）；热命中大幅压低墙钟并减轻首页并发 I/O／CPU 争用 | **高（主受益）** |
| 发布工作台（`/publish/workbench`）— 单条证据 | `PublishImpactReview.tsx`（挂于 `PublishSyncConfirmDrawer`／`PublishBatchPlanPanel`）→ `GET /api/publish-workbench/evidence?ref=...` | 确认抽屉或批量计划里每点开 1 条证据 | 现行每点一条即全量重扫；纳入热路径后逐条看证据延迟明显下降 | **高（隐藏大受益）** |
| 发布工作台 — 主列表与批量计划 | `PublishWorkbench.tsx` → `GET /api/diff`；`PublishBatchPlanPanel.tsx` → `GET /api/semantic-assets/plans/:validationId` | 进入工作台、刷新待发布、打开暂存批量计划 | 可省每次约 ~100ms 全量扫描；大头仍在 `buildPendingChangedFiles`／`buildPublishImpact` | **中（部分受益）** |
| 发布工作台 — 校验与发布提交 | `PublishWorkbench.tsx` → `POST /api/validate-changed`；`POST /api/semantic-assets/reindex` | 「校验待发布」「同步索引并生效」 | validate 大头在 `validateSource`；reindex 大头在 KTX 重建，且窗口内复核必须强一致 | **低／写前禁缓存** |

**可共享增量哈希的只读路径（4）**：`GET /api/diff-summary`、`GET /api/diff`、`GET /api/publish-workbench/evidence`、`GET /api/semantic-assets/plans/:validationId`。其中 `diff-summary` 与 `diff` 必须同层，避免同世代 `pendingDigest` 漂移。

**必须强制旁路的强一致路径（3）**：`capturePublishConsumption`、`detectPublishConsumptionDrift`、`POST /api/semantic-assets/reindex` 窗口内 `confirmedPendingDigest` 二次核验。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md) §2、§4.1、§5.1–5.3。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数不经发布扫描热路径；MCP 工具面独立 | 问数路径不变 | ＝ | SC-06；未触碰 MCP 问数主路径（`lucy_query`／Proxy `tools/call` 面，见 `webui/server` MCP／query 路由） | — |
| P2 治理方 | 概览已轻量，但连续刷新仍每次全量读哈希；工作台完整证据仍可用 | **P2·语义口径面**：内容未变时热路径显著更快；内容变更后计数／digest 仍与工作台一致；**P2·权限授权面**未触碰 | ↑（P2·语义口径面 ↑／P2·权限授权面 ＝） | SC-01、SC-02、SC-03、SC-04；语义口径面＝发布扫描／概览待办（`publish-workbench-state.ts`／`/api/diff-summary`）；权限授权面未改 `access.yaml`／ACL／行策略 | — |
| P3 运维方 | 运行观察可看到轻量接口墙钟；交付运维（出包／升级）不经本扫描 | **P3·运行观察面**：热路径加速可观测且不破坏发布证据；**P3·交付运维面**未触碰 | P3·运行观察面 ↑／P3·交付运维面 ＝ | 运行观察：SC-01、SC-04、SC-05（`/api/diff-summary` 墙钟与 gzip）；交付运维：未改 Helm／compose／出包／备份恢复路径 | — |
| P4 管理层 | 管理层报表／对外口径不经发布扫描热路径 | 无新增管理口径；报表路径不变 | ＝ | 未触碰管理层报表／对外口径消费面（概览「待处理事项」计数加速不改变口径叙事字段；不经本扫描热路径的审计摘要／覆盖率报表） | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 热路径用文件级增量哈希减少重复读盘与整文件哈希 | 内容变更后，摘要与完整 `/api/diff` 仍同世代一致；错误不得假装「无待办」 |
| 读失败／truncated／problems 结果**永不**进入可复用缓存 | 调用方仍见 incomplete／problems；可强制旁路做完整扫描（写前／漂移／reindex 复核路径默认旁路） |
| 热路径可不每次整文件哈希 | 发布工作台完整 pending／非空 diff 仍可用（SC-04）；写前核验路径强制全量重读，保住已证实消费不变量 |

## 范围

- **选定方案（已定稿）**：进程内**文件级增量哈希缓存**。
  - 键：规范化逻辑路径（相对内容根）。
  - 校验元组：`mtimeMs`＋`ctimeMs`＋`size`＋`ino`（均来自 `stat`）。
  - 命中：元组一致 → 复用已缓存 SHA-256 digest，跳过 `readFile`。
  - **Racy-window 防护**：当文件 `mtimeMs` 距当前时间小于 **`RACY_WINDOW_MS = 2000`** 时，**强制** `readFile`＋重算 SHA-256，防止低精度挂载盘或同秒内「等字节长度覆写」假命中（类比 Git index；覆盖 Docker bind mount 1s 精度跨秒边界）。
- **共享层（只读白名单 4 处）**：下列接口走同一套受 racy 防护的文件级增量哈希（默认不旁路）：
  1. `GET /api/diff-summary`
  2. `GET /api/diff`（与 1 **必须**同层，同世代 `pendingDigest`）
  3. `GET /api/publish-workbench/evidence`（经 `readPublishEvidence`；未传入既有 `scan` 时亦须命中同一增量层，禁止每点一条证据全量冷扫）
  4. `GET /api/semantic-assets/plans/:validationId`（经 `readPublishPendingSnapshot`）
- **强制旁路（写前／发布核验，4 处）**：下列路径调用 `scanPublishContent`（或等价）时**必须** `bypassCache: true`（全量重读算哈希），不得复用热路径缓存：
  1. `capturePublishConsumption`（`publish-workbench-state.ts` ≈L819）
  2. `detectPublishConsumptionDrift`（≈L889）
  3. `POST /api/semantic-assets/reindex` 窗口内对 `confirmedPendingDigest` 的二次核验（`index.ts` ≈L3672 经 `readPublishPendingSnapshot`）
  4. `computeManualReindexExecutionSets`（`index.ts` ≈L395：用 pending 快照决定手动 reindex **执行确认集**——写前决策读，与 L3672 同属强一致防线，不得只旁路二次核验而放行前置决策）
- **显式允许命中（reindex 附属读，2 处）**：下列调用**允许**走增量哈希热缓存（须在 SC-03 旁路审计单测中与强制旁路点并列断言归属，禁止实现者猜测）：
  1. `index.ts` ≈L3755（reindex 成功后写历史记录取绑定文件列表）：只影响 `/publish/history` 展示；内容未在索引窗内被本路径改写。
  2. `index.ts` ≈L3867（reindex 完成后响应 `after` 快照）：文件 digest 仍可由热缓存复用；`pendingDigest`／`baselineGeneration` 由现读 baseline 现算，命中文件缓存反而正确。
- **工程约束**：
  - 缓存外层键绑定 **`contentPaths.configDir`（优先）**，并与 `projectRoot` 一并隔离，防止同 `projectRoot` 切换内容根或单测传入自定义 `contentPaths` 时跨目录误命中。
  - 设最大条目上限，防止长期运行内存泄漏。
  - **绝不**缓存带 `problems` 或 `truncated:true` 的扫描结果。
  - 同缓存隔离键下冷扫并发须 **in-flight 合并**，避免多标签页惊群。
  - 热命中后仍应对文件做受控并发 `stat`（如 `mapLimit`），避免 540 次全串行 `stat` 拖慢 bind mount。**实现第一步须单独量「纯 ≥540 次受控并发 stat」本底墙钟**；若本底 **＞30ms**，**禁止**为凑 SC-01 的 40ms 而削弱校验元组／racy／旁路正确性——须回委托人重议绝对硬门后再继续优化。
  - `readPublishPendingSnapshot` 合并 `baseline.json` 的重复读取解析为单次（现行 L638–639）。
- 正确性：`pendingFileCount`／`pendingDigest` 与同世代完整 pending 读路径一致；不得因加速出现少报／多报或过期 digest 被当成现网。
- 规模档：本机 Docker 规模档，待发布文件数 ≥ 200（基线约 540）。
- 导航不改。

## 非目标

- 不重开 REQ-0150 已收口合同。
- 不默认把 `/api/sources`、Agent 名册、eval summary 收进本条。
- **不采用**短 TTL 整快照缓存（TTL 窗口内改文件必然脏命中，与 SC-02／「不接受少报／多报」直接矛盾）。
- **不采用**仅依赖内容根目录 `mtime` 的失效令牌（POSIX 下原地覆写已有文件或改深层子目录可不更新根目录 mtime，必然漏检）。
- 不引入跨进程／跨副本分布式缓存（本条默认单进程内存态，除非终稿另批）。
- 不改发布工作台产品文案与证据阅读合同。

## 验收标准

规模前置同 REQ-0150／oal-r1：本机 Docker 规模档，pending≥200（基线约 540）。真实前台浏览器取证若触及 WebUI 可见面则强制（CONVENTIONS）。与浏览器耗时分列。套件：`UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`。

- SC-01（墙钟，冷／热分列；硬门已钉死）：
  - **冷扫**：清空进程内增量缓存后，轻量摘要 `apiMs` **同窗同 n=15**（冷扫无 warmup；首波即计入）。oal-r1 冷扫参考 ≈101ms。
  - **热命中**：内容未变时，gzip 同窗 **warmup 2 + n=15**；热命中 `apiMs` **p50 ≤ 40ms 且 ≤ 同窗冷扫 p50 的 50%**（两条件同时满足）。
  - 报告须分列冷扫 p50／热命中 p50，禁止只报混合窗。不把 `/overview` 整页 `primaryReady` 当本条硬门。
  - **实测回议闸**：实现期先量纯 ≥540 次受控并发 `stat` 本底；若本底 ＞30ms，暂停凑数优化，回委托人重议 40ms 绝对门（相对 50% 条件可暂保留）。
- SC-02（一致性边界，四类必测＋原「改一文件」）：
  1. 修改至少 1 个纳入扫描的业务文件后，下一次轻量摘要的 `pendingFileCount`／`pendingDigest` 与完整 `/api/diff` 一致，且相对变更前 digest 有变化。
  2. **新增**纳入扫描的业务文件 → digest／计数变化且与完整路径一致。
  3. **删除**已纳入扫描的业务文件 → 同上。
  4. **同字节长度**快速原地覆写（落在 racy 窗口内）→ 不得假命中旧 digest；与完整路径一致。除真实写盘外，须有**可控时钟**单测：元数据看似未变但 `now - mtimeMs < 2000` 时 racy 分支强制重读。
  5. 发布推进 `baselineGeneration` 后，pending 归零（或与完整路径同世代的零待办），证明缓存未钉死旧 pending。
- SC-03（无假零＋写前旁路）：
  - 加速路径不得把不完整扫描或过期快照伪装成「无待办」／`complete:true` 的假零；失败或 incomplete 须可观测。
  - **单测**：断言强制旁路 4 处（含 `computeManualReindexExecutionSets` 与 reindex `confirmedPendingDigest` 复核）**不会**复用热路径增量缓存；并断言 L3755／L3867 **允许**命中（归属显式，禁止漏标）。
- SC-04：发布工作台或完整 `/api/diff` 在 pending≥1 且有可比较生效版本时仍能取得至少一条非空 diff。
- SC-05：客户端声明 gzip／br 时，轻量摘要仍带 `Content-Encoding`（不回退 REQ-0150 SC-05）。
- SC-06（**附带主路径回归**）：一次已授权纯 MCP 问数成功。本条**未改** MCP 问数路径；SC-06 红**不得单独**否决本条功能合同收口——须另证为本变更引入的回归（指纹／对照）后再计入本条出口失败。
- SC-07（evidence 热路径）：内容未变时，连续打开 ≥2 条（或同条重复打开）`GET /api/publish-workbench/evidence` **不得**每次触发全量冷扫；须命中同一增量哈希层（单测可 spy `scanPublishContent`／读盘次数；规模档可观测墙钟相对冷扫显著下降）。不承诺整页工作台打开时间腰斩。

## 核心流程（伪代码）

```text
文件级增量哈希（唯一方案）:
  walk 内容树（受控并发 stat；可选 mapLimit）
  对每个文件:
    key = normalize(logicalPath)
    meta = { mtimeMs, ctimeMs, size, ino }
    if cache[projectRoot][key] matches meta
       AND now - mtimeMs >= 2000  // RACY_WINDOW_MS
       → 复用 cached digest
    else
       → readFile + sha256，写回 cache（仅成功完整读）
  聚合 PublishContentScan
  再 computePendingDigest / changes（与现行同口径）

只读白名单（共享增量层）:
  GET /api/diff-summary
  GET /api/diff                    → 与 summary 同世代 pendingDigest
  GET /api/publish-workbench/evidence
  GET /api/semantic-assets/plans/:validationId

强制旁路:
  capturePublishConsumption /
  detectPublishConsumptionDrift /
  reindex confirmedPendingDigest 复核 /
  computeManualReindexExecutionSets (L395)
    → scanPublishContent(..., { bypassCache: true })

显式允许命中:
  reindex 历史绑定列表 (L3755) /
  reindex 响应 after 快照 (L3867)

工程:
  不缓存 problems／truncated 结果
  按 projectRoot 隔离；max entries；in-flight 冷扫合并
  readPublishPendingSnapshot：baseline.json 单次读取

失败:
  缓存损坏／不一致 → 回退全量扫或显式 incomplete，禁止假零（SC-03）
```

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: none.

「待处理事项」「发布工作台」沿用既有文案。增量哈希为实现用语，不进入用户可见新概念。

## Design System Compliance

### Referenced Specs

- 无新增页面或组件。

### What This Change Follows

不改既有布局与控件，沿用既有页面与下方交互合同 E1–E4。

### Exceptions (If Any)

无。

### Follow-up Needed

若后续引入可见「扫描中／缓存命中」类文案，须另补 Terminology 与交互合同修订。

## 交互合同

- 路由：/overview、/publish/workbench
- 基准页：/catalog
- 一件事：内容未变时更快拿到真实待发布计数；内容变后计数与工作台仍一致。
- 状态：首访：不适用：沿用既有页面入口；空：不适用：沿用既有空态；加载：不适用：本条不新增加载交互；错误：缺失或不完整结果沿用既有失败反馈；0 条：不适用：规模档必做为非空变更；成功：概览计数真实且工作台可读完整 diff；部分：不适用：不完整结果按错误处理
- 主动作：沿用既有页面动作与 primary 层级；不做新增主动作。
- 决定信息：待发布件数仍须真实；不得因缓存显示过期零。
- 术语：沿用已登记的产品文案。
- 台账：无新台账
- 状态维度：错误与成功互斥，同一状态维度不得互相否定。

## 元素清单

- E1｜/overview｜成功｜待处理事项｜热路径加速后仍展示与完整快照一致的待发布计数
- E2｜/overview｜错误｜待处理事项｜不得把不完整结果或失败伪装成无待办
- E3｜/publish/workbench｜成功｜变更详情｜仍能看到至少一条非空 diff（前置满足时）
- E4｜/publish/workbench｜证据正文｜变更详情｜连续打开证据不因每次全量冷扫而明显卡顿（SC-07）
- E5｜/overview｜主动作｜刷新首页数据｜沿用现有入口与动作层级
- E6｜/overview｜决定信息｜待发布计数｜展示可核对的待发布文件数
- E7｜/publish/workbench｜错误｜变更详情｜证据不可读时沿用现有失败反馈，不能展示成空 diff
- E8｜/publish/workbench｜主动作｜变更条目｜沿用点击查看详情的动作
- E9｜/publish/workbench｜决定信息｜证据正文｜可核对当前内容和已生效版本的差异

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
