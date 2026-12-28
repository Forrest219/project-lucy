# PR #285 复验停止记录与审计测试排查

2026-12-28 · [REQ-0334 工程验收](2026-12-28-req0334-engineering-acceptance.md) · [PR #285](https://github.com/Forrest219/project-lucy/pull/285) · [日常 CI 停止条件](../governance/DEVELOPMENT.md#daily-ci-review)

**后续处理（2026-12-28）**　以下是 #855 时的历史记录。委托人明确恢复验证后，[REQ-0335](2026-12-28-req0335-independent-review.md) 已独立修复并通过 [#858](https://github.com/Forrest219/project-lucy/actions/runs/52233122767)，[REQ-0334](2026-12-28-req0334-engineering-acceptance.md) 已完成工程收口。

## 两轮差异

两次均为 pull_request，base 均为 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`，各自 attempt 1，full 档各 20 个作业。每轮 17 成功，1 个直接失败，另有 spec-and-webui 和 ci-required 两个汇总失败。不可拼接两轮成功作业为最终回执。

| 轮次 | 分支提交及拟合并提交 | 唯一直接失败与对照 |
|---|---|---|
| [首轮 #854](https://github.com/Forrest219/project-lucy/actions/runs/52225896843) | `01d57acd5cc74124b3b66da6a1951040f1987162` → `0571b2e0dc1c046b0e7b190dd16527d14957d99f` | spec-checks 在版本状态检查拒绝发布保留区。三分片成功，[分片 2](https://github.com/Forrest219/project-lucy/actions/runs/52225896843/job/161502358049) 330 文件、3,840 项通过，含本次出错文件 7 项 |
| [复验 #855](https://github.com/Forrest219/project-lucy/actions/runs/52227592763) | `b7d6d9cb1853b0cdf468d034dada3fc4ca20e760` → `352fcd1808f734d8566ff550dcf9a682a4a457b7` | [spec-checks](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507779271) 成功。[分片 2](https://github.com/Forrest219/project-lucy/actions/runs/52227592763/job/161507779299) 329 文件通过、1 文件失败，3,839 项通过、1 项失败 |

## 已知事实与未确认事项

- 复验使用 Ubuntu、Node 22、webui 下 `npm test -- --shard=2/3`。失败用例为 [audit-actor-propagation.test.ts](../../webui/server/__tests__/audit-actor-propagation.test.ts#L121) 的 T08-1，bob 写入 Wiki 与语义配置的操作者归属用例。日志给出 `ENOTEMPTY: directory not empty, rmdir '/tmp/lucy-session-kIjqfL'`。日志没有给出审计字段断言错误或残留文件名。
- 用例在 afterEach 等待服务停止，重置审计库并恢复环境，最后执行 [fx.restore()](../../webui/server/__tests__/webui-auth-fixture.ts#L103)。夹具关闭安全存储、还原环境和缓存后递归删除临时根。错误指向目录移除环节，未识别残留文件或最后写入者。现有证据不足以归因为后台写入、产品缺陷或 CI 环境波动。
- 首验与复验的 webui 目录无差异。相对主干，本次未改 webui/server、对应测试及 WebUI 依赖清单。2026-12-28 13:08 本地在复验提交执行 `npm --prefix webui test -- server/__tests__/audit-actor-propagation.test.ts`，macOS、Node 24.13.1、单 worker，7/7 通过，3.75 秒。未复现远端 Linux 整分片负载，不能代替复验。

## 处理边界

按停止条件保留失败，暂停推送、重跑与合并。建议独立由测试夹具维护人按相同 Linux 分片采集脱敏的残留文件类型、关闭顺序、最后一次写入时点，核查服务与审计任务是否在删除前全部结束。确认原因及修复范围后再决定恢复集成的方式。不得吞掉清理异常、跳过 bob 断言或放宽全局门禁。此次不改审计、会话或夹具代码。
