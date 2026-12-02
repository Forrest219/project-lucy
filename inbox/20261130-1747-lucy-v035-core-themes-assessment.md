# Lucy v0.35 三核心主题定向 Spec 与进度评估（Review）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy v0.35 三核心主题定向 Spec 与进度评估 |
| 文档类型 | Review |
| 版本 | v1.1（2026-11-30 交叉验证修订） |
| 撰写日期 | 2026-11-30 |
| 撰写人 | Codex（KSXC CLI）初稿；Gemini 交叉验证修订 v1.1 |
| 委托人 | xingchen |
| 基于材料 | 分支 `lucy-v0.35`（HEAD `3c4be154`，与远端同步，含截至 18:08 工作树未提交改动）；常青需求池 `docs/backlog/README.md`；范围单 `docs/releases/v0.35.0-scope.md`；各 Spec／Plan 头部「阶段／状态」现值；`docs/backlog/entries/REQ-0119-*`、`REQ-0135-*`、`REQ-0139-*`；`docs/user-guide/integration-mcp-python-java.md` |
| 适用范围 | 供委托人审阅三核心主题（性能／大用量 503／Python-Java API）的定向条目、当前缺口与下一步决策；**不构成开发授权，不构成上线放行，不替代各 Spec 头部与测试台现值** |
| 输出位置 | `project-lucy/inbox/20261130-1747-lucy-v035-core-themes-assessment.md` |

> **v1.1 修订说明（2026-11-30 18:08）**：将基线从 `46f90af4` 对齐至当前 HEAD `3c4be154` 及工作树现值；更正 `REQ-0132`／`REQ-0133` 为「已获授权并升至 S3、工作树施工中」；修正 `REQ-030-099` 现状描述；撤回关于 `REQ-0139`「触发条件未量化」的误报；补齐遗漏的 `REQ-0135`、`REQ-030-108`、`REQ-0122`／`0124`／`0125` 以及 `v0.35.0-scope.md` 滞后风险。

## 1. 评估背景与方法

- 委托人界定的本分支三核心任务：① 性能（WebUI 与 MCP 问询）；② 大用量下的配置（含 WebUI 503 阻塞）；③ Agent 接 MCP 之外的 Python／Java API 支持。
- 方法：以常青需求池为需求台 SOT、各 Spec 头部「阶段」为开发漏斗唯一事实源（需求池「漏斗阶段」列为同码镜像），结合当前 Git HEAD 与工作树未提交改动逐条交叉核对；范围与阻断项对照 `v0.35.0-scope.md`（并标注其与常青池的同步偏差）。
- 口径提醒：本仓治理下 **S5（功能合同收口）≠ UAT PASS ≠ 可上线**。本文「已收口」指 S5／`X_REL`，不声称已上线。

## 2. 结论速览

- **主题 1（性能）**：门禁主项 `REQ-030-099`（P1-78，发布阻断项）停在 **S3**。测试基建、CI／发布门禁与 `SEED_ONLY` 候选基线均已落地，但 `releaseReady=false`、`LATEST.json` 尚未转正（缺 `LONG_FOLLOW` 非 exact oracle、SOAK 实跑、两次无人值守日跑，且首轮 C50 warm initialize P50 超预算），因此尚不能作为正式放行裁判。
- **主题 2（大用量 503）**：分三段。第一段（角色写窗口 `REQ-0117`、UI 防卡死 `REQ-0131`、`target-3m` 压测基建 `REQ-0138`）均已 **S5**；P0 主仗 **`REQ-0132`（配置写期间全站零 503）与 `REQ-0133`（大目录冷启动／`lucy_catalog` 长尾／追踪分片清理）已获终稿确权与开发授权并升至 S3**，配对 Plan 已立且正在工作树进行代码与单测实现（尚未提交，UAT NOT RUN）。
- **主题 3（Python／Java API）**：`REQ-0119`（S5）交付了接入指引（`docs/user-guide/integration-mcp-python-java.md`），并把「官方 SDK、REST 查数 API」明确写入非目标。**本条不是没做完，而是从未立项**。

一句话：三主题均非「已完成」，其中主题 1 缺正式转正基线、主题 2 主仗已开工在途（待提交与 UAT 收口，且需同步发版范围单）、主题 3 缺立项。

