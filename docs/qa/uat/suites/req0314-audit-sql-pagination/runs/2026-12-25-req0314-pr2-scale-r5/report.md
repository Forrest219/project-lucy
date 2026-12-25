# REQ-0314 PR2 UAT 报告 — Retest R5：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-r5` |
| 执行时间 | 2026-12-25（UTC 07:48–08:28 构建、启动、采集与收尾） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `0b0c69f23b9896be363d11095f9cf3c4cc779730`（短 SHA `0b0c69f2`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-0b0c69f2`，ID `sha256:d07221587b616acdddba93a5d529c7fd1b0406b1345b66d77eacbf177ef04cc8`（5,580,633,110 B，linux/arm64；`/app/BUILD_REVISION` = `0b0c69f23b9896be363d11095f9cf3c4cc779730`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=0b0c69f23b9896be363d11095f9cf3c4cc779730`、`gitDirty=false`、`bundledKtxVersion=0.16.0`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — `ASPG-08` 与 `ASPG-09` 通过（`ASPG-08` 冷 30d `access-map` 200 @8,352.7 ms、livez P99 135.3 ms，前台 Chrome `E10`–`E18` 全 PASS；`ASPG-09` 清洁重建后字面即时 10 连调 P95 98.4 ms / livez P99 79.2 ms）。`ASPG-10` 6 项导出功能全部正确且卫生项全绿（临时 ZIP 0、`confirmed_stall` 0），但硬延迟断言未通过：turns CSV livez P99 **459.8 ms**（max 4,720.2 ms）；问询包 **5,394.6 ms**（livez P99 **4,794.9 ms**，未满足亚秒），根因是 `iterateInquiryPackCallRowsBatches` 的调用行查询仍执行 `SCAN access_log USING INDEX idx_al_ts` 全索引扫描（已直接 SQL 复现）。`ASPG-11` monitor 通过、governance 第 2 次通过（livez P99 193.6 ms）但第 1 次 218.4 ms 未过、reconciliation 两次均未过（300.0 / 1,162.6 ms）。按硬约束 8 如实判定 **FAIL**。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 镜像与构建披露

| 项 | 实测 |
| --- | --- |
| 构建命令 | `docker --context=default buildx build --builder default --load --platform linux/arm64 --build-arg KTX_VERSION=0.16.0 --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 --build-arg LUCY_GIT_SHA=0b0c69f23b9896be363d11095f9cf3c4cc779730 --build-arg LUCY_GIT_DIRTY=0 -t project-lucy:uat-req0314-pr2-0b0c69f2 .`（`BUILD_EXIT=0`，07:48:11Z → 07:57:10Z） |
| 缓存命中 | **18 个步骤 `CACHED`**（`#8`–`#25`：supervisor 构建 + stage-1 3/20–13/20，含 apt、ktx CLI、补丁、groupadd、uv）。**未命中**：14/20 `ktx-runtime`（237.7 s；pypi 60 s 超时后清华镜像）、15/20 `COPY package.json`、16/20 根 `npm ci`、17/20 `COPY webui/package.json`、18/20 `npm --prefix webui ci`、19/20 `COPY . .`、20/20 最终 Vite 构建（34.9 s），及镜像导出（201.9 s）。命令严格按规定的暖缓存命令执行。 |
| 镜像校验 | `/app/BUILD_REVISION` = `0b0c69f23b9896be363d11095f9cf3c4cc779730`；镜像 `sha256:d07221587b61…`，arm64，5,580,633,110 B |
| `/api/health` | `gitSha=0b0c69f2…`、`gitDirty=false`、`lucyVersion=0.44.2`、`bundledKtxVersion=0.16.0`、`status=degraded`（`policy.healthy=false`，`degradedAgents=[demo_agent,east_agent]`，与复用卷 partial 授权夹具一致） |
| Compose 覆盖 | `image: project-lucy:uat-req0314-pr2-0b0c69f2` + `pull_policy: never`（`lucy` 与 `lucy-data-init` 均设置）；`lucy-data-init` 改为 no-op；`cpus: "2.0"`、`mem_limit: "2g"`、`memswap_limit: "4g"`；端口 `55291:5174`、`57991:7879`。Compose v5.5.0 的 `run` 子命令无 `--no-build` 参数，`run` 依赖镜像钉死与 `pull_policy: never`；`up -d` 使用 `--no-build`。 |

