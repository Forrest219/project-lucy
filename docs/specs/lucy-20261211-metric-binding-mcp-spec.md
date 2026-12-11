# Lucy v0.43 指标断链巡检与 MCP 旁路只读接入 Spec（Spec 03）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.43 指标清单第一批 3/4） |
| 稳定 ID | REQ-0242（[需求正文](../backlog/entries/REQ-0242-metric-semantic-binding-and-mcp.md)） |
| 版本 | v0.2-draft |
| 日期 | 2026-12-11 |
| 阶段 | S3 |
| 状态 | S3｜Wave 2a（非阻断静态健康巡检）与 Wave 2b（MCP 旁路只读发现工具）已在独立分支 `feat/0.43-metric-catalog` 实现并通过单测与静态门禁；2026-12-12 定档随 0.43 第一批发布；尚未执行真机 Docker/Playwright UAT，≠ 功能合同收口；≠ 可上线 |
| 目标版本 | v0.43.0（P1 渐进能力·Wave 2，第一批；受 Feature Flag 控制） |
| 配对 Plan | [`lucy-20261211-metric-binding-mcp-plan.md`](../plans/lucy-20261211-metric-binding-mcp-plan.md) |
| 前置依赖 | REQ-0240 / Spec 01（[`lucy-20261211-metric-catalog-schema-spec.md`](lucy-20261211-metric-catalog-schema-spec.md)）、REQ-0241 / Spec 02（[`lucy-20261211-metric-webui-form-spec.md`](lucy-20261211-metric-webui-form-spec.md)） |
| 实施主体 | Lucy：独立只读静态巡检器 `webui/server/metric-checks.ts` + `webui/server/proxy/` 旁路只读工具（`lucy_metric_search` / `lucy_metric_read`）。不改 `lucy_query` 协议与 KTX 源码 |
| 授权边界 | 2026-12-11 委托人授权启动 Wave 2 落地开发（S3）；2026-12-12 定档随 0.43 第一批发布，在独立分支 `feat/0.43-metric-catalog` 实施验证、禁止合入 `lucy-v0.42` |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「第一性原理：主路径可用性优先」；[`webui/config/data-qa-instructions.md`](../../webui/config/data-qa-instructions.md) `[C1a]/[C4]` |

## 闭口层级

- 层级：功能合同
- 本条承诺：① 提供非阻断的指标健康巡检（检测源表/`measure_ref`/`segments`/`dimensions` 断链与跨指标同义词冲突，在 WebUI 标黄提醒，绝不阻断原表发布）；② 在 MCP Proxy 增加受 Feature Flag（`LUCY_METRICS_MCP_ENABLED`）和既有 ACL 控制的旁路只读工具 `lucy_metric_search` / `lucy_metric_read`，仅暴露 `certified` 指标，帮助 Agent 理解同义词与避坑规则，随后仍沿用原 `lucy_read_source` → `lucy_query` 查数主路径。
- 本条出口：SC-01–SC-12 自动化单测与 Proxy 夹具测试（覆盖 Feature Flag 开关回归、ACL 裁剪无侧信道、主路径 `[C4]` 零拦截、断链与同义词冲突检出）；`lint:spec-docs` 通过。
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

## 2. MCP Proxy 旁路只读接入

### 2.1 Feature Flag 与零回退成本
- 新增环境变量 `LUCY_METRICS_MCP_ENABLED`（默认 `0` 关闭，灰度开启为 `1`）。
- 当 `LUCY_METRICS_MCP_ENABLED=0` 或 `metrics/` 目录不存在、或无任何 `certified` 指标时，`tools/list` **不暴露**指标工具，运行时指令与查数路径 100% 回归 v0.41 基线。

### 2.2 新增只读 MCP 工具（仅归属轻元数据预算桶）

