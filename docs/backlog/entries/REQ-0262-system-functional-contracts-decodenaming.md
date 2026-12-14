# REQ-0262 非 MCP 系统功能契约与内置标识去项目名化迁移

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0262` |
| 类型 | 需求 |
| 优先级 | P0／P1／P2 分级（Wave P0：Agent／治理用户显性可见的内置连接与角色 ID、错误信封层标识、Eval YAML 键；Wave P1：不可见的 HTTP 头／Cookie／内部编译列；Wave P2：SQLite 物理列名等纯内部存储） |
| 阶段 | S1 |
| 目标版本 | v0.45.0 |
| 关联制品 | [Spec](../../specs/lucy-20261212-system-contracts-decodenaming-spec.md) · [Plan](../../plans/lucy-20261212-system-contracts-decodenaming-plan.md) · 姊妹合同 [REQ-0252](REQ-0252-mcp-tool-registry-and-compatibility.md) · [MCP 总纲 ADR-04](../../design/design-2026-12-11-mcp-capability-architecture-spec.md#8-待评审拍板的-4-个架构决策点adr-checkpoints) |
| 授权边界 | 2026-12-12 委托人批准去代号分层建议并指定系统功能契约长期演进挂 `v0.45.0`，授权起草 Spec 套件；本次仅完成文档起草，终稿未确权，未获运行代码开发授权，未执行 UAT |

## 来源与背景

除 MCP 工具名与 Resource URI（已由 `REQ-0252` 承接）外，系统自身的多个功能契约错误绑定了内部项目代号：Eval 套件与结果 Schema 强校验 `lucy_eval_schema_version` / `kind: lucy_eval_suite` / `lucy_offline_batch`；HTTP 协议头与 Cookie 硬编码 `X-Lucy-*` / `lucy_admin_session`；版本接口仅返回 `lucyVersion`；`access.yaml` 内置角色与遥测连接硬编码 `lucy_admin` / `lucy_config` / `lucy_ops_reader` / `lucy-ops`；查询编译与超时错误信封硬编码 `_lucy_detail_count` 与 `originLayer: "lucy_proxy"`。这些均属系统功能契约，与客户品牌名称无关。

## 期望方向

遵循「主路径可用性优先」与**「显性可见 P0 > 隐性协议 P1 > 纯内部存储 P2」**的分级原则分波推进：
1. **Wave P0（Agent／用户显性可见）**：内置遥测连接 ID（`lucy-ops` → `platform-telemetry`）与内置角色 ID（`lucy_admin` → `system_catalog_explorer` 等，`access.yaml` v3 预检迁移）、MCP 错误回执层标识（`originLayer: "mcp_gateway"`）、Eval YAML 显性协议键（`eval_schema_version` 双读单写）。
2. **Wave P1（隐性传输与内部编译面）**：HTTP Header（`X-Gateway-*`／`X-Console-Display-*`）与会话 Cookie（`console_admin_session` 升级续接＋登出双清）、`/api/version` JSON `productVersion` 双写、已剥离的 SQL 编译技术列 `_detail_row_count`。
3. **Wave P2（纯内部持久化与代码符号面，远期后置）**：SQLite 物理列名（如 `access_log.lucy_session_id`、`eval.lucy_meta_raw`）、内部进程状态文件名与内部 TS 符号，待 P0／P1 收口后随大版本存储演进通过视图或双写无锁收敛。

## 非目标与边界

不与 `branding.yaml` 动态品牌名耦合；严禁在 P0／P1 阶段强行执行高风险 SQLite 大表 `ALTER TABLE` 重命名抢占显性面带宽；宿主机环境变量 `LUCY_*` 与容器/Chart 交付制品名留待正式商业产品名称确定后按 P1 双读切换，不改成易冲突的泛化 `APP_*`。

## 关联

- [常青需求池](../README.md)
- [v0.45.0 发版范围单](../../releases/v0.45.0-scope.md)
- [REQ-0252 单一工具注册表与持久操作兼容迁移](REQ-0252-mcp-tool-registry-and-compatibility.md)
- [REQ-0260 代号泄漏快速止血与未公开接口抢救](REQ-0260-codename-leak-quick-stop-bleeding.md)
- [REQ-0261 全链路可配置品牌外观补全](REQ-0261-configurable-system-branding-v2.md)
