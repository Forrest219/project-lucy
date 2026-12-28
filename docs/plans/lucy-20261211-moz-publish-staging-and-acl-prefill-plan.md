# REQ-0249 Moz 集成 I2：Moz 成品暂存入驻与血缘权限预填 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.2** |
| 日期 / 功能编号 | 2026-12-22／**REQ-0249**（P1，目标列车 **`v0.50.0` 能力测试**，S3 第二波已授权） |
| 架构对齐 | MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-22 获委托人放行 S3 第二波 `I2 + I3`，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)） |
| 授权边界 | **开发授权已获得（2026-12-22 S3 第二波）**。在独立 worktree `feat/req0249-0250-wave2` 实施 |
| 验收 | Spec `SC-01`–`SC-14`（最低充分夹具档：`lean`，复用既有 named volume，双栈 compose 显式项目名、会话结束 `down` 保留卷，见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；须执行双态回归：`modules.data_modeling.enabled=false` 零足迹 ＋ `enabled=true` 联调 ＋ 动态关闭安全） |
| 关联 | [Spec](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) · [需求正文](../backlog/entries/REQ-0249-moz-publish-staging-and-acl-prefill.md) · [v0.50.0 范围单](../releases/v0.50.0-scope.md) · 对侧 `project-moz` `SPEC-005` |

## 目标

在 `modules.data_modeling.enabled=true`（默认 `false`）时，通过基于 `REQ-0252`（`ToolRegistry`）与 `REQ-0200`（授权顺序）的模块级控制面工具 `gov_staging_submit`（仅限中性角色 `data_modeling_publisher`）幂等接收 `moz-to-lucy.publish.v1.json` 及语义／Wiki 草稿，落入默认 fail-closed 的 staged 暂存态；发布工作台按需挂载血缘与行策略预填插槽，管理员确认后复用 `REQ-0147/0148` 结算与执行层热重载，全程双主体审计；动态关闭模块后已发布成品持续可查、未审批 staged 草稿安全封存。

## 开工前置

1. ~~委托人完成 Spec 评审与终稿确权（S0 → S2）~~（已于 2026-12-22 完成 S2 独立终审确权，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）。
2. 与对侧 `project-moz` `SPEC-005` / `SPEC-006` 共同冻结 `moz-to-lucy.publish.v1` Schema 与 `gov_staging_submit` 回调契约。
3. 明确控制面入驻复用 `REQ-0161` 写锁与恢复围栏，不与发布工作台外层抢锁；复用 `REQ-0252`/`REQ-0200` 门禁基线。
4. 委托人明示 `REQ-0249` 开发授权（S2 → S3）。

## 实施步骤

### Task 1：模块门控与动态关闭安全 — 映射 `SC-13`／`SC-14`

- 文件：`webui/server/modules/data-modeling/staging.ts`、`webui/server/mcp/tool-registry.ts`、`webui/server/mcp/tool-profile.ts`。
- 改动：`modules.data_modeling.enabled=false` 时不注册 `gov_staging_submit` 与对应 WebUI 插槽；动态关闭后，已发布的语义产物与表保持可查，未审批 staged 草稿静默冻结且不可见。
- 单测：关闭态零足迹、动态关闭后已发布成品零回归与 staged 隔离。

### Task 2：接收、幂等与结构校验 — 映射 `SC-01`／`SC-02`／`SC-03`／`SC-04`／`SC-05`

