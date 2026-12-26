# REQ-0314 PR2 UAT 报告 — Retest R4：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-r4` |
| 执行时间 | 2026-12-25（UTC 07:08–07:32 采集；其后收尾与取证） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `39fa898524833975a92fe80af5babdbfb1e02c2b`（短 SHA `39fa8985`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-39fa8985`，ID `sha256:319e7285f860022903a6331fcaa8bc3c6fee3b0dcf248c765e71178913c3c025`（5,688,548,027 B，linux/arm64；`/app/BUILD_REVISION` = `39fa898524833975a92fe80af5babdbfb1e02c2b`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=39fa898524833975a92fe80af5babdbfb1e02c2b`、`gitDirty=false`、`bundledKtxVersion=0.16.0`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — `39fa8985` 的功能修复全部验证通过（问询包 SQL 已走 `idx_al_lucy_turn_id` 覆盖索引、导出切片收紧、临时文件 0 泄漏、`confirmed_stall` 0 次），但严格延迟/停机硬断言仍未通过：`ASPG-08` 冷 30d `access-map` **503 `ACCESS_MAP_READ_TIMEOUT` @20,748.9 ms**、livez P99 **255.9 ms**；`ASPG-09` 字面即时首轮 P95 **278.1 ms** / livez P99 **235.8 ms**（30s TTL 内复测 67.7 / 72.5 ms 通过）；`ASPG-10` 5/6 导出阶段 livez P99 **209.3–8,009.9 ms**（问询包仍阻塞 livez >8s）；`ASPG-11` governance livez P99 **240.7 ms**。按硬约束 8 如实判定 **FAIL**。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 镜像与构建披露

| 项 | 实测 |
| --- | --- |
| 构建命令 | `docker --context=default buildx build --builder default --load --platform linux/arm64 --build-arg KTX_VERSION=0.16.0 --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 --build-arg LUCY_GIT_SHA=39fa898524833975a92fe80af5babdbfb1e02c2b --build-arg LUCY_GIT_DIRTY=0 -t project-lucy:uat-req0314-pr2-39fa8985 .`（`BUILD_EXIT=0`） |
| 缓存命中 | 18 个步骤 `CACHED`（supervisor 阶段 + stage-1 基础层至 13/20：apt、ktx CLI、补丁、groupadd、uv）。**未命中**：14/20 `ktx-runtime`、15–17 包清单 COPY、16/18 两次 `npm ci`、19 `COPY . .`、20 最终 Vite 构建均重新执行。默认 builder 缓存中缺少这些安装层（约 14 分钟前同机另一会话构建了 `project-lucy:d10-b-d1b74be8`），`ktx-runtime` 经 `pypi.org`（60s 预算）与清华镜像（600s 预算）超时后由阿里云镜像成功，整个构建约 13 分钟。命令本身严格按规定的暖缓存命令执行。 |
| 镜像校验 | `BUILD_REVISION=39fa898524833975a92fe80af5babdbfb1e02c2b`；镜像 `sha256:319e7285f860…`，arm64，5,688,548,027 B |
| `/api/health` | `gitSha=39fa8985…`、`gitDirty=false`、`lucyVersion=0.44.2`、`bundledKtxVersion=0.16.0`、`status=degraded`（`policy.healthy=false`，`degradedAgents=[demo_agent,east_agent]`，与复用卷 partial 授权夹具一致） |

