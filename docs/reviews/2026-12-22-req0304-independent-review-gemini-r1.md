# REQ-0304「Lucy 能力总览与 Agent 自接入体验」独立终审复核意见

- **审阅日期**：2026-12-22
- **审阅角色**：Gemini（独立终审复核，只读审阅）
- **审阅指令来源**：`inbox/2026-12-22-req0304-gemini-review-prompt.md`
- **审阅对象**：
  - `docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md`（Spec v1.0）
  - `docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md`（Plan v1.0）

## 1. 结论

**S2 终稿确权：不成立。**

本次复核发现 **6 项阻断级问题（F-01～F-06）** 与 **2 项一般级问题（F-07～F-08）**。Spec v1.0 与 Plan v1.0 在问数面工具真源、安全分级事实、知识包/Skill 扫描边界、REQ-0283 配置片段复用、产品术语合规及 S2 配套治理文档闭环六个关键维度均存在直接与代码库或上游冻结契约冲突的问题，需完成阻断项修订后再行确权。

## 2. 发现清单

### F-01（阻断）：问数面工具白名单与 Tool Registry 及 R1 冻结契约三方脱节

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D2、核心流程伪代码
- **问题**：
  1. `09-lucy-r1-mcp-tool-contract.md` 仅冻结 6 个 R1 工具（`lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_freshness`、`lucy_begin_question`），并明确禁用 `kx_catalog` 与 `wiki_search`。
  2. `webui/server/mcp/tool-registry.ts` 中 canonical 命名采用 `data_*`、`metric_*`、`wiki_*`、`skill_*`、`gov_*`、`obs_*`。D2 白名单列出的 13 个工具名中，12 个为 legacy alias，仅 `wiki_search` 是 canonical；若按伪代码 `canonicalTools().filter(inQueryPersonaWhitelist)` 执行，实际仅能筛出 1 个工具。
  3. 白名单遗漏了 `lucy_begin_question`（canonical 为 `data_session_begin`，与场景⑤直接冲突），同时遗漏 `data_detail_fetch`、`metric_search`、`metric_get`。
  4. 伪代码中引用的 `commandGroup`、`isReadOnly`、`requiresPreviewThenCommit`、`requiresExplicitConfirm` 在 `ToolRegistryEntry` 中均不存在；实际字段为 `domain`、`toolClass`、`accessGrade`、`write?: boolean`。
- **替换建议**：
  - 将 D2 工具白名单改为以 `webui/server/mcp/tool-registry.ts` 中 `domain ∈ {"data", "context"}` 且 `toolClass !== "ControlPlane"` 的 canonical 工具集为唯一真源（自然排除 `gov_*`/`obs_*`），legacy alias 按对应条目的 `aliases` 派生，并注明 `09-lucy-r1-mcp-tool-contract.md` 为 R1 冻结 6 工具子集。
  - 核心流程伪代码改写为：
    - 使用 `QUERY_DOMAINS = new Set(["data", "context"])` 且 `e.toolClass !== "ControlPlane"` 过滤问数面工具；
    - 区分常驻工具 `!e.conditional` 与条件启用工具 `Boolean(e.conditional)`；
    - 按 `groupBy(canonical, e => e.domain)` 分组；
    - 统计目录时使用 `countNonOpsDirs("skills/")` 与 `countNonOpsDirs("wiki/")`；
    - `annotateStepRisk(entry)` 校验 `!entry.write` 返回 `"只读"`，若遇到写工具直接报错失败。

### F-02（阻断）：D3 四级安全叙事存在两处硬事实错误

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D3
- **问题**：
  1. **L2 事实错误**：现稿将 `lucy_continue_question` 描述为“口径外问题触发追问澄清”。实际上 `data_session_continue`（legacy alias `lucy_continue_question`）用于在问询预算用尽后续查开额度；口径或双源歧义澄清是由服务端 `source_ambiguity_gate` 与 `caliber_binding` 拦截触发的。
  2. **L3 事实错误**：现稿将 `certified route` 描述为“受控写路径（预览＋提交）”。实际上 `lucy_certified_route`（canonical 为 `data_template_run`）属于只读 DataPlane 模板查询工具（无 `write: true`）；`09-lucy-r1-mcp-tool-contract.md` 已明示数据面 `writeOperationsAllowed: false`，preview + commit 受控写路径仅属于 `gov_*` 控制面。
