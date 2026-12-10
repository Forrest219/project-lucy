# REQ-0219：Lucy 输入输出完整留痕（完整入参、全路径 SQL、输出摘要、交付终态与不丢账）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0219` |
| 类型 | 需求 |
| 优先级 | P1（`v0.45.0` 拟核心：问询追踪；范围取舍待定） |
| 阶段 | S4.2 |
| 目标版本 | v0.45.0 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-09 委托人授权起草 Spec 套件，明示确认 v1.0 终稿（S2），并在 v1.1 对抗审阅修订后明示定稿；同日明示「授权定稿…进入下个阶段」「计划 0.45 版本进行开发升级」＝**开发授权已获得**，允许按 Plan 改运行代码，目标列车 v0.45.0。阶段 **S4.2**（2026-12-10）：测试台 [UAT-SUITE-LUCY-IO-FULL-RECORD](../../qa/uat/suites/lucy-io-full-record/suite.md) 全量跑次 **FAIL**（见 [strong-final2](../../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md)）。不改导航 IA；不修改 KTX 上游源码；≠ 功能合同收口；≠ 可上线；S5 未达成 |

## 来源与背景

- 提出日期 / 来源：2026-12-09／委托人（xingchen），原则「Lucy 自己的 input 和 output 应记尽记」。
- 现象或痛点：客户实例单页导出样本中 56% 的入参摘要带截断标记（进库前隐私收敛层摘要）、过滤取值不记；样本失败查询 1,287 次均无 SQL；返回列结构不记；送达状态全部为 `unknown`；投影写入失败只在进程内计数；缓冲读取超限分支不写调用流水；规模夹具清理留下孤儿推断问询。数字见 [基线证据记录](../../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)，只代表该样本。

## 期望方向（非实现承诺）

- 委托人决策（2026-12-09）：只留 SQL 等记录，不留数据行；热库保留 365 天。
- 完整入参与每次发出的上游请求；SQL 文本或缺失原因、是否发往数据库、执行结果分开记；记列结构、行数、截断、字节数、错误码与交付终态；Lucy 以外来源的错误文本只留长度与哈希。
- 每个入口事件一行；当前写入健康在进程内统计，历史缺口以安全账本逐项对账；本条统一负责审计表按问询清理；CSV 导出格式不变。

## 非目标与边界

- 不保存结果数据行或单元格值；不改审计写入时机（投影仍异步）；热冷分层仍归 [REQ-0136](REQ-0136-audit-trace-async-writer-and-tiering.md)。
- 原文采集归 [REQ-0218](REQ-0218-inquiry-question-capture.md)；页面呈现归 [REQ-0220](REQ-0220-audit-inquiry-trace-upgrade.md)。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261209-lucy-io-full-record-spec.md) · [Plan](../../plans/lucy-20261209-lucy-io-full-record-plan.md)
- 测试台：[UAT-SUITE-LUCY-IO-FULL-RECORD](../../qa/uat/suites/lucy-io-full-record/suite.md)（**FAIL**；[跑次](../../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-strong-final2/2026-12-10-ior-suite.md)）
