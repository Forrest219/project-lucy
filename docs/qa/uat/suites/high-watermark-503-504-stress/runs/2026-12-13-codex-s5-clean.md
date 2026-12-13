# 2026-12-13 干净候选 s5-clean 复验（Docker 重建 #3）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-01 功能 PASS＋伴随哨兵 FINDING（非整套 PASS，非发版证据）** |
| 授权 | 委托人 xingchen 2026-12-13 授权推进到 S5；Docker 重建预算共 3 次 |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | OrbStack；`lucy-w1a-scale`；`lucy-w1a-scale_lucy-demo-data`（`profile=target-3m`）；split＋WAL；2C／4Gi |
| 覆盖层 | `docker-compose.rss-waiver.yml`（`rss-pause-mib 928`／`rss-replace-mib 1024`）＋`docker-compose.w1-worker.yml`（`LUCY_WAL_ROLE_COMMIT_WORKER=1`） |
| 前序 | [2026-12-13 同栈串行 HWS／AWL](2026-12-13-codex-combined-hws-awl.md)、[913 MiB 豁免诊断](2026-12-13-codex-waiver-diagnostic.md) 保持原判定，不被本跑次覆盖 |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws01-w7/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws01-w7/report.json)、`sentinel-s5-clean*.jsonl`、`sentinel-s5-clean*-summary.json` |

## 结论

`HWS-01` 功能判据全部满足，记 **PASS**；伴随硬哨兵出现 **1 次单点 `eventLoop.maxMs=1055.916ms > 1000ms`**，按 Spec「无单次 `eventLoop.maxMs > 1000ms`」记 **FINDING**。整套高水位套件**不得**标 `PASS`（`HWS-02`／`03`、Tier 2／3、AWL 写矩阵未跑）。

## 进程树与写者隔离

```
lucy-control-plane (1918886)
└── node --import tsx /app/webui/server/runtime/wal-role-commit-worker.ts (1919238)
```

- worker 为唯一 writer；主进程使用只读连接 + `createWalAccessReadService` 处理 replay／lookup。
- `wal-worker.log` 记录 `boot → init → ready → submit start → submit done`。

## HWS-01 功能判据

| 判据 | 实测 | 判定 |
|---|---|---|
| 预览 `POST /api/admin/roles/preview-row-policy` | 200 | PASS |
| `PATCH /api/admin/roles/uat_role_wide_3k` | 200，保存后回读含 `t_03200`（2,801 表） | PASS |
| 写窗并发展示读 | 16/16 `200`，零 503、零 `DISPLAY_SNAPSHOT_BUSY` | PASS |
| 同窗真实 MCP `lucy_query` | 20/20 返回 `1000` 行 | PASS |
| 还原 | `t_03200` 已移除，角色回到 2,800 表（`reverted=true`） | PASS |
| 容器 | `OOMKilled=false`，无容器重启 | PASS |

## 伴随哨兵（保存后立刻 60s，`--mode=gate`）

| 指标 | 实测 | 阈值 | 判定 |
|---|---|---|---|
| `eventLoop.maxMs` | **1055.916** | < 1000 | **FAIL（单点）** |
| `eventLoop.p99Ms` | 224.788 | ≤ 250 | PASS |
| `httpErrors` | 0 | 0 | PASS |
| `restartSignals` | 0 | 0 | PASS |
| `selfHealTriggers` | 0 | 0 | PASS |
| `degradedTicks` | 0 | 0 | PASS |

- 尖峰在 tick 0–3（15:13:52–15:14:37）持续，tick 4（15:14:52）滚动窗口滚出后回落到 `224.788ms`。
- 15s 沉降后复跑 60s 哨兵：**PASS**，`event_loop_max=224.788ms`、`p99=30.048ms`、零错误、零替换。
- 判读：保存窗内存在一次约 1.06s 的同步长块（预览编译／展示快照尾部），可在 15s 内自恢复；未达成「零越线」硬门。

## 未跑

- `HWS-02`（需第二个宽角色夹具）、`HWS-03`、Tier 2（`4C/4Gi` vs `4C/8Gi`）、Tier 3（`target-10k`）、AWL-01–11 写矩阵：**NOT RUN**。

## 预算

- Docker 重建：**3 / 3 已用尽**（`fix-w1`、`fix-w2`、`s5-clean`）。后续只做数据夹具与测试执行，不再重建镜像。
- 回退开关：`LUCY_WAL_ROLE_COMMIT_WORKER=0` 可退回主进程提交路径。
