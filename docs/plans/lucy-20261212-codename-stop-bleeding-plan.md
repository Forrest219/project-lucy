# 代号泄漏快速止血与未公开接口抢救 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 架构对齐 | MCP §2.2 · MCP §6.3 · MCP ADR-04 · MCP Phase 1 · AR-04 · ADJ-001 · ADJ-002 |
| 日期 | 2026-12-16 |
| 稳定 ID | REQ-0260 |
| 目标版本 | v0.43.0 |
| 本次优化计划版本 | v0.43.0 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与抢救） |
| 状态 | S5｜功能合同已收口（2026-12-16 UAT Build 2 PASS，SC-01–SC-08 全绿，`mip exempt`）；≠ 可上线 |
| 授权边界 | 功能合同已收口（S5）；本条收口不表示可上线。 |
| 测试套件 | [UAT-SUITE-CODENAME-STOP-BLEEDING](../qa/uat/suites/codename-stop-bleeding/suite.md) · PASS（[Build 2](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat-build2/report.md) · [首轮底账](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat/report.md)） |
| 验收 | [Spec](../specs/lucy-20261212-codename-stop-bleeding-spec.md) SC-01–SC-08 全通过；`mip exempt` |

## 目标

在 v0.43.0 完成冻名门禁、帮助中心与 MCP 指令去代号，复验现有指标工具兼容性，在公开分发前落实接入包目录与服务名解耦。

## 开工前置

1. REQ-0260 完成终稿确权并另获运行开发授权。沿用已收口的关联合同，核对 SC-21 实施边界。
2. 盘点现行 `v0.41.1`／`v0.42.0` 已暴露的 `lucy_*` 工具名、`X-Lucy-*` 响应头、`lucy_*` 协议键、`lucy-*` URI scheme 与 `serverInfo.name` 存量值，生成只减不增的精确冻结基线表 `webui/config/codename-freeze-baseline.json`；基线与运行时真实 `tools/list` 的对齐以测试 harness 单测断言。按架构 v0.7 §6.3／ADR-04，本项不实现 `REQ-0252` ToolRegistry、不迁移前缀分支，Phase 1 落地后门禁切换为注册表同源派生。
3. 最低充分夹具档 `lean`（遵循 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用已有 Docker named volume，不跑万表重灌。

## 后续实施步骤（开发授权后执行）

1. **冻名静态门禁**：新增冻名扫描脚本与正反单测（TS／JS 仅扫字符串字面量与模板字符串，注释不参与判定），校验零 `"Project Lucy"` 运行时泄漏及零新增基线外 `lucy_*` 工具／头／协议键／URI scheme，并以单测断言基线与运行时真实 `tools/list` 暴露集对齐（不重构运行时清单结构）；本步同时清零已知存量泄漏点：`scripts/smoke/fast-smoke.mjs` 帮助文本、`scripts/eval/eval-runner.mjs` USAGE 文本、`scripts/smoke/p1-agent-e2e.mjs` Agent 提示词；同步在 `package.json`、`root-test-registry.json` 与 `docs/governance/test-layers-and-release-gates.md` 登记。
2. **帮助中心去立项代号**：清理 `docs/SYSTEM_HANDBOOK.md` 标题与正文首段、`webui/server/help-pages.ts` 机器索引导语、`webui/server/help.ts` 标题回退值中的 `"Project Lucy"`；手册正文 H1 改中性标题，页头与索引导语采用与 `REQ-0261` §2.1.1 统一的 6 态受控读取（`missing`/`valid_empty` 消费默认占位 `Lucy WebUI`，`valid_override` 消费自定义品牌，`corrupted`/`unreadable` 禁止沿用旧缓存并回退中性标题，不返回 500，`recovered_after_refresh` 立即恢复）；同步更新 `webui/server/__tests__/help.test.ts` 依赖旧标题的夹具与断言。
3. **运行时指令与工具描述自称清零**：更新 `webui/config/data-qa-instructions.md`、`webui/server/proxy/` 指令拼装（含 `# Lucy Data QA Runtime Instructions` 类标题、`staticCoreRuleLines` 散文与角色感知加载失败回退文案）及可见工具 `description` 中的系统自称主语为「服务端／MCP 网关」，核对存量已上线工具名引用保持零漂移；当指标灰度开启时指引仅引用 `metric_search`／`metric_get`；同步更新 `webui/server/__tests__/mcp-proxy-instructions.test.ts` 等依赖旧自称的断言。
4. **联动验收**。按下表分开执行指标回归和接入包解耦，不重复整套宿主或指标规模矩阵。

