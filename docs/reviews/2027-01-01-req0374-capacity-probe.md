# REQ-0374 容量探针正式采集报告（2027-01-01-req0374-capacity-probe）

- 采集时间：2027-01-01T07:18:54.505Z
- 矩阵 ID：`req0374-local-3combo-v1`
- 采样配置：方案 A（每位置桶 5 有效样本 / 单元格 15 样本；每桶失败 ≤ 1 且单元格总失败 ≤ 1；总会话数 1215）
- 估算除数：`3`（UTF-8 字节 / 3 向上取整）
- **推导建议值**：**`4000` estTokens**（约 12 KB UTF-8）
- 决定边界：`budget`（`decidedBy`: `claude-deepseek`）
- 首轮全通下界 `G`：`16000`；全局二分点：`22500`（全通=false）；纯召回上限：`16000`；预算上限（5%）：`6400`

## 窗口占比敏感性对照

| 窗口占比 | 预算上限（tokens） | 对应建议值（tokens） | 约束类型 |
|---|---:|---:|---|
| 3% | 3840 | 2000 | `budget` |
| 5% | 6400 | 4000 | `budget` |
| 10% | 12800 | 8000 | `budget` |

## 单元格通过与 95% Clopper-Pearson 下界汇总

| 组合 | 资产类型 | 档位 (estTokens) | 通过 | 单元格 95% 下界 | front | mid | tail | 主要失败分类 |
|---|---|---:|---|---:|---|---|---|---|
| `claude-deepseek` | `semantic_yaml` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `semantic_yaml` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `semantic_yaml` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `semantic_yaml` | 8000 | ✅ | 72.1% | 5/5 | 4/5 | 5/5 | tool_error:1 |
| `claude-deepseek` | `semantic_yaml` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `semantic_yaml` | 22500 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `semantic_yaml` | 32000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:14, tool_error:1 |
| `claude-deepseek` | `semantic_yaml` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:14, tool_error:1 |
| `claude-deepseek` | `semantic_yaml` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:14, tool_error:1 |
| `claude-deepseek` | `skill` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `skill` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `skill` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `skill` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `skill` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `skill` | 22500 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `skill` | 32000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `skill` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `skill` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `wiki` | 1000 | ✅ | 72.1% | 5/5 | 5/5 | 4/5 | tool_error:1 |
| `claude-deepseek` | `wiki` | 2000 | ✅ | 72.1% | 5/5 | 5/5 | 4/5 | tool_error:1 |
| `claude-deepseek` | `wiki` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `wiki` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `wiki` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `wiki` | 22500 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `wiki` | 32000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `claude-deepseek` | `wiki` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `claude-deepseek` | `wiki` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `codex-gpt` | `semantic_yaml` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 22500 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 32000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 64000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `semantic_yaml` | 128000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 22500 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 32000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 64000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `skill` | 128000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 22500 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 32000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 64000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `codex-gpt` | `wiki` | 128000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `semantic_yaml` | 22500 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `semantic_yaml` | 32000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `semantic_yaml` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `semantic_yaml` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `skill` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `skill` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `skill` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `skill` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `skill` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `skill` | 22500 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `skill` | 32000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `skill` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `skill` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `wiki` | 1000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 2000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 4000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 8000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 16000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 22500 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 32000 | ✅ | 81.9% | 5/5 | 5/5 | 5/5 | - |
| `kimi-k32` | `wiki` | 64000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |
| `kimi-k32` | `wiki` | 128000 | ❌ | 0.0% | 0/5 | 0/5 | 0/5 | host_truncation:15 |

## 局限与复测说明

- 同源合成夹具（固定种子序列 `20270101`）每次采样独立生成但共享模板结构，存在轻微同源相关性；本报告结果由 `npm run lint:capacity` 严格重推核验。
- 机器可读原文见 [`2027-01-01-req0374-capacity-probe.json`](2027-01-01-req0374-capacity-probe.json)。
