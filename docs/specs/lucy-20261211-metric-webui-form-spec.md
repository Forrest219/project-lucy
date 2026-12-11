# Lucy v0.43 WebUI 轻量指标清单与 Excel 迁移 Spec（Spec 02）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.43 指标清单第一批 2/4） |
| 稳定 ID | REQ-0241（[需求正文](../backlog/entries/REQ-0241-metric-catalog-webui-and-csv-import.md)） |
| 版本 | v1.0 |
| 日期 | 2026-12-11 |
| 阶段 | S3 |
| 状态 | S3｜开发授权已获得（2026-12-12 委托人定档：Wave 1 随 0.43 第一批发布；在独立分支 `feat/0.43-metric-catalog` 实施与验证，禁止合入 `lucy-v0.42`；`/metrics` 导航 IA 已独立确认，Q1–Q6 已通过）；≠ 功能合同收口；≠ 可上线 |
| 目标版本 | v0.43.0（P0 核心能力·Wave 1，第一批） |
| 配对 Plan | [`lucy-20261211-metric-webui-form-plan.md`](../plans/lucy-20261211-metric-webui-form-plan.md) |
| 前置依赖 | REQ-0240 / [`lucy-20261211-metric-catalog-schema-spec.md`](lucy-20261211-metric-catalog-schema-spec.md)（Spec 01） |
| 实施主体 | Lucy：`webui/server/metrics.ts` 独立 Fastify 路由 + `webui/src/pages/Metrics.tsx` 独立指标清单页。不接入 `publish-coordinator.ts` 重发布链路 |
| 授权边界 | 2026-12-11 委托人已独立确认新增 `/metrics` 侧边栏入口并发放 Wave 1 开发授权（S3）；2026-12-12 定档随 0.43 第一批发布，在独立分支 `feat/0.43-metric-catalog` 实施与验证，禁止合入 `lucy-v0.42` |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「导航信息架构变更：委托人独立确认」「WebUI 新建／改版页」 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 WebUI 提供轻量级「指标清单」管理页面与独立 Fastify CRUD API，支持业务人员通过单屏轻量表单录入指标（30 秒内完成）、通过 CSV/Excel 批量导入旧字典生成 `draft` 草稿，并支持数据治理方按需展开折叠区单向只读选择 `semantic-layer/` 源表、`measures`、`segments` 与 `columns` 完成渐进绑表。
- 本条出口：SC-01–SC-12（后端 API 单测 + 真实前台浏览器 Playwright 交互与计时验证 + `npm run lint:design-system` 通过 + `lint:spec-docs` 通过）。
- 不在本条出口：断链巡检告警与 MCP 运行时工具（见 Spec 03）、`evals/` 联动与审计回流（见 Spec 04）、将指标清单接入发布工作台全量同步流、移动端窄屏适配。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and inherits Spec 01 terminology.

New terms:

- 指标清单（`Metric Catalog`）：WebUI `/metrics` 页面主标题与导航提案名。
- 基础口径 / 表与语义绑定（可选） / Agent 避坑与校验（可选）：三区渐进表单的固定分区标题。
- 绑表进度（`unbound` / `partial` / `bound`）：页面展示为「未绑表 / 部分绑定 / 已绑表」。

Forbidden:

- 把 `/metrics` 页面称为「指标平台」「指标中心」「统一计算台」。
- 把「CSV 导入草稿」描述为「自动发布」或「已生效指标」。

所有技术标识（`name`、`connection`、`source`、`measure_ref`、`default_segments`、`eval_case_id`）DOM 节点必须带 `translate="no"`。

## Design System Compliance

### Referenced Specs

- [`webui/docs/design-system/25-new-page-blueprint.md`](../../webui/docs/design-system/25-new-page-blueprint.md)
- [`webui/src/components/ui/`](../../webui/src/components/ui/)（优先复用既有 Button / Input / Select / Drawer / Table / Badge / Tag 原语）
- [`docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md`](lucy-20261128-design-system-enforcement-and-primitives-spec.md)

### What This Change Follows

- [ ] 遵循 `25-new-page-blueprint.md` 的单主表 + 侧滑编辑抽屉（Drawer）布局，不堆砌仪表盘 KPI 卡片。
- [ ] 复用 `webui/src/components/ui/` 原语与 Token，提交前通过 `npm run lint:design-system`。
- [ ] 技术标识字段（`name`、`source`、`measure_ref`、`default_segments`）统一添加 `translate="no"`。
- [ ] 遵循 `button-feedback-honesty`：提交中按钮禁用防重、保存失败就地展示诚实错误并保留用户输入。