- 文件：`webui/server/modules/data-modeling/staging.ts`、`webui/server/ops/ops-tools.ts`（复用 `normalizeOpsIdempotencyKey`）、`ops/ops-locks.ts` 与 `ops/ops-idempotency.ts`、`webui/server/proxy/acl.ts`（`checkToolChannelOnly`）、`audit.sqlite` 幂等表、overlay/Wiki 草稿落盘。
- 改动：`data_modeling_publisher` 写权校验（对齐 `REQ-0200` 顺序）；`idempotency_key` 幂等；`publish.v1.json` Schema＋PASS 证据＋禁 `ods_`＋overlay YAML 校验；staged 落盘不碰生效态。
- 单测和联调覆盖越权拒绝、结构校验、staged 不可见及 [Spec §2.1](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#21-与-spec-006-的传输和恢复约定2026-12-27-联调候选) 的传输和恢复约定。
- 真实 MCP 与默认落盘路径核验同键并发、异内容拒绝、不同主体拒绝、仅时间戳变化、重启重放和 HTTP 200 业务失败。逐项比对文件索引、批次数、`ops_operations` 终态与 `config_change_log` 两类主体。审批并发只结算一次，原审批回执补记时禁止二次重载。
- 对照声明逐件检查语义草稿和 Wiki 正文，验证无 Wiki、内联 Wiki 及重启重放。缺件、多件和冲突内容均不得落单。注入提交者审计失败，确认重放恢复前无法审批，同时验证旧缺件批次不因行权豁免而放行。

#### 私有部署增补（Moz US-030）

按 [Spec §2.2](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#native-revision) 同步 `publish.v1.schema.json`、后端产品类型与运行时校验。结构校验锁定版本字段互斥，运行时复核完整标识关系，不读取 Git。用旧包与新包分别验证授权、文件持久化、同键重放与换版隔离。对缺失、双填、格式错误、发布编号和键错绑、不同主体复用、附件变化、审批行权缺失逐项做负向测试。结果与跨仓实测分列，不改现行阶段。参见[成品版本接收复验](../reviews/2026-12-27-req0249-native-revision.md)。

### Task 3：发布工作台血缘权限预填插槽 — 映射 `SC-06`／`SC-07`／`SC-08`

- 按 SC-08 复验多上游混合豁免、历史批次重放与重启审批。只要视图仍要求行策略或留有继承键，无策略的普通审批必须失败。另验覆盖全部继承键的模板、全量合法豁免和管理员明确确认并记录原因的路径。

- 文件：发布工作台前端条件插槽与 `access.yaml` 预填逻辑（仅 `modules.data_modeling.enabled=true` 渲染，文案去供应商代号）。
- 改动：展示 `upstream_lineage` / `row_policy_inheritance`；`L25-14` 行策略模板预填；防误放行硬门闩（未配行策略即开放给受限角色时阻断＋二次确认）。
- 单测：预填正确性、硬门闩拦截、审计归因、关闭态 DOM 零残留。

### Task 4：发布结算与热重载复用 — 映射 `SC-09`／`SC-10`／`SC-11`／`SC-12`

- 改动：复用 `REQ-0147/0148` 结算、`REQ-0162` 批量写、Spec 191 热重载；`config_change_log` 双主体归因；重启安全隔离；既有非外部加工来源回归。
- 单测：批准上线、双主体审计、重启隔离、全量回归。

## 验收

`SC-01`–`SC-14` 全部通过（含关闭态零足迹、开启态联调与动态关闭安全）；定向与回归 vitest 全绿；`node scripts/lint-spec-docs.mjs` 与全仓门禁无新增违规。

## 完成定义

功能合同收口（S5）以 UAT 套件在隔离 Docker `lean` 栈实测 PASS 及收口记录落盘为准；本条定位为 `v0.50.0` 能力测试，收口不表示可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 未经审批自动开放新表 | staged 默认 fail-closed，批准前对问数 Agent 不可见 |
| 建批与审批同主体绕过四眼 | `config_change_log` 强制双主体归因（符合 D8） |
| 客户停购增值模块导致历史表不可查 | 已发布资产独立于模块开关，动态关闭仅停用新提交与预填插槽 |

## 浏览器验证

- 路由：/publish/workbench
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 2026-12-28 结算增量验证

沿用已授权的 I2 合同。单测覆盖 MySQL 元数据漂移和错误表绑定。隔离实例和在服实例均通过前台浏览器验证默认空选、仅选目标角色、批准与发布。在服试点从点击批准到页面显示结果用时 12,842 ms，审批 API 用时 12,659 ms。发布后通过 MCP 查询并比对核验日与五项汇总，首次查询用时 3,249 ms。

本次仅为结算路径增量验证，完整 E1 至 E9 套件另验。受管试点已核对手动运行、下一时刻和旧结算任务停用。按时钟自动执行及独立生产审批仍待核验。
