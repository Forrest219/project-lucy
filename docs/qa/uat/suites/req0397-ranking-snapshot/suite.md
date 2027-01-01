# UAT-SUITE-REQ0397-RANKING-SNAPSHOT

REQ-0397 · 调用监控排行与访问日志下钻一致性 · 目标版本待排 · [首轮 FAIL](runs/2027-01-01-first.md)，修复后复验 NOT RUN

[Spec v0.3](../../../../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) · [Plan v0.3](../../../../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

运维人员按工具排行复核原批次明细。复用 [0391 过滤合同](../../../../reviews/2027-01-01-req0391-s5-closure-record.md)，仅回归同号事件及工具筛选。按 [需求原始证据](../../../../backlog/entries/REQ-0397-ranking-drilldown-snapshot-and-auth-failure-scope.md) 的 391-A，在排行产生后补写同窗行，核对原明细、续页和当前筛选导出的逐条一致性，以及失效后主动重查。

采用隔离 Docker Compose `lean`、`2C/4Gi` 自建小夹具，真实前台 Chrome 1440×900 与管理 API 分列计时。先核对 Day-0 候选身份、资源及账号，再跑 SC-01 和 SC-02。按 [判定规则](../../CONVENTIONS.md) 记录，前提不足为 BLOCKED，产品违约为 FAIL，有完整正反与恢复证据后方可 PASS。不得拿组件测试替代实栈。

`mip exempt`：范围仅限监控排行及管理端审计只读路径，不改变 MCP 工具执行或权限裁决。若最终 diff 触及问数执行路径，须重新评估验证范围。

每轮新增 `runs/YYYY-MM-DD-<agent>-<short>.md`，记录镜像、提交、隔离项目名、时间窗及实测 ID 差异、拒绝码、前台和 API 分列计时、清场。不得记录密钥、会话、快照引用或读取令牌原值。
