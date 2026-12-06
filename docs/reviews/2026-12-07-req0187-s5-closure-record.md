# REQ-0187 B 档常用面体验升档复验总册 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0187 B 档常用面体验升档复验总册 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v0.1](../specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md)／[Plan](../plans/lucy-20261205-b-tier-journey-ux-revalidation-plan.md)；[B1b 跑次](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)；[REQ-0186 收口](2026-12-06-req0186-s5-closure-record.md)；落地提交 `fbde2b25`（`feat(req-0187): land B-tier journey UX master suite to S4`） |
| 适用范围 | 测试编排／体验闸总册**功能合同** S5 收口；**不**代表任一消费者套件 UAT PASS、体验闸全旅程通过或 0.40 核心完成 |
| 输出位置 | docs/reviews/2026-12-07-req0187-s5-closure-record.md |
| 稳定 ID | REQ-0187 |

## 收口依据

- **范围**：REQ-0187 是 0.40 体验闸**总册**（测试编排＋B 档夹具门禁）。MVP 无 WebUI 必做臂，门禁以 REQ-0186 `check --profile target-10k` 退出码为准。
- **委托**：委托人 2026-12-07 明示「REQ-0187 文书收口」。本记录只做文书收口，不改任何运行代码，不新增开发授权，不代替 Codex CLI 终审。
- **前置**：[REQ-0186 已 S5](2026-12-06-req0186-s5-closure-record.md)（Task 7 隔离栈 UAT PASS）。

## 收口判定

对照 B1b 跑次（正例栈 `lucy-s4-target10k`，共享镜像 `project-lucy:s4-uat-shared` `sha256:00f42ecf…`；对抗栈 demo lean `compose-lucy-1`），必做 `BTJ-R0`、`01–04` 全绿，可选 `BTJ-05` 已归档：

| SC | 用例／核对 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | BTJ-01；本次 `--dry-map` 复核 | **PASS** | 三面（治理配置／运维观察／发布）均 ≥1 条映射到既有 `UAT-SUITE-*`；`SC-01 OK: governance / ops / publish mapped` |
| SC-02 | BTJ-02 | **PASS** | 已灌 `target-10k` 的隔离栈上 `npm run uat:b-tier-journey-ux:preflight` 退出 `0`；`SC-02 OK` |
| SC-03 | BTJ-03 | **PASS** | 指向 demo lean 栈跑 preflight 退出 `1`（启用＜8k、缺 `uat_role_wide_5k`、资源未限制） |
| SC-04 | BTJ-04 | **PASS** | suite／cases／INDEX／preflight 均含「总册≠消费者 UAT PASS」与 `DISCLAIMER: master_gate_ok ≠ consumer_uat_pass` |
| SC-05 | BTJ-02／03 | **PASS** | 门禁串行于 0186 check：check 为 0 才可放行，非零即阻断（单测 `SC-02`／`SC-03` 覆盖转发） |
| SC-06 | INDEX／suite／e2e-ledger | **PASS** | 测试台套件已登记，INDEX 路径与结果列一致，跑次链接有效；`check-e2e-ledger` 违规 0 |
| SC-07 | 提交文件清单＋单测 | **PASS** | 落地提交 `fbde2b25` 仅改 `docs/**`、`package.json`、`scripts/uat/b-tier-journey-ux-preflight.mjs`、`scripts/uat/__tests__/b-tier-journey-ux-preflight.test.mjs`；无 WebUI／Proxy／KTX／导航 IA 变更；本次复跑 `npm run uat:b-tier-journey-ux:preflight:test` 5/5 通过 |

→ **功能合同 S5 收口（文书）**。

## 本次复核（2026-12-07）

| 项 | 结果 |
|---|---|
| `npm run uat:b-tier-journey-ux:preflight:test` | 5 tests／5 pass／0 fail |
| `node scripts/uat/b-tier-journey-ux-preflight.mjs --dry-map` | `SC-01 OK`；打印 `NOT a core PASS` 与 `master_gate_ok ≠ consumer_uat_pass` |
| 正例／对抗栈 | **未重跑**：沿用 B1b 跑次（2026-12-05）；正例隔离栈与共享镜像本次未再启动 |

## 遗留与边界（不阻塞本条收口）

- **总册绿 ≠ 消费者 UAT PASS**。体验闸三面对应的消费者套件各自须有测试台 PASS／PASS WITH GAP／PASS WITH FINDINGS 与 `runs/` 证据；本条收口**不**替任一套件背书。
- 正例栈 Docker health 在 B1b 为 `unhealthy`（0186 已知灌数后冷启 flaky）；MVP 无 WebUI 必做臂，未据此改判，如实记入 B1b Findings。
- B1b 镜像为 `gitDirty`；本条是测试编排合同，不涉及产品镜像回归。
- 本条 S5 **≠ 可上线**；**≠ 波次 3 体验闸通过**；**≠ 0.40 核心完成**。