- **替换建议**：
  - 将 D3 重写为问数面四级服务端强制防线：
    - **L1 只读数据面硬锁**：`writeOperationsAllowed: false`、`rawSqlAllowed: false`；
    - **L2 鉴权前置与行列/口径门禁**：依据 REQ-0200 / `07` Spec 做身份鉴权与行列级权限裁剪，并通过 `source_ambiguity_gate` 与 `caliber_binding` 在服务端拦截多源与口径歧义；
    - **L3 问询预算与受控续查**：通过问询步数/预算配额限流，超额时由 `data_session_continue`（legacy `lucy_continue_question`）受控续查开额度；
    - **L4 全链路审计留痕**：依据 `08` Spec 落盘 `traceId` 与问询回放审计。
  - 配置/治理类写操作仅单列一句管理面边界声明（归属 `gov_*` 控制面，不在问数面开放），不得将 `certified route` 写成写路径。

### F-03（阻断）：Skill 与知识包扫描路径错误，且未排除 `lucy-ops` 运维包

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D1、核心流程伪代码；`docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md` Task 1
- **问题**：实查目录结构，`config/wiki/` 下仅有 `lucy-ops/`（运维知识包），业务/全局知识包位于根级 `wiki/global/`；根级 `skills/` 下同样包含运维目录 `skills/lucy-ops/`。按现稿路径扫描会漏计业务知识包，同时把 `lucy-ops` 运维包计入问数面门头统计，直接击穿 D1/D2 不混入运维控制面的红线。
- **替换建议**：
  - 改为从根级 `skills/` 与 `wiki/` 派生业务侧计数，并显式排除 `lucy-ops/` 及所有运维控制面目录，禁止扫描 `config/wiki/lucy-ops/`。
  - 在 `lint:capability-manifest` 中增加硬校验：一旦检测到 `lucy-ops` 混入清单或计数，校验直接 fail。

### F-04（阻断）：D4 接入片段与 REQ-0283 真源及品牌化要求冲突

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D4、SC-04；`docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md` Task 4
- **问题**：实查 `webui/src/pages/admin/NewToken.tsx` 与 `webui/src/lib/mcpEndpoint.ts`，REQ-0283 输出的是含明文 `Bearer <token>` 的 JSON/TOML 配置文件，仅支持 4 个客户端 tab（`hermes`、`claude-code`、`codex`、`generic`，不含 `cursor`），且服务名由 `clientServerName(brandSlug)` 动态生成（默认 `lucy-data-agent`，而非硬编码 `lucy`）。因此：
  1. D4 的自然语言接入话术与 REQ-0283 配置文件无法做到字面 diff 为空；
  2. 硬编码 `lucy` 违背开放问题 #4（REQ-0261 动态品牌化）。
- **替换建议**：
  - 将 D4 拆为两层：
    1. **自然语言引导层**：带 `{{productName}}` 品牌占位的 Agent 自接入引导提示词；
    2. **配置片段层**：直接复用 `webui/src/lib/mcpEndpoint.ts` 导出的 `buildMcpConfig`、`buildCodexMcpToml`、`clientServerName(brandSlug)` 与 `MCP_TOKEN_PLACEHOLDER`，并将 Cursor 归入 Generic HTTP 片段。
  - SC-04 验收标准改为：校验展示页内嵌配置片段与 `buildMcpConfig`/`buildCodexMcpToml` 的占位输出结构化 diff 为空，并在 Claude Code 与 Cursor（使用 Generic HTTP 片段）实测跑通 `tools/list`。

### F-05（阻断）：违反产品术语标准且问数面风险枚举含死状态

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D1、D2、全文
- **问题**：
  1. 违反 `webui/docs/00-product-terminology-standard.md` §3：`Skill`/`业务 Skill` 禁止译为「技能」，而 Spec D1 写了 `K 个技能`，D2 写了 `用技能与知识包自助追问`。
  2. 违反 `webui/docs/00-product-terminology-standard.md` §5：Spec 缺失必需的 `Terminology Compliance` 小节。
  3. 在只读问数面语境下，D2 步骤风险标签中的 `真实写`、`需二次确认` 属于永远不会出现的死枚举。
- **替换建议**：
  - D1 门头统计文案改为：`N 个 MCP 工具 · M 个能力域 · K 个业务 Skill · W 个知识包 · 全链路审计`。
  - D2 场景④文案改为：`用业务 Skill 与知识包自助追问`。
  - 收窄问数面步骤风险枚举为只读态，或明确规定若流水线检测到写态标签即直接 fail。
  - 在 Spec 末尾补充 `## Terminology Compliance` 小节，并将 `npm run lint:terminology` 纳入校验门槛。

### F-06（阻断）：S2 确权状态在 4 份配套治理文件中未闭环

- **位置**：
  - `docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md` 第 13 行、风险 #5
  - `docs/backlog/entries/REQ-0304-*.md` 关联段
  - `docs/governance/e2e-ledger.md` 第 32 行
  - `docs/releases/v0.45.0-scope.md` 拉取清单、变更记录、需求表行