### Exceptions (If Any)

- 无。本页不引入自定义图表库或独立色彩体系。

### Follow-up Needed

- **导航 IA 变更（已获委托人独立确认，2026-12-11）**：依据 `AGENTS.md`「导航 IA 变更（强制）」，委托人已独立明示确认在「语义与知识治理」一级分组下新增二级菜单项「指标清单」（路由 `/metrics`），**不嵌入**发布工作台核心三栏流；实际运行时侧边栏代码改动仍须等待 S2 终稿确权与 S3 开发授权后执行。

## 交互合同

- 路由：/metrics
- 基准页：/skills
- 一件事：维护指标清单草稿与认证口径，支持单屏轻量录入、CSV/Excel 批量导入旧字典，以及按需展开折叠区只读绑表。
- 状态：首访：首次进入且目录不存在时展示空态双引导（新建第一条指标与导入旧字典）；空：清单无指标时面板内写明原因并提供双引导入口；加载：首屏与筛选刷新期间列表区展示骨架加载态；错误：列表请求失败时面板内写明原因并提供重试按钮，绑表选项失败时仅在折叠区降级提示不阻塞基础口径保存；0 条：搜索或筛选无命中时写明当前筛选条件无匹配指标并提供一键清空筛选；成功：列表展示指标与治理信息，点击行或编辑打开三区侧滑抽屉；部分：指标处于未绑表或部分绑定态，或 CSV 导入存在跳过冲突行时，通过绑表进度徽章与导入结果摘要标明未完成部分。
- 主动作：页头动作组仅「新建指标」为 primary（「导入 CSV / Excel」为次按钮）；侧滑抽屉与 CSV 导入弹窗各自最多一个 primary 提交按钮；不做将指标清单接入发布工作台全量同步流，不做导入自动发布为已认证指标。
- 决定信息：列表行展示中文名、英文标识、同义词胶囊、业务域、治理状态、绑表进度（含源表与量度引用）、负责人与最近更新时间；抽屉头部展示当前治理状态与绑表进度；导入预检展示有效、冲突与错误条数及具体行原因。
- 术语：本条新增「指标清单」「基础口径 / 表与语义绑定（可选） / Agent 避坑与校验（可选）」「绑表进度」（已登记于本 Spec Terminology Compliance），其余沿用已登记治理控制台术语。
- 台账：无新台账
- 状态维度：治理状态（草稿 / 已认证 / 已废弃）与绑表进度（未绑表 / 部分绑定 / 已绑表）相互独立展示，同一状态维度不得互相否定。

## 元素清单

- E1｜/metrics｜首访｜首次进入且目录不存在时展示空态双引导面板｜提供「新建第一条指标」与「导入旧字典」入口，无报错弹窗
- E2｜/metrics｜空｜清单无指标时展示空态说明面板｜面板内写明当前尚无指标记录，并展示双引导入口
- E3｜/metrics｜加载｜首屏加载与筛选刷新期间列表区展示骨架态｜列表刷新期间保持搜索与筛选输入内容不丢失
- E4｜/metrics｜错误｜列表请求失败时面板内错误条与重试按钮；绑表选项失败时折叠区降级提示｜面板内写明失败原因并提供重试；绑表选项异常不阻塞基础口径纯文字保存
- E5｜/metrics｜0 条｜搜索或筛选无命中时展示空结果说明面板｜面板内写明当前筛选条件无匹配指标，并提供一键清空筛选
- E6｜/metrics｜成功｜指标清单表格、三区渐进编辑抽屉与 CSV/Excel 导入弹窗｜点击行或编辑打开侧滑抽屉，4 项必填即可保存草稿，折叠区按需只读级联绑表
- E7｜/metrics｜部分｜未绑表/部分绑定徽章与 CSV 导入结果摘要｜清晰标注尚未绑表或部分绑定的指标，以及导入时被跳过的已认证冲突条目与错误行
- E8｜/metrics｜主动作｜页头「新建指标」primary 按钮、抽屉保存 primary 按钮与导入确认 primary 按钮｜同一动作组最多一个 primary，提交中禁用防重，不做自动发布或接入发布工作台同步流
- E9｜/metrics｜决定信息｜指标行核心列（中文名、英文标识、同义词、业务域、治理状态、绑表进度、负责人、更新时间）与导入预检汇总｜所有技术标识带不翻译属性，抽屉顶部同步展示当前治理状态与绑表进度

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 1. 后端 API 契约（`webui/server/metrics.ts`）

