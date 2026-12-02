# REQ-0148 语义正式发布后问数面装载新口径 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-02（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md)（收口后 **S5**） |
| Plan | [`docs/plans/lucy-20261201-semantic-publish-execution-reload-plan.md`](../plans/lucy-20261201-semantic-publish-execution-reload-plan.md) |
| 收口任务单 | [`docs/plans/lucy-20261202-semantic-mcp-batch-s5-closure-plan.md`](../plans/lucy-20261202-semantic-mcp-batch-s5-closure-plan.md) Wave B |
| 台账号 | **REQ-0148** |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-07 均有 `target-3m` 证据；测试台 `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION`＝PASS**（[2026-12-02 Wave B](../qa/uat/suites/semantic-publish-execution-reload/runs/2026-12-02-cursor-spx-waveb.md)）。本条收口**不表示可上线** |
| 授权链 | 终稿确权＋开发授权（2026-12-01）→ Wave B 运行代码授权（2026-12-02「授权 Wave B，可改 REQ-0148 运行代码」）→ UAT PASS → 功能合同收口 |

## 一、出口矩阵（SC → 证据）

| SC | 结果 | 证据 |
|---|---|---|
| SC-01 | 通过 | SPX-01 `spx-01-r3.json` |
| SC-02 | 通过 | SPX-02 `spx-02-r3.json` |
| SC-03 | 通过 | SPX-03 `spx-03-r3.json` |
| SC-04 | 通过 | SPX-04 `spx-04-waveb-browser.json`（窗内待确认＋双 StatusPill） |
| SC-05 | 通过 | SPX-05 `spx-05-waveb.json`（settle-fault 缝） |
| SC-06 | 通过 | SPX-R0／06：target-3m＋2C/2Gi＋三角色 |
| SC-07 | 通过 | SPX-07 `spx-07-waveb.json` |

## 二、状态与镜像

- Spec／Plan／backlog／e2e／INDEX：**S4 → S5**（本记录为现值锚点）。
- Wave B 产品补丁：工作台发现轮询；UAT 正式使用 `semantic-settle-fault.json`。

## 三、边界

- **≠ 可上线**；客户现场／Helm 不在本条出口。
- 续项 REQ-0128（问询期失败同码）仍 S1，不在本条。
