# P1-84／P1-89 共用镜像分时功能合同收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同收口编排计划／**v1.0** |
| 日期 | 2026-11-28 |
| 功能编号 | **P1-84**／REQ-030-105 ＋ **P1-89**／REQ-030-110 |
| 状态 | S5.func｜v1.4。**P1-84／P1-89 功能合同收口已完成（2026-11-28）**；OQ-3＝案 A；W4 QDS r3 污染 FAIL＋**干净 r3-retry FAIL（仅 ST-02／03）**；≠ 可上线 |
| 授权边界 | **已批准**：分时收口执行（取证／台账／收口记录／状态镜像）＋ **OQ-3＝案 A**。**默认不改** `webui/` 产品运行代码；若 QDS 复跑或证据链暴露产品缺陷，停跑并走 Debugger，须另获修复开发授权 |
| 验收 | P1-84 SC-01–08 → S5 收口记录；P1-89 写诚实 SC-01–10＋增量 SC-11–14 → 分段 S5；QDS r2 另账 |
| 配对 Spec | [P1-84](../specs/lucy-20261124-public-entry-static-isolation-spec.md) · [P1-89](../specs/lucy-20261125-source-write-api-honesty-spec.md) |
| 既有实施 Plan | [P1-84](lucy-20261124-public-entry-static-isolation-plan.md) · [P1-89](lucy-20261125-source-write-api-honesty-plan.md) |
| 编排先例 | [已完成功能 UAT 收口·共享 Docker 分时](lucy-20261127-uat-closure-shared-docker-plan.md)（L0／L1 分层；本计划只覆盖 P1-84／P1-89） |
| 收口记录模板 | 对齐 [P1-91 S5 收口记录](../reviews/2026-11-28-p191-s5-closure-record.md) |

## 目标

## Goal

在**同一候选镜像 digest**上，用**宿主分时独占窗**完成 P1-84 与 P1-89 的功能合同收口取证与台账升 `S5`（可分段），不并行压测、不混收两段出口、不主张可上线。

## Architecture

- **镜像共用**：一次冻结 `project-lucy:uat-closure`（或等价 tag）＝固定 `gitSha`＋digest；两条 Spec 收口记录都引用该身份。
- **栈可复用、窗不可并行**：scale 档 demo／隔离栈可串行挂同一镜像；**PES 静默窗**与 **QDS 压测窗**禁止重叠；L1 语义／单测／文档 lint 可夹在两窗之间。
- **P1-89 两段出口不得混收**（Spec 闭口层级）：写诚实＝SC-01–10；增量＝SC-11–14（证据＝`UAT-QDE`）。压力套件 `UAT-SUITE-QUERY-DETAIL-STRESS`（`baselineRevision=2`）是**可演进压力基准**，默认**不挡**增量功能合同 S5；复跑结果如实登记，FAIL 则挂 Debugger／挂账，不回写已绿 QDE。

## Tech Stack

Docker Compose demo／隔离栈、`npm run demo:upgrade`／`uat:scale-baseline`、Vitest、`npm run lint:spec-docs`、真实前台浏览器（PES／SWH 既有证据复用）、纯 MCP（QDE／QDS）。

## Global Constraints

- 主路径可用性优先；功能合同收口 ≠ UAT PASS ≠ 可上线。
- 不改 KTX 源码；不扩 `isPublicApi`；不改导航 IA。
- 不重开已 PASS 的 `UAT-SWH-*`／`UAT-QDE-*`／`UAT-PES-*`（02–08＋事件循环收口）跑次；仅补缺口证据或身份对齐。
- 差集 **D-1**（审计列表读全表扫描）维持外挂 → P1-82 B1／审计读事件循环族；**不挡** P1-84 S5。
- 全程同一时刻宿主上只跑本计划当前 Phase；禁止并行 buildx／其他 UAT 压测毁窗。
- 本地脚本兼容 stock macOS bash 3.2。

## 开工前置

1. 委托人批准本计划分时执行；**OQ-3＝案 A**（2026-11-28）。
2. 冻结共用候选镜像；宿主磁盘余量足够；无并行压测／buildx。
3. 不改产品运行代码（除非另获修复授权）。

## 完成定义

- P1-84 与 P1-89（写诚实｜增量，可分段）均有 S5 收口记录与状态镜像；SC 证据链闭合。
- QDS r2 已跑并登记，或明示另日加固且不挡增量 S5。
- `lint:spec-docs` 绿；≠ 可上线。

