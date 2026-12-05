# REQ-0127 A1：Task 1–5 多 Agent 执行计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development。本文件是**编排层**；功能合同与逐步实现仍以 [功能 Plan](lucy-20261129-audit-evidence-chain-a1-plan.md)／[Spec](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) 为准。Steps 用 checkbox 跟踪。

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 多 Agent 编排计划 / **v1.0** |
| 日期 / 功能编号 | 2026-11-29／**REQ-0127** |
| 状态 | S5.func｜执行完成（2026-11-29）；配对 Spec 功能合同已收口 |
| 前置 | **S3 开发授权已获得**；Wave 0 DocLock 已落地（Task 0 文档）；运行时代码未动 |
| 授权边界 | 可改运行代码与 UAT 夹具；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 验收 | SC-A1-01–06 与 scale UAT（≥ 万行流水，多 Agent，多种问询类型） |
| 委托人增量 | UAT 须 **scale 档**、问询／调用流水 **≥ 万行**、**多 Agent**、**多种问询类型**；不得在 lean 上主张规模 PASS |

**Goal:** 用最少冲突的多 Agent 并行，按 Wave 完成 Task 0→5，使 SC-A1-01–06 与 scale UAT 可跑。

**Architecture:** 热文件串行、冷文件并行；父 Agent 只做合入／评审／派发，不与子 Agent 抢同一文件写锁。

**Tech Stack:** 同功能 Plan（TS／Vitest／Docker demo／scale-baseline）。

## 目标

按 Wave 完成 Task 0→5（manifest＋`empty_scope`、`turns.csv` 入包、分类同源＋v1 legacy＋门禁、UI-A1、Seed-A1 夹具），使 SC-A1-01–06 与 scale UAT 可跑；功能合同以配对 [Spec](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) 为准。

## 开工前置

- 终稿确权＋S3 开发授权已获得；Wave 0 DocLock 落地；热文件串行／冷文件并行写锁约定生效（见 §1）。

## 验收

- SC-A1-01–06 全部关闭；scale UAT（≥ 万行流水、多 Agent、多种问询类型）PASS；INDEX／收口记录与状态镜像同批完成。

## 完成定义

- Task 0→5 全部勾选；配对 Spec 功能合同收口（S5）；边界句「功能合同收口 ≠ UAT PASS ≠ 可上线」。

## 风险

- 热文件写冲突：由 §1 File ownership 写锁与父 Agent 合入评审缓解。
- scale 档不可用（缺 target-3m 基建）：不得在 lean 上主张规模 PASS；按委托人增量要求停下补基建。

## Global Constraints

- 不改 KTX；不改 ACL／预算；不新增导航 IA
- **F-8**：禁止擅自给 `calls-v2.csv` 加列；SC-A1-03 默认走「list 与 pack 两侧均经 `readPrimaryStatus` 汇总」；若需加列须停下请委托人批准＋`goldenRevision` bump
- UI／下载名／Content-Disposition 禁「SOX」「正式保全」
- 主路径：访问日志列表可用；UI 默认 diagnostic 逃生
- 功能合同收口 ≠ UAT PASS ≠ 可上线
- 规模用例：`npm run demo:upgrade:scale` 或 `uat:scale-baseline:ensure`；开跑前 `uat:scale-baseline` 退出 0

---

## 0. 为何这样拆

| 冲突源 | 结论 |
|---|---|
| `webui/server/admin/audit-export-v2.ts` | Task 1／2／3 共改 → **同一 Agent 串行**（`BE-Core`） |
| `webui/src/pages/admin/Audit.tsx` | 仅 Task 4 → 可与 BE 并行（参数表冻结后） |
| UAT seed／suite 文档 | 不碰产品热路径 → 可与 BE／UI 并行（`Seed`） |
| 正式 UAT 跑次 | 依赖代码＋seed＋scale 栈 → **最后单独 Wave** |

```text
Wave 0  DocLock ─────────────────────────────┐
         │                                   │
         ├──────────────┬────────────────────┤
         ▼              ▼                    ▼
Wave 1  BE-Core      UI-A1               Seed-A1
        (T1→T2→T3)   (T4)                (T5 夹具)
         │              │                    │
         └──────┬───────┴────────────────────┘
                ▼
Wave 2  UAT-Run (T5 正式跑次 + INDEX)
```

---

## 1. File ownership（写锁）