所有接口独立挂载于 Fastify，使用按 `domain` 粒度的写锁（参照 `wiki-write-queue.ts` / `ktx-yaml-write-lock.ts` 思路）与 Spec 01 的原子写盘，**不调用** `publish-coordinator.ts`、`ktx-mcp-reload.ts` 或 `content-mirror.ts`。

| Method & Path | 用途 | 权限要求 | 关键行为与约束 |
|---|---|---|---|
| `GET /api/metrics` | 列出指标清单 | 治理只读（Admin / Ops） | 支持查询参数 `domain`、`status`、`bindingStatus`、`q`（大小写不敏感匹配 `display_name`/`name`/`synonyms`/`description`）；目录不存在返回 `{ items: [], domains: [], counts: { total: 0, certified: 0, bound: 0 } }` |
| `GET /api/metrics/:id` | 获取单条指标详情 | 治理只读（Admin / Ops） | 按 `id`（`<domain>.<name>`）返回完整 `LucyMetricItem`；不存在返回 `404` |
| `POST /api/metrics` | 新建单条指标 | 治理写（Admin） | 用 `metric-schema.ts` 校验；自动补全 `id` 与 `updated_at`；重复 `id` 返回 `409`；校验失败返回 `400 { error, issues }` |
| `PUT /api/metrics/:id` | 更新单条指标 | 治理写（Admin） | 支持修改业务字段、切换治理状态、增删表绑定；跨域移动时按字典序双域加锁原子更新源/目标两文件（防死锁） |
| `DELETE /api/metrics/:id` | 删除单条指标 | 治理写（Admin） | 从对应 `<domain>.yaml` 移除；不存在返回 `404` |
| `POST /api/metrics/import-csv` | 批量导入草稿 | 治理写（Admin） | 请求体上限 2 MiB、单次上限 500 行（超限返回 `413`）；支持 `dryRun=true` 预检；落盘默认 `draft` + `unbound`；默认跳过冲突行且绝不静默覆盖 `certified` 条目 |
| `GET /api/metrics/binding-options` | 获取绑表下拉选项 | 治理只读（Admin / Ops） | **只读**读取现有 `semantic-layer` 缓存（`catalog-yaml-cache.ts`），返回 `{ connections, degraded, message? }`，失败时返回 `200 { connections: [], degraded: true }` 绝不阻塞基础口径保存 |

### 1.1 CSV / Excel 模板与字段规范化规则

- **标准模板列**（UTF-8 带 BOM 导出，兼容 Windows Excel 直接打开不乱码）：`指标名称`（必填）、`英文标识`（可选，空则由中文转拼音/slug 并在预检高亮供人工确认）、`业务域`（必填，默认 `general`）、`同义词`（可选，支持中英文逗号/分号分隔）、`口径说明`（必填）、`业务公式`（可选）、`负责人`（必填）。
- **冲突策略**：`conflictPolicy` 支持 `skip`（默认，跳过所有已存在 `id`）与 `overwrite_draft_only`（仅覆盖既有 `draft` 条目，对 `certified` / `deprecated` 一律跳过并在报告中标为 `protected_conflict`）。

## 2. WebUI 页面与三区轻量表单设计

### 2.1 列表页（`/metrics`）
- **顶部工具栏**：
  - 搜索框（即时搜索中文名、英文名、同义词、口径说明）；
  - 双维度快捷筛选：`治理状态`（全部 / 草稿 / 已认证 / 已废弃）× `绑表进度`（全部 / 未绑表 / 部分绑定 / 已绑表）+ `业务域` 下拉；
  - 主操作按钮：`新建指标`、`导入 CSV / Excel`。
- **列表列定义**：指标名称（含同义词胶囊）、业务域、治理状态徽章、绑表进度（已绑表时展示 `source.measure_ref`）、负责人、最近更新、行操作（编辑 / 认证 / 废弃 / 删除）。
- **空态设计**：目录尚无指标时，提供清晰的「新建第一条指标」与「从 Excel / CSV 导入旧字典」双引导，无营销装饰。

### 2.2 三区渐进表单（Drawer / 侧滑抽屉，不跳离列表上下文）

