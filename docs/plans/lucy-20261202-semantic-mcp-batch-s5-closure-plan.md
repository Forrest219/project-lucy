# 语义配置／MCP 问询工具批次 → S5 收口推进计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 收口推进任务单／**v1.0（已批准）** |
| 日期 | 2026-12-02 |
| 委托人 | xingchen |
| 范围 | 前序对话确认的「语义配置 × MCP 问询工具」批次 |
| 状态 | **已批准**（2026-12-02）。D1–D4 按建议。**Wave A 已完**（0147 S5）。**Wave B 已完**（0148 UAT PASS＋S5；同日运行代码授权后执行） |
| 授权边界 | Wave A＝文书收口（已执行）。Wave B＝可改 0148 运行代码（已授权 2026-12-02）。**功能合同收口 ≠ UAT PASS ≠ 可上线** |
| 验收 | Wave A：0147→S5＋收口记录＋lint；Wave B：0148 UAT PASS→S5；Wave C：0128／P1-78 分轨登记 |
| 配对 | [REQ-0147 Spec](../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) · [REQ-0148 Spec](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) · [REQ-0128 Spec](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md) · [P1-78 Spec](../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) |

> **For agentic workers:** 批准后按 Wave 顺序执行；每 Wave 结束写证据／改台账，再进下一 Wave。REQUIRED：收口镜像按 DEVELOPMENT「状态登记只有一份现值」。

---

## 目标

把本批**仍可走功能合同**的条目推进到 **S5**；明确不可标 S5 的条目另轨；列出每条真实缺口与验收。

## 开工前置

- 委托人已批准本单 v1.0 与 D1–D4（2026-12-02）。
- Wave A 已授权；Wave B 改运行代码须另行明示。
- 收口镜像按 DEVELOPMENT「状态登记只有一份现值」。

## Architecture（推进口径）

1. **已 S5 的不动**（只核对镜像一致，不重开合同）。
2. **UAT 已绿、缺收口文书的**：走「收口记录 + 阶段码同批改 S5」（无新产品代码）。
3. **UAT 未全绿的**：先关测试／产品缺口 → INDEX PASS → 再 S5。
4. **发布取证条**：**禁止标 S5**；出口码是 `X_REL`。
5. **仍停在 S1 的**：默认**不挤进本批 S5**；若委托人要并进，须另开终稿确权＋开发授权。

---

## 批次盘点（现值）

| REQ | 主题 | 开发台 | 测试台 | 本批目标 |
|---|---|---|---|---|
| **REQ-0126** | 语义配置 × MCP query-bind 护栏 | **S5** | PASS | **已完** — 不改 |
| **REQ-0124**（＋P1-89 形状） | 真明细／`lucy_query` 拉数形状 | **S5** | QDE／QDS PASS | **已完** — 不改 |
| **REQ-0147** | 普通查数不走全域元数据工具 | **S5** | **PASS**（规模档） | **已完**（Wave A 2026-12-02） |
| **REQ-0148** | 语义正式发布后问数面装载 | **S5** | **PASS**（Wave B） | **已完**（2026-12-02） |
| **REQ-0128** | 问询期 query-bind 失败可追溯 | **S1** | `not_registered` | **默认移出本批**（见决策 D1） |
| **P1-78／REQ-030-099** | MCP 问询性能基准与持续门禁 | **S4** | SEED_ONLY／11-30 正式 MCP 臂 FAIL | **不得标 S5**；另轨 `X_REL`（见决策 D2） |

### 已确认「开发大体完成」的边界

- **0147**：实现＋单测＋规模档 UAT 已绿；缺口＝**功能合同收口文书与 Spec／Plan／e2e 状态镜像**（头部仍写 UAT NOT RUN，与 INDEX 矛盾）。
- **0148**：实现＋CR 已有；**整套 UAT 未全绿**，不能主张开发「验收完成」。
- **0126／0124**：开发与收口均已完。
- **0128／P1-78**：不在「已完成开发 → 直接 S5」路径上。

---

## 待审批决策

