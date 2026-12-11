# Lucy v0.43 指标双向起跑、Agent 就绪态与变更轻量提示 Spec（Spec 03.5 / Wave 2.5）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.43 指标清单第一批·Wave 2.5） |
| 稳定 ID | REQ-0251（[需求正文](../backlog/entries/REQ-0251-metric-bottom-up-discovery-and-readiness.md)） |
| 版本 | v0.1-draft |
| 日期 | 2026-12-11 |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 委托人批准起草轻量 Wave 2.5 Spec 套件并落盘提交；2026-12-12 定档随 0.43 第一批发布；终稿未确权；未获开发授权；禁止改运行代码；仅限独立分支 `feat/0.43-metric-catalog`，禁止合入 `lucy-v0.42`）；≠ 功能合同收口；≠ 可上线 |
| 目标版本 | v0.43.0（P1 轻量增强·Wave 2.5，第一批） |
| 配对 Plan | [`lucy-20261211-metric-bottom-up-discovery-and-readiness-plan.md`](../plans/lucy-20261211-metric-bottom-up-discovery-and-readiness-plan.md) |
| 前置依赖 | REQ-0240（[Spec 01](lucy-20261211-metric-catalog-schema-spec.md)）、REQ-0241（[Spec 02](lucy-20261211-metric-webui-form-spec.md)）、REQ-0242（[Spec 03](lucy-20261211-metric-binding-mcp-spec.md)） |
| 实施主体 | Lucy：`webui/shared/metric-schema.ts` + `webui/server/metrics.ts` + `webui/server/proxy/metric-tools.ts` + `webui/src/pages/Metrics.tsx` / `MetricDrawer.tsx` / `MetricDiscoverModal.tsx`。不改 `lucy_query` 执行引擎、不接入 `publish-coordinator.ts`、不改 `semantic-layer/` |
| 授权边界 | 2026-12-11 委托人仅批准起草并提交本 Spec 套件；2026-12-12 定档随 0.43 第一批发布；终稿确权（S2）与开发授权（S3）另行发放；未获授权前严禁修改运行代码 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位与内容规格」「WebUI 新建／改版页」 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在保持 Wave 1/Wave 2 轻量级架构与零运行时耦合的前提下，补齐三项增量能力：（1）Bottom-Up 语义层只读发现接口 `GET /api/metrics/discover` 与 `/metrics` 弹窗一键纳管为 `draft + bound` 草稿；（2）在既有 `MetricBindingSchema` 增量扩展可选 `granularity` / `scope` 字段，并在 `lucy_metric_search` / `lucy_metric_read` 透出实时派生 `readiness`（`query_ready` / `glossary_only` / `needs_attention`）及既有 `ai_context.caveats` 摘要；（3）在 `MetricDrawer` 编辑已认证指标的核心公式/绑定字段时提供非阻断复核提示与可选降级为草稿开关。
- 本条出口：SC-01–SC-10（后端 API/MCP 单测 + 前台浏览器 Playwright 交互验证 + `npm run lint:design-system` 通过 + `npm run lint:spec-docs` 通过）。
- 不在本条出口：新增独立持久化候选表或新侧边栏路由、修改 `lucy_query` 执行引擎或自动改写 SQL、解析外部异构 YAML、跨表复合指标派生、多人审批工作流、`evals/` 与审计回流飞轮（归 Spec 04 / `REQ-0243`）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and inherits Spec 01 / Spec 02 / Spec 03 terminology.

New terms:

- 从语义层发现（`Discover from Semantic Layer`）：`/metrics` 页头次按钮与弹窗标题，用于扫描未纳管的语义层度量并导入为 `draft + bound` 草稿。
- 问数就绪态（`readiness`：`query_ready` / `glossary_only` / `needs_attention`）：MCP 只读工具实时派生的消费就绪态，用于区分可直接查数、仅口径参考、需人工关注三类状态。
- 统计粒度 / 适用范围（`granularity` / `scope`）：`binding` 下的可选路由提示字段，帮助 Agent 区分同名同域指标的粒度与业务范围。

Forbidden:

- 把「从语义层发现」称为「自动同步发布」「双向写回语义层」或「自动认证」。
- 把 `glossary_only` 指标描述为「可直接执行取数」。
- 在 Schema 中重复新增顶层 `caveats` 字段（统一复用既有 `ai_context.caveats`）。