| Agent | 可写 | 只读 |
|---|---|---|
| **DocLock** | `docs/plans/lucy-20261129-audit-evidence-chain-a1-plan.md`（勾 Task 0）、`docs/specs/lucy-20261129-audit-evidence-chain-a1-spec.md`（字段元数据／参数映射小节）、`docs/qa/uat/suites/audit-evidence-chain-a1/suite.md`（档位／规模下限） | 设计／对抗／术语 |
| **BE-Core** | `webui/server/admin/audit-export-v2.ts`、`webui/server/admin/audit.ts`（仅 v1 `export-pack` legacy 段）、新建／扩展 `webui/server/__tests__/audit-a1-*.test.ts`、必要时改 `audit-trust-manifest-conformance.test.ts` 期望键表 | `audit-reconcile.ts`（`readPrimaryStatus`）、F-8 等价测试（无 bump 则只读） |
| **UI-A1** | `webui/src/pages/admin/Audit.tsx`、`webui/src/__tests__/audit.test.tsx` | Spec 交互合同；**不改** `audit-export-v2.ts` |
| **Seed-A1** | `scripts/uat/seed-audit-evidence-a1.mjs`（新建）、`docs/qa/uat/suites/audit-evidence-chain-a1/fixtures.md`（新建或补）、suite.md 中 Seed 行 | scale-baseline、既有 `seed-scale-audit-rows.mjs` |
| **UAT-Run** | `docs/qa/uat/suites/audit-evidence-chain-a1/runs/<date>-*.md`、`docs/qa/uat/INDEX.md` 本套件行 | 实现代码（发现缺陷回交 BE／UI，不在跑次 Agent 内改产品） |
| **父／评审** | 本编排文件勾选、Todo；合入冲突裁决 | 全库 |

**禁止：** 两 Agent 同时改 `audit-export-v2.ts`；Seed 不得改 WebUI 运行时；UI 不得改 v2 导出内核。

---

## 2. Wave 0 — Agent `DocLock`（Task 0 + UAT 规模钉死）

**Model:** 标准。**并行：** 否（阻塞全部）。

**Produces（下游合同）：**

1. **list↔v2 参数映射表**（写入 Spec「字段元数据」或 Plan Task 0 勾选区）：

| list／UI | v2 query | 备注 |
|---|---|---|
| `since` | `from` | ISO |
| `until` | `until` | ISO |
| `user` | `userId` | Agent id |
| （超集：tool／outcome／…） | **不进** v2 合同窗 | UI 须披露或剥离（Task 4） |

2. **SC-A1-03／F-8 裁定（默认）：** 不加 `calls-v2.csv` 列；两侧汇总均调用 `readPrimaryStatus`；**无 goldenRevision bump**。若实现中发现必须加列 → **STOP**，回报父 Agent，不得自行 bump。

3. **empty_scope 钉名：** 不足项码统一 **`empty_scope`**（不用 `scope_empty`）。

4. **asOf 别名：** 现网 `ledgerUpperSeq` 保留；manifest **另写** `asOf: ledgerUpperSeq`（同值）以满足 SC-A1-01「键存在」。

5. **UAT 规模（委托人 2026-11-29）：** suite 改为 **强制 scale**；下限至少：
   - `access_log`（或等价调用流水）**≥ 10_000**
   - 去重 Agent **≥ 5**（建议复用 scale 档 500 人口中的活跃子集）
   - 问询类型 ≥2：`reported`（conversation_turns）＋`inferred`；业务／管理类 `inquiryKind` 至少各 1 若库内可得
   - 开跑：`demo:upgrade:scale` 或 ensure；`uat:scale-baseline`＝0；lean → 规模用例 `BLOCKED`，不得 PASS

- [x] **Step 0.1** 写参数映射＋F-8 默认裁定＋`empty_scope`／`asOf` 钉名进 Spec／Plan
- [x] **Step 0.2** 改 suite.md：环境档位＝scale；Seed／规模断言段；引用 `fixtures.md`
- [x] **Step 0.3** 勾功能 Plan Task 0；回报父 Agent：`MAPPING_READY=1`、F-8=`no_column_add`

**Done when:** 文档 diff 可评审；无运行时代码。

---

## 3. Wave 1 — 三路并行

Wave 0 完成后**同一回合**派发下列三 Agent（互不抢写锁）。