### 1.2 复用卷、认证重置与启动

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；仅重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`；`security.sqlite` 的 `bootstrap_state` 置 `open`，删除 `admin_sessions` 1 条、`pending_operations` 1 条、`auth_rate_buckets` 1 条并 WAL checkpoint；`audit.sqlite` 未触碰（重置前后 `stat` 均为 `1477345280:1798183343420`，`auditSqliteUntouched=true`）。临时 bootstrap token 引导临时 owner `uatowner-pr2r5`：**200 @16,374.0 ms**（冷启动高负载下），`/api/auth/me` 200、`/api/auth/status` 200（mode=required）。会话 Cookie 落盘于 `security.sqlite`，跨后续容器重建持续有效。
- 首次启动（`up -d --no-build`，2026-12-25T07:57:58Z）：容器 `RestartCount=0`，但 WebUI 冷启动耗时 79 s，触发 supervisor `startup_deadline` 两次（07:59:53Z pid 362→995、08:01:03Z pid 995→1615，日志 `webui-replace=4` 行 = 2 对 TERM/started）；第 3 代稳定。随后为恢复确定性预热日志执行 3 次外部 `up -d --no-build --force-recreate --no-deps lucy`（08:04:08Z、08:12:02Z、08:25:57Z）；后续重建均未再触发 `startup_deadline`（`webui-replace` 保持 4 行，`webui-exit` 共 5 行 = 2 次 startup_deadline + 3 次外部重建 `instance_stop`）。
- 预热日志：首次前三代因冷 tsx 编译 + 主机争抢导致 `audit-sources` worker 15 s 超时（静默吞错），未产生预热日志；期间两次人工诊断探针 `GET /api/admin/audit/sources` 返回 503 `AUDIT_QUERY_BUSY`（15.6 s / 15.2 s，仅诊断，不计入正式用例）。清洁重建后获得预热日志：08:12:53.620Z `startup prewarm ready in 4501ms`；08:26:46.101Z `startup prewarm ready in 5613ms`。

### 1.3 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000`（cgroup `cpu.max=200000 100000`） |
| `Memory` | `2147483648`（2 GiB） | `2147483648`（cgroup `memory.max=2147483648`；`MemorySwap=4294967296`） |
| `RestartCount` / `OOMKilled` | `0` / `false` | **0 / false**（全程） |
| RSS | ≤ 2 GiB | 约 459.9–675.2 MiB / 2 GiB |

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天（720h） | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns` / `inferred_turns` | 30,000 / 3,773 |
| `auth_failure_log` | **500** |
| `access_log.ledger_seq` / `role_ids` / `association_status` 非空 | **0 / 0 / 0** |
| `access_trace_span` | **0** 行 |
| `sqlite_stat1` | **52** 行（未手动重跑 `ANALYZE`） |
| 必需索引 | `idx_al_assoc_ts` ✅、`idx_als_ts` ✅、`idx_al_ledger_seq` ✅、`idx_al_monitor_field` ✅（7 张相关表显式索引合计 **41** 个，与 R4 一致） |

**`EXPLAIN QUERY PLAN`**（1M 库、容器内只读 `better-sqlite3` 直接执行）：

| 查询 | 计划（实测） | 结果 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SCAN als` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 行 | 1,528.7 ms |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_client_ip_ts (ANY(client_ip) AND ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY 1` + `SEARCH als USING INDEX idx_als_log` + `USE TEMP B-TREE FOR GROUP BY` | 8 行 | 1,044.4 ms |
| `INQUIRY_PACK_REPORTED_TURN_INSERT_SQL` | `SEARCH access_log USING COVERING INDEX idx_al_lucy_turn_id (lucy_turn_id=?)` + `USING INDEX sqlite_autoindex_inquiry_pack_turn_ids_1 FOR IN-OPERATOR` | 8 changes | **1.6 ms** |
| `INQUIRY_PACK_INFERRED_TURN_INSERT_SQL` | `SCAN ital` + `SEARCH t USING PRIMARY KEY (id=?)` | 0 changes | 56.8 ms |
| **`INQUIRY_PACK_CALL_ROWS_SQL`**（R5 残留瓶颈） | **`SCAN access_log USING INDEX idx_al_ts`** + `SEARCH m USING PRIMARY KEY (access_log_id=?)` | 8 行（temp 匹配集 8 行） | **16,698 ms 冷 / 727 ms 暖** |

- 两条 audit-sources SQL 均**无 `SCAN access_log`**；R4 新增的 reported turn INSERT 命中覆盖索引（1.6 ms）；R4 `turnId` 快路径本身已验证生效（`conversation_turns.turn_id` PK 精确查找）。
- **R5 新增发现**：`export-inquiry-pack` 的调用行查询（`SELECT access_log.* FROM access_log JOIN temp.inquiry_pack_matched_ids m ON m.access_log_id = access_log.id WHERE 1=1 ORDER BY ts DESC, id DESC LIMIT @limit`）在 SQLite 中选择从 `idx_al_ts` 反向扫描 `access_log` 以满足 `ORDER BY`，再逐行探测 8 行临时匹配表的 PK，导致对 1,000,000 行索引的全量遍历，且在主线程同步执行。直接 SQL 冷 16,698 ms、暖 727 ms；服务端请求 5,388.6 ms、livez 尖峰 4,794.9 ms。R4 报告归因于 `auditTurnExportBatches` 非 SQL 回退的 8 s 阻塞已由 `0b0c69f2` 消除（R4 13,306.9 ms → R5 5,394.6 ms），剩余 5 s 为本查询计划问题。
- 夹具授权观察（不重灌、不改夹具）：复用卷 `grant.state=partial`（`demo_agent` / `east_agent` `role_resolution_failed`），图节点 **0**、小时明细 **0 行**；`ledger_seq` 与 `role_ids` 全空。`audit.sqlite` 大小保持 1,477,345,280 B，`access_log` 仍为 1,000,000 行。

## 3. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **PASS** | 正式 API 臂（08:13:20Z 冷容器）：冷 `GET /api/admin/access-map?window=720h` **200 @ 8,352.7 ms**（R4 为 503 @20,748.9 ms）；暖 **200 @ 21.6 ms**；`view=table` **200 @ 4,835.3 ms**；0 次 503；`nodes=0/edges=0/detail.rows=0`。100 ms livez 采样 136 点、0 非 200，P50 9.0 / P95 71.9 / **P99 135.3** / Max 178.8 ms。真实前台 Chrome `E10`–`E18` 全 PASS（详见 §4），`pageerror=0`、`console.error=2`（均为 `E13` 预期 400）、非预期 0。E12 实时冷 30d 点击 200（23,732 ms 浏览器 / 23,658 ms 页面 API / 服务端 23,612.8 ms），仅距 30 s worker 超时约 6.4 s。 |
| `ASPG-09` | **PASS**（最终清洁重建） | 首次清洁重建字面即时（08:12:53Z 预热 4,501 ms，+3.06 s）：全 200、`defaulted=true`、结构一致 `{connections:2, schemas:1, topTables:4, deniedTables:4, tables==topTables}`，但 `callMs [466.8,17.5,10.4,11.9,23.2,21.6,87.4,21,203.5,12.7]`，**P95 466.8 ms ≥ 200**、livez P99 243.8 ms（诊断收集器注销风暴 + 主机负载 8.5）。最终清洁重建字面即时（08:26:46Z 预热 5,613 ms，+7.71 s）：全 200、`defaulted=true`、结构一致，`callMs [98.4,11.3,62.4,8.6,8.2,5.6,7.4,8.1,8.4,6.8]`，**P95 98.4 ms**；livez 12 点 0 非 200，**P99 79.2 ms**；32 天守卫两次均 **400 `AUDIT_TIME_RANGE_EXCEEDED`**（`detail={maxDays:31, requestedDays:32}`）；`EXPLAIN` 无 `SCAN access_log`。TTL 内复测（+9.04 s）：全 200，`callMs` P95 **30.4 ms**，livez P99 **64.3 ms**。 |
| `ASPG-10` | **FAIL** | 6 项导出功能全部 **PASS**（§3.1）：turns CSV 200（33,773 行，SHA-256 与 R3/R4 相同）、v1 `includeProtocol=1` 200（>10,000 行、ZIP/manifest 5/5 严格一致）、v1 默认 200（5/5 严格一致、`includeProtocol=false`）、v2 diagnostic 200（2/2 一致、as-of S 字段齐全）、问询包 200（ZIP 有效，`turns.csv` 1 行 + `calls.csv` 8 行，ZIP SHA-256 与 R4 相同）、64 MiB `413` 守卫中文指引正确；临时 `/tmp/lucy-audit-export-*.zip` 全程 **0**；`confirmed_stall=0`、`RestartCount=0`、`OOMKilled=false`。但 livez/亚秒硬断言失败：**turns CSV livez P99 459.8 ms**（max 4,720.2 ms）；**问询包 5,394.6 ms**（livez P99 **4,794.9 ms**，>1 s）。其余 4 阶段 livez P99 全部达标：147.1 / 155.4 / 119.6 / 173.1 ms。 |
| `ASPG-11` | **FAIL** | `monitor/field` 两次均 **PASS**：未绑域 200 @24.9 ms（`bound:false`）、临时域 `uat-pr2-r5-tmp` 绑定调用 200 @917.1 ms（`bound:true`、`rows:[]` 合法）、livez P99 44.0 / 93.7 ms、配置精确还原（`configAfterMatchesBefore=true`）。`governance`：尝试 1 `overview?hours=1000` 200 @20,269.4 ms、`agents?hours=720` 20,183.9 → 120.3 ms，livez 313+ 点 0 非 200、**P99 218.4 ms ≥ 200**（FAIL）；尝试 2（清洁重建后）overview 200 @20,221.1 ms、agents 8,265.3 → 347.8 ms，`windowClamped=true`、`effectiveHours=720`、livez **P99 193.6 ms**（PASS）。`reconciliation/usage?hours=168&mode=diagnostic`：两次均 200、`asOfProof` 结构完整（`v2p5-1`、`seqUpperBound=15`、4 维、`missingTotal=65,329`）、`diagnosticIncomplete={status:"diagnostic_incomplete",reason:"as_of_s_unprovable"}`（夹具 `ledger_seq` 全 NULL 的预期 fail-closed），但 livez P99 **300.0 ms**（尝试 1，max 1,989.7 ms）/ **1,162.6 ms**（尝试 2，单点尖峰与诊断收集器 SIGKILL 时刻重合）均未达标。 |

### 3.1 `ASPG-10` 导出明细

> `服务器耗时` 取自容器日志 `responseTime`；`客户端 TTFB` 为响应头到达耗时，`客户端总耗时` 含响应体读取。ZIP/CSV 已在临时目录校验后删除，仅保留计数与哈希。

| 导出 | 状态 | 服务器耗时（ms） | 客户端 TTFB（ms） | 客户端总耗时（ms） | 结果 |
| --- | --- | --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720` | **200** | 102,377.0 | 4,942.0 | 102,418.4 | CSV **33,773** 数据行 / 26 列 / 12,974,037 B / SHA-256 `c8fd28ac6b2762f403aa35efddbc0fc9a82cf1a347d6b2590f5f0265450f3c8c`（与 R3/R4 同哈希） |
| v1 `export-pack?since=72h&until=now&includeProtocol=1` | **200** | 41,424.3 | 41,228.6 | 41,432.6 | ZIP 12,045,468 B / SHA-256 `ae7babca990a0dfb533e7f7fdbd4b7ed517fcca880d76c4244a7b34cefef6dc7`；`testzip()=null`；`access_log.csv` **32,824** 行（>10,000）；manifest v1 5 个文件 SHA-256 **全部 `matchStrict=true`**；`includeProtocol=true`；`linkedHandshakeRowCount=0` |
| v1 `export-pack?since=72h&until=now`（默认，未传 `includeProtocol`） | **200** | 39,022.5 | 38,757.8 | 39,032.4 | ZIP 12,042,377 B / SHA-256 `6450a05a236bbfeca78b89a79fef74b9c46159dee8fb2ebc5f7f2caafcb98c70`；`testzip()=null`；**32,816** 行（>10,000）；manifest 5 个文件全部 `matchStrict=true`；`includeProtocol=false`；实跑 `loadLinkedHandshakeRowsByTurnIds` 路径 |
| v2 `export-pack-v2?from=72h&until=now&mode=diagnostic&confirmDiagnostic=true` | **200** | 16,411.4 | 16,402.9 | 16,418.8 | `testzip()=null`；`x-lucy-audit-upper-seq`=14；`asOf=14`、`ledgerUpperSeq=14`、`spans={ledgerUpperSeq:14, unsequenced:0}`、`projectionComplete=true`、`scopeComplete=false`、`combinedComplete=false`、`integrityVerification={fileHashOk:true, relationCheckOk:true}`、`diagnosticIncomplete` 32,819 项；`calls-v2.csv`/`turns.csv` 2 个文件哈希 `matchStrict=true` |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | **200** | 5,388.6 | 5,394.6 | 5,395.5 | ZIP 4,625 B / SHA-256 `9cd5d38e4a1d0e4d6ff1721b419f8dbf5e17a715ee00d1c75333e4ac74cfe63e`（与 R4 相同）；`testzip()=null`；`turns.csv` 769 B（1 数据行）+ `calls.csv` 3,646 B（8 数据行）；**未达亚秒** |
| 30 天 `export-pack?since=30d&until=now&includeProtocol=1`（64 MiB 守卫） | **413** | 219,130.9 | 219,137.9 | 219,138.4 | `ERR_AUDIT_EXPORT_TOO_LARGE`：`导出内容超过 67108864 字节上限（约 64 MiB），请按时间切片缩小筛选范围后重试`；未生成本地文件，临时 ZIP 计数不变 |
| 临时 ZIP / 内存 / 进程卫生 | — | — | — | — | `/tmp/lucy-audit-export-*.zip`：before 0 → afterTurns 0 → afterV1Proto 0 → afterV1Default 0 → afterV2 0 → afterInquiry 0 → after413 0 → final **0**；`docker stats` RSS：675.2 → 463.3 → 583.6 → 482.8 → 459.9 → 528.3 → 466.2 → 465.5 MiB / 2 GiB；`RestartCount=0`、`OOMKilled=false` |

**各阶段 100 ms `/api/livez` 采样**（采样器独立进程）：

| 阶段 | 采样数 | 非 200 | P50 | P95 | P99 | Max | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| turns CSV | 825 | 0 | 30.0 | 209.0 | **459.8** | 4,720.2 | **FAIL** |
| v1 `includeProtocol=1` | 412 | 0 | 7.1 | 82.5 | **147.1** | 188.6 | PASS |
| v1 默认 | 389 | 0 | 6.8 | 76.8 | **155.4** | 199.9 | PASS |
| v2 diagnostic | 169 | 0 | 7.2 | 67.4 | **119.6** | 162.6 | PASS |
| 问询包 | 11 | 0 | 22.0 | 4,794.9 | **4,794.9** | 4,794.9 | **FAIL** |
| 64 MiB `413` | 2,130 | 0 | 11.6 | 98.8 | **173.1** | 420.1 | PASS |

- **问询包残余诊断**：容器日志 `08:18:58.832Z` 收到请求，`08:19:04.156Z` 才出现下一条进程日志（5.32 s 事件循环阻塞），`responseTime=5,388.6 ms`；livez 同步出现 4,794.9 ms 单点。直接 SQL 证实 plan 为 `SCAN access_log USING INDEX idx_al_ts` + `SEARCH m USING PRIMARY KEY (access_log_id=?)`，对 8 行结果遍历 ~100 万索引项。`auditTurnExportBatches` 的 `turnId` 快路径（R4 修复）确已生效：`turns.csv` 生成不再是瓶颈；ZIP 内容与 R4 字节一致（哈希未变），证明无功能回归，但亚秒与 livez 断言未过。
- **turns CSV 阻塞**：102,377.0 ms（R4 40,475.1 ms）期间日志持续出现 1–6 s 无输出间隔，livez 尖峰 4,720.2 / 1,155.1 / 875.9 / 864.8 ms；受主机 CPU 争抢（10 vCPU load 5–8.7、cgroup 2C 限流、诊断收集器 10 s 周期 SIGKILL 重启风暴）显著放大。批次已收紧至 30 行（R4 改动），但单请求 CPU 总量与外部争抢使尾延迟仍超 200 ms。

### 3.2 `ASPG-11` 观测与最终日志审计

- `monitor/field` 100 ms livez：尝试 1 17 点、0 非 200、P50 6.2 / P95 44.0 / **P99 44.0**；尝试 2 P99 93.7 ms；配置精确还原。
- `governance` 100 ms livez：尝试 1 385 点、0 非 200、P50 15.9 / P95 163.4 / **P99 218.4** / Max 367.5（FAIL）；尝试 2 283 点、0 非 200、P50 9.9 / P95 124.3 / **P99 193.6** / Max 233.1（PASS）。`overview?hours=1000` 两次均 `windowClamped=true`、`effectiveHours=720`、`windowHours=720`；`agents` 二次调用命中 30 s 缓存（8,265.3 → 347.8 ms；尝试 1 20,183.9 → 120.3 ms）。
- `reconciliation/usage?hours=168&mode=diagnostic` 100 ms livez：尝试 1 109 点、0 非 200、P50 28.7 / P95 160.2 / **P99 300.0** / Max 1,989.7（FAIL）；尝试 2 60 点、0 非 200、P50 6.1 / P95 66.2 / **P99 1,162.6**（单点尖峰 08:27:52.412Z，紧邻诊断收集器 `08:27:45Z` / `08:27:55Z` SIGKILL）；两次 `asOfProof` 结构完整且 `diagnosticIncomplete` 为预期 fail-closed 披露。
- 全程容器日志（全代次实时光标日志 + 终态 `docker compose logs`）`grep -c confirmed_stall` = **0**；`webui-replace` = **4**（首次冷启动 2 对 startup_deadline，其后 0）；`webui-exit` = 5（2 次 startup_deadline + 3 次外部重建 instance_stop）；无 OOM 记录；`RestartCount=0`、`OOMKilled=false`。
- `monitor/field` 临时域配置写入与还原均 200，`configAfterMatchesBefore=true`，无残留。

### 3.3 R1 → R2 → R3 → R4 → R5 对比

| 场景 | R1（`d561b96b`） | R2（`74fc44bd`） | R3（`c4b1d93b`） | R4（`39fa8985`） | R5（`0b0c69f2`） |
| --- | --- | --- | --- | --- | --- |
| ASPG-08 冷 30d access-map | 3/3 次 503 @10,635–15,860 ms | 200 @8,150.4 ms（暖 9.5 / table 3,136.4） | 503 @20,483.2 ms；暖 200 @9,383.8；table 200 @5,872.5 | 503 @20,748.9 ms；暖 503 `AUDIT_QUERY_BUSY` @5,495.8；table 200 @18,816.2 | **200 @8,352.7 ms**；暖 21.6；table 200 @4,835.3 |
| ASPG-08 livez P99 | 356.7 ms | 119.9 ms | 229.7 ms | 255.9 ms | **135.3 ms** |
| ASPG-08 浏览器 E12 30d 图 | — | — | 200 @20,003 ms（擦线） | 503 @20,489 ms | **200 @23,732 ms**（冷实时，距 30 s 超时约 6.4 s） |
| ASPG-08 浏览器 E12_table 30d 表 | — | — | 实时两次 503；缓存后 200 @1,964 | 200 @7,467（直达 URL） | **200 @15,099 ms**（实时 Tab 点击） |
| ASPG-09 默认 10 连调 | 全 miss，P95 6,431 | 全 200；严格 P95 3,504 | 全 200；严格 P95 369（复测 296.2） | 字面即时 P95 278.1；TTL 内复测 67.7 | 首次 466.8（环境）；**最终字面 P95 98.4**；复测 30.4 |
| ASPG-09 / livez P99 | — | 123.4 ms | 113.6 ms（复测 132） | 235.8 ms（复测 72.5） | **79.2 ms**（复测 64.3） |
| ASPG-10 turns CSV | 200 @36,712.8 ms | 200 @25,195.5 ms | 200 @42,355.2 ms | 200 @40,475.1 ms（尖峰 2,870.8） | 200 @102,377.0 ms（尖峰 4,720.2；33,773 行同哈希） |
| ASPG-10 v1 export-pack | 中断 + 泄漏 2.37 MB ZIP | 仍被杀（泄漏 10.1 MB + 4.97 MB） | 200 includeProtocol 60,555.4 / 默认 22,869.4（33,448 行） | 200 includeProtocol 30,943.3 / 默认 29,523.3（33,120 行） | **200** includeProtocol 41,424.3 / 默认 39,022.5（32,824 / 32,816 行；manifest 全匹配） |
| ASPG-10 v2 export-pack-v2 | 未执行 | 200 @12,356.3，阻塞 9.79 s | 200 @4,426.2，0 stall | 200 @8,321.8，livez P99 70.7 | **200 @16,411.4，livez P99 119.6**，0 stall |
| ASPG-10 问询包 / 413 | 未执行 | 问询包 200 @1,594.1；413 @205,681.9 | 问询包 200 @5,175.2（4,520 ms 尖峰）；413 @224,581 | 问询包 200 @13,306.9（livez 8,009.9 ms 超时 + 3,076.8）；413 @158,814.1（P99 242.8） | 问询包 **200 @5,394.6（livez 4,794.9；残余 `idx_al_ts` 扫描）**；413 @219,130.9（livez P99 **173.1**，通过） |
| ASPG-10 livez P99 | — | 阶段最高 1,200.3 ms | 全程 1,169.6 ms（阶段 280–1,450） | 阶段 209.3–8,009.9 ms（仅 v2 达标） | 阶段 **147.1 / 155.4 / 119.6 / 173.1 达标**；turns 459.8 / 问询 4,794.9 未达 |
| ASPG-11 monitor bound | 200 @15,759.8（触发 stall） | 503 @30,141.3（两次） | 200 @877.5；livez P99 26.8 | 200 @592.7；livez P99 21.4 | **200 @917.1；livez P99 44.0 / 93.7**；配置精确还原 |
| ASPG-11 governance | 挂起 26.8 s 触发 stall | 200 @21,551；agents 20,988.5 / 1,082.1；livez 527 | 200 @20,219.1；agents 20,243.9 / 371.2；livez 325.1 | 200 @20,083.1；agents 12,827.2 / **13.9**；livez 240.7 | 尝试 1 200 @20,269.4；agents 20,183.9 / 120.3；livez 218.4；尝试 2 200 @20,221.1；agents 8,265.3 / 347.8；**livez 193.6** |
| ASPG-11 reconciliation | 挂起 15.9 s 触发 stall | 挂起 21,520.9、stall、停机 15 分 42 秒 | 200 @6,678；livez 270.5；as-of 有效 | 200 @5,494.9；livez **198.8**；as-of 有效 | 尝试 1 200 @13,000.5；livez 300.0；尝试 2 200 @6,490；livez 1,162.6（单点）；as-of 有效 |
| 全程 `confirmed_stall` | 4 | 4（+停机 15 分 42 秒） | 0 | 0 | **0** |
| 泄漏临时 ZIP | 1 | 2 | 0 | 0 | **0** |

## 4. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror=0`；`console.error` 共 2 条，均为 `E13` 非法 `window=bogus` 预期 400（初始 + 重试），非预期 0。E12 前显式等待超过 access-map 60 s 缓存 TTL，确保 30 天点击为**实时冷请求**。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 页面 API 耗时（ms） | 独立同窗 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访；空节点图态 + 常驻决定行 | **PASS** | **4902** | 3409 | 独立 API **75**（暖） | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 筛选空态，无错误横幅 | **PASS** | **1134** | 1095 | 独立 API **13.4** | `05a-access-map-filter-empty.png` |
| `E12` | 点击「近 30 天」实时冷切 `window=720h` → 200 并渲染决定行 | **PASS** | **23732** | 23658 | 独立 API **869.7**（暖） | `02-access-map-30d.png` |
| `E12_table` | 30 天数据表实时 Tab 切换 → 200，0 行空态 + 决定行 | **PASS** | **15099** | 15007 | 独立 API **263.9**（暖） | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + `access-map-error-retry`（重试再 400） | **PASS** | **1150** | 420（400） | —（页面 400 + 重试 400） | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` | **PASS** | **1353** | 997 | 独立 API **81.8** | `05b-access-map-filter-table-empty.png` |
| `E15` | 30 天 >5 万行拓扑与小时明细（夹具 partial → 0 节点/0 行；零错误加载） | **PASS** | 表 **15099** / 图 **23732** | 15007 / 23658 | 独立 API 869.7（图）/ 263.9（表） | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1），基底取自实时 200 响应（grant=partial，`truncatedBefore=false`，`routeHits=1`） | **PASS（受控）** | **2476** | 未发真实 API（route） | — | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、筛选/Layer/审计深链控件组（30d 选中） | **PASS** | 同 `E12` **23732** | 23658 | 869.7 | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 覆盖率 / 计数 / 截断标志 / 上限说明 | **PASS** | 同 `E12` **23732** | 23658 | 869.7 | `01`、`02`、`02b`、`03` |

- `E10`/`E11`/`E14`：默认 168h 与筛选空态正常；`E11` 空态文案「当前筛选范围内没有匹配的关系。」；`E14` 空态文案「当前窗口与筛选下没有调用明细。…」。
- `E12`：服务端日志 `GET /api/admin/access-map?window=720h` 200 @23,612.8 ms（实时冷构建；`nodes=0`、`edges=0`、`truncated=false`、`meta.truncation={truncated:false,columns:[]}`）；`02-access-map-30d.png` 为正常渲染态（非 R4 的 503 错误态）。页面记录 30 天窗口 `2026-11-25… ~ 2026-12-25…` 与常驻决定行。
- `E12_table`：在 E12 成功页直接点击「数据表」Tab（非直达 URL 回退），服务端 200 @14,898.5 ms，`detail.rows=0`、`totalRowCount=0`，渲染 `access-map-table-empty` 与常驻决定行；`02b-access-map-30d-table.png`。
- `E16` 受控注入说明：真实 30 天在复用卷夹具授权面 `partial` 下节点 0、明细 0 行，无法自然触发截断；通过 `page.route` 在实时 200 响应基底上注入列截断与小时明细截断，页面同时渲染 `access-map-truncation-notice`（`图列节点超过上限（每列最多 24 个）… Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `access-map-detail-truncation-notice`（`小时明细共匹配 2001 条，超过单页上限 2000 条…当前页展示 1 条。`）并渲染 1 行明细。
- `E17`：`access-map-window` 选中「近 30 天」； `access-map-layer` / `access-map-inquiry-kind` / `access-map-access-grade` / `access-map-agent-filter` / `access-map-connection-filter` 均在；审计深链 `href=/admin/audit?view=calls&hours=720&inquiryKind=management&accessGrade=exclude_connect`。
- `E18`：默认 168h（`E10`）与 30 天图/表（`E12`/`E12_table`）均渲染 `access-map-resident-line`（关联口径、窗口起止、快照覆盖率、`config … · policy …`）；`E16` 覆盖截断提示与上限说明。

## 5. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 23732 ms | 23658 ms |

> 代表值：前台 Chrome 成功渲染项中最大浏览器耗时 `23732 ms`（`E12` 实时冷切 30 天图）与同窗口页面 API `23658 ms`（服务端 `responseTime` 23,612.8 ms）；独立同窗 API 暖缓存 `869.7 ms`。`E10` 默认 168h 首访 `4902 ms / 3409 ms`（独立暖 API `75 ms`）；`E12_table` 30 天数据表实时 Tab `15099 ms / 15007 ms`（独立暖 API `263.9 ms`）。全量范围：浏览器成功项 `1134–23732 ms`（`E13` 400 错误态 `1150 ms`；`E16` 受控 `2476 ms`），独立 API `13.4–869.7 ms`，详见 §4。数值不含千分位逗号。

## 6. 观察项（供后续排期与判定说明）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-R5-01` | P1 | `ASPG-10` 问询包残余阻塞：R4 `turnId` 快路径已消除 `auditTurnExportBatches` 的 8 s 非 SQL 回退（13,306.9 → 5,394.6 ms），但 `iterateInquiryPackCallRowsBatches` 的调用行查询仍计划为 `SCAN access_log USING INDEX idx_al_ts` + 8 行 temp 匹配表 PK 探测，主线程同步遍历 1M 索引项；请求 5,388.6 ms、livez P99 4,794.9 ms，未达亚秒/200 ms 硬断言。ZIP 哈希与 R4 字节一致，无功能回归。 |
| `OBS-PR2-R5-02` | P1 | `ASPG-10` turns CSV：200、33,773 行、哈希不变、临时 ZIP 0；但服务端 102,377.0 ms、livez P99 459.8 ms / max 4,720.2 ms（R4 40,475.1 / 354.1）。v1/v2/413 四阶段 livez P99 全部达标（147.1 / 155.4 / 119.6 / 173.1 ms）。 |
| `OBS-PR2-R5-03` | P1 | `ASPG-11`：monitor 两次通过（livez P99 44.0 / 93.7 ms，配置精确还原）；governance 尝试 2 通过（193.6 ms），尝试 1 218.4 ms 未过；reconciliation 两次均未过（300.0 / 1,162.6 ms，尝试 2 单点尖峰与诊断收集器 SIGKILL 重合），as-of S 证明结构两次均完整且按预期 fail-closed 披露。 |
| `OBS-PR2-R5-04` | 环境 | 宿主并非空闲：10 vCPU load 5.0–8.7，同机 `doris-lab-2014-be-1/fe-1` 一度占用 246%/144%，容器 2C cgroup 明显限流（`nr_throttled 2684`、`throttled_usec 775 s`）；诊断收集器 10 s 周期大量被 10 s 超时 SIGKILL（08:06–08:11、08:15–08:16、08:27 等）。首次冷启动两次触发 supervisor `startup_deadline` 替换；`audit-sources` worker 首次因 15 s 超时未产出预热日志（两次人工诊断探针 503）。清洁重建后预热 4,501 / 5,613 ms，`RestartCount` 始终 0。 |
| `OBS-PR2-R5-05` | 运维 | Compose v5.5.0 `docker compose run` 不支持 `--no-build`；`run` 未传该参数，改由镜像钉死 + `pull_policy: never` 防重建；`up -d --no-build` 按规范传入。所有启动/重建均未重新灌卷。 |
| `OBS-PR2-R5-06` | 性能 | `E12` 实时冷切 30 天图 23,612.8 ms，仅距 30 s `access-map` read-worker 超时约 6.4 s（API 臂冷调用为 8,352.7 ms）；在高负载下余量偏小，建议后续关注 `idx_al_ts` 冷读与 30 天 worker 预算。 |
| `OBS-PR2-R5-07` | 夹具/披露 | `E16` 截断披露使用受控 `page.route` 注入（基底为实时 200 响应，grant=partial、`truncatedBefore=false`、`routeHits=1`）。`E12_table` 为 E12 成功页上的实时 Tab 点击。 |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（exit 0；容器与网络删除）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件、ZIP 解包目录与日志）。
- 本目录 `report.md`、`evidence.json` 与 7 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部 **9** 个文件（`report.md`、`evidence.json`、7 张截图）扫描，**0 findings**。

## 8. 判定

**FAIL**。按硬约束 8 如实判定，不放宽任何硬断言：

1. `ASPG-08`：**PASS** — 冷 30d `access-map` 200 @8,352.7 ms（R4 503 @20,748.9 ms），暖 21.6 ms、table 4,835.3 ms，livez P99 135.3 ms；真实前台 Chrome `E10`–`E18` 全部 PASS（E12 实时冷切 200 @23,732 ms），`pageerror=0`、非预期 console error 0。
2. `ASPG-09`：**PASS**（最终清洁重建）— 字面即时 10 连调全 200、`defaulted=true`、结构一致，P95 **98.4 ms**、livez P99 **79.2 ms**；TTL 内复测 P95 30.4 ms / livez P99 64.3 ms；32 天守卫 400、无 `SCAN access_log`；首次尝试 466.8 ms 系主机争抢下的诊断收集器风暴，已如实披露。
3. `ASPG-10`：**FAIL** — 6 项导出功能全部通过、ZIP/manifest SHA-256 与 as-of S 字段齐全、临时 ZIP 0、`confirmed_stall` 0、RSS 有界；但 turns CSV livez P99 **459.8 ms ≥ 200 ms**，问询包 **5,394.6 ms**（livez P99 **4,794.9 ms**，未达亚秒），根因为 `iterateInquiryPackCallRowsBatches` 调用行查询的 `SCAN access_log USING INDEX idx_al_ts` 全索引扫描。
4. `ASPG-11`：**FAIL** — monitor 通过（livez P99 44.0 / 93.7 ms、配置精确还原）；governance 尝试 2 通过（193.6 ms）但尝试 1 未过（218.4 ms）；reconciliation 两次均未过（300.0 / 1,162.6 ms），as-of S 证明与预期 fail-closed 披露正确。
5. 全程 `confirmed_stall` **0 次**、泄漏临时 ZIP **0 个**、`RestartCount=0`、`OOMKilled=false`；`0b0c69f2` 对 access-map 未确认扫描与 `turnId` 问询包的修复均已验证有效（`ASPG-08` 与问询包 13.3 s → 5.39 s），但问询包调用行查询计划、turns CSV livez 尾延迟及 `ASPG-11` reconciliation livez 尾延迟仍未满足硬断言，故判定 **FAIL**。