所有技术标识（`connection`、`source`、`measure_ref`、`readiness`、`granularity`、`scope`）在页面 DOM 中必须带 `translate="no"`。

## Design System Compliance

### Referenced Specs

- [`webui/docs/design-system/25-new-page-blueprint.md`](../../webui/docs/design-system/25-new-page-blueprint.md)
- [`webui/src/components/ui/`](../../webui/src/components/ui/)（复用既有 Button / Modal / Checkbox / Input / Badge / Alert 原语）
- [`docs/specs/lucy-20261211-metric-webui-form-spec.md`](lucy-20261211-metric-webui-form-spec.md)（Spec 02 基准交互合同）

### What This Change Follows

- [ ] 不新增侧边栏路由，不改变 `/metrics` 一级主表 + 侧滑抽屉的信息架构。
- [ ] `/metrics` 页头动作组保持仅「新建指标」为 primary，「从语义层发现」与「导入 CSV / Excel」均为次按钮；弹窗与抽屉各自最多一个 primary 按钮。
- [ ] 复用 `webui/src/components/ui/` 原语与 Token，提交前通过 `npm run lint:design-system`。
- [ ] 遵循 `button-feedback-honesty`：导入与保存提交中禁用防重，失败就地展示诚实错误。

### Exceptions (If Any)

- 无。

### Follow-up Needed

- 无导航 IA 变更（复用 Spec 02 已确认的 `/metrics` 路由与页面壳层）。

## 交互合同

- 路由：/metrics
- 基准页：/skills
- 一件事：在现有指标清单页中支持从语义层只读发现未纳管度量并批量导入为草稿，同时在抽屉内维护可选粒度/范围提示并在修改已认证指标核心绑定时获得非阻断复核提醒。
- 状态：首访：与 Spec 02 一致，空态除新建与 CSV 导入外可点击「从语义层发现」扫描已有语义层度量；空：语义层无未纳管度量时弹窗内写明「当前语义层度量均已纳管或暂无可用度量」；加载：弹窗打开与筛选刷新期间展示列表骨架态；错误：`/api/metrics/discover` 失败或返回 `degraded: true` 时在弹窗面板内写明原因并提供重试，不阻塞 `/metrics` 主表与手工录入；0 条：弹窗搜索无命中时写明当前关键词无匹配候选并提供清空搜索；成功：弹窗按连接/源表展示未纳管度量列表，勾选后一键导入为 `draft + bound` 并刷新主表；部分：批量导入若存在重名冲突或校验失败行，在结果摘要中分列展示已导入与跳过原因，绝不覆盖既有 `certified` 条目。
- 主动作：页头仅「新建指标」为 primary，「从语义层发现」为次按钮；发现弹窗内仅「导入为草稿（N）」为 primary；抽屉内保持原有「保存」为 primary，已认证变更提示条仅提供非阻断勾选不阻断保存。不做自动认证、不做写回语义层文件。
- 决定信息：发现弹窗每行展示 `connection`、`source`、`measure_ref`、度量描述与建议的 `domain.name`；抽屉折叠区展示可选 `granularity` 与 `scope`；已认证变更提示条明确列出被修改的核心字段名称。
- 术语：本条新增「从语义层发现」「问数就绪态」「统计粒度 / 适用范围」（已登记于本 Spec Terminology Compliance），其余沿用 Spec 01–03 与已登记术语。
- 台账：无新台账
- 状态维度：导入后的条目固定落入 `draft`（治理状态）+ `bound`（绑表进度），治理状态（草稿 / 已认证 / 已废弃）与绑表进度（未绑表 / 部分绑定 / 已绑表）相互独立展示，同一状态维度不得互相否定。

## 元素清单

