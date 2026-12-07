# REQ-0186：Target-10k 规模档夹具与 ensure／check（0.40 波次 2）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0186` |
| 类型 | `需求`（测试基建与发布取证扩展；可含夹具脚本；产品运行代码升档另挂关联 REQ） |
| 优先级 | `P0`（入 [0.40 核心方向](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) 规模闸／波次 2） |
| 阶段 | `S5`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `v0.40.0` |
| 授权边界 | Spec／Plan／UAT **v1.0 终稿已确权**（Codex CLI 两轮）。**开发授权已获得**（2026-12-05）。允许按 Plan 改测试基建；仍禁改产品运行代码 |

## 来源与背景

- 提出日期／来源：2026-12-04／委托人批准推进 [0.40 核心方向](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md)（Codex 两轮定稿）后的波次 2 差集补录。
- 现行 `target-3m`（REQ-0138，S5）约 ≥3,200 启用表，**不满足** 0.40 B 档硬水位。
- 方向 §4.3／§5.2：发现 ≥10,000、启用 ≥8,000、宽角色 ≥5,000；夹具与 `ensure`／`check` 须同步扩容，不得用 `target-3m` 冒充。
- 2026-12-04：委托人授权创 Spec／Plan／UAT 登记；同日 Codex CLI 两轮审阅 **可定稿** → 终稿确权（仍 ≠ 开发授权）。

## 期望方向（非实现承诺）

- 扩展 `docs/qa/uat/scale-baseline.md` §1.4 与 `scripts/uat/check-uat-scale-baseline.mjs`（及 ensure）支持 profile **`target-10k`**。
- 硬门槛与方向文一致：发现／目录可见 ≥10,000；正式启用 ≥8,000；≥1 宽角色挂表 ≥5,000。
- 独立 marker；幂等灌档；资源档与测量档在 Spec 中与现行 `2C/4Gi`／摸高档对齐声明。
- 后台进程有界、启用写韧性（0162+）、目录／扫描／重载（0133／0134／0156 等）的 **B 档复验入口** 挂本夹具；产品侧合同可拆子 REQ，但不得无 lean／3k 证据关闭本条。

## 受影响画像

- `P3 运维方 ↑`、`P2 治理方 ↑`（夹具与规模验收）；`P1／P4 ＝`（本条默认不改问数口径）。

## 非目标与边界

- 不代替波次 1（0171／0161／0172／0173）合同收口。
- 不把多副本 HA（0139）／整实例备份（0174）拉进本条。
- 不在本条目内授权产品运行代码改动；升 Spec 后按各自授权执行。

## 关联

- Spec：[docs/specs/lucy-20261204-target-10k-scale-baseline-spec.md](../../specs/lucy-20261204-target-10k-scale-baseline-spec.md)（**S5｜UAT PASS 已收口**，2026-12-06，[收口记录](../../reviews/2026-12-06-req0186-s5-closure-record.md)）
- Plan：[docs/plans/lucy-20261204-target-10k-scale-baseline-plan.md](../../plans/lucy-20261204-target-10k-scale-baseline-plan.md)（**S5｜UAT PASS 已收口**）
- UAT：[UAT-SUITE-TARGET-10K-SCALE-BASELINE](../../qa/uat/suites/target-10k-scale-baseline/suite.md)（[测试台](../../qa/uat/INDEX.md) **PASS**，[2026-12-05 B1 隔离栈跑次](../../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)）
- 审阅：[2026-12-04-req0186-target-10k-codex-review.md](../../reviews/2026-12-04-req0186-target-10k-codex-review.md)（R2 可定稿）
- 方向：[lucy-20261204-lucy-0-40-core-direction.md](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.3／§5.2
- 承：[REQ-0138](REQ-0138-target-3m-scale-perf-test-infra.md) · [scale-baseline](../../qa/uat/scale-baseline.md) §1.4
- 升档复验候选：REQ-0162、0133、0134、0156、0172（宽角色门禁）
- 下游体验闸：[REQ-0187](REQ-0187-b-tier-journey-ux-revalidation.md)
- 发版范围：[v0.40.0-scope.md](../../releases/v0.40.0-scope.md)
- 常青需求池：[../README.md](../README.md)
