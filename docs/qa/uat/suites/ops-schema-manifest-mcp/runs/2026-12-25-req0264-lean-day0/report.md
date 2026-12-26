# REQ-0264 — Schema Manifest 追加与单表语义只读 MCP — 隔离 Docker lean Day-0 UAT 跑次（2026-12-25）

| 元数据 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP` |
| 需求 | `REQ-0264`（`feat/req0264-schema-manifest-mcp` @ `0974d46d3fcd0d33a7b0aaaf4c5c14c1d8691236`） |
| 档位 | `lean`，隔离 Compose 项目 `lucy-uat-req0264`，独立 named volume `lucy-uat-req0264_lucy-demo-data`（新建，未复用他栈卷） |
| 端口映射 | WebUI `55264→5174`；MCP Proxy `57964→7879`；demo MySQL `53364→3306` |
| 候选镜像 | `project-lucy:uat-req0264-0974d46d` / `sha256:ce17272b3fab29770f6fd2f1f7bb2248e907e59e36dfe69aa8c83150374700b9`，`gitDirty=false` |
| 改前基线镜像 | `project-lucy:uat-req0264-baseline-c902d0d1` / `sha256:b917b5771190744a1f1ea59a234015a963e955245e9b429e6c238c3ee5c45e6b`（父提交 `c902d0d11dd0130c485fbe3314e565f91839d3bb`，`gitDirty=false`；独立栈 `lucy-uat-req0264-baseline`，Web `55265` / MCP `57965` / MySQL `53365`） |
| 运行时 | `/api/version`: `lucyVersion=0.44.2`、`gitSha=0974d46d…`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 报告日期 | 2026-12-25 |
| 总体判定 | **FAIL**（核心读/写/授权/幂等/回归通过；但 OSM-09 短名冲突未按既有 `source_ambiguous` 拒绝并污染实例，且 OSM-07/08 存在契约偏差与未实跑项） |
| 证据文件 | [evidence.json](./evidence.json)（原始回包/断言/指标，100% 脱敏）、[cleanup-evidence.json](./cleanup-evidence.json) |

> 本报告不含任何明文 Token、密码、Cookie 或 secret 文件内容。临时凭据只存在于隔离栈与 `/tmp`，跑后已撤销并清理；证据仅记录身份、标签、状态码与脱敏摘要。

## 结论

按 `fixtures.md` 要求从干净 worktree 构建候选镜像，并以同环境独立构建改前基线镜像做了 10 轮交替对照。真实容器跑通：
- 纯 MCP 四视图 `gov_source_semantic_get`（list/detail/history/diff）、256 KiB 截断、candidate 64 KiB 限制、overlay 5 版保留、零客户库查询（MySQL `general_log` 无非 root Query）；
- `gov_schema_manifest_apply` 省略 `dry_run` 默认预演、单表 create-only 提交（无嵌套锁死锁）、磁盘新表落盘、既有表节点逐字节不变、`columns` camelCase/中文描述保留、`gov_source_semantic_apply`／`lucy_ops_source_import` 追加后更新；
- P1-90 全错误面、`access_log` 对写前拒绝记 `not_executed`、`EXISTING_STANDALONE_SHADOW` 非阻断告警；
- 同键同参重放 `replayed:true`、同键异参冲突、进程重启后重放、并发写者、before-image CAS、工具级/连接级撤权拒绝零写入；
- `config_change_log` 单一来源 `mcp:gov_schema_manifest_apply` + `actorType=mcp_control_plane`，无重复 `schema_manifest_append_api` 行；
- 控制 Explorer 合法问数 10/10 成交（0% 错误率）、行集与独立 SQL 真值一致、新表未被隐式启用/扩权；
- 写权转换（首次获写吊销旧 Token、已有写权扩权、失权重授、Operator 自签写权拒绝）与既有 REST / `lucy_ops_source_import` 回归；
- 候选镜像与改前基线镜像均 `gitDirty=false`；`lint:codename-freeze`、`lint:terminology` 通过；全部临时凭据撤销、配置还原、`docker compose down` 保卷、零无主容器。

但按 `cases.md` 判定规则不得登记 PASS：
1. **OSM-09 阻塞缺陷 F-05**：同名短表跨两个 Schema 追加时，未按既有 `source_ambiguous` 拒绝；提交先落盘后 `applySharedSemanticLegality ok=false` 返回 `recovery_required / persisted=true / runtimeAck=false`，且磁盘残留冲突定义导致 `source_map_compile_failed:duplicate_source_name:demo-mysql:uat_shortdup`，后续角色保存与工具调用被拒绝、Explorer 查询返回 `semantic_catalog_unavailable`，直到人工移除夹具才恢复。
2. **OSM-08 缺口 F-04**：`/admin/ops-steps` 对该提交无记录（50 条历史均为 `diagnostic_collect`，`govMatchCount=0`），与 Spec §2.1「同步写入 config_change_log 与 /admin/ops-steps」不符；`config_change_log` 侧单一来源归因通过。
3. **OSM-07 F-03 / G-01**：不同 actor 同键查到的是 `ops_plan_actor_mismatch`（非期望 `ops_idempotency_actor_mismatch`，因为 `runOpsCommit` 先用持久 plan 做 actor 检查）；写后管线 `reloadCatalog`/`validateSource`/`applySharedSemanticLegality` 故障注入在 lean 镜像无安全生产注入开关，**仅由单测覆盖，未在实容器执行（G-01 NOT RUN live）**。

## 用例结果

| 用例 | SC | 判定 | 实测要点 |
| --- | --- | --- | --- |
| `OSM-R0` | 环境 | **PASS** | 镜像与容器镜像 ID 一致；`gitSha=0974d46d…`、`gitDirty=false`、KTX `0.16.0`；`/api/health.status=ok`、`ktxRuntime.ready=true`、`/api/livez=200`；四类身份 + 负控身份 `tools/list` 原文/原始 Schema 已落盘；REQ-0252 已合入，同时记录 `X-MCP-Tool-Profile: legacy`（writer legacy: `lucy_ops_source_import`,`gov_schema_manifest_apply`；reader legacy: `gov_source_semantic_get`）；夹具冻结 |
| `OSM-01` | SC-01 | **PASS WITH FINDING (F-01)** | writer 仅见 `gov_schema_manifest_apply`（+既有 source import canonical 名）；reader 仅见 `gov_source_semantic_get`；probe-only、`lucy_admin`、`wildcard ["*"]`、`ghost`（指向未配置连接）均不列出 gov 工具；`uat-alt`（已配置、0 启用表）可见 reader 工具且 `list` 可读；probe/nogrant/explorer 直调 ACL 拒绝；`access_log` 保留完整 `ops_not_granted:<tool>` 且 `execution_status=not_executed`；跨连接拒绝 `ops_grant_unmatched` 且零表名/字段名泄露；零业务文件写入。F-01：ghost/wildcard 直调公共信封为 `reason=ops_not_granted`，非 §2.3.1 的 `ops_grant_unmatched`；且公共 MCP 信封会截去 `:<tool>` 后缀（完整码在 `access_log.error_detail`） |
| `OSM-02` | SC-02 | **PASS** | reader list/detail 正常；reader 调写工具拒绝（公共 `reason=ops_not_granted`，access_log 完整 `ops_not_granted:gov_schema_manifest_apply`）；writer 跨连接 A→B 与 alt_reader/stitch 跨连接/跨 grant 拼接均 `ops_grant_unmatched`；`instance_scope=read_only` + 写工具角色创建被 400 `INVALID_ROLE` 拒绝；`config_change_log` 0 行增长、业务树哈希一致 |
| `OSM-03` | SC-03 | **PASS** | list 默认 `view=list, limit=50`，字段齐全（`table/schema/manifest_path/has_overlay/overlay_version_count/updated_at`），分页 cursor/truncated 正确；非法 limit/view/跨连接 cursor → `ops_invalid_pagination`/`ops_invalid_view`；detail 独立 `manifest_yaml`（无 grain）与原始 `overlay_yaml`（与磁盘逐字节一致），无 overlay 表 `overlay_yaml=null, has_overlay=false`；1/2/3 段物理名 `seg_one`/`dataforai.seg_two`/`wh.dataforai.seg_three` 均复读成功；>256 KiB overlay 返回 `truncated=true` 且结构保留；history 6 版保留 5、元数据无 `actor`；diff 两版本与 `candidate_yaml` 均返回 `unified_diff`（`---/+++/@@`）+`changed`+`truncated`，只读不落盘；>64 KiB candidate → `ops_candidate_too_large`；不存在 → `ops_semantic_target_not_found`；MySQL `general_log` 期间无非 root Query（零客户库连接）；10 轮 detail p50 54ms / p95 72ms，0 错误 |
| `OSM-04` | SC-04 | **PASS** | 省略 `dry_run` 与显式 `dry_run:true` 均预演（`schema_name` 归一化为 `dataforai`、`rel_path`/`table`/diff/`proposed_yaml`/`warnings[]`/`plan_id`/`confirm_digest`/before-image），业务树哈希不变；commit 12817ms 成功无锁死锁，`persisted:true`/`runtimeAck:true`/`operation_state=succeeded`，`nextSteps` 含 enabled-tables 与 reindex；磁盘 `_schema/dataforai.yaml`（内容根 + 镜像）新增 `uat_orders`，既有表块逐字节不变，camelCase 列名与中文描述原样保留；detail 立即复读；`lucy_ops_source_import`（canonical 名 `gov_source_semantic_apply`）更新出 overlay 且 detail 复读 `order_count`/`latest_version_id`；`tables[]` 批量入参 → `INVALID_SCHEMA_APPEND_BODY` |
| `OSM-05` | SC-05 | **PASS** | 逐项触发并核对 `INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`（大小写文件对）、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`（含空节点）、`YAML_PARSE_ERROR`、`SOURCE_NOT_FOUND`；`nextSteps` 正确（已存在表指向 import、派生列指向 overlay）；`EXISTING_STANDALONE_SHADOW` 在预演与提交回执均出现且不阻断（`succeeded`、`persisted:true`）；写前拒绝业务哈希不变、`config_change_log` 0 行；`access_log` 10 条匹配拒绝全为 `not_executed` |
| `OSM-06` | SC-06 | **PASS WITH FINDING (F-02)** | 过期/错误 `confirm_digest` → `ops_confirm_digest_mismatch`（`TABLE_ALREADY_EXISTS`/CAS 分支 detail 含 `persisted:false,runtimeAck:false,next_action=re_preview`）；计划过期 → `ops_plan_expired`；并发同名写者 → `TABLE_ALREADY_EXISTS` 且 REST 新表内容未被覆盖；同 Manifest 其他节点变更 → `ops_confirm_digest_mismatch` 重新预演指引、其他并发表保留；工具级撤权 → 公共 `ops_not_granted`/access_log `ops_not_granted:gov_schema_manifest_apply`；连接级撤权 → `ops_grant_unmatched`；全部零写入、角色已恢复。F-02：`ops_confirm_digest_mismatch`/`ops_plan_expired` 的 C1 计划级拒绝公共信封仅 `{code,feedback}`，缺 `persisted:false,runtimeAck:false` 字段 |
| `OSM-07` | SC-07 | **FAIL（F-03；G-01 NOT RUN live）** | 同键同参重放返回 `replayed:true`/`operation_state=succeeded`/`persisted:true`/`runtimeAck:true`，磁盘与 `config_change_log` 不递增；同键异参 → `ops_idempotency_conflict`；进程重启（53.8s 恢复到 KTX ready）后同键重放仍 `replayed:true` 且磁盘新表保留。F-03：不同 actor 同键返回 `ops_plan_actor_mismatch`（非 `ops_idempotency_actor_mismatch`）。G-01：写前 `persisted:false/runtimeAck:false` 仅在 executeGroup 分支可观测；`reloadCatalog`/`validateSource`/`applySharedSemanticLegality` 写后故障注入**未在实容器执行（lean 镜像无测试注入开关，仅单测覆盖）** |
| `OSM-08` | SC-08 | **FAIL（F-04）** | `config_change_log` 对 `uat_orders` 恰 2 行（operation 级 + target 级），`source=mcp:gov_schema_manifest_apply`、`actor_type=mcp_control_plane`、`actor=uat_ops_writer`、`delegated_from=uatowner0264`、`change_type=semantic_table_append`、`write_status=committed`，无 `schema_manifest_append_api` 重复行；REST 缺省来源仍 `schema_manifest_append_api`（`seg_one`、`uat_rest_after_mcp`）；审计无凭据/明文、无 `ui_admin` 伪装。F-04：`/admin/ops-steps` 返回 200，但 50 条历史全部 `op=diagnostic_collect`，`govMatchCount=0`，未记录该提交 |
| `OSM-09` | SC-09 | **FAIL（F-05）** | 对照 Explorer 合法查询 10/10 成交，0% 错误率；行集与独立 SQL 真值一致（Central South/East/Northeast/Southwest）；新表未被隐式加入 `enabled_tables`/catalog；Explorer `tools/list` 前后一致。F-05：短名冲突（`altview.uat_shortdup` + `dataforai.uat_shortdup`）预演通过，提交先写盘后 `applySharedSemanticLegality ok=false` → `recovery_required / persisted=true / runtimeAck=false`；冲突定义留在磁盘后全局 `source_map_compile_failed:duplicate_source_name:demo-mysql:uat_shortdup`，Explorer 查询返回 `semantic_catalog_unavailable`（未出现 `source_ambiguous`），且后续角色保存失败；人工移除夹具后实例恢复 |
| `OSM-10` | SC-10 | **PASS（new-tool baseline N/A note）** | 静态登记：`CONTROL_PLANE_TOOLS`、`WAVE_A_OPS_WRITE_TOOL_NAMES`、`KNOWN_TOOLS`、`TOOL_REGISTRY` 均含两工具（`legacyAliases:[]`）；首次获写前 PATCH 角色 409 `FIRST_GRANT_TOKENS_NOT_REVOKED`，吊销旧 Token 后 PATCH 200 并由 owner 重签，新 Token 可预演写；已有写权扩权（加 source import）200 且不重复吊销，新 Token 可调新写面；失权重授复用同一谓词（409→吊销→200）；Operator 管理员自签写权 Token/建/改 ops 角色均 403 `OWNER_REQUIRED`；`mip local` 10 轮交替对照与 `gov_source_semantic_get` 10 轮见下表。Note：`gov_source_semantic_get` 为新增工具，改前基线不存在，基线耗时 N/A |
| `OSM-11` | SC-11 | **PASS** | REST `POST /api/schema-manifests/:conn/:schema/tables` 缺省 dryRun 预览返回既有 `files/proposedYaml/diff/noChanges/warnings` 且零写；commit 返回 `written/writtenFiles/validation/changedFiles/nextSteps/warnings`；REST 审计来源 `schema_manifest_append_api`；MCP 与 REST 交替写 `uat_rest_after_mcp`/`uat_mcp_after_rest` 不互相覆盖，审计来源各归其位；`lucy_ops_source_import`（canonical 与 legacy alias）可更新既有 `superstore_people` overlay 且不改其 Manifest 块 |
| `OSM-12` | SC-12 | **PASS** | 工具名/入参全 `snake_case`（apply: `connection_id,schema_name,table,yaml,dry_run,plan_id,confirm_digest,idempotency_key`；get: `connection_id,view,schema_name,table_name,version_id,compare_version_id,candidate_yaml,limit,cursor`）；canonical `tools/list` 无新增 `lucy_ops_*`；`columns` 负载（`orderId`/`customerName` + 中文描述）落在 Manifest 中逐字保留；`lint:codename-freeze` pass、`lint:terminology` pass（1509 文件）；Spec 使用 `lucy_ops_probe_reader` / `template_ops_observer`（4 处） |