- E1｜/metrics｜首访｜页头动作组次按钮「从语义层发现」（仅 Admin 可见）与首访空态入口｜首访目录为空时除新建与 CSV 导入外可直接触发语义层发现，不抢占「新建指标」primary 位置，Ops 角色按既有只读规则隐藏
- E2｜/metrics｜加载｜发现弹窗请求 `/api/metrics/discover` 期间展示加载骨架态｜加载期间保留搜索输入框与关闭按钮可用
- E3｜/metrics｜空｜语义层无未纳管度量时弹窗面板内展示空态说明｜写明全部度量已纳管或语义层暂无度量，无报错弹窗
- E4｜/metrics｜错误｜发现接口失败或 `degraded: true` 时弹窗内展示诚实错误条与重试按钮｜不阻塞 `/metrics` 主表浏览与手工新建
- E5｜/metrics｜0 条｜发现弹窗内按连接或关键字筛选无命中时展示空结果说明｜提供一键清空筛选恢复候选列表
- E6｜/metrics｜成功｜候选度量勾选列表与「导入为草稿」主按钮｜每行展示 `connection`/`source`/`measure_ref`/描述/建议 `id`（技术标识带 `translate="no"`），确认后落盘 `draft + bound` 并刷新主表
- E7｜/metrics｜部分｜批量导入结果摘要条｜清晰列出成功导入条数与跳过冲突/无效条数，不静默覆盖既有条目
- E8｜/metrics｜决定信息｜`MetricDrawer` 折叠区新增可选「统计粒度（`granularity`）」与「适用范围（`scope`）」输入框｜可选填写，不增加基础口径 4 项必填负担
- E9｜/metrics｜主动作｜`MetricDrawer` 编辑 `certified` 指标核心公式/绑定字段时的非阻断复核提示条｜列出变更的核心字段并提供可选「保存时降级为草稿（`draft`）待复核」复选框，不强制阻断保存

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 1. 增量数据契约（`webui/shared/metric-schema.ts`）

保持 `schema_version: 1` 完全向后兼容，不改变既有必填字段，仅在 `MetricBindingSchema` 增量新增 2 个可选轻量路由提示字段：

| 字段路径 | 类型 | 约束 | 用途 |
|---|---|---|---|
| `binding.granularity` | `string?` | trim，长度 `<= 64` | 声明该绑定对应的统计粒度（如 `日`、`月`、`订单行`），辅助 Agent 区分同名不同粒度指标 |
| `binding.scope` | `string?` | trim，长度 `<= 200` | 声明该绑定默认覆盖或排除的业务范围（如 `仅含已支付且未取消订单`） |

> 避坑提示统一复用既有 `ai_context.caveats`（已在 `MetricAiContextSchema` 定义，最多 20 条、单条 ≤ 500 字符），**不在顶层或 `binding` 重复定义 `caveats`**。

## 2. Bottom-Up 语义层只读发现契约（`webui/server/metrics.ts`）

### 2.1 `GET /api/metrics/discover`

- **权限**：治理只读（Admin / Ops）。
- **查询参数**：`connection`（可选精确过滤）、`q`（可选大小写不敏感匹配 `source`、`measure_ref`、度量标题/描述）、`limit`（默认 `100`，上限 `200`）。
- **只读扫描逻辑**：
  1. 复用既有只读语义层缓存（同 `/api/metrics/binding-options`），遍历所有可用 `(connection, source, measure)`。
  2. 加载当前指标清单，收集所有 `governance.status !== "deprecated"` 且 `binding.status !== "unbound"` 指标已引用的规范化三元组 `(connection, source, measure_ref)`。
  3. 过滤掉已被引用的 measure，仅返回**尚未纳管**的候选 measure，每项包含：`connection`、`source`、`measure_ref`、`label`、`description`、`type`、`suggested_domain`（默认 `general` 或由连接/表前缀派生）、`suggested_name`（复用 `suggestMetricName`）、`suggested_display_name`。
  4. **降级策略**：语义层目录不存在或读取异常时，返回 `200 { items: [], totalUnbound: 0, degraded: true, message }`，绝不抛出 500 阻断管理面。

### 2.2 `POST /api/metrics/discover/import`

- **权限**：治理写（Admin）。
- **请求体**：`{ items: Array<{ connection, source, measure_ref, domain, name, display_name, description?, owner }> }`（单次上限 `100` 条，超限返回 `413`）。
- **落盘规则**：
  - 复用既有按 `domain` 加锁与原子写盘（`metric-store.ts`），不调用 `publish-coordinator.ts` 或 `ktx` 重载。
  - 每条导入项固定写入 `governance.status = "draft"`、`binding.status = "bound"`（带 `connection`、`source`、`measure_ref`）；若 `description` 留空则回退填充语义层度量描述或「待补充业务口径说明」。
  - 冲突保护：已存在相同 `id` 时一律跳过并在返回报告 `{ imported, skipped, invalid }` 中标记 `conflict`，绝不覆盖既有条目（尤其是 `certified`）。

## 3. MCP 就绪态与路由提示契约（`webui/server/proxy/metric-tools.ts`）

