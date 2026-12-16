# Lucy v0.42 指标断链巡检与 MCP 旁路只读接入 Spec（Spec 03）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.42 指标清单套件 3/4） |
| 架构对齐 | MCP §4.4 · MCP §6.1 · MCP Phase 1 · ADJ-002 |
| 稳定 ID | REQ-0242（[需求正文](../backlog/entries/REQ-0242-metric-semantic-binding-and-mcp.md)） |
| 版本 | v0.6 |
| 日期 | 2026-12-11（2026-12-12 增补 v0.42.0 去代号抢救条款） |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口（2026-12-13；[Build 2 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md) · [S5 收口记录](../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)；候选 `b62fc065`；开关／ACL／断链披露与合法查数实测通过（SC-14 去代号规范名 `metric_search`／`metric_get` 已随工具面用例实测），500/2000 巡检 p95≤150ms；MIP 按委托人豁免；目标列车 v0.42.0。≠ 可上线；≠ 发布取证） |
| 目标版本 | v0.42.0（P1 渐进能力，受 Feature Flag 控制） |
| 去代号止血计划版本 | v0.42.0（联动 [REQ-0260](lucy-20261212-codename-stop-bleeding-spec.md)；趁默认关闭未公开敞开前将规范暴露名收敛为 `metric_search`／`metric_get`） |
| 配对 Plan | [`lucy-20261211-metric-binding-mcp-plan.md`](../plans/lucy-20261211-metric-binding-mcp-plan.md) |
| 前置依赖 | REQ-0240 / Spec 01（[`lucy-20261211-metric-catalog-schema-spec.md`](lucy-20261211-metric-catalog-schema-spec.md)）、REQ-0241 / Spec 02（[`lucy-20261211-metric-webui-form-spec.md`](lucy-20261211-metric-webui-form-spec.md)） |
| 实施主体 | Lucy：独立只读静态巡检器 `webui/server/metric-checks.ts` + `webui/server/proxy/` 旁路只读工具（`lucy_metric_search` / `lucy_metric_read`）。不改 `lucy_query` 协议与 KTX 源码 |
| 授权边界 | 2026-12-11 委托人授权启动 Wave 2 落地开发（S3），在独立分支 `feat/v0.50-metric-catalog` 实施验证、禁止合入 `lucy-v0.41` |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「第一性原理：主路径可用性优先」；[`webui/config/data-qa-instructions.md`](../../webui/config/data-qa-instructions.md) `[C1a]/[C4]` |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.42.0 未公开工具名去代号抢救增补合同（2026-12-12）

