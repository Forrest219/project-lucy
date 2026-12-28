# REQ-0214 Spec 套件刷新与余量推迟记录

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-27 |
| 委托人指令 | 批准更新 0214 的 spec 套件，但推迟至 0.45.x |
| 工作树 | `wt-0214-ledger-sync`／分支 `docs/req0214-ledger-sync-20261227` |
| 范围 | 仅文档。刷新 3/4、4/4 合同，登记测试台套件，并把余量从 `v0.45.0` 改挂 `v0.45.x` |
| 不在范围 | 不改运行代码；不授予 S3；不把本次批准当成 v0.3 终稿确权；不改导航 IA；不把未合入的设计系统改版提案收成本条 SOT |

## 裁定

1. 子项 1/4、2/4 保持 `v0.45.0` 上的 S5 事实，不因余量推迟而重开。
2. 子项 3/4、4/4 刷新为 v0.3，阶段回到 S1，目标改为 `v0.45.x`。2026-12-25 独立终审只覆盖 v0.2。
3. 伞形 `REQ-0214` 余量阶段记 S1。`v0.45.x` 是 0.45 后续补丁列车族，具体补丁号尚未开线，不新建 `v0.45.x-scope.md`。
4. 2026-12-27 九页定点修复仍是单独授权的局部交付，不推进 3/4、4/4。
5. D1 保持现有视觉做精修。IA 继续冻结 7 分组／28 入口。

## 回链

- [3/4 Spec](../specs/lucy-20261207-journey-ux-unification-spec.md) · [3/4 Plan](../plans/lucy-20261207-journey-ux-unification-plan.md)
- [4/4 Spec](../specs/lucy-20261207-webui-visual-refinement-spec.md) · [4/4 Plan](../plans/lucy-20261207-webui-visual-refinement-plan.md)
- [REQ-0214](../backlog/entries/REQ-0214-lucy-0-45-ux-ui-unification.md)
- [v0.45.0 范围单](../releases/v0.45.0-scope.md)