1. **`lucy_metric_search`**：
   - 入参 JSON Schema：`{ query: string (1..120), domain?: string, limit?: integer (1..20, default 10) }`。
   - 确定性打分与排序（不引入向量模型或远程推理）：精确匹配 `id` / `name`（100）> 精确匹配 `display_name` / `synonyms`（80）> 前缀或子串命中 `display_name` / `synonyms`（60）> 子串命中 `description` / `business_formula`（30）；同分按 `binding.status === 'bound'` 优先，再按 `id` 字典序升序稳定排序。
   - 返回字段：`{ items: [{ id, display_name, domain, synonyms, description, business_formula, bindingStatus, connection?, source?, measure_ref? }], totalMatched }`。
2. **`lucy_metric_read`**：
   - 入参 JSON Schema：`{ id: string }`。
   - 返回完整已认证指标的业务口径、`format`、`ai_context`（`instructions` + `caveats`）、已授权的 `binding` 详情（含 `default_segments`、`default_time_dimension`、`allowed_dimensions`）以及 `verified_queries` 问法示例；未找到或无权限统一返回 `{ error: 'metric_not_found', message: '未找到可见的已认证指标' }`（无侧信道区分）。

### 2.3 ACL 权限裁决与无侧信道规则
- **已绑表指标（`binding.status != unbound`）**：必须经既有 `acl.check()` 校验当前 Token 对 `(binding.connection, binding.source)` 具备读权限。**无权限时静默过滤**（`lucy_metric_search` 不返回该条目，`lucy_metric_read` 返回未找到/不可见），绝不泄露未授权库表名、字段或表达式。
- **未绑表纯业务指标（`binding.status == unbound`）**：仅包含纯业务文字口径（不含任何物理表信息），按角色是否允许访问指标字典或默认对已授权问答角色只读可见（不授予任何查数权限）。
- **主路径保护（`[C4]`）**：
  - `lucy_metric_search` / `lucy_metric_read` 归入轻元数据工具额度桶，不占用 `lucy_query` 重查询预算。
  - 在 `data-qa-instructions.md` 中仅追加一条可选补充指引（遵循 `[C1a]/[C1b]`）：当用户使用业务指标黑话且 `lucy_metric_search` 在 `tools/list` 可见时，可先检索指标口径与对应 `source.measure`，再沿用 `lucy_read_source` → `lucy_query` 主路径取数；**禁止**要求所有简单查数强制先调指标工具。

## 3. 核心流程（伪代码）

```text
# ---- 旁路静态巡检（只读、非阻断）----
function checkMetricCatalogHealth(contentPaths):
  metrics = loadMetricCatalog(contentPaths)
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

# ---- MCP Proxy 旁路只读工具 ----
on lucy_metric_search(args, identity):
  if not env.LUCY_METRICS_MCP_ENABLED: return toolNotAvailable()
  certified = loadCertifiedMetrics(contentPaths)
  visible = certified.filter(m =>
    m.binding?.status == "unbound" OR acl.canReadSource(identity, m.binding.connection, m.binding.source)
  )
  hits = deterministicMatch(visible, args.query, args.domain).slice(0, clamp(args.limit, 1, 20))
  return ok(projectSummary(hits))

on lucy_metric_read(args, identity):
  if not env.LUCY_METRICS_MCP_ENABLED: return toolNotAvailable()
  m = findCertifiedMetricById(contentPaths, args.id)
  if not m: return notFoundOrInvisible()
  if m.binding?.status != "unbound" and not acl.canReadSource(identity, m.binding.connection, m.binding.source):
    return notFoundOrInvisible()                        # 无侧信道，不泄露未授权表
  return ok(m)
```

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问业务黑话/同义词时 Agent 易猜错表或误用 `AVG` 算比率；关开关时走既有主路径 | 开启后 Agent 可直接检索已认证指标的同义词、`source.measure` 与避坑规则；既有纯表查数主路径零拦截 | ↑ | SC-06、SC-07、SC-10 | — |
| P2 治理方 | 底层表 `measures`/`segments` 变更后，难以察觉哪些业务指标口径已断链或同义词撞车 | WebUI 列表可见非阻断断链与同义词冲突提醒，且不卡住原表发布流程 | ↑ | SC-01–SC-04 | — |
| P3 运维方 | 新增 MCP 能力可能增加上线回归风险 | 提供 `LUCY_METRICS_MCP_ENABLED` 一键灰度开关，关闭即 100% 回归 v0.41 基线 | ＝ | SC-05、SC-11 | — |
| P4 管理层 | 难以区分“业务写了口径”与“口径真实可执行且无断链” | 可通过健康巡检结果直接看到已认证指标的绑表完好率与冲突数 | ↑ | SC-01、SC-04 | — |

