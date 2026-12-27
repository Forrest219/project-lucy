# REQ-0331 审计月窗基线探针记录

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0331 审计月窗基线探针记录 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-27 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | `feat/req0327-v05-integrate` @ `539ed903b`、`req0314-turns-probe.mjs`、REQ-0327 write-paths 报告 |
| 适用范围 | REQ-0331 S3 基线取证；不构成 UAT 通过或修复验收 |
| 输出位置 | `docs/qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-27-site-scale/report.md` |

## 环境与代码基线

- 宿主：Darwin arm64，Node `v24.13.1`，12 逻辑核、24 GiB 内存
- 代码：`feat/req0327-v05-integrate` @ `539ed903b`（基于 `main` `b352f3be7`，审计读取链仅包含 `REQ-0174` `7e1d6c239` 的恢复票据改动）
- 运行负载：单请求 `load1=3.85`，双请求 `load1=4.40`；事件循环最大延迟 1–2 ms
- 说明：本轮为宿主直跑探针，不是隔离 Docker `scale` 实栈，也未执行 `UAT-0331-R0`、`process-continuity-gate` 或三探针同窗采样

## 执行命令与结果

均从 `webui/` 目录执行。

### 1. `--site-scale --profile-sql --day --month`

```text
node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --site-scale --profile-sql --day --month
```

- 探针退出码：0（[probe.log](probe.log)）
- 合成规模：470641 calls / 454959 inferred / 820698 events（[原始日志](probe.log)）
- 月窗（`hours=720`，trace/all）：冷读 HTTP 200，`433 ms`，`total=413246`，`rows=50`，`valid=true`；暖读 HTTP 200，`275 ms`，`total=413246`，`rows=50`，`valid=true`
- 短窗与日窗：全部 HTTP 200 且精确匹配预期；无 `AUDIT_TRACE_READ_TIMEOUT`、无 503

### 2. `--site-scale --profile-sql --day --month --pair`

```text
node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --site-scale --profile-sql --day --month --pair
```

- 探针退出码：0（[probe-pair.log](probe-pair.log)）
- 月窗单发：冷读 543 ms、暖读 355 ms，HTTP 200，`total=413246`
- 月窗并发 2：冷读 `476 / 787 ms`、暖读 `326 / 634 ms`，均 HTTP 200，`total=413246`，`valid=true`
- 并发前后许可计数 `running=0, waiting=0`，无 `AUDIT_TRACE_READ_TIMEOUT`、无许可泄漏

### 3. `--daily-month`（lean 四方阵）

```text
node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --daily-month
```

- 探针退出码：0（[lean-daily-month.log](lean-daily-month.log)）
- trace/legacy × interactive/all 四组冷/暖月窗全部 HTTP 200、`total=20884`、`valid=true`；冷读 103–192 ms、暖读 5–34 ms
- 首页/次页键与 offset `50`、`20884` 校验全部一致

### 4. `--inject-event-lag` 负控（lean）

```text
node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs --inject-event-lag
```

- 探针退出码：0（[lean-inject-event-lag.log](lean-inject-event-lag.log)）
- `injectedWaits=1`，冷读 HTTP 200、`439 ms`；暖读 HTTP 200、`13 ms`
- **未复现** `AUDIT_TRACE_READ_TIMEOUT`：当前 `main` 的审计读取对 lean 短窗只执行 1 批 `security_events` 读取，180 ms 注入不足以触及 8 秒 Worker 截止
- 该结果与 REQ-0327 write-paths 报告一致（“旧版”放大路径 40+ 批注入超时；“主干同条件两次成功”）

## 与 write-paths 失败证据的差异

- write-paths 报告的 `main` 月窗失败（冷读 7953 ms 成功、暖读 8053 ms `AUDIT_TRACE_READ_TIMEOUT`）发生在 `load1=13.96 / 13.61`、`otherCpuPct=94/88`、`rssMiB≈109–117` 的争用窗口，Worker 只消耗约 1.0–1.5 s CPU，时间主要耗在等待
- 本轮在 `load1≈4` 的空闲宿主上，同规模月窗冷/暖读均为数百毫秒，未复现 8 秒超时
- 因此不能据此宣称 REQ-0331 已修复，也不满足 `SC-01`–`SC-04` 的隔离 Docker `scale` 验收条件；本轮仅记录基线可比性

## 结论与边界

- 当前 `main` 审计读取在低争用宿主上未见月窗 8 秒超时；write-paths 失败需在隔离 Docker `scale`（**2C/4Gi**，仓库统一 UAT 门禁档）或经批准的资源争用档位复现确认
- `--inject-event-lag` 负控在 `main` 上已不再超时，若 `SC-03` 继续要求“负控必须返回 `AUDIT_TRACE_READ_TIMEOUT`”，需调整夹具使当前 `main` 的负控实际超过 8 秒（不能放宽预算或伪造失败）
- REQ-0331 保持 `S3 / UAT NOT RUN`，未修改审计代码

## 文件摘要（SHA-256）

```text
6272fcc6b3df465bd0c0597a434d2cbdbc6d7fea29d705dba5280ec79efd444a  probe.log
8778ec415d2a00f516636f72773a597bdcf3a56d22f5eb5d55fda8f1c617af48  probe-pair.log
837654a4b157c319e81be16a7ca2ab5c985d6c63a9bb9b3af69da2206e77d284  lean-inject-event-lag.log
2b161d1c477229bb78474ce1f8a59bae8a7aa093de52f2b8d9eaffc8320fcfc9  lean-daily-month.log
```
