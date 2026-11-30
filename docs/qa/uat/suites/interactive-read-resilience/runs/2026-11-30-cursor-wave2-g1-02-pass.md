# Wave2／G1-02 暖态微基准 — PASS

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | P096／wave1-g1 |
| 环境 | `compose-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；**2C／2Gi**；`target-3m` |
| 证据 | `inbox/uat-096-wave2-g1-2026-11-30/g1-02-warm-summary.json` · `g1-02-warm-admit-gap.log` |

## 判定

| 组 | P50 | P99 | max | 基础指引 | 结果 |
|---|---|---|---|---|---|
| 顺序 200 | 47 | （见 summary） | ≤30s | 0 | **PASS** |
| 并发 20 | **194**（≤200） | ≤2s | ≤30s | 0 | **PASS** |

**总判定：PASS**（暖态微基准窗口）。

## 产品修复（本席）

1. 同 identity 动态指引 **in-flight 合流**（`instructionsBuildInflightByIdentity`）
2. initialize **指引构建与上游握手并行**
3. 上游 initialize **并发槽＋5ms 放行间隔**（`UPSTREAM_INITIALIZE_MAX_CONCURRENT`／`ADMIT_GAP_MS`），避免 20 路 thrash

单测：`mcp-proxy-instructions.test.ts` 31/31 PASS（含合流用例）。

## 不可主张

- ≠ 完整 G1 封存（01／03–06／08 仍待具名跑次）
- ≠ G2／09-C…F／SC-09／X6
- ≠ 功能合同收口／可上线
