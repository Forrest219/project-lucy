# REQ-0191 UAT r3 Finding 2 诊断：SQLite 纯 detail-mode 返回 `field_exposure_unavailable`

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 UAT r3 Finding 2 诊断：SQLite 纯 detail-mode 返回 `field_exposure_unavailable` |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Agent（子代理，Finding 2 根因诊断） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0191 Spec](../../../../../specs/lucy-20261205-sqlite-connection-full-loop-spec.md)（SC-08、SC-09、D5、D7）；[r3 报告](2026-12-06-cursor-sqlite-r3/report.md)（SQLITE-06、Findings）及 `evidence/sqlite-06-07-mcp.json`、`evidence/sqlite-03-05-config-audit.txt`、`evidence/sqlite-05-manifest.yaml`、`evidence/mcp-runtime-status.json`；[REQ-0183 Spec](../../../../../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)（D-G1／D-G3、§4.2、SC-G09）；代码 `webui/server/proxy/{mcp-proxy,detail-grain,acl}.ts`、`webui/server/publish-authority.ts`、`webui/server/catalog-assets.ts`、`webui/server/semantic-assets.ts`、`webui/server/index.ts`、`scripts/smoke/p0-sqlite-demo-smoke.mjs`、`scripts/uat/attachment-ref-uat.mjs`；本次新增单测 `webui/server/__tests__/sqlite-detail-grain-publish.test.ts` |
| 适用范围 | 判定 Finding 2 的根因与去向，供委托人裁定是否重新归类及 r4 重跑 SQLITE-06 的步骤调整（≠ UAT 判定、≠ 功能合同收口、≠ 可上线） |
| 输出位置 | `docs/qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-finding2-diagnosis.md` |

## 1. 结论

**判定：(b) 全产品通用的既有契约行为 ＋ (c) 夹具／操作步骤缺口；不是 (a) SQLite 特有缺陷。未改任何运行代码。**

- 纯 detail-mode（无 `measures`）的 `lucy_query` 走 REQ-0183 的「同代已生效定义」规划：必须拿到**经治理发布或同步索引（`POST /api/semantic-assets/reindex`）推进的发布证明**，否则以 `definition_or_generation_unavailable` 拒绝，对外码映射为 `field_exposure_unavailable`，零上游。整条链路没有任何按引擎分支的逻辑。
- r3（以及冒烟脚本）在 SQLITE-05／06 之间只做了「Manifest 上传 → 启用表 → `docker exec` 写 overlay → `POST /api/catalog/reload`」，**从未执行治理同步索引**。Manifest 上传路径会落一条 `published/confirmed` 发布记录，但**不推进发布基线、不对齐 serving generation**，所以纯明细拿不到同代证明。
- 带 `measures` 的查询不进入该规划分支（`hasNonEmptyLucyMeasures` 直接放行），因此同一状态下 6 行／3 行可以成交。这就是两组结果不一致的原因。
- 用 r3 同形 SQLite 夹具在单测中证明：一旦完成治理激活，SQLite 纯明细就能按 overlay grain（`order_id`／`region`）或裸表名 Manifest 的 `pk` 成交。D5 的裸表名契约对 grain 解析没有影响。

## 2. 根因链（代码依据）

```mermaid
flowchart TD
  Q[lucy_query 无 measures 只有 dimensions] --> P{hasNonEmptyLucyMeasures}
  P -- 有 measures --> U[直接转上游 KTX 成交]
  P -- 无 measures --> C[captureDetailGrainView]
  C --> A{readPublishAuthority 是否 proven}
  A -- 否 --> D[definition_or_generation_unavailable]
  A -- 是 --> G[resolvePublishedDetailGrain 读已发布字节]
  G -- Manifest 不在覆盖集 --> D
  G -- overlay grain 或 manifest pk --> OK[grain_row_projection 成交]
  D --> F[对外 field_exposure_unavailable 零上游]
```

要点（无法渲染时阅读）：无 measures → 需要发布证明 → r3 没有同步索引 → 证明不成立 → 拒绝；有 measures → 绕过该分支 → 成交。

