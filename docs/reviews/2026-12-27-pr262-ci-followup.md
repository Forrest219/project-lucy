# PR 262 两次检查差异与后续范围

[草稿 PR](https://github.com/Forrest219/project-lucy/pull/262) 目标 main。2026-12-27 复核 GitHub 作业结果。两轮远端检查均早于本次问数修复，不能用于判断新镜像。

| 轮次 | 独立失败 | 关联结果 |
|---|---|---|
| [首轮](https://github.com/Forrest219/project-lucy/actions/runs/52025947495)，1c5c7958c | spec-checks、workflow-contracts、vitest 1／2／3 | 13/20 成功。工具清单、角色别名、夹具、访问写测试与 trace 延迟见[首轮复盘](2026-12-27-ops-s5-integration.md) |
| [集中修复后](https://github.com/Forrest219/project-lucy/actions/runs/52027888450)，eec9f245a | [vitest 2](https://github.com/Forrest219/project-lucy/actions/runs/52027888450/job/160867097853) 与 [vitest 3](https://github.com/Forrest219/project-lucy/actions/runs/52027888450/job/160867097830) | 16/20 成功。spec-checks、workflow-contracts 和分片 1 已通过，两个剩余分片的失败用例发生变化 |

两轮均有 spec-and-webui、ci-required 汇总失败。以下三项为第二轮直接失败。尚无证据能归因于职责分授或问数修复。

- REQ-0159 以 250 个助手构造治理页冷启动样本，在 `governance-cold-miss-bench.test.ts` 服务准备阶段失败。复核服务启动钩子、工作线程与同分片负载。
- REQ-0316 在 `req0316-config-audit-loop-delay.test.ts` 写入大授权变更，实测 131.01 ms，门槛小于 50 ms。保留原阈值，分离运行时阻塞与环境争用。
- REQ-0282 在 `req-0282-sc09-ktx-hidden-publish.test.ts` 清理临时工作目录时收到 ENOTEMPTY。需确认发布写入和后台任务是否均已结束。现有日志不足以认定具体写入者。

按[日常 PR 停止条件](../governance/DEVELOPMENT.md#trunk-and-release)，先保留原 PR 与 CI 结果。运行时维护人复核启动和审计，语义发布维护人复核清场时序。主审仅在隔离环境验证原失败样本，不修改无关产品逻辑、全局预算或发布门槛。明确后续修复范围后再恢复远端集成。

2026-12-27 11:18 在 d24b83cf1 单进程串行运行以上三个文件，4 项均过。此次本机复查没有复现第二轮 CI 问题。机器、负载和提交与远端不同，未验证同一 Linux 分片，原因仍待隔离。远端不重跑。
