# REQ-0198 · 受治理语义指标 API

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0198 |
| 类型 | 需求 |
| 优先级 | P1，0.46.0 唯一功能阻断项 |
| 目标版本 | v0.46.0 |
| 阶段 | S5 |
| 授权边界 | 2026-12-31 委托人批准按用户结果拆分和调整 0.46.0 范围。2027-01-01 委托人授权 v1.7 修订及增量终审（S2），同日批准推进 REQ-0198 至 S3 开发阶段并批准按最新最小充分规范校准为 v1.8 验收范围，全真 UAT PASS 已收口至 S5（仅限本项；REQ-0385、REQ-0386 保持 S1 未授权；≠ 可上线）。 |

## 任务与决定

- 任务　维护者希望把已核准的华东净收款直接接进 Python 日报和 Java 作业，避免手抄字段、重写口径和管理 MCP 会话。
- 证据　[既有双端对照](../../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)。已有 MCP 双端能查数。真实用户能否免协助完成 REST 首查、减少口径误判仍待验证。
- 决定　继续。两端各自找到首批外的正确来源并核准日期、单位与渠道，缺批暂缓、真零可辨。仍需猜键或管理员代查即退回。

## 独立边界

无度量明细、明细游标、稳定键资格和 F6 均移出。保留授权范围、撤权、逐次审计、资源限制及合法纯 MCP。各自取得独立复审、开发授权及本项验收证据。功能收口不承诺上线。

[LUS-003](../../stories/LUS-003-programmatic-data-consumption.md) · [交付路线图](../../roadmap/lucy-20261229-rest-semantic-api-roadmap.md) · [需求台拆分裁定](../README.md#req0198-split) · [Spec](../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan](../../plans/lucy-20261206-governed-semantic-data-api-plan.md) · [UAT](../../qa/uat/suites/rest-semantic-api/suite.md)

同一故事下的交付顺序为 [REQ-0198 受治理语义指标 API](../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [REQ-0385 受治理原始明细单次查询](../../specs/lucy-20261231-rest-semantic-detail-spec.md) · [REQ-0386 受控明细分页与批量对账](../../specs/lucy-20261231-rest-semantic-paging-spec.md)。

## 历史与现值

2027-01-01 委托人批准按最新仓库治理规范校准为 v1.8 最小充分功能出口，于隔离 Docker `2C/4Gi` `lean`（显式 `split+WAL` + 真实 MySQL）完成 `C01–C09`、Python 真连、`mip local` 计时对照、D7 审计分通道与真实前台 Chrome `1920×1080` 四路由 `E1–E36`（36/36），测试台 **PASS**（[v1.8 收口跑次](../../qa/uat/suites/rest-semantic-api/runs/2027-01-01-v18-lean-closure/report.md) · [前台浏览器证据](../../reviews/2027-01-01-req0198-v1.8-browser-uat-evidence.md)），推进至 **S5**（功能合同已收口；≠ 可上线；完整 `target-3m`／`UAT-MIP`／控制面高压／整版备份恢复归 Release Gate）。

2027-01-01 按 [v1.6 独立终审](../../reviews/2027-01-01-req0198-v1.6-independent-final-review.md)修订至 v1.7。签发可核对，目录退避有期限，同号发布可验证，日报金额精确到分。同步补正业务题、运维补偿与控制面高压。[增量独立终审](../../reviews/2027-01-01-req0198-v1.7-incremental-final-review.md)通过（S2）；同日完成 [S3 开工前核对](../../reviews/2027-01-01-req0198-s3-readiness-check.md)并获委托人批准推进至 S3（开发授权已获得）。

2026-12-08 决定既有 WebUI 为协议签发主路径，管理 API 等价。12 月 25 日 v1.0 确权。12 月 28 日从 0.45 调至 0.46，29 日原 Phase 1 将指标、单查、分页列为整包阻断项，30 日批准 B0。12 月 31 日按用户结果重裁，当前只保留指标接入为 0.46.0 核心，另外两条独立管理。0.50 固化语义端点另立合同，不含在本次拆分中。

- [拆分前正文](https://github.com/Forrest219/project-lucy/blob/eb0a42b3f288b876f564c38d11253a02a2283de0/docs/backlog/entries/REQ-0198-governed-semantic-data-api.md)
- [v1.4 B0 增量复审](../../reviews/2026-12-30-req0198-b0-contract-review.md) · [整包综合评审](../../reviews/2026-12-31-req0198-v1.4-consolidated-review.md)
- [v1.3 KSXC 对抗性评审](../../reviews/2026-12-29-req0198-ksxc-adversarial-review.md)
- [v1.2 场景复审](../../reviews/2026-12-29-req0198-jtbd-review.md) · [UAT 设计](../../qa/uat/suites/rest-semantic-api/suite.md)
- [v1.1 增量复审](../../reviews/2026-12-29-req0198-phase1-review.md)
- v1.0 历史终审：[2026-12-25 S2 增量终审记录](../../reviews/2026-12-25-req0198-s2-incremental-review.md)
- 演进路线图：[Lucy AI 准确率飞轮演进路线图](../../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（v0.2）
- 前置架构依赖：[REQ-0171 单机控制面与数据面隔离](REQ-0171-control-data-plane-decoupling.md)
