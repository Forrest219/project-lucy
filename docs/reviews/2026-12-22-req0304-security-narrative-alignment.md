# REQ-0304 安全叙事逐条对齐核查清单

- **关联需求**：REQ-0304「Lucy 能力总览与 Agent 自接入体验」（`v0.45.0`）
- **核查对象**：`docs/user-guide/capabilities.html` 安全边界叙事（L1–L4 + 管理面 1 句边界声明）
- **核查日期**：2026-12-22
- **核查基线**：
  - `webui/server/mcp/tool-registry.ts`（`TOOL_REGISTRY_VERSION = "mcp-tool-registry-v1"`）
  - `webui/docs/07-mcp-auth-proxy-spec.md`（v1.5）
  - `webui/docs/08-mcp-audit-question-tracing-spec.md`（v0.7）
  - `webui/docs/09-lucy-r1-mcp-tool-contract.md`（v0.2）
  - `REQ-0200`（工具级与多态静态子动作鉴权前置）

## 1. 逐条核查表（页面文案 vs 规范与代码真源）

| 层级 | `capabilities.html` 页面核心表述 | 规范 / 代码真源依据 | 对齐结论 | 偏差与禁用表述红线 |
|---|---|---|---|---|
| **L1 只读数据面硬锁** | 问数面向外部 Agent 暴露的 15 个 canonical 工具均为只读（`write: 0`）；原始 SQL（`sql_execution` 等 6 个基线工具）列入代码级绝对拒绝清单，不接受绕过与 DDL/DML 写入。 | - `tool-registry.ts`：15 个 `domain ∈ {"data","context"}` 且 `toolClass !== "ControlPlane"` 工具无任何 `write: true`；`ABSOLUTE_DENY_BASELINE_TOOLS` 含 6 项（`sl_query`、`sl_read_source`、`sql_execution`、`sql_dialect_notes`、`memory_ingest`、`memory_ingest_status`）。<br>- `09-lucy-r1-mcp-tool-contract.md` §1、§3（`_meta.lucy.guardrails.writeOperationsAllowed: false`、`rawSqlAllowed: false`）、§4（`raw_query_forbidden`）、§5（`lucy_query` 拒绝 raw SQL/DDL/DML）。<br>- `07-mcp-auth-proxy-spec.md` §3、§5.1（`sql_execution` 属代码级 AbsoluteDeny，YAML 配置无法解除）。 | **对齐** | 禁止将问数页表述为“支持写入/自助改数”；步骤风险徽章仅允许 `只读（元数据）` 或 `只读（数据行）`，严禁出现 `写入`/`写操作`。 |
| **L2 鉴权前置与行列/口径门禁** | 每次 MCP 调用均先经过服务端 Token 校验与 ACL 前置裁决（早于参数校验），再叠加表/行级策略（`tableSelectors` / `row_policy`）与口径歧义门禁；业务 Skill 与提示词仅作引导，不具备安全边界效力。 | - `07-mcp-auth-proxy-spec.md` §3（Skill 与 `initialize.result.instructions` 不具安全边界效力，最终由 `acl.check()`/`authorizeAndRewrite` 与 `tools/list` 改写裁决）、§4.2（401 Token SHA-256 校验 → `tools/list` 过滤 → `tools/call` `acl.check`）、§4.5（撤销发送屏障 `narrowAuthorization`）、§5.1.1/5.1.3（Role `tableSelectors` 与 `scoped`/`row_policy`）、§6.1（双重授权 fail-closed）。<br>- `REQ-0200`：工具级与多态静态子动作鉴权前置早于参数校验。<br>- `source_ambiguity_gate`（P0-3 / REQ-030-024）与 `caliber_binding`（P0-1 / REQ-030-027）。 | **对齐** | 禁止暗示“靠 Skill/Prompt 约束即可保证安全”或“鉴权在参数校验之后执行”。 |
| **L3 问询预算与受控续查** | 元数据与取数工具按预算层级计费并受并发上限约束（如 `LUCY_QUERY_MAX_INFLIGHT=4` 与 `defaultLimit`/`maxLimit`）；单轮额度耗尽返回 `question_budget_exhausted`，需经 `data_session_continue`（旧别名 `lucy_continue_question`）受控续查。 | - `tool-registry.ts`：`budgetTier` 明确区分 `"none"` / `"metadata"` / `"query"`；`data_session_continue`（legacy alias `lucy_continue_question`）用于受控续查。<br>- `09-lucy-r1-mcp-tool-contract.md` §5（`lucy_query` `defaultLimit`/`maxLimit`、`LUCY_QUERY_MAX_INFLIGHT=4`、`query_concurrency_exceeded`，以及预算门禁约束）。<br>- P1-12 / REQ-030-033（`question_budget_exhausted` 与续查开档机制）。 | **对齐** | 禁止将续查描述为“无上限无限拉数”或宣称客户端可自行绕过预算上限。 |
| **L4 全链路审计留痕** | 每次放行与拒绝均写入服务端审计表与权限快照，附带策略版本、来源追踪与对话归因分级，并执行隐私脱敏与保留期治理。 | - `07-mcp-auth-proxy-spec.md` §5.2（`access_log`、`permission_snapshots`、`auth_failure_log`，`auditMeta` 携带 `policyVersion`/`capabilityDigest`）。<br>- `08-mcp-audit-question-tracing-spec.md` §5.1–§5.3（`access_log_sources`、`conversation_turns`、`inferred_turns`）、§8.1–§8.2（`lucy_begin_question` 与归因分级 `explicit/high`、`session_bound/high`、`identity_inferred/low`、`unassigned/none`）、§10（隐私脱敏与保留期）。<br>- `09-lucy-r1-mcp-tool-contract.md` §3（`_meta.lucy.provenance`）、§4（拒绝 `decision_reason` 落盘 `access_log`）。 | **对齐** | 禁止宣称“100% 精确归因所有匿名会话”；须如实保留会话/身份归因分级口径。 |
| **管理面边界（1 句声明）** | 控制面工具（`gov_*` 管理工具与 `obs_*` 观测探针）归属独立控制面，不在问数面开放，亦不在能力总览页展开。 | - `tool-registry.ts`：`domain: "governance"`（6 个 `gov_*`，其中 4 个 `write: true`）与 `domain: "observe"`（4 个 `obs_*` 只读探针）均标记 `toolClass: "ControlPlane"`。 | **对齐** | 严禁在 `capabilities.html` 中枚举任何 `gov_*` / `obs_*` 具体工具名或展示 `lucy-ops/` 运维目录。 |

## 2. 自动化门禁覆盖确认

- `scripts/gates/capability-manifest.mjs` 已在生成与漂移校验阶段强制执行：
  1. 仅从 `tool-registry.ts` 收录 `domain ∈ {"data","context"}` 且 `toolClass !== "ControlPlane"` 的工具，并断言 `writeCount === 0`；
  2. 显式排除 `skills/lucy-ops/` 与 `wiki/lucy-ops/`，并禁止读取 `config/wiki/`；
  3. 对生成的 `capabilities.html` 执行负向内容扫描（不得泄露 `lucy-ops`、`gov_*` 具体工具名、`obs_*` 具体工具名或写入类风险徽章）。
- 对应负向单测由 `scripts/gates/capability-manifest.test.mjs` 覆盖。
