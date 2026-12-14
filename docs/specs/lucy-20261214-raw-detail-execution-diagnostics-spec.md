# 原始明细执行失败定位与恢复

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0270 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.1](../releases/v0.42.1-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-08 · AUTH-09 · 治理面 §5.1 · 治理面 §5.2 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 关联 | [需求](../backlog/entries/REQ-0270-hive-detail-execution.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) · [Plan](../plans/lucy-20261214-raw-detail-execution-diagnostics-plan.md) |

## 问题与决策

[现场实查](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-projection/report.md) 同一单列请求一成一败。模拟正常组 270/270 成功，不能推断现场超时。五种故障均落入 upstream_failed。[追踪核对](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/evidence/trace.log) 已证明 recovery.traceId 可查。延续 [REQ-0236](lucy-20261210-hive-partition-detail-recovery-spec.md)、[REQ-0259](lucy-20261212-inquiry-failure-feedback-spec.md) 的公开恢复协议及 [REQ-0255](lucy-20261212-plain-detail-source-routing-spec.md) 的来源绑定。

## 闭口层级

- 层级：功能合同
- 本条承诺：从单次失败回执定位首个确定失败阶段，让合法请求在故障解除后按原参数恢复。
- 本条出口：EX-01–EX-05 及对应自动化、同候选隔离复验和测试台证据。对照[模拟基线](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。
- 不在本条出口：真实环境升级、现场根因确认、发布放行、其他合同的完整验收。
- 上线关系：本条收口不表示可上线。

## 分阶段合同

| 范围 | 受控记录及判据 |
|---|---|
| 规划与路由 | planning、upstream、route、compile 分列。未接管才可沿用原路径。已接管的失败不得退回聚合。记录实际调用次数，解释工具不得触发执行。 |
| 配置与连接 | config 区分不支持的选项、文件引用缺失、配置漂移。connect、catalog_switch、read 分别记录。按事件发生时所在阶段归因，只有计时器实际触发才标 deadline。 |
| 读取与校验 | 区分驱动报错、中断、行数或字节超限、类型异常、列数不符。shape 只记预期与实返列数。视图或租约失效在发送前丢弃全部行，授权收窄仍执行既有保护。 |
| 未知 | unknown 保留最后确定阶段及未知原因。首个失败只锁存一次，后续清理事件不能覆盖。禁止将耗时、truncated 或 upstream_failed 单独解释成源端超时。 |

沿用外层审计分类和现有 traceId。在受控访问日志的既有扩展位置，新增 detailExecution。候选版已接管的原始明细失败必须记录 stage、cause、dispatch，无法确定的阶段或原因记 unknown。旧记录及未接管请求允许缺席，公开响应禁止返回该扩展。字段范围为 stage、cause、elapsedMs、stageMs、dispatch、expectedColumns、actualColumns。阶段与原因均为有限枚举，耗时按单调时钟，未观察到的耗时或列数省略。dispatch 区分未发送、已发送、未确认，分别记上游请求与直读，不得把已接管等同已发送。只允许受权审计读取。禁止 SQL、结果、凭据、路径、堆栈、库表名和驱动原文。旧记录无扩展显示未知。审计故障按原强制策略处理，不能触发重查。

## 用户反馈与恢复

保留 raw_detail_execution_unavailable、isError 和原 recovery 字段。正文给出未完成、可执行下一步和同一追踪 ID，例如“本次明细未完成，请将追踪 ID … 交给运维人员。”确定配置错误、校验错误交 operations / handoff，暂态可恢复故障提示 retry_same_request，不自动重放。无确切执行结果时沿用 unknown。规划未执行、执行失败、执行结果未知分别传递。权限拒绝不附诊断细节。宿主只展示文本也可交接。

配置负例使用同账号内联与文件引用对照。保留文件凭据约束，向运维提示检查连接凭据引用，禁止修改用户输入、自动写入凭据或放宽超时。

## 执行凭据与计时边界

按 REQ-0236 执行凭据投影。发出执行请求后超时、断连且无确定结果为 executing / unknown。明确可解析的执行失败为 failed。只有执行前拒绝且持有未执行凭据才为 not_executed。上游已执行而直读未开始不能声称整体未执行。EX-05 旧客户端按联合用例逐字段核验。

EX-01 的分位数仅作对照留证，不设独立性能门槛。270 个原请求必须全部成功，重试另记并保留原失败，不增加计划分母。性能单独按 UAT-MIP 的适用判据判定。

## 核心流程（伪代码）

```text
ctx = beginBoundedDiagnostic(existingTrace)
for step in admittedSteps:
    outcome = runWithinRemainingBudget(step, ctx)
    if failed(outcome):
        ctx.captureFirst(step, allowlistedCause(outcome))
        discardRowsAndCloseOnce()
        return finishThroughExistingAuditAndRecovery(ctx)
revalidateViewAndLeaseOrDiscard()
return commitVerifiedRowsOnce()
```

执行可靠性另列结论。若正常组出现失败，冻结首败身份、投影、限额及脱敏阶段，定位后补确定性回归，并在同条件重跑。正常组无失败只证明本样本，现场间歇故障保持待定位，诊断验收不得自动核销原事故。

## 验收判据

| 编号 | 必须观察到的结果 |
|---|---|
| EX-01 | 固定文件凭据。串行 12 次与三会话九组合各 30 次均返回精确列序、行数、原始适配器和正确多重集子集。记录 P50/P95 与最大值，超时计失败，重试另列。 |
| EX-02 | 逐项注入握手停顿、目录切换失败、读取截止、断连、错误列数、视图失效。每次受控阶段可区分，错误零行，解除后原身份单列预览 5 行。 |
| EX-03 | 同账号内联配置只判配置条件，不误判缺粒度。切换文件引用并使配置生效后同请求成功。短暂停顿按实测注入时长复核。 |
| EX-04 | 逐项覆盖路由错配、编译拒绝、行数与字节上限、响应未知、发送前撤权、超时后晚到回调和终态后重复回调。无聚合回退、无重复执行、无未授权内容。 |
| EX-05 | 正文、结构化回执、受控审计 ID 一致，真实宿主可转述。旧客户端兼容，未授权身份无法读取审计。检查所有新增字段无敏感信息。 |

## 受影响画像

依据[画像规范](../governance/user-personas.md)按最差子面判定，以下为设计预期。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 统一错误难交接 | 凭追踪 ID 交接并恢复 | 问数面 ↑／报告面 ＝，整体 ＝ | EX-05。固定报告 URL 未改 | — |
| P2 治理方 | 易将配置异常当成声明缺失 | 按配置处置，保留表定义 | 语义口径面 ↑／权限授权面 ＝，整体 ＝ | EX-03。角色与行策略配置未改 | — |
| P3 运维方 | 统一错误难定位 | 按执行阶段定位 | 运行观察面 ↑／交付运维面 ＝，整体 ＝ | EX-02。安装与恢复入口未改 | — |
| P4 管理层 | 原成功率与审计分类 | 沿用 | 口径质量面 ＝／业务结果面 ＝ | 未改管理看板指标或对外报告 | — |

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增产品名。沿用来源粒度、原始明细、语义维护包和追踪 ID。协议枚举只用于机器判定。

## 交互合同豁免

- 原因：仅调整代理回包和受控诊断，不改变用户可见 WebUI 表面。
- 不改变：页面、导航、现有操作和角色入口。

## 修订记录

2026-12-14 · v1.0 完成联合设计复核，按委托人授权冻结功能合同与验收条件。

2026-12-14 · v0.3 区分晚到与重复回调并明确审计必填项。

2026-12-14 · v0.2 第一轮区分执行凭据和阶段，明确性能口径。

2026-12-14 · v0.1 根据前线报告与隔离模拟建立增量合同，待评审。
