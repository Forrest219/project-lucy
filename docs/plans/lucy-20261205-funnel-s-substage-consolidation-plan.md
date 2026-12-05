# 漏斗阶段码并入 S1–S5（子态 MECE）实施计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | 漏斗阶段码并入 S1–S5（子态 MECE）实施计划 |
| 文档类型 | Plan／治理改版提案 |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [`lucy-20261122-spec-status-funnel-gate-spec.md`](../specs/lucy-20261122-spec-status-funnel-gate-spec.md) D1／D2／D8／D8b；DEVELOPMENT「开发台漏斗阶段码」；本机 2026-12-05 漏斗快照 |
| 适用范围 | 漏斗阶段字典／lint／存量 Spec·Plan·常青池同码迁移。本文件 ≠ 可上线 |
| 输出位置 | `docs/plans/lucy-20261205-funnel-s-substage-consolidation-plan.md` |
| 阶段 | S4 |
| 状态 | S4｜v0.2。委托人 2026-12-05 确认取消顶层 X_* 并授权迁移；漏斗 Spec v1.4.1／DEVELOPMENT／lint／存量 Spec·Plan·常青池同码已落地，审阅缺口已由 `4af24a08` 闭合（[审阅与自检](../reviews/2026-12-05-funnel-s-substage-consolidation-review.md)），P1-11 已按委托人裁定改为 `S5.defer`。待（可选）裸 S5→S5.func 显式化。≠ 功能合同收口 |
| 评审 | [2026-12-05 审阅报告与优化自检](../reviews/2026-12-05-funnel-s-substage-consolidation-review.md) |
| 授权边界 | 委托人 2026-12-05 明示同意并入 S1–S5、取消 X、迁移存量 X 任务。授权范围＝漏斗 Spec／DEVELOPMENT／`lint-spec-docs`／相关 Spec·Plan·常青池阶段码；不改业务运行时代码；不授权可上线 |
| 验收 | `npm run lint:status-funnel` 与 `lint:inventory-stage` 通过；无 Spec「阶段」格仍为顶层 X_*；完成率分列口径写入 DEVELOPMENT／常青池「收口分列」 |

> **For agentic workers:** v0.2 迁移波已落地（取消顶层 X_*）。后续仅允许抽检修复与（另授权）裸 `S5`→`S5.func` 显式化；不得把旧 `X_*` 写回阶段格。

**Goal:** 在保持「一条主漏斗 + MECE」的前提下，取消独立 X_* 顶层码，把退出／旁路终态并入 S1–S5 的子态，使看板只读 S 轴。

**Architecture:** 重定义 **S5＝终态带（离开在途）**，用 `S5.<kind>` 表达闭口／退出种类；S1–S4 保留进度语义，可选再拆子态。X_REL 并入 S5；X_DEF／X_SUP 只有在「S5＝终态带」语义下才能 MECE 并入，不能并进「S5＝功能合同成功收口」旧义。

**Tech Stack:** Spec／Plan 元数据、`scripts/lint-spec-docs.mjs`（`status-funnel`／`inventory-stage`）、`docs/governance/DEVELOPMENT.md`、常青池阶段列、漏斗 canvas。

## 目标

在保持「一条主漏斗 + MECE」的前提下，取消独立顶层 `X_*`，把退出／旁路终态并入 S5 子态，使看板只读 S 轴；存量 X 条目迁到对应 `S5.*`。

## 开工前置

- 委托人确认 S5＝终态带，并授权取消 X、迁移存量。
- 漏斗门禁 Spec 可修订；`lint:status-funnel`／`lint:inventory-stage` 可改。
- 不改 WebUI／Proxy／KTX 运行时代码。

## Global Constraints

