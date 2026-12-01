# P1-75 X6 就绪清单（准备项预检；非跑次结论）

| 元数据 | 内容 |
|---|---|
| 文档名称 | P1-75 X6 就绪清单（宿主隔离／09-F 改前臂材料／负载判别力预检） |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI） |
| 委托人 | xingchen |
| 基于材料 | 计划 [`lucy-20261201-s3-parallel-closure-multi-agent-plan.md`](../../plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md) v1.1 W1-B；[`09f-prechange-arm-rerun.md`](09f-prechange-arm-rerun.md)；[`cases.md`](cases.md)；宿主 docker 实测（2026-12-01 10:40–10:50 Asia/Shanghai） |
| 适用范围 | Wave 2 W2-B（X6 全矩阵混压 UAT）开跑前置就绪判定；**本清单是准备项核对，不构成任何跑次结论或 UAT PASS** |
| 输出位置 | `docs/qa/uat/suites/interactive-read-resilience/x6-readiness-precheck-2026-12-01.md` |

**总判定：X6 尚未就绪。** 三项预检 1 项不满足、1 项有重大新发现、1 项不满足。逐项见下。

## 1. 宿主隔离预检 — 不满足

实测时间：2026-12-01 10:40–10:45（Asia/Shanghai）。

| 检查项 | 结果 | 事实 |
|---|---|---|
| 单重栈约束（计划风险表：同一时刻至多一个重栈） | **不满足** | 8 个 lucy 相关容器／5 个 compose 栈在跑：`compose-lucy-1`（demo）、`lucy-rsr-incident-*`、`lucy-rsr-uat-*`、`lucy-mip-uat-lucy-1`、`lucy-uat-p18182`；load average 6.28／6.92／7.12 |
| 异常重负载栈 | **存在** | `lucy-rsr-incident-lucy-1` RestartCount=1836、Up Less than a second（重启循环）；Docker VM 进程占宿主 CPU ≈246%，另有多 node／kscc 进程并发 |
| 自有隔离栈候选（`lucy-uat-p18182`，2C／2Gi 硬限已设） | 部分满足 | HostConfig.Memory=2GiB／NanoCpus=2 核 PASS；但数据非 target-3m（见 §3），且镜像引用悬空（见 §2） |

结论：**X6 开跑前须错峰**——归因或暂停 incident 重启循环栈，其余重栈（rsr-uat／mip-uat）与 W2-A 排预约错峰，宿主 load 回落后再起 X6 栈。

## 2. 09-F 改前臂材料就绪检查 — 有重大新发现；按 [`09f-prechange-arm-rerun.md`](09f-prechange-arm-rerun.md) 四条 BLOCKED 条件逐条核对

**新发现（推翻 09f 文档 §1 的前提之一）**：09f 文档写「原始 inbox 账本**缺失**（`inbox/p175-pressure-f5e4b14d/` 不在仓库）」；实测该目录**存在**，共 75 项，`SHA256SUMS` 21 项全部校验 OK（含 `t1-summary.json`、`t2-summary.json`、`diagnostic/v1-summary.json`、`stat-bench/summary.json` 等）。抽查 `t2-environment.json` 证实为改前原件口径：`gitSha=f5e4b14dd2bdaa5fdd381bc519d4b71b1af61a81`、`gitDirty=false`、`lucyVersion=0.30.0`、KTX 0.16.0、runId `p175-bddb1875`。`diagnostic/rounds.jsonl` 等含 A 类原因码（metadata_overdue×7、build_wait_timeout×29、digest_overdue×3），即历史改前臂**确实复现过 A 类 503**。

含义：09-F 改前臂的「负载判别力」有原件佐证，但**不改变 09f 文档的效力结论**——改前臂仍须按 §3/§4 用现证跑次重跑（旧账本不能代替 096-uat 现证）；建议 R1 门禁裁定 09f 文档 §1「缺失」表述更正为「曾缺失、2026-12-01 实测已恢复且校验通过」。

