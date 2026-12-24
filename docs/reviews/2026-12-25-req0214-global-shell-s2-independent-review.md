# REQ-0214 (2/4) 全局壳层与共享原语统一 — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0214 (2/4) Spec v0.2](../specs/lucy-20261207-global-shell-and-primitives-spec.md) · [Plan v0.2](../plans/lucy-20261207-global-shell-and-primitives-plan.md) |
| 基线锚点 | `main @ 2a8feae9` (`webui/src/app/navigation.ts`, `webui/package.json`) · 前置已定稿 [REQ-0214 (1/4) v0.2 (S2)](../specs/lucy-20261207-ux-foundation-and-tokens-spec.md) |
| 评审结论 | **READY（可推进至 S2 终稿确权；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **IA 入口数与前置基线校准**：已将陈旧的 `27 入口` 精确校准为 `main @ 2a8feae9` `webui/src/app/navigation.ts` 实值 **7 分组／28 入口**（`4 + 2 + 4 + 2 + 5 + 8 + 3 = 28`，含 `运行状态` 下 `/admin/ops-steps`）；清除 Plan 中过时的 `v0.40.0` 五道闸前置，衔接已 S2 定稿的 `REQ-0214 (1/4)` v0.2 Token 合同。
2. **共享原语与 Token 消费对齐**：锚定现行壳层与 `webui/src/components/ui/` 共享原语，明确 `StatusBadge.tsx` 向 `ui/StatusPill.tsx` 收敛并消费 `1/4` v0.2 语义 Token（零硬编码色值）；验证命令全部校准至 `cd webui && npm run ...` 真实脚本。
3. **交互合同豁免合规**：规则定义层尚未改动页面，逐页交互合同与元素清单由后续分批实施 Plan 及 3/4、4/4 子项承接。

## S3 实施期参考提示（Minor，非 S2 阻塞）

1. 在 S3 逐页 Plan 中钉死 5 个基准页路由路径，并将 `PageHeader` 动作数 ≤ 3 / 单 primary、`FilterInput` IME 组合安全（`compositionstart`/`compositionend`）与 Toast 避让 `PageHeader` 动作纳入可机检断言。
2. 在 S3 IA 门禁中一并明确禁止同数量下的重排、跨组挪动、未登记路由别名以及 `CommandPalette`/`breadcrumbs` 与 `navigation.ts` 标签漂移，并注明动态详情子路由的 H1 规则。
3. S3 实施时对全部壳层与共享原语统一执行零硬编码色值/间距检查（明确 `StatusBadge.tsx` 过渡弃用或移除门槛，以及 `BrandMark.tsx` SVG 若有品牌色豁免则显式登记）。