| 环节 | 位置 | 说明 |
|---|---|---|
| 有 measures 直接绕过明细规划 | `webui/server/proxy/mcp-proxy.ts:2216` | `if (hasNonEmptyLucyMeasures(args) \|\| !lucyDetailQueryEscapeEnabled()) return prepareLucyQueryForUpstream(args);` |
| 无同代视图即拒 | `mcp-proxy.ts:2225-2226`、`2240` | `captureDetailGrainView` 返回 `null` → `detailPlanDenial(args, "definition_or_generation_unavailable")` |
| 拒绝码映射 | `mcp-proxy.ts:2199-2206`、`2189-2190` | `definition_or_generation_unavailable` → `field_exposure_unavailable`；提示原文「…Retry after recovery or a confirmed semantic reindex」，与 r3 证据逐字一致 |
| 执行前二次核对 | `mcp-proxy.ts:8963-8975`、`9017-9021` | 规划拒绝即返回；转发前代次漂移同码拒绝 |
| 视图要求 `proven` | `webui/server/proxy/detail-grain.ts:41-58`（`49` 行 `proof.state !== "proven"`） | 另需 `exposureSnapshot.generationId === proof.servingGenerationId` |
| 只读已发布字节，不读磁盘 | `detail-grain.ts:89-98`、`100-151`（`108` 行 Manifest 不在覆盖集 → unavailable；`144-146` 行回退 manifest `pk`） | 无引擎分支；`definition.table` 与 sourceMap `physicalTable` 同为裸名 `orders`（`acl.ts:448`），比较通过 |
| 证明链要求 | `webui/server/publish-authority.ts:432-646` | 需要 `baseline.json`（`438`）、已提交 attempt、发布记录 `reindex.ok`（`524`）、`serving-generation.json = gen-<releaseId>` 且 `OPEN`（`572-579`）、触及 `semantic-layer/` 的发布须 `semanticExecutionStatus=confirmed`（`592`） |
| Manifest 上传不推进基线 | `webui/server/catalog-assets.ts:1061-1244`（`1208` 行 `closeContentBatch`）；`webui/server/semantic-assets.ts:1678-1724`、`1733-1764` | 只写发布记录 `published/confirmed` 并同步镜像；**不**调用 `begin/commitPublishConsumptionEvidence`，**不**对齐 serving generation，无 `reindex` 字段 |
| `catalog/reload` 只是静态目录重载 | `webui/server/index.ts:3293-3311` | 不涉及发布证明 |
| 真正推进证明的入口 | `index.ts:3894-4096`（`4073-4077` 对齐 `gen-<releaseId>`；`4092` `commitPublishConsumptionEvidence`）；正式发布 `semantic-assets.ts:4399`、`4603` | 「同步索引并生效」与发布工作台 |
| 产品自身提示 | `index.ts:1764`、`1862` | 单表保存／删除后的 `nextSteps` 已明确列出 `POST /api/semantic-assets/reindex` |

r3 证据对照：

- `evidence/sqlite-03-05-config-audit.txt` 第 114-135 行：Manifest 上传产生 `rel_20261206_133117_627_2036588c`，`source=catalog_asset_upload_api`、`operation=upload_terminal`（即上表 `closeContentBatch` 路径）。整份审计中没有 `manual_reindex` 或 `publish_terminal`。
- `evidence/mcp-runtime-status.json`：`catalog.lastReloadId = rel_20261206_133316_579` 是目录重载 ID，不符合发布 ID 形态（`publish-authority.ts:151` 要求 `_<hex8>` 后缀）。`execution.activation=current` 只说明 `ktx.yaml` 执行层已加载，**不等于**语义发布证明成立。
- `evidence/sqlite-05-manifest.yaml`：`orders.order_id`、`people.region` 均为 `pk: true`。只要完成激活，即便没有 overlay 也能走 `manifest_pk`。

## 3. 为什么属于既有契约（b），而不是 SQLite 缺陷（a）

1. **REQ-0183 明文要求**（[Spec](../../../../../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)）：
   - D-G1（第 68 行）：grain 用「该次已生效语义定义／上游执行代次」解析，「禁止从裸磁盘草稿或错误内容根另读一份」。
   - 第 140 行：「WebUI 编辑态清单、任意 manifest 重建或磁盘新 overlay 不能冒充已生效目录。无法取得同代证明时返回既有恢复／不可用错误，不回读磁盘」。
   - §4.2 第 149 行：`definition_or_generation_unavailable`「沿用定义校验／发布恢复错误」。
   - SC-G09（第 180 行）：激活失败、代次切换时须可区分为不可用，恢复后同一合法请求成交。
