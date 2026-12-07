# v0.40 在途条目推进到 S5：依赖关系与分批计划

| 字段 | 内容 |
|---|---|
| 文档类型 | 路线图／治理编排文档（不是功能 Spec，不授权实现） |
| 版本 / 日期 | v0.13 / 2026-12-07 |
| 状态 | 草案（v0.14，2026-12-08）：分析产物，不授权开发。v0.14：`REQ-0192` 按干净候选 r4 收口 S5（PASS WITH FINDINGS），移出在途，在途 22 行 → 21 行。v0.13 更正统计：`REQ-0162`／`0196`／`0115` 已 S5 收口（UAT PASS，证据落盘），不再计入在途，移入 §4.1；在途由 25 行更正为 22 行。自 v0.11 起：`REQ-0161` 升 S5（PASS WITH GAP，已合入 `e4d726af`）；`REQ-0191` SQLite [r4](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md) 严格 PASS 升 S5，连接闸现行 **4/5**；`REQ-0197` Hive 已合入 `dd28cea5`（委托人明示准予，越过原纪律，记 D10）但仍 NOT RUN；新纳入 `REQ-0213` 高压加固（B1 已落地、未入范围单）；波次 1 余 `0171`／`0172`／`0173` 仍 FAIL（水位修复已入主干，`dcadf9a` 上 Gate A 主体通过、WRC-03 与追加负载未过）；`REQ-0162`／`0196`／`0115` 台账已 S5、待提交。分批建议与 §6 决策 D1–D10 待委托人裁定。≠ 开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本文件仅做依赖分析与分批编排，不替代单条需求的终稿确权、开发授权或 UAT 判定；不改任何 Spec 阶段码与常青池目标版本 |
| 撰写人 | Cursor Agent（v0.1／v0.3／v0.5）；Antigravity（v0.2 审阅升级／v0.4／v0.8 进度刷新）；Cursor Agent（v0.9 状态对账／v0.10 依赖图改版／v0.11 阶段码与台账对账／v0.12 在途状态再对账） |
| 委托人 | xingchen |
| 基于材料 | [常青需求池](../backlog/README.md)（目标版本 `v0.40.0` 33 行）、[归档池](../backlog/archive.md)（`0123`/`030-110`/`030-102` 3 条 0.35 补证全部沉降）、[v0.40.0 范围单](../releases/v0.40.0-scope.md) v0.11（17 条统一收口清单，现余 `10/17` 未判）、各 Spec 头部「阶段」、[测试台 INDEX](../qa/uat/INDEX.md)、[数据库支持矩阵](../governance/database-support-matrix.md)、[0.40 核心方向](lucy-20261204-lucy-0-40-core-direction.md) §4.3／§5.5、[Roadmap Checklist](lucy-20261204-lucy-0-40-roadmap-progress-checklist.md)（`pm:gaps` 实时输出）、[G-SUITE 收口执行 Plan](../plans/lucy-20261206-g-suite-closure-execution-plan.md) D 步、[WRC01 修复 Plan](../plans/lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) v1.2、[0.35 遗留处置单](lucy-20261206-stalled-intermediate-stage-triage.md) 第 7 节、[REQ-0197 Plan](../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) v1.0、[REQ-0212 正文](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)、[作战进度板](lucy-20261203-s2-s3-s4-dependency-progress.md)、[WAL 灌数错题](../lessons/2026-12-06-gday0-uat-runbook-findings.md)、[SQLite Finding 2 诊断](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-finding2-diagnosis.md)、[BTO r2 跑次](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md)、[SQL Server r1 跑次](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md)、[ClickHouse/DuckDB r1 跑次](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md)、[QLA r3 跑次（未提交）](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-06-cursor-qla-r3/report.md)、[WRC Gate A v3c 复验](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-v3c-wrc-bind-narrow-cycle/report.md)、[PATCH 分段剖析](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md)、[REQ-0171 缺陷登记 D171-01…05](../backlog/entries/REQ-0171-control-data-plane-decoupling.md)；分支 `lucy-v0.40` @ `dd28cea5`（v0.12 对账）＋ 工作区未提交改动 ＋ 活跃工作树 `fix/control-plane-rss-watermark`（`39c2db18`）／`feat/req0171-wave4a`（`e62c2c0b`） |
| 适用范围 | 0.40 锁仓前，把目标版本为 `v0.40.0` 的在途条目分批推进到 S5（或明确去向）的排期决策 |
| 输出位置 | `docs/roadmap/lucy-20261206-v040-s5-batch-plan.md`；交互版 Canvas 副本 [`assets/lucy-20261206-v040-s5-batch-plan.canvas.tsx`](assets/lucy-20261206-v040-s5-batch-plan.canvas.tsx) |
| 变更 | v0.14（2026-12-08）：`REQ-0192` r4（`d24b6c2f` `gitDirty=false`，接受 kscc）升 S5，移出 §4 在途表，计入 §4.1；在途 22 → 21。v0.13（2026-12-07 22:40）：① 更正统计：`REQ-0162`／`0196`／`0115` 为 S5（UAT PASS，证据已落盘，2026-12-07 收口），移出在途表与批 0，计入 §4.1；在途 25 行 → 22 行，批 0 仅余 `REQ-0192` 登记与三条台账提交（不计在途）。② 复核 `0171`／`0172`／`0173`：仓库现值仍为 S4／FAIL（Spec 头部与 INDEX 一致），本版未改判。v0.12（2026-12-07 22:01）：① 按 `lucy-v0.40 @ dd28cea5` 再对账：`REQ-0161` 升 S5（PASS WITH GAP）、`REQ-0191` 升 S5（r4 严格 PASS）、`REQ-0197` 合入主干（仍 NOT RUN）、`REQ-0213` 纳入（B1 落地，未入范围单）；`REQ-0172` 改按 `dcadf9a` 结果（Gate A 主体过、WRC-03 未过）；`REQ-0171` 改按 `750f43bc`（CDP-01 BLOCKED）；`REQ-0170` 改按 `55181`；`REQ-0202` Gate A 主体过、阶段 S3；`REQ-0148` 取证缺口 BLOCKED；② 水位分支 `39c2db18` 更正为已入主干（v0.11 误写为待合入）；③ 新增 D9（0213 范围与 B2 授权口径不一致）、D10（0197 越序合入追认）；D1 改写为现行剩余问题。v0.11（2026-12-07 11:40）：依赖图阶段码改为 Spec 头部原值；对账 `REQ-0115` 台账与雷达。v0.10（2026-12-07 11:32）：依赖图改版（Spec 编号首行、子项 `▸`、拆分合并框、状态图例）。v0.9（2026-12-07 11:29）：状态对账修订。v0.8（2026-12-07 10:15）：按 `61126d37` 全面对账刷新。v0.7 及以前见 git 历史。

