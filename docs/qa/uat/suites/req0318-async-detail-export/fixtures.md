# 夹具与环境档位：`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`

## 环境档位与复用策略

- **最低充分档位**：遵循 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，采用隔离 Docker **`lean`**（显式项目名，2C/2Gi 资源限额，已合入 `REQ-0316` 与 `REQ-0319`），严禁无故抬档至 `target-10k`。
- **复用策略**：小批量自建 100,000 行明细测试表与 2 个独立业务令牌（`token-A`、`token-B`），结束后 `docker compose -p <project> down`（保留业务 named volume）。

## 工具与门禁依赖

- `REQ-0317` 共享库：`scripts/uat/lib/process-continuity-gate.mjs`、`scripts/uat/stability-sentinel.mjs --mode=gate` 与 `npm run lint:uat-anti-greenwash`（新增脚本零基线豁免）。
- 关联性能基线：`mip linked`（执行受影响场景 [UAT-MIP](../mcp-inquiry-performance/suite.md)）。
