# REQ-0117 大目录访问配置写窗口韧性 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261126-access-write-window-resilience-spec.md`](../specs/lucy-20261126-access-write-window-resilience-spec.md) |
| Plan | [`docs/plans/lucy-20261126-access-write-window-resilience-plan.md`](../plans/lucy-20261126-access-write-window-resilience-plan.md) |
| 台账号 | **REQ-0117**（不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-10 关闭**。测试台 `UAT-SUITE-ACCESS-WRITE-WINDOW` **PASS**（含 AWW-08 浏览器 E1–E18）。委托人 2026-11-29 明示 B 档补跑／盖章。本条收口**不表示可上线** |
| 授权链 | 终稿确权＋开发授权（2026-11-26）→ 实现落地 → [AWW-08 最终跑次](../qa/uat/suites/access-write-window/runs/2026-11-28-kscc-aww-final.md) → 本收口 |

## 一、SC 关闭表

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01／08 | 通过 | UAT-AWW-01／02；写窗时长与基线锚点 |
| SC-02／03 | 通过 | UAT-AWW-02／03；有界等待／超限 503＋`Retry-After` |
| SC-04 | 通过 | UAT-AWW-04／浏览器 E8b：409→恢复面板→草稿保留 |
| SC-05／06／07 | 通过 | UAT-AWW-05／06；读己之写；2000 表角色 `written`＋`runtimeAck` |
| SC-09 | 通过 | UAT-AWW-07：纯 MCP 不回归 |
| SC-10 | 通过 | UAT-AWW-08：E1–E18 全绿（[2026-11-28-kscc-aww-final](../qa/uat/suites/access-write-window/runs/2026-11-28-kscc-aww-final.md)） |

## 二、测试台

| 项 | 状态 |
|---|---|
| `UAT-SUITE-ACCESS-WRITE-WINDOW` | **PASS**（INDEX 已登记；本收口对齐开发台） |

## 三、状态与镜像

- Spec／Plan／需求池／`e2e-ledger`：**S4→S5**。
- 跑器四处修正入库与否不挡功能合同（跑次已判定产品路径 PASS）。

## 四、边界

- **≠ 可上线**。隔离栈结果，不外推客户拓扑。
