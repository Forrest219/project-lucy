# REQ-0131 ＋ P1-75 真实压力 UAT 收口计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | UAT／功能合同收口编排计划／**v0.1** |
| 日期 | 2026-11-30 |
| 委托人 | xingchen |
| 范围 | **REQ-0131**（`UAT-PDS-08`）＋ **P1-75／REQ-030-096**（含降级 UI 合同附件；主 Spec 现值） |
| 硬约束 | **必须**完成真实前台／真实 Docker 的模拟压力 UAT；禁止 lean／缩夹具冒充规模门禁；功能合同收口 ≠ UAT PASS ≠ 可上线 |
| 状态 | **路径 A 已裁定**；Wave 1A.4／0138 S5 已齐；**Wave 2 开跑中**（2.1／2.2 09-A／09-B **PASS**；2.3 G1：R0 PASS、暖态并发 P50 **FAIL**）；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 可跑真实压力 UAT、写跑次／INDEX／收口记录；不得改产品运行代码（缺陷走 Debugger） |
| 验收 | REQ-0131 `UAT-PDS-08` 与 P1-75 正式压力／混压 PASS；两条具备提请 S5 收口的证据 |
| 关联 | [0131 Spec](../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md) · [0131 Plan](lucy-20261130-large-catalog-role-config-ui-perf-plan.md) · [P1-75 Spec](../specs/lucy-20261123-interactive-read-resilience-spec.md) · [降级 UI 合同](../specs/lucy-20261124-p175-degraded-read-ui-contract-spec.md) · [PDS](../qa/uat/suites/page-dom-scale/suite.md) · [IRR](../qa/uat/suites/interactive-read-resilience/suite.md) · [scale-baseline §1.3](../qa/uat/scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) · [REQ-0138](../backlog/entries/REQ-0138-target-3m-scale-perf-test-infra.md) |

**Goal:** 在真实 `target-3m`（或等价手核水位）＋ `2C/2Gi` 隔离栈上，完成 REQ-0131 的 `UAT-PDS-08` 与 P1-75 的正式压力／混压 UAT，使两条具备提请 S5 功能合同收口的证据；不得用单元测或 lean 冒烟替代。

## 目标

在真实 `target-3m`（或等价手核水位）＋ `2C/2Gi` 隔离栈上完成 REQ-0131 `UAT-PDS-08` 与 P1-75 正式压力／混压 UAT，为两条 S5 功能合同收口备齐证据。

## 开工前置

- `target-3m` 水位可用（REQ-0138 基建已 S5）；高压窗已预约；判定器／断言接线完成。

## 验收

- `UAT-PDS-08` 与 P1-75 G1 R0–07／09-A／09-B 全绿（暖态并发 P50 缺口关闭）；收口记录与状态镜像完成。

## 风险

- 暖态并发 P50 FAIL（Wave 2.3）：已暴露，需回归或委托人裁定 GAP；不得用 lean 缩夹具冒充规模 PASS。

---

## 0. 进展快照（2026-11-30 核对）

### 0.1 REQ-0131 — WebUI 大目录 Role 配置防卡死

| 台 | 现值 |
|---|---|
| 需求台 | `S3-in-progress`；P0；终稿＋开发授权已齐（2026-11-30） |
| 开发台 | Spec／Plan **v1.0**；**Task 1–4 已落地**（batch ≤600、`RoleRowPolicyPanel` 去 N+1、`RoleTableGrants` VirtualWindow、草稿一致性）；单测 **50 passed** |
| 测试台 | `UAT-SUITE-PAGE-DOM-SCALE` 历史 PDS 保留 PASS；**`UAT-PDS-08`＝BLOCKED／NOT RUN**（缺 `target-3m`＋`2C/2Gi`） |
| 收口判定 | **不可提请 S5**：Task 5／SC-01–SC-06 规模压测未取证 |

硬门禁（`cases.md`／Spec SC）：`templates*` ≤5；主工作区 DOM ≤1,500；Long Task Max ≤200ms；勾选 ≤100ms；SC-04／SC-06；视口 1920×1080 真实前台。

### 0.2 P1-75／REQ-030-096 — 交互读韧性（降级 UI 合同随主 Spec）

