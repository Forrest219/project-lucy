# Wave 5 多 Agent 执行计划（`main` `662110f1` 之后：现场销项 + P1 小项并行收口）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-20（Asia/Shanghai） |
| 仓库基线 | `main` @ `662110f1c89c0c7ebe705676147699fd09993a47`（`PR #173`/`#174`/`#175` 已合入） |
| 状态 | 已启动 4 条独立 worktree 分支（Agent A–D）与 QA 现场复验轨道 |
| 授权边界 | 仅限本计划列明的 4 条独立分支与 QA 现场复验；不改 `main`；保持 `LUCY-030/032/007/008` 与 `REQ-0288`（Phase 0 未齐）不动；`REQ-0227` 严禁引入 embedding 模型 |
| 验收 | §2 各 Agent DoD（`npm run typecheck` exit 0 + Node `v24.14.1` 定向 vitest 全绿 + 独立 PR） |

> 创建日期：2026-12-20（Asia/Shanghai）
> 仓库基线：`main` @ `662110f1c89c0c7ebe705676147699fd09993a47`（**P0 代码合入率 `9/9` = 100%**；`PR #173`/`#174`/`#175` 已合入）
> 台账基线：Nutstore `BUG-TRACKER.md`/`.csv`（37 条：`待验证` 18、`已确认` 10、`待核对` 3、`待代码修复` 2、`修复中` 2、`调查中` 1、`待复核` 1、`已关闭` 0）
> 配对销项清单：[2026-12-20 `662110f1` 现场复验与销项 Runbook](../runbooks/20261220-v662110f1-field-verification-closure-runbook.md)

---

## 0. 开工前置与强约束

1. **主工作树隔离提醒**：`/Users/forrest/GitHub/project-lucy` 当前在 `docs/wave4-s2-decisions-and-handoff` 且暂存区有 6 个无关文件（`.github/workflows/spec-pmo-canvas.yml`、`docs/access-control/README.md`、`docs/access-control/roles-and-permissions-one-pager.md`、`package.json`、`scripts/pm/export-spec-graph.mjs`、`webui/server/admin/role-templates.ts`）。**每个 Agent 必须从 `main`（`662110f1`）新建独立 worktree/分支**，不得直接提交到 `main`，不得混入那 6 个暂存文件。
2. **宿主运行环境**：跑 vitest 请显式使用 Node `v24.14.1`（`PATH=/Users/forrest/.local/node-current/bin:$PATH`），避免宿主默认 Node 22 的 `better-sqlite3` ABI 冲突。
3. **严守 `AGENTS.md` 与既定裁定**：
   - 保持暂缓/待定项不动：`LUCY-030`（`REQ-0231`）、`LUCY-032`（`REQ-0247`）、`LUCY-007`/`008`；
   - **`REQ-0288`（Phase 0）**在 QA 补齐三笔查询对齐证据前，不得改动运行代码；
   - **`REQ-0227`（`LUCY-029`）**严禁引入 embedding 模型（Lucy 核心检索为 `sqlite-fts5`）；
   - 没有现场/实测通过证据，不得把台账推进到 `已关闭`。

---

## 1. 目标与多 Agent 并行分工（4 条独立泳道）

| Agent | 独立分支（基于 `main` `662110f1`） | 任务范围 | 依赖 / 风险 |
|---|---|---|---|
| **Agent A**（小修快赢） | `fix/lucy004-filter-value-source-check` | **`LUCY-004`**：来源检查误把过滤值中的表名当来源引用。核查 `webui/server/proxy/caliber-binding.ts`（`parseFilterStringField`）、`schema-prefixed-field-reference.ts`、`mcp-proxy.ts:3185`，将来源识别严格限定在语法来源位置，过滤值字符串不参与来源解析 | 低风险；无外部依赖；须补单测（过滤值含表名放行 + 真来源歧义仍拦截） |
| **Agent B**（回归补全） | `fix/lucy016-f03-preview-deferred` | **`LUCY-016`（F03）**：单表 `deferred` 被 preview 吞掉。补正式 HTTP/UI 断言与 preview 透传 `deferred` 回归；核查 `webui/server/__tests__/upgrade-fix-regressions.test.ts` 中 `P1-57-SK1`～`SK4` 是否可在不扩范围的前提下恢复或拆清边界 | 低-中风险；不得放宽既有预算上限 |
| **Agent C**（评测基线） | `docs/req0227-fts5-zh-baseline` | **`LUCY-029` / `REQ-0227`**：仅针对 **`sqlite-fts5`** 中文分词与召回建立最小评测集（建议 20–30 条中文问数真实查询词），跑出当前 `unicode61` 分词下的 Recall@5 / MRR 基线报告与分词方案对比（如 `trigram` / 中文分词器）；**不引入 embedding 模型、暂不改生产检索代码** | 低风险；纯评测与方案文档 |
| **Agent D**（模板与文档收尾） | `fix/f04-demo-order-year-and-docs` | ① **`F-04`**：补齐 demo 模板 `_schema/dataforai.yaml` 中 `superstore_orders.order_year` 缺失声明（若在模板目录），并复跑纯明细回归；② **文档对齐**：核对 `PR #172`（Wave 3）合入状态，将 `f7e280b3`（Wave 4 裁定与计划）与本 Wave 5 计划对齐提交 | 低风险；模板变更须确认不破坏 `row-policy-ac-p1.test.ts` |