## MIP local（10 轮交替对照）

两边均使用同一 `demo_agent` 身份角色（`demo_readonly`）的纯 MCP `data_query_run` 黄金查询，前置各 1 次不计时暖机，10 轮顺序交替（C→B / B→C），同一查询参数：

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
| --- | --- | --- | --- |
| MCP 计时 | 控制 Explorer 合法查询 10 轮交替 p50 | 10066 ms | 11912 ms |
| MCP 计时 | 控制 Explorer 合法查询 10 轮交替 p95 | 16788 ms | 18808 ms |
| MCP 计时 | `gov_source_semantic_get` detail 10 轮 p50 | N/A（基线无此新工具） | 203 ms |
| MCP 计时 | `gov_source_semantic_get` detail 10 轮 p95 | N/A（基线无此新工具） | 1243 ms |

- 对照：`calls=10, errors=0, errorRate=0%`；候选：`calls=10, errors=0, errorRate=0%`；两侧均返回相同 4 行并与独立 SQL 真值一致。
- 退化红线：基线 p50/p95 均 ≥500ms，按比例判定；p50 增量 +1846ms（**+18.34%**）、p95 增量 +2020ms（**+12.03%**），均 ≤20%，**未超线**。
- `gov_source_semantic_get` 为 REQ-0264 新增工具，基线 `tools/list` 无 gov 工具（`hasGovTools=false`），无改前等价基线；仅记录候选绝对耗时（样本 1243/461/265/241/270/203/196/160/182/124 ms，p50 203ms / p95 1243ms，0 错误）。
- 原始样本、交替顺序与逐轮结果见 `evidence.json` `OSM-10.evidence.mipLocal`。