| 台 | 现值 |
|---|---|
| 需求台 | `S3`；开发授权已齐（含 X0–X6／SC-09／10） |
| 开发台 | A1–A3／X1／X3–X5 **已落地**；X0 **v1.0-sealed**；X2 根因报告 **已入库**；**X6 混压 UAT 未做**；正式 **G1／G2 未封存** |
| 降级 UI 合同 | 附件；**不另立状态**；X5 已挂主路径页；出口挂 09／10 前台逐格 |
| 测试台 | 09-A **PASS**（[跑次](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09a.md)）；09-B **PASS**（[具名扣留](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09b.md)）；**09-C…F／10 NOT RUN**；09-F 改前臂 **BLOCKED until rerun**；正式 G1／G2 未封存 |
| 收口判定 | **不可提请 S5**：缺正式 G1／G2 封存＋09-C 混压＋SC-10 |

### 0.3 共享阻塞：`target-3m` 基建（REQ-0138）

| 项 | 现值 |
|---|---|
| REQ-0138 | **S1**；仅方向入池；无 Spec／无终稿／无开发授权 |
| `check-uat-scale-baseline.mjs` | 仅 `mcp-perf`／`customer-stability`；**无 `--profile target-3m`** |
| 现行 `demo:upgrade:scale` | 灌 §1 全局档（约 2,000 表等），**不满足** §1.3（≥3,200 表／≥200 RLS／宽权限 Role 2,500–3,000 表／≥1,500 Token／双档资源） |
| scale-baseline §1.3 逃生 | 未获 0138 授权前，依赖自动断言的用例须 **手核计数** 或记 `BLOCKED`——**手核 ≠ 免造数**；水位本身仍须真实灌入 |

**评估结论：** 本批收口的关键路径不是再写产品代码，而是 **解锁真实压力夹具**。**路径 A 已裁定**：先落地 REQ-0138 MVP（`--profile target-3m`＋ensure 扩档），再跑 PDS-08／IRR 混压；路径 B（3m-min 手核）本批不采用。

---

## 1. 收口评估（Go／No-Go）

| 判定项 | REQ-0131 | P1-75（含降级合同） |
|---|---|---|
| 终稿＋开发授权 | ✅ | ✅ |
| 运行代码实质完成 | ✅ Task 1–4 | ⚠️ 代码侧大体齐；09-A／09-B 已清；缺 G1／G2／混压 |
| 单元／测程 | ✅ 50 passed | ✅ 判定器／X0 分母可用 |
| **真实模拟压力 UAT** | ❌ `UAT-PDS-08` BLOCKED | ❌ 09-C／X6／正式 G1·G2 未封存 |
| 可主张功能合同收口（S5） | **NO-GO** | **NO-GO** |

**总评：** 两条均处「实现近收口、证据未收口」。在未完成真实压力 UAT 前，任何 S5 主张均为违规。降级 UI 合同随 09／10 一并验收，不单独收口。

---

## 2. 编排原则

1. **压力优先于文书**：先造可压测栈并跑必做压力窗，再写收口记录。
2. **隔离栈＋独占高压窗**：`2C/2Gi` 门禁档；不与 C103／其他混压同窗；共享 lean demo 仅可做 09-A 复验／小 Role 回归，**不可**冒充 09-C／PDS-08。
3. **3m-min 最小子集**（相对 §1.3 全量）：为缩短 0138 等待，本计划允许在委托人确认下先灌下列硬水位并手核；其余 Token／审计／追踪可沿用 §1 scale 或标明观测缺口（**不得**降低表／RLS／宽 Role／资源门禁）：
   - 启用表 **≥ 3,200**
   - RLS 表 **≥ 200**
   - 至少 1 个 Role 显式授权 **2,500–3,000** 表（其中 ≥100 已配行权限）
   - 另备 `catalog_bound` Role ＋ 10–50 表小 Role
   - Lucy **CPU ≤ 2 / RAM ≤ 2Gi**
   - 真实前台 Chrome **1920×1080**
4. **两条串行高压、并行文书**：高压窗同一时间只跑一条压力套件；修 09-A／补测程可与造数并行。
5. **改前臂有判别力**：09-F 须能打出 A 类 503；否则整窗 `BLOCKED`，不得「候选也绿」过关。

---

## 3. Wave 计划

### Wave 0 — 冻结身份与高压窗预约（0.5d）