## 3. 主题 1：性能（WebUI + MCP 问询）

### 3.1 定向条目（现值）

| 稳定 ID | 历史别名 | 内容 | 阶段 | 目标版本 |
|---|---|---|---|---|
| REQ-030-099 | P1-78 | MCP 问询端到端性能基准与持续门禁（仅测量与判定） | **S3** | v0.35.0（阻断项，`X_REL` 轨） |
| REQ-030-100 | P1-79 | 长追问题组（性能专用，≥20 轮单进程长链） | S3 | v0.35.0 |
| REQ-030-096 | P1-75 | MCP 握手、Agent 名册读取长尾治理＋WebUI 全部页面（含二级 tab）无 503 | S3 | v0.35.0 |
| REQ-030-034 | P1-13 | 发版性能基线与相对不回退（WebUI＋MCP） | `X_REL`（已绑定本列车取证指针） | — |
| REQ-030-088 | P1-67 | 用户旅程性能门禁（API／WebUI；MCP 已移交 P1-78） | S1 | — |
| REQ-0135 | — | 宽权限 Agent `Visible Scope` 摘要模式与长追问墙钟韧性（横跨主题 1／2） | S1 | — |

已收口（S5）的配套修复与门禁基建：`REQ-030-042`（重读路径与探针减负）、`REQ-030-052`（全页面事件循环排查）、`REQ-030-058`（MCP 体验韧性）、`REQ-030-079`／`REQ-030-087`（角色与名册读取投影）、`REQ-030-108`（P1-87，CI 触发分支改 `lucy-v0.35` 且正式性能基线迁出 `inbox/`）、`REQ-0122`／`REQ-0124`／`REQ-0125`（慢数仓问询预算、真明细不填充与长会话续窗）。

### 3.2 判断

- **裁判基建已成形，但正式放行基线未转正**：`REQ-030-099` 已有 345 例单测、PR／Daily／Release CI 接线（`mcp-inquiry-performance-gate.mjs`）和冻结预算，且已跑出 `SEED_ONLY` 候选基线（`mip-mwwwsrq0-k8cgto`，2,920 次尝试 0 意外拒绝，唯一 FAIL 为 C50 warm initialize P50 316／234ms vs 200ms）。但在补齐 `LONG_FOLLOW` 非 exact oracle、完成 SOAK 与两次无人值守日跑并把 `LATEST.json` 转正前，仍无法给出正式「不回退」放行判定。
- **跨主题瓶颈仍在途**：`REQ-030-096`（S3）横跨长尾治理与全页面无 503（X3／X4／X5 已有代码落地，X0 矩阵待非作者复核，X2／X6 混压 UAT 未做）；`REQ-0135`（S1）直指 3,000+ 表握手膨胀与 300s 墙钟超线（正是 P1-78 `LONG_FOLLOW` 试点失败原因之一），目前尚未立项。

## 4. 主题 2：大用量配置 / WebUI 503 阻塞

### 4.1 定向条目（现值）

| 稳定 ID | 内容 | 阶段 | 备注 |
|---|---|---|---|
| REQ-0117 | 大目录创建 2000+ 表角色时 WebUI 报 503 | S5 | 已收口；错题本 `2026-11-26-large-catalog-role-write-blocks-display-reads`；目标版本 `—` |
| REQ-0131 | 大目录 Role 配置（2,000–3,000 表）UI 防卡死与 N+1 消除 | S5 | 已收口（2026-11-30，`3c4be154`）；虚拟化＋批量读 API，UAT-PDS-08 PASS；目标版本 `—` |
| REQ-0138 | Target-3M 规模基线扩档、双档容量测绘与 DOM 压测基建 | S5 | 已收口（2026-11-30，`2c51b0dd`）；为 0132／0133 提供测量基建；目标版本 `—` |
| **REQ-0132** | **大目录配置写期间 WebUI 零 503 与目录 I/O 降噪** | **S3（P0，工作树未提交）** | **2026-11-30 已获终稿确权＋开发授权**（v1.0）；配对 Plan 已立；已改 `display-snapshot.ts`／`row-policy*.ts`／`epoch-counters.ts` 并修订 P1-75 附录 A；UAT NOT RUN |
| **REQ-0133** | **大目录冷启动、`lucy_catalog` 长尾与审计追踪分片清理** | **S3（P0，工作树未提交）** | **2026-11-30 已获终稿确权＋开发授权**（v1.0）；配对 Plan 已立（Phase A/B/C 独立验收）；已建 `policy-snapshot.ts`／`policy-warmup.ts` 并改 `acl.ts`／`mcp-proxy.ts`／`trace/evidence.ts`；UAT NOT RUN |
| REQ-030-096 | WebUI 全部页面无 503（兼属主题 1） | S3 | 在途；附录 A `write_pending` 合同已于工作树挂接 REQ-0132 修订指针 |
| REQ-030-103／105 | MCP 数据面舱壁隔离；公共入口静态隔离 | S5／S5 | 容量隔离地基已收 |
| REQ-030-083／068 | 重任务容量控制；满量重建期探针预算 | S4／S5 | — |