## 概览

本轮清账提交（`1a9132c2` ＋ `e1707630` ＋ `8bd72fc6`）已累计收口 **9 条**，零前置项 **9/9 全部清零**：`REQ-0187` 完成 S5 文书收口；`REQ-0129`、`REQ-0130`、`REQ-030-101`、`REQ-0167`、`REQ-0185` 全部升 S5；已随 `v0.35.0` 交付的 3 条补证项（`REQ-0123`、`REQ-030-110`、`REQ-030-102`）已**全部**补证通过并沉降 [归档池](../backlog/archive.md)，`GAP-LEGACY-CLOSEOUT` 未判定数由 `17/17` 降至 **`10/17`**。

同时，两条关键并行分支已完成实机 PASS 并合入 `lucy-v0.40` 主干：
- **`160e5945`（`fix/v040-b4-0162-target10k`）**：彻底排除 `target-10k` 2C/4Gi 冷启 `webui-replace`／`startup_deadline`／health flaky 与 `XL=0` 风险，且 `REQ-0162` `bto-r2` 在干净候选（`gitDirty=false`）上 `BTO-R0`＋`BTO-01..08` 全 9 项 **PASS**；
- **`61126d37`（`feat/v040-p2-connectors-0196-0115`）**：`REQ-0196`（SQL Server）与 `REQ-0115`（ClickHouse／DuckDB）双套件在干净候选（`gitDirty=false`）上均拿到**严格 PASS**（零 Finding），并已将 3 类引擎在支持矩阵晋级 `verified`；工作区同时清理了 `data-sources.html` 对 Oracle／Athena 的过度承诺。

按台账现值（2026-12-08，`lucy-v0.40 @ d24b6c2f`），`v0.40.0` 目标共 **34 行**：S5 精确 **10 行**（含 `0161`、`0191`、`0162`、`0196`、`0115`、`0192`），S5.func **5 行**（其中 `0148`、`030-091` 为缺证），其余 **19 行**在途。本计划 §4 列 **21 行** ＝ 19 在途 ＋ 2 条 S5.func 缺证；`0162`／`0196`／`0115`／`0192` 已 S5 收口，不计在途。新纳入的 `REQ-0213` 为伞形高压加固，B1 已落地。

结论有三点：

1. **`0162`／`0196`／`0115` 已 S5 收口（UAT PASS，证据落盘），不再计在途；仅差台账提交。** 批 0 另需登记 `0192`。连接闸现行雷达 4/5，`GAP-CONN-PREMATURE` 已清零。
2. **波次 1 仍是唯一核心大阻塞（余 3 条 FAIL）。** 水位修复 `39c2db18` 已入主干；`dcadf9a` 上 Gate A 主体（WRC-01／02）通过，但 WRC-03 缺权威证明、追加负载仍两次 RSS 替换；`0171`（CDP-01 注入面 BLOCKED）与 `0173` 仍 FAIL。`0161` 已 S5（PASS WITH GAP）。顺序不变：批 1 出口 → 批 2A（WRC → CDP → RWD）→ 批 2B。
3. **连接闸 4/4 已全部严格 PASS（Hive 已移至 `v0.45.0`）。** 2026-12-08 委托人授权将 `REQ-0197`（Hive）移至 `v0.45.0` 上线，不再要求 `0.40` 上线；0.40 连接闸 4 类引擎（SQLite／SQL Server／ClickHouse／DuckDB）均已严格 PASS，`REQ-0190` 仅待文书闭口。

各条现值以 Spec 头部和测试台 INDEX 为准，本文件是 2026-12-07 22:01（`lucy-v0.40 @ dd28cea5` ＋ 工作区未提交改动）的快照；条数与池口径依赖未提交工作区（`0162`／`0196`／`0115` 台账收口、`data-sources.html` 清理等）。

## 1. 范围与口径

- 范围：常青池目标版本 `v0.40.0` 在途条目（§4 列 21 行，含新纳入的 `REQ-0213`；已去掉已 S5 的 `REQ-0161`、`REQ-0191`、`REQ-0162`、`REQ-0196`、`REQ-0115`、`REQ-0192`）。0.35 补证 3 条已全部清账沉降归档，不再占名额。
- 「推进到 S5」按 [DEVELOPMENT「开发台漏斗阶段码」](../governance/DEVELOPMENT.md) 的 S5 准入：测试台必做套件实测 PASS、PASS WITH GAP 或 PASS WITH FINDINGS，且 `runs/` 有落盘证据；工程门禁类可用单测或实测出口。
- 核心闸口径比 S5 更严：连接闸只认严格 PASS（委托人 2026-12-06 确认）；体验闸要求 B 档（`target-10k`）真实前台浏览器复验；规模闸除 `REQ-0162` 现行 2k–5k 合同外，还要求 ≥8k 升档合同、后台进程有界、宽角色 ≥5,000 表达标与 `REQ-0202` 压测全套 PASS。
- 0.40 准入纪律：波次 1 四条核心底座测试台未全绿前，禁止向非核心条目发放新的开发授权。已有开发授权的条目只复测，不受影响；若因安全缺陷须破例（如 `REQ-0183` G08），须委托人明示豁免。

## 2. 依赖关系

