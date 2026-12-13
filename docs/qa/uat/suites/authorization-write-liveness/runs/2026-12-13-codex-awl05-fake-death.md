# 2026-12-13 AWL-05 真假死臂（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-05 父监管假死检测＋KILL＋替换 PASS；限额／冷却／编译阈值未测** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi** |
| 驱动 | [`inbox/uat-0143-0202-20261213/awl05-fake-death.mjs`](../../../../../../inbox/uat-0143-0202-20261213/awl05-fake-death.mjs) |
| 原始证据 | [`inbox/uat-0143-0202-20261213/awl05/report.json`](../../../../../../inbox/uat-0143-0202-20261213/awl05/report.json) |

## 结论

**PASS WITH GAP**：对 `lucy-control-plane`（PID 740）发 `SIGSTOP` 后，父监管在 **10,000ms** 检测到无退出并执行 `KILL`，重启为新 PID **1099**；恢复后 `/health` **200**；健康 KTX 身份保持（`ktx-daemon` PID **230** 未变）。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 父监管独立检测 | `KILL lucy-control-plane pid=740 after 10000ms without exit` | PASS |
| TERM／KILL | `KILL`（SIGKILL） | PASS |
| 旧进程退出 | PID 740 退出 | PASS |
| 新进程就绪 | PID 1099，`/health=200` | PASS |
| 健康 KTX 身份 | `ktx-daemon` PID **230** 未变 | PASS |
| 替换耗时 | 33,259ms（检测 10s＋重启就绪） | 记录 |
| 替换后探针 | 就绪后 200 | PASS |

## GAP

- 「重复故障耗尽限额后冷却窗口内无新增尝试」未测。
- 「计数跨 WebUI 更替持久」未测。
- 「正常规模写不引起替换或上游重载」未测。
- 「编译阈值诊断覆盖少于 8 个用户」未测。
- AWL-10 的「健康 200 但业务停滞」臂未测。
