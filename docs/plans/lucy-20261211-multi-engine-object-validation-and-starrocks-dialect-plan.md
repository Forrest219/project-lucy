# REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0246**（P1，目标列车 **`v0.42.0`**） |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-06`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [需求正文](../backlog/entries/REQ-0246-multi-engine-object-validation-and-starrocks-dialect.md) · [v0.42.0 范围单](../releases/v0.42.0-scope.md) |

## 目标

为 SQL Server 补齐发布前两段名缺失 `dbo` 拦截与运行时错误归因（D1–D2），为 StarRocks 补齐真实方言元数据透出、中文列名反引号静态校验与运行时语法报错自愈指引（D3–D4），消除生产工单 P2-1／P2-2 高频报错。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S1 → S2）。
2. 委托人明示 `REQ-0246` 开发授权（S2 → S3）。
3. 建立对应 UAT 套件目录并登记至 `docs/qa/uat/INDEX.md`。
4. **样本补采（建议并行）**：从客户 StarRocks 报错日志中抽取 3–5 条 `Unexpected input '('` 对应的原始 `lucy_query` 入参与 KTX 编译 SQL，核实属于 LLM 入参写法问题还是 KTX 自身编译器缺陷（若属 KTX 缺陷，同步登记 KTX 上游 Issue）。

## 实施步骤（未开工）

### Task 1：SQL Server 发布前两段名校验与运行时归因（D1–D2）— 映射 `SC-01`／`SC-02`

- 文件：`webui/server/semantic-layer.ts`（发布校验）、`webui/server/proxy/mcp-proxy.ts`（上游错误分类）。
- 改动：实现 SQL Server 物理表名标识符拆段与两段名校验（放行合法 `dbo.<table>` 与三段名，拦截 `<db>.<table>` 并返回 `SQLSERVER_SCHEMA_SEGMENT_MISSING`）；在 `lucy_query` 错误处理路径增加 `Invalid object name '<db>.<table>'` 归因与提示。
- 单测：覆盖 `BIDM.dm_app_test_voucher_sum`、`[BIDM].[dbo].[t]`、`dbo.t` 及非 SQL Server 连接零影响。

### Task 2：StarRocks 原始类型保留与 `lucy_read_source` 方言透出（D3）— 映射 `SC-03`

- 文件：`webui/server/project.ts`（核实连接原始类型 `starrocks` 的读取路径，不改传给 KTX 的引擎映射）、`webui/server/proxy/mcp-proxy.ts`（`lucy_read_source` 组装）。
- 改动：为 StarRocks 连接透出 `dialect: "starrocks"` 与 `starrocks_dialect_hint`（含非 ASCII／中文列名清单与反引号指引）。
- 单测：验证 StarRocks 含中文列与不含中文列两种形态，及纯 MySQL 连接零变化。

### Task 3：StarRocks 反引号静态校验与运行时报错自愈指引（D4）— 映射 `SC-04`／`SC-05`

- 文件：`webui/server/semantic-layer.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/audit-trace-span.ts`。
- 改动：在 StarRocks 语义发布校验增加未闭合反引号检查；在 `lucy_query` 上游错误分支匹配 StarRocks `Unexpected input '('` 与标识符词法错，返回 `retryable: true` 与可执行改写提示，并在审计 `detail` 打标 `upstream_dialect_error:*`。
- 单测：覆盖静态校验拦截、两类运行时报错指引与审计标签。

### Task 4：全引擎回归与隔离 Docker `lean` 验证 — 映射 `SC-06`

- 跑 `REQ-0196`（SQL Server）及全量语义校验／MCP 代理 vitest；在隔离 Docker `lean` 栈完成验收。

## 验收

`SC-01`–`SC-06` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| SQL Server 客户使用自定义非 `dbo` schema 名导致两段名校验误报 | 优先从连接配置/已发现 Schema 列表动态收集 `knownSchemas`；无法动态获取时支持内置常见 schema（`dbo`/`sys`/`guest`）及配置白名单 |
| `Unexpected input '('` 部分源于 KTX 内部 SQL 生成器而非 Agent 入参 | 开工前置 #4 先抽样定性；本条不在代理层篡改 SQL，若确认 KTX 内部缺陷则联动 KTX 升级并用代理提示止血 |

## 浏览器验证

不适用：本条无 WebUI 页面或导航变更，全部为服务端发布校验与 MCP 代理层合同。
