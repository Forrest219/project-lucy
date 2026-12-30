# REQ-0372 · 指标绑定规范来源输出、字符串过滤前缀规范化与 `op=between` 契约对齐夹具

目标版本 v0.45.1 · S5 · **PASS**（[2026-12-30 跑次](runs/2026-12-30-req0372-lean-mcp/report.md)） · [套件](suite.md) · [用例](cases.md)

## 环境和身份

使用隔离 Docker [lean](../../scale-baseline.md#0-环境档位选型leanscale) 档（`2C/4Gi` 起步，`deploy/compose/docker-compose.demo.yml`，复用已有具名卷，小批量自建隔离数据），以纯 MCP 为主入口，辅以只读审计 SQLite 核验。证据等级分列：

- **Docker `lean` 实栈覆盖**：`UAT-372-01`～`UAT-372-09`、`UAT-372-10`（KTX 普通查询、RLS 受保护表、MySQL 明细直查、口径绑定与维护重验）及 `UAT-372-11`（`mip local` 局部对照）；
- **组件 / 单元测试覆盖（不冒充外部集群 live 实跑）**：`UAT-372-10` 中 Doris 冻结明细（`detail-fetch-filters.ts`）与 Hive 行权限（`hive/row-policy.ts`）路径，以及 `UAT-372-07`/`08` 中精确字节级故障注入矩阵。

配置三类合成身份：

1. **普通授权身份**（含 Role 能力元组与 `legacyAllow` 对照令牌）：拥有测试表读取与 `metric_search`/`metric_get`/`data_query_explain`/`data_query_run` 权限；
2. **RLS 行受限身份**：对目标表配置引用隐藏列的 `forced_filters` 行策略（用于 SC-05 隐藏列零泄露、防 `guardFilterFields` 误杀及 `between` 展开验证）；
3. **无权 / 撤权对照身份**：无目标表授权或执行中撤权，用于 SC-01/SC-03/SC-10 零侧信道与撤权中断验证。

## 数据与真值

- **合成语义源**：在隔离库内建立带明确 schema 前缀的合成表（模拟 `dm.dm_uid_info_i_d`，含 `uid`、日期列 `dt`、数值度量 `cn_spend_yuan`、维度列、1 个已声明 `segment` 与 1 个隐藏列），灌入小批量可手算独立真值的测试行（覆盖日期闭区间边界点与边界外记录）。
- **合成指标清单**：配置 5 条指标（① 已认证且 `binding.source` 写成物理两段名 `schema.table` + 裸 `measure_ref` ② 匹配 schema 三段 `measure_ref` ③ `unbound` ④ `broken_link` ⑤ 未授权来源绑定）。
- **故障注入**：仅在隔离栈启用单测/代理故障注入钩子构造非 333 bytes 的 JSON/SSE/非 JSON 上游错误体与 `HTTP >= 400` 响应，严禁接触任何生产或客户现场数据。

## 清理

专用 Compose 项目名 `lucy-uat-372`。以 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-372` 启停，一次性命令用 `run --rm`。验证结束后撤销临时授权、清理测试对象，执行同项目前缀 `down` 并保留具名卷。