依据委托人 2026-12-12 批准的去代号止血方案（[REQ-0260](lucy-20261212-codename-stop-bleeding-spec.md)）与 [MCP 能力体系总纲 §2.2](../design/design-2026-12-11-mcp-capability-architecture-spec.md#22-品牌与协议解耦原则硬约束)「协议内全面去品牌化」原则，趁 `LUCY_METRICS_MCP_ENABLED` 默认关闭（`0`）、尚未对现网客户端形成公开依赖前，在 `v0.42.0` 返工窗口同批完成工具名抢救（避免刚上线就制造 `v0.45.0` 迁移债务）：

1. **规范暴露主名（Canonical Names）**：当 `LUCY_METRICS_MCP_ENABLED=1` 且至少存在 1 条 `certified` 指标时，`tools/list` 与运行时 `initialize` 指引仅暴露领域中性标准名 **`metric_search`** 与 **`metric_get`**（不在 `tools/list` 暴露 `lucy_metric_*`）。
2. **调用侧无损兼容别名（Call-only Compatibility Aliases）**：`tools/call` 同时接受 `lucy_metric_search`（等价路由至 `metric_search`）与 `lucy_metric_read`（等价路由至 `metric_get`），共享完全一致的 Feature Flag＋已认证目录非空双门禁（无已认证目录时新旧名直调一律拒绝，一并修复 S4.2 直调 200 缺陷）、同源 `(connection, source)` ACL、无侧信道错误与轻元数据预算单次计费。该过渡别名随 `v0.45.0` `REQ-0252` Phase 3 统一退场。
3. **周边清单同批更新（联动 REQ-0260 SC-06）**：改名不得只动 `tools/list` 与指引——`webui/server/proxy/acl.ts` 的指标侧车工具清单、`question-experience.ts`／`usage-classification.ts` 的轻元数据与分类清单、未知工具拒绝指引须同批纳入规范名（旧名仅作 `tools/call` 别名），确保用量分类、预算计费与审计归属不因改名漂移或漏计。
4. **本段授权边界**：本增补仅更新 `v0.42.0` 设计合同与新增 `SC-14`，本次未改运行代码；原有 `S4.2` 实测失败项与 MC-G 差异保留，随后续授权返工一并验证。

## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、原授权及 MC-G 差异编号保留；当前 S4.2 实测返工状态以头部与 Docker 跑次为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本段仅登记 v0.45 后继合同，不实施该增量或其 UAT；不替代本条 v0.42 当前跑次。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 文档导回时的 S3／`NOT RUN` 是历史快照，已由本轮 Docker 实测取代，不得当作现值；分支既有单测与静态门禁仍不替代 UAT。当前 S4.2 与未完成矩阵见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 本轮 Docker UAT 进展（2026-12-12）

真实 Public MCP 已覆盖同源 ACL 与纯文字业务投影正负控；但开关开启且没有已认证目录时，工具虽从列表隐藏，`lucy_metric_search` 直调仍返回 200。实际 Claude Code 客户端读取断链指标后仍发出失效绑定查询，违反 O2＝A／SC-13。上述实测失败使阶段进入 S4.2；500指标／2000源表局部巡检冷／暖／失效各20样本已完成，p95为847.5／63.2／308.5ms，冷／失效未过150ms门槛，MIP 与完整矩阵另见跑次。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 闭口层级

- 层级：功能合同
- 本条承诺：① 提供非阻断的指标健康巡检（检测源表/`measure_ref`/`segments`/`dimensions` 断链与跨指标同义词冲突，在 WebUI 标黄提醒，绝不阻断原表发布）；② 在 MCP Proxy 增加受 Feature Flag（`LUCY_METRICS_MCP_ENABLED`）和既有 ACL 控制的旁路只读工具 `lucy_metric_search` / `lucy_metric_read`，仅暴露 `certified` 指标，帮助 Agent 理解同义词与避坑规则，随后仍沿用原 `lucy_read_source` → `lucy_query` 查数主路径。
- 本条出口：SC-01–SC-13 自动化单测与 Proxy 夹具测试（覆盖 Feature Flag 开关回归、ACL 裁剪无侧信道、主路径 `[C4]` 零拦截、断链与同义词冲突检出）；`lint:spec-docs` 通过。
- 不在本条出口：改写 `lucy_query` 执行引擎、引入强制口径拦截门禁（该职责仍归 `caliber-bindings/`）、`evals/` 自动回归与审计回流（见 Spec 04）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and inherits Spec 01 terminology.

New terms:

- Metric Link Health：中文主称「指标引用健康度」。只读巡检得出的状态：`healthy`（正常）/ `broken_link`（源表或字段断链）/ `synonym_conflict`（跨指标同义词冲突）。
- Metric Sidecar Discovery：协议工具 `lucy_metric_search` / `lucy_metric_read`，中文主称「指标旁路发现」。MCP 运行时只读检索已认证指标口径与表映射的轻量入口。

Forbidden:

- 把 `lucy_metric_search` 描述为「指标查数引擎」或「替代 `lucy_query`」——它只返回口径与表映射元数据，不执行 SQL 取数。
- 把「指标引用断链」作为阻断 `semantic-layer/` 发布的硬门禁（本阶段仅告警提示）。

## Design System Compliance

### Referenced Specs

- [`25-new-page-blueprint.md`](../../webui/docs/design-system/25-new-page-blueprint.md)；Spec 02 的 `/metrics` 页面骨架、交互合同与共享 UI 原语。

### What This Change Follows

- [ ] 健康提醒复用列表行徽章与警示语义色，不增加页内分页 Tab、独立 KPI 墙或导航项。
- [ ] 沿用 `PageHeader`、`AsyncRegion`、共享表格/徽章，列表与健康提示的结果可区分；技术标识设置 `translate="no"`。
- [ ] 合流时执行 `npm run lint:design-system`，真实前台验证健康提示并与 API 耗时分列。

### Exceptions (If Any)

- 无。此处只补充 Spec 02 页内健康提示，不另建页面或导航。

### Follow-up Needed

- 下列健康提示交互合同于 2026-12-12 补齐并通过本次 Codex 文档审查（Q1–Q6）；不是浏览器 UAT，不补造 2026-12-11 的批准记录。文档审查时尚无浏览器跑次是历史事实；本轮已执行 Docker 前台局部路径，健康失败／延迟／重试完整矩阵仍待验。

## 交互合同

- 路由：/metrics
- 基准页：/skills
- 一件事：在既有指标清单中检查引用健康提示，识别源表、量度、过滤段、维度断链与同义词冲突，并继续完成合法的指标维护与纯 MCP 查数。
- 状态：首访：无指标目录时沿用清单空态，不产生健康告警；空：空清单返回空巡检结果，保留新建与导入入口；加载：沿用清单加载态，健康结果未就绪不冒充健康成功；错误：巡检请求失败时面板内写明巡检不可用原因并提供重试，保留合法列表与维护路径，区分不可用和已检查无告警；0 条：筛选无结果时沿用清单零结果态，健康提示不伪造指标行；成功：健康条目不产生断链告警，存在问题时显示对应规则与指标；部分：部分指标断链或同义词冲突时逐条警示，不阻断其他指标和语义层发布。
- 主动作：沿用 Spec 02 页头「新建指标」primary；健康提示不另加 primary，不做阻断发布或强制先调用指标工具。
- 决定信息：提示可核对指标标识、规则码与引用对象，未检查/不可用不当作健康成功；长告警或引用若折叠/截断，可展开或悬停查看完整原因/对象，不能只见徽章；已绑表 MCP 返回仍须满足同源授权。
- 术语：本条新增「指标引用健康度」与「指标旁路发现」已在 Terminology Compliance 登记。
- 台账：无新台账
- 状态维度：治理状态、绑表进度与引用健康度分列，同一状态维度不得互相否定。

## 元素清单

- E1｜/metrics｜首访｜指标清单初次进入｜无目录不报健康告警，保留新建与导入入口
- E2｜/metrics｜空｜空清单及健康结果｜零条指标与未检查区分，不产生伪告警
- E3｜/metrics｜加载｜健康提示与列表加载区域｜未就绪不展示健康成功结论
- E4｜/metrics｜错误｜巡检失败提示与可用列表｜面板内写明巡检不可用原因并提供重试，区分不可用和已检查无告警，合法维护仍可完成
- E5｜/metrics｜0 条｜清单筛选无结果区域｜不伪造指标行，保留清空筛选路径
- E6｜/metrics｜成功｜健康指标与问题提示｜规则、指标及引用可核对，技术标识防翻译
- E7｜/metrics｜部分｜引用断链与同义词冲突警示｜逐条提醒但不阻断合法维护与既有发布
- E8｜/metrics｜主动作｜沿用页头及表单动作｜健康提示不新增主按钮，不增加强制调用步骤
- E9｜/metrics｜决定信息｜指标规则码与引用对象｜治理状态、绑表进度和健康度可区分，不把不可用写成健康；长告警/引用可展开或悬停查看完整原因/对象，不能只见徽章

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 1. 旁路静态巡检（Non-blocking Metric Checks）

参照 `webui/server/semantic-checks.ts` 的只读思路，新增独立模块 `webui/server/metric-checks.ts`，提供 `GET /api/metrics/health`（及单条保存时可选即时计算），绝不写入 `semantic-layer/`，也绝不阻断既有发布工作台。

### 1.1 巡检规则

| 规则码 | 触发条件 | 级别 | 处理建议 |
|---|---|---|---|
| `METRIC_SOURCE_MISSING` | `binding.status != unbound`，但 `(connection, source)` 在 `semantic-layer/` 中不存在 | Warning | 检查源表是否改名或下线，或暂切回 `unbound` |
| `METRIC_MEASURE_REF_BROKEN` | `binding.measure_ref` 不在目标源表 `measures` 列表中 | Warning | 重新选择 `measure_ref` 或改为内联 `expression.sql` |
| `METRIC_SEGMENT_BROKEN` | `binding.default_segments` 含目标源表不存在的 `segment` | Warning | 移除失效过滤条件或更新表级 `segments` |
| `METRIC_DIMENSION_BROKEN` | `binding.default_time_dimension` 或 `allowed_dimensions` 含目标源表不存在的列 | Warning | 更新允许下钻维度列表 |
| `METRIC_SYNONYM_CONFLICT` | 两条及以上 `certified` 指标经规范化（`trim` + `toLowerCase`）后存在相同 `display_name` 或 `synonyms` | Warning | 合并重复指标或收窄同义词，避免 Agent 歧义 |

### 1.2 `GET /api/metrics/health` 响应契约

- 权限：治理只读（Admin / Ops）。
- 响应结构：`{ checkedAt, summary: { total, certified, bound, healthy, brokenLink, synonymConflict }, issues: [{ metricId, code, severity: 'warning', message, target? }] }`。
- 性能预算：按需计算或复用文件 mtime 缓存，500 条指标 + 2000 张语义源表下 p95 ≤ 150ms，不阻塞主事件循环。

原始响应体采用 Fastify 通用成功/错误包络；本节健康摘要字段是成功包络 `data` 中的业务字段，不与 MCP 工具正文混为同一种外层结构。

## 2. MCP Proxy 旁路只读接入

### 2.1 Feature Flag 与零回退成本
- 新增环境变量 `LUCY_METRICS_MCP_ENABLED`（`v0.42.0` 默认 `0` 关闭灰度；自 `v0.43.0` 起按委托人 2026-12-16 批准改为默认 `1` 开启，显式设 `0`/`false` 可一键回退关闭）。
- 当 `LUCY_METRICS_MCP_ENABLED=0` 或 `metrics/` 目录不存在、或无任何 `certified` 指标时，`tools/list` **不暴露**指标工具，运行时指令与查数路径保持既有行为。

### 2.2 新增只读 MCP 工具（仅归属轻元数据预算桶）

1. **`lucy_metric_search`**：
   - 入参 JSON Schema：`{ query: string (1..120), domain?: string, limit?: integer (1..20, default 10) }`。
   - 确定性打分与排序（不引入向量模型或远程推理）：精确匹配 `id` / `name`（100）> 精确匹配 `display_name` / `synonyms`（80）> 前缀或子串命中 `display_name` / `synonyms`（60）> 子串命中 `description` / `business_formula`（30）；同分按 `binding.status === 'bound'` 优先，再按 `id` 字典序升序稳定排序。
   - 返回字段：`{ items: [{ id, display_name, domain, synonyms, description, business_formula, bindingStatus, connection?, source?, measure_ref?, bindingHealth?: "broken_link" }], totalMatched }`。
2. **`lucy_metric_read`**：
   - 入参 JSON Schema：`{ id: string }`。
   - 返回完整已认证指标的业务口径、`format`、`ai_context`（`instructions` + `caveats`）、已授权的 `binding` 详情（含 `default_segments`、`default_time_dimension`、`allowed_dimensions`）以及 `verified_queries` 问法示例；有权限但断链时附 `bindingHealth: "broken_link"`，只披露口径/断链，不自动执行查询；未找到或无权限统一返回 `{ error: 'metric_not_found', message: '未找到可见的已认证指标' }`（无侧信道区分）。

### 2.3 ACL 权限裁决与无侧信道规则
- **已绑表指标（`binding.status != unbound`）**：必须经既有 `acl.check()` 校验当前 Token 对 `(binding.connection, binding.source)` 具备读权限。**无权限时静默过滤**（`lucy_metric_search` 不返回该条目，`lucy_metric_read` 返回未找到/不可见），绝不泄露未授权库表名、字段或表达式。
- **未绑表纯业务指标（`binding.status == unbound`），O1＝A（2026-12-12 委托人明确裁定）**：所有通过身份认证的问答角色可只读查看已认证纯文字指标；投影采用业务字段白名单，不授予任何查数权限；白名单和禁止透传字段见下文。
- **未绑表投影白名单**：`id`、`name`、`domain`、`display_name`、`synonyms`、`description`、`business_formula`、`format`、治理状态/负责人等治理元数据，以及 `verified_queries` 中的 `question` 文字；不原样返回整个对象。禁止透传 `binding`、`connection/source/measure_ref/default_segments/default_time_dimension/allowed_dimensions`、`expression.sql`、`verified_queries.expected_sql` 或其他结构化 SQL/物理引用；search/read 均使用同一白名单投影。
- **断链指标，O2＝A（2026-12-12 委托人明确裁定）**：先通过既有同源 ACL，才对有权限用户返回业务口径并明确标注 `bindingHealth: "broken_link"`；不能依据此返回自动执行查询，不能越过既有 `lucy_read_source` → `lucy_query` 主路径及其授权。
- **主路径保护（`[C4]`）**：
  - `lucy_metric_search` / `lucy_metric_read` 归入轻元数据工具额度桶，不占用 `lucy_query` 重查询预算。
  - 在 `data-qa-instructions.md` 中仅追加一条可选补充指引（遵循 `[C1a]/[C1b]`）：当用户使用业务指标黑话且 `lucy_metric_search` 在 `tools/list` 可见时，可先检索指标口径与对应 `source.measure`，再沿用 `lucy_read_source` → `lucy_query` 主路径取数；**禁止**要求所有简单查数强制先调指标工具。

## 3. 核心流程（伪代码）

```text
# ---- 旁路静态巡检（只读、非阻断）----
function checkMetricCatalogHealth(contentPaths):
  metrics = loadMetricCatalog(contentPaths).metrics
  overlayIndex = readSemanticLayerOverlayIndexReadOnly(contentPaths)
  issues = []
  synonymOwnerMap = new Map()

  for m in metrics:
    if m.binding and m.binding.status != "unbound":
      src = overlayIndex.get(m.binding.connection, m.binding.source)
      if not src: issues.push(METRIC_SOURCE_MISSING(m.id))
      else:
        if m.binding.measure_ref and not src.hasMeasure(m.binding.measure_ref):
          issues.push(METRIC_MEASURE_REF_BROKEN(m.id))
        for seg in m.binding.default_segments ?? []:
          if not src.hasSegment(seg): issues.push(METRIC_SEGMENT_BROKEN(m.id, seg))
        for dim in [m.binding.default_time_dimension, ...(m.binding.allowed_dimensions ?? [])]:
          if dim and not src.hasColumn(dim): issues.push(METRIC_DIMENSION_BROKEN(m.id, dim))

    if m.governance.status == "certified":
      for term in normalizeTerms([m.display_name, ...(m.synonyms ?? [])]):
        recordAndFlagConflict(synonymOwnerMap, term, m.id, issues)
  return issues

# ---- MCP Proxy 旁路只读工具；2026-12-12 O1/O2 均选 A ----
function projectBusinessTextOnly(metric):
  result = pickBusinessAndGovernanceWhitelist(metric)   # §2.3 白名单，不复制整个对象
  result.verified_queries = metric.verified_queries.map(v => ({ question: v.question }))
  # 不返回 binding/expression.sql/expected_sql 或残留物理库表字段
  return result

function canReadMetricByCurrentAcl(identity, metric):
  if not identity.isAuthenticatedQaRole: return false
  if metric.governance.status != "certified": return false
  if metric.binding.status == "unbound": return true  # 只读纯业务字典，不授予任何查数权限
  return acl.canReadSource(identity, metric.binding.connection, metric.binding.source)
  # ACL 必须匹配同一个来源，不将 connections 与 tables 交叉拼接授权

on lucy_metric_search(args, identity):
  if not env.LUCY_METRICS_MCP_ENABLED: return toolNotAvailable()
  certified = loadCertifiedMetrics(contentPaths)
  visible = certified.filter(m => canReadMetricByCurrentAcl(identity, m))
  matched = deterministicMatch(visible, args.query, args.domain)
  totalMatched = matched.length                        # 只统计当前用户可见命中
  page = matched.slice(0, clamp(args.limit, 1, 20))
  items = []
  for m in page:
    if m.binding.status == "unbound":
      items.push(projectBusinessTextSummary(m)); continue
    summary = projectAuthorizedSummary(m)
    if checkMetricHealth(m).hasBrokenLink: summary.bindingHealth = "broken_link"
    items.push(summary)
  return ok({ items, totalMatched })
  # search/read 均先同源 ACL，再投影/披露；纯文字无物理字段，均不自动执行 query

on lucy_metric_read(args, identity):
  if not env.LUCY_METRICS_MCP_ENABLED: return toolNotAvailable()
  m = findCertifiedMetricById(contentPaths, args.id)
  if not m: return notFoundOrInvisible()
  if not canReadMetricByCurrentAcl(identity, m):
    return notFoundOrInvisible()                        # 无侧信道，不泄露未授权表
  if m.binding.status == "unbound":
    return ok(projectBusinessTextOnly(m))  # 去除所有物理库表/绑定详情，SC-09
  health = checkMetricHealth(m)            # 只读巡检；必须在同源 ACL 放行之后
  result = projectAuthorizedMetric(m)
  if health.hasBrokenLink:
    result.bindingHealth = "broken_link"  # O2=A：诚实披露；不自动执行 lucy_query
  return ok(result)                        # 工具本身不执行 SQL，不增加查数授权
```

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问业务黑话/同义词时 Agent 易猜错表或误用 `AVG` 算比率；关开关时走既有主路径 | 开启后 Agent 可直接检索已认证指标的同义词、`source.measure` 与避坑规则；既有纯表查数主路径零拦截 | ↑ | SC-06、SC-07、SC-10 | — |
| P2 治理方 | 底层表 `measures`/`segments` 变更后，难以察觉哪些业务指标口径已断链或同义词撞车 | WebUI 列表可见非阻断断链与同义词冲突提醒，且不卡住原表发布流程 | ↑ | SC-01–SC-04 | — |
| P3 运维方 | 新增 MCP 能力可能增加上线回归风险 | 提供 `LUCY_METRICS_MCP_ENABLED` 一键灰度开关，关闭即保持同一 v0.42 候选的既有 MCP 工具与查数路径行为 | ＝ | SC-05、SC-11 | — |
| P4 管理层 | 难以区分“业务写了口径”与“口径真实可执行且无断链” | 可通过健康巡检结果直接看到已认证指标的绑表完好率与冲突数 | ↑ | SC-01、SC-04 | — |

## 5. 验收与完成定义（SC-01–SC-13）

功能使用 Docker lean 夹具与 Proxy 自动化单测/集成测试；巡检性能单列 scale 局部元数据性能臂，二者分别记结果（纯后端/MCP 逻辑为主；WebUI 健康徽章复验并入 Spec 02 浏览器套件）：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | 源表删除/改名、`measure_ref` 不存在、`default_segments` 失效、`allowed_dimensions` 失效 → 巡检准确报出对应规则码 | 单测 |
| SC-02 | 两条 `certified` 指标同义词规范化冲突 → 报 `METRIC_SYNONYM_CONFLICT`；`draft` 或 `deprecated` 指标不误报冲突 | 单测 |
| SC-03 | 存在断链指标时，现有 `semantic-layer/` 保存与发布工作台照常成功（非阻断） | 集成测试 |
| SC-04 | `GET /api/metrics/health` 返回结构化健康摘要，无 `metrics/` 目录时返回空告警；500 指标＋2000 语义源表局部性能夹具 p95 ≤150ms，记录样本数/硬件与冷暖场景，不外推全局 scale 基线 | 单测 |
| SC-05 | `LUCY_METRICS_MCP_ENABLED=0` 时，`tools/list` 不含 `lucy_metric_*`，既有 MCP 测试集 100% 通过 | Proxy 集成测试 |
| SC-06 | `LUCY_METRICS_MCP_ENABLED=1` 时，`lucy_metric_search` 仅返回 `certified` 指标，`draft`/`deprecated` 不可见 | Proxy 单测 |
| SC-07 | 通过同义词（如「毛利率」）调用 `lucy_metric_search` → 命中 `sales.profit_margin`，`lucy_metric_read` 完整返回业务口径、`format`、`ai_context.caveats` 与授权后的 `binding` | Proxy 单测 |
| SC-08 | 对无权限 `connection`/`source` 的已绑表指标：`lucy_metric_search` 静默排除，`lucy_metric_read` 返回不可见且不回显表名/SQL；交叉授权 A/T1＋B/T2 时 A/T2、B/T1 均不可见，不能分别拼接连接与表权限 | Proxy ACL 单测 |
| SC-09 | O1＝A：所有已通过身份认证的问答角色可读取 `certified + unbound` 纯文字口径；仅白名单业务字段与问法文字，不含绑定/物理字段、`expression.sql`、`verified_queries.expected_sql`，不授予任何查数权限；未认证请求不放行 | Proxy 单测 + Docker MCP 正负控 |
| SC-10 | `[C4]` 主路径验证：不调用 `lucy_metric_*` 直接走 `lucy_catalog` → `lucy_read_source` → `lucy_query` 仍 100% 畅通，无额外拦截 | Proxy 集成测试 |
| SC-11 | `lucy_metric_*` 计入轻元数据预算桶，不消耗 `lucy_query` 重查询次数与忙时 | Proxy 单测 |
| SC-12 | `lint:spec-docs` 通过 | 门禁 |
| SC-13 | O2＝A：有同源授权的断链指标仍返回业务口径与 `bindingHealth: "broken_link"`，无权限目标仍不可见；工具不触发 SQL/`lucy_query`，不增加查数权限，合法既有查数主路径仍可达 | Proxy 单测 + Docker MCP 正负控 |
| SC-14 | `v0.42.0` 去代号抢救：开关开启且有已认证指标时，`tools/list` 与指引只暴露 `metric_search`／`metric_get`（不列出 `lucy_metric_*`）；`tools/call` 调用规范名与旧别名 `lucy_metric_search`／`lucy_metric_read` 返回与 ACL／预算一致；开关关闭或无已认证指标时，规范名与旧别名直调均被门禁拒绝（不返回 200 空列表）；`acl.ts` 侧车清单、用量分类与未知工具拒绝指引同批更新，不因改名漏计或误引用旧名 | Proxy 单测 + Docker MCP 正负控 |

## 合同差异与本轮实测（2026-12-12）

| GAP | 规范合同 | 当前实现与实测 | 闭合要求 |
|---|---|---|---|
| MC-G02 | `lucy_metric_read` 透传 §2.2 的 `format` 等完整口径 | API 实测 `metric_type/datatype/format` 被剔除；完整 MCP 格式透传须联动 Schema 修复后复验 | 联动 Spec 01 golden fixture，SC-07 检查完整格式往返 |
| MC-G05 | 绑定源表按同一 `(connection, source)` ACL 裁决；未绑表只透传业务白名单 | 本轮真实 Public MCP 已覆盖同源交叉组合正负控和未绑表业务白名单；不能沿用早期只读风险描述作为当前缺陷结论，完整矩阵与遗留门控问题见本轮跑次 | SC-08 对 A/T1＋B/T2 交叉组合负控并验原授权目标正控；SC-09 对 unbound 残留 binding/SQL/expected_sql 做白名单投影负控 |
| MC-G06 | WebUI 区分健康不可用与已检查无告警 | 本轮已补健康不可用提示；延迟／失败／重试与合法维护路径的完整前台矩阵尚待验 | E4／E9 与 Spec 02 的合法维护路径一起验证；不能以隐藏告警证明健康 |
| MC-G07 | 交互合同审查、巡检性能和 Docker MCP 主路径验收齐全 | 健康交互文档审查保留；FF=1 无已认证目录的 search 直调仍返回 200，实际 Claude Code 客户端断链后仍发出失效查询，均为实测失败；500指标／2000源表巡检已完成冷／暖／失效各20样本，p95为847.5／63.2／308.5ms，冷读与失效重算未过150ms门槛 | 按套件执行 lean 功能臂、scale 局部性能臂与真实前台浏览器；文档审查通过不销号运行缺口，不补造 PASS |

Feature Flag 关闭验证以**同一 0.42 候选版本**为对照，确保指标能力不增加工具或查数拦截；与 `0.41.1` 的版本兼容比较仍由既有 MCP 兼容门禁承担，不能把其他 0.42 修复抹平。

## 6. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 当前记录 |
|---|---|---|---|
| O1 | `binding.status === 'unbound'` 的纯文字已认证指标在 MCP 中的可见策略？ | A. 对所有已登录问答角色可见（仅返回纯文字口径，不含任何物理库表信息）；B. 需在角色上显式勾选 `metrics_read` 权限才可见 | **已裁定＝A**（2026-12-12 委托人明确选择）；仅限已认证问答角色、纯文字口径，不暴露物理库表信息或授予查数权限 |
| O2 | `lucy_metric_*` 命中但对应源表存在 `METRIC_SOURCE_MISSING` 断链时如何返回？ | A. 仍返回业务文字口径并附带 `bindingHealth: 'broken_link'` 提示，不阻断回答；B. 从搜索结果中隐藏 | **已裁定＝A**（2026-12-12 委托人明确选择）；仅对已有同源权限用户披露业务口径及断链标记，不自动执行查询，SC-13 |

## 7. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.5-draft | 2026-12-12 | 联动 REQ-0260 套件审阅修订：去代号抢救合同补「周边清单同批更新」条款（ACL 侧车清单／用量分类／未知工具拒绝指引），SC-14 同步补对应断言；仅文档修订，保持 S4.2 现值与既有实测记录不变 |
| v0.6 | 2026-12-13 | UAT Build 2 PASS 后按测试台收口推进 S5（收口记录已落盘）；SC-14 去代号命名随工具面用例实测；头部与全部镜像同批登记，2026-12-12 FAIL 保留不改写 |
| v0.4-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 去代号抢救方案（联动 REQ-0260）：将对外暴露规范名定为 `metric_search`／`metric_get`，`lucy_metric_search`／`lucy_metric_read` 退为 `tools/call` 兼容别名并增补 SC-14；保持 S4.2 现值与既有实测记录不变，本次不改运行代码 |
| v0.3-draft | 2026-12-12 | 纳入 v0.42.0；保持 S3 与独立分支实施事实；补健康提示交互合同并于当日完成 Q1–Q6 文档审查（非 UAT）；补测试关联；委托人当日明确裁定 O1＝A、O2＝A，补 SC-13，不回填为 12-11 批准 |
| v0.2-draft | 2026-12-11 | 补齐 REQ-0242 与配对 Plan 关联、健康巡检响应契约、MCP 工具 JSON Schema 与确定性排序规则、O1–O2 待裁定项 |
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立非阻断断链/同义词巡检与受 Feature Flag + ACL 控制的 MCP 旁路只读发现工具 |