- 主路径可用性：改治理字典不得让既有 Spec 登记失真或完成率把「退出」算成「收口成功」。
- 一条主进度：实施期仍只走 S1→S2→S3→S4；禁止恢复「第二条从零爬的漏斗」。
- S5 与「成功收口」分列统计：看板完成率只计 `S5.func`（可选单列 `S5.rel`）；**禁止**把所有 `S5.*` 相加冒充完成率。
- 闭口层级字段保留：`功能合同`／`发布取证` 仍是正交维度；子态码必须与闭口层级可机检一致。
- 存量迁移须可逆、可 lint；grandfather 策略另批，不得 silently 改业务运行时。

---

## 0. 盘点结论（能否并入）

### 0.1 现状（2026-12-05 tip）

| 顶层码 | 份数 | 闭口层级观察 | 语义 |
|---|---:|---|---|
| S1–S4 | 77 | 在途 | 进度 |
| S5 | 71 | 功能合同收口 | 成功终态（旧义） |
| X_REL | 2 | 均为「发布取证」 | 另一类成功终态 |
| X_DEF | 5 | 均为「功能合同」但未收口成功 | 退出（延期／不做） |
| X_SUP | 0 | — | 被取代退出 |

### 0.2 直接回答

| 旧码 | 能否并入 S1–S5 | 条件 |
|---|---|---|
| **X_REL** | **能** | 并入 **S5 子态**（发布取证收口）。实施期本来就走 S1–S4；只改收口终态名。须废止现行 D8「禁止发布取证标 S5」，改为「发布取证收口必须 `S5.rel`，禁止 `S5.func`」。 |
| **X_DEF** | **条件能** | 只有先把 **S5 从「功能合同成功收口」扩成「终态带（离开在途）」**，才能用 `S5.defer`／`S5.wont` 承接。若 S5 仍只表示成功收口，则 **不能** 映射到任一 S1–S5（会破坏漏斗单调性或 MECE）。 |
| **X_SUP** | **同 X_DEF** | 并入 `S5.superseded`；今日 0 份，迁移成本低，但字典必须预留。 |

**不能做的假合并：** 把 X_DEF 标成 S1（像还在草案）、或标成旧义 S5（像做完了）。

### 0.3 与委托人路线的对齐

委托人方向「合并到 S1–S5，S5 内扩 S5-1／S5-2，其它 S 也可拆，且 MECE」——**可行的唯一干净解**是：

1. **S1–S4**＝在途进度（可再拆子态，不改变「仍在漏斗里」）。
2. **S5**＝终态带（已离开在途）；内部按处置 MECE 拆分。
3. 观察 0.40 进度时，主窗仍是 **S1–S4**；S5.* 做终态构成，不把整带当完成率。

---

## 1. 推荐目标字典（v1 提案）

### 1.1 顶层（漏斗序，MECE）

| 顶层 | 含义 | 在途？ |
|---|---|---|
| S1 | 草案（终稿未确权） | 是 |
| S2 | 终稿已确权（未获开发授权） | 是 |
| S3 | 开发授权已获得（未报落地） | 是 |
| S4 | 实现已落地／待验收（合同未终态） | 是 |
| S5 | **终态带**：已离开在途 | 否 |

### 1.2 S5 子态（处置 MECE；建议码）

文法二选一（确权时定一种）：

- **点分**：`S5.func` `S5.rel` `S5.defer` `S5.wont` `S5.superseded`（推荐：机器稳、可读）
- **连字**：`S5-1` … `S5-5`（须另附固定对照表，忌口头「S5-2」无表）

| 子态（点分） | 连字草案 | 承接旧码 | 中文原子 |
|---|---|---|---|
| `S5.func` | S5-1 | 旧 **S5** | 功能合同已收口 |
| `S5.rel` | S5-2 | 旧 **X_REL** | 发布取证已收口 |
| `S5.defer` | S5-3 | 旧 **X_DEF**（延期） | 延期 |
| `S5.wont` | S5-4 | 旧 **X_DEF**（结案不做） | 结案不做 |
| `S5.superseded` | S5-5 | 旧 **X_SUP** | 被取代 |

**完成率分列（硬）：** `rate_func = count(S5.func) / coded`；`rate_rel = count(S5.rel) / coded`；**禁止** `sum(S5.*)` 当完成率。

