# REQ-0331 代理审计来源持久化终态与 CI 冒烟等待加固

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0331 |
| 类型 | 缺陷 |
| 优先级 | P1（待排期，不入既有核心分母） |
| 阶段 | S4.2 |
| 状态 | S4.2｜审计和参数恢复通过，关联 Agent 与复测哨兵失败，未收口，详见测试台 |
| 目标版本 | — |
| 关联 Spec | [`docs/specs/lucy-20261227-req0331-audit-sources-spec.md`](../../specs/lucy-20261227-req0331-audit-sources-spec.md) |
| 关联 Plan | [`docs/plans/lucy-20261227-req0331-audit-sources-plan.md`](../../plans/lucy-20261227-req0331-audit-sources-plan.md) |
| 关联 UAT 套件 | [UAT](../../qa/uat/suites/req0331-audit-sources/suite.md) |
| 最后更新 | 2026-12-27 |

## 背景与事实

- PR #190 首轮 Lucy CI `52069129966`／job `160999697899` 失败于 `webui/server/__tests__/mcp-proxy-smoke.test.ts:564`：`waitForAuditSources` 返回 0 行，断言期望 1 行。
- 首轮 85 份文件样本中，该断言仅出现 1 次，不是广泛失败。
- 在隔离副本把来源写入前的账本序号解析人为增加 420 ms，两次复现：来源行分别在 432 ms／440 ms 晚到，超出测试固定 300 ms 的等待窗口。
- 真实 CI 触发原因未唯一归因；上述复现只证明「主行先可见、来源行晚到」的时序缺口，不声称已还原 CI 现场全部条件。

## 根因与代码锚点

- `webui/server/proxy/mcp-proxy.ts:1326` `recordAudit` 在响应之后异步写审计；`:1420` 先 `writeLog` 写主行，再单独调用 `writeAccessLogSources` 写来源行，两步不在同一事务。
- `webui/server/proxy/mcp-proxy.ts:7580` `extractSourceRefs(...).catch(() => [])` 把来源解析失败吞成空数组，与真实零来源不可区分。
- `webui/server/proxy/mcp-proxy.ts:8264` 组装并提交主行；`:15632` 装配 `ledger_seq` 解析器。
- `webui/server/proxy/audit.ts:1699` `writeLogUnfaulted` 写主行；`:1950` 行与 span 可在同一事务；`:2299` `writeAccessLogSources` 每次写来源前异步解析 `ledger_seq`，晚于主行落盘。
- `webui/server/__tests__/mcp-proxy-smoke.test.ts:254` `waitForAuditRow` 只等主行；`:522` 冒烟用例调用真实 `lucy_read_source`；`:564` 用固定 300 ms 轮询等待来源，存在竞态。

## 已批准范围

2026-12-27 委托人批准 PR #190 CI 诊断的 P1-A+B 两项修复方向，限代理审计实现与测试；不改 UI、鉴权、KTX 或 CI，不延长等待阈值掩盖竞态。

- **A（测试）**：验证真实 MCP／RPC 成功、一次上游命中、主行 `outcome`、来源精确集合；按本次操作的持久终态等待，零来源同等验证；超时给出独立诊断，清理前收尾。
- **B（审计持久化）**：主记录优先并保留既有异步响应；在 `audit.sqlite` 同一主行事务持久化有界待补全工作与预期来源；成功时原子写入来源集合与完成状态；失败可识别、可恢复；重启幂等；避免重复与部分缺口；区分来源解析错误与真实零来源；保留独立 `ledger_seq`、as-of、旧库兼容与脱敏；禁止新增同步阻塞、全表扫描或无界任务。

## 非目标与授权边界

- 不改 REQ-0304；不在本条内修改其设计或代码。
- 不新增 MCP 工具、协议字段、WebUI、鉴权、KTX 行为或 CI 配置。
- 不声称已唯一归因真实 CI 失败，不删除原始失败记录。
- [独立终审](../../reviews/2026-12-27-req0331-s2.md)完成。初始授权覆盖本条 A、B。随后委托人批准关联 P1 和第四轮复验，详见[第四轮计划](../../reviews/2026-12-27-req0331-r4-plan.md)。不含 P2。

[独立 CR](../../reviews/2026-12-27-req0331-r4-cr.md) · [跑次](../../qa/uat/suites/req0331-audit-sources/runs/2026-12-27-r4/report.md)。S4.2，UAT FAIL。审计和参数恢复通过，真实 Agent 对照与候选各通过 13/15 个会话。两组纯 MCP 首批哨兵通过、复测均失败，未收口。