| # | 09f BLOCKED 条件 | 现状 | 结论 |
|---|---|---|---|
| 1 | 重建或拉取改前镜像（digest `sha256:e748fe2f…de018` 核对） | 本机 `docker images` 无 `e748fe2f`；`git cat-file` 确认 commit `f5e4b14d` 在仓库可检出 | **未满足，可解**：须按原 SHA 重建并核对 digest（KTX 0.16.0 锁定；镜像源不可用则注明等价重建） |
| 2 | 规模预检通过（与正式 09 同档 target-3m） | `compose-lucy-1` 数据全 PASS 但容器无硬限（2 项 FAIL）；`lucy-uat-p18182` 有限制但数据 10 项 FAIL；两栈均不满足「数据＋硬限＋隔离」三条件合一 | **未满足，可解**：在自有隔离栈完成 target-3m seed 后复检 |
| 3 | 产出可引用 `inbox/` 账本（建议 `inbox/p175-pressure-f5e4b14d-rerun-<YYYYMMDD>/`）＋ `runs/` 跑次页 | 未执行 | 未满足（W2-B 执行） |
| 4 | 改前臂须复现 A 类 503，否则整窗 BLOCKED | 未执行（历史原件 `diagnostic/rounds.jsonl` 有 A 类码，佐证判别力预期成立，但不代替现证） | 未满足（W2-B 执行；预期可复现，依据见上） |

## 3. 负载判别力预检 — target-3m 数据可用，但「数据＋容器硬限」两栈割裂

`node scripts/uat/check-uat-scale-baseline.mjs --profile target-3m`（2026-12-01 实测）：

| 栈 | 数据面 | 容器硬限 | 判定 |
|---|---|---|---|
| `compose-lucy-1`（默认） | 全 PASS：Agent 503、角色 205、凭据 1505、启用表 3225、RLS 表 200、宽 Role 2800（uat_role_wide_3k）、catalog_bound/small Role 齐、Wiki 501、Skill 127、审计 1,085,337 行、追踪 550,466 行、连接 12／Schema 41 | **FAIL 2 项**（HostConfig.Memory=0／NanoCpus=0，未加 customer-stability 覆盖） | 数据达标、无硬限 |
| `lucy-uat-p18182`（2C／2Gi） | **FAIL 10 项**：连接 2、Schema 少、启用表 15、RLS 0、uat_role_wide_3k／catalog_bound／small Role 缺失、Wiki 301、Skill 107、追踪行 8864 | PASS（Memory=2GiB、NanoCpus=2 核） | 有限制、数据不足 |

结论：X6 所需的「target-3m 负载＋2C／2GiB 硬限＋宿主隔离」目前**无一栈同时满足**。W2-B 开跑前须在自有隔离栈执行 `uat:scale-baseline:ensure:target-3m` 级 seed，再复跑预检至全绿。

另登记：wave2 09-A/09-B 声称的证据包目录（`inbox/uat-096-wave2-09a-2026-11-30/`、`…-09b-…`）不在仓库；既有 PASS 跑次的候选（2c51b0dd）相对当前 HEAD（f357ebc5，dirty）已漂移。X6 前若沿用既有 09-A/09-B 证据，须先由 R1 门禁裁定证据效力（回补账本或重跑）。

## 4. 缺失项清单（X6 unblock 路径）

1. 错峰：incident 重启循环归因/暂停；与 W2-A（mip-uat）预约不同窗；宿主 load 回落。
2. 自有隔离栈：重建镜像（现引用悬空）→ seed target-3m → 规模预检全绿 → 2C／2Gi 硬限生效确认。
3. 09-F 改前臂：检出 `f5e4b14d` 重建镜像并核对 digest → 按 09f §4 命令重跑 → 复现 A 类 503 → 产出 `inbox/p175-pressure-f5e4b14d-rerun-<YYYYMMDD>/` ＋ `runs/` 跑次页。
4. R1 门禁裁定两件证据效力事项：wave2 证据包缺失如何处置；09f 文档「inbox 缺失」表述更正。

## 5. 效力边界

本清单为 W1-B 的准备项核对产出：≠ X6 已跑；≠ 负载判别力现证；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。