### 独立 QA / 现场轨道（与 Agent A–D 并行）

- **现场复验与销项**：严格按 [2026-12-20 `662110f1` 现场复验与销项 Runbook](../runbooks/20261220-v662110f1-field-verification-closure-runbook.md) 逐项验证 18 条 `待验证` 项，回传原始证据后由 Gemini 批量核对并把通过项推进为 **`已关闭`**。
- **`REQ-0288` Phase 0 催办**：补齐失败 `12:00:55–12:01:29`、成功 `14:17:01`、失败 `14:19:53` 三笔查询的 KTX 发出时间、SQL 指纹、后端查询 ID、错误码与取消方。

---

## 2. 验收出口与完成定义（DoD）

- **Agent A**：`npm run typecheck` exit 0 + Node `v24.14.1` 定向 vitest 全绿；过滤值含表名不再误拦、真实跨源歧义仍拦截；独立 PR。
- **Agent B**：`npm run typecheck` exit 0 + Node `v24.14.1` 定向 vitest 全绿；preview 明确透传 `deferred` 且不再吞空结构；独立 PR。
- **Agent C**：产出可复现的 `sqlite-fts5` 中文召回评测脚本与基线数据（`Recall@5`、`MRR`），不含任何 embedding 依赖；独立 PR。
- **Agent D**：demo 模板 `superstore_orders` 纯明细不再因 `order_year` 编译失败，相关单测全绿；Wave 4/5 计划文档索引通过 `npm run lint:spec-docs`。

---

## 3. 交给 Claude Code 的并行启动指令

```text
请严格按 /Users/forrest/GitHub/project-lucy/docs/plans/lucy-20261220-wave5-multi-agent-execution-plan.md 启动 4 个独立分支（均从 main @ 662110f1 切出，不要动主工作树那 6 个 staged 文件，不要改 main）：
- Agent A：fix/lucy004-filter-value-source-check（LUCY-004）
- Agent B：fix/lucy016-f03-preview-deferred（LUCY-016）
- Agent C：docs/req0227-fts5-zh-baseline（REQ-0227，仅 sqlite-fts5，不引入 embedding）
- Agent D：fix/f04-demo-order-year-and-docs（F-04）

跑测试请显式使用 Node v24.14.1（PATH=/Users/forrest/.local/node-current/bin:$PATH）。
保持 LUCY-030/032/007/008 与 REQ-0288（Phase 0 未齐）不动。完成后汇报各分支 commit SHA、测试通过数及 PR 链接。
```

---

## 4. 风险与边界

- 四条泳道互不依赖，但共用宿主仓库：不得触碰主工作树暂存的 6 个无关文件，不得直接提交 `main`。
- `LUCY-016` 不得放宽既有预算上限；`REQ-0227` 仅评测与文档、严禁引入 embedding 模型、暂不改生产检索代码。
- `F-04` 收口不得破坏 `row-policy-ac-p1.test.ts`；`REQ-0288` Phase 0 三笔证据未齐前不动运行代码。
- 没有现场/实测通过证据，不得把台账推进到 `已关闭`。
- **F-04 执行勘误（Agent D 核实）**：demo 物理表 `superstore_orders`（`examples/docker-demo/mysql/01-init.sql`）无 `order_year` 列；`order_year` 是 overlay `columns:` 中的派生列（`expr: YEAR(order_date)`），按语义层规范不得写入 `_schema/dataforai.yaml` manifest（不虚构物理列）。实际缺陷是 `webui/server/proxy/detail-grain.ts` 将「未在 manifest 声明、但 overlay 带 `expr` 的派生列」误判为 `definition_invalid`（经 `published-plain-mysql-detail.ts` 映射为 `stage=compile, cause=compile_rejected`），应归类为 `complex` 交由完整语义规划路径处理。