```mermaid
flowchart LR
  WR["REQ-0172 ▸ Plan v1.2<br/>WRC01 修复＋水位分支<br/>Plan v1.2｜水位已入主干"]
  AG["REQ-0171 ▸ D171-01／05<br/>守卫与注入面缺陷<br/>已修｜待实机复验"]
  F07B["REQ-0161 ▸ LCR-07B<br/>故障注入夹具<br/>缺夹具｜BLOCKED"]
  K10["REQ-0186<br/>target-10k 规模夹具<br/>S5｜PASS"]
  C10K["REQ-0186 ▸ b1 冷启遗留<br/>target-10k 冷启稳定<br/>已排雷｜160e5945"]
  U8K["待入池 ▸ 挂靠 REQ-0162<br/>≥8k 升档合同<br/>无 Spec 编号｜D4 待决"]
  S02["REQ-0191 ▸ SQLITE-02<br/>只读徽标前台复验<br/>修复已合入｜r4 PASS"]
  R212["REQ-0212<br/>明细依赖同步<br/>S0｜无 Spec"]

  N0172["REQ-0172<br/>宽角色去笛卡尔积<br/>S4｜WRC FAIL"]
  N0171["REQ-0171<br/>控制面与数据面隔离<br/>S4｜CDP FAIL"]
  N0173["REQ-0173<br/>运行路径去重<br/>S4｜RWD FAIL"]
  N0161["REQ-0161<br/>lucy_config 控制面 Role<br/>S5｜PASS WITH GAP"]
  N0143["REQ-0143<br/>授权写入不拖死进程<br/>S4｜AWL FAIL"]
  N0148["REQ-0148<br/>发布后装载新口径<br/>S5.func｜SPX BLOCKED"]
  N096["REQ-030-096<br/>交互读韧性<br/>S4.2｜READ-RES FAIL"]
  N098["REQ-030-098<br/>默认采用业务上下文<br/>S4.1｜PASS WITH GAP"]
  N082["REQ-030-082<br/>探针纯内存<br/>S4｜CORE-AVAIL FAIL"]
  N083["REQ-030-083<br/>重任务容量控制<br/>S4｜CORE-AVAIL FAIL"]
  N084["REQ-030-084<br/>关停排空<br/>S4｜CORE-AVAIL FAIL"]
  N090["REQ-030-090<br/>热重载在途保护<br/>S4｜CORE-AVAIL FAIL"]
  N091["REQ-030-091<br/>语义写入有界等待<br/>S5.func｜CORE-AVAIL FAIL"]
  W1{{"闸口 ▸ 波次 1 全绿<br/>依赖 REQ-0171·0172·0173·0161"}}
  N0170["REQ-0170<br/>企业三档角色<br/>S4｜AOC NOT PASS"]
  N099["REQ-030-099<br/>MCP 问询性能基准<br/>S4｜SEED_ONLY"]
  N0128["REQ-0128<br/>query-bind 失败追溯<br/>S1｜未授权"]
  N028["REQ-030-028<br/>物理新鲜度合同<br/>S1｜未授权"]
  N0187["REQ-0187<br/>B 档体验总册<br/>S5｜PASS（总册）"]
  UX{{"闸口 ▸ 体验闸 B 档复验<br/>依赖 REQ-0186·0187·0143"}}
  N0162["REQ-0162<br/>大批量选表写韧性<br/>S5*｜PASS（未提交）"]
  N0202["REQ-0202<br/>503／504 压测基准<br/>S3｜NOT RUN"]
  N0191["REQ-0191<br/>SQLite 闭环<br/>S5｜PASS"]
  N0196["REQ-0196<br/>SQL Server 闭环<br/>S5*｜严格 PASS（未提交）"]
  N0115["REQ-0115<br/>ClickHouse／DuckDB<br/>S5*｜严格 PASS（未提交）"]
  N0197["REQ-0197<br/>Hive 实机认证（已合入）<br/>S3｜NOT RUN"]
  N0213["REQ-0213<br/>高压稳定性加固（伞形）<br/>S3｜NOT PASS"]
  N0190["REQ-0190<br/>连接闸伞形总册<br/>S1｜由子项承载"]

  WR --> N0172
  WR --> N0171
  WR --> N0173
  WR --> N0143
  WR -.-> N0148
  AG --> N0171
  F07B --> N0170
  N0161 --> N0170
  N0171 --> N0143
  N0171 --> N096
  N096 --> N098
  N0171 -.-> N082
  N0171 -.-> N083
  N0171 -.-> N084
  N0171 -.-> N090
  N0171 -.-> N091
  N0171 -.-> N099
  N0171 --> W1
  N0172 --> W1
  N0173 --> W1
  N0161 --> W1
  W1 --> N0128
  W1 --> N028
  W1 --> N0170
  W1 -.-> UX
  W1 --> N0202
  K10 --> N0162
  C10K -.-> N0162
  U8K -.-> N0162
  K10 --> N0202
  C10K -.-> N0202
  N0162 --> N0202
  K10 --> UX
  C10K -.-> UX
  N0143 --> UX
  N0187 --> UX
  S02 --> N0191
  R212 -.-> N0191
  N0191 --> N0190
  N0196 --> N0190
  N0115 --> N0190
  N0197 --> N0190
  N0171 --> N0197
  N0197 -.-> N028
  N0171 -.-> N0213
  N0213 -.-> N0202

  classDef done fill:#dcfce7,stroke:#16a34a,color:#111
  classDef fail fill:#fee2e2,stroke:#dc2626,color:#111
  classDef test fill:#fef9c3,stroke:#ca8a04,color:#111
  classDef dev fill:#f3f4f6,stroke:#6b7280,color:#111
  classDef gate fill:#fff,stroke:#2563eb,stroke-width:2px,color:#111
  class K10,C10K,N0187,N0162,N0191,N0196,N0115,N0161 done
  class N0172,N0171,N0173,N0143,N096,N082,N083,N084,N090,N0170 fail
  class WR,AG,N0148,N098,N091,N099 test
  class F07B,U8K,S02,R212,N0128,N028,N0202,N0197,N0190,N0213 dev
  class W1,UX gate
```

每个框首行是 **Spec 编号**（`REQ-xxxx`；`▸` 表示挂在该 Spec 下的子项或缺陷，非独立 Spec；「待入池」表示尚无编号），末行是 **Spec 头部「阶段」原值＋测试台 INDEX 判定**（阶段码不做看板投影，`S4.1`／`S4.2`／`S5.func` 仅在 Spec 头部本身这样写时出现），底色按判定：绿＝S5 已收口（有证）、红＝测试台 FAIL／NOT PASS 返工、黄＝验收中、BLOCKED 或 S5.func 缺证、灰＝S0–S3 未到验收；`*` ＝工作区未提交；蓝粗框是闸口，行内列出判定所依赖的 Spec。实线是合同或验收上的强前置，虚线是软依赖（共用测试环境、条件分支或风险项）。文字版关键链条：

