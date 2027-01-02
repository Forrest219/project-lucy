# 角色保存无损与非授权编辑隔离 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.3（终稿） |
| 稳定 ID | REQ-0389 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | v0.46.0 |
| 版本归属 | [2027-01-01 批准的非核心缺陷修复](../backlog/README.md#非核心范围勘误)，不入既有核心分母 |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0389-role-save-lossless-authorization-intent.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-03 · AUTH-06 · ADJ-004 · ADJ-005 · AR-02 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S5｜功能合同已收口，v0.46.0 非核心缺陷修复（v0.3） |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../reviews/2027-01-01-req0389-0397-s2.md#req-0389) |
| 验收 | [SC-01～04](../qa/uat/suites/req0389-role-save/suite.md) · [测试台](../qa/uat/INDEX.md) |
| 配对 Spec | [功能合同](../specs/lucy-20270101-role-save-lossless-authorization-intent-spec.md) |
| 关联 | [REQ-0378 Plan v0.5](lucy-20270101-webui-mcp-tool-names-plan.md) |

## 目标

仅修补 2027-01-01 问题验证（`4b583cec1`）已证实的 4 项保存无损缺陷：前端仅改备注不发 `patch.allow`、服务端拒绝残缺 `patch.allow` 静默清空 `allow.tools`、未改 `allow.ops` 时不改写 `gov_semantic_publish` 字面量、明确含历史未分类工具角色的备注编辑边界。

## 产品取舍

任务：治理方在角色详情仅改备注时，不应重写授权或因残缺载荷静默丢失工具权限。

取舍：继承[配对 Spec](../specs/lucy-20270101-role-save-lossless-authorization-intent-spec.md#产品取舍)。裁剪原 v0.4 过度设计的双通道意图确认协议与重复 `acl.ts` 矩阵，保持最小改动面与既有 REQ-0143 恢复边界。

可验证结果：仅改备注的 PATCH 仅含 `patch.description`；`ops+wiki` 角色收到 `patch.allow: {}` 返回 400；`gov_semantic_publish` 字面量在非授权编辑中不被改写。

## 开工前置

1. 问题验证（`4b583cec1`）已完成，结论为转向收窄（见需求正文）。已完成 S2，委托人已授权开发。
2. 仅限隔离环境，先写 TDD 失败用例复现 389-A、389-B2b、389-B3、389-C，再最小修复。

## 源码依据与实施顺序

行号引用主干 `4b583cec1`，相对 `webui/`。

| 批次 | 必查源码 | 预期工作与退出条件 |
|---|---|---|
| A　服务端保存无损与残缺保护 | `server/admin/roles.ts:210–217,1198–1266,1340–1395,2440–2545,2743–2760,2920–2940,5069–5095`、`server/ops/ops-grants.ts:243–265` | ① `patch.allow === undefined` 时沿用原 `allow` 字面量，校验副本另做规范化与 ACL 预演，不将 `gov_semantic_publish` 静默改写为 `ops_semantic_publish`；② `patch.allow` 存在但省略原本非空的 `allow.tools` 时返回 400；③ 未触碰 `allow` 时允许含历史未分类工具的角色保存备注且 ACL 保持 fail-closed。SC-02、03、04 |
| B　前端最小载荷 | `src/pages/admin/RoleDetail.tsx:352–395,423–482,1037–1056`、`src/lib/rolePermissionDraft.ts:324–336,714`、`src/__tests__/role-detail.test.tsx:222–235` | 比对 `baseline` 与 `draft` 的授权字段，仅改 `description` 时 `patchDryRunBody` 仅发 `patch: { description }`（不附 `patch.allow`），兼容普通、全量 WAL 与专用备注三种入口。更新单测断言。SC-01 |

## 验收

SC-01～04 见配对 Spec。普通、全量 WAL 与专用 WAL 备注（`splitWalRoleWrite`）分别覆盖。最低配置 2C/4Gi，lean，小批量自建隔离夹具；纯 MCP 实调复用 `mip local` 核对原凭据允许与拒绝集合不变。用显式项目名和仓内 Compose 文件，结束 `down` 保留卷。

按 Spec 写入与冲突边界补齐对照。三入口各验预演、提交、回读及并发旧版本拒绝。专用入口以 Owner 和无行策略角色成功，额外字段、行策略角色及非 Owner 拒绝。普通与全量 WAL 分别验缺字段拒绝和显式合法撤权。原凭据在备注变更前后分别实调允许及拒绝样例，核对有效授权集。出现静默写入或准拒变化时停止，沿 REQ-0143 恢复并回读核验。

## S3 实测校正与兼容性

主干 [Docker 对照](../qa/uat/suites/req0389-role-save/runs/2027-01-01-baseline.md) 表明历史未分类键使混合角色整体编译失败。SC-04 因此同时覆盖正式角色编译，限于存在其他合法工具的角色，真实未知键不进入有效授权。已登记的控制面别名、绝对禁止项、通配及无有效工具的无效声明仍拒绝，不回退旧直配。既有正常角色的准拒保持不变。仅角色编译局部分支，复用原缓存、调度和执行入口，在同环境用混合角色及正常角色做 `mip local` 对照。

SC-01、E9 的无授权差异对照采用当前版本角色。历史 v1 沿用 U-VER-04（`permission-model-version.test.ts`）明确要求的选择器迁移并完整展示差异，不能隐藏迁移，也不能改写工具和运维授权。专用备注入口不声明对象写入能力，普通与全量 WAL 保留对象版本和行策略确认。

## 浏览器验证

- 路由：/admin/roles/:roleId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：docs/reviews/2027-01-01-req0389-s5-closure-record.md

## 风险与回退

| 风险 | 停止条件与应对 |
|---|---|
| 含历史未分类工具角色在放开备注保存时意外激活该工具 | 任一未分类工具被 ACL 放行即停止；未分类工具检查仍留在运行时 `acl.ts` fail-closed，且显式改授权后仍含未分类项则返回 400。 |
| 前端最小载荷判断漏检行策略或连接变更 | 任一真实授权改动被误判为“仅改备注”即停止；无法判定时保留草稿并提示重新加载，禁止自动回传整份授权。 |

## 完成定义

本次获授权推进至 S5。先记录失败回归，再实现并核验全部 SC。真实前台浏览器逐步即时计时，API 耗时分列，执行设计系统 lint，交互六问逐条留证。设计六问和运行表现已核验，详见[独立 CR 与收口记录](../reviews/2027-01-01-req0389-s5-closure-record.md)。

## 修订记录

2027-01-01 · v0.3 委托人明示确权至 S2。冻结备注最小提交、三入口版本校验与原凭据准拒回归。

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证结论转向收窄，聚焦 2 个实施批次与 SC-01～04，移除过度设计的双通道意图确认协议。

2027-01-01 · v0.1 自 REQ-0378 Plan v0.4 按 MECE 拆出，待问题验证。
