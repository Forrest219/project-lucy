# 行权限配置任务向导 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 状态 | S5.func｜**v1.0；功能合同已收口（2026-11-29）**；[收口记录](../reviews/2026-11-29-req0130-s5-closure-record.md) |
| 主 Spec | [`docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md`](../specs/lucy-20261128-row-policy-setup-wizard-spec.md) |
| 设计 | [`docs/design/design-2026-11-28-row-policy-setup-wizard.md`](../design/design-2026-11-28-row-policy-setup-wizard.md) |
| 授权边界 | 编排写入 + 页内向导；**不**改导航 IA；**不**改 FinalRows 代数 |
| 验收 | Spec SC-01–SC-18 |

## 目标

治理方在行权限视图一键完成「已有 Agent → 单表 → 行取值」，落成专用 Role 并将该 Agent 角色集合替换为仅此 Role；dryRun-first；半成功可诊断。

## 开工前置

- Spec／设计 §1–§3 已定；委托人「开 phase1」＝开发授权已获得。
- 复用现有 Role create／Agent patch／行策略预览；不另开 KTX 改动。
- `lint:spec-docs`（本条文件）与 `lint:terminology` 形态可绿（对抗轮次中保持）。
- 不改 `navigation.ts` 二级菜单（无 IA 独立确认需求）。

## 任务分解

1. **服务端编排**：`POST /api/admin/row-policy/setup-wizard` dryRun／commit。复用 `runRolesAgentMutationRequest`（或等价）、owner 门；**先鉴权后 createRole**。专用 Role＝v2＋`connections:[连接]`＋**单条 scoped tableSelector**（`names:[表]`＋内联 `row_policy`）；**禁止 catalog_bound**。`rowPolicyConfirmation` 仅在 Role create 消费一次；Agent patch 不二次消费。审计 action 固定 `row_policy_setup_wizard`。验收：SC-04–SC-07、SC-09–SC-11、SC-13–SC-16、SC-18。
2. **value-candidates**：`GET /api/admin/row-policy/value-candidates`；管理会话；≤500／≤5s；失败契约；禁候选集硬拒。验收：SC-08、SC-17。
3. **前端 CTA＋向导**：`RowPolicyView`「配置行权限」；三步＋确认；确认页旧→新角色＋constraints 披露；提交带 `replaceRoles:true` 与 confirmation。验收：SC-01–SC-03。
4. **门禁与回归**：组件／接口测；本条改动范围内 `lint:terminology`。验收：SC-12。

## 文件影响面（预估）

| 区域 | 职责 |
|---|---|
| `webui/server/admin/`（row-policy 路由／新 setup-wizard 模块） | 编排 API、candidates |
| `webui/src/pages/admin/RowPolicyView.tsx` | CTA |
| `webui/src/components/admin/RowPolicySetupWizard*.tsx` | 向导 UI |
| `webui/src/__tests__/`、`webui/server/__tests__/` | SC |

## 浏览器验证

- 路由：/admin/row-policies
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 验收

- SC-01–SC-18 均有通过证据（组件测／接口测／门禁）。
- `navigation.ts` 无新增侧栏项（SC-02）。
- 不得主张浏览器 UAT PASS／可上线。

## 完成定义

~~Kimi 三轮对抗定稿~~ **已完成** → 实现 Task 1–4 → SC 全绿 → 委托人验收 → 可提请功能合同收口（S5）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 替换角色误伤 | 确认页强制旧→新；dryRun |
| 半成功残留 Role | SC-10；补偿删除或明确下一步 |
| distinct 被当成存在性 | 文案披露；不硬拒未知值 |
