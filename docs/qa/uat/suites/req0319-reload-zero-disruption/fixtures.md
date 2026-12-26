# 夹具与环境档位：`UAT-SUITE-REQ0319-RELOAD-ZERO-DISRUPTION`

## 环境档位与复用策略

- **最低充分档位**：遵循 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，Day-0 采用隔离 Docker **`lean`**（显式项目名，已合入 `REQ-0316`），配置 2 个管理员账号（`local-admin`、`lucy_admin`）与 50 路并发 MCP 客户端；严禁无故抬档至 `target-10k`。
- **复用策略**：复用 `lean` named volume，测试后清理临时策略/表配置；`UAT-0319-02`（`SIGTERM` 排空）与 `UAT-0319-04`/`05`（重启）使用独立可丢弃隔离栈，结束后 `docker compose -p <project> down`（保留业务 named volume）。

## 工具与门禁依赖

- `REQ-0317` 共享库：`scripts/uat/lib/process-continuity-gate.mjs`、`scripts/uat/stability-sentinel.mjs --mode=gate` 与 `npm run lint:uat-anti-greenwash`（新增脚本零基线豁免）。
- 关联性能基线：`mip linked`（执行受影响场景 [UAT-MIP](../mcp-inquiry-performance/suite.md)）。