不新增 MCP 工具名，不放宽 Feature Flag（`LUCY_METRICS_MCP_ENABLED`）与既有对象级 ACL（`canAccessMetricWithPermissions`），仅对既有 `lucy_metric_search` 与 `lucy_metric_read` 的返回结构做向后兼容增强：

### 3.1 `readiness` 实时派生规则（不落盘）

仅对通过 `governance.status === "certified"` 与对象级 ACL 过滤后的可见指标计算：

| `readiness` 值 | 判定条件 | 面向 Agent 的语义 |
|---|---|---|
| `query_ready` | `binding.status === "bound"` 且无 `broken_link` | 业务口径已认证、已绑定健康语义层度量，可直接按绑定指引取数 |
| `glossary_only` | `binding.status === "unbound"` | 业务口径已认证但尚未绑表，仅供口径解释参考，不得臆造物理表 |
| `needs_attention` | `binding.status === "partial"` 或存在 `broken_link` | 已认证但绑定不完整或语义层引用的表/度量已失效，使用前须向用户提示风险 |

### 3.2 `lucy_metric_search` 与 `lucy_metric_read` 增量字段

- **`lucy_metric_search`**：
  - 每条 `items[]` 增量返回 `readiness`；当 `binding.status !== "unbound"` 时可选返回 `granularity`、`scope`（`unbound` 指标严格不返回任何物理绑定相关字段，维持零侧信道）；当 `ai_context.caveats` 非空时返回 `caveats`（最多前 3 条摘要，单条截断 ≤ 120 字符）与 `caveatsCount`。
  - 排序规则更新：相关度得分 `score` 降序 → `readiness` 优先级（`query_ready` > `glossary_only` > `needs_attention`）→ `id` 字典序。
- **`lucy_metric_read`**：
  - `data` 增量返回 `readiness`；既有 `binding`（已含可选 `granularity`、`scope`，`unbound` 时仍裁剪为 `{ status: "unbound" }`）与完整 `ai_context.caveats` 原样保留。

## 4. 已认证指标核心字段变更轻量提示（`MetricDrawer.tsx`）

- **触发条件**：编辑态下，指标原始状态为 `governance.status === "certified"`，且本次表单脏数据修改了以下任一核心字段：`business_formula`、`binding.connection`、`binding.source`、`binding.measure_ref`、`binding.expression.sql`、`binding.default_segments`。
- **交互行为**：
  - 在抽屉底部操作区上方展示非阻断提示条，列出本次改动的字段名，提醒操作人变更会影响线上 AI 问数口径。
  - 提供复选框「保存时同步降级为草稿（`draft`）待复核」（默认未勾选，避免打断快速微调；勾选后提交 `PUT /api/metrics/:id` 时将 `governance.status` 置为 `draft`）。
  - 仅修改 `synonyms`、`ai_context`、`description`、`granularity`、`scope` 等补充说明类字段时不触发该提示。

## 5. 核心流程（伪代码）

```text
# ---- Bottom-Up 只读发现 ----
on GET /api/metrics/discover (connection?, q?, limit = 100):
  semantic = readSemanticLayerOverlaySummariesReadOnly(contentPaths)
  if semantic.degraded:
    return 200 { items: [], totalUnbound: 0, degraded: true, message: semantic.message }
  catalog = loadMetricCatalog(contentPaths)
  boundKeys = set(
    normalizeTriple(m.binding.connection, m.binding.source, m.binding.measure_ref)
    for m in catalog.metrics
    if m.governance.status != "deprecated" and m.binding.status != "unbound" and m.binding.measure_ref
  )
  candidates = [
    toCandidate(measure) for measure in semantic.measures
    if normalizeTriple(measure.connection, measure.source, measure.name) not in boundKeys
    and matchesFilter(measure, connection, q)
  ]
  return 200 { items: candidates.slice(0, clamp(limit, 1, 200)), totalUnbound: candidates.length, degraded: false }

# ---- MCP readiness 派生 ----
function computeMetricReadiness(metric, isBrokenLink):
  if metric.binding.status == "unbound":
    return "glossary_only"
  if metric.binding.status == "bound" and not isBrokenLink:
    return "query_ready"
  return "needs_attention"
```

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | Agent 需自行组合 `bindingStatus` 与 `bindingHealth` 判断指标能否查数，易在 `unbound`/`broken_link` 场景误判 | MCP 返回直接给出 `readiness`（`query_ready`/`glossary_only`/`needs_attention`）、粒度/范围提示及 `caveats` 摘要，`query_ready` 排序优先 | ↑ | SC-04、SC-05、SC-06 | — |
| P2 治理方 | 只能 Top-Down 手工录入或 CSV 导入再逐条绑表；改已认证指标公式时无提醒 | 可从语义层一键发现未纳管度量导入为 `draft + bound` 草稿，补齐口径即可认证；改已认证核心字段有非阻断降级草稿选项 | ↑ | SC-01、SC-02、SC-03、SC-07 | — |
| P3 运维方 | 需关注新能力是否引入新数据库、重发布或额外后台轮询 | 零新存储、零后台轮询、零侧边栏改动，发现接口复用既有只读缓存并自带降级 | ＝ | SC-08、SC-09 | — |
| P4 管理层 | 难以直观推动已有数仓/语义层指标快速纳入统一治理清单 | 通过 Bottom-Up 发现缩短冷启动周期，提升「已认证 + 已绑表」占比 | ↑ | SC-02、SC-04 | — |

