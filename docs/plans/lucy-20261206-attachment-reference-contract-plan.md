# 单据附件引用数据合同（Attachment Reference Contract）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.5-draft** |
| 日期 / 功能编号 | 2026-12-06／**REQ-0201**（P1，冷门专项能力，暂缓放行；不入既有核心分母） |
| 状态 | S1｜v0.5-draft。草案（暂不放行，持续优化 ICP 与架构设计）；终稿未确权；未获开发授权（2026-12-07 委托人依[交叉审阅](../reviews/2026-12-07-req0201-cross-review.md)裁定暂不放行并回调 `S1`；禁止改运行代码，且重新放行前禁止向共享／生产实例落地配置）。历史 `v0.3-draft` 隔离跑次已留档为 GAP 证据，不代表 `v0.5-draft` 已验；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 草案；终稿未确权；未获开发授权。2026-12-07 委托人明示暂不放行，待 ICP 与架构优化完成并通过二次交叉审阅、另发终稿确权与开发授权后，方可落地新版夹具、配置包与 UAT 复验。全程禁止修改 Lucy 运行时代码。 |
| 验收 | Spec `SC-01`–`SC-14`；测试台 [`UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`](../qa/uat/suites/attachment-reference-contract/suite.md) |
| 关联 | [Spec](../specs/lucy-20261206-attachment-reference-contract-spec.md) · [交叉审阅](../reviews/2026-12-07-req0201-cross-review.md) · [需求正文](../backlog/entries/REQ-0201-attachment-reference-contract.md) · [API Staging 准入 Spec](../specs/api-staging-admission-spec.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.5-draft | 2026-12-07 依独立交叉审阅与委托人裁决同步 Spec v0.5-draft：① 状态回调为 `S1`（暂不放行，终稿未确权，未获开发授权）；② 重构任务拆分为「零 `_exposure`（方案 B1 独立主体 16 列视图）＋标准配置通道（去 `docker exec` 旁路）＋客户端取件包迁出服务端 `skills/`＋共享栈普通业务 MCP 角色零退化硬门禁（重写 `ATT-11`）＋流式体积上限」；③ 将历史 `2026-12-06` 跑次明确记为 `v0.3-draft` 暴露平台风险的证据，重新放行后须基于 `v0.5-draft` 完整复验。 |
| v0.4 | 2026-12-07 曾拟推进 `S3`（已由 2026-12-07 交叉审阅与委托人裁定回调，不再作为现值）。 |
| v0.3-draft | 2026-12-06 同步 Spec v0.3：确立模拟文件＋模拟 URL 先行路径与受控取件 Skill。 |
| v0.2-draft | 2026-12-06 同步 Spec v0.2：`workflow_id`→`doc_id`、资金域第二类夹具、SC-01–SC-13。 |
| v0.1-draft | 2026-12-06 初稿落盘。 |

## 目标

在不改任何 Lucy 运行时代码、且**对普通 MCP 用户数据问询零侵入、零退化**的前提下，收敛 `REQ-0201` 的 ICP 适用边界与「零 `_exposure`＋四重隔离」架构方案；待二次交叉审阅通过并获委托人重新放行后，在**共享业务＋附件隔离 Docker 栈**上以标准治理通道跑通 `SC-01`–`SC-14`（重点证明普通业务 MCP 角色 100% 零退化）。

## 开工前置

1. **架构与 ICP 确权前置（必答，当前未满足）**：
   - 委托人确认 Spec v0.5-draft §0 ICP 边界、§1.3 D4（方案 B1 零 `_exposure` 独立主体 16 列视图）、D11（标准配置通道，去 `docker exec` 旁路）、D12（客户端取件包迁出服务端 `skills/` 与并发配额）及 §6 Q1／Q2／Q4。
   - 通过二次交叉审阅，获得委托人明示的**终稿确权（S2）**与**开发／配置落地授权（S3）**。
2. **真实联调臂前置（不阻塞模拟验证）**：
   - 提供方（乙方）确认接受 Spec §5 修订（含严格 16 列独立主体视图、单据视图同步主体过滤、统一 `404`、`fetch_url` 编码冻结），并完成 §6 Q3 与二开对齐。

## 任务拆分

| 任务 | 内容 | 责任方 | 验证方式 |
|---|---|---|---|
| T0 ICP 与架构收敛确认 | 闭合 Spec §6 Q1／Q2／Q4；确认零 `_exposure`（方案 B1）、独立连接＋独立专用 Role、单实例并发配额与客户端 Skill 迁出方案；过二次交叉审阅并获终稿确权＋开发授权 | Lucy 侧牵头；委托人裁决 | 审阅通过；Spec 升至 `S2→S3` |
| T1 方案 B1 严格 16 列视图与双向隔离夹具改造 | 改造参考模拟夹具：① 按主体/角色生成独立只读单据视图与严格 16 列引用视图（无 `principal_id` 隐藏列、无跨主体行展开，彻底修复旧夹具 `approval_docs` 泄漏他人单据问题）；② 新增「普通业务库／普通业务表」用于共享栈回归；③ 删除旧 `_exposure` 台账模板，防止任何误发布 | 模拟臂：Lucy 侧；联调臂：提供方 | `SC-01`、`SC-04` |
| T2 提供方网关桩与客户端取件包加固 | ① 网关桩补齐无 `Content-Length` chunked 超限流负控及冒号编码一致性测试；② 将 `skills/attachment-fetch/` 迁出 Lucy 服务端 `skills/` 目录（移入独立客户端分发目录）；③ `fetch-attachment.mjs` 改为流式读响应并按字节上限即时中止；清理 `p1-skills-smoke` warning | 模拟臂：Lucy 侧；联调臂：提供方 | `SC-02`、`SC-05`–`SC-08`、`p1-skills-smoke` 0 warning |
| T3 标准治理配置包与普通用户隔离验证 | 改造 UAT 配置安装链：① 全程通过标准 Admin API（`connections`、`schema_manifest` validate/upload 声明 `grain`、`enabled-tables`）落地，**移除 `docker exec` 写盘旁路与不兼容薄 overlay**；② 在 `access.yaml` 中同时配置「普通业务 MCP 角色（含业务连接与元数据工具）」与「独立附件专用 Bot 角色（含独立并发预算）」 | Lucy 侧 | `SC-02`、`SC-10`、`SC-11` |
| T4 共享栈普通 MCP 零退化与全套 UAT 复验 | 重写 `ATT-11` 并基于 `v0.5-draft` 执行全量必做臂（`ATT-R0`、`ATT-01`–`ATT-14`）：重点实测普通业务 MCP 角色在接入前后 `tools/list`、`lucy_catalog`、业务聚合/明细查询、`dictionary_search`/`discover_data` 100% 零退化，且 `ATT-02` 转真 PASS（零 `KNOWN_GAP`） | Lucy 侧 | `SC-01`–`SC-14` 全绿入测试台 |
| T5 联调臂（真实提供方环境） | 乙方按 Spec §5 完成严格 16 列独立视图与网关二开后执行（重点核对 MySQL `TINYINT(1)`／`as_of` 时区与 `:` 编码）；缺席记 `NOT RUN`，不拖累必做臂 | 提供方、Lucy 侧 | 套件 `LINK-01`–`LINK-04` |
| T6 文档与三台账回写 | 乙方设计包修订确认回写；同步更新 Spec／Plan／常青池／INDEX／`e2e-ledger.md` | Lucy 侧 | `npm run lint:spec-docs`＋`npm run lint:e2e-ledger` |

## 验收

- 自动化与隔离 Docker 共享栈验收逐条覆盖 Spec §4 `SC-01`–`SC-14`。
- **核心硬门禁**：`ATT-02`（严格 16 列＋零 `_exposure`＋全局元数据工具零 `field_exposure_unavailable`＋服务端 Skill 零暴露）与 `ATT-11`（共享栈普通业务 MCP 角色接入前后 100% 零退化）均须真 PASS，**不再允许以 `KNOWN_GAP` 绕过**。
- 纯 MCP＋独立客户端取件包为主；不要求浏览器测试（非 WebUI）。
- 测试台 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md` 同步登记。

## 浏览器验证

不适用：本条为数据合同与配置型分工，不改变用户可见 WebUI 表面，非 WebUI，默认不做浏览器测试。

## 完成定义

- `SC-01`–`SC-14` 在共享业务＋附件的隔离 Docker 栈与自主 Agent（Claude Code 等价）上全部有可复跑 PASS 证据（零 `ATT-02 KNOWN_GAP`）。
- 普通业务 MCP 角色主路径零退化、零 `_exposure`、零 `docker exec` 旁路、零服务端 `skills/` 混放、Lucy `tools/list` 零漂移与零出站取件证据齐全。
- 联调臂有真实提供方证据或明确记 `NOT RUN`。
- 本条功能合同收口不表示可上线。

## 风险

- **普通 MCP 用户连带退化风险（最高优先级，v0.5-draft 核心防线）**：若实施方误发布 `_exposure` 台账、把附件表塞进普通业务连接/Role，或把客户端取件 Skill 留在服务端 `skills/` 并误发布，将直接破坏普通 MCP 用户体验甚至打挂查询。以 Spec §0.2 四重红线、`ATT-02` 与重写后的 `ATT-11` 硬门禁拦截。
- **单实例并发与刷新窗口争用风险**：自主 Bot 高频穿透或频繁触发全实例 `reindex` 会影响同实例普通 MCP 用户。以「高负载优先独立实例＋共享实例强制专用 Agent 并发预算＋标准配置通道」缓解。
- **多主体扩展边界风险**：若客户主体数量过大导致 B1（按主体独立视图）维护成本升高，需显式评审是否切至 B2（显式无 PII `scope_key`＋全员 `scoped`＋禁 `row_access: all`），但**严禁**回退到 `_exposure` 方案 A。
- **客户端大文件内存与提示词注入风险**：以流式字节上限即时中止、相对路径强校验、禁重定向、摘要 fail-closed 与防幻觉硬约束拦截（`SC-05`、`SC-14`）。
- **跨库类型差异风险**：模拟夹具为 SQLite、真实提供方多为 MySQL／PostgreSQL，须在 T5 联调臂实测 `is_readable` 布尔类型与 `as_of` 时区序列化。