## 依赖与收口边界

| 依赖 | 已有证据 | 当前候选必验 |
|---|---|---|
| REQ-0242 SC-14 | [S5 Build 2 PASS](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md)，候选 `b62fc065` | SC-06 保留开关、可见性、别名、ACL、预算、分类与拒绝指引。不重复 500／2000 巡检 |
| REQ-0254 SC-21 | [S5 PASS WITH GAP](../reviews/2026-12-13-req0254-s5-closure-record.md)，SC-21 未覆盖 | SC-07 在隔离目录验证安装、升级、诊断、移除与拒绝覆盖。尚未公开分发也不能代替通过 |
| REQ-0261 | 同列车品牌配置 | 同候选、配置、身份、页面与断言一致时共用 Help 证据，其他品牌面由原套件验证 |

## 验收

按[套件](../qa/uat/suites/codename-stop-bleeding/suite.md)先跑 Day-0，再补齐四组剩余断言。环境就绪后首轮目标 5–10 分钟，功能验证合计目标 30 分钟以内。首次构建、依赖安装与独立性能跑次分列计时，同时记录总墙钟时间。

| 实际变更 | 验证范围 |
|---|---|
| 冻名、文案、Help、指令描述、接入包 | A–D 功能组，保留真实入口和计时，`mip exempt` |
| 权限计算、目录遍历或动态指令加载算法 | 对变化路径追加对应规模基线对照，记录输入规模、可见集和耗时 |
| 缓存失效、并发控制或重载机制 | 按受影响专项合同追加一致性、并发或重载验证。仅专项要求时执行长稳或万表，先检查可复用卷 |

若实际变更扩至权限热路径、缓存或并发控制，升级为 `mip linked` 并追加受影响场景的 MIP。本次不变更发布门禁、HWS-07 或重启续取等独立专项要求。

## 浏览器验证

- 路由：/help
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7
- 证据：docs/reviews/2026-12-16-req0260-s5-closure-record.md

## 完成定义

SC-01–SC-08 全部通过（[首轮底账](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat/report.md)＋[Build 2 复验](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat-build2/report.md)），OBS-01 已修复闭环，清理完成，委托人授权收口至 S5（≠ 可上线）。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 清理 `instructions` 自称时误改了 `0.42` 现行工具名，导致模型调用未上线工具失败 | SC-04 强制断言指令内所有工具标识符均属于当次会话 `tools/list` 实际可见集合，并跑真实纯 MCP 查数成交 |
| `/help` 读取品牌配置失败导致登录故障时救急手册不可达 | `renderHelpPageHeaderTitle` 对品牌读取全捕获并回退静态中性标题，SC-02 覆盖配置缺失／损坏负控 |
| 冻名门禁误伤历史兼容测试或允许基线静默膨胀 | 基线单列 JSON 并配单测锁死条目上限（只减不增），SC-01 正负夹具双重校验 |
| 联动项缺证 | 分组保留实测结果，补齐 SC-06／07 前不报整套通过 |

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0-s5 | 2026-12-16 | OBS-01 修复（`135ce323`）后 Build 2 复验 B02+B05 307/307 PASS、C04 回归 22/22 PASS，叠加首轮 A01/A03/A08/C06/D07 全绿，委托人授权收口至 S5（≠ 可上线）。 |
| v1.0 | 2026-12-16 | 按已确权合同完成实施与本地工程检查。正式 UAT NOT RUN，阶段记 S4.1。 |
| v0.3-draft | 2026-12-14 | 更新 0.43 依赖与品牌回退判据，登记 lean 四组用例、证据复用和性能触发条件。仅文档修订。 |
| v0.2-draft | 2026-12-12 | 配对 Spec v0.2-draft 审阅修订同步：补 `docs/SYSTEM_HANDBOOK.md` 与 `scripts` 存量泄漏清理、基线 JSON＋测试 harness 对齐（0.42 不实现 `REQ-0252` ToolRegistry，注册表收口归 Phase 1）、测试夹具同步、SC-06／SC-07 依赖降级出口与品牌负控取证；对齐架构 v0.7 ADR-04（`serverInfo` 与注册表归 `REQ-0252`）；仅文档修订，不改运行代码、未执行 UAT |
| v0.1-draft | 2026-12-12 | 承接委托人批准的 `v0.42.0` 快速止血与未公开接口抢救范围起草配对 Plan；仅文档落盘，未改运行代码、未执行 UAT |
