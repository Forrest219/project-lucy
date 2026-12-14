# UAT-SUITE-HIVE-DETAIL-RECOVERY · 明细发现、声明、发布与执行

| 元数据 | 内容 |
|---|---|
| 类型 / 版本 | 联合验收设计 v1.0 · 2026-12-14 |
| 验收面 | Docker lean · 纯 MCP、API、真实桌面浏览器 · strict · mip linked · [UAT-MIP pr](../mcp-inquiry-performance/cases.md) |
| 候选结果 | **FAIL**（短延迟首次超限，复测通过） · [0.42.1 复验](runs/2026-12-14-0421/report.md) · [RC3 原生发布通过](runs/2026-12-14-rc3/report.md) · [RC2 服务与前台](runs/2026-12-14-rc2/report.md) · [独立审阅](../../../../reviews/2026-12-14-hive-detail-cr.md)。旧工作台打开与 Docker 断连已有分项记录，完整消费端和联合分支仍缺证据。 |
| 验收入口 | [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |

## 四份合同与分工

| 组 | 归属 | 合同与实施计划 |
|---|---|---|
| DS | REQ-0272 · 隐藏字段后仍可发现可见来源信息 | [Spec](../../../../specs/lucy-20261214-visible-source-discovery-spec.md) · [Plan](../../../../plans/lucy-20261214-visible-source-discovery-plan.md) |
| EX | REQ-0270 · 原始明细执行失败定位与恢复 | [Spec](../../../../specs/lucy-20261214-raw-detail-execution-diagnostics-spec.md) · [Plan](../../../../plans/lucy-20261214-raw-detail-execution-diagnostics-plan.md) |
| GR | REQ-0271 · Hive 来源粒度披露与单表声明引导 | [Spec](../../../../specs/lucy-20261214-hive-grain-disclosure-spec.md) · [Plan](../../../../plans/lucy-20261214-hive-grain-disclosure-plan.md) |
| PG | REQ-0212 · 明细查询的发布状态与恢复指引 | [Spec](../../../../specs/lucy-20261214-detail-publication-guidance-spec.md) · [Plan](../../../../plans/lucy-20261214-detail-publication-guidance-plan.md) |

## 联合判定

建议先做 DS 与 EX，分别解决来源说明不可用和故障难定位。GR 复用 DS 的可见模型。PG 可独立验证，在工作台与 GR 合测。各组只承接自己的合同，原 S5 和旧测试结果保持。共用顺序为对象授权、当前证明与字段保护、行身份规划、执行、发送前复核。来源读取只做适用检查，不能把查询执行门槛扩展到全部元数据。权限拒绝优先，状态不明不误导改表，规划通过后不退回缺粒度提示。

[真实环境抽查](../hive-partition-upgrade/runs/2026-12-14-hive-detail-projection/report.md) 与 [516be9f8 模拟失败](../hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md) 只作 Before。历史套件不接收新候选结论。新跑次在本目录 runs 下按日期和候选独立归档，记录镜像、提交、策略摘要、发布代、执行面、逐项判据、首败、重试、原始计时及清理。页面证据按合同分别编号。四组与交叉用例缺一不可，失败记 FAIL，前置不足记 BLOCKED，未跑记 NOT RUN。单组证据不能染绿全套。

## 终稿取舍

- 诊断与现场事故分开跟踪。现有追踪 ID 足以关联，只新增受控阶段，不引入查询前置调用。
- 对无法证明安全的可选描述整项省略，保留可见结构。无法安全解析来源时拒绝并记录受控原因。
- 复用发布工作台。交互六问已完成设计复核，旧消费者兼容性须在候选验收实测，不增加菜单或分页。

兼容性样本与双区工作台录制是各相关组的必测项。EX-01 计时在本套仅留证，性能判据另见 UAT-MIP。

[两轮 Kimi 对抗评审与修订记录](../../../../reviews/2026-12-14-hive-detail-kimi-review.md) · 候选验收仍待执行。

[联合终审记录](../../../../reviews/2026-12-14-hive-detail-final-review.md) · 各组阶段见对应 Spec，未排期。
