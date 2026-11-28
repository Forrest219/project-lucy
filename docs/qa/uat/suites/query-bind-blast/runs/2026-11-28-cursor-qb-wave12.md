# UAT-SUITE-QUERY-BIND-BLAST 跑次

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 执行 | Cursor agent（委托人授权开发＋多场景 UAT） |
| 环境 | 本机 Docker demo **lean**；容器 `project-lucy-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881` |
| 实现 | REQ-0126 Wave 1–2 代码热拷贝进运行容器（`semantic-assets`／WebUI `dist`）；全量 `demo:upgrade` 镜像重建未做（Docker Hub 语法层卡住时改热拷贝）；中途修了 shadow 优先 409 **漏透 `queryBindRisks`** |
| `gitSha`（health） | `9b88e354d0e3f6dfd5724220fdce9a7999844f9f`（degraded／dirty 热拷贝） |
| 汇总 | **PASS WITH GAP**：Wave 1 强制 R0／QB-07／08／09 全绿；QB-01／06 全绿；QB-02～05 破坏性／加列 DDL 夹具本 lean 未施加 → **BLOCKED** |
| 判定边界 | ≠ 功能合同收口（S5）；≠ 整套无缺口 PASS；≠ 可上线 |

## 用例

| ID | 结果 | 说明 |
|---|---|---|
| UAT-R0 | **PASS** | `/api/health` ok；`gitSha=9b88e354…` |
| UAT-QB-07 | **PASS** | 真实前台浏览器深链 `/publish/workbench?validationId=val_20261128_044923_900_21cbae52`；首次「确认并发布」→ 409 披露 Query-bind 风险摘要（`QUERY_BIND_REF_UNKNOWN`）＋ shadow／overwrite 勾选；勾选 `acknowledgeQueryBindRisk`＋`allowManifestShadow`＋`confirmOverwrite` 后成交；发布 ID `rel_20261128_045336_387_d2829d36`，`queryBindAcknowledged=true`，`status=published`，reindex ok。文案含「不表示…已验证可查」。前台操作壁钟约数十秒；API publish 成交另计。 |
| UAT-QB-08 | **PASS** | validate／snapshot 含 `queryBindRisks`；publish 无确认 → `409 OVERLAY_MANIFEST_CONFLICT`，`pendingConfirmations` 含 `confirmOverwrite`／`allowManifestShadow`／`acknowledgeQueryBindRisk`，且（修复后）`data.queryBindRisks` 非空；带齐确认 → 成交并审计 `queryBindAcknowledged=true`（同上 release）。 |
| UAT-QB-09 | **PASS** | validate／计划路径可见 `queryBindRisks`（n≥1）；batch 不因 query-bind 单独 409（OQ-1 可见性臂；沿用同日 API 证据）。 |
| UAT-QB-MCP-CATALOG | **PASS** | Bearer `demo_agent` token；`initialize`＋`lucy_catalog` 可见 `demo-mysql`／`superstore_orders`。 |
| UAT-QB-01 | **PASS** | 风险确认发布路径之后（并恢复 demo template overlay＋force reindex）`lucy_query` `superstore_orders.total_sales` 成交。 |
| UAT-QB-02 | **BLOCKED** | 加列 DDL 夹具本 lean 未施加；旧 measure 可查由 QB-01 覆盖，不把未做 DDL 臂记 PASS。 |
| UAT-QB-03 | **BLOCKED** | DROP table 破坏性夹具未施加。 |
| UAT-QB-04 | **BLOCKED** | DROP column 破坏性夹具未施加。 |
| UAT-QB-05 | **BLOCKED** | join-broken 夹具未施加。 |
| UAT-QB-06 | **PASS** | 并发 4 workers；`inFlightPeak=4`；`elapsed≈35.0s`；好表 `success=528`；`fail=0`（含一次瞬时失败重试后成交）。证据 `/tmp/uat-qb06.json`。 |

## 缺陷与修复（本跑次内）

1. **Shadow 优先 409 漏 `queryBindRisks`**：`publishSemanticAssets` 在 `OVERLAY_MANIFEST_CONFLICT` 分支只回传 `pendingConfirmations`／`nextSteps`，WebUI `QueryBindRiskPanel` 因 `risks.length===0` 不渲染勾选。已修：同分支透出 `queryBindRisks`／`riskDigest`；确认面以 `pendingConfirmations` 含 `acknowledgeQueryBindRisk` 为需要勾选条件。
2. 跑次结束后已将 `superstore_orders.yaml` 恢复为 demo template（`grain: row_id`）：须同时写回 **content root**（`/data/lucy/config/semantic-layer/...`）、正式层与 **runtime mirror**（`/data/lucy/runtime/semantic-layer/...`），否则 `reindex` 会从镜像把 mystery grain 写回；三处对齐后再 `reindex force`，MCP `lucy_query` 复验成交。

## 原始摘要

```json
{
  "R0": { "gitSha": "9b88e354d0e3f6dfd5724220fdce9a7999844f9f", "status": "degraded" },
  "QB07_release": "rel_20261128_045336_387_d2829d36",
  "QB07_queryBindAcknowledged": true,
  "QB01": true,
  "QB06": { "peak": 4, "elapsed": 35.02255988121033, "success": 528, "fail": 0, "pass": true },
  "validationId": "val_20261128_044923_900_21cbae52"
}
```
