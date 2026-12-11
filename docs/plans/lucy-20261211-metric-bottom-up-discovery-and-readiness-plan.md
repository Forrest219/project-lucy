# Lucy v0.43 指标双向起跑、Agent 就绪态与变更轻量提示 Plan（Spec 03.5 / Wave 2.5）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan（配对 Spec 03.5 / Wave 2.5） |
| 稳定 ID | REQ-0251（[需求正文](../backlog/entries/REQ-0251-metric-bottom-up-discovery-and-readiness.md)） |
| 版本 | v0.1-draft |
| 日期 | 2026-12-11 |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft 草案（2026-12-11 委托人批准起草并落盘提交；2026-12-12 定档随 0.43 第一批发布；终稿未确权；未获开发授权；禁止改运行代码；仅限独立分支 `feat/0.43-metric-catalog`，禁止合入 `lucy-v0.42`）；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 2026-12-11 委托人仅批准起草并落盘提交本套件；2026-12-12 定档随 0.43 第一批发布；终稿确权（S2）与开发授权（S3）另行发放；未获授权前严禁修改运行代码 |
| 验收 | 未执行（SC-01–SC-10 待 S3 实现后按后端单测、Playwright 浏览器验证与门禁逐项取证） |
| 配对 Spec | [`lucy-20261211-metric-bottom-up-discovery-and-readiness-spec.md`](../specs/lucy-20261211-metric-bottom-up-discovery-and-readiness-spec.md) |

## 目标

在不引入新数据库、不新增侧边栏路由、不改动 `lucy_query` 执行引擎与 `publish-coordinator.ts` 的轻量级边界内，分三步交付 Wave 2.5：

1. 扩展 `MetricBindingSchema` 可选 `granularity` / `scope` 字段并增强 MCP `readiness` 派生与排序；
2. 落地 `GET /api/metrics/discover` 与 `POST /api/metrics/discover/import` 只读发现与批量草稿导入端点；
3. 在 `/metrics` 落地轻量「从语义层发现」弹窗及 `MetricDrawer` 已认证核心变更非阻断提示。

## 开工前置

1. 完成配对 Spec 03.5 的交互评审 Q1–Q6 与开放裁定项 O1–O2 拍板，获得委托人 S2 终稿确权与 S3 开发授权。
2. 确认工作分支为独立分支 `feat/0.43-metric-catalog`（禁止在 `lucy-v0.42` 实施）。
3. 核对 Wave 1（`REQ-0240`/`0241`）与 Wave 2（`REQ-0242`）既有指标单测全绿作为改前基线。

## 实施步骤

### Step 1：Schema 与 MCP `readiness` 派生（后端纯逻辑）

- 修改 `webui/shared/metric-schema.ts`：在 `MetricBindingSchema` 与 `MetricItemSchema` transform 中新增可选 `granularity`（`<= 64`）与 `scope`（`<= 200`），保持 `schema_version: 1` 与存量 YAML 完全兼容。
- 修改 `webui/server/proxy/metric-tools.ts`：
  - 新增纯函数 `computeMetricReadiness(metric, isBrokenLink)`，派生 `query_ready` / `glossary_only` / `needs_attention`；
  - 更新 `executeMetricSearch` 排序（`score` → `readiness` → `id`），在返回项增加 `readiness`、条件透出 `granularity`/`scope`（仅非 `unbound`）与 `ai_context.caveats` 摘要（前 3 条 + `caveatsCount`）；
  - 更新 `executeMetricRead` 返回 `readiness`。
- 补齐 `webui/server/__tests__/metric-schema.test.ts` 与 `webui/server/__tests__/metric-mcp-tools.test.ts` 覆盖 SC-01、SC-04、SC-05。

### Step 2：Bottom-Up 只读发现与批量草稿导入 API

- 修改 `webui/server/metrics.ts`：
  - 新增 `GET /api/metrics/discover`（Admin / Ops 只读）：复用既有语义层只读摘要缓存，按 `(connection, source, measure_ref)` 去重排除非 `deprecated` 已纳管指标，支持 `connection`/`q`/`limit`，异常时降级 `200 { degraded: true }`；
  - 新增 `POST /api/metrics/discover/import`（Admin 写）：单次上限 100 条（超限 `413`），复用 `metric-store.ts` 按域加锁原子落盘为 `draft + bound`，跳过冲突项并保护 `certified` 条目。
- 补齐 `webui/server/__tests__/metrics-api.test.ts` 覆盖 SC-02、SC-03。

### Step 3：WebUI 轻量发现弹窗与已认证变更提示

- 修改 `webui/src/lib/metrics-api.ts`：新增 `discoverSemanticMeasures`、`importDiscoveredMetrics` 客户端封装与类型定义。
- 新增 `webui/src/components/metrics/MetricDiscoverModal.tsx`：复用 `webui/src/components/ui/` 原语，实现加载/空/错误/0 条/成功/部分导入摘要完整状态，技术标识统一带 `translate="no"`。
- 修改 `webui/src/pages/Metrics.tsx`：页头动作组为 Admin 增加次按钮「从语义层发现」（保持「新建指标」为唯一 primary），导入完成后刷新列表并展示摘要。
- 修改 `webui/src/components/metrics/MetricDrawer.tsx`：
  - 在「表与语义绑定（可选）」折叠区增加可选 `granularity`、`scope` 输入框；
  - 为 `certified` 指标核心公式/绑定字段改动添加非阻断提示条与可选「保存时降级为草稿（`draft`）待复核」开关。
- 补齐 `webui/src/__tests__/metrics.test.tsx` 组件单测，并运行 `npm run lint:design-system`。

## 浏览器验证

- 路由：/metrics
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 验收

1. 后端单测：`vitest` 定向运行 `metric-schema.test.ts`、`metrics-api.test.ts`、`metric-mcp-tools.test.ts` 全绿（SC-01–SC-05）。
2. 前端单测与门禁：`metrics.test.tsx` 全绿、`npm run lint:design-system` 零报错（SC-08）。
3. 浏览器验证：完成 SC-06、SC-07 实测取证并记录耗时。
4. 边界核验：`git diff --stat` 确认未修改 `lucy_query` 执行链、`publish-coordinator.ts`、`semantic-layer/` 及侧边栏导航文件（SC-09）。
5. 文档门禁：`npm run lint:spec-docs` 零错误零警告（SC-10）。

## 完成定义

- SC-01–SC-10 全部闭环并具备可复现证据；
- 所有代码与文档改动严格隔离在 `feat/0.43-metric-catalog` 分支；
- 本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 大目录场景下 `GET /api/metrics/discover` 扫描语义层耗时偏高 | 复用既有 `catalog-yaml-cache.ts` 只读缓存，默认 `limit=100` 上限 `200`，异常降级不阻塞主表 |
| 同名 measure 在不同源表下自动生成的 `suggested_name` 冲突 | 批量导入采用 `skip` 保护策略并返回逐行冲突报告，用户可在弹窗中先修改建议标识 |
| `certified` 指标变更提示过于打扰日常微调 | 仅对核心公式/绑定字段触发且默认非阻断，修改同义词/说明/避坑提示不触发 |
