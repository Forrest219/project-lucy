# 夹具与环境档位：`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`

## 环境档位与复用策略

- **最低充分档位**：遵循 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，采用隔离 Docker **`lean`**（显式项目名，2C/4Gi 资源限额，对齐仓库 UAT 门禁档），严禁无故抬档至 `target-10k`。
- **复用策略**：复用隔离卷或小批量自建 50,000 条 `trace_evidence`（`auto_vacuum=0`）与 500 条行级策略夹具；`UAT-0316-02`（熔断退出负控）使用独立可丢弃隔离栈执行，结束后 `docker compose -p <project> down`（保留业务 named volume）。

## 工具与门禁依赖

- `REQ-0317` 共享库：`scripts/uat/lib/process-continuity-gate.mjs` 与 `scripts/uat/stability-sentinel.mjs --mode=gate`。
- 静态防回潮门禁：`npm run lint:uat-anti-greenwash`（本套件全部新增脚本零基线豁免）。
- 纯 MCP 局部对照：`mip local`（不触发独立 `UAT-MIP`）。

## S4 实测校准补注（2026-12-26）

- **初始化前置**：全新 `docker-compose.sqlite-demo.yml` 卷不含 `sqlite-demo` 连接、Manifest、Enabled Tables、语义 overlay 与发布代次；跑 `UAT-0316-04/06/07` 前须先按 `scripts/smoke/p0-sqlite-demo-smoke.mjs` 的管理 API 流程初始化，或直接复用已初始化／scale 卷。
- **`LUCY_OPS_STEP_UAT=1`**：基础 compose 不注入；`UAT-0316-05` 依赖 `/api/admin/ops-step-uat/diagnostic`，须经 override（同 `deploy/compose/docker-compose.demo.uat-inject.override.yml` 做法）显式注入。
- **档位与复用**：Day-0 用 lean 2C/4Gi 栈；`UAT-0316-04` 优先复用已达标 scale named volume（先 `check` 再决定是否 `ensure`，仅资源限额 FAIL 不得重灌数据）。
- **收尾**：`down` 不带 `-v`；`UAT-0316-04/07` 造的 `uat0316_*` 角色须在同一会话清理，残留须在报告登记。

## 2026-12-27 复验要求

- 独立合成存量卷首次启动前准备模式 0 且达到 512 MiB 的 audit.sqlite，关闭主动维护迁移。启动后再次读取实际模式，记录告警时窗、批次与清理前后水位。模式 2 对照单列。
- SC-04 仅采本轮 500 策略编译的真实诊断，独立预览与模拟证明只作单测。独占托管证明缺失时保持严格路径，缓存项 BLOCKED。SC-02 核对完整的替换序列和熔断次数，初始启动不算替换。
