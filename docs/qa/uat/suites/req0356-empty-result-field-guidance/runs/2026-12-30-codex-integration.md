# REQ-0356 · 2026-12-30 集成复验

**BLOCKED** · v0.45.1 · S4.1 · `bd381ec74` · 空查负责人 · mip local 未闭合

[候选、复核与验收边界](../../../../../reviews/2026-12-30-v0451-integration.md) · [双 CLI 逐轮记录](../../../../../reviews/2026-12-30-v0451-dual-cli.md) · [前次记录](2026-12-29-codex-legacy-retest.md) · [预期和变体](../cases.md) · [夹具](../fixtures.md)

## 实测与偏差

合成 full 角色按 mapping.internal_name 精确查 A，纯 MCP 用 row_id 和 row_count 分组得到 0 行及 empty_result。人工换 external_name 后为 41 个独立行键。Claude Code 两轮 9982、6197 ms，先建议核对对外名，确认后取得 41 行。Kimi CLI 首轮明细遇 index_not_synced，转用计数得到 0，追问计数为 41，两轮 18483、6083 ms。单行计数零未作为零行提示证据。另开 Kimi 会话指定 row_id 分组，用结构化条件复验，0 行后建议核对外部名，明确改查后 41 组，两轮 12893、4987 ms。

restricted 对照详见 0359。两端均区分行权交集为空。Kimi 将上轮可见 A01 说成确切授权条件，未独立证实宿主取得该限制值的依据，保留观察。

## 逐项判定

按本候选的完整场景登记。局部命中仍有必测变体缺失时保留 BLOCKED。未跑项未评，前次结论沿原记录查阅。

| 编号 | 判定 | 本次覆盖与剩余工作 |
|---|---|---|
| SC-01 | BLOCKED | 同源合法换列 0 → 41，保留 Kimi 明细拒绝，缺现场原题全链路 |
| SC-02 | BLOCKED | 未跑 Z、撤定义和双候选 |
| SC-03 | BLOCKED | 结构化 A02 触发范围冲突，需补同词普通空查 |
| SC-04 | BLOCKED | 计数零单列，未跑断连与行数未知 |
| SC-05 | BLOCKED | 人工改查成功，缺拒绝建议对照 |
| SC-06 | BLOCKED | 静态行权已验，未跑撤权重放与恢复 |
| SC-07 | BLOCKED | 双端对照已跑，缺真实截短和断连 |
| SC-08 | BLOCKED | 未覆盖摘要不全、关系失效及不可筛选 |
| SC-09 | BLOCKED | 未跑无后续工具、同名键与保真跳过 |
