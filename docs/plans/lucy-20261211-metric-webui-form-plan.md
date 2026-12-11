# Lucy v0.43 WebUI 轻量指标清单与 Excel 迁移 Plan（Spec 02）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.43 指标清单第一批 2/4） |
| 稳定 ID | REQ-0241 |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 02](../specs/lucy-20261211-metric-webui-form-spec.md) v1.0 · [需求正文](../backlog/entries/REQ-0241-metric-catalog-webui-and-csv-import.md) |
| 状态 | S3｜开发授权已获得（Wave 1 零运行时风险管理面，独立分支 `feat/0.43-metric-catalog` 实施中；2026-12-12 定档随 0.43 第一批发布；`/metrics` 导航 IA 已独立确认，Q1–Q6 已通过）；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3）并已独立确认新增 `/metrics` 入口；2026-12-12 定档随 0.43 第一批发布，明确要求**在独立开发分支 `feat/0.43-metric-catalog` 实施与验证，禁止合入 `lucy-v0.42`**；不接入 `publish-coordinator.ts` 与 KTX 重载流 |
| 验收 | Spec 02 SC-01–SC-12（后端 API 单测＋Playwright 真实前台 1920×1080 浏览器验证 E1–E9＋设计系统门禁） |

## 目标

基于 REQ-0240 的共享契约与原子存储层，交付独立 Fastify CRUD/导入/只读绑表选项接口（`webui/server/metrics.ts`）与 WebUI `/metrics` 轻量指标清单页（单主表 + 三区渐进侧滑抽屉 + CSV/Excel 批量导入弹窗），让业务方 30 秒内录入草稿指标、批量迁移旧 Excel 字典，同时支持治理方按需只读绑定语义层源表而不触碰发布流。

## 开工前置

1. REQ-0240（Spec 01）代码已落地或同批合入同一独立分支（禁止合入 `lucy-v0.41`）。
2. ~~委托人完成 Spec 02 终稿确权（S2），裁定 O2–O3~~ → **已满足（2026-12-11 推进至 S2）**；进入 S3 前须完成**交互评审 Q1–Q6 全部通过**。
3. ~~委托人对 `/metrics` 侧边栏导航 IA 变更（O1）给出独立明示确认~~ → **已满足（2026-12-11 委托人明示确认新增 `/metrics` 入口）**。
4. 委托人明确发放 `REQ-0241` 开发授权（S2→S3），在独立分支开发与验证。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 实现按域粒度写锁（跨域移动按字典序双锁防死锁）与 7 个 Fastify API（CRUD、`import-csv`、`binding-options`），接入 Admin 写 / Ops 只读鉴权守卫 | `webui/server/metrics.ts`、`webui/server/index.ts`（仅挂载路由） | 后端单测：SC-01、SC-05、SC-06、SC-07 |
| 2 | 实现前端 `/metrics` 列表页（搜索框遵守 IME 防中断、治理状态/绑表进度/业务域筛选、空态双引导、行操作） | `webui/src/pages/Metrics.tsx`、`webui/src/lib/metrics-api.ts` | 组件单测；`npm run lint:url-driven-input` |
| 3 | 实现三区渐进编辑抽屉（基础口径默认展开 4 必填、表与语义绑定折叠区级联下拉、Agent 避坑与校验折叠区）与 `button-feedback-honesty` 状态保护 | `webui/src/components/metrics/MetricDrawer.tsx` | 组件单测；SC-03、SC-04、SC-05、SC-10 |
| 4 | 实现 CSV / Excel（`.csv`/`.xlsx`）批量导入弹窗（UTF-8 BOM 模板下载、前端解析、6 列映射预览、`dryRun` 冲突高亮、500 行上限与 `certified` 保护） | `webui/src/components/metrics/MetricImportModal.tsx` | 组件单测；SC-06 |
| 5 | 路由注册与（获独立确认后的）导航菜单入驻，所有技术字段 DOM 补齐 `translate="no"` | `webui/src/app/App.tsx`、`webui/src/app/navigation.ts`、`webui/docs/00-product-terminology-standard.md` | `npm run lint:design-system`、`npm run lint:terminology`、`npm run lint:ia-boundary`、`npm run typecheck` |
| 6 | 本机 Docker lean 栈执行真实前台浏览器 Playwright 验证（1920×1080），覆盖 E1–E9 并记录页面与 API 耗时，证据落盘 `docs/reviews/` | `docs/reviews/` 浏览器验证证据 | SC-02–SC-10、E1–E9 全绿 |

## 浏览器验证

- 路由：/metrics
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 验收

以 Spec 02 SC-01–SC-12 为准：
- 后端 CRUD、写锁、CSV 预检与零发布耦合由 Vitest 自动化单测与集成测试验证。
- WebUI `/metrics` 必须在本机 Docker lean 栈上以真实前台浏览器（1920×1080）逐项核对 E1–E9 并记录分列耗时，证据写入 `docs/reviews/`；单测通过不代替浏览器验证。

## 完成定义

- 后端 API、列表页、三区编辑抽屉与 CSV/Excel 导入弹窗全部落地，SC-01–SC-12 与静态门禁全绿。
- 真实前台浏览器覆盖 E1–E9 并在 `docs/reviews/` 留证。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 语义层缓存异常或目录为空时阻断业务录入纯文字指标 | `/api/metrics/binding-options` 异常降级返回 `{ connections: [], degraded: true }`，仅在折叠区提示不阻塞保存（SC-05） |
| 批量导入误覆盖既有已认证口径 | 服务端强制保护 `certified` 条目，默认 `skip` 冲突行并在 `dryRun` 中显式标出（SC-06） |
| 跨域编辑指标时双文件写入出现死锁或半写 | 按 `domain` 字典序获取双锁并先后原子 rename，单测覆盖并发读写（SC-01） |
| 导航 IA 变更未经独立确认即合入 | 列为硬开工前置 #3，未确认前不得修改 `navigation.ts`（SC-09） |
