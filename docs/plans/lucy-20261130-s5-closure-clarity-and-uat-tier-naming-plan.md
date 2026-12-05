# S5 收口表述清晰化与 UAT 压力档命名 Implementation Plan

> **For agentic workers:** 三路并行（Track A／B／C）。每步勾选。**禁止**改阶段码离开 S5、禁止重开功能合同、禁止改运行代码。

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Implementation Plan／v1.0 |
| 日期 | 2026-11-30 |
| 委托人 | xingchen |
| 状态 | S5.func｜纯文档／测试台表述优化（Track A／B／C 已完成）；≠ 重开功能合同 |
| 授权边界 | 只改 `docs/specs`／`docs/qa/uat`／`docs/reviews`／`docs/governance` 表述；**禁止**改运行代码、vitest、compose |
| 验收 | Track A／B／C 全部勾选；e2e-ledger 同句镜像完成；术语合规 |

**Goal:** 落实委托人 2026-11-30 批准的「S5 Spec／UAT 优化」建议：加粗 0129／0130 非用户场景 UAT 边界、钉死 0125 BC-07 与 QDS 边界、澄清 P1-89 分家表述、纠正 P1-90 INDEX 台账漂移、为 0117／0122（及 0126 弱并发）统一压力档命名。

**Architecture:** 纯文档／测试台表述优化。三 Track 无共享文件写冲突：A＝Spec＋对应收口记录；B＝INDEX＋suite；C＝e2e-ledger＋授权／执行记录。合并时只读复核。

**Tech Stack:** Markdown（`docs/specs`／`docs/qa/uat`／`docs/reviews`／`docs/governance`）。

## 目标

落实委托人批准的「S5 Spec／UAT 优化」建议（Track A 表述钉死、Track B INDEX 台账纠偏、Track C e2e-ledger 镜像），不改运行代码、不重开 S5。

## 开工前置

- 委托人 2026-11-30 批准；三 Track 文件集无写冲突；术语标准可引用。

## 验收

- Track A：0129／0130 加粗「≠ 用户场景 UAT」、0125 BC-07 与 QDS 边界、P1-89 分家表述；Track B：P1-90 INDEX 台账纠偏、0117／0122 压力档正名；Track C：e2e-ledger 同句镜像与执行记录。

## 完成定义

- A1–C2 全部勾选；`lint:terminology` 无新增禁用词；不重开 S5、不新增挡收口 SC。

## 风险

- 文档表述改动误触已收口语义：由「禁止改阶段码离开 S5、禁止重开功能合同」约束与只读复核缓解。

## Global Constraints

- **不重开 S5**：阶段格保持 `S5`；不得新增挡收口的必做浏览器／压力 SC。
- **不改运行代码**、不改 vitest、不改 compose。
- **术语**：遵守 `webui/docs/00-product-terminology-standard.md`；回复与文档不复述密码。
- **档位名**只引用 [`docs/qa/uat/scale-baseline.md`](../qa/uat/scale-baseline.md) §0／§1：`lean`／`scale`／专项压力臂／`target-3m`（本批 **不**强制 `target-3m`）。
- **授权**：委托人 2026-11-30 明示批准建议并授权多 Agent 并行完成优化（本 Plan）。

---

## File map

| Track | Owns (write) | Must not touch |
|---|---|---|
| **A Spec 表述** | `docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md`；`…-row-policy-setup-wizard-spec.md`；`…-question-budget-continuity-agent-context-spec.md`；`…-source-write-api-honesty-spec.md`；对应 `docs/reviews/*-s5-closure-record.md` 补「表述修订」短段 | INDEX、suite、e2e-ledger |
| **B UAT 档位** | `docs/qa/uat/INDEX.md`（P1-90／0117／0122／0125／0126 相关行）；`suites/access-write-window/suite.md`；`suites/budget-analyst-ux/suite.md`；`suites/budget-continuity/suite.md`；`suites/query-bind-blast/suite.md`（弱） | Spec 正文（可读） |
| **C 镜像** | `docs/governance/e2e-ledger.md` 相关行；新建 `docs/reviews/2026-11-30-s5-clarity-uat-tier-optimization-record.md` | Spec 大段改写 |

---

### Task A1: REQ-0129／0130 — 加粗「≠ 用户场景 UAT」

**Files:**
- Modify: `docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md`（状态行＋闭口层级）
- Modify: `docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md`（同上）
- Modify: `docs/reviews/2026-11-29-req0129-s5-closure-record.md`、`…-req0130-…` 各加「2026-11-30 表述修订」一小节

**Produces:** 状态行含「**≠ 用户场景 UAT PASS**」；闭口写明浏览器冒烟／大目录流畅度另案（0130→可挂 0131／PDS，不回写本期必做）。

- [x] **Step 1:** 0129 状态行在现有「≠ 浏览器 UAT PASS」旁并列「**≠ 用户场景 UAT PASS**」；闭口「不在本条出口」补「用户场景浏览器冒烟（另案登记，不挡本条已收口史实）」。
- [x] **Step 2:** 0130 同样处理；并写「大目录向导流畅度归 REQ-0131／`UAT-PDS-08`，不回写本条必做压力档」。
- [x] **Step 3:** 两份收口记录各加修订段：仅表述，阶段仍 S5，不重开 SC。

---

### Task A2: REQ-0125 — 钉死 BC-07 与 QDS 边界

**Files:**
- Modify: `docs/specs/lucy-20261128-question-budget-continuity-agent-context-spec.md`
- Modify: `docs/reviews/2026-11-28-req0125-s5-closure-record.md`

**Produces:** BC-07／Agent 臂条件必做口径；明确 ≠ QDS ST-03、≠ scale 表规模门禁。

