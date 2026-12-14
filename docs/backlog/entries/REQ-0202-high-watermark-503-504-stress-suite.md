# REQ-0202：503／504 历史故障与高水位可复用压力测试基准套件

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec；阶段码镜像开发台 |
| 稳定 ID | `REQ-0202` |
| 类型 | `需求`（跨版本可复用压测基准与正式 UAT 套件；不改产品运行代码） |
| 优先级 | `P0`（0.40 核心·波次 2·规模闸／常驻跨版本 503／504 高水位压测基准） |
| 阶段 | `S3`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `v0.40.0` |
| 授权边界 | 2026-12-06 委托人明确授权将 503／504 高水位复测清单升级为可复用、带 `runs/` 历史档案的正式 UAT 套件并匹配 Spec；2026-12-07 委托人明示终稿确权（`v1.0`／`S2`），并授权按计划启动隔离环境与夹具预检以及候选达标后的 Tier 1–2；2026-12-13 委托人授权 12:00 起与 REQ-0143 同栈串行执行，并明示「豁免豁免」接受 913 MiB 做诊断重跑。**禁止修改产品运行代码与导航 IA**。2026-12-13 跑次：原跑 `HWS-01` 因 913 MiB→`rss-replace` 记 **FAIL**；豁免后诊断重跑 `HWS-01` **PASS WITH WAIVER／DIAGNOSTIC＋FINDING**（保存落盘、18/18 展示读 200、MCP 26/26；保存后哨兵 `event_loop_max=1270.874ms`）；`HWS-02` 三路重叠写 **BLOCKED**（仅一个行级策略角色）；`HWS-03`、Tier 2／3、AWL 写矩阵 **NOT RUN**。**修复轮**：`computeCompleteImpact` 异步切片、`compileScopedRowGrant` 让出，42/42 测试与 `tsc` 通过；preview `max=461ms`、30s 哨兵 PASS，但保存后哨兵仍 `event_loop_max=1348ms`。[原跑次](../../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-combined-hws-awl.md) · [豁免跑次](../../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-waiver-diagnostic.md)。登记 ≠ 执行；≠ 功能合同收口；≠ 可上线 |

> 2026-12-14 委托人授权按代码与既有跑次修订验收分层和证据复用规则。仅文档，不重建 Docker、不复跑 UAT。S3｜v1.2（2026-12-14 文档复评）。HWS-02 补丁栈通过，07 可写单进程复测通过，未覆盖 split 写入。Tier 1 未全绿，整套 FAIL。

## 来源与背景

- 提出日期／来源：2026-12-06／委托人复盘错题本中反复出现的 `503`／`504` 故障族与用户水位超设计冗余问题，要求将最短必跑清单升级为可复用、带 `runs/` 纵向对比记录的正式 UAT 套件并配对 Spec。
- 历史根因脉络：错题本记录的四类 `503`／`504` 事故（大审计库阻塞事件循环致探针超时 `502/503`、2,000+ 表大目录写窗读 `DISPLAY_SNAPSHOT_BUSY` `503` 与并发写 `PUBLISH_COORDINATOR_BUSY` `503`、多 Agent 共用宽角色重编译占死单事件循环或 OOM、宽角色行级策略页 60s 网关 `504` 与公开 MCP 长 SSE 缓冲 `504`）均与资产／用户水位大幅跃升强相关。
- 既有 UAT 套件按单点功能拆分（`CDP`、`WRC`、`RWD`、`WWZ`、`RPDS`、`AWL`、`T10K`、`BTO`），每次更新后缺少一条专门针对 **「503／504 历史故障签名 × 高水位冗余」** 的分层压测主线与 `runs/` 纵向对比档案。

## 期望方向

- 建立正式 Spec 与配对 UAT 套件 `UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`，按 **`Gate 0 → Tier 1（Day-0 阻断层）→ Tier 2（用户高水位并发与故障混压）→ Tier 3（万表新水位冷启与批量写）`** 分层编排。
- 每次代码更新／镜像重建后可反复执行，将每次结果沉淀到 `suites/high-watermark-503-504-stress/runs/`，形成跨提交的 RSS、写窗耗时、吞吐保有率与冷启耗时趋势对照。
- 接入 `suite-faces.json`（`tier: strict`，覆盖 `webui`／`mcp`／`api` 与 `UAT-MIP` 关联），受 `lint:uat-verdict` 与 `lint:e2e-ledger` 机检保护。

## 受影响画像

- `P1 问数方 ↑`（以高水位并发与故障窗持续压测看守问数不断流、零 `502/503/504`）；
- `P2 治理方 ↑`（以宽角色保存、并发写排队、行级策略 Tab 零 `504` 与大批量启用看守治理主路径）；
- `P3 运维方 ↑`（以全程伴随硬哨兵、冷启探测与 `4C/4Gi` vs `4C/8Gi` 冗余摸高为容量规划提供实证）；
- `P4 管理层 ＝`（不改产品面，仅提供稳定性与冗余演进的可追溯跑次记录）。

## 非目标与边界

- 不修改产品运行代码（WebUI／Proxy／Control Plane／KTX）与导航 IA。
- 不替代任一单一功能套件（`REQ-0171`／`0172`／`0173`／`0143`／`0162`／`0186`／`0189` 等）的功能合同收口。
- 已于 2026-12-07 依委托人指示正式纳入 `v0.40.0` 核心分母（波次 2·规模闸），并继续作为后续版本常驻压测基准复用。

## 关联

- Spec：[lucy-20261206-high-watermark-503-504-stress-suite-spec.md](../../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)
- 测试台：[UAT-SUITE-HIGH-WATERMARK-503-504-STRESS](../../qa/uat/suites/high-watermark-503-504-stress/suite.md) · [INDEX](../../qa/uat/INDEX.md)
- 规模基线：[scale-baseline.md](../../qa/uat/scale-baseline.md)
- 错题本参考：[README.md](../../lessons/README.md) · [2026-12-01-lean-uat-missed-scale-process-stall.md](../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md) · [2026-12-01-fix-day0-probe-deferred-to-night.md](../../lessons/2026-12-01-fix-day0-probe-deferred-to-night.md) · [2026-11-26-large-catalog-role-write-blocks-display-reads.md](../../lessons/2026-11-26-large-catalog-role-write-blocks-display-reads.md)
- 常青需求池：[../README.md](../README.md)