- **问题**：
  1. Plan 第 13 行仍写「未获终稿确权与开发授权」，风险 #5 仍写「开放问题 4 在 S2 裁定」，与 S2 终稿状态矛盾。
  2. REQ-0304 backlog 条目关联段仍标注 `(v0.1-draft)`。
  3. `docs/governance/e2e-ledger.md` 第 32 行套件列仍标注 `not_registered（S1 草案待立套件）`。
  4. `docs/releases/v0.45.0-scope.md` 拉取清单遗漏 `REQ-0304`、变更记录停留在 `v0.3.9`，且在表行中违反自身“不手抄下游文档状态”禁令，直接手抄了 `Spec v1.0 / Plan v1.0 / S2 终稿确权`。
- **替换建议**：
  - **Plan**：第 13 行改为「已获 S2 终稿确权，未获 S3 开发授权」，风险 #5 更新为已裁定结论及落地方式。
  - **Backlog**：移除关联段中 Spec/Plan 链接后的 `(v0.1-draft)` 标签。
  - **E2E Ledger**：第 32 行改为 `not_registered（S2 已确权，S3 立套件）`，或按裁定在 S2 先立套件骨架。
  - **v0.45.0-scope.md**：拉取清单补入 `REQ-0304`，补记 `v0.4.0` 变更记录，并将需求表行改为指向 Spec/Plan 与 backlog 的指针，移除手抄的阶段与版本号。

### F-07（一般）：SC-01/SC-05 验收口径不闭环与 UAT 套件立项时机待裁定

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` SC-01、SC-05；`docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md` 完成定义
- **问题**：
  1. SC-05 缺少明确的起止计时点，难以复现验收。
  2. SC-01 未明确要求同时检验 manifest 文件与生成 HTML 的双篡改场景（防漂移检验不完整）。
  3. **待裁定**：`UAT-SUITE-REQ0304-CAPABILITY-SHOWCASE` 是在 S2 阶段即建立 `suite.md` 骨架，还是统一延后至 S3 开发阶段立套件。
- **建议**：在 SC-05 补齐明确起止事件定义；在 SC-01 补充“篡改 manifest 或 HTML 任一侧均触发校验失败”的负例要求；明确裁定 UAT 套件骨架立项节点并与 `e2e-ledger.md` 保持一致。

### F-08（一般）：静态 HTML 动态品牌回退与条件启用工具计数口径遗漏

- **位置**：`docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md` §2 D1、D4、开放问题 #4
- **问题**：
  1. 未说明静态 HTML 如何落地 REQ-0261 动态品牌替换，以及离线 `file://` 直接打开时的默认品牌回退机制。
  2. 未明确 `webui/server/mcp/tool-registry.ts` 中标记为 `conditional` 的条件启用工具在门头计数中的口径（计入总数、单列标注还是排除）。
- **建议**：明确静态 HTML 的品牌占位注入机制及离线 `file://` 回退默认值；明确 `conditional` 工具在门头指标与能力清单中的统计与展示口径。

## 3. 逐维度核对表

| 维度 | 结论 | 严重度 | 核心说明 |
| :--- | :--- | :--- | :--- |
| A. 需求与能力边界（问数面 vs 管理面） | 不通过 | 阻断 | `config/wiki/lucy-ops/` 与 `skills/lucy-ops/` 未排除，运维包混入问数面统计（F-03）；白名单未对齐 `tool-registry.ts` 与 `09` R1 契约（F-01） |
| B. 工具真源与安全叙事准确性 | 不通过 | 阻断 | 伪代码字段与 `ToolRegistryEntry` 不匹配，canonical/alias 混用导致漏筛（F-01）；D3 将 `lucy_continue_question` 与 `certified route` 写错事实（F-02） |
| C. Agent 自接入与 REQ-0283 一致性 | 不通过 | 阻断 | 未复用 `mcpEndpoint.ts` 的配置构建与动态 `clientServerName(brandSlug)`，Cursor/tab 与 diff 口径失真（F-04） |
| D. 术语与文案规范合规 | 不通过 | 阻断 | 使用禁用文案「技能」、缺失 `Terminology Compliance` 小节、保留只读面死枚举（F-05） |
| E. 配套治理与文档闭环 | 不通过 | 阻断 | Plan、backlog、`e2e-ledger.md`、`v0.45.0-scope.md` 四处 S2 状态未同步或违反防手抄规则（F-06） |
| F. 验收可执行性与边界细节 | 有缺口 | 一般 | SC-05 缺起止计时点、SC-01 缺双篡改验证、UAT 骨架立项节点待裁定（F-07）；缺动态品牌离线回退与 `conditional` 工具计数口径（F-08） |
