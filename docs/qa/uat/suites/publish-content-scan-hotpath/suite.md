# UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH 发布内容扫描热路径

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH |
| 文档类型 | Test Report |
| 版本 | v1.0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH` |
| 总账 | REQ-0156 |
| 关联 | [Spec](../../../../specs/lucy-20261202-publish-content-scan-hotpath-spec.md) v1.0.1 · [Plan](../../../../plans/lucy-20261202-publish-content-scan-hotpath-plan.md) v1.0.1 · [授权](../../../../reviews/2026-12-02-req0156-v1-authorization.md) |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且待发布文件数 **≥ 200**（基线约 540）。真实前台 Chrome 1920×1080。浏览器与接口耗时分列。PCS-06 含一次已授权 MCP 问数。lean／pending＜200 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md) |
| 定稿 | 委托人 2026-12-02 定稿套件；Spec／Plan **v1.0.1 定稿实施基线**；明示「授权优化」 |
| 结果 | **PASS**（[pcs-r1](runs/2026-12-02-cursor-pcs-r1.md)：PCS-01–07 关闭；规模档 pending=541；真实前台 Chrome；热 quiet p50=18.2ms。开发台仍 **S3**。≠ 功能合同收口；≠ 可上线） |

## 判定

- SC-01 热命中未同时满足 p50 ≤40ms **且** ≤同窗冷扫 p50×50%，失败。
- 只验接口、不在前台确认 overview／工作台可见面与计时（触及 WebUI 时），不得通过。
- 内容变更后 summary 与完整 `/api/diff` 同世代不一致，或假零，失败。
- evidence 连续打开仍每次全量冷扫，失败。
- 写前／漂移／reindex 复核复用热缓存，失败。
- 登记不等于执行。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| PCS-01 | SC-01 | 规模档 pending≥200。冷扫同窗 **n=15（无 warmup）**；热命中 gzip warmup 2 + n=15。冷／热 `apiMs` **分列**；热命中 p50 ≤40ms 且 ≤冷扫 p50×50%。本底＞30ms 须记回议而非硬凑 |
| PCS-02 | SC-02 | 改文件／新增／删除／同长 racy 覆写／baselineGeneration 推进后 pending 归零；含可控时钟单测证据 |
| PCS-03 | SC-03 | 无假零；单测：旁路 4 处（含 `computeManualReindexExecutionSets`）不命中热缓存；L3755／L3867 允许命中 |
| PCS-04 | SC-04 | 工作台或完整 `/api/diff` 至少一条非空 diff（前置满足时） |
| PCS-05 | SC-05 | 轻量摘要 Accept-Encoding 含 gzip／br 时带 `Content-Encoding` |
| PCS-06 | SC-06 | 一次已授权纯 MCP 问数成功（**附带**；红时不得单独否本条收口，须证为本变更回归） |
| PCS-07 | SC-07 | 连续打开 ≥2 条 evidence 命中增量层（spy 读盘／scan 次数或墙钟相对冷扫显著下降） |

## 跑次

| 跑次 | 结果 | 说明 |
|---|---|---|
| [2026-12-02-cursor-pcs-r1](runs/2026-12-02-cursor-pcs-r1.md) | **PASS** | 规模档；pending=541；浏览器 overview＋workbench；API 冷／热分列；MCP 问数；单测 16/16 |