---

## 0. 现状快照（2026-11-28）

| 条目 | 需求台 | 开发／UAT | 收口阻断 |
|---|---|---|---|
| **P1-84** | S4 | 实现落地 `bcb768d8`；测试台 **PASS**（事件循环收口 `8b8fb83c`＋最终臂 02–08） | Spec／部分索引状态行仍写旧 FAIL／S2——**台账滞后**；缺 S5 收口记录 |
| **P1-89 写诚实** | S4｜写诚实 | `UAT-SWH` **PASS**；Codex 对抗 Approve with nits | **OQ-3** 未裁；**SC-09** 缺一次成功 `lint:spec-docs` 落证；**SC-10** 缺依赖齐备后的 `api.save`／`api.source-import`／`table-editor` 全绿落证 |
| **P1-89 增量** | S4｜增量 | `UAT-QDE` **PASS**（SC-11–14） | 缺增量段 S5 收口记录；Spec 测试台行仍写压力 NOT RUN（INDEX 已有 r1 **FAIL**；`baseline.json` 已升 **r2**） |
| **QDS** | （挂 P1-89） | r3 污染 FAIL；**干净 retry FAIL 仅 ST-02／03**（[retry](../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-retry-fail.md)） | 已跑；**不挡**增量 S5；≠ PASS |

---

## 1. 共用镜像与分时窗

### 1.1 候选镜像冻结

