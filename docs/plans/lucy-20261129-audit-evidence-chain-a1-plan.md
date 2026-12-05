# 审计证据主链 A1：合同与导出纪律 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Do not start Tasks that modify runtime code until development authorization is granted.**

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划 / **v1.0** |
| 日期 / 功能编号 | 2026-11-29／**REQ-0127** |
| 状态 | S5.func｜v1.0。功能合同已收口（2026-11-29），[收口记录](../reviews/2026-11-29-req0127-s5-closure-record.md)；测试台 PASS（wave2＋gapclose）；**≠ 可上线** |
| 授权边界 | Spec 终稿已确权。**开发授权已获得**（2026-11-29）。按本 Plan Tasks 实施；≠ 可上线 |
| 验收 | Spec SC-A1-01–06；UAT `UAT-SUITE-AUDIT-EVIDENCE-A1`（`UAT-AEC-R0`／`UAT-AEC-01`–`08`） |
| 关联 | [Spec](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) · [UAT](../qa/uat/suites/audit-evidence-chain-a1/suite.md) · [设计](../design/design-2026-11-29-audit-evidence-chain-a1.md) · [需求](../backlog/entries/REQ-0127-audit-evidence-chain-a1.md) · [对抗](../reviews/2026-11-29-req0127-audit-evidence-chain-a1-adversarial-review.md) |

## 浏览器验证

- 路由：/admin/audit
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 目标

**Goal:** 以 `export-pack-v2` 为合同载体，收紧 manifest／turns／分类同源／UI 指向与 v1 降级，使 complete／diagnostic 可验收。

**Architecture:** 扩展现有 v2 fail-closed；不新建账本；UI 改指 v2；v1 legacy。

**Tech Stack:** Node.js／TypeScript、audit.sqlite、Vitest、Docker demo。

## Global Constraints

- 不改 KTX；不改 ACL／预算；不新增导航 IA
- 改 `calls-v2.csv` 分类列须评估／更新等价守卫 F-8／F-9
- 主路径：列表可用；UI 默认诊断逃生
- 术语标准；禁止用户可见「SOX」验收文案
- 功能合同收口 ≠ UAT PASS ≠ 可上线

## 开工前置

1. 读 Spec v0.1-r1／本 Plan／UAT／设计／对抗记录。
2. OQ-1～3 已在 Spec §10 关闭。
3. **终稿确权**后再请 **开发授权**。
4. 记录 `git rev-parse HEAD`。

## File map

| 区域 | 路径 |
|---|---|
| v2 导出 | `webui/server/admin/audit-export-v2.ts`、`webui/server/admin/audit.ts`（路由） |
| 分类 | `webui/server/proxy/audit-reconcile.ts`（`readPrimaryStatus`） |
| 等价守卫 | `webui/server/__tests__/equivalence/equivalence-manifest.test.ts` |
| UI | `webui/src/pages/admin/Audit.tsx` |
| 术语 | `webui/docs/00-product-terminology-standard.md`（Audit Evidence Pack 行） |
| 单测 | `webui/server/__tests__/admin-audit*.ts` 等 |

---

### Task 0：映射／F-8 冲突／夹具规格（无运行时代码）

**Steps（Wave 0 DocLock 已完成 2026-11-29）：**

- [x] 对照 Spec §3.1／§3.2 列出 v2 现网字段 → A1 必填键增量。（摘要已落在 Spec §3.1 表；manifest 增量键见 §5.2。）
- [x] SC-A1-03／F-8：**默认不加** `calls-v2.csv` 列；list／pack 经 `readPrimaryStatus` 汇总；**无 `goldenRevision` bump**。任何加列路径仍须委托人批准＋bump＋守卫更新（Spec §3.0）。
- [x] 投影滞后注入已钉：**测试钩子 (a)**；seed 夹具须含 snapshot 行＋sources 行＋可定位 `ledger_seq`（SC-A1-04）；规模下限见 [suite](../qa/uat/suites/audit-evidence-chain-a1/suite.md) 与 [fixtures.md](../qa/uat/suites/audit-evidence-chain-a1/fixtures.md)。
- [x] 对齐 UAT 用例 ID：`UAT-AEC-R0`／`UAT-AEC-01`–`08`；**list↔v2 参数映射表**写入 Spec §3.0；`empty_scope`／`asOf` 别名写入同节。

**Expected:** 无运行时代码变更；冲突方案可评审。**已满足**（`MAPPING_READY=1`，F-8=`no_column_add`）。

### Task 1：manifest 合同键＋out_of_scope

**Steps:**

- [ ] TDD：manifest 含 `exportMode`、`chainKeys`、`out_of_scope`、`projectionComplete`、事实完整键；空窗 diagnostic 含 **`empty_scope`**（Spec §3.0 钉名）。
- [ ] 实现写入；不破坏既有 as-of／hash 字段。

**Expected:** SC-A1-01／空窗 SC-A1-06。

### Task 2：turns.csv 入 v2 包

**Steps:**

- [ ] TDD：v2 zip 含 `turns.csv`；筛选窗与 Spec §3 一致；不得复用 inquiry-pack 冒充。
- [ ] 实现查询与入包。

**Expected:** SC-A1-04 可测前置。

### Task 3：分类同源（SC-A1-03）＋complete 门禁回归

**Steps:**

- [ ] 按 Task 0 方案归一化或加列；更新 F-8／F-9 若需要。
- [ ] 回归 complete／diagnostic／空窗失败语义（Spec §3 空窗＝设计意图）。
- [ ] v1 降级：legacy 标记／UI 停指／术语行已改。

**Expected:** SC-A1-02／03／05／06（后端）。

### Task 4：UI 指向 v2＋诊断默认＋浏览器测

**Steps:**

- [ ] `Audit.tsx`：导出改 v2；诊断默认；正式完整显式；失败逃生；禁「SOX」／「正式保全」。
- [ ] 超集筛选：禁用或显式剥离并披露范围差（不得静默忽略）。
- [ ] 组件测＋浏览器臂 1920×1080（`UAT-AEC-06`／`07`）。

**Expected:** 交互合同；SC-A1-06 UI 面。

### Task 5：UAT 跑次（开发授权后）

**Steps:**

- [ ] 按 suite 执行 `UAT-AEC-R0`／`01`–`08`；写 `runs/`。
- [ ] 更新 INDEX。

**Expected:** 可主张测试台结果时有证据。

---

## 验收

- SC-A1-01–06 有自动化或 UAT 证据
- 浏览器验证记录含视口与计时
- 无 IA 违规；v1 不得再作正式验收入口

## 风险

| 风险 | 缓释 |
|---|---|
| F-8 金样本与分类列冲突 | 任何加列均打红 F-8；须委托人批准＋goldenRevision bump＋守卫更新 |
| 测试钩子未就绪导致 AEC-02 不可跑 | 钩子为 Task 3／5 前置；未就绪不得主张 PASS |
| UI 筛选超集静默丢弃 | Task 4 强制披露或剥离 |
| 空窗 diagnostic 不足项为空 | Task 1 强制 `empty_scope` |

## 完成定义（开发授权后）

实现 Task 0–4 → UAT → 可提请功能合同收口（S5）≠ 可上线。