- **宽 Role 与控制面水位链**：水位修复 `39c2db18` 已入 `lucy-v0.40`；`dcadf9a` 上 0172 的 Gate A 主体通过（WRC-01／02），WRC-03 与追加负载替换未过。0171（CDP-01 注入面）、0173（RWD）仍 FAIL，0143 同根重跑。`ops` 提交窗重编译归 `0173`；`0171` 的 `D171-01`／`D171-05` 已修，`D171-07`（单次写入 11 遍读取解析）由 `0213` B2 承接。`feat/req0171-wave4a`（`e62c2c0b`）仍未入主干。`seed↔WAL` 沿用[WAL 灌数错题](../lessons/2026-12-06-gday0-uat-runbook-findings.md)顺序，以 `.lucy-access` 计数复核就绪。
- **LCR 链**：`0161` 已 S5（PASS WITH GAP），但 AOC-18 仍依赖 LCR-07B 故障注入夹具，夹具缺口阻断 `0170`。按作战进度板，G-SUITE-AOC 属 R4、须另授权，且待 R3 出口（批 2A 出口）后执行；若提前开跑须按 D8 确认并同步修订进度板。
- **分进程候选链**：0171 → 030-096 → 030-098；CORE-AVAILABILITY 五条和 030-099 要在 0171 的候选上复测，因为进程模型已经变了。
- **准入链**：波次 1 余 3 条（`0171`、`0172`、`0173`）全绿（批 2A 出口）→ 才能给 0128、030-028 发开发授权，也才能按现行口径开跑 0170 的 AOC。
- **规模与体验链**：`target-10k` 冷启稳定性与 `XL=0` 风险已由 `160e5945` 根治（24s 就绪、`0× webui-replace`、`XL=12,000` 表），`REQ-0162` 现行 2k–5k 合同已完成 `bto-r2` 全 9 项 PASS 并合入主干、转批 0 文书收口；规模闸转绿仍须完成 ≥8k 升档合同（D4）、后台进程有界（0133/0134/0156 B 档）、`0172` 5k 宽角色复验与 `REQ-0202` 503／504 高水位压测全绿。`REQ-0202` 拆段推进：不抢批 1；批 1 过即紧贴批 2A 同镜像提前跑 Tier 1–2（`HWS-01..05`）早排雷，Tier 3（`HWS-06..07`）与整套 S5 关门落位批 4。体验闸在 `target-10k` 上用浏览器复验 10 锚点（强依赖 0143，波次 1 全绿为软依赖，冷启前置已畅通）。
- **高压加固链（REQ-0213）**：B1 在候选分支 `feat/hph-b1-int`（`f83fa719`）落地，8/8 PASS；`HWS-01` 树峰值 612.25 MiB 待 B2 `D171-07` 闭环。B2–B4 是否授权见 D9；该项尚未入 v0.40.0 范围单。
- **连接闸链**：0191、0196、0115、0197 → 0190。SQLite（0191 r4）、SQL Server、ClickHouse 与 DuckDB 已严格 PASS，连接闸现行 **4/5**。剩余 Hive：代码已于 `dd28cea5` 合入主干（委托人准予，D10），但仍 NOT RUN，其 UDS 代次依赖 `0171` 仍 FAIL。
- **无上游依赖（不画进图）**：零前置 9 条已 9/9 全部清账。`REQ-0192` 已于 2026-12-08 按 r4 收口。当前仅余 `REQ-0183`（P1 等 D3 裁定）。

## 3. 分批计划

| 批次 | 何时 | 内容 | 出口 |
|---|---|---|---|
| 批 0：文书收口与入池 | 立即执行（零开发） | ① **台账提交（不计在途）**：`REQ-0162`（`160e5945`）、`REQ-0196`／`REQ-0115`（`61126d37`）已 S5（UAT PASS，证据落盘），Spec 头部、池阶段与 INDEX 判定已在工作区同步；须提交这些改动及未提交的 S5 收口记录（`docs/reviews/2026-12-07-req0{115,161,162,196}-s5-closure-record.md`），并跑 `pm:gaps:sync`；② `REQ-0192` 已按 r4 收口（2026-12-08，PASS WITH FINDINGS），不再占批 0；③ `REQ-0162` 的 ≥8k 升档合同入池（D4）；`REQ-0183` G08 修复按 D3 裁定另行入池 | 在途 21 行；三条台账提交仍待落盘；`GAP-CONN-PREMATURE` 已清零（SQLite r4 PASS） |
| 批 1：宽 Role 与控制面水位修复 | 基本完成，出口未过（水位分支 `39c2db18` 已入主干；`dcadf9a` 上 Gate A 主体通过，WRC-03 与追加负载未过） | `REQ-0172` v1.2 的 T5（`0c4fd4cf`）已合入；水位修复 `39c2db18`（V8 old-gen 预算、`ktx` 子进程收束、常驻 Manifest 共享、周期任务串行化）已在 `lucy-v0.40`。`dcadf9a` 独立候选：Gate A 五次冷启 24/24 写请求、窗口内零替换（WRC-01／02 PASS）；WRC-03 暖预览缺真实权威证明（BLOCKED）；追加负载仍两次 RSS 替换，待同编排对照。单次 PATCH 剖析（`2026-12-07-patch-stage-profile`）证实 11 遍读取解析（即 D171-07）。`feat/req0171-wave4a`（`e62c2c0b`）未入主干。按 D1 决定是否另确权 B 段摘要化 | Gate A 全绿（WRC-03 权威证明、追加负载不替换）；未过则按 D1 另确权 B 段摘要化（另确权） |
| 批 2A：波次 1 四套核心统一重跑 | 批 1 出口后；同一干净候选（`gitDirty=0`），串行错峰 | 按 WAL 灌数错题的顺序初始化夹具（fresh 卷 → 先灌 legacy → 一次性 `stage-access-wal`），以 `.lucy-access` 计数复核就绪；依次跑 **WRC（0172）→ CDP（0171）→ RWD（0173）** 三套 G-SUITE。`REQ-0161`（LCR）已在统一候选 `e59f9994` 上 PASS WITH GAP 并升 S5，候选变更时才需重跑。全绿即宣告「波次 1 全绿」，立即解锁批 3／批 4，不被非核心复测拖住。**同镜像顺带提前开工 `REQ-0202` Tier 1–2（`HWS-01..05`）**，落盘首份 `runs/` 基线早排雷 | 3 条波次 1 余量（`0171`、`0172`、`0173`）全绿判 S5，并撤除 `0171`、`0173` 的「验证后置」标记；`REQ-0202` 取得 Tier 1–2 首份基线 |
| 批 2B：同候选非核心复测 | 批 2A 同候选顺带执行（紧随 2A 后） | 复用批 2A 同一干净候选复测 9 条非核心：AWL（0143）、READ-RES（030-096，之后 030-098）、CORE-AVAILABILITY 五条（082／083／084／090／091）、SPX（0148 补证）。单条 FAIL 按处置单写明去向，不回滚波次 1 结论 | 9 条逐条判 S5 或写明去向 |
| 批 3：R4 复测与准入解锁 | 批 2A 出口（即 R3 出口）后；不必等 2B | `REQ-0170` 的 AOC 属 R4、须另授权，按进度板「待 R3 出口后执行」（提前到只等 `0161` 须 D8 确认）；开跑需三样：LCR-07B 证据、AOC-12 SEED 具名接受（D6）、运行镜像对齐候选。`030-099` 随稳定候选具名接受基线并补 SOAK。`0128`、`030-028` 须等波次 1 全绿才能发开发授权（D7 建议现在改挂 0.45 减噪） | 0170、099 判 S5；两条 S1 有去向 |
| 批 4：规模闸与体验闸 B 档 | 批 2A 之后（`target-10k` 冷启与 `0162` 2k–5k 均已落地） | `target-10k` 冷启与 `XL=0` 已由 `160e5945` 排雷，`0162` 现行合同转批 0 收口。本批聚焦两道闸终验：① **规模闸关门**：完成 ≥8k 升档合同（D4）、后台进程有界（0133/0134/0156 B 档）、`0172` 5k 宽角色复验，以及 **`REQ-0202` 终验关门**（补跑 Tier 3 `HWS-06..07` 并用锁仓候选复验 Tier 1–2，整套 `HWS-R0`／`01..07` 转 PASS 升 S5）；`REQ-0213` 高压加固 B2–B4 逐批确权后在此闸内闭环（B2 先行，见 D9）；② **体验闸关门**：在 `target-10k` 上用真实前台浏览器复验 10 个锚点（强依赖 0143；波次 1 全绿为软依赖） | 0202 判 S5；0213 B2 闭环 `HWS-01`；规模闸与体验闸全部转绿 |
| P1：独立小项与 0.35 补证 | 近清零（已完成 8/9，余 1 条） | 0.35 补证（`0123`/`030-110`/`030-102`）已全部沉降归档，零前置 9 条全部清账。仅余 `REQ-0183` 待 D3 裁定（破例修 G08＋补齐 G05/G09/G10/F06，或判 FAIL 转 0.45） | 余 1 条按 D3 裁定收口或转 0.45 |
| P2：连接闸 | 引擎实机 4/4 已全过（Hive 已移至 0.45） | SQL Server（0196）、ClickHouse／DuckDB（0115）已严格 PASS 并合入 `61126d37`；SQLite（0191）[r4](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md) 严格 PASS。**`REQ-0197`（Hive）** 已于 2026-12-08 经委托人授权移至 `v0.45.0` 上线（不再要求 `0.40` 上线；`dd28cea5` 代码保留，正式 UAT 随 `0.45` 推进）。 | 核对 `GAP-DOC-OVERPROMISE` 清零后按总册条件闭口 `0190`，连接闸 4/4 |