- [ ] **0.1** 冻结收口候选：`gitSha`／镜像 digest／KTX／`gitDirty`；写入 `inbox/req0131-p175-closure-identity.md`
- [ ] **0.2** `BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（无 `--fresh`）；记下 WebUI／MCP 端口
- [ ] **0.3** 预约独占高压窗（建议标签：`irr-g2-09c`、`pds-08`）；确认不与其他规模套件撞车
- [x] **0.4** 路径裁定：**A**（先 REQ-0138 MVP；2026-11-30）

**出口：** 身份文件＋高压窗日历＋路径裁定（路径已齐；0.1–0.3 仍待执行）。

### Wave 1 — 解锁真实压力夹具（1–3d，关键路径）

**路径 A（已裁定）：**

- [x] **1A.1** REQ-0138 MVP Spec／Plan 已立（[Spec](../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md)／[Plan](lucy-20261130-target-3m-scale-perf-test-infra-plan.md)，v1.0）
- [x] **1A.2** 终稿确权＋**测试基建开发授权**（委托人 2026-11-30「授权执行开发」）
- [x] **1A.3** 实现 ensure／check；本机 demo `UAT_T3M_RELAX_RESOURCE=1 npm run uat:scale-baseline:ensure:target-3m` → check PASS（资源 WARN）；日志 `inbox/uat-0138-ensure-target-3m-3.log`
- [x] **1A.4** `2C/2Gi`（**无** RELAX）复检 check／ensure exit 0（customer-stability 覆盖层；[回执](../../inbox/uat-0138-task8-2c2gi-receipt.md)）；REQ-0138 MVP **S5 已收口**

**路径 B（0138 未授权时的临时逃生，须委托人明示接受手核）：**

- [ ] **1B.1** 在隔离卷上扩展 large-schema／access seed：启用表≥3,200、RLS≥200、宽 Role 2,500–3,000 表
- [ ] **1B.2** 手核计数表写入跑次元数据（连接／Schema／启用表／RLS／Role 授权表数）；缺任一项 → 保持 `BLOCKED`
- [ ] **1B.3** 明确记账：本跑依赖手核，**不**宣称 0138 基建已交付

**出口：** 隔离栈 healthy；3m-min 水位可证明；方可进入 Wave 2／3 压力窗。

### Wave 2 — P1-75：清 09-A ＋ 正式压力／混压（串行高压）

降级 UI 合同随本波 09／10 验收，不另开轨。

- [x] **2.1** 隔离或可复现栈上 **重跑 09-A**：清 `primaryReady`＞10s 与对账 usage **409**（[跑次 PASS](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09a.md)）
- [x] **2.2** 09-B 用进程内具名扣留（对齐 08-B1／B2／B3），消除「判别力弱」GAP（[跑次 PASS](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-09b.md)）
- [ ] **2.3** 正式 **G1**（R0／01–06／08）封存跑次；08-B 按 v1.4 降级 200 口径 — 进度：[R0 PASS＋G1-02 暖态并发 FAIL](../qa/uat/suites/interactive-read-resilience/runs/2026-11-30-cursor-wave2-g1-progress.md)
- [ ] **2.4** 正式 **G2／07**（50 路握手＋问数同窗）在规模档封存
- [ ] **2.5** **09-C 混压**（X6）：规模＋目录突发＋握手／断连＋发现＋问数；A 类／登记表外 503＝`0/N`；真实前台分列计时
- [ ] **2.6** 09-D 停压恢复／09-E 写后首读
- [ ] **2.7** **09-F 改前臂**按 [`09f-prechange-arm-rerun.md`](../qa/uat/suites/interactive-read-resilience/09f-prechange-arm-rerun.md) 重建账本；须复现 A 类 503
- [ ] **2.8** **UAT-READ-RES-10**（SC-10 降级边界安全）
- [ ] **2.9** INDEX／suite 回写；草稿 S5 收口记录（≠ 宣称可上线）

**出口：** SC-01–10 均有可打假跑次；09-A 非 FAIL；X6 有混压证据。缺任一项 → **不得** S5。

### Wave 3 — REQ-0131：`UAT-PDS-08` 真实前台压测（串行高压）

前置：Wave 1 出口＋候选含 Task 1–4。

- [ ] **3.1** 隔离栈 `target-3m`／3m-min ＋ `2C/2Gi`；登录治理账号；打开宽权限 Role
- [ ] **3.2** 按 `UAT-PDS-08` 逐步取证 SC-01–SC-06／E1–E9（Network：`templates*`≤5；Performance：Long Task／勾选；DOM 计数；`catalog_bound` 0 请求；小 Role 回归；保存体＝草稿）
- [ ] **3.3** 写跑次 `docs/qa/uat/suites/page-dom-scale/runs/YYYY-MM-DD-*-pds-08.md`；硬门禁越线＝**FAIL**（非 FAIL-OBSERVE）
- [ ] **3.4** INDEX／0131 Spec·Plan「浏览器验证」回写；草稿 S5 收口记录

**出口：** `UAT-PDS-08` PASS（或如实 FAIL）；仅 PASS 时可提请 0131 S5。

### Wave 4 — 双条 Consolidate

- [ ] **4.1** 核对三台同句：需求池阶段码、Spec 头部状态、INDEX
- [ ] **4.2** 两条均 PASS 时分别落 `docs/reviews/YYYY-MM-DD-*-s5-closure-record.md`
- [ ] **4.3** 显式声明：≠ 可上线；0132／0134／0138 全量不在本批冒充完成

---

## 4. 依赖与并行矩阵

```text
Wave0 身份/窗
   │
   ▼
