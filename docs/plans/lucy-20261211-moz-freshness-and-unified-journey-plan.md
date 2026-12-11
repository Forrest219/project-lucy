# REQ-0250 Moz 集成 I3：物理新鲜度／血缘透传与孪生统一体验 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0250**（P1，目标列车 **`v0.45.0`**，拟待开线授权） |
| 状态 | S0｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-10`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) · [需求正文](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md) · 对侧 `project-moz` `SPEC-006` |

## 目标

将 Moz 物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`，在统一 Agent 运行时指令与工作台薄展示位中打通孪生一体体验，同时严守快慢路径隔离与零降级。

## 开工前置

1. 集成波次 I1（Handoff）与 I2（Staging）已收口。
2. `P0-B / REQ-030-028` 物理新鲜度合同口径定稿。
3. `v0.45.0` UX/UI 范围（`REQ-0214`）完成容量裁决与开线授权。
4. 委托人完成 Spec 评审与终稿确权，并明示 `REQ-0250` 开发授权（S0 → S3）。

## 实施步骤（未开工）

### Task 1：新鲜度／血缘缓存与透传 — 映射 `SC-01`／`SC-02`／`SC-03`

- 文件：`webui/server/proxy/mcp-proxy.ts`（`answer_verifiability` 组装）、Moz 新鲜度缓存读模型。
- 改动：对 Moz 加工表填充 `data_as_of`、`freshness_state`、`derived_from`；有界超时与故障隔离；`stale_error` 显式超 SLA 提示；不可用降级 `unknown`。
- 单测：四态透传、超时降级、延迟不增加。

### Task 2：统一 Agent 运行时指令 — 映射 `SC-04`／`SC-05`／`SC-06`

- 文件：`webui/config/data-qa-instructions.md`（部署启用 Moz 集成开关时动态注入）。
- 改动：默认走 Lucy；识别定时加工诉求时先 `lucy_prepare_moz_handoff` 再异步立项；状态查询不消耗问询预算。
- 单测：开关关闭零变更、开关开启路由正确、预算隔离。

### Task 3：工作台薄状态视图与降级 — 映射 `SC-07`／`SC-08`／`SC-09`／`SC-10`

- 文件：工作台薄展示位（随 `REQ-0214` 旅程设计统一评审）。
- 改动：四态（Loading / Empty / Error / Permission Denied）；staged 跳转发布工作台；Moz 宕机零降级；无旁路写按钮。
- 单测：四态、跳转、降级。

## 验收

`SC-01`–`SC-10` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 集成拖垮在线问数 | 缓存读 + 故障隔离 + 集成开关关闭时零暴露 |
| 水位不可用时伪造时间 | 诚实降级 `unknown`，严禁伪造或阻断问数 |

## 浏览器验证

不适用：本条主体为服务端新鲜度透传与运行时指令；工作台薄状态视图的 WebUI 交互合同随 `v0.45.0`（`REQ-0214`）UX 列车开线时按门禁补全。