### 1.3 S1–S4 可选子态（第二波，不阻塞 X 合并）

仅在有稳定观察需求时加；须仍 MECE 且不改变顶层进度：

| 顶层 | 候选子态 | 用途 |
|---|---|---|
| S4 | `S4.landed`／`S4.accept` | 拆「实现已落地」vs「待验收」（今日软一对多） |
| S1 | `S1.draft`／`S1.parked` | **不要**用 parked 承接 X_DEF；延期走 S5.defer |
| S3 | （暂不拆） | 避免与授权口令门禁纠缠 |

**v1 范围建议：** 先落地 **S5 子态 + 消灭顶层 X_***；S4 子态另授权第二波。

### 1.4 否决的备选（记录）

| 方案 | 否决原因 |
|---|---|
| X_REL→S5、X_DEF 仍叫 X_DEF | 只消一半噪音，看板仍双族 |
| X_DEF→S1.x | 破坏「S1＝活跃草案」；延期≠草案 |
| 双轴：`阶段=S4` + `处置=DEF` 且阶段格仍纯 S | 表达力强，但违背「合并到单一 S 轴」的委托人观感目标；可作退路 |
| 把所有 S5.* 加总当完成率 | 直接违反今日降熵口径与委托人「观察 0.40 推进」目的 |

---

## 2. 裁定清单（确权前必须勾）

| ID | 问题 | 推荐裁定 |
|---|---|---|
| OQ-A | S5 是否改为「终态带」 | **是**（否则 X_DEF 无法 MECE 并入） |
| OQ-B | 子态文法 | **点分 `S5.kind`**（lint 简单；连字作展示别名） |
| OQ-C | X_DEF 是否拆 defer／wont | **拆**（今日一对多已在 §3.1；合并会损 MECE） |
| OQ-D | 发布取证收口后口语 | 「推进到 S5.rel／发布取证收口」；禁止再说「不能叫 S5」 |
| OQ-E | 存量 X_DEF 如何拆 defer vs wont | 人工读状态行；写迁移表；不确定标 `S5.defer` 并开 OQ |
| OQ-F | S4 子态是否同批 | **不同批**（减爆破面） |
| OQ-G | 常青池「阶段」列 | 与 Spec **同码**（含点分）；`inventory-stage` 同步 |

---

## 3. 影响面

| 面 | 路径 | 变更 |
|---|---|---|
| 漏斗 Spec | `docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md` | 修订 D2／D8／D8b／§3.1／§4.1；版本 + 变更行 |
| DEVELOPMENT | `docs/governance/DEVELOPMENT.md` | 阶段码表与「不是两套漏斗」段同步 |
| Lint | `scripts/lint-spec-docs.mjs` | `FUNNEL_CODES`；D8 改为 S5.rel；D4 仅约束 `S5.func`；D8b→`S5.rel`；inventory 前缀 |
| 夹具／CI | lint 单测、`lint:status-funnel`、`lint:inventory-stage` | 新码绿；旧 X_* 红或迁移窗 |
| 存量 Spec／Plan | 2×X_REL、5×X_DEF、71×S5→`S5.func` | 迁移脚本或批次 PR |
| 常青池 | `docs/backlog/README.md`／`archive.md` | 同码镜像 |
| 观察面 | funnel canvas | 主轴 S1–S4；S5 带堆叠为终态构成 |

粗算迁移：`S5→S5.func` ×71 + `X_REL→S5.rel` ×2 + `X_DEF→S5.defer|wont` ×5 ≈ **78 处阶段格**（另加配对 Plan／池行）。

---

## 4. 任务拆解（授权后执行）

### Task 1: 漏斗 Spec 修订稿（文档合同）

**Files:**
- Modify: `docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`
- Modify: 本 Plan 头部状态（仍 ≠ 开发授权）

