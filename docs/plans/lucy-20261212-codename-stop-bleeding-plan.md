# 代号泄漏快速止血与未公开接口抢救 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.2-draft |
| 架构对齐 | MCP §2.2 · MCP §6.3 · MCP ADR-04 · MCP Phase 1 · AR-04 · ADJ-001 · ADJ-002 |
| 日期 | 2026-12-12 |
| 稳定 ID | REQ-0260 |
| 目标版本 | v0.42.0 |
| 本次优化计划版本 | v0.42.0 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与抢救） |
| 状态 | S1｜配对 Spec 草案（v0.2-draft 完成套件对抗审阅修订）；委托人 2026-12-12 批准快速止血与抢救挂 v0.42.0 并授权起草套件；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权；禁止在获得终稿确权与开发授权前修改运行时代码、启动变更验证容器或登记 UAT 通过 |
| 验收 | [Spec](../specs/lucy-20261212-codename-stop-bleeding-spec.md) SC-01–SC-08；全部未执行 |

## 目标

在 `v0.42.0` 发版锁仓前完成零协议破坏的内部代号快速止血与未公开敞口抢救：落地 `lint:codename-freeze` 冻名静态门禁（冻结基线只减不增），清除 `/help` 中的 `"Project Lucy"` 立项全称与 MCP `initialize` 指令散文中的 `"Lucy"` 系统自称，并协同 `REQ-0242`（`metric_search`／`metric_get` 规范主名）、`REQ-0254`（解除接入包 `lucy-connect` 目录名死锁与支持 `--server-name`）在正式公开敞开前切断新增代号债务。

## 开工前置

1. 本套件与 `REQ-0242`／`REQ-0254` 抢救增补条款完成终稿确权（S2），并另行取得委托人运行开发授权（S3）。
2. 盘点现行 `v0.41.1`／`v0.42.0` 已暴露的 `lucy_*` 工具名、`X-Lucy-*` 响应头、`lucy_*` 协议键、`lucy-*` URI scheme 与 `serverInfo.name` 存量值，生成只减不增的精确冻结基线表 `webui/config/codename-freeze-baseline.json`；基线与运行时真实 `tools/list` 的对齐以测试 harness 单测断言。按架构 v0.7 §6.3／ADR-04，0.42 不实现 `REQ-0252` ToolRegistry、不迁移前缀分支，Phase 1 落地后门禁切换为注册表同源派生。
3. 最低充分夹具档 `lean`（遵循 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用已有 Docker named volume，不跑万表重灌。

## 后续实施步骤（开发授权后执行）

1. **冻名静态门禁**：新增冻名扫描脚本与正反单测（TS／JS 仅扫字符串字面量与模板字符串，注释不参与判定），校验零 `"Project Lucy"` 运行时泄漏及零新增基线外 `lucy_*` 工具／头／协议键／URI scheme，并以单测断言基线与运行时真实 `tools/list` 暴露集对齐（不重构运行时清单结构）；本步同时清零已知存量泄漏点：`scripts/smoke/fast-smoke.mjs` 帮助文本、`scripts/eval/eval-runner.mjs` USAGE 文本、`scripts/smoke/p1-agent-e2e.mjs` Agent 提示词；同步在 `package.json`、`root-test-registry.json` 与 `docs/governance/test-layers-and-release-gates.md` 登记。
2. **帮助中心去立项代号**：清理 `docs/SYSTEM_HANDBOOK.md` 标题与正文首段、`webui/server/help-pages.ts` 机器索引导语、`webui/server/help.ts` 标题回退值中的 `"Project Lucy"`；手册正文 H1 改中性标题，页头与索引导语接入 `loadBrandingConfigCached()` 生效产品标题（默认占位 `Lucy WebUI`）并提供无异常中性回退，`branding.yaml` 缺失／损坏负控不返回 500；同步更新 `webui/server/__tests__/help.test.ts` 依赖旧标题的夹具与断言。
3. **运行时指令与工具描述自称清零**：更新 `webui/config/data-qa-instructions.md`、`webui/server/proxy/` 指令拼装（含 `# Lucy Data QA Runtime Instructions` 类标题、`staticCoreRuleLines` 散文与角色感知加载失败回退文案）及可见工具 `description` 中的系统自称主语为「服务端／MCP 网关」，核对存量已上线工具名引用保持零漂移；当指标灰度开启时指引仅引用 `metric_search`／`metric_get`；同步更新 `webui/server/__tests__/mcp-proxy-instructions.test.ts` 等依赖旧自称的断言。
4. **联动抢救核对**：与 `REQ-0242`（指标工具规范名 + 旧名仅 `tools/call` 兼容，同批更新 `acl.ts` 侧车清单、`question-experience.ts`／`usage-classification.ts` 分类与未知工具拒绝指引）、`REQ-0254`（接入包清单归属校验替代目录名死锁 + `--server-name`）同候选联测，确保不留跨模块死角。

