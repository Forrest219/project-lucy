# UAT 测试夹具：`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`

## 0. 最低充分夹具档与复用策略

- **夹具档**：`lean`（水位定义与档位选型唯一引用 [`docs/qa/uat/scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，本套件不抬升至 `scale`/`target-10k`）。
- **复用策略**：**复用已有卷＋小批量自建**（复用本地 `lean` Docker named volume 底座，按需通过 Admin API 幂等创建下列 4 个测试角色与 5 个测试 Agent，会话结束执行 `docker compose down` 保留 named volume）。

## 1. 角色夹具

| 角色 ID | 表规模 | 绑定 Agent | 用途 |
| --- | --- | --- | --- |
| `role_mixed` | 6 张表（含 3 张 `scoped` 行策略表） | 1 个活跃 Agent（`agent_active_1`）+ 4 个停用 Agent（`agent_disabled_1`..`4`） | 验证 `RSDP-01`（`disabledSkippedCount === 4`）、`RSDP-03`、`RSDP-04`（含 >3 折叠展开） |
| `role_unrelated_wide` | 10 张无关表 | 仅绑定停用 Agent（`agent_disabled_1`，不绑定 `agent_active_1`） | 验证 `RSDP-01` 防幽灵影响表膨胀（预览 `role_mixed` 不拖入本角色表） |
| `role_all_disabled` | 4 张表（全 `scoped`） | 2 个停用 Agent（`agent_disabled_1`、`agent_disabled_2`） | 验证 `RSDP-02` 全停用角色放行 |
| `role_large` | 22 张表（模拟现场 `salesops_internet` 规模，目标收口至 13 张 `scoped`） | 11 个混合状态 Agent | 验证 `RSDP-07`、`RSDP-08`、`RSDP-09`、`RSDP-10` |

## 2. Agent 夹具

| Agent ID | 状态（`enabled`） | 绑定角色 | 用途 |
| --- | --- | --- | --- |
| `agent_active_1` | `true` | `role_mixed`, `role_large` | 活跃面预览与行策略正常/异常解析验证 |
| `agent_disabled_1` | `false` | `role_mixed`, `role_unrelated_wide`, `role_all_disabled`, `role_large` | 防幽灵表膨胀、预览跳过披露、纯 `{ enabled: true }` 重启复核（`RSDP-05`）、纯 MCP 运行态拦截（`RSDP-06`） |
| `agent_disabled_2..4` | `false` | `role_mixed`, `role_large` | 超过 3 个停用 Agent 时的 UI 折叠展开验证（`RSDP-04`） |

## 3. 环境变量与故障注入夹具

- `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS`：
  - 默认验证：`45000`（用于 `RSDP-08` 证明 >15s 准备不再自我超时）。
  - 超时验证：在独立测试容器或单用例中调低至可控阈值（配合大角色或测试延迟桩）以稳定复现 `504 ACCESS_WRITE_PREPARATION_TIMEOUT`（`RSDP-07`、`RSDP-10`）。
- 并发锁与票据池触发脚本：使用双并发 Admin REST 请求复现 `lock_held`，使用超并发只准备请求复现 `admission_capacity_exhausted`（`RSDP-09`）。
