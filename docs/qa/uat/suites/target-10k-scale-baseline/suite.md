# UAT-SUITE-TARGET-10K-SCALE-BASELINE — Target-10k 规模档夹具 ensure／check

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-TARGET-10K-SCALE-BASELINE` |
| 总账 ID | **REQ-0186** |
| 目标 | 幂等 ensure 灌至 B 档硬水位（发现 ≥10,000／启用 ≥8,000／宽角色显式 ≥5,000），`check --profile target-10k` 退出 0；禁止 lean／`target-3m` 冒充 |
| 合同回链 | [Spec](../../../../specs/lucy-20261204-target-10k-scale-baseline-spec.md) v1.0 SC-01–SC-07；[Plan](../../../../plans/lucy-20261204-target-10k-scale-baseline-plan.md) v1.0；[Codex 审阅](../../../../reviews/2026-12-04-req0186-target-10k-codex-review.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| 跑次 | [2026-12-05-cursor-b1-t10k](runs/2026-12-05-cursor-b1-t10k.md)（INDEX **PASS**） |
| 收口状态 | [Spec](../../../../specs/lucy-20261204-target-10k-scale-baseline-spec.md) **S5｜UAT PASS 已收口**（2026-12-06，[收口记录](../../../../reviews/2026-12-06-req0186-s5-closure-record.md)）；[测试台](../../INDEX.md) **PASS**（T10K-R0、T10K-01–06；可选 T10K-07 SKIPPED） |

## 必做环境

- 本机隔离 Docker（推荐）或 demo 栈；正式门禁 **2C／4Gi**（customer-stability overlay）；勿设资源放松变量。
- 开跑前栈 healthy；本套件验证的是 **测试基建脚本**，不是 WebUI 旅程。
- 缺 `target-10k` 实现（开发未授权／未落地）→ 整套 **BLOCKED**／**NOT RUN**，不得用 `target-3m` 退出 0 冒充 PASS。
- 无 WebUI 必做臂；纯 API／脚本面（ensure／check／docker inspect）。

## 必做／可选

| 必做 | 可选 |
|---|---|
| T10K-R0、T10K-01…06 | T10K-07（4C／8Gi 摸高造数对照，不替代门禁档） |

## 边界

- 本套件覆盖 REQ-0186 测试基建合同；REQ-0187、上线与 0.40 核心完成按各自验收判定。
- 禁止 lean／§1 scale／仅 `target-3m` 主张本套件 PASS。