## 依赖与收口边界（联动项）

| 依赖 | 现值 | 对本条的影响 | 降级出口 |
|---|---|---|---|
| `REQ-0242` SC-14 | S4.2 实测失败返工中 | SC-06 与指标工具改名同批实施 | 若指标工具未随 0.42 交付：保持默认关闭且不进 `tools/list`，SC-06 降级断言为「默认 `tools/list` 与指引均不出现 `lucy_metric_*`」，取证随 `REQ-0242` 闭环 |
| `REQ-0254` SC-21 | S4.1，完整 UAT BLOCKED | SC-07 与接入包解耦同批实施 | 包保持未公开发布时，SC-07 取证随 `REQ-0254` 闭环完成；本条 SC-01–SC-05、SC-08 先行独立取证 |

## 验收

按配对 Spec SC-01–SC-08 逐项取证：
- Day-0（第一梯队，5–10 分钟）：在 Docker `lean` 栈验证纯 MCP 握手 `instructions` 与可见工具 `description` 无代号自称且 `lucy_catalog` → `lucy_read_source` → `lucy_query` 真实查数成交；真实前台浏览器访问 `/help` 核对无 `"Project Lucy"` 并分列记录页面 `primaryReady` 体感耗时与 `/api/help/*` 接口耗时；同时覆盖匿名与登录态、`branding.yaml` 缺失与损坏两种负控。
- 工程与联动门禁：冻名门禁正负控单测（含 R-FREEZE-04 URI scheme 与基线 STALE 校验）、`REQ-0242` SC-14 与 `REQ-0254` SC-21 联动断言、全量文档与术语门禁通过。

## 浏览器验证

- 路由：/help
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7
- 证据：未执行

## 完成定义

- 当前阶段（本轮）：完成 `REQ-0260` Spec／Plan 起草及 `REQ-0242`／`REQ-0254` 联动条款修订，标注 `v0.42.0` 版本标签并通过静态文档门禁；不改变运行代码与现有测试台判定。
- 功能收口阶段（后续授权实施后）：SC-01–SC-05、SC-08 具备本机自动化、Docker 纯 MCP 正反对照与 `/help` 真实前台浏览器（含分列计时）证据；SC-06／SC-07 的联动取证可随 `REQ-0242`／`REQ-0254` 各自闭环完成（或按上表降级出口先行取证），测试台登记通过后按治理推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 清理 `instructions` 自称时误改了 `0.42` 现行工具名，导致模型调用未上线工具失败 | SC-04 强制断言指令内所有工具标识符均属于当次会话 `tools/list` 实际可见集合，并跑真实纯 MCP 查数成交 |
| `/help` 读取品牌配置失败导致登录故障时救急手册不可达 | `renderHelpEntryTitle` 对品牌读取全捕获并回退静态中性标题，SC-02 覆盖配置缺失／损坏负控 |
| 冻名门禁误伤历史兼容测试或允许基线静默膨胀 | 基线单列 JSON 并配单测锁死条目上限（只减不增），SC-01 正负夹具双重校验 |
| `REQ-0242`／`REQ-0254` 联动项延期导致本条卡死 | 「依赖与收口边界」预置降级出口：SC-06／SC-07 可按降级断言或随对应需求闭环取证，SC-01–SC-05、SC-08 不被联动项阻塞 |

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-12 | 配对 Spec v0.2-draft 审阅修订同步：补 `docs/SYSTEM_HANDBOOK.md` 与 `scripts` 存量泄漏清理、基线 JSON＋测试 harness 对齐（0.42 不实现 `REQ-0252` ToolRegistry，注册表收口归 Phase 1）、测试夹具同步、SC-06／SC-07 依赖降级出口与品牌负控取证；对齐架构 v0.7 ADR-04（`serverInfo` 与注册表归 `REQ-0252`）；仅文档修订，不改运行代码、未执行 UAT |
| v0.1-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 快速止血与未公开接口抢救范围起草配对 Plan；仅文档落盘，未改运行代码、未执行 UAT |
