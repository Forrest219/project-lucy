# UAT-SUITE-QUERY-BIND-BLAST — 2026-11-29 PASS

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-QUERY-BIND-BLAST 复跑跑次（2026-11-29 kscc） |
| 文档类型 | Test Report（UAT 跑次记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29 |
| 撰写人 | kscc（UAT-Lean-A） |

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-QUERY-BIND-BLAST`（REQ-0126） |
| 日期 | 2026-11-29（Asia/Shanghai） |
| 执行 | kscc agent（UAT-Lean-A）；脚本臂（MCP＋管理 API）＋playwright 真实前台浏览器臂 |
| 环境 | 本机 Docker demo lean；容器 `compose-lucy-1`；WebUI `:55176`；MCP `:57881` |
| gitSha（health） | `ec66aa769f74fa07ada9a8e6fb83fee802b0a8dc`（dirty；health `gitDirty=true`） |
| 跑次性质 | 已收口 S5 套件**复跑**（回归确认）；≠ 新增功能合同收口；≠ 可上线 |
| 判定 | **PASS**（R0／QB-01～09 全绿） |
| 证据 | [inbox/20261129-qb-evidence.json](../../../../../inbox/20261129-qb-evidence.json)（无 Bearer）· 截图 [inbox/20261129-qb07-screenshots/](../../../../../inbox/20261129-qb07-screenshots/) |

## 用例结果

| ID | 结果 | 说明 |
|---|---|---|
| UAT-R0 | **PASS** | `/api/health` `ok`／`ktx=ready`／`gitSha=ec66aa769f74…`；MCP `initialize`＋`lucy_catalog` 可见 `demo-mysql`；三好表（orders／returns／people）各一次真实 `lucy_query` 成交（total_sales=1459476.0953；returns 行计 1830；people 行计 14） |
| UAT-QB-01 | **PASS** | `CREATE uat_qb_new_table`（无 Manifest）：三好表 query 全成功；新表 `lucy_catalog` 不可见；`lucy_query`／`lucy_read_source` 均拒绝且文案可归因（`table_forbidden:uat_qb_new_table`＋可用来源清单）；`DROP TABLE` 还原 |
| UAT-QB-02 | **PASS** | `ALTER superstore_orders ADD COLUMN uat_qb_extra`（未进 Manifest）：`total_sales` 仍成交且数值与加列前一致（1459476.0953 前后相等）；`DROP COLUMN` 还原 |
| UAT-QB-03 | **PASS** | 牺牲表 `uat_qb_sac`（Schema Manifest append＋enable＋reindex）：alive 时 `lucy_query` 成交（rows 30.75＝10.50＋20.25）；物理 `DROP TABLE` 后同查询失败且文案可归因（`Table 'dataforai.uat_qb_sac' doesn't exist`）；`validate` 出 **`QUERY_BIND_TABLE_MISSING`**（附 `QUERY_BIND_REF_UNKNOWN`，度量名未声明形态）；三好表全部成功，无整连接／整 Schema 连坐 |
| UAT-QB-04 | **PASS** | 牺牲表 `uat_qb_col_src`（overlay measure `gone_total`＝sum(gone_col)，发布成交）：alive 时查询成交；`ALTER ... DROP COLUMN gone_col` 后同查询失败（`Unknown column 'uat_qb_col_src.gone_col' in 'field list'`）；同表**未引用坏列的合法路径**（sum(id)＝3）仍成交；`validate` 出 **`QUERY_BIND_COLUMN_MISSING: gone_col`**；三好表成功 |
| UAT-QB-05 | **PASS** | 无 join 主路径 `superstore_orders.total_sales` 成交；`dimensions` 指向不存在 `uat_qb_missing_join_target.id` 的查询失败且披露依赖对象（`table_forbidden:uat_qb_missing_join_target`＋可用来源清单）；returns／people 兄弟查询成交（仅该次失败，无全局不可用） |
| UAT-QB-06 | **PASS** | 并发 4 workers（同 token 多 flight，共享 1 个 MCP session；跑次记录测量方式＝client 内并发 worker）；`inFlightPeak=4`、`elapsed≈32.7s`、好表成交 **59**（≥40）、失败 **0**（无瞬时重试）；并行坏表骚扰 10/10 全失败；好表 P50≈2.2s／max≈3.4s。三者（在飞／时长／成交数）同时满足，非串行刷数 |
| UAT-QB-07 | **PASS** | **真实前台浏览器**（playwright chromium headed，1920×1080）：API 预置含 query-bind 风险 validationId（`val_20261129_153041_521_ec992698`，risks=2）→ 前台登录 → 深链 `/publish/workbench?validationId=…` → 「确认并发布」→ **409 门禁**：`workbench-snapshot-publish-blocked` 可见＋Query-bind 风险分区渲染（risk items=2）＋`acknowledgeQueryBindRisk` 勾选可见；勾选三项（query-bind＋shadow＋overwrite）后再次发布成交（toast「发布已受理 rel_20261129_153050_412_1a117323」）。release 复核：`status=published`、`queryBindAcknowledged=true`、`trigger=webui_publish`。**计时分列**：API 409 门禁响应 22ms（服务端）；前台首次点击→409 面板可见、勾选→二次发布→成功 toast ≈2.82s（前端壁钟，含网络＋发布受理）。风险分区文案为「不表示已验证可查」口径，无「已验证可查」措辞。截图见 `inbox/20261129-qb07-screenshots/`（4 张＋登录前后） |
| UAT-QB-08 | **PASS** | 确认链 API 全真：`validate`（含 REF_UNKNOWN）→ `valid=true`＋`queryBindRisks`（n=1）＋validationId；同 id publish **无确认** → `409 OVERLAY_MANIFEST_CONFLICT`（组合码），`pendingConfirmations` 含 `confirmOverwrite`／`allowManifestShadow`／`acknowledgeQueryBindRisk`，`data.queryBindRisks` 非空，snapshot 仍可复用（带齐确认后成交）；带齐确认重试 → 成交（release `rel_20261129_151247_040_a2b31e12`，`queryBindAcknowledged=true`，published）。PUT／import 旁路：import（未确认）→ `409 QUERY_BIND_ACK_REQUIRED`＋pending 含 `acknowledgeQueryBindRisk`；PUT（description-only patch）→ 200 属预期（该 patch 不改 overlay、无 query-bind 风险面）；PUT 带 measures patch（触碰 overlay）未确认 → `409 QUERY_BIND_ACK_REQUIRED` |
| UAT-QB-09 | **PASS** | batch 摘要可见风险：`scopes` → `check` → `operations/:id` 完成，摘要含 **`queryBindRisks`**（n=1，`QUERY_BIND_REF_UNKNOWN`／uat_qb_ref_src）；batch／计划路径 publish 带 `planDigest` 语义确认布尔后直接受理（200，无 query-bind 单独 409；OQ-1） |

