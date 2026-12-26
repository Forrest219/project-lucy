# REQ-0214 (2/4) 全局壳层与共享原语统一 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25（二轮源码级交叉复核闭合） |
| 评审对象 | [REQ-0214 (2/4) Spec v0.3](../specs/lucy-20261207-global-shell-and-primitives-spec.md) · [Plan v0.3](../plans/lucy-20261207-global-shell-and-primitives-plan.md) |
| 基线锚点 | `main @ 2a8feae9` (`webui/src/app/navigation.ts`, `App.tsx`, `webui/package.json`) · 前置已定稿 [REQ-0214 (1/4) v0.2 (S2)](../specs/lucy-20261207-ux-foundation-and-tokens-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项；二轮源码级复核检出的 4 项缺口均已在 v0.3 闭合） |

## 二轮源码级复核闭合清单（v0.2 → v0.3）

1. **原语字号冲突与组件缺陷裁决（缺口 1 已闭合）**：核验 `ui/StatusPill.tsx:31` `size="xs"` 为 `text-[10px]` 与 1/4 最小字号 12px 冲突、`ui/ModalDialog.tsx` 缺 `closeDisabled`、`PageHeader.tsx:55-61` 对 ReactNode 标题（`/admin/ops-steps`、`/admin/tokens`）同名面包屑抑制失效。v0.3 明确将 `StatusPill size="xs"` 升为 ≥ 12px、`ModalDialog` 补 `closeDisabled`、修复 `PageHeader` 面包屑抑制、`MetricCard` 纳入 `ui/index.ts`，且 `StatusBadge.tsx` 迁完 `Catalog.tsx` 后即移除。
2. **Toast／FilterInput 真实锚点与设计文档补齐（缺口 2 已闭合）**：明确 Toast 为 `sonner` + `App.tsx:733` `<Toaster richColors position="bottom-right" />`、FilterInput 协议为 `webui/src/lib/useUrlMirroredField.ts` + `.pl-input` + `lint:url-driven-input`；`Referenced Specs` 补引 `16-patterns-states.md`；同步将 `REQ-0214` 伞形需求正文从 `27 入口` 校准为 `28 入口`。
3. **2/4 与 3/4、4/4 的 S3 交付边界与路由分层（缺口 3 已闭合）**：消除“交互合同豁免 vs 改页面”歧义，明确 2/4 S3 交付共享壳层／原语修复＋显式钉死的 **5 个基准页**（`/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`，含其 4 页手写非 Radix 浮层收敛与前台浏览器即时计时）＋全站 28 入口多视口结构门禁；实盘其余 23 页存量债务（17 `pl-drawer-backdrop`、7 `pl-modal-backdrop`、12 `pl-wiki-preflight-*`、5 处局部状态标签）建立只减不增基线交由 3/4、4/4 清零；明确侧栏外 6 个独立功能页、10 条详情子路由、`/login` 与 `/wiki` 编辑态规则。
4. **门禁与验收脚本盲区补齐（缺口 4 已闭合）**：明确 `lint:ia-boundary` 仅验文案越界，7 分组／28 入口零漂移由 `navigation.test.ts` + `e2e:release-ux` 共同锁定；S3 扩展 `e2e:release-ux` 覆盖 `1440×900` 与 `1280×800` 横向溢出、同 action group 单 primary 及 5 基准页浮层键盘焦点，并向 `lint:design-system` 补齐 `StatusBadge` 与非 Radix 手写浮层只减不增基线。

## S3 开工前置（非 S2 阻塞）

1. 等待前置 `REQ-0214 (1/4)` Token 合同合入 `main` 后，本条为 5 份 Spec 中**最先可获批 S3 开发**的条目。
