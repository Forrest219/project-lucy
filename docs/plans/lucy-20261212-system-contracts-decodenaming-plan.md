# 非 MCP 系统功能契约与内置标识去项目名化迁移 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.4 |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP ADR-04 · AR-04 · ADJ-001 · ADJ-003 · ADJ-004 · ADJ-005 |
| 日期 | 2026-12-25 |
| 稳定 ID | REQ-0262 |
| 目标版本 | v0.45.0 |
| 本次优化计划版本 | v0.45.0 |
| 优先级 | P0／P1／P2 分级（Wave P0 显性可见面优先 → Wave P1 隐性传输／编译面 → Wave P2 SQLite 等纯内部存储远期后置） |
| 状态 | S5｜功能合同已收口（配对 Spec v0.4，Wave P0 [收口记录](../reviews/2026-12-25-req0262-wave-p0-s5-closure-record.md) + Wave P1 [收口记录](../reviews/2026-12-25-req0262-wave-p1-s5-closure-record.md) UAT PASS 6/6；Wave P2 留远期 Backlog；≠ 可上线） |
| 授权边界 | Wave P0／P1 已获 S3 开发授权并完成功能合同收口；Wave P2 留远期无锁演进 |
| 验收 | [Spec](../specs/lucy-20261212-system-contracts-decodenaming-spec.md) SC-01–SC-10；Wave P0 PASS WITH FINDINGS · Wave P1 PASS（6/6） |

## 目标

作为已提前至 `v0.44.0` 的 [REQ-0252 单一工具注册表](lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) 在 `v0.45.0` 的非 MCP 姊妹实施计划，将 Eval YAML／结果 Schema、HTTP 协议头与会话 Cookie、`/api/version` 版本字段、`access.yaml` 内置角色与遥测连接 ID（承接总纲 ADR-04）及查询编译技术列平滑迁移至领域中性标准契约（与 `0.44` 已落地的 MCP 错误层 `originLayer` 中性枚举衔接），在全兼容过渡窗内确保旧评测文件、旧客户端请求头、升级中的登录会话及既有 Agent Token 主路径零中断。

## 开工前置

1. 配对 Spec 通过终稿确权（S2），并另行获得委托人 `v0.45.0` 运行开发授权（S3）；S3 启动前须登记独立 UAT 套件（当前 `e2e-ledger.md` 为 `not_registered`）。
2. 与 `REQ-0252`（单一工具注册表，已 S5）及 `REQ-0251`（职责分授）对齐内置 ID 迁移窗口；迁移器须同步处理 `REQ-0171` WAL／SQLite 权威与 `access.yaml`（通过根级 `builtin_id_schema_version: 3` 标记，不混淆 role 级 `permission_model_version`）。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用已有 Docker named volume，配合小型 v2 配置与 Eval 套件夹具自建验证，不触发万表 seed。

## 后续实施步骤（开发授权后按 P0-B → P0-A → P1 → P2 优先级分波执行）

