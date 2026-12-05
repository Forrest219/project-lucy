# 2026-12-05 Cursor — REQ-0170 AOC-12（MIP 两组采样）

| 项 | 内容 |
|---|---|
| 范围 | AOC-12／SC-16：仅 `SIMPLE_WARM`×allow_readonly 与 `DENIAL_NO_QUERY_WARM`×deny_no_query；**无** admin_bound |
| 环境 | 同候选隔离 `lucy-aoc-req0170`＠MCP `http://127.0.0.1:57886/mcp` |
| 跑次 | `mip-mxa89tld-tnmrx2`（trigger=nightly，lane=mcp，attemptCount=300） |
| 证据 | `inbox/20261205-aoc12-mip/mip-mxa89tld-tnmrx2/attempts.ndjson`（临时；含会话痕迹，勿当正式接受基线） |
| 总判定 | **AOC-12＝BLOCKED**（采样 **SEED_ONLY** 已固化候选文件；仍无 `LATEST.json`／具名接受；相对门禁未跑）。≠ PASS；≠ 可上线 |

## 结果

| 项 | 值 |
|---|---|
| Runner status | `SEED_ONLY` |
| environmentFingerprint | `sha256:ba68b0c4…`（MCP 57886／本候选） |
| candidateFingerprint | `git:46a64135…+dirty` |
| SEED 候选文件 | [`1-lucy-aoc-req0170-capB-…46a64135….json`](../../mcp-inquiry-performance/baselines/1-lucy-aoc-req0170-capB-lucy-mcp-perf@1.0.0-46a6413543f6677a6256a38d842e0d334d24d09b.json)（[固化说明](../../mcp-inquiry-performance/runs/2026-12-05-cursor-aoc12-seed-candidate.md)） |
| 相对门禁 | 未跑（无 accepted baseline） |
| 正式接受 | **无** — 待委托人具名 `acceptBaseline`；不得据种子样本判 AOC-12 PASS |

## 夹具

- `COMPAT_TOKEN_READONLY`：本栈 `demo_agent` 签发 label `mip-aoc12-ro`
- `COMPAT_TOKEN_NO_QUERY`：新建 Role／Agent `aoc_mip_deny_no_query`／`aoc_mip_no_query`（无 `lucy_query`）

## 非结论

- 首次同候选采样仅 SEED_ONLY；清除 AOC-12 须具名接受基线且指纹可比后再跑相对门禁。
- 本文件不升 S5、不主张套件 PASS。
