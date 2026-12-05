# 2026-12-05 Cursor — REQ-0170 W-B 依赖解锁（同候选 LCR）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES`／**REQ-0170** |
| 范围 | 仅重判 AOC-06（及 AOC-16 写入臂指针）；不重跑其余 W-B 用例 |
| 依赖 | [同候选 LCR 依赖子集](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-dep.md) |
| 基线 | [W-B](2026-12-05-cursor-aoc-wb.md) |
| 总判定 | **AOC-06 → PASS WITH GAP**（门禁＋AC4／5／8／9／10 同候选有证；Schema 移除／LCR-07A–C 不在本条出口）。**AOC-18 仍 BLOCKED**。整套仍 **NOT PASS**。开发台仍 S4 |

## 重判矩阵

| 用例 | 原 W-B | 本跑次 | 说明 |
|---|---|---|---|
| AOC-06 | BLOCKED | **PASS WITH GAP** | Ops 签发 `OWNER_REQUIRED`（W-B）；助手预览／提交／越权／凭据生命周期／Role 复制见同候选 LCR AC4／5／8／9／10。GAP：AC4 Schema 移除、LCR 模板复制路径未跑 |
| AOC-16 | PASS WITH GAP | **PASS WITH GAP** | 写入提交臂现有同候选 LCR-03／10 证据可挂；仍不声称整套 LCR PASS |
| AOC-18 | BLOCKED | **BLOCKED** | 缺 LCR-07A／07B／07C 与概念写独立结果 |
| AOC-12／17 | BLOCKED／NOT RUN | 不变 | MIP／站点 Explorer 夹具未补 |

## 判定

AOC-06 依赖阻塞解除（有 GAP）。整套因 12／17／18 等仍 **NOT PASS**；不得升 S5。