1. **Wave P0-B（优先落地以解锁 `REQ-030-025`：Eval Schema 双读单写）**：在 `webui/server/eval/suite-schema.ts`、`suite-import.ts`、`offline-batch.ts` 与 `scripts/eval/lucy-eval-runner.mjs` 落地 `eval_schema_version`／`eval_suite`／`eval_result_version`／`offline_batch` 中性字段解析、新旧异值冲突 400／非零退出拒绝、别名归一化哈希及中性单写输出（SC-01）。
2. **Wave P0-A（Agent 与治理用户显性可见：内置角色／遥测连接 ID 与错误回执层标识一致性）**：实现单实例写锁下的 v2→v3 预检与原子幂等迁移器（`system_catalog_explorer`、`system_usage_analyst`、`template_config_operator`、`template_ops_observer` 及 `platform-telemetry`），同步更新 `REQ-0171` WAL 权威、`access.yaml`（`builtin_id_schema_version: 3`）、`ktx.yaml` 及 `semantic-layer/platform-telemetry`，提供审计化 `v3→v2` 降级命令，保证删除保护、高权限提示、遥测隔离边界及 `EffectivePermissions` 前后逐位等价；核对非 MCP／评测／管理 REST 回执与 `v0.44` 已落地的 `originLayer: "mcp_gateway"`／`kind: "gateway_inactivity_timeout"`（`timeout-diagnostics.ts:67-68,1556`）枚举一致（SC-05、SC-06、SC-07、SC-08）。
3. **Wave P1（常规用户与 Agent 不可见的底层传输与编译面）**：在 `lucy-version.ts` 双写 `productVersion` 与 `lucyVersion`；封装 `resolveHeaderPairOrReject400` 统一处理 Spec §1 清点的全部 10 项入站头（`X-Gateway-*` ← `x-lucy-bootstrap-token`/`turn-id`/`session-id`/`platform`/`device-name`/`question-continue`/`attempt-id`/`event-id`/`operation-id` 及预留 `host-attestation`）与 15 项出站头（`X-Console-Display-*`／`X-Console-Busy-Reason`／`X-Eval-*`／`X-Audit-Export-*`／`X-Audit-Enriched-Turns`／`X-Audit-Upper-Seq`／`X-Request-Id`）双读双写；改造 `session.ts` 与 `oidc-routes.ts` 实现 `console_admin_session`／`console_oidc_transaction` 双读续接与**登出双清**；将已剥离的编译内部列改为 `_detail_row_count`，并与 `webui/config/codename-freeze-baseline.json`（34 项 `headers`）1:1 对账削减基线（SC-02、SC-03、SC-04、SC-09、SC-10）。
4. **Wave P2（纯内部存储、IPC 与测试脚手架面，远期后置不阻塞 `0.45` P0／P1 收口）**：SQLite 物理表列名（如 `lucy_session_id`、`lucy_meta_raw`）、内部 UDS 线头（`x-lucy-ipc-error`）、测试／UAT 脚手架头（`x-lucy-uat-projection-lag` 等 8 项）与内部进程状态文件仅登记为低优演进清单，不在 P0／P1 周期跑大表锁表迁移。

## 验收

按配对 Spec SC-01–SC-10 分层验证：
- **Day-0（第一梯队，5–10 分钟）**：在携有 v2 `access.yaml`（含 `lucy_admin`、`lucy_ops_reader`、`lucy-ops`）与已登录旧 `lucy_admin_session` 的 Docker `lean` 实例上原地升级：验证旧会话不掉线、登出后旧 Cookie 重放返回 401、原 Agent Token 第一笔纯 MCP 查询与遥测统计查询成交，并在干净写窗完成一笔角色授权保存且运行时保持健康。
- **完整契约与安全负控**：覆盖新旧 Header 异值 400 防走私、新旧内置 Role ID 冲突预检拒绝、Eval 新旧字段异值拒绝及与 `branding.yaml` 品牌修改的正交不变性测试。

## 浏览器验证

不适用：不改变用户可见 WebUI 表面；本条为后端文件 Schema、HTTP 协议头／Cookie、API 字段与配置机器 ID 的兼容迁移契约，默认不触发 UI 交互合同元素清单。升级会话续接与登出双清通过 HTTP／E2E 集成断言核验。

## 完成定义

- 当前阶段（本轮）：完成 `REQ-0262` Spec／Plan S2 定稿与独立复核（含 34 项冻名基线头 1:1 对账与 WAL 权威同步边界），与 `REQ-0252`、`REQ-0251`、`REQ-030-025` 及 L0–L4 总纲 ADR-04 形成完整闭环，通过静态文档门禁；无运行代码变更、无假 UAT 跑次。
- 功能收口阶段（后续授权实施后）：SC-01–SC-10 在同一候选上取得单测、迁移前后 `EffectivePermissions` 对账及 Docker 升级实测证据，测试台登记通过后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 双读 HTTP 头或双 Cookie 被利用构造请求走私或登出后幽灵会话 | 新旧头／双 Cookie 同时出现且值或主体不一致时一律 fail-closed 拒绝；登出响应强制同时过期清除新旧 Cookie（SC-02、SC-03） |
| `lucy_admin` 改名后遗漏删除保护或混入 `platform-telemetry` 遥测连接导致越权 | 保护与隔离判定统一走归一化能力常量而非散落字符串比较，SC-05 专门测试删除拒绝与遥测隔离负控 |
| 自动迁移覆盖管理员手写的同名自定义角色 | 迁移前强制冲突预检，发现新旧 ID 并存且不等价时中止自动写入并输出差异指引（SC-06） |