- [x] **Step 1:** 状态行／收口范围写清：`UAT-BC-07`（Claude Code 长会话）＝**宿主有 `claude` 二进制时必做**；缺二进制＝该臂 `SKIPPED` 且跑次须明示，**不得**主张「Agent 臂已验」；脚本臂 R0／BC-01／02 仍为无条件必做。S5 史实不重开。
- [x] **Step 2:** SC-BC-07 行或闭口补一句：本条 **不**承担 QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套；**不**要求 `scale`／`target-3m` 表水位。
- [x] **Step 3:** 收口记录补 2026-11-30 表述修订＋指向 INDEX 最新披露。

---

### Task A3: P1-89 — 分家表述钉死

**Files:**
- Modify: `docs/specs/lucy-20261125-source-write-api-honesty-spec.md`（状态行与闭口出口；可修过时「测试台」元数据行若仍写 QDS r1 FAIL）
- Modify: `docs/reviews/2026-11-28-p189-s5-closure-record.md`（短修订段）

**Produces:** 一眼可读：写诚实出口｜真明细终态＝REQ-0124｜QDS＝压力另账且不挡写诚实 S5。

- [x] **Step 1:** 状态行保持 S5；确保含「明细主路径终态已移交 REQ-0124」「压力 QDS 另账／不挡写诚实出口」。
- [x] **Step 2:** 若头部「测试台」仍写 QDS r1 FAIL，改为与 INDEX 一致（QDS r5 PASS 另账；写诚实／形状 PASS），避免现值分叉。
- [x] **Step 3:** 收口记录补修订指针。

---

### Task B1: INDEX — P1-90 台账纠偏

**Files:**
- Modify: `docs/qa/uat/INDEX.md` 行 `UAT-SUITE-SCHEMA-TABLE-APPEND`

- [x] **Step 1:** 判定列去掉错误的「≠ 功能合同收口」；改为「开发台 **S5** 已收口（[收口记录](../../reviews/2026-11-29-p190-s5-closure-record.md)）；≠ 可上线」。保留 PASS 与跑次指针。
- [x] **Step 2:** 环境列可加「夹具约 100 表；**≠** 全局 `scale`／高压门禁」。

---

### Task B2: REQ-0117 — 正名 `scale` 对齐水位

**Files:**
- Modify: `docs/qa/uat/INDEX.md` 行 `UAT-SUITE-ACCESS-WRITE-WINDOW`
- Modify: `docs/qa/uat/suites/access-write-window/suite.md`（元数据／R0）

- [x] **Step 1:** INDEX 环境列写明：隔离栈水位 **对齐全局 `scale` 下限语义**（≥2000 启用表／≥500 Agent；见 `scale-baseline.md` §1）；正式点名「**scale 对齐档**（隔离栈）」；≠ `target-3m`。
- [x] **Step 2:** suite 元数据／R0 同步「scale 对齐」用语；说明零 503／I-O 归 REQ-0132，不在本套件出口。

---

### Task B3: REQ-0122 — 正名「专项压力臂」

**Files:**
- Modify: `docs/qa/uat/INDEX.md` 行 `UAT-SUITE-BUDGET-ANALYST-UX`
- Modify: `docs/qa/uat/suites/budget-analyst-ux/suite.md`

- [x] **Step 1:** 环境／判定写明本套件＝**专项压力臂**（慢源 45–90s＋多 Token／多 Agent＋真实 Claude Code；勾连 IMC-03）；**≠** 全局 `scale` 表水位门禁；**≠** `target-3m`。
- [x] **Step 2:** suite 元数据表增加「压力档」一行同上。

---

### Task B4: REQ-0125／0126 — INDEX／suite 弱补强

**Files:**
- Modify: `docs/qa/uat/INDEX.md`（BUDGET-CONTINUITY；QUERY-BIND-BLAST）
- Modify: `docs/qa/uat/suites/budget-continuity/suite.md`
- Modify: `docs/qa/uat/suites/query-bind-blast/suite.md`（弱）

- [x] **Step 1:** CONTINUITY：披露 BC-07 条件必做／缺二进制 SKIPPED；档位 **lean**；≠ scale／≠ QDS ST-03。
- [x] **Step 2:** QUERY-BIND：写清 **lean**＋真实 `lucy_query` 并发；**不强制** `scale`；观察臂另案。

---

### Task C1: e2e-ledger 同句镜像

**Files:**
- Modify: `docs/governance/e2e-ledger.md`（0129／0130／0125／0117／0122／P1-90／P1-89 相关行）

- [x] **Step 1:** 与 Track A／B 同码同句：S5 不变；补「≠ 用户场景 UAT」／BC-07 条件／scale 对齐／专项压力臂／P1-90 已收口。
- [x] **Step 2:** 不引入新阶段码。

---

### Task C2: 执行记录

**Files:**
- Create: `docs/reviews/2026-11-30-s5-clarity-uat-tier-optimization-record.md`

- [x] **Step 1:** 写清授权、三 Track 文件清单、不重开 S5、验收＝表述与 INDEX／ledger 无矛盾。

---

## Parallel dispatch

```text
Agent A (fixer): Tasks A1–A3
Agent B (fixer): Tasks B1–B4
Agent C (fixer): Tasks C1–C2（可与 A／B 并行；若 ledger 需最终句，可在 A／B 后 30s 再对齐）
```

## Done when

1. 上列文件均已改且阶段仍为 S5。
2. INDEX P1-90 不再写「≠ 功能合同收口」。
3. 0117／0122 可见「scale 对齐」／「专项压力臂」。
4. 0129／0130 可见「≠ 用户场景 UAT PASS」。
5. 执行记录已落盘。
6. **不** `git commit`（除非委托人另令）。