### 3.1 Agent `BE-Core`（Task 1 → 2 → 3，串行）

**Model:** 标准／偏强（热文件＋门禁）。**禁止 commit 除非父 Agent／委托人要求。**

#### Task 1 — manifest＋`empty_scope`

**Files:**
- Modify: `webui/server/admin/audit-export-v2.ts`（`ExportV2Manifest`、`performExportV2` 组 manifest）
- Modify: `webui/server/__tests__/audit-trust/audit-trust-manifest-conformance.test.ts`（期望键表）
- Create: `webui/server/__tests__/audit-a1-manifest.test.ts`

**Produces:**

```ts
// 追加到 ExportV2Manifest（概念形状；实现须与现网 camelCase 一致）
exportMode: ExportMode;           // "complete" | "diagnostic"
asOf: number;                     // === ledgerUpperSeq
chainKeys: {
  turn: string[];
  call: string[];
  config: string[];
  pack: string[];
};
out_of_scope: string[];           // 固定声明通道名，可空数组但键必在
// diagnosticIncomplete 已有；空窗 diagnostic 必须 push "empty_scope"
```

`out_of_scope` 初值（SC-A1-05）：至少包含  
`ops-steps`、`eval`、`ui_page_views`、`ops_calls_aggregate`、`access_map_aggregate`（名称与 Spec §4.3 对齐，实现钉死后写入字段元数据）。

- [ ] **T1.1** 写失败单测：manifest 必含键；空窗 diagnostic → `diagnosticIncomplete` 含 `empty_scope`；`combinedComplete` 不得仅因 `mode===complete` 为真
- [ ] **T1.2** 实现写入；跑 `vitest` 对准测＋`audit-trust-manifest-conformance`
- [ ] **T1.3** 自检：complete 在 scope 不可证时仍 fail-closed（不破坏 N26／既有 as-of）

#### Task 2 — `turns.csv` 入包

**Files:**
- Modify: `webui/server/admin/audit-export-v2.ts`（`buildExportPackV2`）
- 可复用：`renderTurnCsv`／turn 装载逻辑（从 `audit.ts` **导出最小纯函数** 或在 v2 模块内按 turn id 查询；**禁止** HTTP 调 `export-inquiry-pack`）
- Extend: `webui/server/__tests__/audit-trust/audit-trust-v2-export-pack.test.ts` 或 `audit-a1-turns.test.ts`

**规则：** 问询行 **仅当关联 call 落入导出窗**（`lucy_turn_id`／`effective_turn_id`／推断键）；不以 turn 自身 ts 单独入窗。

- [ ] **T2.1** 失败测：zip 含 `turns.csv`；manifest.files 有 sha256；无 call 关联则 turns 可空文件但须存在或显式 missing（与 Spec SC-A1-04 一致，钉一种）
- [ ] **T2.2** 实现入包；更新 fileHash 校验路径
- [ ] **T2.3** 回归既有 T04d／N26 pack 测

#### Task 3 — 分类同源＋v1 legacy＋门禁

**Files:**
- Modify: `webui/server/admin/audit.ts`（v1 `GET /api/admin/audit/export-pack` manifest 加 `legacyExport: true`，正式完整键为假或等价不可作 A1 验收）
- Test: `webui/server/__tests__/audit-a1-classification.test.ts`（list summary vs pack CSV 经 `readPrimaryStatus`）
- Read-only: F-8 `audit-export-v2-columns.equivalence.test.ts`（期望仍绿；**不 bump**）

- [ ] **T3.1** 分类同源测（单页未截断、先 list 后 pack、三键窗）
- [ ] **T3.2** complete＋lag／as-of 失败回归（可沿用／扩展 N26 钩子）
- [ ] **T3.3** v1 legacy 标记单测；确认术语标准行已指向 v2（已改则只读确认）
- [ ] **T3.4** SC-A1-05：主链 CSV 无 ops／eval／ui 行；仅 `out_of_scope` 声明

**BE-Core Done when:** SC-A1-01／02／03／04 前置／05／06 后端可自动断言；回报文件列表＋测命令输出摘要。

---

### 3.2 Agent `UI-A1`（Task 4）

**Model:** 标准。**Depends:** Wave 0 参数表。**可与 BE-Core 并行。**