后续梯队（均 S1 未启动）：`REQ-0134`（控制面域锁拆分／目录级增量重载／KTX 平滑切换）、`REQ-0135`（宽权限 Agent 摘要模式与长追问墙钟韧性，兼属主题 1）、`REQ-0136`（审计与追踪写入异步化）；`REQ-0139`（状态外置 PostgreSQL＋多副本）为条件触发型条目，当前**明确暂缓**，且**已在正文量化触发门禁**（`REQ-0131`–`0136` 全落地后，在 `REQ-0138` 的 `2C/2Gi` 与 `4C/8Gi` 两档均无法满足 P1-78 预算与 30s 平均返回时长时触发；若 `4C/8Gi` 单副本实测留有 ≥2× 吞吐余量则继续顺延）。

### 4.2 判断

- 已收口段落解决的是「角色写窗口单点」「前端防卡死」与「3M 压测夹具」；**配置写期间的全站零 503（0132）与冷启动／catalog 长尾（0133）已经进入 S3 施工阶段**，当前核心不再是「等授权」，而是推进实现完成、提交合入并跑通 `target-3m` 下的 UAT 门禁。
- 需关注列车口径同步：`REQ-0117`、`REQ-0131`、`REQ-0132`、`REQ-0133`、`REQ-0138` 在常青池中 `目标版本` 均为 `—`，尚未正式登记进 `v0.35.0-scope.md`。

## 5. 主题 3：Python／Java API 支持

- 唯一定向条目 `REQ-0119`（S5，测试台 PASS）：SC-11 交付 **Python／Java MCP 接入与限流指引**（`docs/user-guide/integration-mcp-python-java.md`，含最小示例、`workloadClass=integration` 打标 SOP、水位表与退避纪律），并**显著标注「非官方 SDK」**。
- 其非目标原文排除：官方语言 SDK（PyPI／Maven）、REST 查数 API（`lucy_query`）（本轮亦不做 WebUI↔MCP 进程拆分）。
- **结论**：真正的「Python／Java SDK 或 REST 数据 API」在需求池无立项条目。若委托人的意图是「提供正式 API／SDK 而不只是接入指引」，需新走流程：入池登记 → 独立 Spec → 终稿确权 → 开发授权。这是三主题中唯一尚未起跑的。

## 6. 当前身处位置（截至 `3c4be154`＋18:08 工作树）

- 分支 `lucy-v0.35` 与 `origin/lucy-v0.35` 同步，HEAD 为 `3c4be154`（2026-11-30 17:07，`REQ-0131`／`P1-87` S5 收口；前一提交 `2c51b0dd` 为 `REQ-0138` S5 收口），`VERSION = 0.35.0`；范围单状态 S1（未切正式 tag，`gitSha = PENDING`）。
- 工作树当前处于活跃开发态：包含 `REQ-0132` 与 `REQ-0133` 的 Spec v1.0、配对 Plan、常青池 S3 同步、`P1-75` 附录 A 修订以及对应的服务端代码与单测改动（均未 commit）；此外尚有 `webui/_recon*.mjs` 等未跟踪临时脚本，按项目约定应归 `inbox/` 或清理。
- 发版范围单存在滞后：`docs/releases/v0.35.0-scope.md` 停在 `2026-11-26`，其拉取清单中仍列为「在途」的 `REQ-030-097`、`REQ-030-102`、`REQ-030-108`–`112` 在常青池均已 S5；同时主题 2 核心条目（`REQ-0117`、`REQ-0131`–`0133`、`REQ-0138`）尚未挂入本列车范围单。
- 发布阻断项六条现值：`REQ-030-025`（S1）、`REQ-030-026`（S1）、`REQ-030-028`（S1）、`REQ-030-099`（S3）、`REQ-030-104`（S1，K8s 假活自愈）、`REQ-0115`（S1，ClickHouse/DuckDB 开放）。

