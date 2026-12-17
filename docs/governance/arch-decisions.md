# 架构冲突裁定台账（Architecture Decision Ledger）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 总纲冲突裁定台账（ADJ Ledger）。不是功能 Spec／Plan，不构成运行开发授权 |
| 维护规则 | 按 [产品架构框架 §5](../roadmap/lucy-20261212-product-architecture-framework.md) 与 AR-04 登记：每条裁定记录冲突两侧原文、批准情况、适用范围、裁定与承接 REQ；范围外保持原合同。新增裁定按 `ADJ-序号` 递增；只增不改，推翻以新条目注明 supersede |
| 引用方 | Spec／Plan 头部「架构对齐」字段可引用 `ADJ-xxx`；`lint:spec-docs`（规则 `arch-align`）校验引用条目存在 |
| 状态 | 2026-12-12 建账；首批登记 REQ-0260 套件与 MCP 能力体系总纲 v0.7 对齐过程中的三条裁定 |

| 稳定 ID | 日期 | 冲突 | 两侧原文与批准情况 | 裁定与适用范围 | 承接 |
|---|---|---|---|---|---|
| ADJ-001 | 2026-12-12 | `REQ-0260`（v0.42 止血）是否应一并完成 MCP `initialize` `serverInfo.name` 去代号 | MCP 能力体系总纲 v0.7 §2.2 将 `serverInfo` 列入 P0 可见面；其 ADR-04 明确「MCP 工具、Resource URI、`serverInfo` 与会话 profile 指引派生由 REQ-0252 承接」（ADR 待评审）；`REQ-0260` 原稿未涉及 `serverInfo` | `serverInfo.name`（`lucy-mcp-proxy` → `semantic-mcp-gateway`）归 `v0.45.0` `REQ-0252`；`REQ-0260` 在 0.42 将存量值原样冻结、禁止改动（Spec §2.1 第 5 条／§2.2） | `REQ-0252` |
| ADJ-002 | 2026-12-12 | `REQ-0260` 冻名门禁是否要求在 0.42 落地单一 ToolRegistry | `REQ-0260` v0.2 修订稿曾要求「先落地 tool-registry 使门禁与 `tools/list` 共用」；MCP 总纲 §6.3／§7 Phase 1 与 `REQ-0252` 注册表数据合同将注册表收口归 v0.45 且未授权实施 | 0.42 冻名门禁只读冻结基线 `webui/config/codename-freeze-baseline.json`，用测试 harness 单测与真实 `tools/list` 断言对齐；`REQ-0252` Phase 1 落地后门禁切换为注册表同源派生。0.42 不实现 ToolRegistry、不迁移 `startsWith("lucy_")` 分支 | `REQ-0252` Phase 1 |
| ADJ-003 | 2026-12-12 | `client-skills/lucy-connect` 包身份与 `~/.config/lucy-connect` 状态目录的去代号波次 | `REQ-0262` v0.2 修订稿曾将「包身份与状态目录」整体列入 Wave P0；MCP 总纲 §2.2 P2 将内部状态文件归纯内部存储面 | 包身份名（`release.json` `name` 与安装目录）归 Wave P0；`~/.config/lucy-connect` 状态目录归 Wave P2 | `REQ-0262` Wave P0／P2 |
| ADJ-004 | 2026-12-17 | `REQ-0252` 提前至 `v0.44.0` 后的默认会话 Profile 协商、历史 Skill/Wiki 硬编码旧名及与 `REQ-0262` 错误信封层标识的版本边界（supersede `ADJ-001` 的目标版本字段） | `ADJ-001` 原登记 `REQ-0252` 归 `v0.45.0`，且 `REQ-0252` v0.3 未定义无握手扩展字段的标准 MCP 客户端默认落入哪个 profile；`REQ-0262` Wave P0 原持有 MCP 错误信封 `originLayer`／`kind` 去代号，拆车后会导致 `0.44` Agent 看到规范工具名却收到 `originLayer: "lucy_proxy"` 且历史 Skill 诱导调用未列出旧名被宿主本地拦截 | 1. 废止并替代（supersede）`ADJ-001` 中的 `v0.45.0` 版本排期，`REQ-0252`／`REQ-0200`／`REQ-0205` 统一归 `v0.44.0`；2. `v0.44.0` 标准 MCP 会话默认采用 `canonical` profile（支持可选 `X-MCP-Tool-Profile: legacy` 或 Agent 级兼容配置锁回 `legacy`），`tools/call` 双轨兼容已获授 `legacy_aliases`；3. `canonical` 会话 `instructions` 注入旧名→规范名映射桥并随本批同步内置 `skills/` 规范名，同时所有错误与恢复回执（`next_step`／`recovery`／`feedback.next_tools`）按会话 profile 同源派生工具名；4. MCP 错误回执层标识（`originLayer: "mcp_gateway"`、`kind: "gateway_*"`）自 `REQ-0262` 提前并入 `v0.44.0` `REQ-0252` | `REQ-0252` · `REQ-0205` · `REQ-0262` |
| ADJ-005 | 2026-12-17 | MCP 总纲 ADR-01～03 工具粒度与 §6.1 域前缀白名单冲突裁定 | 总纲 v0.9 §6.1 白名单仅列 4 类前缀而 §4.4 已含 `metric_*`；ADR-01～03 待决且 §4.4 缺失 `lucy_begin_question` 未下沉时的规范名，同时 `obs_inventory_list` 合并纯计数探针与高敏跨 ACL `wiki_inventory` 易导致异构 Schema 与空参整批 403 | 1. §6.1 正式冻结 4 大能力域下的 6 个标准前缀白名单（`data_`／`metric_`／`wiki_`／`skill_`／`gov_`／`obs_`），授权只由 `auth_policy_refs` 裁决；2. ADR-01：`0.44` 保持 `data_query_run` 与 `data_detail_fetch` 独立；3. ADR-02：`0.44` 优先将 `active` 口径绑定下沉至首次数据工具内联 `question` 切面（`canonical` 不暴露独立开题工具），若保留独立开题入口则唯一规范名为 `data_session_begin`；4. ADR-03：6 个状态/库存探针收敛为 3 个——`obs_status_get`、`obs_inventory_list`（仅 `semantic`+`skill` 同构计数）与独立 `obs_wiki_inventory_list`（跨 ACL 页面清单），聚合只读探针空参调用默认仅返回当前已获授域/section 并标注 `ungranted_omitted` | `REQ-0252` · `REQ-0200` · `REQ-0205` |

## 修订记录

| 日期 | 说明 |
|---|---|
| 2026-12-17 | 登记 ADJ-004–005：委托人确认 `v0.44.0` MCP 工具重组与 P1 问数无感升级裁决（默认 `canonical` profile、历史规程映射桥、全响应面动态派生、错误层标识提档及 ADR-01～04 拍板） |
| 2026-12-12 | 建账并登记 ADJ-001–003（REQ-0260 套件与 MCP 总纲 v0.7 对齐审阅产出；委托人批准套件修订与门禁机制落盘） |