## 发现与缺口（不得略去）

| ID | 级别 | 关联用例 | 事实（实测） | 影响／处置建议 |
| --- | --- | --- | --- | --- |
| `F-05` | **阻断** | OSM-09 / SC-09 | 跨 Schema 同名短表追加：预演通过；提交写盘后 `applySharedSemanticLegality ok=false`，返回 `recovery_required, persisted:true, runtimeAck:false`；磁盘残留冲突定义导致 `source_map_compile_failed:duplicate_source_name:demo-mysql:uat_shortdup`，Explorer `data_schema_get` 返回 `semantic_catalog_unavailable`，后续角色 PATCH/工具调用被拒；移除夹具后恢复 | 未按既有 `source_ambiguous` 拒绝且未回滚/隔离，污染全实例策略编译；建议在 `planSchemaManifestAppend`/锁内预检跨 Schema 短名冲突，并在写后合法性失败时回滚或原子隔离 `effectPhase`；补实容器回归 |
| `F-04` | 高 | OSM-08 / SC-08 | `/admin/ops-steps` 50 条历史均为 `diagnostic_collect`，无 `gov_schema_manifest_apply` 记录；`config_change_log` 归因正确 | Spec §2.1 声称同步写入 `/admin/ops-steps` 未实现/未观测；需补 ops-step 记账或澄清合同 |
| `F-03` | 中 | OSM-07 / SC-07 | 不同 actor 同键返回 `ops_plan_actor_mismatch`，未返回 `ops_idempotency_actor_mismatch` | `runOpsCommit` C1 在用 `opRec.plan` 后先做 plan actor 校验，导致 idempotency actor 分支不可达；需调整检查顺序或更新合同期望 |
| `F-02` | 中 | OSM-06 / SC-06 | `ops_confirm_digest_mismatch`（C1 计划级）与 `ops_plan_expired` 公共错误信封仅 `{code,feedback}`，缺 `persisted:false,runtimeAck:false`、重新预演字段；executeGroup 分支（CAS/TABLE_ALREADY_EXISTS）含完整双阶段字段 | 写前计划级拒绝未统一透出双阶段字段；补信封或更新测试断言 |
| `F-01` / `F-01b` | 低 | OSM-01 / OSM-02 | ghost/wildcard（grant 连接均非已配置）直调在 proxy ACL 返回公共 `reason=ops_not_granted`，非 §2.3.1 的 `ops_grant_unmatched`；MCP 公共失败信封将 `ops_not_granted:<tool>` 归一为 `ops_not_granted`（完整码保留在 `access_log.error_detail`） | 错误码分类与合同文字不一致；如需纯 MCP 消费方区分工具级拒绝，需保留后缀或补充结构化 code |
| `G-01` | 缺口（NOT RUN live） | OSM-07 / SC-07 | 写后管线 `reloadCatalog` / `validateSource` / `applySharedSemanticLegality` 故障注入与 Split Runtime `pending_activation` 未在实容器执行（lean 镜像无测试专用注入开关；仅有单测 `webServer/ops/__tests__/ops-schema-manifest-apply.test.ts`） | 按 CONVENTIONS 如实记 NOT RUN/GAP，不冒充 PASS；如需上线取证需补可控注入替身或专项镜像 |
| `Note-1` | 说明 | OSM-10 / MIP | 两侧 Explorer 查询绝对耗时均约 10–19s（本机双栈负载下）；`gov_source_semantic_get` 为新增工具无改前基线 | 比例增量在红线内；绝对耗时偏高建议后续专项 MIP 复核 |

