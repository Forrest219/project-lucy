# UAT-SUITE-REQ0362-ENTERPRISE-OAUTH

REQ-0362 · v0.50.0 · S2 · **NOT RUN** · 仅验收设计，未授权执行

[独立终审](../../../../reviews/2026-12-29-enterprise-oauth-final-review.md) · [需求与来源](../../../../backlog/entries/REQ-0362-enterprise-oauth.md) · [Spec](../../../../specs/lucy-20261229-enterprise-oauth-spec.md) · [Plan](../../../../plans/lucy-20261229-enterprise-oauth-plan.md) · [架构矩阵](../../../../access-control/enterprise-oauth-architecture.md#compat) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

## 原任务和判定

委托任务为使用企业统一身份连接 MCP 并完成跨产品授权。SC-02、03、07、08、13、15～17、19～26 复验用户任务，其余为合同对照和异常设计。按身份源、接入方式、客户端版本、入口分别判定。合法任务失败、越权、重复提交、泄露或旧授权复活均阻断。真实租户或宿主缺失的组合记 BLOCKED，不用模拟替代。双方各自记录同一批次和关联号。SC-01～26 为设计清单，每个子场景分别记录结果。现场按[核对单](../../../../runbooks/enterprise-oauth-onboarding.md)由未参与配置设计的运维人员演练，记录首个可用时间、手工步骤、失败阶段、恢复耗时与额外求助。缺少关键步骤说明须退回核对单。

## 执行与证据

第二轮新增 SC-19～26 见[独立评审与修订](../../../../reviews/2026-12-29-enterprise-oauth-cr2.md)。先记录预期客户人力、交付和撤权时限，再执行对应场景。超限负例被正确阻断可作为保护机制证据，不得将该配置计为客户可用。真实依赖未到位时保留阻塞原因，不填性能或撤权实测值。

后续授权后，以独立 Compose 项目复用 lean 卷，先测原入口，再逐个启用候选配置。记录真实前台浏览器导航、首个可操作时点、人工登录等待与 API 耗时，MCP 单列握手、工具耗时和重试。涉及权限热路径须跑[专项 MIP](../mcp-inquiry-performance/suite.md)，同栈同用户同题比较静态与 OAuth，分开冷启动、热路径和换钥。

每次在 runs/ 下按日期和批次新建脱敏报告，写明双仓提交、环境、IdP 与宿主版本、配置修订、用例、期望与实得、延迟和清理。禁止原始凭据、Cookie、授权码、完整主体或未脱敏网络包入档。结束撤销试点绑定和凭据，恢复配置，按项目 down 保留卷。
