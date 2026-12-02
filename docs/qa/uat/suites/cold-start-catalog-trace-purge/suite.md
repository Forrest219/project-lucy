# UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE — 大目录冷启动、独立 `lucy_catalog` 长尾与追踪分片清理

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE` |
| 文档版本 | **v0.3**（2026-11-30 对齐 Spec v0.3-draft） |
| 总账／需求 | **REQ-0133**（P0；冷编译／`lucy_catalog`／追踪分片清理三处长尾；**Phase A/B/C 独立出口**） |
| 关联 Spec | [Spec v0.3-draft](../../../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md)（SC-01–SC-05） |
| 授权与状态 | Spec 处于 `S1｜v0.3-draft`（未获开发授权）；INDEX＝**NOT RUN**。开发未落地、或缺 `target-3m`／55 万追踪行／慢盘断言（`REQ-0138`）时跑次记 `BLOCKED`，不得记 PASS；禁止用 Phase A 改善冒充 B／C 已交付 |
| 必做环境 | 本机隔离 Docker（**强制 `target-3m` + ≥550,000 追踪行 + blkio 慢盘 + `CPU ≤ 2 核 / RAM ≤ 2Gi`**）＋Public MCP 对照（问询热路径时延归 `UAT-MIP`）＋`scripts/uat/stability-sentinel.mjs --mode=gate` |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做用例（按 Phase 记账）

| ID | Phase／SC | 要点 |
|---|---|---|
| `UAT-CSCP-R0` | 环境门禁 | 隔离栈 healthy、`target-3m` 水位 + ≥550k 追踪行（含保护行）+ 慢盘限速 + `2C/2Gi`；无 `--profile target-3m` 时手核，缺任一项＝`BLOCKED` |
| `UAT-CSCP-01` | **A**／SC-01 | 命中快照暖重启 `displayReady ≤ 10s`；未命中时冻结前 **20%（100）** 活跃 Agent 预热口径下冷启动较改前 ≥**40%** 改善并同记全量收敛耗时；损坏快照 fail-closed；MCP 首请求单飞有界等待、超时可重试、**禁止空权限放行**；半热态可观测 |
| `UAT-CSCP-02` | **B**／SC-02 | 独立 `lucy_catalog` A/B：L1 共享表富化不清于 `access.yaml`；L2 有界 LRU 按权限代次；返回等价、撤权零越权；暖态 P95 **工程目标** ≤2s（D13 前不作 P1-78 正式门禁） |
| `UAT-CSCP-03` | **C**／SC-03 | 慢盘 55 万行分片清理：readyz 100% 200、`eventLoop.p99Ms ≤ 250ms`、`maxMs ≤ 1000ms` |
| `UAT-CSCP-04` | **C**／SC-04 | `reviewer_override`／`promoted`／受保护 ID **0 误删**；中断后幂等续跑；`PRAGMA integrity_check = ok` |
| `UAT-CSCP-05` | **C**／SC-05 | 管理员鉴权诊断端点暴露指标；无 Token／凭据／客户明细泄露；核查 `auto_vacuum=INCREMENTAL`（若 Spec 要求） |

## 边界

- 禁止捆绑宣称整条 REQ-0133 S5；Phase 未落地的用例记 `BLOCKED`／`NOT RUN`，不得用其它 Phase 冒充。
- 不修改 P1-78 现行冻结预算；`lucy_catalog` 正式预算须实测后另走 P1-78 D13。
- 禁止在未预置 ≥550,000 追踪行或未开慢盘限速下主张 CSCP-03／04 PASS。
- `catalogEpoch` × `permissionGeneration` 语义唯一引用 [REQ-0132 §2.4](../../../../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md)；本套件不另起第三套代次。
- 审计日志 Worker 异步写队列与 365 天冷归档归 `REQ-0136`，不在本套件出口。