2. **其它引擎同样如此，且已有测试钉住**（`webui/server/__tests__/mcp-proxy-ux-resilience.test.ts`，MySQL 夹具）：
   - `269-280` 行：`publish: false` → `detail_reason = definition_or_generation_unavailable`，零 `sl_query`。
   - `226-235` 行：发布字节丢失同码拒绝，不回落磁盘。
   - `214-224` 行：激活后再改磁盘 overlay，仍按已激活字节规划。
3. **另一套 SQLite UAT 已踩过同一坑并修了步骤**：`scripts/uat/attachment-ref-uat.mjs:264-271` 同样用 `docker exec` 写 overlay，随后调用 `POST /api/semantic-assets/reindex {force:true}`，并注释「不做本步所有 lucy_query 被 field_exposure_unavailable 拦」。
4. **REQ-0191 合同没有承诺「无 measures 纯明细」**：SC-08（Spec 第 153 行）与 suite `SQLITE-06` 只要求「明细返回确切 6 行」「`people` 返回确切 3 行」。r3 用 dimensions＋measures 已逐行满足。D7 的全链路「创建 → 读结构 → 启用 → ACL／行策略 → MCP 问数」也没有列入发布／激活步骤。REQ-0191 不改发布／激活合同。

## 4. 代码层复现（vitest，不起 Docker）

新增 `webui/server/__tests__/sqlite-detail-grain-publish.test.ts`（301 行，仅测试，未改运行代码）。夹具与 r3 同形：连接 `sqlite-demo`（`driver: sqlite`，`enabled_tables: [orders, people]`），`_schema/main.yaml` 使用裸表名并带 `pk: true`，r3 overlay 原文，`sqlite_full` 角色（`permission_model_version: 2`，`schema: main`）。

| 用例 | 断言 | 结果 |
|---|---|---|
| r3 状态：Manifest＋overlay 仅在磁盘、未激活 | `orders`、`people` 纯明细均返回 `field_exposure_unavailable`，`detail_reason = definition_or_generation_unavailable`，零 `sl_query` | 通过（即复现 Finding 2） |
| 对照：同一未激活状态带 measures | 不拒绝，转发 1 次上游 | 通过（即 r3 的 6／3 行一臂） |
| 治理激活后（`publishDetailFixture`，使用生产 capture／CAS／blob 生产者） | 两表纯明细成交；转发 dimensions 为 `orders.order_id, orders.region, orders.amount` 与 `people.region, people.manager`；explain 显示 `grainOrigin = governed_overlay` | 通过 |
| 仅裸表名 Manifest、无 overlay，激活后 | 成交，`grainOrigin = manifest_pk`，grain 为 `order_id` | 通过 |
| 激活后才写入磁盘 overlay | 不被消费，仍按已激活定义（`order_id`）规划 | 通过 |

由于判定不是 (a)，没有需要转绿的产品修复。本测试在未改动的代码上即 5／5 通过：它同时**复现**了 r3 现象（第 1 条），并**证伪**了「SQLite 特有缺陷」假设（第 3、4 条）。它作为 SQLite × REQ-0183 的回归钉保留；如委托人不需要，可直接删除，不影响其它测试。

回归与类型检查（`webui/`）：

- `npx vitest run --maxWorkers=1` 依次运行本测试、`mcp-proxy-ux-resilience`、`field-exposure-acl-hook`、`mcp-proxy-acl`、`kx-acl`：共 103 通过、1 失败。
- 失败用例为 `mcp-proxy-acl.test.ts`「denies raw query/sql, metadata tools, disabled agents…」（期望 `errorDetail: agent_disabled` 的审计调用）。该用例**单独运行同样失败**，且 `webui/server` 下除本次新增测试外没有任何改动（HEAD `aa368ae0`），属于既有问题，与 Finding 2 和本次诊断无关，另行登记。
- `npm run typecheck`：通过（exit 0）。

## 5. 去向建议（待委托人裁定）

