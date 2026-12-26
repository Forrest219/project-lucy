# REQ-0264 — Schema Manifest 追加与单表语义只读 MCP — 隔离 Docker lean Day-0 定向复跑（2026-12-25）

| 元数据 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP` |
| 需求 | `REQ-0264`（`feat/req0264-schema-manifest-mcp` @ `1bfc91097e1d51b8403bf80201c93f08d6e9baff`） |
| 档位 | `lean`，隔离 Compose 项目 `lucy-uat-req0264`，复用 named volume `lucy-uat-req0264_lucy-demo-data` |
| 端口映射 | WebUI `55264→5174`；MCP Proxy `57964→7879`；demo MySQL `53364→3306` |
| 候选镜像 | `project-lucy:uat-req0264-1bfc9109` / `sha256:83efcb46b7ecd3e2197744e7f64f5698354a2c2d85c99543240d8d9140141a6b`，`gitDirty=false` |
| 运行时 | `/api/version`: `lucyVersion=0.44.2`、`gitSha=1bfc91097e1d51b8403bf80201c93f08d6e9baff`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 前序跑次 | [2026-12-25-req0264-lean-day0/report.md](../2026-12-25-req0264-lean-day0/report.md)（10/13 用例通过；仅 F-05／F-04／F-03／F-02 未过） |
| 报告日期 | 2026-12-25 |
| 合并总判定 | **PASS WITH FINDINGS**（Day-0 定向复跑 + 首跑合并；核心读／写／幂等／审计／短名冲突／Explorer 主路径全部通过；保留 `G-01` 写后故障注入仅单测覆盖与 `F-01` 低级别名后缀说明；**≠ 可上线 ≠ 发布取证**） |
| 证据文件 | [evidence.json](./evidence.json)（原始回包／断言／指标，100% 脱敏）、[cleanup-evidence.json](./cleanup-evidence.json) |

> 本报告不含任何明文 Token、密码、Cookie 或 secret 文件内容。临时凭据只存在于隔离栈与 `/tmp`，跑后已撤销并清理；证据仅记录身份、标签、状态码与脱敏摘要。

## 结论

首跑（候选 `0974d46d`）在 13 个用例中通过 10 个（含 `mip local` 10 轮交替对照），仅失败于 `F-05`（`OSM-09`）、`F-04`（`OSM-08`）、`F-03`（`OSM-07`）与轻微 `F-02`（`OSM-06`）。修复提交 `1bfc9109` 针对四项发现落地后，本次在干净 worktree 重建镜像 `project-lucy:uat-req0264-1bfc9109`，于隔离 Docker lean 容器内定向复跑 **59/59 条实测断言全部通过**：

- **OSM-R0（9/9）**：镜像/容器镜像 ID 一致；`gitSha=1bfc9109…`、`gitDirty=false`、`bundledKtxVersion=0.16.0`；`/api/health.status=ok`、`ktxRuntime.ready=true`；`/api/livez=200`；writer 仅见 `gov_schema_manifest_apply`，reader 可见 `gov_source_semantic_get`，explorer 不见 gov 工具。
- **OSM-06 / F-02（10/10）**：`ops_confirm_digest_mismatch` 与 `ops_plan_expired` 的公共错误信封均透出 `persisted:false`、`runtimeAck:false`、`next_action:"re_preview"` 及 `nextSteps`/`next_steps`；零磁盘写入、`config_change_log` 零新增；`access_log` 两条拒绝均 `execution_status="not_executed"`。
- **OSM-07 / F-03（5/5）**：同键同参重放 `replayed:true` 且不重复写盘／审计；同 actor 同键异参 `ops_idempotency_conflict`；**Actor B 同键（同参与异参，均携带自己的有效 plan）均返回 `ops_idempotency_actor_mismatch`**（非 `ops_plan_actor_mismatch`、非 `ops_idempotency_conflict`），`persisted:false`、`runtimeAck:false`，零写入且 `uat_ops_writer2` 无操作行。
- **OSM-08 / F-04（4/4）**：`config_change_log` 恰 2 行（operation 级 + target 级），`source="mcp:gov_schema_manifest_apply"`、`actor_type="mcp_control_plane"`、`actor="uat_ops_writer"`、`delegated_from="uatowner0264"`、`write_status="committed"`，无 `schema_manifest_append_api` 重复行、无 `ui_admin`、无明文；`GET /api/admin/ops-steps?op=gov_schema_manifest_apply` 返回 3 条 `op="gov_schema_manifest_apply"` 历史（`write_config`／`catalog_reload`／`policy_commit`，均 `state=ended,result=ok`），原始 journal 6 行含每个步骤 `enter`/`leave`。
- **OSM-09 / F-05（15/15）**：新增 `_schema/altview.yaml` 定义 `uat_shortdup` 后，预演与锁内重演提交均在写盘前以 `code="source_ambiguous"`、`conflicting_schemas=["altview"]`、`persisted:false`、`runtimeAck:false` 拒绝；`dataforai.yaml` 内容根与镜像哈希前后不变、无 `uat_shortdup` 块；两次 `access_log` 均 `execution_status="not_executed"`；对照 Explorer `data_query_run` **10/10 成功（0% 错误率）**、0 次 `semantic_catalog_unavailable`、行集与独立 SQL 真值一致，`data_schema_get` 健康。
- **OSM-03 / OSM-04 核心复验（6/6 + 10/10）**：`gov_source_semantic_get` list/detail 结构、Manifest 与 overlay 分列、无 overlay 表 `overlay_yaml=null`、缺失目标 `ops_semantic_target_not_found` 正常；省略 `dry_run` 预演零写入；提交 6426ms 成功、`persisted:true`、`runtimeAck:true`、`operation_state="succeeded"`，既有 Manifest 内容逐字节保留、新表块追加到内容根与镜像、camelCase 列名与中文描述原样保留，detail 立即可复读。

首跑已通过的 `OSM-01`／`OSM-02`／`OSM-05`／`OSM-10`／`OSM-11`／`OSM-12` 不在本次定向 Day-0 复跑范围内，沿用首跑证据；本次仅复验受修复影响的核心路径。

## 用例结果（本次定向复跑）

| 用例 | 关联发现 | 判定 | 实测要点 |
| --- | --- | --- | --- |
| `OSM-R0` | 环境 | **PASS**（9/9） | 候选镜像 `83efcb46b7ec`／`gitDirty=false`／KTX `0.16.0`；`/api/health.status=ok`、`ktxRuntime.ready=true`、`/api/livez=200`；writer `tools/list` 含 `gov_schema_manifest_apply`，reader 含 `gov_source_semantic_get`，explorer 不含 gov 工具 |
| `OSM-03` | SC-03 核心 | **PASS**（6/6） | `list` 返回 3 表、`view=list/read_state=ok/truncated=false/limit=50`、字段齐全；`detail superstore_orders` 分列 `manifest_yaml`（4135B）与 `overlay_yaml`（1176B）、`has_overlay=true`，Manifest 不含 `grain:`；`superstore_people` 无 overlay 时 `overlay_yaml=null,has_overlay=false`；缺失目标 `ops_semantic_target_not_found`；detail 5 轮 p50 116ms / p95 165ms |
| `OSM-04` | SC-04 核心 | **PASS**（10/10） | 省略 `dry_run` 预演 210ms：`mode=preview`、`schema_name=dataforai`、`rel_path=semantic-layer/demo-mysql/_schema/dataforai.yaml`、`table=uat_rr_orders`、含 diff（696B）与 proposed_yaml（7547B）、camelCase+中文保留、零写入；提交 6426ms：`operation_state=succeeded`、`persisted:true`、`runtimeAck:true`、`validation.ok=true`、`warnings=[]`、`nextSteps=[enabled-tables, reindex]`；磁盘 Manifest 哈希 `0ec1ce02…`→`9e6d39ae…`，既有内容前缀逐字节一致、内容根与镜像一致；detail 立即复读 `orderId`/`customerName`、`has_overlay=false` |
| `OSM-06` | **F-02** | **PASS**（10/10） | 错误 `confirm_digest` → `ops_confirm_digest_mismatch`；回拨 `ops_plans.expires_at` 过期计划 → `ops_plan_expired`；两者公共信封均含 `persisted:false,runtimeAck:false,next_action="re_preview",nextSteps/next_steps`；零磁盘写入、`config_change_log` 零新增；`access_log` #486/#488 均 `outcome=error,execution_status=not_executed` |
| `OSM-07` | **F-03**（G-01 NOT RUN live） | **PASS**（5/5） | 同键同参重放 `replayed:true,operation_state=succeeded,persisted:true,runtimeAck:true`，Manifest 与 `config_change_log` 不递增；同 actor 异参 `ops_idempotency_conflict`（`reason=request_mismatch`）；**Actor B 同键同参 → `ops_idempotency_actor_mismatch`**；Actor B 先用自有有效 plan（`uat_rr_actor_b`）预演成功，再以 Actor A 幂等键提交**异参** → 仍 `ops_idempotency_actor_mismatch`；两次均 `persisted:false,runtimeAck:false`，零写入，`uat_ops_writer2` 操作行数 0。`G-01` 写后故障注入仍仅单测覆盖（未在实容器执行） |
| `OSM-08` | **F-04** | **PASS**（4/4） | `config_change_log` #149（operation 级）+ #150（target `demo-mysql:dataforai:uat_rr_orders`）：`source=mcp:gov_schema_manifest_apply`、`actor_type=mcp_control_plane`、`actor=uat_ops_writer`、`delegated_from=uatowner0264`、`change_type=semantic_table_append`、`write_status=committed`；`schema_manifest_append_api` 0 行、`ui_admin` 0 处、无凭据/明文；`/api/admin/ops-steps?op=gov_schema_manifest_apply` 200，history 3 条 `write_config`/`catalog_reload`/`policy_commit` 均 `state=ended,result=ok` 同一 `opId`；原始 journal 6 行含每步 `enter`/`leave` |
| `OSM-09` | **F-05** | **PASS**（15/15） | 先建 `_schema/altview.yaml` 定义 `uat_shortdup` 夹具：对 `dataforai.uat_shortdup` 预演 → `source_ambiguous`、`conflicting_schemas=["altview"]`、`persisted:false,runtimeAck:false`，零磁盘写入，`access_log` #498 `not_executed`；夹具前生成的 `dataforai.uat_shortdup` 计划在夹具加入后提交（锁内重演）同样 `source_ambiguous` + 同字段，零磁盘写入，`access_log` #499 `not_executed`；`config_change_log` 仅记失败尝试 #151/#152（`write_status=failed`，`ops_attempt_failed`／`ops_group_rolled_back`），无 committed 行；`dataforai.yaml` 无 `uat_shortdup`；Explorer `data_query_run` 10/10 成功、0 错误、0 `semantic_catalog_unavailable`、行集与独立 SQL 真值一致（p50 2554ms/p95 4077ms），`data_schema_get` 健康，基线以来 `access_log` 0 条 `semantic_catalog_unavailable` |
| 未复跑（沿用首跑） | — | — | `OSM-01`／`OSM-02`／`OSM-05`／`OSM-10`／`OSM-11`／`OSM-12` 首跑均 PASS |
| 合计 | — | **59/59 PASS** | 本次定向复跑 0 FAIL |

## 发现闭环与保留项

| ID | 首跑状态 | 本次复跑 | 事实／处置 |
| --- | --- | --- | --- |
| `F-05` | 阻断（OSM-09） | **已闭环** | 同连接跨 Schema 短表名冲突现在预演与锁内重演均写前以 `source_ambiguous` 拒绝，`conflicting_schemas=["altview"]`，`persisted:false,runtimeAck:false`，零磁盘写入、`access_log=not_executed`；实例未被污染，Explorer 10/10 正常 |
| `F-04` | 高（OSM-08） | **已闭环** | `/admin/ops-steps` 记录 `op=gov_schema_manifest_apply` 的 `write_config`／`catalog_reload`／`policy_commit`（enter/leave），`config_change_log` 仍单源归因、无重复 API 行 |
| `F-03` | 中（OSM-07） | **已闭环** | 不同 actor 同幂等键（同参与异参）均返回 `ops_idempotency_actor_mismatch`，不再误报 `ops_plan_actor_mismatch` 或 `ops_idempotency_conflict` |
| `F-02` | 中（OSM-06） | **已闭环** | `ops_confirm_digest_mismatch` 与 `ops_plan_expired` 公共信封统一透出 `persisted:false,runtimeAck:false,next_action=re_preview,nextSteps/next_steps` |
| `G-01` | 缺口（NOT RUN live） | **仍 NOT RUN live（保留 Finding）** | 写后管线 `reloadCatalog`／`validateSource`／`applySharedSemanticLegality` 故障注入与 Split Runtime `pending_activation` 仍仅由单测 `webServer/ops/__tests__/ops-schema-manifest-apply.test.ts` 覆盖；lean 镜像无生产安全注入开关，按 CONVENTIONS 如实登记，不冒充 PASS |
| `F-01` | 低（OSM-01/02） | **保留说明（本次未重测）** | 首跑记录：ghost/wildcard 直调公共 `reason=ops_not_granted`（非 §2.3.1 `ops_grant_unmatched`），且公共 MCP 信封归一去 `:<tool>` 后缀（完整码保留在 `access_log.error_detail`）。本次修复未改该分类，未在本定向复跑重复验证；仍为低级别合同文字说明 |

## MIP local

首跑已完成 10 轮交替对照（候选 `0974d46d` vs 改前基线 `c902d0d1`，同一 `demo_agent`／`demo_readonly` 黄金查询，错误率 0%，p50 +18.34%、p95 +12.03%，均 ≤20% 红线）：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
| --- | --- | --- | --- |
| MCP 计时 | 控制 Explorer 合法查询 10 轮交替 p50 | 10066 ms | 11912 ms |
| MCP 计时 | 控制 Explorer 合法查询 10 轮交替 p95 | 16788 ms | 18808 ms |
| MCP 计时 | `gov_source_semantic_get` detail 10 轮 p50 | N/A（基线无此新工具） | 203 ms |
| MCP 计时 | `gov_source_semantic_get` detail 10 轮 p95 | N/A（基线无此新工具） | 1243 ms |

本次定向 Day-0 复跑未重建改前基线镜像、未重跑 10 轮交替对照；候选侧单臂实测：对照 Explorer 黄金查询 10/10 成功（0% 错误率、0 `semantic_catalog_unavailable`），10 轮 p50 2554ms / p95 4077ms，行集与独立 SQL 真值一致；`gov_source_semantic_get` detail 5 轮 p50 116ms / p95 165ms。因 `1bfc9109` 仅改动控制面 ops 与 proxy 拒绝码集合，不触及问询热路径，本次以首跑对照 + 候选侧核心回归作为 Day-0 依据；严格同候选全量 MIP 对照未在本次范围重跑（列入范围说明，不冒充已测）。

## 清理与恢复（已验证）

- **临时凭据失效**：四个临时 Agent 的 Token 在 Agent DELETE（均 HTTP 200）后已从配置移除；恢复模板后 `access.yaml` 无任何 `uat_req0264`/`uat_ops_` 临时 ID；四个临时 Token 在栈关闭前经 `POST /mcp initialize` 实测**全部 HTTP 401**。注：`DELETE /api/admin/agents/:id/tokens/:label` 直接调用因请求未带 JSON 体返回 400 `FST_ERR_CTP_EMPTY_JSON_BODY`，随后通过 Agent DELETE 200 完成凭据移除并以 401 实测验证失效。
- **临时身份／授权恢复**：2 个临时 Role DELETE 均 200；4 个临时 Agent DELETE 均 200；Owner 会话 `POST /api/auth/logout` 200；`access.yaml` 按模板覆盖恢复（`accessHasTempIds=[]`，角色仅 `demo_readonly/lucy_ops_reader/lucy_config/lucy_admin`，Agent 仅 `demo_agent/demo_ops/demo_config`）；`ktx.yaml` 与模板哈希一致（`9978dcc5…`），仅 `demo-mysql` 连接；`admins.yaml` 已删除。
- **业务文件恢复**：`config/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与镜像恢复为模板（哈希 `0ec1ce02…`，表仅 `superstore_orders/superstore_people/superstore_returns`）；`altview.yaml` 夹具从内容根与镜像删除；内容根与镜像 `diff -rq` 一致（退出码 0）；清空 `.ktx-ui/table-yaml-history`。
- **隔离栈认证状态恢复**：删除临时 owner 行／会话／限流桶，`bootstrap_state` 置回 `open`（保留 append-only `security_events` 账本），临时 Role 无 tombstone 残留。
- **容器/卷清理**：`docker compose -p lucy-uat-req0264 -f deploy/compose/docker-compose.demo.yml ... down`（**未** `-v`）；清理后 `docker ps -a --filter name=lucy-uat-req0264` 计数 0、`docker network ls --filter name=lucy-uat-req0264` 计数 0；named volume `lucy-uat-req0264_lucy-demo-data` 保留；候选镜像 `project-lucy:uat-req0264-1bfc9109` 保留。
- **临时文件**：宿主 `/tmp/req0264-rerun`（含临时凭据文件与 state）在证据落盘后删除；仓库内仅新增本报告与脱敏证据 JSON；未执行 `git commit` / `git push`。

