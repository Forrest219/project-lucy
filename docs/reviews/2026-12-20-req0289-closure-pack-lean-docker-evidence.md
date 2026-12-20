# REQ-0289 关单证据包与完整性解释 — 隔离 Docker 168h 分页/409 对照验证（2026-12-20）

| 元数据 | 内容 |
|---|---|
| 任务 | Wave 4 CC-2（REQ-0289 / LUCY-021 / 现场 P0-01） |
| 分支 / 提交 | `feat/req0289-reconciliation-closure-pack` @ `0a27951c`（镜像以 `LUCY_GIT_DIRTY=1` 如实标记） |
| 栈 | 本机 Docker `lean`：Compose 项目 `lucy-uat-req0289`，WebUI `http://127.0.0.1:55289`，MCP `http://127.0.0.1:57929/mcp` |
| 镜像 | `project-lucy:uat-req0289`，image id `sha256:dc45eca5ec6aa76fb4f18e7a9f03f962cd6d89ecd15c04887ec693e3fc73537b` |
| 夹具档 | `lean`（`deploy/compose/docker-compose.demo.yml`，隔离卷） |

## 168h 分页夹具

在隔离栈 `.ktx-ui/audit.sqlite` 写入现场同构数据（均位于当前 168h 窗口、`ledger_seq=0`，审计库无对应归属修订）：

- `access_log` **104,978** 行：`user_id` 7 个业务方、`actor_id`/`client` 混合助手身份、`tables` JSON 资产（部分为空以构造 `unknown` 桶）、`primary_status` 轮转 8 桶；
- `access_log_sources` **500** 行（`demo-mysql/sales/orders`），其余调用无来源引用进入表维 `unknown` 桶。

## 验证结果

1. **`GET /api/admin/audit/reconciliation/usage?hours=168&limit=50`** → 200：
   - `calls = {returned:50, totalMatched:104978, complete:false, nextCursor:<非空>}`；
   - `asOfProof.ok=true, missingTotal=0`；
   - `completenessExplanation.status="partial_page"`，`missing=[{code:"pagination_more", count:104928, nextAction:"fetch_next_page"}]`，`next={action:"fetch_next_page", cursor:<同 calls.nextCursor>}`——**明确为分页未翻完而非证明失败**。
2. **`GET /api/admin/audit/reconciliation/export?pack=closure_v1&hours=168&limit=50`** → 200：
   - 文件：`closure-summary.csv`(18 行)、`closure-business-party.csv`(50)、`closure-assistant.csv`(50)、`closure-table.csv`(50)、`closure-asset.csv`(90)；
   - `page={limit:50, returned:50, totalMatched:104978, complete:false, nextCursor:<非空>}`；
   - `manifest.pack="closure_v1"`、`manifest.completenessExplanation.status="partial_page"`、`manifest.files` 均含 `sha256` 与 `rowCount`、`dimensionMappings` 覆盖四维；
   - 四维汇总均给出（同一冻结 S / snapshot）：
     - `business_party`：7 组，组 `callCount` 合计 104,978；
     - `assistant`：4 组（`agent-0` 34,993、`client-1` 17,497、`demo-mysql` 34,992、`hive` 17,496，均由 `actor_id`/`client`/`lucy_platform` 可核验映射），合计 104,978；
     - `table`：2 组（`["demo-mysql","sales","orders"]` 完整三元组 500；`unknown` 104,478），合计 104,978；
     - `asset`：5 组（多值维度：单次调用可命中 2 个资产，组 `callCount` 合计 188,960，为成员关系计数；每组八桶之和 = 组 `callCount`，互斥闭合）；
   - 每组 `buckets` 八桶之和与 `callCount` 相等（脚本核对无偏差）；未知身份带 `nullReason="not_collected"`，缺失列保留空值。
3. **插入 1 条无 `ledger_seq` 行（现场同构 12-16 409 场景）后：**
   - `GET usage?hours=168&limit=50` → **409** `RECONCILIATION_AS_OF_S_UNPROVABLE`，`error.detail.completenessExplanation.status="fail_closed"`，`missing` 含 `as_of_proof_missing_base_facts`（count=1）与 `as_of_proof_missing_aggregates`，`next.action="use_diagnostic"`；
   - `GET usage?hours=168&mode=diagnostic&limit=50` → 200，`asOfProof.ok=false, missingTotal=2`，`diagnosticIncomplete.status="diagnostic_incomplete"`，`completenessExplanation.status="diagnostic_incomplete"`，`missing=[as_of_proof_missing_base_facts, as_of_proof_missing_aggregates]`；
   - `GET export?pack=closure_v1&hours=168&limit=50` → **409**，`error.detail.completenessExplanation.status="fail_closed"`；
   - `GET export?pack=closure_v1&hours=168&mode=diagnostic&limit=50` → 200，`page={returned:50,totalMatched:104978,complete:false}`，顶层、`manifest` 与 `closure` 三处 `completenessExplanation.status="diagnostic_incomplete"`，`diagnosticIncomplete.status="diagnostic_incomplete"`，不冒充正式关单证据。
4. `GET export?pack=other` → 400 `RECONCILIATION_PACK_UNSUPPORTED`。

## 自动化验证

- Node `v24.14.1` 定向 vitest：`reconciliation-completeness.test.ts`、`audit-reconciliation-routes.test.ts`、`reconciliation-csv.test.ts`、`reconciliation.test.ts`、`reconciliation-context.test.ts` 共 5 文件 / 76 tests passed；另 `audit-v025-reconcile.test.ts`、`p1-row-policy-reconciliation.test.ts` 19 tests passed。
- 既有五类 CSV 与三只读端点未改语义（回归全绿）；`npm run typecheck` exit 0。

## 边界与清理

- 本验证为隔离 `lean` Docker 夹具；未触及客户现场，不替代 QA 对 P0-01 的现场逐项对账执行。
- 本 Spec 豁免 WebUI（仅 API/CSV），未做浏览器验证。
- `docker compose ... -p lucy-uat-req0289 down` 已执行（保留 named volume），无遗留运行中容器。