条数核对（台账剩余在途）：§4 表 21 行＝批 2A 3 行（`0172`、`0171`、`0173`）＋批 2B 9 行（`0143`、`030-096`、`098`、`082`、`083`、`084`、`090`、`091`、`0148`）＋批 3 4 行（`0170`、`099`、`0128`、`028`）＋批 4 2 行（`0202`、`0213`）＋P1 1 行（`0183`）＋P2 2 行（`0197`、`0190`）。0.35 补证 3 条已全部沉降归档。`0162`／`0196`／`0115`／`0192` 已 S5，不计在途。批 0 不再有在途行。

## 4. 逐条明细（剩余在途 21 条）

「工作类型」：文书＝只写记录／同步台账；补证＝补前台／分列计时等证据；重跑＝代码已在，复测即可；开发＝还要改代码；决策＝先要委托人裁定。

| 稳定 ID | 条目 | 核心 | 开发台 | 测试台 | 卡点 | 到 S5 还要 | 工作类型 | 批次 |
|---|---|---|---|---|---|---|---|---|
| `REQ-0172` | 宽角色去笛卡尔积 | 是 | S4 | WRC FAIL（`dcadf9a`） | Gate A 五次冷启 24/24 写、窗口内零替换（WRC-01／02、WRC-07 PASS）；WRC-03 暖预览缺权威证明（BLOCKED）；追加负载两次 RSS 替换待同编排对照；水位分支 `39c2db18` 已入主干 | 补 WRC-03 权威证明、追加负载同编排对照；WRC-04–06 统一复验 | 重跑 | 批 2A |
| `REQ-0171` | 控制面与数据面隔离 | 是 | S4 | CDP FAIL（`750f43bc`） | CDP-06／07 PASS；CDP-01 注入面 BLOCKED（`ACCESS_GUARD_SYNC_UNAVAILABLE`，独立缺陷待排期）；CDP-08 宽 Role 预览仍触发替换；四套全量受 seed↔WAL 兼容 gap 阻断；Wave 4a `e62c2c0b` 未入主干 | 排期修 access-guard sync 缺陷，按 WAL 错题顺序重跑 CDP 全套 | 重跑 | 批 2A |
| `REQ-0173` | 运行路径去重 | 是 | S4 | RWD FAIL | RWD-D0 与 ops 写窗触发替换及 `lucy_catalog` 403；ops 写窗全量重编译已归因并入本条范围，403 已有代码修复（`D171-02`）待复验 | 批 1 确认 T5/T6 不覆盖 ops 写窗，在本条内处理后重跑 RWD 全量 | 重跑 | 批 2A |
| `REQ-0143` | 授权写入不拖死进程 | 否 | S4 | AWL FAIL | 替换风暴（与 0172 同根）；171-F SC-04/07 | 重跑 AWL，判 S5 或 `S5.superseded` | 重跑 | 批 2B |
| `REQ-030-096` | 交互读韧性 | 否 | S4.2 | READ-RES FAIL | 须在 0171 分进程候选上复测；20 路同发 P50 268 ms，上限 200 ms | G1/G2/09-C–F/SC-10 封存 | 重跑 | 批 2B |
| `REQ-030-098` | 默认采用业务上下文 | 否 | S4.1 | PASS WITH GAP | 等 030-096 封存 | 双宿主 live/PERF/MIX | 重跑 | 批 2B |
| `REQ-030-082` | 探针纯内存 | 否 | S4 | CORE-AVAIL FAIL | livez 1215 ms，上限 1000 ms；进程模型已被 0171 改变 | STD-02 livez ≤ 1000 ms | 重跑 | 批 2B |
| `REQ-030-083` | 重任务容量控制 | 否 | S4 | CORE-AVAIL FAIL | 同上 | 完整 F62 | 重跑 | 批 2B |
| `REQ-030-084` | 关停排空 | 否 | S4 | CORE-AVAIL FAIL | 同上 | 完整 F63 | 重跑 | 批 2B |
| `REQ-030-090` | 热重载在途保护 | 否 | S4 | CORE-AVAIL FAIL | 跨进程重载屏障缺口（`REQ-0204`）未经实跑 | 完整 F69 矩阵 | 重跑 | 批 2B |
| `REQ-030-091` | 语义写入有界等待 | 否 | S5.func（缺证） | CORE-AVAIL FAIL | 同上 | F70 单独判定 | 补证 | 批 2B |
| `REQ-0148` | 发布后装载新口径 | 否 | S5.func（缺证） | BLOCKED（取证缺口） | Wave B 的 SPX-04 浏览器结果未归档可核验的前台与分列计时；需稳定 `target-3m` 栈 | SPX-04 前台与 API 分列计时归档 | 补证 | 批 2B |
| `REQ-0170` | 企业三档角色 | 否 | S4 | NOT PASS（`55181`） | AOC-06 PASS WITH GAP、AOC-17 PASS；AOC-18 仍依赖 LCR-07B（复探 404）；AOC-12 SEED 待具名接受；运行镜像未对齐；AOC 属 R4 须另授权 | 补 LCR-07B 夹具、AOC-12 具名接受、镜像对齐后跑 AOC 全套（提前须 D8） | 重跑 | 批 3 |
| `REQ-030-099` | MCP 问询性能基准 | 否 | S4 | SEED_ONLY | 需稳定候选；SOAK 未跑 | `LATEST.json` 具名接受并补 SOAK | 重跑 | 批 3 |
| `REQ-0128` | query-bind 失败追溯 | 否 | S1 | — | 终稿未确权；波次 1 全绿前不得发开发授权 | 终稿、授权、开发、UAT（或按 D7 转 0.45） | 开发 | 批 3 |
| `REQ-030-028` | 物理新鲜度合同 | 否 | S1 | — | 同上；Hive 零全表扫边界依赖 0197 | 终稿、授权、开发、UAT（或按 D7 转 0.45） | 开发 | 批 3 |
| `REQ-0202` | 503／504 高水位压测基准 | 是 | S3 | NOT RUN | `target-3m` 隔离夹具预检通过；Gate A 主体已在 `dcadf9a` 通过，待批 2A 最终冻结镜像；Tier 3 前置已畅通 | 批 2A 同镜像提前跑 Tier 1–2（`HWS-01..05`）落首份 `runs/` 基线；批 4 补 Tier 3（`HWS-06..07`）并全套复验升 S5 | 重跑 | 批 4 |
| `REQ-0183` | MCP 明细 grain 诚实 | 否 | S4 | NOT PASS | G05 空列拒绝；G08 `secret_grain` 泄露；另 3 条 PARTIAL（G09/G10/F06）未闭环 | 按 D3 裁定破例修复＋补齐 3 条 PARTIAL，或转 0.45 | 决策 | P1 |
| `REQ-0213` | 高压稳定性加固（伞形 12 项） | 是 | S3（B1 已落地） | NOT PASS（B1 `f83fa719` 8/8 PASS；`HWS-01` 树峰值 612.25 MiB FAIL） | 池目标 `v0.40.0` 但未入 [v0.40.0 范围单](../releases/v0.40.0-scope.md)（雷达 GAP-LEDGER 红）；B1 候选分支 `feat/hph-b1-int` 未入主干；B2 确权口径与 REQ-0171 修订不一致（D9） | 入范围单、裁定 B2 后经 D171-07 闭环 HWS-01；B3／B4 逐批确权后跑 `HPH-05`–`10` | 开发 | 批 4（B2 待 D9） |
| `REQ-0190` | 连接闸伞形总册 | 是 | S1 | 由子项承载 | `0196`／`0115`／`0191` 已严格 PASS；`0197`（Hive）已于 2026-12-08 移至 `v0.45.0`；相关文档提交待做 | 手册改动提交后直接闭口（4/4 引擎已严格 PASS） | 文书 | P2 |