## 清理与恢复（已验证）

- **临时凭据撤销**：通过 Admin API 撤销 10 个临时 Agent 的 MCP Token，全部 HTTP 200（时间 2026-12-25T12:04:25Z–12:04:32Z）；`uat_ops_convert` 轮换 Token 已在 OSM-10 过程中撤销；Operator 管理员已 DELETE 200。
- **临时身份/配置恢复**：11 个临时 Agent DELETE 均 200；9 个临时 Role DELETE 返回 200（但 API 后 `access.yaml` 仍含角色 ID，遂按 pristine 模板覆盖恢复，恢复后 `accessHasTempIds=[]`）；恢复 `semantic-layer/` 为基线模板（`dataforai.yaml` 仅 `superstore_orders/superstore_people/superstore_returns`，清除 overlay/夹具/huge/standalone/seg/冲突表），清除 `.ktx-ui/table-yaml-history`；`ktx.yaml` 恢复模板（`uat-alt` 已移除，`ktxHasUatAlt=false`）；删除 `uat-alt-password` secret；删除 `admins.yaml`（`adminsFileExists=no`）。
- **容器/卷清理**：基线栈 `docker compose -p lucy-uat-req0264-baseline ... down -v`（临时基线卷已删）；候选栈 `docker compose -p lucy-uat-req0264 -f deploy/compose/docker-compose.demo.yml down`（**保留** named volume `lucy-uat-req0264_lucy-demo-data`）。
- **清理验证**：`docker ps -a --filter name=lucy-uat-req0264` 为空（零无主/残留容器）；`docker network ls --filter name=lucy-uat-req0264` 为空；`docker volume ls --filter name=lucy-uat-req0264` 仅剩候选卷 `lucy-uat-req0264_lucy-demo-data`。
- **临时文件**：宿主 `/tmp/req0264-uat*`、基线构建源码目录与临时凭据文件在证据落盘后删除；仓库内仅新增本报告与脱敏证据文件；未执行 `git commit` / `git push`。

## 未覆盖 / 限制

- 写后故障注入与 Split Runtime 激活路径：仅单测覆盖，实容器 NOT RUN（G-01）。
- `source_ambiguous` 字面拒绝未在实容器观测到（实际为 F-05 的 `recovery_required` + 策略编译污染）。
- `/admin/ops-steps` 未记录该工具提交（F-04）。
- 未跑长周期/规模档（`scale`/`target-3m`/`target-10k`）与 WebUI 浏览器面（本条纯 MCP 控制面无页面选择器，不适用浏览器证据表）。
- 详细逐项断言、原始回包（脱敏）、访问日志与清理记录见 [evidence.json](./evidence.json) 与 [cleanup-evidence.json](./cleanup-evidence.json)。
