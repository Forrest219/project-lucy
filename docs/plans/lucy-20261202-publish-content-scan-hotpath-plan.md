# 发布内容扫描热路径（文件级增量哈希）Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 发布内容扫描热路径（文件级增量哈希）Plan |
| 文档类型 | Plan |
| 版本 | v1.0.1（定稿实施基线） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-publish-content-scan-hotpath-spec.md) v1.0.1；[定稿确权／开发授权](../reviews/2026-12-02-req0156-v1-authorization.md)；委托人 2026-12-02「授权优化和定稿 Spec／Plan」 |
| 适用范围 | **定稿实施基线**。优化开发授权已获得；可按本 Plan 改运行代码。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 输出位置 | docs/plans/lucy-20261202-publish-content-scan-hotpath-plan.md |
| 稳定 ID | REQ-0156 |
| 状态 | S5.func｜v1.0.1；功能合同已收口（2026-12-05）。规模档 UAT PASS（[pcs-r1](../qa/uat/suites/publish-content-scan-hotpath/runs/2026-12-02-cursor-pcs-r1.md)）；[收口](../reviews/2026-12-05-req0156-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | 配对 Spec 为 S3／v1.0.1。终稿确权、授权复核与优化开发授权均已发生。可改运行代码 |

## 目标

降低发布内容扫描在**只读白名单 4 接口**上的墙钟（`diff-summary`／`diff`／`publish-workbench/evidence`／`semantic-assets/plans/:id`），保持 `diff-summary` 与 `diff` 同世代计数／digest；写前／漂移／reindex 决策与复核强制旁路（4 处）；L3755／L3867 显式允许命中；不把 incomplete／过期快照伪装成无待办。用户可见面仅 `/overview` 与 `/publish/workbench`。

## 开工前置（已齐）

- ✅ 终稿确权（v1.0）与授权复核吸收（v1.0.1）
- ✅ 委托人明示「授权优化和定稿 Spec／Plan」→ 本版为实施基线
- ✅ SC-01：热命中 p50 ≤ **40ms 且** ≤ 同窗冷扫 p50×**50%**；冷扫同窗 n=15（无 warmup）；热命中 warmup 2＋n=15
- ✅ `RACY_WINDOW_MS = 2000`
- ✅ 旁路 4／允许命中 2 已钉死
- 验收：本机 Docker **规模档**，pending ≥ 200
- 不改导航；不重开 REQ-0150；不承诺 overview 整页 ≤100ms

## 实施顺序

0. **先量本底**：规模档对 ≥540 文件做受控并发 `stat` 墙钟；若本底 ＞30ms → **停**，回委托人重议 SC-01 的 40ms，禁止为凑数削弱正确性。
1. 在 `scanPublishContent`／`walkContentDir`（`webui/server/publish-workbench-state.ts`）落地文件级增量哈希：
   - 命中跳过 `readFile`；`now - mtimeMs < 2000` 强制重读；
   - 受控并发 `stat`（如 `mapLimit`）；
   - `bypassCache`；外层键 **`contentPaths.configDir`（优先）＋ projectRoot**；max entries；不缓存 problems／truncated；in-flight 合并。
2. 强制旁路 4 处一律 `bypassCache: true`：`capturePublishConsumption`、`detectPublishConsumptionDrift`、reindex `confirmedPendingDigest` 复核、`computeManualReindexExecutionSets`（≈L395）。L3755／L3867 **显式允许命中**。
3. 只读白名单接入同一增量层：`diff-summary`／`diff`（同层）／`publish-workbench/evidence`／`semantic-assets/plans/:validationId`。
4. 合并 `readPublishPendingSnapshot` 对 `baseline.json` 的双次读解析为单次。
5. 单测：命中／失效／racy（可控时钟）／旁路 4＋允许命中 2（SC-03）／evidence（SC-07）／假零禁止。
6. 规模档跑 `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`；核心 SC（01–05、07）绿前不得主张功能合同收口；SC-06 附带。

## 实现期提醒

- 缓存外层键用 `contentPaths.configDir`，避免同 `projectRoot` 换内容根／自定义 paths 误命中。
- SC-02 同长覆写：真实写盘常改 `ctimeMs`；另加可控时钟用例专验 racy 分支。
- SC-01 的 40ms 是最脆硬门；本底＞30ms 必须回议，不得硬凑。

## 验收

对应 Spec SC-01–SC-07；套件 [`UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`](../qa/uat/suites/publish-content-scan-hotpath/suite.md)。

| SC | 口径摘要 |
|---|---|
| SC-01 | 冷扫 n=15（无 warmup）；热命中 warmup 2＋n=15；p50 ≤40ms **且** ≤冷扫×50%；本底＞30ms 回议 |
| SC-02 | 改文件＋新增＋删除＋同长 racy（含可控时钟）＋baselineGeneration 推进 |
| SC-03 | 无假零；旁路 4 处＋允许命中 2 处归属单测 |
| SC-04 | 工作台非空 diff |
| SC-05 | gzip／br |
| SC-06 | MCP 问数（附带；不得单独否本条收口） |
| SC-07 | evidence 连续打开命中增量层 |

## 完成定义

- 核心 SC-01–05、SC-07 测试台通过；旁路／racy／evidence 单测绿。
- baseline 单次读与受控并发 stat 已落地。
- 影响面叙事与 Spec 白名单一致。
- ≠ 可上线（须另授权）。

## 风险

- 错误缓存 → fail closed／回退全量；写前强制旁路。
- Racy／低精度 FS → `RACY_WINDOW_MS=2000`＋可控时钟单测。
- 工作台主列表大头仍在 evidence 组装；勿夸大整页收益。
- 无上限缓存 → max entries＋configDir 隔离。
- 40ms 硬门过脆 → 本底闸，禁止硬凑。

## 浏览器验证

- 路由：/overview、/publish/workbench
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 场景跑次

已登记的场景跑次见 [pcs-r1](../qa/uat/suites/publish-content-scan-hotpath/runs/2026-12-02-cursor-pcs-r1.md)。上表证据字段指逐项 E 编号的交互检查，现有跑次按 PCS 编号记录，仍以测试台为准。
