# REQ-0299 S2 终稿确权与 S3 开发授权记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | S2 终稿确权与 S3 开发授权记录 |
| 需求 ID | [REQ-0299](../backlog/entries/REQ-0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure.md)（P0，`v0.44.0` 发版阻断项） |
| 确权日期 | 2026-12-22 |
| 委托人 | Forrest |
| 关联 Spec | [REQ-0299 Spec](../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) v1.0 |
| 关联 Plan | [REQ-0299 Plan](../plans/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-plan.md) v1.0 |

## 确权与授权结论

1. **§7 待确认项裁定**：
   - 发生物理行折叠（`rowsCollapsed === true`）时的每行重复次数承载形态：采纳默认推荐方案——仅在发生折叠时保留技术计数列并重命名为 `_row_count`（若与用户请求列重名则退避 `_lucy_row_count`）随行返回，同时在 `answer_verifiability.detailRowCollapse` 与 `_meta.lucy.detailRowCollapse` 中显式披露 `rowsCollapsed: true`、`returnedGroups`、`collapsedGroupCount`、`physicalRowsInReturnedGroups` 与引导文案。
   - 同步批准排查并加固 `REQ-0300`（`5f570f31` 语义发布时序与角色测试停机排空/清理）。
2. **阶段推进**：
   - 委托人明示完成 `REQ-0299` **S2 终稿确权**（v1.0 设计冻结），并授予 **S3 开发授权**（允许修改运行代码）。
3. **不改变的边界**：
   - 不修改 KTX 上游源码；`REQ-0299` 功能合同收口 ≠ 发布取证通过 ≠ 可上线。