## 7. 主题—条目—阶段速查图（文字备份见第 3–5 节表格）

```mermaid
mindmap
  root((v0.35 三核心主题))
    性能 WebUI 与 MCP
      REQ-030-099 S3 基线待转正 阻断项
      REQ-030-100 S3 长追问题组
      REQ-030-096 S3 长尾与全站无503
      REQ-030-034 X_REL 取证已绑定
      REQ-030-108 S5 门禁速赢
      REQ-0135 S1 宽权限与墙钟
    大用量 503 阻塞
      REQ-0117 S5 角色写窗口
      REQ-0131 S5 UI 防卡死
      REQ-0138 S5 3M 压测基建
      REQ-0132 S3 施工中 零503
      REQ-0133 S3 施工中 冷启动与长尾
      REQ-0139 S1 暂缓 已量化触发门禁
    Python-Java API
      REQ-0119 S5 仅接入指引
      官方SDK 未立项
      REST 查数 API 未立项
```

## 8. 风险与建议（供审阅决策，均不构成授权）

| # | 风险 | 建议动作 |
|---|---|---|
| R1 | 性能正式放行基线未转正：099 停 S3（`releaseReady=false`），C50 warm initialize 仍超线 | 补齐 `LONG_FOLLOW` 非 exact oracle、执行 SOAK 与两次无人值守日跑、攻克 C50 warm initialize P50 超线以转正 `LATEST.json`，联动收口 100 与 096 |
| R2 | 0132／0133 已在工作树施工但未提交与 UAT，且未挂入发版范围单 | 确认工作树主责会话避免并发冲突；收口 0132／0133 实现与 `target-3m` UAT，并把 `REQ-0131`–`0133`、`REQ-0138` 同步更新至 `v0.35.0-scope.md` |
| R3 | 集成方期待缺口：只有指引、无 SDK／REST API | 委托人明确意图；若要正式 API／SDK，先入池登记新需求再走立项流程 |
| R4 | 宽权限大目录长追问风险未闭环（`REQ-0135` 停 S1）且 `v0.35.0-scope.md` 滞后 | 评估是否推进 `REQ-0135` 立项以闭合 3,000+ 表握手膨胀与 300s 墙钟超线；同步刷新 `v0.35.0-scope.md` 消除与常青池的状态漂移（注：`REQ-0139` 正文已量化触发门禁，暂无需补标准） |

## 9. 核对清单（材料指针）

- 需求台 SOT：`docs/backlog/README.md`；单条正文：`docs/backlog/entries/REQ-0119-integration-mcp-capacity-backpressure.md`、`docs/backlog/entries/REQ-0135-visible-scope-summary-and-long-followup-wall.md`、`docs/backlog/entries/REQ-0139-state-externalization-and-multi-replica-ha.md`
- 发版范围与阻断项：`docs/releases/v0.35.0-scope.md`
- 阶段现值（Spec／Plan 头部）：`docs/specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md`、`docs/specs/lucy-20261123-interactive-read-resilience-spec.md`、`docs/specs/lucy-20261123-long-followup-question-pack-spec.md`、`docs/specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md`、`docs/plans/lucy-20261130-write-window-zero-503-and-io-relief-plan.md`、`docs/specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md`、`docs/plans/lucy-20261130-cold-start-catalog-tail-and-trace-purge-plan.md`、`docs/specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md`、`docs/specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md`、`docs/specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md`
- Python／Java 接入指引：`docs/user-guide/integration-mcp-python-java.md`
- 错题本：`docs/lessons/2026-11-26-large-catalog-role-write-blocks-display-reads.md`