**Files:**
- Modify: `webui/src/pages/admin/Audit.tsx`（`exportPackUrl` → `/api/admin/audit/export-pack-v2`）
- Modify: `webui/src/__tests__/audit.test.tsx`

**行为合同：**

| 控件 | 要求 |
|---|---|
| 默认导出 | `mode=diagnostic&confirmDiagnostic=true`＋可比对三键（`from`／`until`／`userId` 由 since／until／user 映射） |
| 正式完整 | 显式第二动作／确认；不得默认 |
| 投影未追平 | 保留徽章；complete 失败可读＋导向诊断 |
| 超集筛选 | 导出前披露「下列筛选不进入证据包」或禁用导出直至剥离；**禁止静默丢筛** |
| 文案 | 无「SOX」「正式保全」；不把 v1 称为正式审计证据包 |
| testid | 保留 `audit-export-pack`；可增 `audit-export-pack-complete` |

- [ ] **T4.1** 改组件测期望 href 含 `export-pack-v2` 与 diagnostic 参数
- [ ] **T4.2** 实现 UI
- [ ] **T4.3** 组件测绿；浏览器臂留给 UAT-Run（`UAT-AEC-06`／`07`，1920×1080＋计时）

**Done when:** 组件测绿；交互合同 E1–E9 可人工／UAT 勾。

---

### 3.3 Agent `Seed-A1`（Task 5 夹具，非正式判定）

**Model:** 快／标准。**Depends:** Wave 0 规模钉死。**可与 BE／UI 并行。**

**Files:**
- Create: `scripts/uat/seed-audit-evidence-a1.mjs`
- Create: `docs/qa/uat/suites/audit-evidence-chain-a1/fixtures.md`

**夹具要求：**

1. **规模：** 优先 **复用** `npm run uat:scale-baseline:ensure`／既有 `seed-scale-audit-rows.mjs` 水位，再 **增量** 注入 A1 complete 可达样本（勿从零造 100 万行）。
2. **complete 可达最小集（SC-A1-04）：** confirmed 问询＋call 带非空 `permission_snapshot_hash`＋snapshots 行＋≥1 `access_log_sources`＋可定位 `ledger_seq`。
3. **多样性：** ≥5 Agent；reported＋inferred；至少两种 `inquiryKind`（可得时）。
4. **投影 lag 钩子：** 文档写明如何触发 Spec §8 钩子 (a)；钩子未进代码则标 `BLOCKED` 条件，不主张 AEC-02 PASS。
5. **空窗：** 文档给出无调用时间窗构造步骤（AEC-08）。

- [ ] **T5p.1** 写 `fixtures.md`（档位／计数口径／Agent 列表命名约定）
- [ ] **T5p.2** 实现 seed 脚本：幂等；打印行数／Agent 数／问询类型计数
- [ ] **T5p.3** 在已有 scale 栈上 dry-run（若本机无 Docker，回报 `BLOCKED: no_demo_stack`，仍交脚本）

**Done when:** 脚本＋fixtures 可被 UAT-Run 一键引用；**不写** INDEX PASS。

---

## 4. Wave 2 — Agent `UAT-Run`（Task 5 正式）

**Model:** 标准。**Depends:** Wave 1 三路合入且父 Agent 烟雾通过。

**Files:**
- Create: `docs/qa/uat/suites/audit-evidence-chain-a1/runs/2026-11-29-<agent>-a1.md`（日期随实跑）
- Modify: `docs/qa/uat/INDEX.md`（本套件行）

**步骤：**

- [ ] **U.1** `BUILDPLATFORM=linux/arm64 npm run demo:upgrade:scale`（或 ensure）；保留 volume（无 `--fresh` 除非委托人要求）
- [ ] **U.2** `npm run uat:scale-baseline` → 0；跑 `seed-audit-evidence-a1.mjs`；断言 ≥10k 行、多 Agent、多类型
- [ ] **U.3** API：`UAT-AEC-R0`／`01`–`05`／`08`
- [ ] **U.4** 浏览器 1920×1080＋即时计时：`UAT-AEC-06`／`07`；WebUI／MCP 地址写入跑次
- [ ] **U.5** 写 runs／更新 INDEX；失败只记证据，**不改**产品代码（缺陷开回 BE／UI）

**Demo 地址（写跑次）：**

- WebUI：`http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}`
- MCP Proxy：`http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}`

**Done when:** 有跑次文件；INDEX 反映 NOT RUN／PASS／FAIL／BLOCKED 真值；≠ 可上线。

