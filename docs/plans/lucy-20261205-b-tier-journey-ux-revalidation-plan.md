# B 档常用面体验升档复验总册 Implementation Plan（MVP）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v0.1** |
| 阶段 | **S5** |
| 状态 | **S5｜功能合同文书收口**（2026-12-07，[收口记录](../reviews/2026-12-07-req0187-s5-closure-record.md)）。**开发授权已获得**（2026-12-05）。总册脚手架与 preflight 已入树；UAT **PASS**（[2026-12-05-cursor-b1b-btj](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)）。总册≠消费者 PASS。≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md`](../specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md) |
| 授权边界 | **开发授权已获得**：允许 Task 0–3 改 UAT 总册文档与 `scripts/uat/*` 编排／preflight；仍禁止改产品运行代码与导航 IA。[授权记录](../reviews/2026-12-05-req0184-0186-0187-s4-authorization.md) |
| 验收 | Spec SC-01–SC-07；测试台 [`UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION`](../qa/uat/suites/b-tier-journey-ux-revalidation/suite.md) |
| 前置 | REQ-0186 `target-10k` ensure／check（可并行共建；判定串行） |

## 目标

交付体验闸 **总册 MVP**：三面旅程映射登记＋B 档夹具门禁 preflight；使 0.40 波次 3 有可打假的编排入口。零产品运行代码；不做全旅程浏览器绿。

## 开工前置

- [x] 需求入池 REQ-0187（2026-12-04）
- [x] 委托人批准计划并开发授权总册 MVP（2026-12-05）
- [x] Spec／Plan／UAT 脚手架本批落盘（Task 0）
- [x] REQ-0186 `check --profile target-10k` 可退出 0（B1 PASS＋B1b gate 复证）
- [ ] 每批完成后 code review（委托人明示；UAT 已跑，收口／CR 另裁）

## 冻结常量（与 Spec §2 同码）

| 标识 | 约定 |
|---|---|
| Suite ID | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION` |
| 目录 | `docs/qa/uat/suites/b-tier-journey-ux-revalidation/` |
| Preflight | `scripts/uat/b-tier-journey-ux-preflight.mjs` |
| npm | `uat:b-tier-journey-ux:preflight` |
| B 档门禁 | `node scripts/uat/check-uat-scale-baseline.mjs --profile target-10k`（或 0186 npm 等价） |
| 三面 | `governance`／`ops`／`publish`（见 Spec §2.1 映射表） |

## 任务分解

### Task 0：合同与测试台登记 — 本批

1. Spec／Plan v0.1 落盘；阶段 **S3｜开发授权已获得**。
2. UAT 套件：`suite.md`／`cases.md`／`fixtures.md`；INDEX **NOT RUN**；`suite-faces.json`；`e2e-ledger`；需求池阶段同码；plans／docs 索引；scope 指针更新（若适用）。
3. 验收：SC-01（映射表存在）／SC-04／SC-06。

### Task 1：薄 preflight stub（S4 主体；可同会话 coder）

- **新增** `scripts/uat/b-tier-journey-ux-preflight.mjs`：
  - 内嵌／导出三面映射常量（与 Spec §2.1 同码）。
  - 调用 `check-uat-scale-baseline.mjs --profile target-10k`（spawn／import）；转发退出码。
  - 若 profile 未实现／未知 → 非零并打印阻断原因（BLOCKED 友好文案）。
  - stdout 声明：`master_gate_ok ≠ consumer_uat_pass`。
- **新增** npm：`uat:b-tier-journey-ux:preflight`。
- **可选** `__tests__/b-tier-journey-ux-preflight.test.mjs`：映射完整、拒绝冒充文案、child check 非零时自身非零（mock deps）。
- 验收：SC-02／SC-03／SC-05／SC-07。
- **禁止**：改 WebUI／Proxy；ensure 造数；跑 Playwright。

### Task 2：对抗臂记账（文档／UAT cases）

- cases 固定：BTJ-R0 环境；BTJ-01 映射齐全；BTJ-02 10k 门禁绿；BTJ-03 lean／3m 对抗非零；BTJ-04 总册≠消费者 PASS 声明。
- 跑次证据落 `inbox/` 或套件 `runs/`（执行期）；登记期保持 NOT RUN。
- 验收：SC-03／SC-04。

### Task 3：升 S4 核对＋CR

- preflight＋单测落地后，更新 Spec／Plan／池／ledger 阶段为 **S4｜实现已落地，待验收**（仍 NOT RUN／未跑全）。
- 本批 CR；不得标 UAT PASS／S5／可上线。

## 文件地图

| 文件 | 职责 | 并发注意 |
|---|---|---|
| `docs/specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md` | 合同 | 仅本条 agent |
| `docs/plans/lucy-20261205-b-tier-journey-ux-revalidation-plan.md` | 任务 | 仅本条 agent |
| `docs/qa/uat/suites/b-tier-journey-ux-revalidation/*` | 测试台 | 仅本条 |
| `docs/qa/uat/INDEX.md`／`suite-faces.json`／`e2e-ledger.md` | 接线 | 勿碰无关 REQ 行 |
| `docs/backlog/README.md`＋entry | 阶段同码 | 只改 0187 |
| `scripts/uat/b-tier-journey-ux-preflight.mjs` | 门禁 stub | 可读 0186 check；不改 check 本体（0186 文件归 0186 agent） |
| `package.json` | npm 入口 | 只加并列 script |

## 验收

- Spec SC-01–SC-07 均有可打假证据路径（文档／脚本退出码／UAT cases）。
- 不得主张消费者套件 UAT PASS、可上线、0.40 核心完成。
- 不得改产品运行代码／导航。

## 完成定义

Task 0 文档齐 → Task 1 preflight 绿（依赖 0186 check 可用）→ Task 2／3 对抗与 CR → 可提请本条功能合同收口（S5）**仅当** SC 全关；仍 ≠ 体验闸全旅程通过 ≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 0186 未落地导致 preflight 永远非零 | 允许并行；INDEX 记 BLOCKED／NOT RUN；禁止改写成 PASS |
| 用旧 scale／3m PASS 外推 | SC-03 对抗臂＋文案硬约束 |
| 总册绿被误读为消费者绿 | SC-04；suite／INDEX 判定句强制 |
| 与 0159 等脏文件交叉 | 文件地图隔离；不改无关套件 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-05 | 随 Spec 立 Plan；Task 0 本批；Task 1–3 推进 S4 |
