# A1 个人静态 HTML 报告托管验收套件

| 字段 | 值 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-REQ0374-HTML-SNAPSHOT-MVP` / v0.8 |
| 关联 | [REQ-0393](../../../../backlog/entries/REQ-0393-html-snapshot-hosting-mvp.md) · [Spec](../../../../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [Plan](../../../../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) · [测试台](../../INDEX.md) |
| 当前状态 | **PASS WITH FINDINGS**，S5（v0.9 2027-01-01 隔离 Docker `lean` 2C/4Gi + 前台 Chrome 159 + Kimi CLI 2.11.1 实测通过，见 [2027-01-01 跑次](runs/2027-01-01-m1-docker-uat.md) 与 [S5 收口记录](../../../../reviews/2027-01-01-req0393-s5-closure-record.md)） |
| 入口 | [用例](cases.md) · [夹具](fixtures.md) · [约定](../../CONVENTIONS.md) · [技术判据](../../../../design/design-2027-01-01-app-hosting-core-contracts.md) |
| 验收面 | strict · WebUI、API、MCP。Docker lean 2C/4Gi，桌面 Chrome 1440×900 |

<a id="lite"></a>
## M1 独立出口

[产品任务](../../../../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md#lite)是甲从个人书签复访固定销售概览，比较两期销售额、利润、去重订单量，查看本期分类。按[技术合同](../../../../design/design-2027-01-01-app-hosting-core-contracts.md#lite)和[综合清单](../../../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite)使用 Kimi CLI 单客户端、无脚本版式、[四槽示例](fixtures.md#lite)与[对应对照](cases.md#lite)。同事访问另验 B1-a。

[就绪度评审](../../../../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md)记录 S1 证据。显式附加指导、离线模板检查、示例填槽与模拟时钟分别记录，不能据此登记自动发现、本人激活、跨日复访或真实撤权通过。静态版独立验收。全部 20 例与 E1～E27 仍为 NOT RUN。

## 任务与判定

[LUS-005 US-21、R22、R23](../../../../stories/LUS-005-agent-app-hosting.md#personal) 是委托人确认的目标。给定绑定甲的专属 Agent 与三份同版回执，甲保存后退出 Agent，次日从书签独立登录，核对双期指标、分类与日期。仅将查看人换成乙应拒绝，甲仍可用。停止后再打开不得复活。真实作者复演与合成夹具分别记录。不得把本人登录作为 B1-a 同事分享或 A2 迁移实证。

## 准入、顺序与退出

1. 正式验收前核验 S2、S3、候选提交和对应构建、隔离身份及环境。阶段 0 的业务与沙箱记录仅为设计证据。
2. Day-0 先约 5～10 分钟快验开关、授权区加入创作工具后保存、只读问数、合法创作及本人确认、乙拒绝、停显与另一份合法报告。对应 A1-01～04、08～10、13 的短路径。失败先定位。短路径不替代跨日复访。
3. [全部 20 例](cases.md)及 E1～E27 必做。首次结果与复验分列。前置不满足记 BLOCKED，实际偏离记 FAIL，未开跑保留 NOT RUN，不以单测、PoC 或文档记录替代。全量必做项通过且证据可复查才报 PASS。
4. 跑次保存于本套件 runs/ 下，记录提交、镜像摘要、环境、用例、身份类别、输入摘要、期望与实际、错误、时间线、证据相对路径及脱敏检查。禁存原始会话、凭据、未脱敏业务数据、模板或 SQL。测试台与功能阶段按真实结果分别更新。

## 计时与资源

- 前台 Chrome 对 E1～E27 逐项记录动作、可见状态及即时耗时。冷首访、同版复访从导航到数字、业务日期和状态可读。记录四槽可读与外层确认、停止、删除的前台响应。分列登录回跳、API、后台清理及错误。相同设备、网络和模板每组至少 20 次，保留样本和 P95。冷首访 3 秒、复访 1.5 秒仅为观测目标，超出须记录和复核。10 秒异常卸载、在线 30 秒、失联 60 秒和清理 10 分钟按逐次上限判断。
- MIP local 按同一只读身份、同一问题、同一夹具和缓存条件，在负载前、并发创建与读取期间、负载解除后各至少 10 次。记录成功、错误、调用数、延迟分布和资源峰值。非预期错误必须为零，明显回退须定位。触及共享缓存、调度、执行引擎、权限热路径或跨请求放大时升级[对应 MIP](../mcp-inquiry-performance/suite.md)并同步 suite-faces、INDEX 和跑次，缺适用实测不得收口。

## 判定

关闭 B1-a，按[综合清单](../../../../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md#lite) L01～06、L10 与 A1 全部 20 例、E1～E27 同批判定，任一缺证保留未验。Kimi CLI 独立干净配置必验。其他客户端与 A3 不计入本套件。

## 本轮准入复核对照

按 Spec「验收范围与追加依据」执行。设计反例见[静态准入复审](../../../../reviews/2027-01-01-req0373-static-s2-gate.md)。保留既有用例分母，以下对照归入同号用例。仅作设计取证，全部产品路径 NOT RUN。

## 四项补证后的执行口径

从首次原话开始，分记候选、本人允许、原对话继续、三回执、预览与确认。取消及失权验无迟到交付。见[四项补证复审](../../../../reviews/2027-01-01-req0373-static-s2-recheck.md)。仅细化原用例，合成实验证据不计入产品通过数。
