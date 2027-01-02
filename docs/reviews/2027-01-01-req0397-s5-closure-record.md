# REQ-0397 排行下钻与可比导出独立审查

[Spec](../specs/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-spec.md) · [Plan](../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) · [测试台](../qa/uat/INDEX.md)

2027-01-01，分支 `feat/req0389-0397-s5`。Claude Code 分别负责后端快照和前端下钻，再按审查意见返修。Codex 负责集成审查、回归、独立实栈验收及提交。未指定发布版本。

## 核查与处置

- SC-01 复用 REQ-0391。对照 [551a4ee47](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-codex-baseline.md) 已能区分同号 401 和调用。继续验证默认列表可见独立事件、工具筛选只计调用，未另造一套鉴权过滤。
- SC-02 改前 105 条排行下钻和导出均多出晚到行及评测行。审查 `server/ops/call-monitor-aggregate.ts` 和 `server/proxy/audit.ts`，同一读事务冻结毫秒窗口和 ID 上界，排行前十与私有摘要共用同一分组顺序。纠正了额外序列化未上榜工具、保留键名和旧列兼容问题。管理读取改动不改变 MCP 执行，维持 mip exempt。
- 审查 `server/admin/audit-inquiry-trace-read.ts`、查询核心、`audit.ts` 和 `ops/monitor-snapshot-core.ts`。列表与 CSV 校验观察者、窗口、工具模式、成员代次及有效期，摘要检出同数异行。导出改用有界分批读取并让出事件循环，展示后复验，避免主线程连续同步全窗扫描。950 行测试核对分页和摘要，未把小夹具推断为容量结论。
- 审查 `CallMonitor.tsx`、`Audit.tsx` 和 `ApiDownloadLink.tsx`。失效后不沿用旧缓存或自动改查实时窗口，用户主动重查才切换。取消无效分面请求和重复下载路径。首轮 `33d68465b` 的列表与 CSV 一致，但仍额外发起旧汇总请求，409 导致误报。见[首轮记录](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-first.md)。修复要求为快照态只消费同一 Trace 汇总，保留普通态行为。

## 复核基线

首轮后仅 `webui/src/pages/admin/Audit.tsx` 和其定向测试发生变化（`git diff 33d68465b afb0c072e -- webui`）。修复后快照态不再请求旧版汇总，也不取它的缓存和降级状态。普通查询仍保留独立汇总与真实错误提示。新增回归先失败 2 项再通过 25/25。

隔离副本执行 Vitest，初轮并发运行时 `call-monitor.test.ts` 出现默认 5 秒超时。单文件原超时复跑 5/5，再跑整组 18 文件 170/170。返修后扩大到 20 文件 196/196，含审计 Worker、SQL 分页、快照、导出、下载和界面交叉回归。TypeScript 和设计系统、术语、导航边界、URL 输入、复制、按钮反馈六项 lint 通过。

## 收口裁定

[复验 afb0c072e](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-candidate.md) 4/4 PASS。独立核对三页 50、50、5 条及同序 CSV，主动重查纳入新行。首轮与复验的服务端 Git tree 相同，123 秒自然过期沿用首轮证据，其他拒绝与恢复重测。正常读取无旧汇总请求或误警。全库审计投影追平不在本合同内。独立 CR 未见剩余阻断，SC-01、02 进入 S5，未执行发布门禁。

## 前台 Chrome 复验

/ops/calls、/admin/audit · 1440×900。逐步浏览器与 API 计时见上方复验跑次。

- E1：通过。首访三组排行。
- E2：通过。空窗口有说明。
- E3：通过。刷新保留旧链接。
- E4：通过。刷新失败保留原数据可恢复。
- E5：通过。近期失败为空仍可点排行。
- E6：通过。下钻绑定精确窗口与 MCP。
- E7：通过。慢调用与拒绝数保留。
- E8：通过。点击进入原批次。
- E9：通过。固定窗口与工具可辨。
- E10：通过。首屏保留固定范围。
- E11：通过。空表零计数。
- E12：通过。加载保留原引用。
- E13：通过。清理后拒绝读取并停用导出。
- E14：通过。无匹配显示空表与零计数。
- E15：通过。三页与 CSV 同序且无独立 401。
- E16：通过。普通流水单列同号鉴权失败。
- E17：通过。重查后纳入新行。
- E18：通过。汇总与明细一致且无误警。
