# REQ-0225 发布权威可观测与恢复 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0225 发布权威可观测与恢复 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [Plan v1.0](../plans/lucy-20261209-publish-authority-observability-and-recovery-plan.md) · [补证跑次](../qa/uat/suites/publish-authority-observability-and-recovery/runs/2026-12-09-cursor-pao-remeasure/report.md) · 提交 `ae11df4f` · 审阅 Request Changes 后补证 |
| 适用范围 | `REQ-0225` 功能合同 S5。≠ 可上线；≠ 启动横幅／P3 UI 已交付；≠ 客户现网已恢复 |
| 输出位置 | `docs/reviews/2026-12-09-req0225-s5-closure-record.md` |

## 收口判定

测试台 [`UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY`](../qa/uat/suites/publish-authority-observability-and-recovery/suite.md) 跑次 [2026-12-09-cursor-pao-remeasure](../qa/uat/suites/publish-authority-observability-and-recovery/runs/2026-12-09-cursor-pao-remeasure/report.md) 总判定 **PASS**。

此前 [Day-0](../qa/uat/suites/publish-authority-observability-and-recovery/runs/2026-12-09-cursor-pao-day0/report.md) 因 PAO-01 自证／PAO-05 空重建／缺 vitest 落盘被审阅 Request Changes；已撤回误升 S5，并以本补证跑次重新收口。

| 用例 | Spec | 判定 | 证据 |
|---|---|---|---|
| PAO-R0 | 前置 | PASS | `evidence/pao-r0-health.json` |
| PAO-01 | SC-01 | PASS | 容器内 `recordManualReindex`×105（`via` 字段）；权威仍 `proven` |
| PAO-02 | SC-02 | PASS | `unavailable`＋`run_sync_index`；连续 GET 无副作用 |
| PAO-03 | SC-03 | PASS | 同步索引后 `proven`＋数值 `generation` |
| PAO-04 | SC-04 | PASS | 最新手动重建索引 `activationStatus=confirmed` |
| PAO-05 | SC-05 | PASS | grain-only import→重建；`files` 含 `semantic-layer/`；`semanticExecutionStatus=confirmed` |
| PAO-06 | SC-06 | PASS | `publish-impact.test.ts` P7（`pao-08-vitest.txt`） |
| PAO-07 | SC-07 | PASS | proven 明细成交；`release_missing` 时 fail-closed；已恢复 |
| PAO-08 | SC-08 | PASS | 定向 vitest 4 文件／36 用例（`pao-08-vitest.txt`） |

→ **`REQ-0225` 升 S5**。

## 候选

隔离栈 `lucy-brr-a`（非 split）：WebUI `http://127.0.0.1:55276`，MCP `http://127.0.0.1:57981/mcp`；`gitSha=53248b7a74f9e96446764ed34f8694fa6a119525`（含 `ae11df4f`）。

## 边界声明

- ≠ 可上线
- 启动期自检横幅／P3 管理侧 UI 不在本条出口
- 本机默认 `lucy-demo-split` 因 split 只读门禁不能代替本跑次
- 客户现网恢复仍属运维操作
