# UAT Run Report · REQ-0198 v1.8 功能合同收口（2C/4Gi lean 全真验证）

| 字段 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-REST-SEMANTIC-API`（[suite.md](../../suite.md) · [cases.md](../../cases.md) · [fixtures.md](../../fixtures.md)） |
| 需求 / 版本 | `REQ-0198` · `v1.8`（2027-01-01 委托人批准按最新最小充分规范校准） |
| 执行日期 | 2027-01-01（Asia/Shanghai） |
| 候选镜像与提交 | `project-lucy:req0198-cand` · `gitSha: 337597dbd9563ebcd1550e7e7d5381d084288f68` · `gitDirty: false` · `bundledKtxVersion: 0.16.0` |
| 运行拓扑与资源 | 隔离 Compose 项目 `lucy-req0198-cand`（显式 `split+WAL`：`docker-compose.demo.yml` + `demo.split.yml` + `demo.split-wal.yml`），`docker inspect` 实测 `2000000000 4294967296`（精确 `2C/4Gi`），`lean` 档 + 真实 MySQL `dataforai.superstore_orders`（`DECIMAL(12,4)`） |
| 总判定 | **PASS**（`C01–C09` 及 `E1–E36` 全部通过；功能合同收口 `S5`，**≠ 可上线**；系统级 `target-3m` 10 分钟混压、整套 `UAT-MIP`、`REQ-0171` 控制面 CPU 压测及整版备份恢复演练归版本候选 Release Gate） |

---

## 1. 首败与真实集成缺陷修复留痕（全真 UAT 价值记录，不覆盖首败）

本轮全真 Docker UAT 期间共暴露并闭环 4 个真实集成缺陷（单测 mock 无法捕获）：

1. **R1（`ea24b9049`）`C03/C04` 首败 `403 ACCESS_DENIED` + `page1Sources: []`**：现代 `tableSelectors` 角色（如 `demo_readonly`）通过 `EffectivePermissions.sources` / `capabilities` 授权而非旧 `perms.tables`。修复于 `20a7ef9af`（`proxy-adapter.ts` 改为按 per-Role `capabilities` + `sources` 校验，杜绝跨角色拼权）。
2. **R1（`ea24b9049`）MCP/KTX `sl_query` 参数与响应字段不对齐**：KTX `sl_query` 要求 `dimensions` 为对象数组 `[{ field }]` 且返回列头字段名为 `headers`（而非 `columns`）。修复于 `20a7ef9af`。
3. **R2（`20a7ef9af`）`C04/C09` 首败 `503 DATA_API_UNAVAILABLE`**：`proxy-adapter.ts` 直连 KTX `:7878` 时未携带 `process.env.KTX_INTERNAL_TOKEN` 且未发送 `notifications/initialized`。修复于 `337597dbd` 后 R3 全绿。
4. **R3（`337597dbd`）全量复验**：`C01–C09` 与前台 Chrome `E1–E36`（36/36）全部通过。

---

## 2. 核心用例实测结果（`C01–C09`）

| 用例 | 覆盖 SC | 实测结果 | 关键实测证据 |
|---|---|---|---|
| `C01` 部署门禁与未启用对照 | SC-07 | **PASS** | 默认 `docker-compose.demo.yml`（未启用 `split+WAL`）下 `GET /api/v1/data/openapi.json` 返回 `HTTP 404`，`POST /token-issuances` 与 `POST /tokens`（含 `data_api`）均返回 `HTTP 503 DATA_API_NOT_ENABLED`，原 MCP 签发与问数不受影响；切换显式 `split+WAL` 后正常启用。 |
| `C02` 幂等签发与对称协议隔离 | SC-02 | **PASS** | 预约 `POST /token-issuances` 返回 `201`；同 `operationId` 改协议提交返回 `409 ISSUE_REQUEST_CONFLICT`；规范等价重排 `["mcp","data_api"]` 与 `["data_api","mcp"]` 并发提交均返回 `200` 且仅 1 次产出明文；重放与 `GET /token-issuances/:opId` 均不泄露明文（`replayLeaksPlaintext: false`，状态 `active`）；MCP-only Token 调 REST 返回 `403 PROTOCOL_FORBIDDEN`，REST-only Token 调 `/mcp` 返回 `403`（审计记 `protocol_forbidden`）。 |
| `C03` OpenAPI 3.1 与目录分页/游标 | SC-01/08/12 | **PASS** | `GET /api/v1/data/openapi.json` 返回 `200`（`openapi: 3.1.0`、无 `meta`/`data` 信封、跨域请求无 `Access-Control-Allow-Origin`）；`GET /api/v1/data/catalog?connectionId=demo-mysql&limit=1` 第 1 页返回 `["superstore_orders"]` + `nextCatalogCursor`（`catalogCursorTtlMs: 300000`），携带 `Lucy-Catalog-Cursor` 第 2 页返回 `["superstore_returns"]`；定向 `source=superstore_orders` 返回 `200`（5 字段定义）；篡改游标 `400`、跨 Token 游标 `400`。 |
| `C04` 真实 MySQL 指标查询与三方等价对照 | SC-01/04/15/16 | **PASS** | 对 `demo-mysql` `superstore_orders`（`DECIMAL(12,4)`，`segments: ["superstore_orders.active_rows"]`）执行 `POST /api/v1/data/query` 返回 `200` 及完整 10 项 `meta` 字段（`requestId`/`policyVersion`/`permissionSnapshotHash`/`sourceMapVersion`/`semanticVersion`/`rowPolicyApplied`/`rowPolicyRefs`/`freshness`/`caveats`/`executionMs`），4 行金额精确小数字符串与独立 MySQL SQL、同 Token MCP `lucy_query` 逐位完全一致（下表）。 |
| `C05` Fail-closed 契约与撤权屏障 | SC-03/05 | **PASS** | 传 `sql`（`400`）、`page`（`400`）、空 `measures`（`400`）、越权连接 `lucy-ops`（`403`）全部拒绝；临时 `data_api` Token 撤权前 `200` → 条件吊销 `DELETE .../tokens/:label?issuanceOperationId=...` 返回 `200` → 撤权后立即返回 `401`（审计记 `token_revoked`）→ 重签新凭据立即恢复 `200`。 |
| `C06` 并发限流保护与 `mip local` | SC-06 | **PASS** | 24 路并发突发中 15 路 `200`、9 路 `429` 且携带 `Retry-After`；25 次伪造合法 Token 前缀请求全部 `401` 且被冒用合法 Token 随后立即返回 `200`（未耗尽他人额度）；同窗 8 路真实 MCP 调用零错误（见下节 `mip local` 计时表）。 |
| `C07` 审计 D7 分通道与不污染 MCP | SC-09 | **PASS** | 直接核验容器 `/data/lucy/.ktx-ui/audit.sqlite`：`access_log` 中 `channel='data_api'`（`ok: 106`、`denied: 73`、`error: 4`）`endpoint_id` 全部为 `data-api-http`；`auth_failure_log` 中 `data_api` 记录 `token_revoked: 6`、`token_unrecognized: 106`，`mcp` 记录 `protocol_forbidden: 6`；MCP 视图排除 `data_api`（`COALESCE(channel, 'mcp') != 'data_api'` 计数 `106`，无污染）。 |
| `C08` WebUI 四路由真实前台 Chrome | SC-02 / E1–E36 | **PASS** | 真实前台 Chrome `1920×1080` 四路由 `E1–E36` 全部 36/36 通过，详见下节与[前台浏览器证据](../../../../../../reviews/2027-01-01-req0198-v1.8-browser-uat-evidence.md)。 |
| `C09` Python 薄客户端真连实测 | SC-08/15 | **PASS** | 使用 `examples/data-api-clients/python/lucy_client.py` 真连 `http://127.0.0.1:57899/api/v1/data`，完整跑通 `get_openapi()`（`3.1.0`）、`list_catalog(limit=1)` 两页续查（`superstore_orders` → `superstore_returns`）、`get_source_definition()`（5 字段）与 `query_metrics()`（4 行精确小数字符串，与 MySQL 真值完全一致）。 |

