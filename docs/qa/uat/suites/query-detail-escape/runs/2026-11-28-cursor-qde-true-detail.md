# Run — 2026-11-28 — Cursor — UAT-SUITE-QUERY-DETAIL-ESCAPE（真明细口径）

| 元数据 | 内容 |
|---|---|
| 总账 / REQ | **REQ-0124**＋P1-89／REQ-030-110（逃生史实保留；本跑按真明细终态） |
| 合同 | [REQ-0124 Spec](../../../../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) SC-TD-01–06 · [cases](../cases.md) · P1-89 SC-11–14 兼容面 |
| 环境 | 本机 Docker demo lean（`compose`／`:55176`＋`:57881`）＋纯 MCP；身份 `demo_agent`（默认 seed token，明文不入档） |
| 候选 | 镜像 `project-lucy:demo`；health `ktxRuntime=ready`；`lucyVersion=0.35.0` |
| 授权 | 委托人 2026-11-28 开发优化授权（决议 D-DETAIL）＋明示「继续收口」 |
| 总判定 | **PASS**（R0／QDE-01–05 全绿）；≠ 可上线；≠ 整套 QDS PASS |

## 执行与结果

机读证据：`inbox/2026-11-28-qde-true-detail-evidence.json`（无 Bearer）。跑器：`inbox/2026-11-28-qde-true-detail-runner.mjs`。

| 用例 | 结果 | 关键证据 |
|---|---|---|
| UAT-QDE-R0 | PASS | health ready；`REQUIRE_BUSINESS_MEASURES`／`DETAIL_TECHNICAL_PROJECTION` 未开；`tools/list` 含 `lucy_query` |
| UAT-QDE-01 | PASS | dims-only：20 行／headers 含 `row_id`＋`region`；`measures:[]` 同；bare → `query_shape_required`（等价硬拒） |
| UAT-QDE-02 | PASS | `total_sales`＋region：4 行／无 `detailMode`；同会话 dims-only：20 行真明细 |
| UAT-QDE-03 | PASS | `detailMode.mode=grain_row_projection`；`grainFields` 含 `superstore_orders.row_id`；`_lucy_detail_count` |
| UAT-QDE-04 | PASS | override 重建 `REQUIRE_BUSINESS_MEASURES=1` → dims-only 硬拒；去掉 override 重建 → 20 行 grain 投影 |
| UAT-QDE-05 | PASS（可选） | `DETAIL_TECHNICAL_PROJECTION=1` → 4 行／`technical_projection`；还原 → 20 行／`grain_row_projection` |

## 边界

- 纯 MCP 形状验收；无 WebUI 浏览器臂；未跑 QDS 全压。
- QDE-04／05 用临时 compose override＋`--force-recreate --no-build`（保留 `lucy-demo-data`）；未 `--fresh`。
- 历史 [2026-11-27 lean](2026-11-27-cursor-qde-lean.md) 仍为过渡适配史实，**不再**证明真明细。
- ≠ 可上线。