Wave1 3m 夹具 ─────────────┬──────────────────┐
   │                       │                  │
   │                       ▼                  ▼
   │                 Wave2 P1-75 压力    （修 09-A 产品可与 Wave1 并行）
   │                       │
   │                       ▼
   └──────────────► Wave3 PDS-08（须在 09-C 高压窗之后或错峰）
                           │
                           ▼
                     Wave4 收口文书
```

| 可并行 | 必须串行 |
|---|---|
| 09-A 根因修复／单测；0138 MVP Spec 起草；跑次模板预填 | Wave2 混压 ↔ Wave3 PDS-08 高压窗 |
| X0／判定器校准复跑（无压） | 09-F 改前臂与候选混压（同负载口径、分臂） |

---

## 5. 路径裁定（已锁定）

| 选项 | 状态 |
|---|---|
| **A. 先授 REQ-0138 MVP** | **已选**（2026-11-30） |
| B. 3m-min 手灌手核 | 本批不采用 |

下一步：REQ-0138 MVP Spec／Plan 定稿 → 委托人终稿确权＋测试基建开发授权 → 实现 `--profile target-3m`／ensure → Wave 2／3 压力 UAT。

---

## 6. 明确不做

- 不把 lean／§1 scale（2,000 表）记成 `UAT-PDS-08` PASS
- 不把 09-A／09-B 共享 demo 局部结果升级为 SC-09／X6 全绿
- 不用单元 50 passed 或 X5 挂载主张 0131／P1-75 功能合同收口
- 不改导航 IA；不改 KTX；不把写窗零 503（0132）算进 0131
- 不宣称可上线；不 `git push`（除非另授）

---

## 7. 完成定义（本计划）

1. Wave 1 水位可证明（profile 或手核表）。
2. P1-75：G1／G2 封存＋09-A 非 FAIL＋09-C 混压有跑次＋09-F 有判别力＋10 有跑次 → 可提请 S5。
3. REQ-0131：`UAT-PDS-08` 硬门禁全绿跑次 → 可提请 S5。
4. INDEX／Spec／Plan／收口记录三台同句；≠ 可上线。

---

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-11-30 | 进展核对＋强制真实压力 UAT 的收口编排草案；待路径 A/B 裁定后开跑 |
| v0.2 | 2026-11-30 | 委托人点选 **路径 A**；Wave 0.4 勾选；进入 0138 MVP Spec 设计确认 |
| v0.3 | 2026-11-30 | Wave 2.1：09-A attempt-2 **PASS**（430／430；access-map 短名＋诊断首读）；开 2.2 进程内 display-hold |
| v0.4 | 2026-11-30 | Wave 2.2：09-B **PASS**（258；process-internal display-hold；grace＝5）；下一 2.3 G1 |
| v0.5 | 2026-11-30 | Wave 2.3 开跑：R0 target-3m＋2C/2Gi **PASS**；G1-02 暖态顺序 PASS／并发 P50＝377 **FAIL**（预算 200） |
