# REQ-0225：发布权威的可观测与恢复（基线保护、上传不挤出、升级自检、状态显示）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0225` |
| 类型 | `事故修复` |
| 优先级 | `P0`（事故修复；不入既有核心分母） |
| 阶段 | `S5`（以主 Spec 头部「阶段」格为唯一事实源；常青池仅同码镜像） |
| 目标版本 | 待委托人裁定 |
| 主 Spec | [lucy-20261209-publish-authority-observability-and-recovery-spec.md](../../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) |
| 测试台 | [UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY](../../qa/uat/suites/publish-authority-observability-and-recovery/suite.md)（INDEX **PASS**）· [收口](../../reviews/2026-12-09-req0225-s5-closure-record.md) |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权；登记为事故修复候选 ≠ 事故修复授权**。委托人 2026-12-09 裁定：P1–P3、P6–P7 并入本条，按「事故修复候选」登记，**不授权开发**。**同日稍后**委托人明示「完成产品缺口的补齐，再次复现能够顺利通关」，按**事故修复授权**解读，范围限 P1／P2（随 P1 收口）／P3（只读）／P6／P7 及下列 P8；P4／P5 不在此授权内（属 REQ-0212）。**同日**补齐 Spec／Plan／UAT；Day-0 证据不足曾撤回 S5；同日补证跑次 PASS 后升 `S5` |

## 来源与背景

- 提出日期 / 来源：2026-12-09，[现场报告交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) §8–§11。客户现网 `v0.40.0`（`c74a61a6`）单进程，12-08 从 `0.30.0` 升级后，13 个连接中 7 个有来源的连接的无度量明细全部 `field_exposure_unavailable`，带度量聚合正常。
- 机制：`webui/server/publish-authority.ts` 在 12-03 才引入，只存在于 `v0.40.0` 及以后。它要求「基线所指发布」存在、已发布且索引成功，rel_ 类要求终态与激活证据，且服务代际文件绑定该发布、触及语义层则执行层状态须确认；任一环节不成立，问数侧无度量明细 fail-closed。
- 两条可单独造成现场表现的路径已在 lab 复现：**E9**（基线所指发布触及语义层而缺执行层状态）与 **E10**（基线所指发布记录不在记录文件中）。现场证据（可见 100 条记录无一条带 `reindex`、待发布 23 项含 12-03 已发布的文件）更支持 E10 一类：基线所指发布最可能已被保留上限挤出。**未证实**，缺 `baseline.json` 原文。
- 保留上限：`appendReleaseRecord` 只保留最近 100 条，保护集只有仍在幂等保留期的发布（`semantic-assets.ts`）；而 `readPublishAuthority` 读整个记录文件。Manifest 上传路径每次追加一条记录（`catalog-assets.ts` 经 `openPromotingContentRelease`），客户 12-08 一天约 92 条。
- 第一性原理关联：**主路径可用性优先**。合法升级与日常的 Manifest 保存，不应让最终用户的既有明细问数主路径在没有任何提示的情况下无逃生不可用。现行逃生只有 reindex，且管理侧与 MCP 侧都不告诉用户该做什么。

## 期望方向（非实现承诺）

- **P1 基线保护**：发布记录截断时，基线所指发布不得被移出记录文件；验收须覆盖「超过保留条数后明细仍可用」与「保护集有上限、不无限增长」。
- **P2 上传不挤出**：Manifest 上传产生的记录不应以同等权重占满保留窗口；方案（分类保留、合并、与基线记录分库）待 Spec 评审。
- **P3 升级自检**：升级到包含发布权威链的版本后，启动时核验基线所指发布与服务代际；不成立时在管理侧与升级清单中明确要求并引导 reindex。**自检只做判定与提示，不自动恢复**（沿用 REQ-0212 的「不自动恢复」裁决）。
- **P6 状态显示**：手动重建索引成功的记录不再一律显示「生效状态待确认」。
- **P7 影响范围核对**：基线内容快照缺失时，不再报「表语义文件无法解析」，给出可操作的原因，并为被阻断者提供受控的逃生路径说明。
- 与 [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md) 的分工：本条拥有**发布权威本身的保护、判定与管理侧可见性**；REQ-0212 保留**面向 Agent 的拒绝文案与 `next_step`／`retryable` 的诚实性（P4）和管理侧「问数侧发布权威未证明」提示（P5）中与 Agent 引导相关的部分**。P5 中与基线／权威判定直接相关的展示，归属待 Spec 评审时与 REQ-0212 对齐。

