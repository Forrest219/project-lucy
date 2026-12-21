# UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW` |
| 覆盖需求 | `REQ-0294`（Track A `LUCY-039` + Track B `LUCY-038`） |
| 对应 Spec | [REQ-0294 Spec](../../../specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md) |
| 对应 Plan | [REQ-0294 Plan](../../../plans/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-plan.md) |
| 验收面 | `UI`（真实 Chrome 1920×1080）+ `API`（Admin REST）+ `MCP`（纯 MCP 客户端安全红线回归） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`RSDP-R0`, `RSDP-01`–`RSDP-10`） |
| 当前状态 | `NOT RUN`（S2 终稿已确权，待 S3 实施完成后实跑） |

## 验收目标

1. 验证角色绑定混合状态或全停用 Agent 时，行策略预览能够跳过停用 Agent、透明披露跳过明细并正常签发 `confirmation`，同时保持活跃 Agent 失败时的严格 fail-closed 拦截。
2. 验证停用 Agent 重新启用时强制执行行策略合规复核，杜绝不合规配置“带病上线”，且运行态纯 MCP 调用对停用 Agent 100% 维持 `agent_disabled` 拦截。
3. 验证大角色保存触发锁外准备超时（Legacy 与 WAL 双路径）时返回 `504 ACCESS_WRITE_PREPARATION_TIMEOUT`（不误报 `409 ACCESS_WRITE_BUSY`），锁外准备与发布锁等待预算解耦生效，真实锁竞争返回非空脱敏 `PublicBusyHolder`（`kind`/`acquiredAt`/`phase?`/`lockAgeMs?`，不含 `operationId`/`pid`）且 4 类 `ACCESS_WRITE_BUSY` `reason` 完整区分，前端准确分级提示（含代理非 JSON `504` 兜底、禁止静默重试）并完整保留未保存草稿。

## 执行环境要求

- 最低充分夹具档：`lean`（复用已有卷＋小批量自建，水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)），以 Docker Compose 运行 Lucy Server + WebUI（禁止仅靠 mock 页面或单测替代端到端验收）。
- 真实 Chrome 浏览器（视口 `1920×1080`）完成所有 WebUI 交互与截图取证。
- 独立纯 MCP 客户端用于执行 `RSDP-06` 停用 Agent 运行态拦截验证。
- Track B 超时与锁竞争用例（`RSDP-07`、`RSDP-08`、`RSDP-09`）可通过测试环境变量 `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS` 与受控并发脚本复现真实 HTTP 状态码与前端表现。
