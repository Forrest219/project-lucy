# REQ-0249 Moz 集成 I2：Moz 成品暂存入驻与血缘权限预填 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1-draft** |
| 日期 / 功能编号 | 2026-12-11／**REQ-0249**（P1，目标列车 **`v0.45.0`**，拟待开线授权） |
| 状态 | S0｜v0.1-draft 草案（2026-12-11 起草；终稿未确权；未获开发授权） |
| 授权边界 | **未获开发授权**。起草 Plan ≠ 终稿确权 ≠ 开工授权；未获开发授权前不得修改运行代码 |
| 验收 | Spec `SC-01`–`SC-12`（最小充分夹具档位：`lean`） |
| 关联 | [Spec](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) · [需求正文](../backlog/entries/REQ-0249-moz-publish-staging-and-acl-prefill.md) · 对侧 `project-moz` `SPEC-005` |

## 目标

通过既有 `lucy_config` 控制面幂等接收 `moz-to-lucy.publish.v1.json` 及语义／Wiki 草稿，落入默认 fail-closed 的 staged 暂存态；发布工作台展示上游血缘并预填行策略建议，管理员确认后复用 `REQ-0147/0148` 结算与执行层热重载，全程双主体审计。

## 开工前置

1. 委托人完成 Spec 评审与终稿确权（S0 → S2）。
2. 与 `project-moz` `SPEC-005` 共同冻结 `moz-to-lucy.publish.v1` Schema。
3. 明确控制面入驻复用 `REQ-0161` 写锁与恢复围栏，不与发布工作台外层抢锁。
4. 委托人明示 `REQ-0249` 开发授权（S2 → S3）。

## 实施步骤（未开工）

### Task 1：接收、幂等与结构校验 — 映射 `SC-01`／`SC-02`／`SC-03`／`SC-05`

- 文件：`webui/server`（`lucy_config` 控制面接收路径）、`audit.sqlite` 幂等表、overlay/Wiki 草稿落盘。
- 改动：`moz_publisher` 写权校验；`idempotency_key` 幂等；`publish.v1.json` Schema＋PASS 证据＋禁 `ods_`＋overlay YAML 校验；staged 落盘不碰生效态。
- 单测：越权拒绝、幂等去重、结构校验、staged 不可见。

### Task 2：发布工作台血缘权限预填 — 映射 `SC-06`／`SC-07`／`SC-08`

- 文件：发布工作台前端与 `access.yaml` 预填逻辑。
- 改动：展示 `upstream_lineage` / `row_policy_inheritance`；`L25-14` 行策略模板预填；防误放行硬门闩（未配行策略即开放给受限角色时阻断＋二次确认）。
- 单测：预填正确性、硬门闩拦截、审计归因。

### Task 3：发布结算与热重载复用 — 映射 `SC-09`／`SC-10`／`SC-11`／`SC-12`

- 改动：复用 `REQ-0147/0148` 结算、`REQ-0162` 批量写、Spec 191 热重载；`config_change_log` 双主体归因；重启安全隔离；既有非 Moz 来源回归。
- 单测：批准上线、双主体审计、重启隔离、全量回归。

## 验收

`SC-01`–`SC-12` 全部通过；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 未经审批自动开放新表 | staged 默认 fail-closed，批准前对问数 Agent 不可见 |
| 建批与审批同主体绕过四眼 | `config_change_log` 强制双主体归因（符合 D8） |

## 浏览器验证

本条涉及发布工作台增强，WebUI 交互合同与前台计时随 `v0.45.0` UX 列车开线时按 `lint:spec-docs` 交互合同门禁补全；当前 S0 草案未执行浏览器验证。
