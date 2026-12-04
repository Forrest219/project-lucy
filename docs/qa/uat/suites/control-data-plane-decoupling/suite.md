# UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING — 控制面与数据面解耦

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Codex |
| Suite ID | `UAT-SUITE-CONTROL-DATA-PLANE-DECOUPLING` |
| 总账 | REQ-0171 |
| 关联 | [Spec](../../../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) · [Plan](../../../../plans/lucy-20261202-control-data-plane-decoupling-plan.md) · [需求正文](../../../../backlog/entries/REQ-0171-control-data-plane-decoupling.md) |
| 环境 | 隔离 Docker `target-3m`、`2C/2Gi`，前台 Chrome 1920×1080 与真实纯 MCP，`4C/8Gi` 单列摸高 |
| MCP 性能 | 待登记 |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **NOT RUN** |

## 必做用例

| 用例 | 对应 Spec | 操作和判据 |
|---|---|---|
| CDP-R0 | 前置 | 隔离环境健康，冻结基线：既有 ACL 回归集、Agent 数量、已启用表数量、MCP 基准延迟。 |
| CDP-01 | SC-01 | 强制 `SIGKILL` 控制面进程（5174），监督器重启期间数据面（7879）持续响应合法 MCP 问数，零断连、零 503，KTX 进程 PID 不变。 |
| CDP-02 | SC-02 | 修改被 500+ Agent 引用的 2,000 表宽角色，编译与事务提交 P95 ≤ 200ms，内存增量 ≤ 16 MiB；冷启动无需全量 Agent 预编译即可服务。 |
| CDP-03 | SC-03 | 并发执行 `batch_import`（语义域）与多笔不同角色/Agent 保存（权限域），互不阻塞、零 409/503；同对象并发保存返回 409 版本冲突；同 `operation_id` 并发重放至多提交一次。 |
| CDP-04 | SC-04 | 纯增补角色表/工具期间，同角色与无关角色在途合法 MCP 零 403；撤权或行策略收窄提交后，数据面在 100ms 内切换 `policy_rev`，在途流与新请求立即拦截，未收窄范围继续成交。 |
| CDP-05 | SC-05 | 全量既有 ACL 单测/集成测试在 `O(1)` 求值器上 100% 通过。 |
| CDP-06 | SC-06 | 存量 `access.yaml` 升级迁移幂等无损，迁移前后全量 Agent 能力摘要 100% 一致；支持随时导出等价 `access.yaml`。 |
| CDP-07 | SC-07 | 结构化监督器独立单测覆盖三进程拉起、单进程假死替换、滚动 30 分钟断路器与有序排空关停，全部通过。 |