| 分区 | 默认展开 | 字段 | 控件与交互 |
|---|---|---|---|
| **1. 基础口径** | **展开** | `display_name`（必填）、`name`（自动生成 `snake_case` 可改）、`domain`（可新建下拉）、`synonyms`（Tag 回车录入）、`description`（必填）、`business_formula`、`format`（数值/货币/百分比 + 小数位）、`governance.owner`（必填，记住上次值）、`governance.status` | 满足 4 项必填即可保存为 `draft`，业务人员 30 秒内完成录入 |
| **2. 表与语义绑定（可选）** | **折叠** | 开关「绑定到语义层表」→ 展开：`connection`、`source`（级联下拉自 `/api/metrics/binding-options`）、实现方式单选（下拉选已有 `measure_ref` 或手写 `expression.sql`）、`default_segments`（多选标签）、`default_time_dimension`（优先标出 `role: time` 列）、`allowed_dimensions`（多选） | 未开启时 `binding.status = unbound`；仅选源表未写公式时自动标为 `partial`；填写完整标为 `bound` |
| **3. Agent 避坑与校验（可选）** | **折叠** | `ai_context.instructions`、`ai_context.caveats`（逐条添加负向约束）、`verified_queries`（典型问法列表 + 可选 `eval_case_id`） | 为 Spec 03（MCP）与 Spec 04（Evals）预留结构化录入入口 |

### 2.3 Excel / CSV 批量导入向导（Modal）
1. 上传 `.csv` 或 `.xlsx` 文件（前端解析或传 CSV 文本至后端），支持下载标准 6 列模板（`指标名称, 英文标识, 业务域, 同义词, 口径说明, 业务公式, 负责人`）。
2. 字段映射预览与 `dryRun` 校验：高亮展示格式错误行与已存在 `id` 冲突行，提供「跳过冲突行 / 仅导入有效行」策略（默认不静默覆盖既有 `certified` 指标）。
3. 确认导入后批量原子落盘为 `status: draft` + `binding.status: unbound`，并刷新列表且自动提示导入条数与跳过条数。

## 3. 核心流程（伪代码）

```text
# ---- 独立 CRUD 保存（零耦合 publish-coordinator）----
on PUT /api/metrics/:id (payload):
  validated = parseMetricItem(payload)                  # Spec 01 shared schema
  with domainWriteLock(validated.domain):
    doc = loadDomainYamlOrInit(contentPaths, validated.domain)
    upsertMetric(doc, validated)
    atomicSaveDomainFile(contentPaths, doc)
  return 200 validated                                  # 不触发 ktx reload / publish

# ---- 只读绑表选项 ----
on GET /api/metrics/binding-options:
  # 复用既有只读缓存，失败时降级返回空列表＋提示，不阻断纯文字录入
  sources = readSemanticLayerOverlaySummariesReadOnly(contentPaths)
  return 200 { connections: groupByConnection(sources) }

# ---- CSV 批量导入（默认保护已认证条目）----
on POST /api/metrics/import-csv ({ rows, dryRun, conflictPolicy = "skip" }):
  report = { valid: [], conflicts: [], invalid: [] }
  existing = loadMetricCatalogIndex(contentPaths)
  for row in rows (max 500):
    candidate = normalizeCsvRowToDraftUnboundMetric(row)
    if not schemaValid(candidate): report.invalid.push(...)
    else if existing.has(candidate.id): report.conflicts.push(...)
    else: report.valid.push(candidate)
  if dryRun: return 200 report
  groupByDomainAndAtomicSave(report.valid)              # 不覆盖 certified 条目
  return 200 { imported: report.valid.length, skipped: report.conflicts.length, invalid: report.invalid.length }
```

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 查数与报告查看路径独立运行 | 本 Spec 不改 MCP Proxy 与报告路径，行为完全一致 | ＝ | SC-11（未修改 `webui/server/proxy/`） | — |
| P2 治理方 | 指标字典停留在外部 Excel，需人工对照语义层表结构维护 | 可在 WebUI 通过轻量表单与 CSV 导入维护指标，按需折叠区选表绑定，且不触发重发布阻塞 | ↑ | SC-01–SC-08 | — |
| P3 运维方 | WebUI 增删页面需保证不拖慢首屏与发布流程 | 指标路由独立、无常驻后台轮询，零新增运维部署步骤 | ＝ | SC-09、SC-10 | — |
| P4 管理层 | 无法在平台内直观查看指标清单与绑表覆盖现状 | 可在列表页按治理状态与绑表进度筛选查看指标盘点情况 | ↑ | SC-02、SC-06 | — |

