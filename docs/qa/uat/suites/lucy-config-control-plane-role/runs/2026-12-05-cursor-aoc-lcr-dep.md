# 2026-12-05 Cursor — LCR 同候选依赖子集（挂 REQ-0170 AOC-06）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-LUCY-CONFIG-ROLE`／**REQ-0161**（本跑次＝**依赖子集**，服务 REQ-0170 AOC-06） |
| 候选 | 隔离 `lucy-aoc-req0170`＠WebUI `55181`／MCP `57886`；`gitSha=8214d4b9…`（与 AOC R0／W-A／W-B／W-C 同栈） |
| 证据 | [evidence/lcr-dep-probe.json](2026-12-05-cursor-aoc-lcr-dep/evidence/lcr-dep-probe.json) · [lcr09-copy-confirm.png](2026-12-05-cursor-aoc-lcr-dep/evidence/lcr09-copy-confirm.png) |
| 总判定 | **本依赖子集：AC4／5／8／9／10 有同候选独立结果**（多项 PASS／PASS WITH GAP）。**整套 LCR 仍 NOT PASS／BLOCKED 未关闭**（07A／07B／07C／11、Schema 移除、模板复制路径等未齐）。≠ REQ-0161 功能合同收口 |

## 用例矩阵（本候选）

| 用例 | AC | 结果 | 要点 |
|---|---|---|---|
| LCR-01／02 | AC1–3 | **PASS** | `demo_config` Token 仅 `lucy_ops_connection_tables`／`lucy_ops_source_import` |
| LCR-03 | AC4 | **PASS WITH GAP** | 停用 `superstore_returns` 预览＋提交 `operation_state=succeeded`；越权 `lucy-ops`→`ops_grant_unmatched`／`connection_out_of_scope`。**Schema 移除臂 NOT RUN** |
| LCR-04 | AC5 | **PASS** | `superstore_people` 导入→恢复均 `succeeded`；越权连接 `ops_grant_unmatched` |
| LCR-05 | AC6 | **PASS** | 问数 Agent 工具列表无 ops；直接调用两工具均 `ops_not_granted` |
| LCR-07 | AC8 | **PASS WITH GAP** | 所有者签发／续期（无新明文）／按 label 吊销；吊销后 initialize＝401；Ops 签发／续期／吊销均 `OWNER_REQUIRED`。**LCR-07A／07B／07C NOT RUN** |
| LCR-09 | AC9 | **PASS WITH GAP** | 前台 Chrome 从正式 `lucy_config` 复制 → `aoc_lcr_config_copy`；复读 `allow.ops` 两工具＋`demo-mysql`；Ops copy API → `OWNER_REQUIRED`。**参考模板路径 NOT RUN** |
| LCR-10 | AC10 | **PASS** | 写前／停用后／恢复后：orders 可查；returns 中段 `table_forbidden`，恢复后可查 |
| LCR-07A／07B／07C／11 | AC8／11 | **NOT RUN** | 竞态／故障矩阵／概念扩权／MIP 正式基线未在本候选执行 |

## 与 REQ-0170 的关系

- 本跑次满足 AOC-06 所挂 **AC4／5／8／9／10 同候选独立指针**（见 [AOC unlock](../../enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wb-lcr-unlock.md)）。
- **不**解锁 AOC-18（仍需 LCR-07A／07B／07C 与概念写独立结果）。
- **不**将 `UAT-SUITE-LUCY-CONFIG-ROLE` 测台改为 PASS。

## 判定

依赖子集可为 AOC-06 提供同候选证据 → **记本跑次依赖臂完成**。整套 LCR 因 07A／B／C／11 等缺口 → **套件仍非 PASS**。
