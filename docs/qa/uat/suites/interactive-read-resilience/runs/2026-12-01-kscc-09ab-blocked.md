# 09-A／09-B 实测 — BLOCKED（宿主隔离与自有栈未就绪）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 09-A／09-B 实测（W1-B）— BLOCKED 登记 |
| 文档类型 | Test Report（BLOCKED 登记；≠ PASS 结论） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI） |
| 委托人 | xingchen |
| 基于材料 | 计划 [`lucy-20261201-s3-parallel-closure-multi-agent-plan.md`](../../../plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md) v1.1 W1-B；宿主隔离预检（见 [X6 就绪清单](../x6-readiness-precheck-2026-12-01.md)）；既有 wave2 跑次 |
| 适用范围 | UAT-READ-RES-09 窗口 09-A（无压冷读）／09-B（局部故障）本轮实测执行判定 |
| 输出位置 | `docs/qa/uat/suites/interactive-read-resilience/runs/2026-12-01-kscc-09ab-blocked.md` |

## 1. 判定

**BLOCKED — 本轮未开跑。**

任务口径：P1-75 自有隔离 Docker（2C／2GiB、target-3m 负载口径），跑次前先做宿主隔离检查。宿主隔离预检结论为**不满足**（详见 [X6 就绪清单](../x6-readiness-precheck-2026-12-01.md)），按计划风险表「同一时刻至多一个重栈在跑」的约束，本轮不开跑，不降级替代，如实登记。

## 2. 阻塞事实（2026-12-01 10:40–10:45 Asia/Shanghai 实测）

| # | 事实 | 证据 |
|---|---|---|
| 1 | 宿主 8 个 lucy 相关容器／5 个 compose 栈同时运行；load average 6.28／6.92／7.12 | `docker ps`、`uptime`（2026-12-01 10:44） |
| 2 | `lucy-rsr-incident-lucy-1` 处于重启循环：RestartCount=1836，Up Less than a second | `docker inspect`；该栈属 W1-E RSR 轨触碰面，本席不动 |
| 3 | Docker Desktop VM 进程占宿主 CPU 约 246%，另有 node／kscc 等多进程并发 | `ps -Ao pcpu,comm -r` |
| 4 | 自有隔离栈候选 `lucy-uat-p18182` 虽已设 2C／2Gi 硬限，但数据**非** target-3m（规模预检 10 项 FAIL：连接／Schema／启用表／RLS 表／宽 Role／catalog_bound／小 Role／Wiki／Skill／追踪行） | `UAT_LUCY_CONTAINER=lucy-uat-p18182 node scripts/uat/check-uat-scale-baseline.mjs --profile target-3m` |
| 5 | `lucy-uat-p18182` 与 `lucy-mip-uat-lucy-1` 引用的镜像 id（`a02367035c1a`／`a969d873fe52`）在 `docker images` 中不可见；`docker image inspect` 报 No such image——容器重建即失败 | `docker image inspect` |

重开跑次须先：停／错峰其余重栈（含 incident 重启循环归因）→ 为自有隔离栈 seed target-3m 数据（seeding 本身是重负载操作，须在宿主空闲窗做）→ 重建隔离栈镜像（当前引用悬空）→ 复跑规模预检全绿。

## 3. 既有 wave2 跑次与本轮验收口径的差距（登记，不推翻历史效力）

既有 [`2026-11-30-cursor-wave2-09a.md`](2026-11-30-cursor-wave2-09a.md)（09-A PASS：86×5=430、A 类 503=0、stale/pending=0、primaryReady 最慢≈6.05s）与 [`2026-11-30-cursor-wave2-09b.md`](2026-11-30-cursor-wave2-09b.md)（09-B PASS：86×3=258、真实进程内 Promise 扣留）仍是套件登记的有效跑次；但对照本轮 W1-B 验收口径存在三项差距：

1. **环境非自有隔离栈**：wave2 跑在共享 `compose-lucy-1` demo 上，容器无 2C／2GiB Docker 硬限（HostConfig.Memory=0／NanoCpus=0），仅数据为 target-3m。
2. **候选漂移**：wave2 候选 `gitSha≈2c51b0dd`；当前 HEAD 已是 `f357ebc5`（REQ-0145／0141 并行轨已落代码，dirty 工作树）。09-A／09-B 判定的是 X3／X4 展示快照行为，候选漂移意味着既有 PASS 不能直接结转为本轮收口证据。
3. **证据包缺失**：wave2 跑次声称的证据目录 `inbox/uat-096-wave2-09a-2026-11-30/`、`inbox/uat-096-wave2-09b-2026-11-30/` 不在仓库（`ls inbox/` 验证）；跑次页正文数字无账本可回查。

## 4. 缺失项清单（解除 BLOCKED 的条件）

| # | 缺失项 | 责任归属建议 |
|---|---|---|
| 1 | 宿主隔离窗：至多一个重栈；incident 栈重启循环（RestartCount=1836）归因或暂停 | W1-E 轨／运维 |
| 2 | 自有隔离栈镜像重建（当前引用悬空）＋ 2C／2Gi 硬限确认 | W2-B 开跑前 |
| 3 | 自有隔离栈 target-3m seed（p18182 现状 10 项 FAIL）＋ 规模预检全绿 | W2-B 开跑前 |
| 4 | wave2 证据包回补（找回或重导出 `inbox/uat-096-wave2-*`），或在重跑后以新账本覆盖 | R1 review 门禁裁决 |

## 5. 不可主张

- 不等于 09-A／09-B 失败；既有 wave2 PASS 未被推翻，但**不能结转**为本轮「自有隔离 Docker」口径的实测。
- 不等于 X6／SC-09 可开跑；X6 前置见 X6 就绪清单。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。
