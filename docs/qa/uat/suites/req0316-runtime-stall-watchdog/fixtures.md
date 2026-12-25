# 夹具与环境档位：`UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG`

## 环境档位与复用策略

- **最低充分档位**：遵循 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，采用隔离 Docker **`lean`**（显式项目名，2C/2Gi 资源限额，模拟现场 `cgroup` CPU 节流条件），严禁无故抬档至 `target-10k`。
- **复用策略**：复用隔离卷或小批量自建 50,000 条 `trace_evidence`（`auto_vacuum=0`）与 500 条行级策略夹具；`UAT-0316-02`（熔断退出负控）使用独立可丢弃隔离栈执行，结束后 `docker compose -p <project> down`（保留业务 named volume）。

## 工具与门禁依赖

- `REQ-0317` 共享库：`scripts/uat/lib/process-continuity-gate.mjs` 与 `scripts/uat/stability-sentinel.mjs --mode=gate`。
- 静态防回潮门禁：`npm run lint:uat-anti-greenwash`（本套件全部新增脚本零基线豁免）。
- 纯 MCP 局部对照：`mip local`（不触发独立 `UAT-MIP`）。