## 5. 验收与完成定义（SC-01–SC-12）

使用 Docker compose lean 夹具；WebUI 表面必须执行真实前台浏览器 Playwright 验证并记录首屏与交互耗时：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | `GET/POST/PUT/DELETE /api/metrics` 完整 CRUD 与并发写锁测试通过；非法输入返回 `400`，重名返回 `409` | 后端单测 |
| SC-02 | 前台浏览器打开 `/metrics` 首屏渲染正常，空态与非空态均可按治理状态、绑表进度、同义词关键字筛选（记录页面与 API 耗时） | Playwright 浏览器验证 |
| SC-03 | 业务快速路径：仅填基础口径 4 项必填保存 `draft` 成功，页面即时回显并落盘 YAML | Playwright 浏览器验证 |
| SC-04 | 渐进绑表路径：展开折叠区，`/api/metrics/binding-options` 正确加载 `demo-mysql.superstore_orders` 的 `measures`、`segments` 与 `columns`，保存为 `bound` 成功 | Playwright 浏览器验证 |
| SC-05 | 语义层加载失败或为空时，绑定区降级提示，基础口径纯文字录入仍可正常保存（主路径可用性优先） | 单测 + 浏览器验证 |
| SC-06 | CSV 批量导入 100 条指标：`dryRun` 准确报告冲突与错误行，正式导入 10 秒内落盘为 `draft + unbound`，且不覆盖既有 `certified` 条目 | 后端单测 + 浏览器验证 |
| SC-07 | 在 `/metrics` 执行新建/编辑/删除时，验证 `semantic-layer/` 文件零变更，且未触发 `publish-coordinator` 或 `ktx` 重载 | 集成测试 |
| SC-08 | `npm run lint:design-system` 零报错；技术字段 DOM 含 `translate="no"` | 门禁 |
| SC-09 | 未获导航 IA 独立确认前不合入运行时侧边栏改动；确认后侧边栏可达 `/metrics` 且无权限账号被拒绝 | 浏览器验证 |
| SC-10 | 首屏与表单交互均遵循 `button-feedback-honesty`（提交中禁用防重、失败诚实报错） | Playwright 浏览器验证 |
| SC-11 | 本 Spec 差分不修改 `webui/server/proxy/` 与 `semantic-layer/` | 差分检查 |
| SC-12 | `lint:spec-docs` 通过 | 门禁 |

## 6. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 裁定／默认倾向 |
|---|---|---|---|
| O1 | **导航 IA 独立确认**：是否在「语义与知识治理」一级分组下新增二级入口「指标清单（`/metrics`）」？ | A. 新增二级入口「指标清单」；B. 暂不改侧边栏，仅通过直达链接或二级页签灰度 | **已裁定＝A**（2026-12-11 委托人独立明示确认「需要增加入口」） |
| O2 | Ops 角色对 `/metrics` 的权限边界？ | A. Admin 可读写，Ops 只读浏览（隐藏新建/编辑/导入按钮）；B. Admin 与 Ops 均可读写 | **已裁定＝A**（2026-12-11 随 Wave 1 终稿确权采纳默认 A） |
| O3 | Excel（`.xlsx`）解析放在前端还是后端？ | A. Wave 1 首版聚焦 CSV 导入，`.xlsx` 走前端轻量解析统一 JSON 接口按需增量启用；B. 后端接收二进制上传解析 | **已裁定＝A**（2026-12-11 随 Wave 1 终稿确权采纳默认 A） |

## 7. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-11 | 委托人批准 Wave 1（01+02）零运行时风险管理面方案，O1–O3 全部闭合，推进至 S2（终稿已确权，待 Q1–Q6 评审与 S3 开发授权） |
| v0.3-draft | 2026-12-11 | 回写委托人独立明示确认 O1＝A（在「语义与知识治理」下新增 `/metrics` 二级入口） |
| v0.2-draft | 2026-12-11 | 补齐 REQ-0241 与配对 Plan 关联、API 权限矩阵、CSV UTF-8 BOM 与冲突保护策略、O1–O3 待裁定项 |
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立独立 Fastify CRUD API、三区渐进表单、CSV 批量导入与只读绑表联动，标注导航 IA 需独立确认 |