- **P8 手动重建索引补齐执行层状态**（实现中发现）：手动重建索引在「无度量／描述变化」时不写 `semanticExecutionStatus`；若该次记录的 `files` 触及 `semantic-layer/`，发布权威判 `execution_view_unconfirmed`，即**重建索引后明细仍不可用**。口径与正式发布（REQ-0183）一致：无度量／描述变化则写 `confirmed`。**lab 已在真实容器复现并实测绕行**（再点一次待发布为空的同步索引即恢复；KTX 无度量不是阻断因素），见[交叉验证记录 §12](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)。**已登记未改**：证据链第 8 步为发布级全局判定，单源 Manifest 度量失败会连带全部源明细被拒，收窄为逐源须另案裁定。

## 实施记录（2026-12-09，运行代码已改，未提交）

| 项 | 实现 | 自动化证据 |
|---|---|---|
| P1 | `appendReleaseRecord` 截断时额外保护基线所指发布；基线不可读则跳过截断 | `semantic-release-retention-baseline.test.ts`；复现 `api.semantic-assets.publish-authority-status.test.ts`（去掉 P1 → `release_missing`，加回 → proven） |
| P2 | 随 P1 收口：上传记录仍可挤出历史，但不再挤出权威证据；历史可见深度不属阻断项 | 同上 |
| P3 | 只读 `GET /api/semantic-assets/publish-authority`：结论＋原因枚举＋恢复动作；不恢复、不改基线 | `api.semantic-assets.publish-authority-status.test.ts` |
| P6 | 手动重建索引成功且准入对齐后写 `activationStatus=confirmed` | `api.semantic-assets.reindex.test.ts` P6 |
| P7 | 基线快照缺失时报「历史快照已缺失」并指向「全量重建索引」；仍阻断提交 | `publish-impact.test.ts` P7 |
| P8 | 手动重建索引无度量／描述变化时写 `semanticExecutionStatus=confirmed` | `api.semantic-assets.reindex.test.ts`（grain-only 导入 → 权威 proven） |

**套件／收口（2026-12-09）**：主 Spec／Plan／UAT 已登记；实现提交 `ae11df4f`。补证跑次 **PASS**；开发台 **S5**；[收口记录](../../reviews/2026-12-09-req0225-s5-closure-record.md)。原 Day-0 因证据不足保留为 FAIL 底账。

**仍不在本条出口**：启动期自检横幅／P3 管理侧 UI；WebUI 浏览器臂（本批无前端改动）；客户现网运维恢复。≠ 可上线。

## 非目标与边界

- 不放宽 `readPublishAuthority` 的 fail-closed 判定，不把「基线缺失」改成 fail-open。
- 不自动执行 reindex，不在启动时偷偷改基线。
- 不改 REQ-0221（行数围栏披露）、REQ-0222（分区披露）、REQ-0216（上游超时披露）的范围。
- 客户现网的恢复动作（低并发期 reindex）是运维操作，不属于本条出口。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 主 Spec／Plan／UAT：[Spec](../../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [Plan](../../plans/lucy-20261209-publish-authority-observability-and-recovery-plan.md) · [UAT](../../qa/uat/suites/publish-authority-observability-and-recovery/suite.md) · [e2e-ledger](../../governance/e2e-ledger.md)
- 相关需求：[REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md) · [REQ-0183](REQ-0183-mcp-detail-grain-and-filter-ref-honesty.md) · [REQ-0228](REQ-0228-ops-observability-and-control-surface.md) · [REQ-0216](REQ-0216-mcp-upstream-unavailable-during-concurrency-probe.md)
- 证据：[交叉验证记录 §8–§12](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)
