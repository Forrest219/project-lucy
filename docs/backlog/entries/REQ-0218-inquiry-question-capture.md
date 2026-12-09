# REQ-0218：问询原文与追问采集（问数身份可见 `lucy_begin_question`＋主工具可选 `question`）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0218` |
| 类型 | 需求 |
| 优先级 | P1（`v0.45.0` 拟核心：问询追踪；范围取舍待定） |
| 阶段 | S3 |
| 目标版本 | v0.45.0 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-09 委托人授权起草 Spec 套件，明示确认 v1.0 终稿（S2），并在 v1.1／v1.2 对抗审阅修订后明示定稿；同日明示「授权定稿…进入下个阶段」「计划 0.45 版本进行开发升级」＝**开发授权已获得（S3）**，允许按 Plan 改运行代码，目标列车 v0.45.0。不改导航 IA；不修改 KTX 上游源码；UAT NOT RUN；≠ 功能合同收口；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-09／委托人（xingchen）。委托人怀疑数据问答 trace 完整性，经现状摸底与客户实例导出分析后，计划把问询追踪作为 0.45 大版本能力，并给出两条原则：Lucy 不承担 Langfuse；Lucy 自己的输入和输出应记尽记。
- 现象或痛点：客户实例单页导出样本中 1,036 条问询全部是推断问询、没有一条原文；`lucy_begin_question` 只被调用 2 次（该工具仅在口径参与度为 `active` 时列出）；有效调用 99.9% 归属为 `unassigned`；推断拼接出跨越 47.8 小时、494 次调用的「问询」；自动化管道与交互问询混在一起。数字见 [基线证据记录](../../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)，只代表该样本。

## 期望方向（非实现承诺）

- 委托人决策（2026-12-09）：采集方式 A＋B 并存——问数身份可见 `lucy_begin_question`，同时主工具增加可选参数 `question`；原文热库保留 365 天。
- 宿主可显式声明追问；Lucy 不猜测追问。
- 原文只用于记录，写入现有问询记录，与执行侧问询分离，不影响查数结果、权限、口径与问询预算；不传原文不阻断。
- 原文原样保存（只清洗凭据、超长截断）；真实问询等用量指标口径不变。
- 区分交互式、集成、探针三类接入类别。

## 非目标与边界

- 不记宿主大模型生成过程与最终答复。
- 入参、SQL、输出摘要留痕归 [REQ-0219](REQ-0219-lucy-io-full-record.md)；页面呈现归 [REQ-0220](REQ-0220-audit-inquiry-trace-upgrade.md)。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261209-inquiry-question-capture-spec.md) · [Plan](../../plans/lucy-20261209-inquiry-question-capture-plan.md)
- 测试台：[UAT-SUITE-INQUIRY-QUESTION-CAPTURE](../../qa/uat/suites/inquiry-question-capture/suite.md)（NOT RUN）
