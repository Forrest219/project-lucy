# UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION — B 档常用面体验升档复验总册（MVP）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION` |
| 总账 ID | **REQ-0187** |
| 目标 | 三面旅程映射齐套；B 档夹具门禁（`target-10k` check＝0）可机器断言；禁止 lean／`target-3m` 冒充；**总册绿 ≠ 消费者 UAT PASS** |
| 合同回链 | [Spec](../../../../specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md) v0.1 SC-01–SC-07；[Plan](../../../../plans/lucy-20261205-b-tier-journey-ux-revalidation-plan.md) v0.1；[授权](../../../../reviews/2026-12-05-req0184-0186-0187-s4-authorization.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| 跑次 | [2026-12-05-cursor-b1b-btj](runs/2026-12-05-cursor-b1b-btj.md)（INDEX **PASS**） |

## 必做环境

- 本机隔离 Docker（推荐）或 demo 栈；B 档门禁依赖 REQ-0186 `target-10k`（正式门禁档 **2C／4Gi**）。
- 本套件 MVP 验证的是 **编排／preflight 测试基建**，**不是**消费者 WebUI 旅程浏览器绿。
- 缺 `target-10k` check＝0 → 整套核心门禁 **BLOCKED**／非零，不得用 lean／仅 `target-3m` 冒充 PASS。
- 无 WebUI 必做臂（浏览器复验归各消费者套件）。

## 必做／可选

| 必做 | 可选 |
|---|---|
| BTJ-R0、BTJ-01…04 | BTJ-05（打印完整映射 JSON 归档，不替代门禁） |

## 边界

- 本套件 ≠ 功能合同收口 ≠ 任一消费者 UAT PASS ≠ 可上线 ≠ 0.40 核心完成。
- 禁止 lean／§1 scale／仅 `target-3m` 主张本套件核心门禁 PASS。
- 登记 ≠ 执行；开发台 **S5｜功能合同文书收口**（2026-12-07，[收口记录](../../../../reviews/2026-12-07-req0187-s5-closure-record.md)；UAT PASS ≠ 功能合同收口，二者各自有证据）。测试台已有 B1b 跑次 **PASS**（2026-12-05）；**总册绿 ≠ 消费者 UAT PASS**。
