# P1-84 公共首页与静态公开接口隔离 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261124-public-entry-static-isolation-spec.md`](../specs/lucy-20261124-public-entry-static-isolation-spec.md) |
| Plan | [`docs/plans/lucy-20261124-public-entry-static-isolation-plan.md`](../plans/lucy-20261124-public-entry-static-isolation-plan.md) · [分时收口](../plans/lucy-20261128-p184-p189-shared-image-timed-closure-plan.md) |
| 台账号 | P1-84／REQ-030-105（不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-08 关闭**；测试台 `UAT-SUITE-PUBLIC-ENTRY-STATIC` **PASS**；GAP-UAT-P1-84 已关。差集 D-1 外挂。本条收口**不表示可上线** |
| 授权链 | 终稿确权（2026-11-24）→ 开发授权（2026-11-26）→ UAT（2026-11-26／27）→ 功能合同收口（2026-11-28） |
| 收口候选 | digest `sha256:54defcb1…ca99a`／`gitSha=9b88e354` dirty＝文档台账；UAT 证据臂 `8b8fb83c`＋`bcb768d8` 实现线 |

## 一、出口矩阵

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01 | 通过 | [基线臂](../qa/uat/suites/public-entry-static/runs/2026-11-26-kscc-p184-baseline.md)（事件循环越线可复算） |
| SC-02–SC-08 | 通过 | [最终臂](../qa/uat/suites/public-entry-static/runs/2026-11-26-kscc-p184-final.md)（浏览器 `primaryReady`、登录、双身份、DRAINING、SC-07＝0 等） |
| UAT-PES-R0 事件循环完整窗 | 通过 | [事件循环收口](../qa/uat/suites/public-entry-static/runs/2026-11-27-kscc-pes-eventloop-closure.md)（worstP99 47.8ms／worstMax 265.2ms／越限 0） |
| SC-09（OQ-6） | 不挡本期 | 默认延期 |

## 二、状态与镜像

- Spec 阶段 **S4→S5**；状态行同批改齐。
- 配套：Plan、`docs/README.md`、`docs/plans/README.md`、需求池、`e2e-ledger`、INDEX 指针。

## 三、边界与遗留

- **≠ 可上线**。
- **差集 D-1**（审计列表读全表扫描）维持登记 → 审计读事件循环族／P1-82 B1。
- 进程拆分仍归 P1-82 B1，另授权。
