# 2026-12-05 Cursor — AOC-12 同候选 MIP SEED 候选固化

| 项 | 内容 |
|---|---|
| 范围 | 将 `lucy-aoc-req0170`＠57886 两组场景采样固化为 **SEED_ONLY** 候选基线；**未**具名接受；**未**写 `LATEST.json` |
| 源跑次 | `mip-mxa89tld-tnmrx2`（300 attempts：SIMPLE_WARM／DENIAL_NO_QUERY_WARM／legal_control） |
| 候选文件 | [`baselines/1-lucy-aoc-req0170-capB-lucy-mcp-perf@1.0.0-46a6413543f6677a6256a38d842e0d334d24d09b.json`](../baselines/1-lucy-aoc-req0170-capB-lucy-mcp-perf@1.0.0-46a6413543f6677a6256a38d842e0d334d24d09b.json) |
| 原始证据 | `inbox/20261205-aoc12-mip/mip-mxa89tld-tnmrx2/attempts.ndjson` |
| 判定 | **SEED_ONLY**。AOC-12 **仍 BLOCKED**（无正式接受指针；不得据种子判 PASS） |

## 下一步（须委托人明示）

1. 审阅候选数值与 `environmentFingerprint=sha256:ba68b0c4…`（本栈 MCP 57886）。
2. 明示具名接受（谁、何时）→ 调用 `acceptBaseline({ acceptedBy, … })` 写 `LATEST.json`。
3. 同指纹再跑两组相对门禁；绿则方可主张 AOC-12 PASS。

未获具名口令前 **禁止** 自晋级 `LATEST.json`。