## 未覆盖 / 限制

- `G-01` 写后故障注入与 Split Runtime `pending_activation`：实容器 NOT RUN（仅单测覆盖）。
- 本次为定向 Day-0 复跑：`OSM-01`／`OSM-02`／`OSM-05`／`OSM-10`／`OSM-11`／`OSM-12` 与 10 轮交替 `mip local` 沿用 2026-12-25 首跑证据，未在本次重新执行。
- `F-01` 低级别名后缀说明维持首跑结论，本次未重测。
- 复用卷此前被首跑清理留下 `admins.yaml` 缺失但 `bootstrap_state=consumed` 的不一致状态；本次仅重置隔离栈 `security.sqlite` 认证引导行以完成新 owner 引导（不涉及业务数据与审计证据），已在 `evidence.json.meta.stack.bootstrapNote` 记录。
- 未跑 `scale`／`target-3m`／`target-10k` 档与 WebUI 浏览器面（本条纯 MCP 控制面无页面选择器，不适用浏览器证据表）。

## 证据索引

- [evidence.json](./evidence.json) — `meta`、`setup`、逐用例 `checks`/`evidence`（全部 59 条断言与脱敏回包）。
- [cleanup-evidence.json](./cleanup-evidence.json) — Token 失效验证、Agent/Role 删除、配置恢复哈希、认证状态恢复、`docker compose down` 与零残留容器/网络核验。
