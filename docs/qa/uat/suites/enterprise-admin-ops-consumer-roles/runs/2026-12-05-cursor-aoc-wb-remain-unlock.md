# 2026-12-05 Cursor — REQ-0170 剩余臂解锁（17／12／18 重判）

| 项 | 内容 |
|---|---|
| 范围 | 重判 AOC-17／12／18；不重跑已 PASS 的 W-A／W-C／AOC-06 |
| 基线 | [W-B](2026-12-05-cursor-aoc-wb.md) · [LCR unlock](2026-12-05-cursor-aoc-wb-lcr-unlock.md) · [LCR-07ABC](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md) · [AOC-17](2026-12-05-cursor-aoc17.md) · [AOC-12 MIP](2026-12-05-cursor-aoc12-mip.md) |
| 总判定 | **AOC-17→PASS**；**AOC-12 仍 BLOCKED**（SEED 候选已固化，待具名接受）；**AOC-18 仍 BLOCKED**（概念 08 PASS／06 非故障 PASS WITH GAP；**故障臂／LCR-07B 仍缺**）。整套仍 **NOT PASS**。开发台仍 S4 |

## 用例重判

| 用例 | 原 | 本跑次 | 说明 |
|---|---|---|---|
| AOC-17 | NOT RUN | **PASS** | 新 Agent `aoc_sc20_explorer` 数据面→首次控制面转换；Ops／rename／revoke 负例齐全。[aoc17](2026-12-05-cursor-aoc17.md) |
| AOC-12 | BLOCKED | **BLOCKED** | SEED_ONLY 候选已写入 baselines；无 `LATEST.json`。[aoc12-mip](2026-12-05-cursor-aoc12-mip.md) · [seed-candidate](../../mcp-inquiry-performance/runs/2026-12-05-cursor-aoc12-seed-candidate.md) |
| AOC-18 | BLOCKED | **BLOCKED** | [概念 06／08](../../ops-concepts/runs/2026-12-05-cursor-aoc-concept-0608.md)：08 PASS、06 非故障 PASS WITH GAP；**LCR-07B／06 step5 故障注入仍 BLOCKED** |

## 非结论

- 不以本文件主张套件 PASS 或 S5。
