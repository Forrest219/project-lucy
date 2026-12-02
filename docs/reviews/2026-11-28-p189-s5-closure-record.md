# P1-89 语义层 source 写接口诚实响应与查数拉数增量 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261125-source-write-api-honesty-spec.md`](../specs/lucy-20261125-source-write-api-honesty-spec.md)（收口后 **v1.4-r8**） |
| Plan | [`docs/plans/lucy-20261125-source-write-api-honesty-plan.md`](../plans/lucy-20261125-source-write-api-honesty-plan.md) · [分时收口](../plans/lucy-20261128-p184-p189-shared-image-timed-closure-plan.md) |
| 台账号 | P1-89／REQ-030-110（不入核心分母） |
| 层级 | **功能合同**（**两段分收，同日闭合**） |
| 结论 | **写诚实 SC-01–SC-10 关闭**；**增量 SC-11–SC-14 关闭**。压力基准 `UAT-QDS` r1 FAIL／r2 未跑＝**另账**，不挡本条。本条收口**不表示可上线** |
| 授权链 | 写诚实：终稿（2026-11-26）→ 开发授权 → UAT PASS → 收口（2026-11-28）。增量：终稿 D9–D12（2026-11-27）→ 开发授权 → QDE PASS → 收口（2026-11-28）。**OQ-3＝案 A**（2026-11-28） |
| 收口候选 | digest `sha256:54defcb1…ca99a`／`gitSha=9b88e354` dirty＝文档台账 |

## 一、写诚实段（SC-01–10）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01–08 | 通过 | [UAT-SWH PASS](../qa/uat/suites/source-write-honesty/runs/2026-11-26-claude-p19x-isolated.md)（不重跑） |
| SC-09 | 通过 | `npm run lint:spec-docs` PASS（2026-11-28）；输出 [`inbox/p184-p189-sc09-lint-spec-docs.txt`](../../inbox/p184-p189-sc09-lint-spec-docs.txt)；`03-api-spec.md`／Spec 114 静态对齐维持 |
| SC-10 | 通过 | vitest `api.save`＋`api.source-import`＋`table-editor`：**3 files／63 tests PASS**（[`inbox/p184-p189-sc10-vitest.txt`](../../inbox/p184-p189-sc10-vitest.txt)） |
| OQ-3 | 已裁案 A | D8 仅约束已采纳端点；不得用本条 UAT 推定未采纳 publish 等端点未知字段 400 |

## 二、增量段（SC-11–14）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-11–14 | 通过 | [UAT-QDE lean PASS](../qa/uat/suites/query-detail-escape/runs/2026-11-27-cursor-qde-lean.md)（不重跑；禁止用 SWH 冒充） |

## 三、压力基准（另账）

| 项 | 状态 |
|---|---|
| `UAT-SUITE-QUERY-DETAIL-STRESS` r1 | **FAIL**（[跑次](../qa/uat/suites/query-detail-stress/runs/2026-11-27-cursor-qds-r1-fail.md)；ST-03／04） |
| r3（`slow_gauge`；污染） | **FAIL**（[跑次](../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-fail.md)；中途容器重启／drain） |
| r3-retry（干净复跑） | **FAIL**（[跑次](../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-retry-fail.md)；**仅 ST-02／ST-03**；ST-04–09 PASS）。**不挡**本条 S5；≠ 可上线 |

## 四、状态与镜像

- Spec 阶段 **S4→S5**（写诚实＋增量均已功能合同收口）。
- 配套：Plan、索引、需求池、`e2e-ledger`、INDEX 注记。

## 五、边界

- **≠ 可上线**；**压力 QDS 另账，不挡写诚实 S5**；**≠ IMC／REQ-0119 容量收口**。
- **分家**：写诚实出口｜真明细终态移交 REQ-0124｜QDS＝压力另账。
- P1-90／P1-91 已复用 D8 处按其自身 Spec；广义未采纳端点不在本条证明范围（OQ-3＝A）。

## 六、2026-11-30 表述修订

仅钉死「写诚实｜REQ-0124 真明细｜QDS 压力另账」分家句，并将 Spec「测试台」行从过时 r1 FAIL 对齐 INDEX 现值（写诚实＋形状 PASS；[QDS r5 PASS](../qa/uat/suites/query-detail-stress/runs/2026-11-29-cursor-qds-r5-st08-pass.md) 为兄弟压力账）。**阶段仍为 S5**；不重开 SC、不挡写诚实出口。
