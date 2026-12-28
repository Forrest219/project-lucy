# REQ-030-099 · GitHub PR 轻量档基线复验

2026-12-28，委托人 forrest 指示补齐上轮 Lucy CI 缺失的认可基线并复验。Codex 受托执行取样、核验和登记。此次范围限于 CI 的 MCP PR 轻量档，保留正式档历史结论。

## 来源与边界

原工作流启动 runner 时未传入基线。仓内两个历史候选均未获认可，客户端和环境也不同。此次固定选择 Lucy #297 合入前最近一次成功且实际运行同档测程的 [main 记录](https://github.com/Forrest219/project-lucy/actions/runs/52214787989/job/161466751024)，提交 `8a6d25be82eabed8e3481b3b97658a127fb6e388`，跑次 `mip-my6pdqp5-ec6j1x`，制品 18019170049。排除仅风险筛选的任务。未用 #297 或后续提交的耗时设线。

[原始记录](../../baselines/pr/seed/)按原始字节压缩，解压后的摘要与 runner.attemptsDigest 一致。17 组各 20 次全部正确，含 6 组预期拒绝和 6 组合法对照。伴随哨兵 18 次采样无违规。原始记录维持 SEED_ONLY。通过 validateMipRun 核对场景、样本、绝对预算、哨兵与拒绝配对后，由 buildBaselineCandidate 重算，两个独立跑次各 17 组的相对比较均通过。用 acceptBaseline 登记 [PR 专用指针](../../baselines/pr/LATEST.json)。未更改 D6 样本量、D8 阈值、绝对预算或正式档指针。

## 历史记录独立复算

从 [PR #297](https://github.com/Forrest219/project-lucy/actions/runs/52294236904) 和 [合并后主干](https://github.com/Forrest219/project-lucy/actions/runs/52296578391) 分别取回 340 个原始样本，验证摘要和身份指纹，再按最近秩重算。原检查结论均为 SEED_ONLY。下表是事后复算，实跑回执以新提交的 GitHub Actions 为准。单位为毫秒，显示保留一位小数，判定使用未舍入数值。任一组 P95 同时增加超过 20% 和 50 ms 即失败。

| 场景 | 基线 P95 | PR P95 | 主干 P95 | 两次复算 |
|---|---:|---:|---:|---|
| `SIMPLE_WARM` | 778.9 | 589.9 | 605.1 | PASS |
| `FOLLOW_WARM` | 2044.9 | 1725.7 | 1565.0 | PASS |
| `FOLLOW_REGION_WARM` | 2174.6 | 1733.0 | 1511.8 | PASS |
| `FOLLOW_JOIN_WARM` | 2197.8 | 1712.1 | 1634.7 | PASS |
| `JOIN_WARM` | 728.6 | 633.8 | 575.4 | PASS |
| `DENIAL_NO_QUERY_WARM` | 28.4 | 23.7 | 21.3 | PASS |
| `DENIAL_READONLY_OPS_WARM` | 50.1 | 44.9 | 24.6 | PASS |
| `DENIAL_OPS_SUPERSTORE_WARM` | 47.8 | 28.4 | 42.7 | PASS |
| `DENIAL_FROZEN_W0_WARM` | 66.2 | 30.2 | 46.6 | PASS |
| `DENIAL_UNKNOWN_JOIN_WARM` | 45.1 | 30.5 | 21.3 | PASS |
| `DENIAL_CROSS_CONN_WARM` | 50.0 | 36.6 | 28.0 | PASS |
| `DENIAL_NO_QUERY_WARM__legal_control__QB-BIZ-01` | 842.0 | 696.2 | 610.5 | PASS |
| `DENIAL_READONLY_OPS_WARM__legal_control__QB-OPS-01` | 819.3 | 673.5 | 614.5 | PASS |
| `DENIAL_OPS_SUPERSTORE_WARM__legal_control__QB-BIZ-01` | 907.7 | 716.5 | 579.6 | PASS |
| `DENIAL_FROZEN_W0_WARM__legal_control__QB-OPS-06` | 879.2 | 684.6 | 791.9 | PASS |
| `DENIAL_UNKNOWN_JOIN_WARM__legal_control__QB-BIZ-01` | 906.1 | 592.5 | 555.1 | PASS |
| `DENIAL_CROSS_CONN_WARM__legal_control__QB-DB-01` | 1671.6 | 1212.0 | 1098.1 | PASS |

[PR 分组差值](pr.json) · [主干分组差值](main.json)。复核归档及负控可运行 `node --test scripts/e2e/__tests__/run-mcp-inquiry-performance.test.mjs scripts/e2e/__tests__/mcp-inquiry-performance.test.mjs`。