| ID | 议题 | 建议默认 | 备选 |
|---|---|---|---|
| **D1** | REQ-0128 是否纳入本批冲 S5？ | **否**（仍 S1；升 S2 前不做详细设计／Plan，与现行 Spec 一致） | 纳入 → 先终稿确权＋开发授权，另立全漏斗 Plan |
| **D2** | P1-78 本批如何处理？ | **移出 S5 叙事**；另开「正式臂／SOAK／LONG_FOLLOW → `X_REL`」任务单 | 本批只做缺口登记，不跑性能 |
| **D3** | REQ-0148 SPX-05 造 `failed` 不稳定 | **允许有限产品补丁**（稳定失败注入或可复现 settle 失败路径），仍属 0148 出口内 | 委托人接受 SC-05 永久 GAP／改合同（须明示；本单默认不接受） |
| **D4** | 0147 Spec 头部仍写 UAT NOT RUN | **收口时同批改成与 INDEX 一致**（PASS＋跑次锚点） | 要求复跑后再收口（建议不必要：INDEX 已有规模档绿跑） |

请审批时逐条勾选或改写 D1–D4。

---

## Wave 0 — 基线对齐（无产品改动）

- [x] 复核 INDEX／e2e／backlog 与 Spec 头部阶段码差集（至少 0147、0148）。
- [x] 冻结本单范围：默认 **0147 + 0148 → S5**；0126／0124 只读；0128／P1-78 按 D1／D2。
- [x] 委托人批示本单（2026-12-02「批准你的建议」；D1–D4 按建议默认）。

**出口**：本文件状态改为「已批准／v1.0」；记下批准日期与 D1–D4 裁定。

---

## Wave A — REQ-0147 → S5（优先：零／低风险文书）

**缺口（仅此）**

1. Spec／Plan 状态行仍 S3，且误写「UAT NOT RUN」。
2. 尚无 `docs/reviews/*-req0147-s5-closure-record.md`。
3. backlog／e2e 阶段码未到 S5。

**任务**

- [x] **A1** 写 [0147 收口记录](../reviews/2026-12-02-req0147-s5-closure-record.md)：SC-01–SC-08 → 证据落点（单测路径 + [OQM r0-04](../qa/uat/suites/ordinary-query-metadata/runs/2026-12-01-kscc-oqm-r0-04.md)）。
- [x] **A2** 同批改：Spec／Plan／backlog／e2e／docs／plans README／INDEX → **S5**。
- [x] **A3** `lint:inventory-stage` PASS；本条相关 status 镜像已对齐。仓库全量 `lint:spec-docs` 仍有与本批无关的存量 FAIL（REQ-0156／0157），不挡本条收口。
- [x] **A4** 边界句写入收口记录：**本条收口不表示可上线**；不改写 P1-88／REQ-0142 历史 PASS 跑次。

**验收**：开发台 S5；测试台仍 PASS；收口记录可链；门禁绿。

**不授权**：改 MCP 产品行为；复开 OQM 全矩阵（除非 D4 选复跑）。

---

## Wave B — REQ-0148 → UAT PASS → S5（主缺口）

### B 缺口明细（测试台现值）

| 用例 | 现值 | 缺口性质 |
|---|---|---|
| SPX-R0／01／02／03／07 | PASS（r3／r4） | 可继承，复跑时回归 |
| **SPX-04** | **FAIL** | WebUI：窗内「问数面待确认」难截；与 StatusPill 文案／时序有关（浏览器臂强制） |
| **SPX-05** | **BLOCKED** | 独立源路径**无法稳定**造 `semanticExecutionStatus=failed`＋STALE；kill／yank 不稳定 |
| **SPX-06** | **FAIL** | 随必做未全绿连带失败（档位本身 r3 已记） |
| Spec／e2e 头部 | 仍写 UAT 未取证／暂缓 | 与 INDEX FAIL 不同步 |

### 任务