## 5. 验收与完成定义（SC-01–SC-12）

使用 Docker lean 夹具与 Proxy 自动化单测/集成测试（纯后端/MCP 逻辑为主；WebUI 健康徽章复验并入 Spec 02 浏览器套件）：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | 源表删除/改名、`measure_ref` 不存在、`default_segments` 失效、`allowed_dimensions` 失效 → 巡检准确报出对应规则码 | 单测 |
| SC-02 | 两条 `certified` 指标同义词规范化冲突 → 报 `METRIC_SYNONYM_CONFLICT`；`draft` 或 `deprecated` 指标不误报冲突 | 单测 |
| SC-03 | 存在断链指标时，现有 `semantic-layer/` 保存与发布工作台照常成功（非阻断） | 集成测试 |
| SC-04 | `GET /api/metrics/health` 返回结构化健康摘要，无 `metrics/` 目录时返回空告警 | 单测 |
| SC-05 | `LUCY_METRICS_MCP_ENABLED=0` 时，`tools/list` 不含 `lucy_metric_*`，既有 MCP 测试集 100% 通过 | Proxy 集成测试 |
| SC-06 | `LUCY_METRICS_MCP_ENABLED=1` 时，`lucy_metric_search` 仅返回 `certified` 指标，`draft`/`deprecated` 不可见 | Proxy 单测 |
| SC-07 | 通过同义词（如「毛利率」）调用 `lucy_metric_search` → 命中 `sales.profit_margin`，`lucy_metric_read` 完整返回 `ai_context.caveats` 与 `binding` | Proxy 单测 |
| SC-08 | 对无权限 `connection`/`source` 的已绑表指标：`lucy_metric_search` 静默排除，`lucy_metric_read` 返回不可见且不回显表名/SQL | Proxy ACL 单测 |
| SC-09 | 未绑表（`unbound`）纯业务指标在 `certified` 状态下可返回文字口径，且不包含任何物理库表字段 | Proxy 单测 |
| SC-10 | `[C4]` 主路径验证：不调用 `lucy_metric_*` 直接走 `lucy_catalog` → `lucy_read_source` → `lucy_query` 仍 100% 畅通，无额外拦截 | Proxy 集成测试 |
| SC-11 | `lucy_metric_*` 计入轻元数据预算桶，不消耗 `lucy_query` 重查询次数与忙时 | Proxy 单测 |
| SC-12 | `lint:spec-docs` 通过 | 门禁 |

## 6. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 默认倾向 |
|---|---|---|---|
| O1 | `binding.status === 'unbound'` 的纯文字已认证指标在 MCP 中的可见策略？ | A. 对所有已登录问答角色可见（仅返回纯文字口径，不含任何物理库表信息）；B. 需在角色上显式勾选 `metrics_read` 权限才可见 | **A**（降低初期启用门槛，且无物理表泄露风险） |
| O2 | `lucy_metric_*` 命中但对应源表存在 `METRIC_SOURCE_MISSING` 断链时如何返回？ | A. 仍返回业务文字口径并附带 `bindingHealth: 'broken_link'` 提示，不阻断回答；B. 从搜索结果中隐藏 | **A**（诚实披露断链，避免静默消失） |

## 7. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-11 | 补齐 REQ-0242 与配对 Plan 关联、健康巡检响应契约、MCP 工具 JSON Schema 与确定性排序规则、O1–O2 待裁定项 |
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立非阻断断链/同义词巡检与受 Feature Flag + ACL 控制的 MCP 旁路只读发现工具 |
