# REQ-0218：问询原文与追问采集（问数身份可见 `lucy_begin_question`＋主工具可选 `question`）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0218` |
| 类型 | 需求 |
| 优先级 | P1（`v0.43.0` 计划：问询追踪） |
| 阶段 | S4 |
| 目标版本 | v0.43.0（2026-12-12 委托人计划迁入） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-09 委托人授权起草 Spec 套件，明示确认 v1.0 终稿（S2），并在 v1.1／v1.2 对抗审阅修订后明示定稿；同日明示「授权定稿…进入下个阶段」「计划 0.45 版本进行开发升级」＝**开发授权已获得（S3）**。实现已合入 `lucy-v0.41`（`5e1cc4f8`），现为 S4 待 UAT。2026-12-12 委托人计划迁入 v0.43.0，原授权保持有效；2026-12-18 委托人确认 Q3–Q6 裁决：隔离测试基建一次性批量授权、候选统一 v0.43.0 @ f55b9b68 真实镜像 digest、夹具 lean 档、IQC-12 真实宿主固定 mcode cli 0.8.8（同宿主同模型）；2026-12-18 Q5 镜像 digest 已冻结：候选 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`、IQC 改前 Base `954e7d14` `sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`（[冻结记录](../../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；该授权不扩大产品运行代码范围。不改导航 IA；不修改 KTX 上游源码；UAT `IQC-v043` 当前 **BLOCKED**（2026-12-19 实跑：R0/03/08/11/12 PASS，其余 8 项 BLOCKED，无 FAIL）；≠ 功能合同收口；≠ 可上线 |

## 版本列车计划（2026-12-12）

委托人计划将本条与 REQ-0219 未完成范围、REQ-0220 一起由原 v0.45.0 计划迁入 v0.43.0。v0.42.0 范围尚未定稿，本次登记不构成随 0.42 交付的主张；原合同、授权与验收判据保持有效。

## 来源与背景

- 提出日期 / 来源：2026-12-09／委托人（xingchen）。委托人怀疑数据问答 trace 完整性，经现状摸底与客户实例导出分析后，计划把问询追踪作为 0.45 大版本能力，并给出两条原则：Lucy 不承担 Langfuse；Lucy 自己的输入和输出应记尽记。
- 现象或痛点：客户实例单页导出样本中 1,036 条问询全部是推断问询、没有一条原文；`lucy_begin_question` 只被调用 2 次（该工具仅在口径参与度为 `active` 时列出）；有效调用 99.9% 归属为 `unassigned`；推断拼接出跨越 47.8 小时、494 次调用的「问询」；自动化管道与交互问询混在一起。数字见 [基线证据记录](../../reviews/2026-12-09-inquiry-trace-baseline-evidence.md)，只代表该样本。

### 2026-12-28 · SC-05 合同内续查复核

- 任务：仅登记的非参与身份通过纯 MCP 查询达到 60 次上限后，按提示续查并完成下一次合法查询。来源为 D11、SC-05 与委托人确认的 Wave 1 第三批，沿用原授权，不进入 P1-B。
- 证据：[第二批回执](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b2-main/budget.json) 中 stable 成交，legacy 两轮在同会话内先报耗尽、声明却报 not_exhausted。更正凭证参数后仍复现。无执行 turn 的代理回归在手动和自动两臂均失败。
- 决定：按 [SC-T1](../../specs/lucy-20261111-question-budget-threshold-relax-spec.md) 和 [SC-E1](../../specs/lucy-20261122-question-budget-mainpath-escape-spec.md) 以第 61 次为首次停止点。补测预消耗 58 次后第 3 次停止，保留 57 次对照。续查与计费使用同一作用域，不改变凭证、门限、计费、归属或配额。异会话拒绝、原会话重试成交和自动续窗均须可验。若两侧作用域已一致仍失败，停止按本假设扩大改动。
- [第三批复核](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b3-legacy/report.md) 在同卷升级后用原凭证完成续查。stable、legacy 两种作用域的手动续查、自动续窗及加速重开均通过。冻结 Base 对照和完整 IQC-05 仍待执行。

- [第四批复核](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b4-dto4/report.md) IQC-05 冻结 Base 升级至修复候选后两种作用域均能续查，原冻结候选 legacy 仍失败。IQC-10 新跑次 22 项通过，保留首次控制组初始化失败。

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
- 测试台：[UAT-SUITE-INQUIRY-QUESTION-CAPTURE](../../qa/uat/suites/inquiry-question-capture/suite.md)（第二轮 BLOCKED：IQC-R0／IQC-03 live PASS、其余 11 项 BLOCKED，[报告](../../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-second-round/report.md)；首轮全 13 项 BLOCKED，[首轮报告](../../qa/uat/suites/inquiry-question-capture/runs/2026-12-18-lucy-iqc-v043-first-round/report.md)）

## 0.43 开发交接补件（2026-12-12）

本批文档版 v1.4 已按委托人授权补齐开发交接设计；原合同和后继草案按主 Spec 分列，历史阶段及既有运行授权不变。0.43 独立结果槽 `IQC-v043` 第二轮隔离栈执行为 BLOCKED（live driver 已接入：IQC-R0／IQC-03 live PASS，其余 11 项 BLOCKED；首轮全 13 项 BLOCKED），不得 PASS，不能用旧通过代填。字段/接口、执行器与夹具差集、Base/候选、owner和配套门见 [统筹Plan](../../plans/lucy-20261212-trace-development-handoff-plan.md)；新增命令均为待交付开发要求，尚未实现或运行。
