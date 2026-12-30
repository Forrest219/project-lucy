# REQ-0252 · 2026-12-30 集成复验

**BLOCKED** · v0.45.1 · S4.1 · `bd381ec74` · 目录负责人 · mip linked 未闭合

[候选、复核与验收边界](../../../../../reviews/2026-12-30-v0451-integration.md) · [双 CLI 逐轮记录](../../../../../reviews/2026-12-30-v0451-dual-cli.md) · [前次记录](2026-12-29-codex-legacy-retest.md) · [预期和变体](../cases.md) · [夹具](../fixtures.md)

## 实测与偏差

同一 pair 角色在 tools/list 获取声明，Ajv 以实际 schema 校验空参、query 和合法续页。keyword 在客户端校验失败，未发出。限定 sqlite-demo、sources，用“采购折扣”检索，页长 1 得 a_rates、z_terms。改页长为 2 携旧游标被拒，恢复原条件成功。不存在词返回空。原任务两端均找齐两项且区分用途，未查数。Claude Code 9356 ms，Kimi CLI 11044 ms，各 4 次目录调用。服务端两端各记一次 client_schema_failure，Claude 明示从头恢复，Kimi 轨迹未标工具错误。没有足够证据归因于服务端游标失效。

同词纯 MCP 对照，full 见台账、成本、合同，ledger 只见台账，restricted 无匹配。换序和干扰组的宽窄页见 0357。本轮证明上述场景可交接，不覆盖整套。

## 逐项判定

按本候选的完整场景登记。局部命中仍有必测变体缺失时保留 BLOCKED。未跑项未评，前次结论沿原记录查阅。

| 编号 | 判定 | 本次覆盖与剩余工作 |
|---|---|---|
| SC-01 | BLOCKED | 严格声明与双端实测见上。保留两次服务端失败，补原声明差异审计 |
| SC-02 | BLOCKED | 已验 sources 与默认入口，缺跨连接、连接列表和 all |
| SC-03 | BLOCKED | 已验 keyword 客户端拒绝，缺冲突双键和参数边界 |
| SC-04 | BLOCKED | 已验共同词及空集，缺字面通配符、拼接与物理名 |
| SC-05 | BLOCKED | 换序命中，缺移除尾词和截断前后对照 |
| SC-06 | BLOCKED | 页长 1 并集一致，缺恰满页和重放矩阵 |
| SC-07 | BLOCKED | 换页长拒绝，缺跨代、换身份、过期与淘汰 |
| SC-08 | BLOCKED | 静态分权已验，缺仅连接及旧别名角色矩阵 |
| SC-09 | BLOCKED | 未跑热收窄、缓存三态和恢复 |
| SC-10 | BLOCKED | 空参与单源可读，缺同指纹改前及旧别名复测 |
| SC-11 | BLOCKED | 未跑 target-10k、取消、繁忙、耗尽和专项 |
| SC-12 | BLOCKED | 同一快照宽窄页交接已验，缺隐藏定义对照 |
