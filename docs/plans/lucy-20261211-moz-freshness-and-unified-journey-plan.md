# REQ-0250 Moz 集成 I3：物理新鲜度／血缘透传与孪生统一体验 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.2** |
| 日期 / 功能编号 | 2026-12-22／**REQ-0250**（[P0 前置 I3](../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md#scope)，目标列车 **`v0.50.0` 能力测试**，拟待开线授权） |
| 架构对齐 | MCP §2.2 · MCP §6.3 · AUTH-06 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 状态 | S2｜v0.2 终稿已确权（2026-12-22 独立终审通过，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)；定档 `v0.50.0` 能力测试；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`（最低充分夹具档：`lean`，复用既有 named volume，双栈 compose 显式项目名、会话结束 `down` 保留卷，见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；须验证客户可见去代号与双态切换安全） |
| 关联 | [Spec](../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) · [需求正文](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md) · [v0.50.0 范围单](../releases/v0.50.0-scope.md) · 对侧 `project-moz` `SPEC-006` |

## 目标

在 `modules.data_modeling.enabled=true`（默认 `false`）时，通过插件化新鲜度/血缘只读 SPI（`GET /spi/products/<id>/status` 与 `GET /spi/products/<id>/freshness`）将外部数据加工与调度服务的物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`，在统一 Agent 运行时指令（按开关动态拼接）与工作台薄展示位插槽中打通统一体验，同时严守快慢路径隔离、客户可见去代号（遵循 `REQ-0260`/`REQ-0261`）与双态切换零降级。

## 开工前置

1. 集成波次 I1（`REQ-0248` Handoff）与 I2（`REQ-0249` Staging）已收口。
2. `P0-B / REQ-030-028` 物理新鲜度合同口径与对侧 `project-moz` `SPEC-006` 只读 SPI 冻结。
3. 本条与 `v0.45.0` `REQ-0214` 解耦（工作台薄状态位采用标准插件插槽，不以 `REQ-0214` 整车完成为硬前置）。
4. 终稿确权已完成（2026-12-22 独立终审通过，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）；待委托人明示 `REQ-0250` 开发授权（S2 → S3）。

## 实施步骤（未开工）

### Task 1：新鲜度／血缘缓存与透传 — 映射 `SC-01`／`SC-02`／`SC-03`

- 文件：`webui/server/modules/data-modeling/freshness-cache.ts`、`webui/server/proxy/answer-verifiability.ts`（扩展 `AnswerVerifiabilityBlock` 与 `BuildAnswerVerifiabilityInput`，保留 `cutoff` 原语义）、`webui/server/proxy/mcp-proxy.ts`（调用投影）。
- 改动：对外部加工成品表缓存式拉取 `GET /spi/products/<id>/freshness`，填充 `data_as_of`、`freshness_state`、`derived_from`；有界超时与故障隔离；`stale_error` 显式超 SLA 提示；不可用诚实降级 `unknown`。
- 单测：四态透传、超时降级、在线问数延迟不增加。

### Task 2：统一 Agent 运行时指令与去代号 — 映射 `SC-04`／`SC-05`／`SC-06`／`SC-11`

- 文件：`webui/server/modules/data-modeling/instructions-fragment.md`、`webui/server/proxy/mcp-proxy.ts`（仅 `modules.data_modeling.enabled=true` 时经纯静态零 I/O 握手指引路径动态拼接）。
- 改动：默认走 `data_query_run`（兼容别名 `lucy_query`）；识别定时加工诉求时先 `data_handoff_prepare` 再异步立项；状态查询不消耗问询预算；面向客户/Agent 文案严禁硬编码 `Moz` / `Project Lucy` 代号。
- 单测：开关关闭零变更、开关开启路由正确、预算隔离、去代号扫描全绿。

### Task 3：工作台薄状态插槽与双态切换安全 — 映射 `SC-07`／`SC-08`／`SC-09`／`SC-10`／`SC-12`

- 文件：工作台薄状态位插件插槽（仅 `modules.data_modeling.enabled=true` 挂载）。
- 改动：四态（Loading / Empty / Error / Permission Denied）；staged 跳转发布工作台；对侧宕机或动态关闭模块时零降级、零残影；无旁路写按钮。
- 单测：四态、跳转、宕机降级、双态热切/重启切换安全。

## 验收

`SC-01`–`SC-12` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈双态实测 PASS 及收口记录落盘为准；本条定位为 `v0.50.0` 能力测试，收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 集成拖垮在线问数 | 缓存读 + 故障隔离 + 开关关闭时零暴露 |
| 水位不可用时伪造时间 | 诚实降级 `unknown`，严禁伪造或阻断问数 |
| 客户可见界面泄漏内部代号 | 对齐 `REQ-0260`/`REQ-0261`，客户面统一中性术语与品牌占位 |

## 浏览器验证

不适用：本条主体为服务端新鲜度透传与运行时指令动态拼接；工作台薄状态插槽的 WebUI 交互合同随 `v0.50.0` 能力测试开线时按 `lint:spec-docs` 门禁补全。
