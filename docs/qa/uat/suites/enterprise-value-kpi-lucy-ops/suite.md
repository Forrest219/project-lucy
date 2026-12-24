# UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-ENTERPRISE-VALUE-KPI-LUCY-OPS` |
| 覆盖需求 | `REQ-0312`（含前置缺陷 `LUCY-042`） |
| 对应 Spec | [REQ-0312 Spec](../../../../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md) |
| 对应 Plan | [REQ-0312 Plan](../../../../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md) |
| 验收面 | `MCP`（纯 MCP 客户端查询 `lucy-ops` 与业务对照连接）+ `API`（对照 `GET /api/sources` 同人口语义覆盖率与 `/api/admin/agents` 统计） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`EVKO-01`–`EVKO-15`） |
| 当前状态 | `NOT RUN`（2026-12-24 代码已交付并完成自 CR；S4.1 待测；Docker／实跑暂缓） |

## 验收目标

1. 验证 `LUCY-042` 修复：通过纯 MCP `data_query_run` 以语义前缀写法（不传顶层 `sourceName`）查询 `ops_agents`、`ops_map_meta`、`ops_table_adoption` 等治理源时，自动触发原子快照重建并注入最新 `snapshot_id`，消除多代快照累加与数据滞后。
2. 验证首批 8 项企业价值核心指标（M1–M7 及 M8 P95 时延）均可通过 `lucy-ops` 精确复算，且与控制面 `/api/admin/agents`、`GET /api/sources` 同人口语义覆盖率及 `audit.ts` P95 算法逐项一致。
3. 验证安全与性能边界：`ops_inquiries` 不暴露 `question_text` 原文，新增表遵循 `0/1` 标志位契约，非 `lucy-ops` 业务查询路径零退化，并记录局部对照耗时。

## 执行环境要求

- 最低充分夹具档：`lean`（Docker Compose 运行 Lucy Server + 预置 `interactive`/`integration` 双类 Agent、七个月历史调用样本与部分已定义/未定义语义表）。
- 纯 MCP 客户端（持有 `lucy_ops_reader` 角色的独立 Token + 普通业务角色 Token）。
- MIP 分级：普通 MCP 局部分支与内部只读物化扩展，采用**默认局部对照**（记录 `EVKO-01`、`EVKO-07`、`EVKO-08`、`EVKO-12` 真实耗时），并按 Spec 执行受影响场景 MIP（缺证据不得通过）。

## 判定与证据

先核对 REQ-0230 D1–D4 依赖和 Spec §4.5 表选择器。受影响场景 MIP、SC-01–09 自动化及 EVKO-01–15 全部必过，无可选项。缺依赖或证据不得判 PASS。X-01 按 Spec §3.1 判定。获实跑授权后另建 runs/ 报告，列出夹具版本、双基线、身份、逐项证据与失败复测，不记录凭据。当前无跑次。
