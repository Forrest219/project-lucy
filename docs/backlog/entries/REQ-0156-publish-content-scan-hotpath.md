# REQ-0156 发布内容扫描热路径（文件级增量哈希）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec 收口；收口以 Spec／测试台为准 |
| 稳定 ID | `REQ-0156` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S3`（以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | —（下一期优化；未挂发版列车） |
| 授权边界 | 终稿确权、授权复核与**优化开发授权**均已发生（2026-12-02，见 [授权记录](../../reviews/2026-12-02-req0156-v1-authorization.md)）。**定稿实施基线＝Spec／Plan v1.0.1**。允许改运行代码。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |

## 来源与背景

- 提出日期／来源：2026-12-02；委托人收口 [REQ-0150](REQ-0150-overview-action-required-light-read.md) 时明示「新起新的 spec 入需求池，下一期优化」。
- 现象：REQ-0150 已让 `/overview` 待处理事项改读 `GET /api/diff-summary`（166B、不读每文件 diff），`primaryReady` p50≈254ms 达标。但轻量路径仍每次全量 `scanPublishContent`；UAT r1 轻量 `apiMs` p50≈**101ms**。
- 2026-12-02：S1 评审 R1 → v0.2；影响面白名单 → v0.2.1；定稿三项钉死 → **v1.0／S3**；授权复核 → **v1.0.1**；委托人明示「授权优化和定稿」→ **定稿实施基线**。

## 期望方向（合同已定稿，见 Spec v1.0）

- 文件级增量哈希（mtimeMs＋ctimeMs＋size＋ino；`RACY_WINDOW_MS=2000`）。
- 只读白名单 4 路径共享增量层；写前 3 路径强制旁路。
- SC-01：热命中 p50 ≤40ms **且** ≤同窗冷扫 p50×50%。
- 用户可见面仅 `/overview` 与 `/publish/workbench`（含 evidence 高收益）。

## 非目标与边界

- 不重开 REQ-0150 已收口合同。
- 不把错误缓存导致的少报／多报当成可接受「加速」。
- 不把 overview 整页五路并行收进本条硬门。
- 不改导航 IA。

## 关联

- 差集来源：[REQ-0150](REQ-0150-overview-action-required-light-read.md) · [收口](../../reviews/2026-12-02-req0150-s5-closure-record.md) · [oal-r1](../../qa/uat/suites/overview-action-light/runs/2026-12-01-cursor-oal-r1.md)
- [S1 评审 R1](../../reviews/2026-12-02-req0156-spec-review-round1.md) · [v1.0 授权](../../reviews/2026-12-02-req0156-v1-authorization.md)
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-publish-content-scan-hotpath-spec.md) v1.0.1 · [Plan](../../plans/lucy-20261202-publish-content-scan-hotpath-plan.md) v1.0.1 · [UAT](../../qa/uat/suites/publish-content-scan-hotpath/suite.md)