### 4.1 已清账（零前置 9 条，2026-12-07；另含本轮 REQ-0161／0191／0162／0196／0115／0192 升 S5）

| 稳定 ID | 条目 | 原批次 | 结果 | 证据 |
|---|---|---|---|---|
| `REQ-0192` | MCP 查数 limit 分档 | 批 0 | **S5（PASS WITH FINDINGS）** | [r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md)（`d24b6c2f` `gitDirty=false`；必过项双档全绿；整脚本 exit=1 归 REQ-0205；接受 kscc）；[收口记录](../reviews/2026-12-08-req0192-s5-closure-record.md) |
| `REQ-0187` | B 档体验总册（核心） | 批 0 | **S5（文书收口）** | [收口记录](../reviews/2026-12-07-req0187-s5-closure-record.md)（总册绿 ≠ 消费者 PASS） |
| `REQ-0129` | 行权限配置 Phase 0 | P1 | **S5（补证 PASS）** | [rp-bs-lean](../qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-12-07-cursor-rp-bs-lean.md) |
| `REQ-0130` | 行权限任务向导 | P1 | **S5（补证 PASS）** | [rp-bs-lean](../qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-12-07-cursor-rp-bs-lean.md) |
| `REQ-030-101` | 启用表三态诚实 | P1 | **S5（补证 PASS WITH FINDINGS）** | [etl-supp](../qa/uat/suites/enabled-tables-load-state/runs/2026-12-07-cursor-etl-supp.md)（F1 为其他套件陈旧夹具） |
| `REQ-0123` | 设计系统强制落地（0.35） | P1 | **S5（补证 PASS，已沉降 archive）** | [ds123-supp](../qa/uat/suites/design-system-enforcement/runs/2026-12-07-cursor-ds123-supp.md) |
| `REQ-030-110` | 语义层 source 写接口诚实（0.35） | P1 | **S5（补证 PASS WITH FINDINGS，已沉降 archive）** | [swh06-supp](../qa/uat/suites/source-write-honesty/runs/2026-12-07-cursor-swh06-supp.md)（F1/F2 见 §5） |
| `REQ-0167` | 持续感知 WebUI 开关 | P1 | **S5（UAT PASS 收口）** | [dws-r4](../qa/uat/suites/continuous-discovery-webui-switch/runs/2026-12-07-kscc-dws-r4.md) · [收口记录](../reviews/2026-12-07-req0167-s5-closure-record.md) |
| `REQ-030-102` | 假活状态自愈与探针一致性（0.35） | P1 | **S5（补证 PASS，已沉降 archive）** | [p181-supp](../qa/uat/suites/self-healing/runs/2026-12-07-kscc-p181-supp.md) |
| `REQ-0185` | 本机 Docker 重建可靠性（工程门禁） | P1 | **S5（冷／温实测出口）** | [冷／温实测记录](../reviews/2026-12-07-req0185-cold-warm-validation.md)（冷 342.5s／温 131.9s） |
| `REQ-0161` | 正式 Role `lucy_config`（核心） | 批 2A | **S5（PASS WITH GAP）** | [统一候选 `e59f9994` 全套](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-07-e59f9994-s5-full/report.md)：LCR-R0–11 全过；AC11 委托人具名接受；G1 为 LCR-10 启用表回填只能空集成立；已合入 `e4d726af` |
| `REQ-0191` | SQLite 闭环（连接闸） | P2 | **S5（严格 PASS）** | [r4](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md)（干净候选 `f47fbcdb`，SQLITE-R0–08 全过） |
| `REQ-0162` | 大批量选表写韧性（核心） | 批 0 | **S5（UAT PASS）** | [bto-r2](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md)（`target-10k` 2C/4Gi，`BTO-R0`＋`BTO-01`–`08` 全 9 项 PASS；现行 2k–5k 合同）；已合入 `160e5945`；[收口记录](../reviews/2026-12-07-req0162-s5-closure-record.md) 待提交 |
| `REQ-0196` | SQL Server 闭环（核心） | 批 0 | **S5（严格 PASS）** | [mssql-r1](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md)（`MSSQL-R0`–`08` 全绿，零未闭合 Finding）；已合入 `61126d37`；[收口记录](../reviews/2026-12-07-req0196-s5-closure-record.md) 待提交 |
| `REQ-0115` | ClickHouse／DuckDB（核心） | 批 0 | **S5（严格 PASS）** | [ana-r1](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md)（`ANA-R0`–`08` 全绿，零未闭合 Finding）；已合入 `61126d37`；[收口记录](../reviews/2026-12-07-req0115-s5-closure-record.md) 待提交 |

