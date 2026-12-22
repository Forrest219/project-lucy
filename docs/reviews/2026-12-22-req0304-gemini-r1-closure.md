# REQ-0304 Gemini 独立终审 R1 阻断项闭合记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | 独立终审发现闭合记录（评审轮次管理） |
| 稳定 ID | REQ-0304（目标 `v0.45.0`，P1） |
| 日期 | 2026-12-22 |
| 评审轮次 | Gemini R1（[复核意见全文](2026-12-22-req0304-independent-review-gemini-r1.md)，结论：v1.0「不成立」，6 阻断 + 2 一般） |
| 处置 | **全部闭合**：Spec/Plan 升 v1.1；事实性发现在修订前已逐条对照仓库源码核实为真（`tool-registry.ts`／09 总纲／目录结构／`mcpEndpoint.ts`／术语标准） |
| 结论 | 阻断项清零，S2 确权基线更新为 **Spec/Plan v1.1** |

## 阻断项闭合对照

| # | 发现 | 核实 | 闭合方式（v1.1） |
|---|---|---|---|
| F-01 | 白名单与 Tool Registry 及 R1 冻结契约三方脱节；伪代码字段（`commandGroup`/`isReadOnly` 等）在 `ToolRegistryEntry` 不存在 | 实查 registry：canonical 为 `data_*` 等 6 前缀 24 条目，白名单 13 名中 12 个为 alias；`write:true` 仅 4 个 `gov_*`；09 总纲冻结 R1 6 工具并禁 `kx_catalog`/`wiki_search` 暴露 | D2 白名单改为 registry 派生（`domain∈{data,context}` 且非 ControlPlane）；伪代码改写为真实字段（`domain`/`toolClass`/`write`/`conditional`）；补 `lucy_begin_question`/`data_detail_fetch`/`metric_search`/`metric_get` 覆盖口径 |
| F-02 | D3 两处事实错误：`lucy_continue_question` 实为预算续查非口径追问；`certified route`（`data_template_run`）实为只读模板查询非写路径 | 实查 alias 描述「问询预算用尽后继续同一问询，再开一档数据额度」；`write:true` 不在数据面 | D3 重写为问数面四级防线（只读硬锁→鉴权与行列/口径门禁→问询预算与受控续查→审计留痕）；`gov_*` 控制面仅一句边界声明 |
| F-03 | 扫描路径错误且未排除 `lucy-ops`：`config/wiki/` 下仅运维包，业务包在根级 `wiki/`；`skills/` 含 `lucy-ops/` | 实查目录：`config/wiki/lucy-ops`、`wiki/global`、`skills/lucy-ops` 均确认 | D1 改从根级 `skills/`/`wiki/` 派生并显式排除 `lucy-ops/`、禁止扫描 `config/wiki/`；`lint:capability-manifest` 加 `lucy-ops` 混入硬校验 fail |
| F-04 | D4 与 REQ-0283 真源冲突：配置含明文 Bearer、仅 4 tab（无 cursor）、服务名动态品牌化；「字面 diff 为空」不可行 | 实查 `mcpEndpoint.ts`：`buildMcpConfig`/`buildCodexMcpToml`/`clientServerName(brandSlug)`/`MCP_TOKEN_PLACEHOLDER` 存在；`ClientId` 仅 hermes/claude-code/codex/generic（默认 `DEFAULT_BRAND_SLUG = "lucy"`，`clientServerName()` 默认拼接为 `lucy-data-agent`；动态品牌化核心结论成立） | D4 改两层：品牌占位自然语言引导层＋复用 `mcpEndpoint.ts` 函数的配置片段层（Cursor 归 `generic`）；SC-04 改结构化 diff 为空＋Claude Code/Cursor 双实测 |
| F-05 | 术语违规：「技能」为禁用译法；缺 `Terminology Compliance` 小节；问数面风险枚举含死状态 | 实查术语标准 §3/§5 确认 | 全文「业务 Skill」替换；新增 `Terminology Compliance` 小节并纳入 `lint:terminology`；风险枚举收窄为只读两类、写态即 fail |
| F-06 | S2 状态在 Plan 授权边界、backlog 关联段、e2e-ledger、v0.45.0-scope 四处未闭环；scope 表行手抄下游状态违反自身禁令 | 实查确认（Plan 第 13 行、entry 第 48–49 行、ledger 行、scope 拉取清单缺 REQ-0304） | Plan 授权边界改「已获 S2（v1.1）未获 S3」；entry 版本标签更新；ledger 行改 `not_registered（S2 已确权，S3 立套件）`；scope 拉取清单补入、变更记录补记、表行改为指针式（不手抄阶段/版本） |

## 一般项处置

| # | 发现 | 处置 |
|---|---|---|
| F-07 | SC-05 缺起止计时点；SC-01 缺双篡改负例；UAT 套件立项时机待裁定 | 全部采纳：SC-05 补起止事件口径；SC-01 补 manifest/HTML 双篡改负例；裁定 **S3 后立套件**（与 Plan Task 4 一致，e2e-ledger 同步） |
| F-08 | 静态 HTML 动态品牌回退机制缺失；`conditional` 工具计数口径未定 | 全部采纳：D6 补品牌占位注入与 `file://` 回退默认 `lucy`；裁定 `conditional` **计入总数并单列标注**（开放问题 #5） |

## 复核留痕声明

- Gemini R1 的事实性主张（F-01～F-05）在修订前已由 Kimi Code 逐条对照仓库源码核实，其中 F-04 默认品牌 slug 为 `lucy`、`clientServerName()` 默认拼接为 `lucy-data-agent`，动态品牌化核心结论均属实，按核实后口径闭合。
- v1.1 变更范围仅限 Spec/Plan 文档与配套治理台账，未改运行代码。
- 若委托人对 v1.1 基线有异议，可在 S3 授权前要求复审；无异议则 S2 确权以 v1.1 为准。