## 7. 验收与完成定义（SC-01–SC-10）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | `MetricBindingSchema` 接受可选 `granularity` / `scope` 并向后兼容存量 YAML；超长输入返回 `400` | 后端单测 |
| SC-02 | `GET /api/metrics/discover` 仅返回未被非 `deprecated` 指标引用的语义层 measures；语义层不可用时降级返回 `200 { degraded: true }` 不报 500 | 后端单测 |
| SC-03 | `POST /api/metrics/discover/import` 批量落盘为 `draft + bound`，已存在 `id` 跳过不覆盖（尤其保护 `certified`），超 100 条返回 `413` | 后端单测 |
| SC-04 | `lucy_metric_search` 与 `lucy_metric_read` 准确派生 `readiness`（`query_ready` / `glossary_only` / `needs_attention`），并按 `score` → `readiness` → `id` 排序 | 后端单测 |
| SC-05 | `lucy_metric_search` 透出 `granularity`/`scope`（仅非 `unbound`）及 `ai_context.caveats` 摘要；`unbound` 指标零物理表字段泄露，未授权/未认证指标维持零侧信道 | 后端单测 |
| SC-06 | 前台浏览器在 `/metrics` 点击「从语义层发现」完成勾选导入为 `draft + bound` 并即时刷新列表，记录首屏与弹窗交互耗时 | Playwright 浏览器验证 |
| SC-07 | 前台浏览器在 `MetricDrawer` 编辑 `certified` 指标核心公式/绑定字段时出现非阻断提示条，勾选降级草稿保存后状态变为 `draft`，不勾选则保持 `certified` | Playwright 浏览器验证 |
| SC-08 | `npm run lint:design-system` 通过，新增技术字段 DOM 含 `translate="no"` | 门禁 |
| SC-09 | 本 Spec 差分不修改 `lucy_query` 执行链、`publish-coordinator.ts` 与 `semantic-layer/` 文件，不新增侧边栏路由 | 差分检查 |
| SC-10 | `npm run lint:spec-docs` 通过 | 门禁 |

## 8. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 裁定／默认倾向 |
|---|---|---|---|
| O1 | 修改 `certified` 指标核心计算/绑定字段时，「保存时降级为草稿（`draft`）」复选框默认状态？ | A. 默认不勾选（仅提示，不打断轻量运维微调）；B. 默认勾选（偏严治理，需主动取消才保持 `certified`） | 默认倾向 **A**（轻量起步，待 S2 确权裁定） |
| O2 | `GET /api/metrics/discover` 是否默认自动过滤掉已在 `deprecated` 指标中引用过的 measure？ | A. 不忽略 `deprecated`（允许重新发现并纳管）；B. 忽略已由 `deprecated` 引用的 measure | 默认倾向 **A**（避免旧废弃条目永久锁死新指标纳管，待 S2 确权裁定） |

## 9. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-11 | 初版草案落盘：承接双向起跑（Top-Down + Bottom-Up）与认证就绪态共识，定义轻量 Wave 2.5 契约（`REQ-0251`），对齐既有 `metric-schema.ts` 与 `metric-tools.ts` |
| v0.1-draft-r2 | 2026-12-11 | 编号由 `REQ-0246` 顺延为 `REQ-0251`，规避与 `lucy-v0.42` 多引擎需求稳定 ID 冲突；内容不变 |