## 与 2026-11-28 跑次差异

- wave12 曾 BLOCKED 的 QB-02～05（DDL 夹具）本轮全部实跑通过；wave12 的 QB-07／08／09／01／06 复现通过。
- 无产品回归指纹；未发现需登记的缺陷。

## 环境事件（非产品缺陷，已全部还原）

1. **`MIRROR_SYNC_FAILED` 根因定位**：`/data/lucy/semantic-layer/hive-doris/_schema/uat_scale_hive.yaml` 属主 uid 503（更早 root 进程写入），lucy(10001) 覆盖被拒 → 每次语义写镜像同步 failed=1。与 2026-11-28 wave12／gapclose 跑次反复出现的 `MIRROR_SYNC_FAILED`／`semantic_recovery_required` 同源。已 `chown 10001:10001` 修复（环境修复，非产品改动）。
2. **恢复日志关闭**：过程中产生 3 个 `write_in_progress`／`recovery_required` journal，均按恢复口径处理——先 sha256 校验磁盘内容与 `expectedNewDigest` 一致，再三路（sibling／config／runtime mirror）对齐，然后置 `completed`。跑次末 `openJournals=none`。
3. **临时管理员**：demo `admins.yaml` 临时追加 `uat_qb_tmp`（owner）供 WebUI／管理 API 使用；跑次末按快照字节级还原（快照 sha256 `308bb9c1…`）。QB-07 浏览器登录使用该临时账号。
4. **角色授权**：`uat_perf_role_b` 临时追加 `uat_qb_sac`／`uat_qb_col_src` 表授权（用于牺牲表 alive 臂与骚扰臂）；跑次末经 `PATCH /api/admin/roles/uat_perf_role_b` 还原。access.yaml 因治理写入的序列化格式差异与快照字节不同，但已核对无任何 `uat_qb` 残留。
5. **容器重启 1 次**：清理阶段为触发启动恢复＋目录重载（恢复后 health ok／ktx ready／policy 无降级）。

## 夹具还原核验（跑次末）

- 物理表：`uat_qb_ref_src`／`uat_qb_col_src`／`uat_qb_sac` 全部 DROP（`information_schema` 计 0）。
- 语义层：`_schema/dataforai.yaml` 无 uat_qb 条目；三面（config root／ktx sibling／runtime mirror）无 `uat_qb_*` 文件。
- `ktx.yaml`：enabled_tables 无 uat_qb（sha256 `7859b06d…` 与快照一致）。
- `superstore_orders`：QB-02 的 `uat_qb_extra` 列已 DROP 还原。
- 终验：health ok／ktx ready／policy 无降级；三好表 `lucy_query` 成交且数值与基线一致（1459476.0953／1830／14）；catalog 无 uat_qb。
- 发布台账保留本轮 release 记录（含 blocked 尝试），属 UAT 过程留痕，未清除。

## 备注

- 脚本：`inbox/20261129-qb-{lib,stage1,stage1b,stage2,stage2b,stage3,stage4,stage7,cleanup,cleanup2,role-grant,reindex-probe,seq-probe}.mjs`（临时文件，按 inbox 约定可清理）。
- reindex／发布后存在短暂的 `lucy_query` `connection_required` 窗口（仅影响紧随其后的首查询，未纳入合同断言；单独复测多次均立即恢复）——记录为观察项，不作 PASS/FAIL 依据。

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 2.82 s | 22 ms |

QB-07 前台发布门禁、再次发布至成功提示的整段与 API 409 响应分别计时。