## 5. 分析中发现的问题

- **三项已合入核心项的台账收口只在工作区，尚未提交**：`REQ-0162`（`160e5945`，`bto-r2` 全 9 项 PASS）、`REQ-0196`（`61126d37`，`mssql-r1` 严格 PASS）与 `REQ-0115`（`61126d37`，`ana-r1` 严格 PASS）的 Spec 头部、池阶段与 `INDEX.md` 现已为 S5／（严格）PASS，雷达 `GAP-UAT-UNRUN` 与 3 条 `GAP-CONN-PREMATURE` 中的 ClickHouse／DuckDB 已消（现仅余 SQLite）。但这些改动与 3 份 S5 收口记录均未入库，须批 0 提交并跑 `pm:gaps:sync`，否则换机或切分支即回到假红灯。
- **两个阻塞项**：`REQ-0183` 在池（S4，NOT PASS），G08 `secret_grain` 泄露仍未修；`REQ-0162` 的 ≥8k 升档合同仍无池行（D4）。（`access-guard`／CDP-01 已登记为 `D171-01`／`D171-05`，但 CDP-01 仍 BLOCKED，须排期；`seed↔WAL` 属灌数顺序问题，按 WAL 灌数错题执行。）按「先入池再动手」，修复或写 Spec 前须先入池。
- **批 1 剖析揭示非单一热点与非堆内存滞留**：[`2026-12-07-patch-stage-profile`](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md) 证实一次 PATCH 把访问配置完整读／解析／摘要了 **11 遍**（合计 ~2.9s / 堆正增量 ~300 MiB），空闲 RSS 593 MiB 中仅 73 MiB 在 V8 堆、~460 MiB 为 glibc 线程 arena 与匿名内存滞留，且 `MALLOC_ARENA_MAX=2` 不是主杠杆。水位修复 `39c2db18` 已入主干；`dcadf9a` 候选上 Gate A 主体通过，但追加负载仍替换，须在同编排下对照（D1）。
- **候选隔离（D2 已裁定，例外已记）**：批 2A 候选包含已合入主干的 `0162`、`0196`、`0115`、`0161`（`e4d726af`），以及按委托人明示准予合入的 `0197`（`dd28cea5`，见 D10）。`feat/req0171-wave4a`（`e62c2c0b`）与 `feat/hph-b1-int`（`f83fa719`）仍未入主干，须留在独立分支直至批 2A 判定完成。
- **`REQ-0192` 已按 r4 收口**：委托人 2026-12-08 裁定改跑干净候选并接受 kscc。[r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md) 为 PASS WITH FINDINGS。冒烟脚本宿主副本已随收口提交 `34580a18` 入库，sha256 写在跑次与收口记录。r3 不再作为收口证据。
- **SWH-06 补证新挖出 2 项真实产品发现（不阻断 S5，待评估入池 S0）**：① F1：受控运行镜像同步失败时，保存提示「保存失败」，但审阅面板呈现为「已保存／影响文件 0／暂无 Diff」；② F2：`PUT {"patch":{"tableDescription":""},"dryRun":false}` 返回 `200 written:true` 却落盘 `validation.ok=false` 的空描述 YAML。
- **AOC 开跑时机与进度板口径对齐**：[作战进度板](lucy-20261203-s2-s3-s4-dependency-progress.md)规定 G-SUITE-AOC 属 R4、须另授权、待 R3 出口后执行。本计划不改写已生效编排，提前开跑列为 D8。
- **批 2A 绿了雷达也未必绿**：`0171`、`0161`、`0173` 三份 Spec 头部仍带「WebUI/Docker/统一验证后置」标记，雷达判核心绿要求无此标记。批 2A 出口须同步撤除。
- **SQLite [r4](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md) 严格 PASS。** 前台确认只读徽标，独立纯 MCP 在已生效的 overlay 上返回明细 6／3／3 行，隔离冒烟退出 0。`REQ-0212` 继续跟踪未同步索引时的用户主路径。
- **REQ-0197 越序合入主干**：`dd28cea5`（2026-12-07 15:03）合并 Hive 实现；0197 Spec 头部记「委托人明示准予本次代码合入」。该合入越过本计划 §2 与 §7 的纪律（批 2A 判定完成前不得合入），且其 UDS 代次依赖 `0171` 仍 FAIL。不改变 0197 的 NOT RUN 判定，但 0190 闭口前须严格 PASS。须按 D10 追认记录。
- **REQ-0213 台账与授权口径未对齐**：池目标 `v0.40.0`，却未入 `v0.40.0-scope.md`（雷达 GAP-LEDGER 红）；B1 候选 `feat/hph-b1-int`（`f83fa719`）未入主干。REQ-0171 Spec 修订（未提交）记「委托人已明示确权 B2」，REQ-0213 Spec 仍记「B2–B4 待逐批明示确权」。须按 D9 统一。
- **水位修复已入主干（更正 v0.11 表述）**：`39c2db18` 为 `lucy-v0.40` 祖先，v0.11 误写为待合入。分支 `fix/control-plane-rss-watermark` 现 tip 为 `b92d1a8d`，其后续提交仍未入主干。
- **REQ-0161 升 S5 带两项 GAP**：G1 为 LCR-10 启用表回填只能空集成立；AC11 基线为委托人具名接受。AOC-18 仍依赖 LCR-07B 夹具（归属 0161 套件，阻断 0170）。
- **已解除风险（供留痕）**：原 [`REQ-0186` b1 跑次](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)暴露的 `target-10k` 2C/4Gi 冷启 `webui-replace`／`startup_deadline`／health flaky 与 `XL=0` 风险，已于 `160e5945`（`3eae6266`／`5ad425eb`／`babd96ee`）根治并在 [`bto-r2`](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md) 实测验证（24s 就绪、`20/20` 无 reset、`XL=12,000` 表），不再阻塞 `0202` Tier 3 与体验闸 R0。