- [x] **B0** 授权确认：2026-12-02「授权 Wave B，可改 REQ-0148 运行代码」。
- [x] **B1** SPX-05：正式使用 `semantic-settle-fault.json`；证据脚本改 fault 缝；`spx-05-waveb.json` PASS。
- [x] **B2** SPX-04：工作台发现轮询；浏览器截到「问数面待确认」＋双 StatusPill（`spx-04-waveb-browser.json`）。
- [x] **B3** 整套 PASS（[Wave B 跑次](../qa/uat/suites/semantic-publish-execution-reload/runs/2026-12-02-cursor-spx-waveb.md)）；INDEX／suite 已改。
- [x] **B4** [0148 收口记录](../reviews/2026-12-02-req0148-s5-closure-record.md)；Spec／Plan／backlog／e2e → **S5**。
- [x] **B5** 边界：≠ 可上线；≠ 客户 ksc 现场已修；lean 通过不计。

**验收**：INDEX＝PASS；SC-01–07 均有 target-3m 证据；阶段 S5。

**阻塞判定**

| 阻塞 | 解除 |
|---|---|
| SPX-05 仍无法造 failed | 执行 D3：产品补丁 **或** 委托人改合同／接受 GAP（默认走补丁） |
| target-3m 环境不可用 | 不得降档 lean 主张 PASS；记 BLOCKED 并停 S5 |

---

## Wave C — 显式不纳入本批 S5（登记）

### C1 — REQ-0128（默认）

- 保持 S1；不立详细 Plan／套件（现行 Spec）。
- 若 D1＝纳入：另开「S1→S2 终稿 → 开发授权 → 实现 → UAT → S5」全漏斗，**不与 Wave A／B 并行抢带宽**。

### C2 — P1-78（禁止 S5）

- 闭口层级＝**发布取证** → 终态 **`X_REL`**，不是 S5。
- 剩余：正式臂全过线、SOAK、LONG_FOLLOW oracle、连续无人值守、SC 挂证；**不改产品优化代码**（合同原文）。
- 本批只在收口汇报里一句指向既有 Spec／GAP-UAT-P1-78；不假装「问询工具优化已 S5」。

---

## 执行顺序与并行

```
Wave 0（审批）
    → Wave A（0147 收口，可先做）
    → Wave B（0148：B1∥B2 设计／补丁 → B3 整套 UAT → B4 收口）
    → Wave C 仅登记（除非 D1／D2 改裁）
```

- A 与 B0–B2 设计可并行；**B3 整套复跑期间避免同栈破坏性夹具打架**。
- 默认**不** `git commit`（另嘱）。

---

## 验收

- Wave A：0147 Spec／Plan／backlog／e2e＝**S5**；[收口记录](../reviews/2026-12-02-req0147-s5-closure-record.md)可链；`lint:inventory-stage` 绿；INDEX 仍 PASS。
- Wave B：`UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION`＝**PASS**（target-3m）；0148＝**S5**＋收口记录。
- Wave C：0128 仍 S1；P1-78 不标 S5（另轨 `X_REL`）。
- 全句：**本批 S5 ≠ 可上线**。

## 完成定义（本单）

- [x] D1–D4 有委托人明示裁定。
- [x] REQ-0147＝**S5**＋收口记录。
- [x] REQ-0148＝测试台 **PASS**＋**S5**＋收口记录。
- [x] 0126／0124 仍为 S5，无回退。
- [x] 0128／P1-78 按裁定登记，**不出现「已 S5」误叙事**。
- [x] 全句边界：**本批 S5 ≠ 可上线**。

---

## 风险

| 风险 | 缓解 |
|---|---|
| 0148 SPX-05 变成无底洞 | 时限：B1 先出「可复现 failed」设计／补丁评审；超 1 个工作日仍不可造 → 升级委托人裁 D3 |
| Spec／INDEX 状态漂移 | Wave 0 差集 + 每 Wave 收口同批改镜像 |
| 把 P1-78 说成工具优化已收口 | Wave C 强制分轨；对外汇报用「测量门禁／X_REL」 |

---

## 批准勾选（已裁定）

- [x] **批准本单为执行依据**（升 v1.0；2026-12-02）
- [x] D1：0128 **移出本批**
- [x] D2：P1-78 **移出 S5／另轨 X_REL**
- [x] D3：0148 SPX-05 **允许产品补丁**（Wave B 动手前仍须明示「可改 0148 运行代码」）
- [x] D4：0147 **凭现有 PASS 直接收口**
- [x] 执行授权：**计划 + Wave A**（Wave B 运行代码另批）
)