### `C04` 真实 MySQL 三方结果逐行核对（`dataforai.superstore_orders` · `active_rows`）

| `region` | 独立 MySQL SQL (`sales` / `profit` / `orders`) | REST `/api/v1/data/query` 返回 | 同 Token MCP `lucy_query` 返回 | 一致性 |
|---|---|---|---|---|
| `Central South` | `363958.9831` / `76485.0102` / `232` | `["Central South","363958.9831","76485.0102",232]` | `["Central South","363958.9831","76485.0102",232]` | 精确一致 |
| `East` | `550670.8159` / `110846.9171` / `371` | `["East","550670.8159","110846.9171",371]` | `["East","550670.8159","110846.9171",371]` | 精确一致 |
| `Northeast` | `302200.0925` / `57535.2193` / `213` | `["Northeast","302200.0925","57535.2193",213]` | `["Northeast","302200.0925","57535.2193",213]` | 精确一致 |
| `Southwest` | `242646.2038` / `49323.0764` / `184` | `["Southwest","242646.2038","49323.0764",184]` | `["Southwest","242646.2038","49323.0764",184]` | 精确一致 |

---

## 3. `mip local` 同栈真实 MCP 计时对照（`2C/4Gi` `split+WAL`）

对照来源：同一候选容器 `337597dbd`、同一双协议身份 `demo_agent`、同一 `demo-mysql` `superstore_orders` 数据；对照组为无 REST 并发下的 8 路交替真实 `lucy_catalog` + `lucy_query` 调用，候选组为叠加 24 路 REST 突发限流（触发 9 次 `429`）与 25 路伪造前缀洪泛时的同序 8 路真实 MCP 调用。

