# REQ-0225 PAO remasure run

| 元数据 | 内容 |
|---|---|
| Suite | UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY |
| Run | 2026-12-09-cursor-pao-remeasure |
| 栈 | lucy-brr-a-lucy-1 @ http://127.0.0.1:55276 / http://127.0.0.1:57981/mcp |
| gitSha | 53248b7a74f9e96446764ed34f8694fa6a119525 |
| image | 见 `evidence/pao-r0-health.json` |
| 总判定 | **PASS** |
| 前序 | [2026-12-09-cursor-pao-day0](../2026-12-09-cursor-pao-day0/report.md) 因证据不足改 **FAIL**；本跑次按审阅补证 |

## 用例

| 用例 | 结果 | 诚实性要点 |
|---|---|---|
| login | PASS | |
| PAO-R0 | PASS | |
| PAO-02 | PASS | unavailable＋`run_sync_index`；连续 GET 无副作用 |
| PAO-03 | PASS | 同步索引后 `proven` |
| PAO-04 | PASS | `activationStatus=confirmed` |
| PAO-01 | PASS | 容器内调用产品模块 `recordManualReindex`→`appendReleaseRecord` 追加 105 条；**未**复刻截断逻辑 |
| PAO-05 | PASS | grain-only import 后重建索引；`files` 含 `semantic-layer/`；`semanticExecutionStatus=confirmed` |
| PAO-06 | PASS | `publish-impact.test.ts` P7（见 PAO-08 日志） |
| PAO-07 | PASS | proven 明细成交；破坏基线后 fail-closed；已恢复 |
| PAO-08 | PASS | 定向 vitest 4 文件／36 用例；`evidence/pao-08-vitest.txt` |

## 说明

- 非 split 隔离栈；镜像含修复祖先 `ae11df4f`。
- 凭据仅引用 worktree 私有文件路径（`admin-a.txt`／`token-a.env` 的 `LUCY_TOKEN`），未写入本报告。
- 旧 Day-0 自证脚本与失败残渣已从该跑次证据中删除；本跑次为收口依据。

证据：`evidence/`。
