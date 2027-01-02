# UAT-SUITE-REQ0392-IDENTITY-CACHE

REQ-0392 凭据索引与并发配置加载 · [Spec](../../../../specs/lucy-20270102-req0392-identity-cache-spec.md) · [Plan](../../../../plans/lucy-20270102-req0392-identity-cache-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md)

权限热路径按 `mip linked` 核对。关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) 的合法查询与拒绝对照，补纯 MCP 实栈及单变量鉴权函数 A/B。只承诺单进程配置缓存命中的查找成本和冷读次数，未承诺整轮问询提速，不推算生产吞吐。

T01–T10 不可缺项。合法路径、拒绝和恢复分别判定。仅后端，浏览器不适用。

## 当前判定

**PASS** · [2027-01-02 修复前失败与最终复验](runs/2027-01-02.md) · [独立审查与收口](../../../../reviews/2027-01-02-req0392-review.md)