| 步骤 | 动作 | 验证 |
|---|---|---|
| M1 | 选定收口工作树干净点（或如实登记 dirty 范围＝仅文档／本计划） | `git status`／`git rev-parse HEAD` |
| M2 | `BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（**无** `--fresh`，保留账号／ACL／scale 水位）或构建 tag `project-lucy:uat-closure` 后挂到 scale demo | 容器 healthy；`/api/health` 可读；记下 **digest＋gitSha** |
| M3 | `npm run uat:scale-baseline:ensure`（或等价）退出 0 | scale 断言绿；Hive 项按当次口径如实 SKIPPED／PASS（PES 允许与历史一致 SKIPPED；QDS R0 按 `baseline.json` r2） |

冻结后**两条 Spec 收口记录元数据表必须抄同一 digest／gitSha**。

### 1.2 分时窗日历（串行；不可并行）

| 窗 | 名称 | 时长盒 | 允许负载 | 禁止 |
|---|---|---|---|---|
| **W0** | 体检与镜像冻结 | ~0.5–1 h | 构建、prune、health | 与任何计时／压测重叠 |
| **W1** | L1 证据补齐（P1-89 SC-09／10） | ~1–2 h | lint、Vitest、可选 lean SWH 抽查 | 禁止 QDS／PES 事件循环长窗 |
| **W2** | P1-84 S5 台账收口 | ~1 h | 文档／收口记录；可选入口冒烟 | **禁止** QDS、禁止并行构建 |
| **W3** | P1-89 写诚实＋增量 S5 台账收口 | ~1–2 h | 收口记录＋状态镜像；OQ-3 已裁为前提 | 同 W2 |
| **W4** | QDS r2 压测窗（可选／加固） | ~0.5–2 h（含 warmup／steady） | 仅 QDS runner＋scale 栈 | **宿主独占**；禁止 PES、禁止其他 MCP 压测、禁止 buildx |

推荐日序：**W0 → W1 → W2 → W3 →（另日）W4**。W2 与 W3 可同日衔接；W4 必须另开静默／独占压测窗。

---

## 2. 任务分解

### Task 0：环境体检与镜像冻结（W0）

- [ ] **0.1** 宿主磁盘：`docker system df`；Build Cache／悬空层可回收则 prune（保留活跃栈 tag）；可用空间目标 ≥80 GB。
- [ ] **0.2** 确认无并行 UAT／buildx：`docker ps`；暂停其他会话压测。
- [ ] **0.3** 执行 §1.1 M1–M3；把 digest／gitSha 写入 `inbox/p184-p189-closure-identity.md`（临时；可删）。
- [ ] **0.4** 同步滞后台账（**不升 S5**）：P1-84 Spec／Plan／`docs/README.md`／`docs/plans/README.md`／`e2e-ledger` 中仍写「测试台 FAIL／开发未授权／S2」的句子改为与 INDEX **PASS** 一致，并挂本计划链接；P1-89 Spec 测试台行补 INDEX 已有 QDS r1 FAIL＋r2 未跑（禁止继续写 NOT RUN 冒充无跑次）。

**验收**：身份文件存在；P1-84 开发台状态与 INDEX PASS 同句；本计划已索引。

### Task 1：OQ-3 委托人重裁闸门（W1 前或并行文档，不占压测窗）

两案（摘自 Spec §5；**不重开**已 PASS PUT／import／WebUI）：

| 案 | 含义 | 对收口影响 |
|---|---|---|
| **A 缩窄** | D8 仅约束明确采纳信封的端点（P1-89 PUT／import；及已复用 `assertAllowedKeys`／D8 的 P1-90／P1-91 端点） | 写诚实可进 S5；publish 等广义 400 不由本条证明 |
| **B 维持广义** | 「语义层全部写／删」均须未知字段 400 | **本条不得 S5**，直至另立实现＋验收（或并入已收口 P1-91 证据并补缺） |

- [ ] **1.1** 向委托人出示两案；默认建议 **案 A**（与现行 UAT 证明范围一致）。
- [ ] **1.2** 将裁定写入 Spec §5 OQ-3 与本计划 Changelog；未裁则 **Task 3 写诚实 S5 阻塞**（增量段仍可按 Task 4 推进）。

### Task 2：P1-89 SC-09／SC-10 证据补齐（W1）

- [ ] **2.1 SC-09**：在依赖齐备的环境跑 `npm run lint:spec-docs`，退出 0；输出摘要落入收口记录或 `inbox/` 证据文件（路径写入收口记录）。
- [ ] **2.2 SC-10**：安装／对齐本机或容器内测试依赖后重放：
  - `webui` 侧 `api.save`、`api.source-import`、`table-editor` 相关 Vitest（以 Spec §4.1 点名为准）
  - 全绿；环境失败不得写成实现失败
- [ ] **2.3**（可选）SWH 核心用例抽查 2–3 条，确认冻结镜像无回归；**不**要求全套重跑。

**验收**：SC-09／10 在证据矩阵中由「缺口」改为「已有持久证据」。

### Task 3：P1-84 功能合同收口（W2）

出口：Spec SC-01–SC-08；SC-09（OQ-6）默认不挡。

- [ ] **3.1** 按 P1-91 模板新建 `docs/reviews/2026-11-28-p184-s5-closure-record.md`（日期以实际收口日为准）：逐 SC 挂既有跑次——基线／最终臂／[事件循环收口](../qa/uat/suites/public-entry-static/runs/2026-11-27-kscc-pes-eventloop-closure.md)；元数据抄 §1.1 冻结身份（若收口镜像 ≠ `8b8fb83c`，须说明「UAT 证据 gitSha」与「收口候选 digest」关系：同代码线平滑升级可接受，否则补一次入口冒烟）。
- [ ] **3.2** 登记差集 D-1 外挂（不关闭）。
- [ ] **3.3** Spec 阶段 **S4→S5**；同批镜像：Plan、`docs/README.md`、`docs/plans/README.md`、需求池阶段列、`e2e-ledger`、INDEX 套件行注「功能合同已收口」指针。
- [ ] **3.4**（仅当身份漂移或委托人要求）宿主静默下做公共入口冒烟（`GET /`／branding／auth status）；**禁止**与 W4 同日重叠长窗。

**验收**：收口记录落盘；阶段 S5；≠ 可上线句保留。

### Task 4：P1-89 功能合同收口（W3；两段分写）

#### 4a 写诚实段（依赖 Task 1＝已裁 ＋ Task 2＝SC-09／10 绿）

- [ ] **4a.1** 新建写诚实收口记录（可与 4b 同文件分节，或 `…-p189-write-honesty-s5-closure-record.md`）：SC-01–08 → SWH PASS 跑次；SC-09／10 → Task 2 证据；OQ-3 裁定摘要。
- [ ] **4a.2** Spec 状态：写诚实段标 **功能合同已收口（S5｜写诚实）**；增量段若未收则保持分离表述。

#### 4b 增量段（SC-11–14；证据＝QDE PASS；**不**要求 QDS PASS）

- [ ] **4b.1** 收口记录增量节：SC-11–14 → [QDE lean PASS](../qa/uat/suites/query-detail-escape/runs/2026-11-27-cursor-qde-lean.md)；声明压力基准另账。
- [ ] **4b.2** Spec：增量段 **S5｜增量**；全条若两段均收口则阶段行写清双 S5；需求池阶段码与 `lint:inventory-stage` 对齐。
- [ ] **4b.3** 同批更新 Plan／索引／`e2e-ledger`；强调 **≠ QDS PASS ≠ 可上线**。

**验收**：两段均可独立勾选；禁止用 SWH 冒充增量或用 QDE 冒充写诚实。

### Task 5：QDS r2 分时复跑（W4；默认不挡 Task 4）

- [x] **5.1** 确认 `baseline.json` `baselineRevision=3` 与 fixtures Changelog 一致；慢臂＝`coPressure.S1`（`slow_gauge`／`v_sleep`）；H2 退役。
- [x] **5.2** 宿主独占：scale 栈＋15 Token；完整 warmup／steady／cooldown（≈19.2 min）。
- [x] **5.3** 跑次 [2026-11-28-cursor-qds-r3-fail](../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-fail.md)；INDEX／ledger／收口记录已更新。
- [x] **5.4** **FAIL**（停收新请求主导）；已如实登记；**不**回滚 Task 4；产品修复须另授权。

**验收**：INDEX 与 `baselineRevision` 一致；无静默改 passLines。

### Task 6：收口后自检

- [ ] **6.1** `npm run lint:spec-docs`（含 stale-status）绿。
- [ ] **6.2** 可选 `node scripts/uat/check-e2e-ledger.mjs`。
- [ ] **6.3** 确认无「可上线」误主张；D-1／OQ-3（若案 A）／QDS（若未 PASS）边界句仍在。

---

## 3. 委托人裁定点

| # | 事项 | 默认 |
|---|---|---|
| D1 | OQ-3 案 A 缩窄 vs 案 B 广义 | **已裁＝案 A（2026-11-28）** |
| D2 | 增量 S5 是否等待 QDS r2 PASS | **不等待**（与 Spec 增量出口＝SC-11–14／QDE 一致） |
| D3 | P1-84 是否因候选 digest ≠ UAT `8b8fb83c` 而强制重跑事件循环长窗 | **不强制**（同线平滑升级＋冒烟即可）；委托人要求则加 W2 延长窗 |
| D4 | W4 是否纳入本批必做 | **建议另日必做加固**，但不挡 S5 |

---

## 4. 风险与回退

| 风险 | 回退 |
|---|---|
| 共宿主干扰毁 PES／QDS | 停跑；登记污染；另约独占窗；不改产品阈值 |
| SC-10 环境缺依赖 | 只修环境；不改断言期望冒充绿 |
| QDS r2 仍 ST-03／04 FAIL | INDEX FAIL；Debugger 单独立项；P1-89 S5 保持 |
| OQ-3 裁 B | 写诚实停在 S4；增量可单独 S5 |
| 磁盘写满 | 先 W0 prune；余量不足不开 W2／W4 |

---

## 5. 总时间盒

| 批次 | 内容 | 净工时 |
|---|---|---|
| 批一 | W0＋W1＋Task 1 材料 | ~2–3 h |
| 批二 | W2 P1-84 S5 | ~1 h |
| 批三 | W3 P1-89 双段 S5（OQ-3 已裁） | ~1–2 h |
| 批四 | W4 QDS r2 | ~2 h＋排队 |

合计约 **1–2 个工作日**（含裁定等待）；纯文档收口可压缩，压测窗不可压缩进静默窗。

---

## Changelog

| 版本 | 变更 |
|---|---|
| v1.4 | 2026-11-28 W4 干净复跑：QDS r3-retry **FAIL 仅 ST-02／ST-03**（StartedAt 稳定；ST-04–09 PASS）；≠ 可上线 |
| v1.3 | 2026-11-28 W4：QDS `baselineRevision=3` 污染跑 **FAIL**（中途重启／drain）；≠ 可上线 |
| v1.2 | 2026-11-28 执行完成：W0–W3；双 S5 收口记录落盘；W4 QDS r2 另日；≠ 可上线 |
| v1.1 | 2026-11-28 委托人裁定 OQ-3＝案 A 并批准开始执行（W0 起） |
| v1.0 | 2026-11-28 委托人批准制定；共用镜像＋分时窗；P1-84／P1-89（写诚实｜增量）分闸收口；QDS r2 默认不挡增量 S5 |