1. **Finding 2 重新归类**：改为「既有设计、非 SQLite 缺陷」，归属 REQ-0183（MCP 明细 grain 同代对齐）。REQ-0191 不需要代码修复。
2. **夹具／步骤缺口（c）**：r3 与 `scripts/smoke/p0-sqlite-demo-smoke.mjs:345-352` 漏了治理同步索引。注意 overlay 是 `docker exec` 写入 `/data/lucy/semantic-layer/sqlite-demo/`（KTX 镜像视图），而 sqlite-demo 栈的权威内容根是 `/data/lucy/config`（`deploy/compose/docker-compose.sqlite-demo.yml:44`）。因此这些 overlay 不进入 Lucy 发布覆盖集；激活后纯明细会走 Manifest `pk`（结果与 overlay grain 相同）。镜像同步只做 upsert、从不删除（`webui/server/content-mirror.ts:18`），所以同步索引不会抹掉 KTX 侧的 measures。是否修改冒烟脚本与 suite 步骤，由委托人决定（本次按红线未改 suite.md 和脚本）。
3. **供 REQ-0183 评估的产品观察（不在本次范围，不改代码）**：任何引擎的新连接，若只走 WebUI「从数据库读取表结构 → 确认覆盖 Manifest → 启用表」而不点「同步索引并生效」，纯明细都会被同码拒绝。因为 Manifest 上传路径（`closeContentBatch`）不推进发布基线。这是否构成主路径可用性缺口（第一性原理），或只需在启用表／Manifest 上传后的界面引导「同步索引并生效」，建议挂到 REQ-0183 或发布权威相关条目上由委托人裁定。不得为此放宽 `definition_or_generation_unavailable` 拒绝分支。

## 6. r4 重跑 SQLITE-06 的验证方法

在 SQLITE-05 保存启用表、写入 overlay 并执行 `POST /api/catalog/reload` 之后，SQLITE-06 之前插入一步「治理同步索引」，任选一种：

- **前台（首选，等同用户主路径）**：在 `/publish` 发布工作台点击「同步索引并生效」，按浏览器计时与 API 计时分列记录。
- **API**：`POST /api/semantic-assets/reindex`，请求体 `{"force": true}`（或携带 `/publish` 待发布快照的 `pendingDigest`），断言 HTTP 200 且 `data.reindex.ok === true`。

然后断言：

1. 容器内 `/data/lucy/.ktx-ui/semantic-asset-releases.json` 新增一条 `trigger = webui_manual_reindex`、`status = published`、`reindex.ok = true` 的记录（ID 形如 `idx_YYYYMMDD_HHMMSS_mmm_<hex8>`，`semantic-assets.ts:2037-2076`）； `/data/lucy/.ktx-ui/field-exposure/serving-generation.json` 的 `generationId` 为 `gen-<该 releaseId>` 且 `admissionMode = "OPEN"`。
2. `demo_agent` 纯明细：`orders` 发 `{"connectionId":"sqlite-demo","dimensions":[{"field":"orders.region"},{"field":"orders.amount"}],"limit":100}`，`people` 发 `{"connectionId":"sqlite-demo","dimensions":[{"field":"people.region"},{"field":"people.manager"}],"limit":100}`。前者严格返回 **6** 行（East 3／West 2／North 1，金额均 100），后者严格返回 **3** 行；响应 `_meta.lucy.detailMode.mode` 为 `grain_row_projection`；`lucy_explain_query` 的 `grainOrigin` 为 `manifest_pk`（或经治理路径写入 overlay 时为 `governed_overlay`）。
3. 安全语义不回退：`east_agent` 对 `orders` 纯明细仅 3 行 East，零 West／North；`none_agent` 仍为 `tool_forbidden`；8 类写绕过仍为 `SQLITE_READONLY_VIOLATION`，样本 SHA-256 前后一致。
4. 若纯明细仍被拒：记录响应 `data.detail_reason`，并留存 `/data/lucy/.ktx-ui/publish-workbench/baseline.json`、`serving-generation.json`、`/data/lucy/.ktx-ui/semantic-asset-releases.json` 中对应记录（重点看 `reindex.ok`、`activationStatus`、`semanticExecutionStatus`），据此定位发布证明链中断在哪个环节（见 `publish-authority.ts:432-646` 的原因码）。
