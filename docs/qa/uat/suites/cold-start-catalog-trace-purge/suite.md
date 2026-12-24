# UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE — 大目录冷启动、独立 `lucy_catalog` 长尾与追踪分片清理

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE` |
| 文档版本 | **v0.4**（2026-12-12 对齐现行 Spec v1.0 与 v0.43.0 配套跟踪） |
| 总账／需求 | **REQ-0133**（P0；冷编译／`lucy_catalog`／追踪分片清理三处长尾；**Phase A/B/C 独立出口**） |
| 关联 Spec | [Spec v1.0](../../../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md)（SC-01–SC-05，原合同不变） |
| 授权与状态 | 开发台保留 **S5.func**；既有[首轮跑次](runs/2026-11-30-kscc-cscp-first.md) **PASS WITH FINDINGS**。S5 证据缺口＝Phase A 快照命中、Phase C 慢盘实时清理、管理员诊断 HTTP 端点；既有登记不构成全合同已通过。v0.43.0 容量门禁已有代码修复，G-043-CSCP-C 仍为 **NOT RUN**；正式慢盘用例缺合同夹具时记 `BLOCKED` |
| 当前目标 | `v0.43.0` 配套修复／补证，见 [范围单](../../../../releases/v0.43.0-scope.md)；不重开全部 Phase、不扩大既有开发授权 |
| 必做环境 | 本机隔离 Docker（**强制 `target-3m` + ≥550,000 追踪行 + blkio 慢盘 + `CPU ≤ 2 核 / RAM ≤ 4Gi`**）＋Public MCP 对照（问询热路径时延归 `UAT-MIP`）＋`scripts/uat/stability-sentinel.mjs --mode=gate` |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## v0.43.0 修复／补证跟踪（2026-12-25 对账）

- **原缺陷**。[2026-12-12 审计](../../../../reviews/2026-12-12-trace-spec-worktree-audit.md)以 40,960 B 的 SQLite、5 条新 trace、`maxBytes=1` 复现 `noop / hasMore=false`，5 行全留。
- **代码修复**。[`08d9ec20`](https://github.com/Forrest219/project-lucy/commit/08d9ec2063341aa64905bbf0918a0f8978319a57)调整[容量读取顺序](../../../../../webui/server/trace/evidence.ts#L1305)，在创建候选迭代器前采集容量，读取失败保留未知值。
- **本地回归**。2026-12-25 在 `09b9d225` 上运行 [trace-evidence.test.ts](../../../../../webui/server/__tests__/trace-evidence.test.ts#L808) 通过。仅字节超限时命中并清理 5 条 trace，原因为 `max_bytes`，义务数据对照保留。正式门禁仍需在同一候选上留存以下证据。
- 字节门禁回归可使用最低充分的小夹具；本版必须执行 `CSCP-BYTES`、`CSCP-EVICT` 及原 CSCP-03／04／05。CSCP-01 本版只复核已有快照证据与缺口留痕，不自动重开全部 Phase A，也不把未验项销项；窄回归不能代替正式慢盘用例。
- 核对维护 Worker、Proxy lazy purge 与统一 retention 三条路径的提前淘汰区间／条数是否可追溯；回链 [REQ-0219](../../../../specs/lucy-20261209-lucy-io-full-record-spec.md) D12 与 [REQ-0220](../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) D9，不另定义日志或保留规则。
- 首轮历史结果与 findings 保持原样；本次仅核对代码和运行单测，Phase A/C 的正式缺口仍保留。

### 本版 gate 与完整套件分列

`G-043-CSCP-C`＝同一候选的 `CSCP-BYTES`＋`CSCP-EVICT`＋CSCP-03／04／05。前两项为 [Spec](../../../../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md#本版开发与验收关口) 下的具名局部断言组，不新增产品 SC。通过前，REQ-0219 清理／淘汰披露与 REQ-0220 完整性相关 UAT 记前置 `BLOCKED`；其它不依赖用例可先执行。gate 通过不等于完整套件 PASS，不修改历史阶段或 findings。

- `CSCP-BYTES` 用 lean 小库验只超字节、未超限、全保护／无可回收量三臂；容量读错不得当 0，有可回收量不得 `noop`，仍超限须 `hasMore=true`；整库／空闲页体积不能成为误删365天义务记录的理由。
- `CSCP-EVICT` 独立触发维护 Worker、Proxy lazy purge、统一 retention，逐臂核删除差集与维护日志，重跑无删除不重复记账；三臂均验保护／未到期义务记录零误删。
- 完整套件仍按原 Phase A/B/C 分列；本版只复核SC-01时如实记未验子项，不用本版gate结果补写原SC-01／02或整套PASS。超授权新修复／合同偏离保持相关gate `BLOCKED`，不因迁车自动扩权。

## 必做用例（按 Phase 记账）

| ID | Phase／SC | 要点 |
|---|---|---|
| `UAT-CSCP-R0` | 环境门禁 | 隔离栈 healthy、`target-3m` 水位 + ≥550k 追踪行（含保护行）+ 慢盘限速 + `2C/4Gi`；无 `--profile target-3m` 时手核，缺任一项＝`BLOCKED` |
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
