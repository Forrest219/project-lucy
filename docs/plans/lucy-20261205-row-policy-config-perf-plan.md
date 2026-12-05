# 行权限配置链路端到端性能提速 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 行权限配置链路端到端性能提速 Plan |
| 文档类型 | Plan |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-05 |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261205-row-policy-config-perf-spec.md) v0.2 |
| 适用范围 | 配对 Spec（REQ-0194）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261205-row-policy-config-perf-plan.md` |
| 稳定 ID | REQ-0194 |
| 状态 | S1｜v0.2 草案（已按评审意见修订）；终稿未确权；未获开发授权；测试台 NOT RUN；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 当前处于 v0.2 草案修订完成态。未获终稿确权（S2）与开发授权（S3）前禁止改运行代码。不改用户可见 WebUI 表面与导航 IA；本 Plan 不表示可上线 |
| 验收 | SC-01–SC-07；[UAT-SUITE-ROW-POLICY-CONFIG-PERF](../qa/uat/suites/row-policy-config-perf/suite.md) |

## 目标

按 [Spec](../specs/lucy-20261205-row-policy-config-perf-spec.md) v0.2（D1–D5）消除行权限配置链路中的固定冷开销、写后首查 10 倍抖动、过重 Agent 统计读取与单表字段解析阻塞，在严格守住完整影响面保存确认、WAL 权威一致性与失败关闭的前提下实现全链路量化达标；与交互 Spec（REQ-0193）保持 MECE 边界互斥。

## 开工前置

1. 完成 Spec v0.2 终稿确权（S1→S2）并获得委托人明确开发授权（S2→S3）。
2. 先在当前分支核对 `REQ-0172`（`previewProof`）与 `REQ-0189`（`requestedOnly`）已合入代码，确认不与二者缓存键或确认合同冲突；若与 REQ-0193 同批实施，建议先落本条后端接口与缓存层，再与 REQ-0193 串行合并共改前端文件（`RowPolicySetupWizard.tsx`、`RoleRowPolicyPanel.tsx`）。
3. 准备重建后的本机 Docker demo（标准测试档 lean；若已有 scale 水位则分列记录）用于修前／修后同环境配对计时（浏览器与 API 分列）。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | `templates/batch` 读上下文与单表目录接入完整五元组 `(projectRoot, authorityVersion, sourceMapVersion, enabledTablesDigest, policyGeneration)` 有界 LRU（上限 32、TTL 60s）＋ single-flight，禁负缓存；语义发布／Manifest 上传／目录重载时主动失效目录缓存 | `webui/server/admin/routes/row-policy.ts`（及对应目录失效钩子） | 服务端单测（命中／五维版本失效／主动失效／错误不缓存／等价性） |
| 2 | 写后低开销重编译＋WAL 权威接入＋异步预热：优化 `row-policy-views` 与下层 Role 编译记忆的选择性失效（避免写入清空未变 `sourceMap`/未变 Role），并在 `runtimeAck === true` 发布窗口释放后触发 single-flight 异步预热 | `webui/server/admin/row-policy-views.ts`、`webui/server/proxy/acl.ts`、`webui/server/admin/routes/row-policy.ts`、`webui/server/admin/roles.ts` | 服务端单测（写后立即首查 ≤ 250ms、WAL 一致性、并发竞态 single-flight） |
| 3 | `GET /api/admin/agents` 新增正交 `view=picker` 轻量投影（仅返回 `id/name/enabled/roles/role`，跳过权限摘要、时间线与 7 天统计，保持 WAL 代际校验），向导消费 `view=picker` | `webui/server/admin/agents.ts`、`webui/src/components/admin/RowPolicySetupWizard.tsx` | 服务端＋组件单测（默认及 `view=roster`／`projection=summary` 契约不变） |
| 4 | 服务端 `semantic-layer.ts` 对 `_schema/<schema>.yaml` 解析加按 `(relPath, mtimeMs, size)` 校验的有界 LRU 缓存（上限 32，禁负缓存）；前端 `RoleRowPolicyPanel` 配置 `source` 查询 `staleTime: 300_000` 及 hover／focus 防抖预取（并发 ≤ 2），在语义发布／Manifest 上传／Catalog Reload／表 YAML 导入时失效 | `webui/server/semantic-layer.ts`、`webui/src/components/RoleRowPolicyPanel.tsx`（及相关写入失效调用点） | 服务端单测（命中 ≤ 50ms＋文件改动即时 miss）＋前端组件单测（并发上限 ≤ 2 与失效） |
| 5 | 核对 `RoleDetail` 全部写路径与向导 `operation` 传递及 `previewProof` 签发复用，补齐热路径结构化观测日志（`cacheHit`／`proofUsed`／`durationMs`） | `webui/server/proxy/row-policy-preview.ts`、`webui/server/admin/roles.ts`、`webui/src/pages/admin/RoleDetail.tsx`（若核查有缺口） | 服务端单测（合法 proof 复用 `proofUsed: true`＋耗时对比＋篡改／版本失配拒绝） |
| 6 | Day-0：重建本机 Docker demo 后，执行同环境修前／修后真实前台浏览器（1920×1080）与 API 分列计时，加一次干净写窗保存与纯 MCP 问数，证据写入测试台 `runs/` | 测试台 `runs/` | SC-01–SC-07 |

## 浏览器验证

不适用：本条为纯配置链路性能优化，不改变用户可见 WebUI 表面（Spec 已登记交互合同豁免）；正式 UAT 仍按 `DEVELOPMENT.md`「验证策略：浏览器测试约束」在测试台跑次中记录真实前台浏览器（1920×1080）与 API 分列计时。

## 验收

以 Spec SC-01–SC-07 为准。必须提供本机 Docker demo 同环境修前／修后配对计时（浏览器与 API 分列）及版本变更／WAL 一致／失败关闭的等价断言；单测通过不代替 UAT PASS。

## 完成定义

- D1–D5 全部落地，单测与静态门禁全绿，且零可见 WebUI 表面变更。
- 测试台 `UAT-SUITE-ROW-POLICY-CONFIG-PERF` 必做用例全部 PASS，浏览器与 API 分列耗时全部达到量化门槛且零语义回归。
- 仅在全部 SC 关闭并有收口记录后，方可按流程推进至 S5（功能合同已收口）；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 缓存键漏绑 `enabledTablesDigest` 或 `policyGeneration` 导致模板可用性或快照身份陈旧 | 缓存键强制绑定完整五元组 `(projectRoot, authorityVersion, sourceMapVersion, enabledTablesDigest, policyGeneration)`，单测覆盖五维变化与主动失效 |
| 选择性失效 Role 编译记忆遗漏关联变更导致返回旧权限 | 严格按角色依赖与权威版本号做兜底校验，新增多角色交叉修改回归单测验证与全量重算逐字段等价 |
| 写后异步预热与并发写入争用发布锁 | 预热严格在发布窗口释放后执行且仅持只读快照，失败仅记日志不影响写入回执 |
| 悬停预取在多表快速滑动时放大服务端负载 | 前端增加 80ms 防抖与最大 2 路并发队列限制，并用组件测试锁死上限；服务端 Manifest 文件版本缓存承接直点与深链流量 |
| 实现期误改动可见 UI 文案／加载态破坏「交互合同豁免」 | CR 与浏览器回归对照严格验证零 UI 表面 diff |
