# 角色保存无损与非授权编辑隔离 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.3（终稿） |
| 阶段 | S5 |
| 稳定 ID | REQ-0389 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | v0.46.0 |
| 版本归属 | [2027-01-01 批准的非核心缺陷修复](../backlog/README.md#非核心范围勘误)，不入既有核心分母 |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0389-role-save-lossless-authorization-intent.md) · P1（不入既有核心分母） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-03 · AUTH-06 · ADJ-004 · ADJ-005 · AR-02 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S5｜功能合同已收口，v0.46.0 非核心缺陷修复（v0.3） |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../reviews/2027-01-01-req0389-0397-s2.md#req-0389) |
| 验收 | [SC-01～04](../qa/uat/suites/req0389-role-save/suite.md) · [测试台](../qa/uat/INDEX.md) |
| 收口范围 | SC-01～04，普通、全量 WAL 与专用备注入口 · [独立 CR 与收口记录](../reviews/2027-01-01-req0389-s5-closure-record.md) |
| 配对 Plan | [实施与验收计划](../plans/lucy-20270101-role-save-lossless-authorization-intent-plan.md) |
| 关联 | [REQ-0378 Spec v0.5](lucy-20270101-webui-mcp-tool-names-spec.md) · [REQ-0143 授权写入存活](../backlog/entries/REQ-0143-authorization-write-liveness.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方在 WebUI 仅修改角色备注（`description`）时，原 `allow.tools` 与 `allow.ops` 字面量逐项不变；服务端拒绝因残缺 `patch.allow` 省略 `tools` 导致的静默清权。未新增导航分组、二级菜单或分页 Tab，未触发导航 IA 独立确认。
- 本条出口：前端最小载荷提交、服务端未触碰授权字面量保真、残缺 `allow` 保护及三种写入入口（普通、全量 WAL、专用备注）回归通过（SC-01～04）。
- 不在本条出口：版本化双通道意图协议与签发确认令牌（问题验证已判定过度设计并裁剪）、工具名称统一与检索（REQ-0378）、凭据统计（REQ-0390）、排行快照（REQ-0397）、整版升级回退。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：治理方在角色详情仅改备注时，不应触发整份 `allow` 重写，也不应因旧端或残缺载荷省略 `tools` 而静默清空数据面工具权限。

取舍：按 2027-01-01 问题验证（`4b583cec1`）实测结论，仅修补已证实的 4 项缺口（前端非授权编辑发最小 `patch`、服务端拒绝 `patch.allow` 静默省去已有 `tools`、未改 `allow.ops` 时不静默改写 `gov_semantic_publish` 字面量、明确含历史未分类工具角色的备注编辑边界），不引入重型双通道意图确认协议，不重复验证已在 `acl.ts` 成立的正式角色/直配隔离。

可验证结果：仅改备注的请求不携带 `patch.allow`，落盘前后 `allow.tools` 与 `allow.ops` 逐项等价；残缺 `{ patch: { description, allow: {} } }` 对 `ops+wiki` 角色返回 400 拒绝而非静默清空 `wiki_search`；原凭据合法调用与拒绝集合保持不变。

## 核心流程（伪代码）

1. 前端加载角色时记录 `baseline` 与 `draft`；提交 PATCH 前比对 `allow` 是否实质变更：仅改 `description` 时仅发 `{ dryRun, version/baseObjectVersion, patch: { description } }`，不附带 `patch.allow`。（SC-01）
2. 服务端普通与全量 WAL 入口收到 PATCH：若 `patch.allow === undefined`，直接沿用当前权威原件的 `allow`（含原字面量，跳过对未改 `ops` 的别名改写）；若 `patch.allow` 存在但省略了原本非空的 `allow.tools`（如 `ops+wiki` 角色收到 `allow: {}`），返回 400 明确拒绝，要求显式提供目标 `tools` 或显式清空。（SC-02、03）
3. 专用 WAL 备注入口（`splitWalRoleWrite`）保持仅收 `patch.description` 与原 Owner/无行策略限制；请求体按下文专用入口白名单构造。（SC-01、03）
4. 角色含历史未分类工具（`tool_unclassified:*`）时：显式修改 `allow` 后仍有未分类项时保持原 400 fail-closed；仅改 `description` 且不触碰 `allow` 时按约定保留原 `allow` 不改写且不放行未分类工具执行。（SC-04）

## 一、合同细则（基于 4b583cec1 问题验证）

| 已证实缺口 | 现行行为（`4b583cec1` 实测） | 本条合同要求 |
|---|---|---|
| 1. 仅改备注仍发整份 `allow` | `RoleDetail.tsx:1045` 始终提交 `patch: { description, allow }`，存在旧端/错配覆盖风险，且被 `splitWalRoleWrite`（`roles.ts:2456`）以 400 拒绝 | 授权未变更时前端仅发 `patch: { description }`；变更预览仍展示真实 diff，提交后回读核验 |
| 2. 残缺 `patch.allow` 静默清空 `tools` | `mergeStoredOpsForPatch`（`roles.ts:210`）仅保护 `ops`；对 `ops_plus_wiki`（含 `wiki_search` + `allow.ops`）发 `patch.allow = {}` 返回 200 并清空 `wiki_search` | `patch.allow` 存在且原角色有非空 `allow.tools` 但载荷省略 `tools` 时，返回 400（`BAD_REQUEST`），禁止静默清空；确需撤除数据面工具须在 `allow.tools` 显式变更并走原确认流程 |
| 3. 未改 `ops` 仍被改写字面量 | 仅发 `patch: { description }` 修改 `pub_role` 时，`roles.ts:1256` 无条件执行 `normalizeGovernanceTool`，将 `gov_semantic_publish` 静默落盘为 `ops_semantic_publish` | 校验副本可做规范化与 ACL 预演，但未改 `allow.ops` 时拟落盘对象保留原字面量、顺序与字段存在性；仅在显式编辑 `allow.ops` 时按规范落盘 |
| 4. 含历史未分类工具的角色无法改备注 | `unknown_tool_role`（含 `unknown_custom_x`）仅发 `patch: { description }` 被 `roles.ts:1211` 以 `tool_unclassified` 400 拒绝 | 未触碰 `allow` 时允许保存备注并原位保留原 `allow`（运行时 ACL 仍 fail-closed 拒绝该未分类工具，绝不借机激活）；显式编辑后仍有未分类项时保持原 400 拒绝，要求先清理 |

**保留既有安全边界。** `ABSOLUTE_DENY_TOOL_NAMES`（如 `sql_execution`）的显式移除告警（`RoleDetail.tsx:1841`）、Owner 控制面门禁（`requireOwnerForOps`）、行策略预演绑定、并发版本校验与 REQ-0143 恢复边界均保持不变。`acl.ts` 已成立的正式角色/旧直配隔离不重复改动。

### 写入与冲突边界

- SC-01 对比同一版本加载的初始编辑草稿和当前草稿，覆盖行策略、连接与全部授权字段。仅备注变动时，预演和确认均省略 allow。不得用 UI 过滤后的工具列表重建权威原件。无法判定变更时保留草稿并提示重新加载。
- SC-02 普通与全量 WAL 在预演和锁内提交都按当前原件校验。省略整个 allow 沿用原件，提交残缺对象不得清权。显式空数组按原规则校验，合法撤权须能成交。已提供但缩短的完整列表仍走授权预演与确认，不推断旧端意图。
- SC-03 普通和全量 WAL 沿用各自版本及行策略确认。专用入口仅限 Owner、既有无行策略角色，沿用 version 和可选 operationId，不发送 baseObjectVersion 或行策略确认。陈旧版本返回 409，拒绝后不写入、不自动重试。快照不可用保持关闭写入。并发对照在预演后另行变更授权，旧确认不得覆盖新权限。
- SC-04 例外仅限已有未分类项原样保留的纯备注请求。授权编辑仍含未分类项时拒绝，显式清理后按正常授权校验。禁止工具、Owner、策略及运行时 ACL 校验不放宽。

## S3 实测校正与兼容性

主干 [Docker 对照](../qa/uat/suites/req0389-role-save/runs/2027-01-01-baseline.md) 表明历史未分类键使混合角色整体编译失败。SC-04 因此同时覆盖正式角色编译，限于存在其他合法工具的角色，真实未知键不进入有效授权。已登记的控制面别名、绝对禁止项、通配及无有效工具的无效声明仍拒绝，不回退旧直配。既有正常角色的准拒保持不变。仅角色编译局部分支，复用原缓存、调度和执行入口，在同环境用混合角色及正常角色做 `mip local` 对照。

SC-01、E9 的无授权差异对照采用当前版本角色。历史 v1 沿用 U-VER-04（`permission-model-version.test.ts`）明确要求的选择器迁移并完整展示差异，不能隐藏迁移，也不能改写工具和运维授权。专用备注入口不声明对象写入能力，普通与全量 WAL 保留对象版本和行策略确认。

## 受影响画像

依据[四画像](../governance/user-personas.md) §5。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P2 治理方 | 仅改备注会携带整份 `allow`，触发无谓 `ops` diff 或被专用备注入口拒绝 | 仅改备注发最小载荷，授权字面量不变，残缺 `allow` 不会误清工具 | 授权维护↑ | SC-01～04 | 残缺载荷 400 时保留草稿并提示刷新重提 |
| P1 问数方 | 治理误操作残缺载荷可能意外丢失 `wiki_search` 等工具权 | 非授权编辑不触碰权限，原 Token 合法调用与拒绝集合不变 | ＝ | SC-02、04 | — |
| P3 运维方 | 依赖既有恢复流程 | 写入失败仍沿原恢复流程 | ＝ | SC-03 | — |
| P4 管理层 | 查看既有治理结果 | 统计范围不变 | ＝ | SC-01 | — |

## 验收标准

| 编号 | 给定条件、动作与可证伪结果 |
|---|---|
| SC-01 | 在 `/admin/roles/:roleId` 打开含 `allow.tools` 与 `allow.ops` 的角色，仅修改备注并保存。抓包确认 PATCH 载荷仅含 `patch.description`（无 `patch.allow`）。在普通、全量 WAL 与专用 WAL 备注三种剖面下均保存成功，落盘前后 `allow.tools`（含 `sl_validate`、顺序）与 `allow.ops`（含 `gov_semantic_publish` 字面量）逐项相同。 |
| SC-02 | 对含 `tools: ["wiki_search"]` 与 `allow.ops` 的角色直接发送 `PATCH { dryRun: true/false, patch: { description: "x", allow: {} } }`。普通与全量 WAL 均返回 400，原角色未被写入，原 Token 调用 `wiki_search` 仍成功。对照：显式提交合法授权变更经预演确认后正常生效。 |
| SC-03 | 对含 `allow.ops: [{ tools: ["gov_semantic_publish"], ... }]` 的角色执行仅改备注（无 `patch.allow`），确认 `proposedYaml` 与落盘文件保留 `gov_semantic_publish` 字面量且运行准拒不变；显式编辑 `allow.ops` 时按现行规则校验并生效。 |
| SC-04 | 对含历史未分类工具 `unknown_custom_x` 的角色执行仅改备注（无 `patch.allow`），备注保存成功且 `allow.tools` 原样保留，纯 MCP 调用 `unknown_custom_x` 仍被 ACL 拒绝，合法已授工具 `lucy_query` 仍成功。显式修改后仍含未分类工具则返回 400。 |

最低配置 2C/4Gi，[lean 档](../qa/uat/scale-baseline.md)小批量自建隔离夹具。

## 交互合同

- 路由：/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：安全保存角色备注与授权，不因非授权编辑改写原权限
- 状态：首访：加载当前角色；空：无备注可留空；加载：禁用保存防重复；错误：400/409 在原面板提示原因并保留草稿；0 条：不适用（单角色详情）；成功：保存并回读最新状态；部分：含系统禁止工具时沿用原告警横幅
- 主动作：沿用「保存权限配置」与抽屉「确认保存」，每个动作组至多一个 primary，不做隐式授权改写或自动重试
- 决定信息：YAML diff 仅展示实际变更字段（仅改备注时无 `allow` 变更行）
- 术语：沿用已登记的角色、授权与工具术语
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，配置字面量与运行生效状态分开核对

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜角色详情编辑｜加载角色备注与授权，不触发草稿脏态
- E2｜/admin/roles/:roleId｜空｜角色详情编辑｜备注为空时允许填写并仅提交备注变更
- E3｜/admin/roles/:roleId｜加载｜角色详情编辑｜保存预演与提交期间禁用重复点击
- E4｜/admin/roles/:roleId｜错误｜角色详情编辑｜残缺载荷 400 或版本冲突 409 时保留草稿并给出刷新恢复入口
- E5｜/admin/roles/:roleId｜0 条｜角色详情编辑｜无权限变更时确认抽屉标明仅更新备注
- E6｜/admin/roles/:roleId｜成功｜角色详情编辑｜仅改备注后保存成功且回读授权原件不变
- E7｜/admin/roles/:roleId｜部分｜角色详情编辑｜含禁止或历史未分类工具时提示边界且不静默改写
- E8｜/admin/roles/:roleId｜主动作｜角色详情编辑｜确认保存变更
- E9｜/admin/roles/:roleId｜决定信息｜角色详情编辑｜完整 YAML diff 与实际提交字段一致

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 设计审阅依据

S3 设计审阅依据（Q1～Q6）：角色详情的备注编辑和确认抽屉承接主任务。页头返回与条件动作不超过三项，保存和确认分组。空备注可编辑，零授权变更时明示仅改备注，冲突保留草稿。沿用现有表单、抽屉及完整差异预览，禁止工具告警不隐藏。沿用已登记术语，标识符按下节防翻译。运行证据见[实栈跑次](../qa/uat/suites/req0389-role-save/runs/2027-01-01-candidate.md)。

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: 无（沿用已登记的角色、授权与工具术语）。Identifiers use `translate="no"` and `notranslate`.

## Design System Compliance

### Referenced Specs
- 采用 [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md)、[16 状态](../../webui/docs/design-system/16-patterns-states.md)、[20 页面布局](../../webui/docs/design-system/20-patterns-page-layout.md)。

### What This Change Follows
- 错误与冲突在原面板与确认抽屉呈现，不新增页面或导航项（未触发导航 IA 独立确认）。

### Exceptions (If Any)
- 无。

### Follow-up Needed
- S3 已完成设计审阅。前台浏览器实测与 API 计时见[实栈跑次](../qa/uat/suites/req0389-role-save/runs/2027-01-01-candidate.md)。

## 修订记录

2027-01-01 · v0.3 委托人明示确权至 S2。冻结备注最小提交、三入口版本校验与原凭据准拒回归。

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证结论转向收窄：聚焦 4 项已证实的保存无损缺陷，裁剪过度设计的双通道意图确认协议与重复 `acl.ts` 矩阵，SC 精简为 SC-01～04，路由聚焦 `/admin/roles/:roleId`。

2027-01-01 · v0.1 自 REQ-0378 Spec v0.4 按 MECE 拆出，待问题验证。