### 1.2 复用卷、认证重置与启动

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；`lucy-data-init` 在 override 中改为 no-op。仅重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`（重置时存在）；`security.sqlite` 的 `bootstrap_state` 置 `open`（清空 `consumed_at/consumed_by_uid`），删除 `admin_sessions` 1 条、`pending_operations` 1 条、`auth_rate_buckets` 1 条并 WAL checkpoint；`audit.sqlite` 未触碰（重置前后 `stat` 均为 `1477345280 1798180885`，`auditUntouched=true`）。临时 bootstrap token 引导临时 owner `uatowner-pr2r4`：**200 @1,324.3 ms**，`/api/auth/me` role=owner，`/api/auth/status` mode=required。
- 首次启动（`docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml up -d --no-build`，2026-12-25T07:08:10Z）：首个 `/api/livez` 200 于 **07:08:54.624Z**（启动后 44,624 ms；bootstrap 轮询窗口内 37,813 ms）。首次 `[audit-sources] startup prewarm ready in 5415ms` 于 **07:08:59.897Z**。
- 运行期间重启/重建（如实披露）：`docker compose restart lucy` 1 次（07:09:44Z）——重启后**未出现** `[audit-sources] startup prewarm ready` 日志，首个手动 `/api/admin/audit/sources` 冷调用 7,318.9 ms 后返回 200 并写入缓存；随后为获得确定性冷缓存/预热日志执行 `up -d --no-build --force-recreate --no-deps lucy` 2 次：07:14:07Z（首包 prewarm `5866ms`，日志时戳 07:15:01.598Z）与 07:19:33Z（首包 prewarm `8689ms`，日志时戳 07:20:35.935Z）。容器 `RestartCount` 始终为 **0**（以上为外部重启/重建，不是崩溃重启），`OOMKilled=false`，全程 `webui-replace=0`、`confirmed_stall=0`。

### 1.3 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000`（cgroup `cpu.max=200000 100000`） |
| `Memory` | `2147483648`（2 GiB） | `2147483648`（`MemorySwap=4294967296`） |
| `RestartCount` / `OOMKilled` | `0` / `false` | **0 / false**（全程） |
| RSS | ≤ 2 GiB | 约 426.3–662.7 MiB / 2 GiB |

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天（720h） | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns` / `inferred_turns` | 30,000 / 3,773 |
| `auth_failure_log` | **500** |
| `access_log.ledger_seq` 非空 | **0**（1,000,000 行均为 NULL） |
| `access_log.role_ids` 非空 | **0** |
| `access_log.association_status` 非空 | **0**（全 NULL） |
| `access_trace_span` | **0** 行 |
| `sqlite_stat1` | **52** 行（未手动重跑 `ANALYZE`） |
| 必需索引 | `idx_al_assoc_ts` ✅、`idx_als_ts` ✅、`idx_al_ledger_seq` ✅、`idx_al_monitor_field` ✅（本查询覆盖 7 张相关表合计 **41** 个索引） |

**`EXPLAIN QUERY PLAN`**（1M 库、容器内只读 `better-sqlite3` 直接执行，窗口 `2026-11-25T07:15:28.479Z ~ 2026-12-25T07:15:28.479Z`）：

| 查询 | 计划（实测） | 结果行数 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SCAN als` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 | 713.5 ms |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_client_ip_ts (ANY(client_ip) AND ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY 1` + `SEARCH als USING INDEX idx_als_log (access_log_id=?)` + `USE TEMP B-TREE FOR GROUP BY` | 8 | 979.9 ms |
| `INQUIRY_PACK_REPORTED_TURN_INSERT_SQL` | `SEARCH access_log USING COVERING INDEX idx_al_lucy_turn_id (lucy_turn_id=?)` + `USING INDEX sqlite_autoindex_inquiry_pack_turn_ids_1 FOR IN-OPERATOR` | 0（changes；匹配 8 行） | **0.3 ms** |
| `INQUIRY_PACK_INFERRED_TURN_INSERT_SQL` | `SCAN ital` + `SEARCH t USING PRIMARY KEY (id=?)`（`ital` 为 3,773 行小表） | changes | 34.6 ms |

- 两条 audit-sources SQL 均**无 `SCAN access_log`**；R4 新增的 `INQUIRY_PACK_REPORTED_TURN_INSERT_SQL` 已命中覆盖索引 `idx_al_lucy_turn_id`（直接耗时 0.3 ms），R3 的 1M 全表扫在该 SQL 层已消除。推断侧仍扫描 3,773 行 `inferred_turn_access_logs`（34.6 ms，不触达 `access_log` 全表）。
- 夹具授权观察（不重灌、不改夹具）：复用卷 `grant.state=partial`（`demo_agent` / `east_agent` `role_resolution_failed`），图节点 **0**、小时明细 **0 行**；`ledger_seq` 全空导致 v2 CSV 0 行、`scopeComplete=false`、`diagnosticIncomplete` 33,123 项；`role_ids` 全空导致 monitor 绑定域返回合法空行 `[]`。

## 3. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **FAIL** | 正式 API 臂（attempt 2，07:20:41Z 冷容器）：冷 `GET /api/admin/access-map?window=720h` **503 `ACCESS_MAP_READ_TIMEOUT` @ 20,748.9 ms**；暖 **503 `AUDIT_QUERY_BUSY` @ 5,495.8 ms**（冷超时 worker 仍占并发许可）；`view=table` **200 @ 18,816.2 ms**；`nodes=0/edges=0/detail.rows=0`。attempt 1（07:15:45Z）：冷 **503 @ 20,230.8 ms**；暖 200 @ 18,153.4 ms；table 200 @ 12,202.0 ms。100 ms livez 采样（attempt 2，413 点，0 非 200）**P99 255.9 ms**（max 467.5 ms）；attempt 1 P99 231.2 ms（max 548.7 ms）。独立单次冷缓存重建 07:18:42Z：200 @ 16,041.9 ms，livez P99 253.1 ms（max 775.3 ms）。真实前台 Chrome `E10`–`E18` 见 §4：`E10`/`E11`/`E14`/`E16`/`E13`/`E12_table` 通过，`E12` 30d 图切窗 **503 @ 20,489 ms**（页面 API 20,376 ms），导致 `E15`/`E17`/`E18` 部分受阻。 |
| `ASPG-09` | **FAIL**（严格首轮）/ 复测通过 | 字面即时首轮（07:15:02Z，重建后预热日志 07:15:01.598Z 后 0.58 s，10 次默认窗口全 **200**、`effectiveWindow.defaulted=true`、结构一致 `{connections:2, schemas:1, topTables:4, deniedTables:4, tables==topTables}`）：耗时 `[127.2, 51.8, 24.3, 67.9, 8.3, 278.1, 12.3, 10.3, 113, 14.5] ms`，**P95 = 278.1 ms ≥ 200 ms**；livez 15 点 0 非 200，**P99 = 235.8 ms ≥ 200 ms**。同一 TTL 内复测（07:15:15Z，预热日志后 13.7 s，仍在 30 s TTL 内）：全 200、结构一致，耗时 `[67.7, 13, 6.4, 9.2, 9.3, 12.5, 18.9, 11.1, 7.7, 5.4] ms`，**P95 = 67.7 ms**，livez 11 点 0 非 200，**P99 = 72.5 ms**，全部断言通过。32 天守卫两次均 **400 `AUDIT_TIME_RANGE_EXCEEDED`**（`detail={maxDays:31, requestedDays:32}`）。`EXPLAIN` 无 `SCAN access_log`。 |
| `ASPG-10` | **FAIL**（功能全过；livez P99 未达标） | 全部 6 项导出功能 **PASS**（见 §3.1）：turns CSV 200（33,773 行）、v1 `includeProtocol=1` 与默认导出均 200（33,120 行，ZIP/manifest SHA-256 全部一致）、v2 diagnostic 200（as-of 字段齐全且文件哈希一致）、问询包 200（ZIP 有效）、64 MiB `413` 守卫中文时间切片指引正确；容器 `/tmp/lucy-audit-export-*.zip` 全程及终态 **0**；`RestartCount=0`、`OOMKilled=false`、**0 `confirmed_stall`**。但 6 个阶段中 5 个 livez P99 ≥ 200 ms：**354.1 / 251.4 / 209.3 / 70.7 / 8,009.9 / 242.8 ms**（问询包 1 次 livez 采样 8 s 超时中止，见 §3.1 诊断）。 |
| `ASPG-11` | **FAIL**（monitor/reconciliation 通过；governance livez P99 未达标） | `monitor/field`：未绑域 200 @91.8 ms（`bound:false`）；临时域 `uat-pr2-r4-tmp` 绑定调用 200 @592.7 ms（`bound:true`、`rows:[]` 合法）、livez P99 **21.4 ms**、配置精确还原（`configAfterMatchesBefore=true`）→ **PASS**。`governance/overview?hours=1000` 200 @20,083.1 ms（`windowClamped=true`、`effectiveHours=720`、`windowHours=720`）；`agents?hours=720` 200 @12,827.2 ms → 200 @13.9 ms（缓存命中）；livez 313 点 0 非 200、**P99 240.7 ms**（max 301.5）→ FAIL。`reconciliation/usage?hours=168&mode=diagnostic` 200 @5,494.9 ms、`ok=true`、`asOfProof` 结构完整（`proofVersion=v2p5-1`、`seqUpperBound=11`、`dimensions=4`、`missingTotal=65,633`）且 `diagnosticIncomplete={status:"diagnostic_incomplete", reason:"as_of_s_unprovable"}`（夹具 `ledger_seq` 全 NULL 的预期 fail-closed 披露）；livez P99 **198.8 ms**（<200）、0 非 200；RSS 482.6→536.0 MiB → **PASS**。 |

### 3.1 `ASPG-10` 导出明细

> 说明：`服务器耗时` 取自容器日志 `responseTime`（完整响应结束）；对与大文件流式响应，`客户端 TTFB` 为响应头到达耗时，响应体读取持续至 `responseTime`。ZIP/CSV 已在临时目录校验后删除；仅保留计数与哈希。

| 导出 | 状态 | 服务器耗时（ms） | 客户端 TTFB（ms） | 结果 |
| --- | --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720` | **200** | 40,475.1 | 3,177.0 | CSV **33,773** 数据行 / 26 列 / 12,974,037 B / SHA-256 `c8fd28ac6b2762f403aa35efddbc0fc9a82cf1a347d6b2590f5f0265450f3c8c`（与 R3 同哈希） |
| v1 `export-pack?since=72h&until=now&includeProtocol=1` | **200** | 30,943.3 | 30,743.5 | ZIP 12,155,070 B / SHA-256 `8cb0e36d40b5642d397d72091c8acd89297bdda1233478bb81cdc750f2cf5e65`；`testzip()=null`；`access_log.csv` **33,120** 行；manifest v1 5 个文件声明 SHA-256 **全部 `matchStrict=true`**；`includeProtocol=true`、`linkedHandshakeRowCount=0` |
| v1 `export-pack?since=72h&until=now`（默认，未传 `includeProtocol`） | **200** | 29,523.3 | 29,131.2 | ZIP 12,155,072 B / SHA-256 `92636cb90e81b8e09d6bf2b6a71697c7e0a52b5d480d9a6c3f5b8e67c2b2e46f`；`testzip()=null`；**33,120** 行；manifest v1 5 个文件全部 `matchStrict=true`；实跑 `loadLinkedHandshakeRowsByTurnIds` 路径，`includeProtocol=false`、`linkedHandshakeRowCount=0` |
| v2 `export-pack-v2?from=72h&until=now&mode=diagnostic&confirmDiagnostic=true` | **200** | 8,321.8 | 8,266.9 | ZIP 1,362,822 B / SHA-256 `47cf37362954b34c23e5ce9763032962dfa87ebe6392bf6b972287d89ed943de`；`testzip()=null`；`asOf=10`、`ledgerUpperSeq=10`、`spans={ledgerUpperSeq:10, unsequenced:0}`、`projectionComplete=true`、`scopeComplete=false`、`combinedComplete=false`、`integrityVerification={fileHashOk:true, relationCheckOk:true}`、`diagnosticIncomplete` 33,123 项；`calls-v2.csv`/`turns.csv` 各 0 行；2 个文件哈希 `matchStrict=true` |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | **200** | 13,306.9 | 13,329.9 | ZIP 4,625 B / SHA-256 `9cd5d38e4a1d0e4d6ff1721b419f8dbf5e17a715ee00d1c75333e4ac74cfe63e`；`testzip()=null`；条目 `turns.csv` 769 B（1 数据行）+ `calls.csv` 3,646 B（8 数据行） |
| 30 天 `export-pack?since=30d&until=now&includeProtocol=1`（64 MiB 守卫） | **413** | 158,814.1 | 158,946.8 | `ERR_AUDIT_EXPORT_TOO_LARGE`：`导出内容超过 67108864 字节上限（约 64 MiB），请按时间切片缩小筛选范围后重试`；未生成本地文件，临时 ZIP 计数不变 |
| 临时 ZIP / 内存 / 进程卫生 | — | — | — | `/tmp/lucy-audit-export-*.zip`：before 0 → afterTurns 0 → afterV1Proto 0 → afterV1Default 0 → afterV2 0 → afterInquiry 0 → after413 0 → final **0**；`docker stats` RSS：490.1 → 492.2 → 537.6 → 468.0 → 505.3 → 662.7 → 644.1 → 500.7 MiB / 2 GiB；`RestartCount=0`、`OOMKilled=false` |

**各阶段 100 ms `/api/livez` 采样**（采样器独立进程；`status=-1` 表示 8 s 请求超时中止）：

| 阶段 | 采样窗口（UTC） | 采样数 | 非 200 | P50 | P95 | P99 | Max | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| turns CSV | 07:24:33.820–07:25:14.700 | 333 | 0 | 37.9 | 196.4 | **354.1** | 2,870.8 | FAIL |
| v1 `includeProtocol=1` | 07:25:16.780–07:25:48.049 | 281 | 0 | 10.2 | 178.8 | **251.4** | 795.2 | FAIL |
| v1 默认 | 07:25:50.129–07:26:19.968 | 287 | 0 | 12.6 | 97.6 | **209.3** | 236.8 | FAIL |
| v2 diagnostic | 07:26:22.026–07:26:30.702 | 87 | 0 | 4.6 | 54.5 | **70.7** | 70.7 | PASS |
| 问询包 | 07:26:32.618–07:26:46.323 | 11 | **1（-1，8,009.9 ms）** | 21.2 | 8,009.9 | **8,009.9** | 8,009.9 | FAIL |
| 64 MiB `413` | 07:26:48.298–07:29:27.618 | 1,485 | 0 | 21.7 | 130.0 | **242.8** | 878.5 | FAIL |

- **问询包残余阻塞诊断**：R4 提交修复的两条 matched-id `INSERT` 本身已走索引（`INQUIRY_PACK_REPORTED_TURN_INSERT_SQL` 0.3 ms / 覆盖索引 `idx_al_lucy_turn_id`；`INQUIRY_PACK_INFERRED_TURN_INSERT_SQL` 34.6 ms，仅扫 3,773 行小表），但 `export-inquiry-pack` 在生成 `turns.csv` 时仍将 `turnId` 传给 `auditTurnExportBatches`；`canUseSqlTurnPage(q)` 对任意 `turnId` 返回 false，于是回退到 `listAuditTurnEntriesPaged` 的非 SQL 路径，在主线程同步 `loadWindowInferredRows` + `loadWindowReportedRows`（3,773 + 30,000 行）并构建候选，导致 13.3 s 请求内 livez 被阻塞 >8 s。这是 R3 报告“4,520 ms 尖峰”中除 `OR` 全表扫之外的第二个主线程阻塞源，本次 R4 未覆盖。
- **turns CSV 2.87 s 尖峰**：请求开始约 0.18 s 后 livez 出现 2,870.8 ms 单点（随后 244–416 ms 多次），请求整体 40.5 s；R4 批次收紧未消除首调用阻塞。

### 3.2 `ASPG-11` 观测与最终日志审计

- `governance` 100 ms livez：07:31:03–07:31:39，313 点，0 非 200，P50 15.2 / P95 133.5 / **P99 240.7** / Max 301.5 ms；`overview` 20,083.1 ms、`agents` 12,827.2 ms → 13.9 ms。
- `reconciliation` 100 ms livez：58 点，0 非 200，P50 4.6 / P95 61.3 / **P99 198.8** / Max 198.8 ms；RSS 482.6 → 536.0 MiB。
- `monitor/field` 100 ms livez：10 点，0 非 200，P50 7.6 / **P99 21.4** / Max 21.4 ms。
- 全程容器日志（5 份日志源：首次启动、restart 尝试、两次 force-recreate、终态全量日志）`grep -c confirmed_stall` = **0**；`webui-replace` = **0**；无 WebUI 停机。
- 容器级 `RestartCount=0`、`OOMKilled=false`；WebUI 进程正常运行至 teardown；`/tmp/lucy-audit-export-*.zip` 终态 **0**。
- `monitor/field` 临时域配置写入与还原均 200，`configAfterMatchesBefore=true`，无残留。

### 3.3 R1 → R2 → R3 → R4 对比

| 场景 | R1（`d561b96b`） | R2（`74fc44bd`） | R3（`c4b1d93b`） | R4（`39fa8985`） |
| --- | --- | --- | --- | --- |
| ASPG-08 冷 30d access-map | 3/3 次 503 @10,635–15,860 ms | 200 @8,150.4 ms（暖 9.5 / table 3,136.4） | **503 @20,483.2 ms**；暖 200 @9,383.8；table 200 @5,872.5 | **503 @20,748.9 ms**；暖 503 `AUDIT_QUERY_BUSY` @5,495.8；table 200 @18,816.2（attempt1 冷 503 @20,230.8 / 暖 200 @18,153.4 / table 200 @12,202.0） |
| ASPG-08 livez P99 | 356.7 ms | 119.9 ms | 229.7 ms | **255.9 ms**（attempt1 231.2；max 467.5/548.7） |
| ASPG-08 浏览器 E12 30d 图 | — | — | 200 @20,003 ms（擦线） | **503 @20,489 ms**（页面 API 20,376 ms）；独立 API 200 @16,591 ms |
| ASPG-08 浏览器 E12_table 30d 表 | — | — | 实时两次 503；缓存后 200 @1,964 | 首次实时直达 URL **200 @7,467 / 7,139 ms**（E12 错误态隐藏 Tab 条，改为直达 URL） |
| ASPG-09 默认 10 连调 | 全 miss，1,627–6,431；P95 6,431 | 全 200；冷 3,504；严格 P95 3,504 | 全 200；冷 369；严格 P95 369（复测 296.2） | 字面即时全 200；单点 278.1；**严格 P95 278.1**（TTL 内复测 **67.7**，稳态 5.4–18.9） |
| ASPG-09 / livez P99 | — | 123.4 ms | 113.6 ms（复测 132） | 首轮 **235.8 ms**（复测 **72.5 ms**） |
| ASPG-10 turns CSV | 200 @36,712.8 ms | 200 @25,195.5 ms（33,773 行） | 200 @42,355.2 ms（33,773 行） | 200 @40,475.1 ms（33,773 行，同 SHA-256），首调用 livez 2.87 s 尖峰 |
| ASPG-10 v1 export-pack | 中断 + 泄漏 2.37 MB ZIP | 仍被杀（2 次 stall，泄漏 10.1 MB + 4.97 MB） | **200** includeProtocol 60,555.4 / 默认 22,869.4（33,448 行） | **200** includeProtocol 30,943.3 / 默认 29,523.3（33,120 行，manifest 全匹配；滑动窗口差异） |
| ASPG-10 v2 export-pack-v2 | 未执行 | 200 @12,356.3，阻塞 9.79 s 触发 stall | 200 @4,426.2，0 stall | 200 @8,321.8，livez P99 **70.7 ms**，0 stall |
| ASPG-10 问询包 / 413 | 未执行 | 问询包重试 200 @1,594.1；413 @205,681.9 | 问询包 200 @5,175.2（4,520 ms livez 尖峰）；413 @224,581 | 问询包 200 @13,306.9（**livez 8,009.9 ms 超时 + 3,076.8 ms**）；413 @158,814.1（P99 242.8 ms） |
| ASPG-10 livez P99 | — | 阶段最高 1,200.3 ms | 全程 1,169.6 ms（阶段 280–1,450） | 阶段 **209.3–8,009.9 ms**（仅 v2 70.7 达标；5 阶段 ≥200） |
| ASPG-11 monitor bound | 200 @15,759.8（触发 stall） | 503 @30,141.3（两次） | 200 @877.5；livez P99 26.8 | **200 @592.7**；livez P99 **21.4**；配置精确还原 |
| ASPG-11 governance | 挂起 26.8 s 触发 stall | 200 @21,551；agents 20,988.5 / 1,082.1；livez 527 | 200 @20,219.1；agents 20,243.9 / 371.2；livez 325.1 | 200 @20,083.1；agents 12,827.2 / **13.9**；livez P99 **240.7** |
| ASPG-11 reconciliation | 挂起 15.9 s 触发 stall | 挂起 21,520.9、stall、停机 15 分 42 秒 | 200 @6,678；livez 270.5；as-of proof 有效 | **200 @5,494.9**；livez P99 **198.8**；as-of 结构完整 + `diagnostic_incomplete/as_of_s_unprovable` |
| 全程 `confirmed_stall` | 4 | 4（+停机 15 分 42 秒） | 0 | **0** |
| 泄漏临时 ZIP | 1 | 2 | 0 | **0** |

## 4. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。主流程 `pageerror=0`；`console.error` 共 3 条：1 条为 `E12` 实时请求 503（非预期，已记录），2 条为 `E13` 非法 `window=bogus` 预期 400（初始 + 重试）；独立 E13 复测 `pageerror=0`、2 条预期 400。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 页面 API 耗时（ms） | 独立同窗 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访；空节点图态渲染常驻决定行 | **PASS** | **4760** | 3496 | 独立 API **58**（暖） | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 筛选空态，无错误横幅 | **PASS** | **62**（占位数据即时切到筛选空态） | 481 | 独立 API **14** | `05a-access-map-filter-empty.png` |
| `E12` | 点击「近 30 天」切换 `window=720h` → 期望 200 并渲染决定信息 | **FAIL（503）** | **20489** | 20376 | 独立 API **16591**（随后的独立 720h 调用 200） | `02-access-map-30d.png`（错误横幅） |
| `E12_table` | 30 天数据表实时首次加载 → 200，0 行空态 + 决定行 | **PASS（直达 URL）** | **7467** | 7139 | 独立 API **64**（缓存） | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + `access-map-error-retry`（重试再 400） | **PASS** | **213** | 8（API 400） | 未发真实请求（独立复测 status 400，retry 400） | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` 专用提示 | **PASS** | **870** | 435 | 独立 API **9**（detail rows 0） | `05b-access-map-filter-table-empty.png` |
| `E15` | 30 天 >5 万行拓扑与小时明细（夹具 partial → 0 节点/0 行） | **PARTIAL（图 503；表 200）** | 图 **20489**（503）/ 表 **7467** | 图 20376 / 表 7139 | 图 16591（随后 200）；表 64（缓存） | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1），基底取自实时 200 响应（grant=partial，`truncatedBefore=false`） | **PASS（受控）** | **478** | 未发真实请求（`routeHits=1`） | — | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、筛选/Layer/审计深链控件组 | **PARTIAL** | 同 `E12` **20489**（错误态） | 20376 | — | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 覆盖率 / 计数 / 截断标志 / 上限说明 | **PARTIAL** | 默认/表/截断渲染通过；30d 图被 `E12` 503 阻断 | — | — | `01`、`02b`、`03` |

- `E12`：响应错误横幅 `访问关系图计算超时，请缩小时间窗后重试。`，页面 API `GET /api/admin/access-map?window=720h` 返回 **503 `ACCESS_MAP_READ_TIMEOUT` @20,376 ms**；`02-access-map-30d.png` 如实记录错误态（URL 为 `window=720h`）。独立 API 在随后一次调用返回 200 @16,591 ms（0 节点/0 边，`truncated=false`，`meta.truncation={truncated:false, columns:[]}`）。
- `E12_table`：因 `E12` 错误态隐藏视图 Tab 条（`viewTabsPresent=0`），脚本改为直达 `/admin/access-map?window=720h&view=table`；首次实时请求即 **200**（7,139 ms API / 7,467 ms 浏览器），渲染 `access-map-table-empty` 与常驻决定行（窗口 `2026-11-25T07:23:02.996Z ~ 2026-12-25T07:23:02.996Z`、`config 77448f019bae92df · policy 46a63229…`），`02b-access-map-30d-table.png`。此前 API 臂中 `view=table` 两次均 200（18,816.2 / 12,202.0 ms）。
- `E16` 受控注入说明：真实 30 天在复用卷夹具授权面 `partial` 下节点 0、明细 0 行，无法自然触发截断；通过 `page.route` 在实时 200 响应基底上注入 `meta.truncation={truncated:true, columns:[{column:"agent", depth:0, totalCount:42, displayedCount:24, cap:24}]}` 与 `detail={rows:[1 row], totalRowCount:2001, truncated:true, totalCount:2001, cap:2000, displayedCount:1}`，页面同时渲染 `[data-testid="access-map-truncation-notice"]`（`图列节点超过上限（每列最多 24 个），已折叠并截断显示：Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `[data-testid="access-map-detail-truncation-notice"]`（`小时明细共匹配 2001 条，超过单页上限 2000 条，已按上限截断显示：当前页展示 1 条。`），并渲染 1 行明细。
- `E17` 已有控件：`access-map-window` 选中「近 30 天」、`access-map-layer` / `access-map-inquiry-kind` / `access-map-access-grade` / `access-map-agent-filter` / `access-map-connection-filter` 均在；审计深链 `href=/admin/audit?view=calls&hours=720&inquiryKind=management&accessGrade=exclude_connect`；因错误态 `viewTabsPresent=0`。
- `E18`：默认 168h（`E10`）渲染 `access-map-resident-line`：`关联口径：已确认关联 · 问询种类：管理相关 · 访问等级：排除连接`、窗口 `2026-12-18T07:22:19.268Z ~ 2026-12-25T07:22:19.268Z`、快照覆盖率、`config 77448f019bae92df · policy 46a63229eb18a2d52d4eb8f6788821cb998bf93768ffaba47f11c25e7e984c8e`；30d 表（`02b`）同样渲染常驻决定行；`E16` 覆盖截断提示与上限说明；30d 图缺少决定行是因为 `E12` 503。

## 5. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 7467 ms | 7139 ms |

> 代表值：前台 Chrome 成功渲染项中最大浏览器耗时 `7467 ms`（`E12_table` 30d 数据表，通过直达 URL 首次实时加载）与同窗口页面 API `7139 ms`；独立同窗 API 缓存命中 `64 ms`。`E10` 默认 168h 首访为 `4760 ms / 3496 ms`（独立暖 API `58 ms`）；`E12` 30d 图切换 **FAIL 503**，浏览器 `20489 ms` / 页面 API `20376 ms`（随后独立 API `16591 ms` 返回 200）。全量范围：浏览器成功项 `62–7467 ms`，失败项 `E12 20489 ms`；独立 API `9–16591 ms`，详见 §4。数值不含千分位逗号。

## 6. 观察项（供后续排期与判定说明）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-R4-01` | P1 | `ASPG-08` 冷 30d `access-map` 仍超过 20 s read-worker 超时：attempt 2 `503 ACCESS_MAP_READ_TIMEOUT @20,748.9 ms`、attempt 1 `@20,230.8 ms`；缓存过期后的单次重建 16,041.9 ms，livez P99 253.1 ms（max 775.3 ms）；冷超时后紧接的暖请求返回 `503 AUDIT_QUERY_BUSY @5,495.8 ms`。提交 `39fa8985` 未修改 access-map 代码。 |
| `OBS-PR2-R4-02` | P1 | `ASPG-09` 字面即时首轮（预热日志后 0.58 s）出现单点 278.1 ms（P95 278.1 ms）与 livez P99 235.8 ms；同一 30 s TTL 内 13.7 s 后复测全 10 次 200、P95 67.7 ms、livez P99 72.5 ms。启动收尾竞争造成亚秒级尾部抖动。 |
| `OBS-PR2-R4-03` | P1 | `ASPG-10`：R4 的问询包 `OR` 全表扫修复在 SQL 层已验证有效（`EXPLAIN` 命中覆盖索引 `idx_al_lucy_turn_id`，直接耗时 0.3 ms；推断 SQL 34.6 ms/3,773 行小表），但 `export-inquiry-pack` 仍因 `auditTurnExportBatches` 的 `turnId` 过滤走 `listAuditTurnEntriesPaged` 非 SQL 回退（主线程同步加载 3,773 + 30,000 行），导致 13.3 s 请求内 livez 阻塞 >8 s（采样超时中止 + 3,076.8 ms）。turns CSV 首调用亦出现 2,870.8 ms 尖峰（P99 354.1 ms / 40.5 s）；v1 ZIP 阶段 livez P99 251.4 / 209.3 ms；413 阶段 P99 242.8 ms；仅 v2 diagnostic 达标（70.7 ms）。 |
| `OBS-PR2-R4-04` | P1 | `ASPG-11`：governance overview 冷调用 20,083.1 ms、agents 冷 12,827.2 ms（二次缓存命中 13.9 ms），livez P99 240.7 ms（max 301.5）≥200；reconciliation 已达标（5,494.9 ms，livez P99 198.8 ms，as-of 结构完整 + 预期 `diagnostic_incomplete/as_of_s_unprovable`）；monitor/field 通过（绑定 592.7 ms，livez P99 21.4 ms）。 |
| `OBS-PR2-R4-05` | 环境 | 宿主/VM 并非 98% 空闲：doris-lab-2014-be-1/fe-1（合计约 20–28% 单核）、hdfs-lab、hive 等容器仍在运行（未触碰）；容器内 `/proc/loadavg` 在 ASPG-08/10 窗口观测 5.0–7.0（10 vCPU VM，cgroup `cpu.max=200000 100000`）。这会影响冷构建耗时，但 `39fa8985` 未改 access-map，`ASPG-10` 的 `turnId` 回退阻塞为代码路径问题。 |
| `OBS-PR2-R4-06` | 运维 | 尽管严格使用规定的暖缓存命令，默认 builder 的 `ktx-runtime`/npm 安装层缓存缺失（约 14 分钟前同机另一会话构建了 `project-lucy:d10-b-d1b74be8`）；本次 18 步 `CACHED`，`ktx-runtime` 经 pypi/清华超时后阿里云镜像成功，构建约 13 分钟。`BUILD_EXIT=0`、`/app/BUILD_REVISION` 正确。 |
| `OBS-PR2-R4-07` | 运维 | `docker compose restart lucy`（07:09:44Z）后未再出现 `[audit-sources] startup prewarm ready` 日志，首个手动 `/api/admin/audit/sources` 冷调用 7,318.9 ms 后返回 200 并写入缓存；完整 force-recreate 后预热日志恢复（5,866 / 8,689 ms）。`RestartCount` 始终 0。 |
| `OBS-PR2-R4-08` | 夹具 | 复用卷未改动：`grant.state=partial`（2 个 Agent `role_resolution_failed`）、节点 0、明细 0；`ledger_seq` 与 `role_ids` 全空、`association_status` 全 NULL；必需索引 4/4 存在。 |
| `OBS-PR2-R4-09` | 夹具/披露 | `E16` 截断披露使用受控 `page.route` 注入（基底为实时 200 响应，grant=partial、`truncatedBefore=false`）；`E12_table` 因 `E12` 错误态隐藏 Tab 条而改为直达 URL，首次实时请求 200。 |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（容器与网络删除）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件与容器日志）。
- 本目录 `report.md`、`evidence.json` 与 7 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 8. 判定

**FAIL**。按硬约束 8 如实判定，不放宽任何硬断言：

1. `ASPG-08`：冷 30d `access-map` 两次尝试均 **503 `ACCESS_MAP_READ_TIMEOUT`（20,748.9 / 20,230.8 ms）**（硬要求 200、零 503），livez P99 **255.9 ms**（attempt1 231.2 ms）≥ 200 ms；浏览器 `E12` 切换 30 天同样 503 @20,489 ms；`E12_table` 经直达 URL 首次实时 200，`E10`/`E11`/`E14`/`E16`/`E13` 通过，`E15`/`E17`/`E18` 部分受阻。
2. `ASPG-09`：字面即时首轮 10 次均 200、默认窗口标记与结构一致、32 天守卫 400 正确、无 `SCAN access_log`，但严格全 10 次 **P95 = 278.1 ms ≥ 200 ms**、livez **P99 = 235.8 ms ≥ 200 ms**；30 s TTL 内 13.7 s 后复测通过（67.7 / 72.5 ms）。
3. `ASPG-10`：6 项导出功能全部通过、ZIP/manifest SHA-256 与 as-of 字段齐全、临时 ZIP 0、`confirmed_stall` 0、RSS 有界；但 5/6 阶段 livez P99 为 **354.1 / 251.4 / 209.3 / 8,009.9 / 242.8 ms**（仅 v2 70.7 ms 达标），且问询包仍有 >8 s 主线程阻塞（`turnId` 非 SQL 回退路径，非 R4 已修的两条 INSERT）。
4. `ASPG-11`：monitor 通过（绑定 200、livez P99 21.4 ms、配置精确还原）；reconciliation 通过（200 @5,494.9 ms、as-of 结构完整 + `diagnostic_incomplete/as_of_s_unprovable`、livez P99 198.8 ms）；governance 功能正确（`windowClamped=true/effectiveHours=720`、二次 agents 13.9 ms 缓存命中）但 livez P99 **240.7 ms ≥ 200 ms**。
5. 全程 `confirmed_stall` **0 次**（R2 为 4 次、R3 为 0）、泄漏临时 ZIP **0 个**、`RestartCount=0`、`OOMKilled=false`、`webui-replace=0`；`39fa8985` 的功能修复与导出切片改进验证有效，但 `ASPG-08` 冷 `access-map`、`ASPG-10` 主线程阻塞与多个阶段 livez P99、`ASPG-11` governance livez P99 仍未满足硬断言，故判定 **FAIL**。
