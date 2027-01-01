# PR #372 两项 CI 失败复盘与复验

2027-01-01，委托人授权 Claude Code 编码，Codex 监督、审查和提交。仅修复下述两项并更新 PR，不合并或发布。版本范围与阶段不变。

## 失败与依据

旧提交 `7da6256a4` 对 `bc5ccbadf`，Lucy CI full，Vitest 2/4。[首轮](https://github.com/Forrest219/project-lucy/actions/runs/53143203934/job/164565484675)角色创建最大延迟 169.97 ms。[失败项复验](https://github.com/Forrest219/project-lucy/actions/runs/53143203934/job/164569352263)仍为 71.35 ms，另有 Skill HTTP 200 后等 80 ms，审计表 0 行。汇总随分片失败。停止旧提交复跑，按专项授权同步 main 到 `b235c6e2e`。

- 角色写入。Linux 同步后未修复版本三轮峰值 6.92–9.65 ms，未重现远端峰值。审查确认 [analyzeAccessWriteNarrowing](../../webui/server/proxy/authorization-barrier.ts) 已通过异步分片扫描把角色受影响用户放入 scope，随后又同步全扫一次。逐项比对角色删除、共享配置、仅扩权、绑定和默认拒绝逻辑后删去重复扫描，保留原比较、摘要与授权规则。未证明它单独导致远端峰值。
- [角色回归](../../webui/server/__tests__/req0316-role-write-loop-delay.test.ts)沿用相邻配置审计用例的独立 Node 进程模式，隔离 Vitest 转换与堆。首次真实 POST，无预热，400 个角色、超过 128 KiB、HTTP 200、10 ms 心跳、setImmediate 加 20 ms 收尾、最大延迟 < 50 ms 均保留。加验尾段、落盘 401 个角色及授权，记录峰值窗口，不扣除 GC 或调度时间。
- [Skill 回归](../../webui/server/__tests__/skill-abtest-benchmark.test.ts)前一用例进入清理时仍有一笔写入，macOS、Linux 各三轮均观察到。远端有异步写入失败日志，无法确定空表的唯一原因。清理前排空，2 秒保护仅限清理。自 HTTP 响应起校验 RPC 正文、成功写入增量、无新增失败并读取真实 SQLite，读完须 ≤ 80 ms，保留原行数、工具、结果、授权原因和来源断言。

## 集中验证

- Linux Node 22、2C/4Gi、Vitest CI 单 worker，在临时副本分别于 POST 阶段、收尾和尾段采样前阻塞 90 ms，最大延迟 87.26、88.12、89.43 ms，均按原阈值失败。同轮 Skill 响应后延迟检查 100 ms，三次即使已成功写入也失败。
- 撤去注入后 REQ-0316、0389、0397、mcp-revocation-stream、audit-write-health、skill-abtest-benchmark 共 18 文件 106/106 通过，角色峰值 12.04 ms。另有撤权流用例清理临时目录后的异步审计告警，未扩大修改范围。macOS 两个目标文件 4/4 通过。
- 本地未模拟完整托管分片负载。远端以 PR 最终提交的新回执为准，不据此变更 UAT 或发布结论。