- [ ] **Step 1:** 写入 OQ-A…G 裁定表与目标字典 §3.1
- [ ] **Step 2:** 改 D2＝终态带子态；改 D8＝发布取证收口=`S5.rel`；改 D8b 针对 `S5.rel`；D4 仅 `S5.func`
- [ ] **Step 3:** 明确完成率分列伪代码；禁止 `sum(S5.*)`
- [ ] **Step 4:** 委托人／Codex 终稿确权（文档闸）

**验证:** Spec 头部阶段仍为既有码直至迁移窗；评审记录勾上 OQ。

### Task 2: Lint 与夹具（开发授权后）

**Files:**
- Modify: `scripts/lint-spec-docs.mjs`（`FUNNEL_CODES`、D4／D8／D8b、inventory 前缀）
- Modify: 相关 `scripts/**/*.test.mjs` 或既有 lint 夹具

- [ ] **Step 1:** 先写失败用例：旧 `X_REL`／`X_DEF` 非法；`发布取证`+`S5.func` 失败；`发布取证`+`S5.rel` 通过
- [ ] **Step 2:** 实现码表与规则
- [ ] **Step 3:** `npm run lint:status-funnel`／`lint:inventory-stage` 在迁移前用 feature flag 或双认窗（见 Task 3）

**验证:** 新夹具全绿；未迁移存量在双认窗内不红。

### Task 3: 存量迁移

**Files:**
- Modify: 71+2+5 Spec「阶段」格 + 配对 Plan + backlog 行
- Create: `inbox/` 迁移清单（可删）

- [ ] **Step 1:** 生成清单：`S5→S5.func`、`X_REL→S5.rel`、X_DEF 人工分类
- [ ] **Step 2:** 批量改 Spec／Plan；池同码
- [ ] **Step 3:** 关双认窗；CI 只认新码
- [ ] **Step 4:** 抽检：2 份发布取证、5 份原 X_DEF、抽样 5 份原 S5

**验证:** `lint:status-funnel`＋`lint:inventory-stage` 全绿；完成率脚本分列输出。

### Task 4: 观察面与沟通

**Files:**
- Modify: funnel canvas；可选 DEVELOPMENT 读图口径一小节

- [ ] **Step 1:** 主图只强调 S1–S4 与 `0.35→0.40` 变化
- [ ] **Step 2:** S5 带用堆叠／表展示 func／rel／defer／wont
- [ ] **Step 3:** 对内说明：「S5 变终态带 ≠ 完成率暴涨」

**验证:** 看板不会把 71+2+5 加成「S5 完成」。

### Task 5:（可选第二波）S4 子态

- [ ] 仅当 OQ-F＝同批或另授权时开启；否则 SKIPPED

---

## 验收

- [x] 漏斗 Spec v1.4：D2／D8／D8b／§3.1／§4.1 取消顶层 X_*
- [x] `FUNNEL_CODES` 仅含 S1–S4／S5／S5.*；旧 X_* 夹具失败
- [x] 存量 Spec「阶段」无顶层 X_*；配对 Plan／常青池同码
- [x] `npm run lint:status-funnel`／`lint:inventory-stage` 通过
- [ ] （可选）裸 `S5` 批量显式化为 `S5.func`——另授权

## 完成定义

Task 1–4 的迁移与门禁已合入工作树；观察面口径已更新；本 Plan 阶段可达 S4。功能合同收口（S5）另批：须抽检通过且（若做）裸 S5 显式化关闭。≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| S5 改义导致「完成率」被误读 | 门禁＋canvas＋DEVELOPMENT 三处写死分列；迁移公告 |
| X_DEF 拆 defer／wont 判错 | 迁移表人工签核；不确定默认 defer |
| 点分码破坏既有正则 | Task 2 先改正则再迁 |
| 与 0.40 业务交付抢带宽 | 本改版不入 0.40 核心分母 |

回滚：git 可逆；必要时临时恢复旧 `FUNNEL_CODES`（须另授权）。

---

## 6. 决策记录

委托人 2026-12-05 明示：**同意都并入 S1–S5，取消 X，并将当前 X 状态任务合并到 S1–S5**（OQ-A＝是）。v1 仅消灭顶层 X_*；S4 子态另波。
