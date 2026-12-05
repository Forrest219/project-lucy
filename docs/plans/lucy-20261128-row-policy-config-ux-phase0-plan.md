# 行权限配置体验 Phase 0 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 状态 | S5.func｜**v0.1；功能合同已收口（2026-11-29）**；[收口记录](../reviews/2026-11-29-req0129-s5-closure-record.md) |
| 主 Spec | [`docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md`](../specs/lucy-20261128-row-policy-config-ux-phase0-spec.md) |
| 授权边界 | 仅 Phase 0 呈现／空态；**不**改 ACL／导航／任务向导 |
| 验收 | Spec SC-01–SC-10 |

**Goal:** 治理方能看懂本角色条件 vs 并集放宽；视图默认突出受限 Agent；模板加载诚实；scoped 未包装工具不暗示可取数。

## 目标

治理方能看懂本角色条件 vs 并集放宽；视图默认突出受限 Agent；模板加载诚实；scoped 未包装工具不暗示可取数。

## 开工前置

- 配对 Spec 终稿确权；Phase 0 范围钉死（仅呈现／空态，不改 ACL／导航／任务向导）。

## 验收

- Spec SC-01–SC-10 组件测全绿；`lint:terminology` 本条改动范围 0 命中；收口记录落盘。

## 风险

- 呈现改动误读为拦截语义：由「仅 Phase 0 呈现／空态；不改拦截代数」约束与组件测回归缓解。

## 任务顺序

1. C — `RowPolicyTemplatePicker` loading／空态 + `RoleRowPolicyPanel` 传 `isPending`
2. A — Role 预览本角色条件区 + 并集放宽警示
3. B — `RowPolicyDnfPreview` 默认隐藏全部行 Agent；`RowPolicyView` 启用
4. D — `AuthorizationResourceCard` 附注
5. 组件测试转绿；必要时 `lint:terminology`

## 文件地图

| 文件 | 职责 |
|---|---|
| `webui/src/components/admin/RowPolicyTemplatePicker.tsx` | C |
| `webui/src/components/RoleRowPolicyPanel.tsx` | C／A |
| `webui/src/components/admin/RowPolicyDnfPreview.tsx` | A／B |
| `webui/src/pages/admin/RowPolicyView.tsx` | B |
| `webui/src/components/admin/AuthorizationResourceCard.tsx` | D |
| `webui/src/__tests__/row-policy-templates.test.tsx` 等 | SC |
| `webui/src/__tests__/row-policy-dnf-preview.test.tsx` | SC |
| `webui/src/__tests__/authorization-summary.test.tsx` | SC-09／10 |

## 完成定义

- SC-01–SC-10 有通过测试
- 需求池／Spec 阶段回写
- ≠ 可上线
