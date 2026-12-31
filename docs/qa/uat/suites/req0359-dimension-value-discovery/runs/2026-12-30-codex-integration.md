# REQ-0359 · 2026-12-30 集成复验

**BLOCKED** · v0.45.1 · S4.1 · `bd381ec74` · 维度负责人 · mip local 未闭合

[候选、复核与验收边界](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/reviews/2026-12-30-v0451-integration.md) · [双 CLI 逐轮记录](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/reviews/2026-12-30-v0451-dual-cli.md) · [前次记录](2026-12-29-codex-legacy-retest.md) · [预期和变体](../cases.md) · [夹具](../fixtures.md)

## 实测与偏差

full 身份读取 dimension_values。精确 channel=A，按 row_id、channel、code 与 row_count 核对，行键 1～6 依次为 A01、A01、A02、A02、A03、A03。精确 code=A02 命中行键 3、4。Claude Code 和 Kimi CLI 分别从渠道 A 追问原始行及指定 A02，均正确回答三码、六行、两行。三轮耗时分别为 12068 / 4904 / 6512 ms 和 11715 / 4760 / 4305 ms。自主查询的首问有分组，未当作两次同形六行回包。

restricted 首次纯 MCP 字符串条件被行权规则拒绝。保留身份改用结构化 eq 后，A 仅显示 A01 的 1、2 两行，A02 为零行，返回 scope_intersection_empty。双端分别按 row_id 和 code 分组核对，均报告两行及范围冲突。Claude 6102 / 7883 ms，Kimi 10400 / 6016 ms。静态分权不能证明撤权恢复。

## 逐项判定

按本候选的完整场景登记。局部命中仍有必测变体缺失时保留 BLOCKED。未跑项未评，前次结论沿原记录查阅。

| 编号 | 判定 | 本次覆盖与剩余工作 |
|---|---|---|
| SC-01 | BLOCKED | 定向同名三码，无误选，缺逐列改前对照 |
| SC-02 | BLOCKED | 未跑 limit 2、NULL 与空串 |
| SC-03 | BLOCKED | 未跑乱序异源同名 |
| SC-04 | BLOCKED | 三轮答复符合真值，缺完全同形回包对照 |
| SC-05 | BLOCKED | 未跑缺维度和旧声明 |
| SC-06 | BLOCKED | 静态 restricted 已验，缺隐藏列、跨快照和热撤权恢复 |
| SC-07 | BLOCKED | 双端命中，缺真实预览与断连 |
| SC-08 | BLOCKED | 未跑短名双匹配及通配字面量 |
| SC-09 | BLOCKED | 缺隐藏行键、已合并及未知续页边界 |
