# B1-a 实名链接分享与撤回验收套件

| 字段 | 值 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-REQ0378-NAMED-SHARING` / v0.6 |
| 关联 | [REQ-0394](../../../../backlog/entries/REQ-0394-named-sharing.md) · [Spec](../../../../specs/lucy-20261231-named-sharing-spec.md) · [Plan](../../../../plans/lucy-20261231-named-sharing-plan.md) · [测试台](../../INDEX.md) |
| 当前状态 | **NOT RUN**，S1 草案。无正式跑次，未获开发或 UAT 授权 |
| 入口 | [用例](cases.md) · [夹具](fixtures.md) · [约定](../../CONVENTIONS.md) · [技术判据](../../../../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 验收面 | strict · WebUI、API、MCP。Docker lean 2C/4Gi，桌面 Chrome 1440×900 |

## 原任务与判定

[LUS-005 销售晨会](../../../../stories/LUS-005-agent-app-hosting.md#demo) 中，A 先交个人链接，B 无权。O 核准后 B 在另一设备独立登录。C 转发拒绝，撤 B 不伤 D。R2、R10、R11 逐项正反复演。A1、B1-a 和 [M2](../../../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) 各有判据。

<a id="lite"></a>
## M2 与正式套件

[Lite 清单](../../../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)中的 M2 演示 只安排 B 一位获批者，使用[无脚本夹具](fixtures.md#lite)。[L07～L09](cases.md#lite)分别检查真实登录、独立批准及撤回。产品三项均为 NOT RUN。[两波可行性记录](../../../../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)中的模拟判断、进程重开和画面回放不得计入 runs/ 或替代正式证据。D、双设备复访、弱网、恢复和完整回归继续保留。

## 准入、顺序与退出

1. 核实本项 S2、S3、UAT 授权、构建、身份和 A1 的 M1 证据。Day-0 先测开关、B 批前拒绝、单次批准、B 与 C 对照、撤 B 后 A 仍可用、R 问数。失败先定位。
2. 本项全部 14 例及 E1～E27 必做，适用验证面与证据齐全后才可判 PASS。结果写入本套件 runs/。[REQ-0387](../../../../backlog/entries/REQ-0387-enterprise-sharing-governance.md) 独立登记，原扩展用例不再计入。首次失败与复验并列，缺前置为 BLOCKED，实际偏离为 FAIL，未执行为 NOT RUN。
3. 每次留存提交、构建摘要、配置、身份类别、操作号、脱敏输入、期望与实测、计时、恢复结果和证据相对路径。禁止原始凭据、实名清单、业务行、模板与 SQL。测试台与阶段按实际分别维护。

## 计时与资源

- 前台 Chrome 对 E1～E27 逐项记录动作、可见状态及即时耗时。冷首访、同版复访从导航到数字、业务日期和状态可读。另记外层审批与撤回反馈。分列登录回跳、API、后台清理及错误。相同设备、网络和模板每组至少 20 次，保留样本和 P95。冷首访 3 秒、复访 1.5 秒仅为观测目标，超出须记录和复核。10 秒异常卸载、在线 30 秒、失联 60 秒和清理 10 分钟按逐次上限判断。
- MIP local 按同一只读身份、同一问题、同一夹具和缓存条件，在负载前、分享并发负载期间和负载解除后各至少 10 次。记录成功、错误、调用数、延迟分布和资源峰值。非预期错误必须为零，明显回退须定位。触及共享缓存、调度、执行引擎、权限热路径或跨请求放大时升级[对应 MIP](../mcp-inquiry-performance/suite.md)并同步 suite-faces、INDEX 和跑次，缺适用实测不得收口。

## 本轮准入复核对照

按 Spec「验收范围与追加依据」执行。设计反例见[静态准入复审](../../../../reviews/2027-01-01-req0373-static-s2-gate.md)。保留既有用例分母，以下对照归入同号用例。仅作设计取证，全部产品路径 NOT RUN。

## 四项补证后的执行口径

先验独立名册与完整策略，再区分撤单人、撤来源和身份更正，逐进程核对。见[四项补证复审](../../../../reviews/2027-01-01-req0373-static-s2-recheck.md)。仅细化原用例，合成实验证据不计入产品通过数。
