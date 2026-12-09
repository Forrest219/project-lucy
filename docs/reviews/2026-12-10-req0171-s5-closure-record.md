# REQ-0171 S5 功能合同收口记录（scoped：§5／§6）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0171 控制／数据面隔离 S5 收口（scoped §5／§6） |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | Spec §5／§6；RWD-FUP-07；UAT [2026-12-10-w1a-s5](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-10-w1a-s5/report.md)（同窗＋监督器行为） |
| 适用范围 | S5 准入三条；收口范围＝监督器连续采样／启动宽限与后台辅助进程串行化观测合同；≠ 可上线；≠ 整包 CDP 套件 PASS |
| 输出位置 | docs/reviews/2026-12-10-req0171-s5-closure-record.md |

## S5 准入三条

| # | 条件 | 证据 |
|---|---|---|
| 1 | 对应合同子项实测 | 经 RWD 套件同窗多轮：零 `budget_rss_replace`；drain 不计熔断；暂停注入 20 s 前台自愈（[跑次](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-10-w1a-s5/report.md)） |
| 2 | runs/ 落盘 | 同上 RWD 跑次 `evidence/kscc/` |
| 3 | 收口记录 | 本文 |

## 收口范围

- **计入**：§5 监督器替换策略（连续 2 次采样、启动宽限、drain 不计熔断窗）与 §6 辅助进程串行化／`procBreakdown` 观测相关实现与复验。
- **不计入**：CDP 套件其余用例（INDEX 仍记既有 FAIL／分项）；I-171-CAT（随 RWD-FUP-04）。

## 委托人确认

2026-12-10 委托人明示「批准收口」，准许按本文 scoped §5／§6 将开发台推进至 S5，并更新需求池／e2e-ledger（CDP 整包 INDEX 仍 FAIL）。

## 声明

本 scoped S5 不把 `UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING` 整包改写为 PASS；整包仍以该套件 INDEX 为准。≠ 可上线。