---

## 5. 父 Agent 合入与评审门

每路 Agent 返回后父 Agent：

1. `git status`／diff：确认无越权改文件
2. 跑烟雾：
   - `cd webui && npx vitest run server/__tests__/audit-a1-*.test.ts server/__tests__/audit-trust/audit-trust-v2-export-pack.test.ts src/__tests__/audit.test.tsx`
3. 派 **task-reviewer**（Spec 符合＋质量）；Critical／Important → 原 Agent 修复再审
4. 三路全绿 → 派 UAT-Run
5. 全结束 → 可选 branch 总审；**不自动 S5**

**停止条件（须问委托人）：**

- F-8 必须加列
- scale 栈无法灌到万行
- 投影 lag 钩子缺失且 AEC-02 被要求 PASS

---

## 6. 子 Agent 提示词模板（派发时填空）

### DocLock

```text
你是 DocLock。只改文档：功能 Plan Task 0、A1 Spec 字段元数据、UAT suite 规模钉死。
钉：empty_scope；asOf=ledgerUpperSeq 别名；F-8=不加列＋readPrimaryStatus 双侧汇总；
list since/until/user ↔ v2 from/until/userId；UAT 强制 scale≥10000 行＋多 Agent＋多问询类型。
禁止改 webui/ 运行时。回报 MAPPING_READY 与文件列表。
```

### BE-Core

```text
你是 BE-Core。按 docs/plans/lucy-20261129-audit-evidence-chain-a1-multi-agent-execution.md §3.1
串行 Task1→2→3。只写 ownership 表内文件。F-8 禁止加 calls-v2 列。
钉 empty_scope、exportMode、chainKeys、out_of_scope、asOf、turns.csv、v1 legacyExport。
TDD；跑相关 vitest；不要 commit；回报测命令与结果摘要。
```

### UI-A1

```text
你是 UI-A1。只改 Audit.tsx 与 audit.test.tsx。
导出改指 export-pack-v2；默认 diagnostic+confirmDiagnostic=true；正式完整显式；
超集筛选披露／剥离；禁 SOX／正式保全。参数映射见 Spec／Plan Task0。不要 commit。
```

### Seed-A1

```text
你是 Seed-A1。新建 seed-audit-evidence-a1.mjs 与 fixtures.md。
复用 scale-baseline 水位＋A1 complete 可达增量；≥5 Agent；reported+inferred；
打印计数。不改产品运行时；不写 INDEX PASS。
```

### UAT-Run

```text
你是 UAT-Run。scale 栈＋seed 后跑 UAT-AEC-R0/01–08；浏览器 1920×1080＋计时；
写 runs/ 与 INDEX。失败不改产品。跑次写明 WebUI/MCP 端口。≠可上线。
```

---

## 7. 进度勾选（编排层）

- [ ] Wave 0 DocLock
- [ ] Wave 1 BE-Core（T1）
- [ ] Wave 1 BE-Core（T2）
- [ ] Wave 1 BE-Core（T3）
- [ ] Wave 1 UI-A1（T4）
- [ ] Wave 1 Seed-A1（T5 夹具）
- [ ] Wave 1 合入烟雾＋任务评审
- [ ] Wave 2 UAT-Run（T5）
- [ ] （可选）分支总审；提请 S5 另议

---

## 8. Spec 覆盖自检

| SC / 约束 | 负责 |
|---|---|
| SC-A1-01 manifest 键 | BE T1 |
| SC-A1-02 complete 失败 | BE T3／N26 |
| SC-A1-03 分类＋F-8 | DocLock 裁定＋BE T3 |
| SC-A1-04 turns 串链 | BE T2＋Seed＋UAT-04 |
| SC-A1-05 out_of_scope | BE T1／T3 |
| SC-A1-06 diagnostic／UI／v1 | BE T1／T3＋UI T4＋UAT-06／08 |
| 万行／多 Agent／多类型 | DocLock＋Seed＋UAT-Run |
| 无 IA | 全局；UI 不改 navigation.ts |

---

## 9. 与功能 Plan 的关系

- 功能 Plan Tasks 0–5：**合同与实现步骤 SOT**
- 本文件：**谁并行、谁持写锁、规模 UAT、派发词**
- 冲突时：Spec ＞ 功能 Plan ＞ 本编排