## 6. 待委托人裁定

| 编号 | 事项 | 为什么要委托人定 | 影响批次 |
|---|---|---|---|
| D1 | Gate A 后续路径：水位修复 `39c2db18` **已入主干**（路径一已走）；`dcadf9a` 上 Gate A 主体（WRC-01／02）通过，但 WRC-03 缺权威证明、追加负载仍两次替换。仍需裁定：**在现行水位修复上继续补证**，还是**直接确权 B 段预览摘要化**（改变 preview 合同） | 若 WRC-03 与追加负载补证仍不过，B 段摘要化须另确权；不确权则批 1 无法出口 | 批 1 |
| D2 | **已裁定（2026-12-07）**。批 2A 以当前 `lucy-v0.40` 主干叠加获准的水位修复构建统一干净候选，包含已合入的 `0162`、`0196`、`0115`。 | 按 G-SUITE D 步锁定最终提交和镜像摘要。 | 批 2A |
| D3 | `REQ-0183` G08 `secret_grain` 泄露：破例豁免 0.40 非核心准入纪律入池修复（并补齐 G05 与 G09/G10/F06），或按仅复测纪律判 FAIL 转 0.45 | `REQ-0183` 在范围单属「仅复测、不新增开发」，波次 1 未全绿前修非核心代码须明示豁免 | P1 |
| D4 | `REQ-0162` ≥8k 升档合同入池立项（现行 2k–5k 合同已 PASS 待批 0 收口） | 核心方向要求先入池再写 Spec；不立项，规模闸到不了绿 | 批 4 |
| D5 | **已完成，选项 A。** 干净候选 [r4](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-07-codex-sqlite-r4/report.md) 严格 PASS，确认同步索引、权威内容根、纯明细断言和 `SQLITE-02` 只读徽标。 | `REQ-0212` 继续跟踪未同步时的用户主路径。 | P2 |
| D6 | `REQ-0170` AOC-12 SEED 具名接受 | 不接受，AOC 全套无法判定 | 批 3 |
| D7 | `REQ-0128`、`REQ-030-028` 是否现在即改挂 0.45（推荐立即改挂） | 波次 1 全绿前不能授权开发，锁仓前大概率来不及，尽早改挂可减噪 | 批 3 |
| D8 | `REQ-0170` 的 AOC 是否提前到「`0161` 过即开跑」，不等批 2A 全部出口 | 作战进度板现行口径是 R4 另授权、待 R3 出口后执行；提前须委托人确认并同步修订进度板。不裁定则按现行口径 | 批 3 |
| D9 | REQ-0213 入 0.40 范围单，并裁定 B2（D171-07 闭环）的代码授权。REQ-0171 Spec 修订（未提交）写「委托人已明示确权 B2」，REQ-0213 Spec 写「B2–B4 待逐批明示确权」，两份文件不一致 | 池目标 `v0.40.0` 却未入范围单（雷达 GAP-LEDGER 红）；B2 直接决定 `HWS-01` 能否闭环 | 批 4（B2 先行） |
| D10 | **已裁定（2026-12-08）**。委托人授权将 `REQ-0197`（Hive）移至 `v0.45.0` 上线，不再要求 `0.40` 上线及阻断 `REQ-0190` 闭口；`dd28cea5` 代码保留，正式 UAT 随 `0.45` 推进。 | 0.40 连接闸收敛为 4 类引擎且已全部严格 PASS | P2 |

## 7. 纪律提醒

- **候选隔离**：批 2A 必须用同一个干净候选（`gitDirty=0`）串行错峰跑。`0162`、`0196`、`0115`、`0161` 已入主干；`0197` 按委托人明示准予已入主干（例外见 D10）。`feat/req0171-wave4a`（`e62c2c0b`）与 `feat/hph-b1-int`（`f83fa719`）等其余并行开发一律留在独立分支，直至批 2A 判定完成（含返修候选）。
- **禁止借绿与台账闭环**：禁止拿邻套绿、预览臂绿或未提交工作线报告来升 S5。`REQ-0192` 已用已落盘的 r4 报告收口，宿主冒烟脚本哈希写在跑次里；`0162`／`0196`／`0115` 虽已合入且有干净候选跑次，Spec 阶段、INDEX 判定与常青池镜像已在工作区补齐，仍须提交并 `pm:gaps:sync`，不可只晋级支持矩阵不登测试台。
- **复测逐条有判**：0.35 补证 3 条已全部沉降归档；剩余 `GAP-LEGACY-CLOSEOUT` 10 条（批 2B 9 条＋批 3 `030-099`）与 P1 的 `REQ-0183` 锁仓前每条都要有明确判定：PASS 记 S5，否则写明去向，不得无记录滑入下一列车（见[处置单第 7.3 节](lucy-20261206-stalled-intermediate-stage-triage.md)）。
- **核心闸口径**：`REQ-0187` 升 S5 只代表总册合同收口，体验闸要等批 4 的 B 档浏览器复验；`REQ-0162` 批 0 升 S5 只代表现行 2k–5k 合同收口，规模闸还须 ≥8k 升档、后台进程有界、`0172` 5k 宽角色与 `REQ-0202` 全套 PASS；连接闸要求严格 PASS，S5 不够；波次 1 转绿还须撤除 Spec 头部的「验证后置」标记。
- **不改写已生效编排**：本计划与作战进度板、已确权 Plan（如 WRC01 v1.2 的 Gate A）口径不一致时，以已生效文件为准；要改，列为决策项由委托人确认后同步修订原文件。

## 8. 交互版 Canvas

[`assets/lucy-20261206-v040-s5-batch-plan.canvas.tsx`](assets/lucy-20261206-v040-s5-batch-plan.canvas.tsx) 是本文的交互版快照，内容与本文第 2–6 节一致，另有可按批次筛选的明细表。它只依赖 Cursor Canvas 运行时（`cursor/canvas`），不参与仓库构建；要在 Cursor 里打开，复制到当前项目的 `~/.cursor/projects/<workspace>/canvases/` 目录即可。本文与 Canvas 不一致时，以本文为准。
