# REQ-0156 v1.0 终稿确权与开发授权

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0156 发布内容扫描热路径 v1.0 终稿确权与开发授权 |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto（落盘） |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v0.2.1→v1.0→v1.0.1；定稿评审；授权复核；委托人明示「授权优化和定稿 Spec／Plan」；[S1 评审 R1](2026-12-02-req0156-spec-review-round1.md) |
| 适用范围 | 记录终稿确权、授权复核与优化开发授权；不构成功能合同收口或可上线 |
| 输出位置 | docs/reviews/2026-12-02-req0156-v1-authorization.md |

## 结论

委托人于 **2026-12-02** 明示：

1. **终稿确权**（设计冻结 → Spec／Plan **v1.0**，经授权复核吸收为 **v1.0.1**）。
2. **开发授权已获得**（允许改运行代码 → 阶段 **S3**）。
3. **「授权优化和定稿 Spec／Plan」**（同日）：确认 **v1.0.1 为定稿实施基线**；优化开发可按配对 Plan 开工。

≠ 功能合同收口；≠ UAT PASS；≠ 可上线。

## 定稿三项（已钉死）

| # | 项 | 定稿值 |
|---|---|---|
| 1 | SC-01 热命中硬门 | p50 ≤ **40ms** **且** ≤ 同窗冷扫 p50 的 **50%**（gzip warmup 2 + n=15；冷／热分列） |
| 2 | `RACY_WINDOW_MS` | **2000** |
| 3 | Design System 文案 | 「不改既有布局与控件，沿用既有页面与下方交互合同 E1–E4」 |

## 测试台

- 套件 ID：`UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`
- 路径：[suite.md](../qa/uat/suites/publish-content-scan-hotpath/suite.md)
- INDEX／`suite-faces.json` 已登记；结果 **NOT RUN**（登记 ≠ 执行）

## 实现期提醒（已写入 Plan；不阻塞定稿）

- 缓存外层键绑定 `contentPaths.configDir`（优先）＋ `projectRoot`。
- SC-02 同长覆写另加可控时钟单测专验 racy 分支。

## 授权复核反对意见处置（同日）

| # | 意见 | 处置 |
|---|---|---|
| 1 | SC-01 40ms 与 540×stat 可能互掐 | **接受风险、不预先放宽硬门**。Spec／Plan 加「纯 stat 本底＞30ms → 回委托人」闸；禁止为凑数削弱正确性 |
| 2 | L395／L3755／L3867 归属未写清 | **全接受**。L395（`computeManualReindexExecutionSets`）入强制旁路；L3755／L3867 显式允许命中并写理由 → Spec **v1.0.1** |
| 3 | 冷扫样本量未钉 | **接受**。冷扫同窗同 **n=15**（无 warmup） |
| 4 | SC-06 与本条无因果 | **有条件接受**。保留为附带主路径回归；红时不得单独否本条收口 |

## 制品

- [Spec v1.0.1](../specs/lucy-20261202-publish-content-scan-hotpath-spec.md)
- [Plan v1.0.1](../plans/lucy-20261202-publish-content-scan-hotpath-plan.md)
- [REQ 正文](../backlog/entries/REQ-0156-publish-content-scan-hotpath.md)
- [UAT 套件](../qa/uat/suites/publish-content-scan-hotpath/suite.md)