| 指标 | 场景 | 对照耗时 | 候选耗时 | 样本数 / 错误数 / 结论 |
|---|---|---|---|---|
| MCP 计时 | `lucy_catalog` + `lucy_query` 混合均值（无 REST vs REST 429 突发混压） | 492 ms | 523 ms | 各 8 次；对照 0 错 / 候选 0 错；增幅 +6.3%，无超时与断连，PASS |
| MCP 计时 | `lucy_catalog` + `lucy_query` 混合 P95（无 REST vs REST 429 突发混压） | 980 ms | 1029 ms | 各 8 次；对照 0 错 / 候选 0 错；增幅 +5.0%（远优于 ≤20% 基线），PASS |

---

## 4. WebUI 真实前台浏览器证据（Chrome `1920×1080`，`E1–E36` 36/36 通过）

完整 36 项元素逐条结论见 [`docs/reviews/2027-01-01-req0198-v1.8-browser-uat-evidence.md`](../../../../../../reviews/2027-01-01-req0198-v1.8-browser-uat-evidence.md)。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 1136 ms | 57 ms |

分路由明细：
- `/admin/tokens`：浏览器可见 `1136 ms` / 独立 API `57 ms`
- `/admin/tokens/new`：浏览器可见 `937 ms` / 独立 API `88 ms`
- `/admin/agents/demo_agent/tokens/new`：页面就绪 `984 ms`、签发点击至 Data API 样例可见 `212 ms` / 独立 API `88 ms`
- `/admin/agents/demo_agent`（Token 页签）：浏览器可见 `1714 ms` / 独立 API `93 ms`

---

## 5. 迁出至 Release Gate 的系统级项（不阻断本条 `S5`）

依据 2027-01-01 委托人批准的 v1.8 校准口径（对齐 `scale-baseline.md#new-contracts` 与 `spec-and-ledger-governance.md#acceptance-scope`）：
- `SC-06` 完整 `target-3m` 10 分钟混压与整套 `UAT-MIP` → 归版本候选 Release Gate；
- `A08.4` 3×120s 控制面 CPU 高压 → 归 `REQ-0171` / 版本稳定性专项；
- 整版备份恢复与旧格式接管演练 → 归版本升级回退取证；
- Java 薄客户端（`examples/data-api-clients/java/LucyDataApiClient.java`）已随仓交付，运行时真连归可选／CI。
