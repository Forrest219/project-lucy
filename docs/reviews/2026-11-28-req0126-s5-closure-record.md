# REQ-0126 语义 query-bind 护栏 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261128-semantic-query-bind-guard-spec.md`](../specs/lucy-20261128-semantic-query-bind-guard-spec.md)（收口后 **v1.0／S5**） |
| Plan | [`docs/plans/lucy-20261128-semantic-query-bind-guard-plan.md`](../plans/lucy-20261128-semantic-query-bind-guard-plan.md) |
| 收口任务单 | [`docs/plans/lucy-20261128-req0126-s5-closure-tasks.md`](../plans/lucy-20261128-req0126-s5-closure-tasks.md) |
| 台账号 | **REQ-0126**（常青需求池；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-19 合同项均有证据；测试台 `UAT-SUITE-QUERY-BIND-BLAST`＝PASS**（[wave12](../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave12.md)＋[gapclose](../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave2-gapclose.md)）。本条收口**不表示可上线** |
| 授权链 | 终稿确权（Kimi 两轮／2026-11-28）→ 开发授权（委托人 2026-11-28）→ UAT lean PASS → 功能合同收口（2026-11-28） |

## 一、出口矩阵（SC → 证据）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01～04（L1 警告码） | 通过 | 单测 `webui/server/__tests__/semantic-query-bind-guard.test.ts`；validate 跑次含 `QUERY_BIND_REF_UNKNOWN` |
| SC-05／06（确认链＋审计） | 通过 | UAT-QB-08；release `queryBindAcknowledged=true`（wave12） |
| SC-07／08（加表／加列不伤旧） | 通过 | UAT-QB-01／02（gapclose） |
| SC-09／10（缺表／缺列） | 通过 | UAT-QB-03／04：`QUERY_BIND_TABLE_MISSING`／`COLUMN_MISSING`＋兄弟表成交 |
| SC-11（join 点杀） | 通过 | UAT-QB-05：跨缺失 join 目标失败；无 join 主路径／兄弟成交 |
| SC-12（WebUI 确认面） | 通过 | UAT-QB-07 真实前台浏览器（wave12） |
| SC-13／16（旁路写确认） | 通过 | 单测＋API 写路径 `acknowledgeQueryBindRisk` |
| SC-14（并发） | 通过 | UAT-QB-06：peak≥4／≥30s／528 成交／fail=0 |
| SC-15／17／18（探针边界） | 通过 | 单测 SC-17／L2 blocked_evidence |
| SC-19（batch 摘要） | 通过 | UAT-QB-09 |
| 文档 | 通过 | `webui/docs/03-api-spec.md` query-bind 节；`SYSTEM_HANDBOOK.md` 指针；`lint:query-bind-contract` PASS |

## 二、状态与镜像

- Spec／Plan／需求池／e2e／测试台：**S3 → S5**（本记录为现值锚点）。
- 实现载体：本机 demo 容器热拷贝＋`dist` 同步（`gitSha=9b88e354` dirty）。`npm run demo:upgrade` 因 compose volume 名 `compose_lucy-demo-data` vs `project-lucy_lucy-demo-data` 保全检查失败未完成——**不阻塞本条功能合同收口**；干净镜像冒烟归合流／发布取证。

## 三、边界与遗留

- **≠ 可上线**；发布取证／客户环境不在本条出口。
- 观察：Schema Manifest append 在 demo 多镜像根（config／SL／runtime）不一致时易 `MIRROR_SYNC_FAILED`；UAT 夹具已用恢复日志还原，产品侧镜像同步属既有语义写通道，不单开本 REQ。
- 跑中修复：`OVERLAY_MANIFEST_CONFLICT` 优先 409 须透出 `queryBindRisks`（已合入实现）。
- 续作已入池（非本条出口）：问询期失败同码追溯 → [REQ-0126](../backlog/entries/REQ-0128-query-bind-runtime-failure-trace.md)／[Spec 草案](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md)（S1；不做详细设计）。
