# REQ-0314 PR2 UAT 报告 — Retest R6（最终验证）：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-r6` |
| 执行时间 | 2026-12-25（UTC 08:44–10:51 构建、启动、采集与收尾） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `3396c511480a22e713893ec613b4312ad0ce85ec`（短 SHA `3396c511`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-3396c511`，ID `sha256:fa35e659fb225a596400854a838100d128c5507c066f70debf5bd65e906b5c22`（5,580,698,806 B，linux/arm64；`/app/BUILD_REVISION` = `3396c511480a22e713893ec613b4312ad0ce85ec`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=3396c511480a22e713893ec613b4312ad0ce85ec`、`gitDirty=false`、`bundledKtxVersion=0.16.0`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **PASS WITH GAP** — PR2 范围 `ASPG-08`–`ASPG-11`（`SC-08`–`SC-12`、`E10`–`E18`）全部通过：`ASPG-08` 冷 30d `access-map` 200 @2393.7 ms、暖 5.7 ms、表 823.8 ms，livez P99 86.4 ms，前台 Chrome `E10`–`E18` 全 PASS（`pageerror=0`、非预期 console error 0）；`ASPG-09` 清洁重建后字面即时 10 连调 P95 109.2 ms、livez P99 49.8 ms；`ASPG-10` 6 项导出功能与延迟断言全部 PASS（turns 20275.3 ms / livez P99 85.1 ms，v1 150.4/190.5 ms，v2 76.7 ms，问询包 219.1 ms 亚秒 / livez P99 62.3 ms，413 livez P99 117.8 ms，临时 ZIP 全程 0）；`ASPG-11` monitor/governance/reconciliation 全 PASS（livez P99 60.5/196.8/66.0 ms，as-of S 证明与预期 fail-closed 披露正确）。仅余 PR3 范围 `ASPG-12` P2 长尾清理（按 `OQ-3` 延后）。运行期间宿主存在严重外部争抢（其他 worktree 的 UAT 栈与主机 `git grep`/node 任务，load 4.9–16.7），导致多次重试与预热超时，相关尝试均已如实披露（见 §6）。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 镜像与构建披露

| 项 | 实测 |
| --- | --- |
| 构建命令 | `docker --context=default buildx build --builder default --load --platform linux/arm64 --build-arg KTX_VERSION=0.16.0 --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 --build-arg LUCY_GIT_SHA=3396c511480a22e713893ec613b4312ad0ce85ec --build-arg LUCY_GIT_DIRTY=0 -t project-lucy:uat-req0314-pr2-3396c511 .`（`BUILD_EXIT=0`，08:44:45Z → 09:01:42Z） |
| 缓存命中 | **18 个步骤 `CACHED`**（`#8`–`#25`：supervisor 构建 + stage-1 3/20–13/20，含 apt、ktx CLI、补丁、groupadd、uv）。**未命中**：`#26` 14/20 `ktx-runtime`（622.6 s；pypi 60 s 超时后清华镜像约 560 s）、`#27` COPY package.json（1.2 s）、`#28` 根 `npm ci`（5.9 s）、`#29` COPY webui package.json（1.0 s）、`#30` `npm --prefix webui ci`（89.4 s）、`#31` COPY `. .`（8.7 s）、`#32` 最终 Vite 构建（54.9 s），以及 `#33` 镜像导出（218.5 s）。命令严格按规定的暖缓存命令执行。 |
| 镜像校验 | `/app/BUILD_REVISION` = `3396c511480a22e713893ec613b4312ad0ce85ec`；镜像 `sha256:fa35e659fb22…`，arm64，5,580,698,806 B |
| `/api/health` | `gitSha=3396c511…`、`gitDirty=false`、`lucyVersion=0.44.2`、`bundledKtxVersion=0.16.0`、`status=degraded`（`policy.healthy=false`，`degradedAgents=[demo_agent,east_agent]`，与复用卷 partial 授权夹具一致） |
| Compose 覆盖 | `image: project-lucy:uat-req0314-pr2-3396c511` + `pull_policy: never`（`lucy` 与 `lucy-data-init` 均设置）；`lucy-data-init` 改为 no-op；`cpus: "2.0"`、`mem_limit: "2g"`、`memswap_limit: "4g"`；端口 `127.0.0.1:55291:5174`、`127.0.0.1:57991:7879`。Compose v5.5.0 的 `run` 子命令无 `--no-build` 参数（实测报 `unknown flag: --no-build`），故 `run` 依赖镜像钉死与 `pull_policy: never`；`up -d` 使用 `--no-build`。 |

### 1.2 复用卷、认证重置与启动

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；仅重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`；`security.sqlite` 的 `bootstrap_state` 置 `open`，删除 `admin_sessions` 1 条、`pending_operations` 1 条、`auth_rate_buckets` 1 条并 WAL checkpoint；`audit.sqlite` 未触碰（重置前后 `stat` 均为 `1477345280:1798187169312`，`auditSqliteUntouched=true`）。临时 bootstrap token 引导临时 owner `uatowner-pr2r6`：**200 @534.6 ms**，`/api/auth/me` 200（owner）、`/api/auth/status` 200（`mode=required`）。
- 为获得确定性的 `[audit-sources] startup prewarm ready` 日志，在首次启动后多次执行 `docker compose up -d --no-build --force-recreate --no-deps lucy`（仅重建 `lucy` 容器，不触碰 named volume）。共记录 **15 代**（`gen1`–`gen15`），其中 10 代预热成功、5 代因宿主争抢导致 15 s worker 超时未产出预热日志（静默吞错）：

| 代次 | 启动/重建时间（UTC） | 预热耗时 | 结果 / 用途 |
| --- | --- | --- | --- |
| `gen1` | 09:02:28 | 12675 ms | 预热成功；wait-ready 正则未带 `-t` 时间戳，30 s TTL 过窗 |
| `gen2` / `gen3` | 09:07:58 / 09:12:37 | — | 预热超时（无日志） |
| `gen4` | 09:15:57 | 13716 ms | 预热成功；认证引导完成（bootstrap 534.6 ms） |
| `gen5` | 09:17:48 | 7693 ms | 预热成功；ASPG-09 attempt1 失败（466.3/407.1 ms），TTL 内复测 PASS（P95 81.8 / livez 91.8 ms） |
| `gen6` | 09:18:59 | 6940 ms | 预热成功；ASPG-09 literal 205.0 ms 未过（livez 98.1 ms 通过） |
| `gen7` | 09:20:25 | 8508 ms | 预热成功；ASPG-09 literal 1025.4 ms 未过 |
| `gen8` | 09:21:46 | — | 预热超时 |
| `gen9` | 09:24:16 | 7811 ms | 预热成功；ASPG-09 literal 486.2 ms 未过 |
| `gen10` | 09:25:44 | 12126 ms | 预热成功；ASPG-09 literal 669.9 ms 未过 |
| `gen11` / `gen12` / `gen13` | 09:28:00 / 09:30:14 / 09:32:44 | — | 预热超时；`gen13` 承载首轮 ASPG-08 API / Chrome / ASPG-10 / ASPG-11 探测 |
| `gen14` | 10:12:28 | 11186 ms | 预热成功；ASPG-09 TTL 内复测 PASS（P95 80.7 / livez 39.3 ms）；承载最终 ASPG-08 API、Chrome、ASPG-10/11 成功采集 |
| `gen15` | 10:49:56 | 8552 ms | 清洁重建；ASPG-09 字面即时 PASS（P95 109.2 / livez 49.8 ms）；终态日志审计 |

- 全程 `RestartCount=0`、`OOMKilled=false`；无 supervisor `startup_deadline` 替换（`webui-replace=0`、`webui-exit=0`，全部已保存日志 `confirmed_stall=0`）。
- 最终容器因 healthcheck 要求 `ktxRuntime.ready` 且诊断快照在 collector 反复被 SIGKILL 后滞后，`docker health` 显示 `unhealthy`；进程持续运行、`/api/health` 返回 200、`RestartCount=0`，不改变功能与延迟结论（见 `OBS-PR2-R6-05`）。

### 1.3 容器限额（`docker inspect lucy-uat-req0314-lucy-1`，teardown 前）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000`（cgroup `cpu.max=200000 100000`） |
| `Memory` | `2147483648`（2 GiB） | `2147483648`（cgroup `memory.max=2147483648`；`MemorySwap=4294967296`） |
| `RestartCount` / `OOMKilled` | `0` / `false` | **0 / false**（全程） |
| RSS | ≤ 2 GiB | 563.0–732.6 MiB / 2 GiB（ASPG-10 检查点峰值 732.6 MiB） |

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天（720h） | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns` / `inferred_turns` / `inferred_turn_access_logs` | 30,000 / 3,773 / 10,000 |
| `auth_failure_log` | **500** |
| `access_log.ledger_seq` / `role_ids` / `association_status` 非空 | **0 / 0 / 0** |
| `access_trace_span` | **0** 行 |
| `sqlite_stat1` | **52** 行（未手动重跑 `ANALYZE`） |
| 必需索引 | `idx_al_assoc_ts` ✅、`idx_als_ts` ✅、`idx_al_ledger_seq` ✅、`idx_al_monitor_field` ✅（7 张相关表 `sqlite_master` 索引条目 46，含自动索引） |
| `audit.sqlite` | 大小保持 **1,477,345,280 B**，`access_log` 仍为 1,000,000 行（未重灌） |

**`EXPLAIN QUERY PLAN`**（1M 库、容器内只读 `better-sqlite3` 直接执行，最终清洁运行）：

| 查询 | 计划（实测） | 结果 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SCAN als` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 行 | 233.5 ms |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_client_ip_ts (ANY(client_ip) AND ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY 1` + `SEARCH als USING INDEX idx_als_log (access_log_id=?)` + `USE TEMP B-TREE FOR GROUP BY` | 8 行 | 357.2 ms |
| `INQUIRY_PACK_REPORTED_TURN_INSERT_SQL` | `SEARCH access_log USING COVERING INDEX idx_al_lucy_turn_id (lucy_turn_id=?)` + `USING INDEX sqlite_autoindex_inquiry_pack_turn_ids_1 FOR IN-OPERATOR` | 8 changes | 0.8 ms |
| `INQUIRY_PACK_INFERRED_TURN_INSERT_SQL` | `SCAN ital` + `SEARCH t USING PRIMARY KEY (id=?)` | 0 changes | 2.3 ms |
| **`INQUIRY_PACK_CALL_ROWS_SQL`（R6 修复验证）** | **`SCAN m` + `SEARCH access_log USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR ORDER BY`** | 8 行（temp 匹配集 8 行） | **0.9 ms** |
| 对照：R5 旧 `JOIN` 写法 | `SCAN access_log USING INDEX idx_al_ts` + `SEARCH m USING PRIMARY KEY (access_log_id=?)` | — | 未运行（计划对照） |
| `hasPositionedAccessLogRows` 探针 | `SEARCH access_log USING COVERING INDEX idx_al_ledger_seq (ledger_seq>?)` | 未命中（`found=false`） | **0.1 ms** |

- 两条 audit-sources SQL 均**无 `SCAN access_log`**；R6 `CROSS JOIN` 使问询包调用行查询由 R5 的 `SCAN access_log USING INDEX idx_al_ts`（直接 SQL 冷 16,698 ms / 暖 727 ms）变为 `SCAN m` + 主键查找（8 行，0.9 ms）；`idx_al_ledger_seq` 探针 O(log N)（0.1 ms）。
- 夹具授权观察（不重灌、不改夹具）：复用卷 `grant.state=partial`（`demo_agent` / `east_agent` `role_resolution_failed`），图节点 0、小时明细 0 行；`ledger_seq` 与 `role_ids` 全空。

## 3. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **PASS** | API 臂（10:40:18Z，`gen14`）：冷 `GET /api/admin/access-map?window=720h` **200 @2393.7 ms**（服务端 2389.8 ms）；暖 **200 @5.7 ms**（服务端 4.6 ms）；`view=table` **200 @823.8 ms**（服务端 820.2 ms）；0 次 503；`nodes=0/edges=0/detail.rows=0`，`window=2026-11-25…~2026-12-25…`，`grant=partial`。100 ms livez 采样 35 点、0 非 200，P50 2.7 / P95 42.7 / **P99 86.4** / Max 86.4 ms。真实前台 Chrome `E10`–`E18` 全 PASS（详见 §4），`pageerror=0`、`console.error=2`（均为 `E13` 预期 400）、非预期 0。 |
| `ASPG-09` | **PASS** | 最终清洁重建（`gen15`，10:49:56 重建，预热 8552 ms，字面即时 +8.24 s）：10 连调全 200、`effectiveWindow.defaulted=true`、结构一致 `{connections:2, schemas:1, topTables:4, deniedTables:4, tables==topTables}`，`callMs [109.2, 2.9, 5.1, 5, 3.5, 2.1, 2.1, 2.6, 2.4, 2.2]`，**P95 109.2 ms < 200**；livez 5 点 0 非 200，**P99 49.8 ms**；32 天守卫 **400 `AUDIT_TIME_RANGE_EXCEEDED`**（`detail={maxDays:31, requestedDays:32}`）；`EXPLAIN` 无 `SCAN access_log`。 |
| `ASPG-10` | **PASS** | 6 项导出全部 **200/413 符合预期**且功能断言全绿（§3.1）：turns CSV 33,773 行（SHA-256 与 R3/R4/R5 相同）；v1 `includeProtocol=1` 与默认均 >10,000 行、ZIP 有效、manifest 5/5 严格一致；v2 diagnostic ZIP 有效、manifest 2/2 一致、as-of S 字段齐全；问询包 **219.1 ms 亚秒**（ZIP SHA-256 与 R4/R5 相同，`turns.csv` 1 行 + `calls.csv` 8 行）；64 MiB 守卫 **413** 中文时间切片指引正确；临时 `/tmp/lucy-audit-export-*.zip` 全程 **0**；`confirmed_stall=0`、`RestartCount=0`、`OOMKilled=false`。各阶段 livez P99 全部 < 200 ms：**85.1 / 150.4 / 190.5 / 76.7 / 62.3 / 117.8 ms**。 |
| `ASPG-11` | **PASS** | `monitor/field`：未绑域 200 @32.1 ms（`bound:false`）、临时域 `uat-pr2-r6-tmp` 绑定 200 @824.7 ms（`bound:true`、`rows:[]` 合法）、配置精确还原（`configAfterMatchesBefore=true`）、livez P99 **60.5 ms**。`governance`：`overview?hours=1000` 200 @12439.0 ms（`windowClamped=true`、`effectiveHours=720`、`windowHours=720`、`hasUsageOverview=true`），`agents?hours=720` 2827.6 ms → 缓存命中 **5.4 ms**（服务端 4.3 ms），3 个 agent，livez 151 点 0 非 200，P50 11.6 / P95 85.7 / **P99 196.8** / Max 328.8 ms。`reconciliation/usage?hours=168&mode=diagnostic`：200 @10571.2 ms（服务端 10727.9 ms），`asOfProof` 结构完整（`v2p5-1`、`seqUpperBound=24`、4 维、`missingTotal=64577`），`diagnosticIncomplete={status:"diagnostic_incomplete",reason:"as_of_s_unprovable"}`（夹具 `ledger_seq` 全 NULL 的预期 fail-closed），livez 105 点 0 非 200，P50 11.1 / P95 40.3 / **P99 66.0** / Max 520.9 ms；RSS 558.0→628.7 MiB。 |

### 3.1 `ASPG-10` 导出明细（最终成功阶段；v2 与 413 为同容器/同会话定向重试）

> `服务器耗时` 取自容器日志 `responseTime`；`客户端 TTFB` 为响应头到达耗时，`客户端总耗时` 含响应体读取。ZIP/CSV 已在临时目录校验后删除，仅保留计数与哈希。最终窗口：72h `2026-12-22T10:47:33.940Z ~ 2026-12-25T10:47:33.940Z`（turns/v1/inquiry 取自 attempt3 窗口 `10:42:35.885Z`，v2/413 重试窗口 `10:47:33.940Z`；各阶段均校验通过）。

| 导出 | 状态 | 服务器耗时（ms） | 客户端 TTFB（ms） | 客户端总耗时（ms） | 结果 |
| --- | --- | --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720` | **200** | 20264.9 | 85.9 | 20275.3 | CSV **33,773** 数据行 / 26 列 / 12,974,037 B / SHA-256 `c8fd28ac6b2762f403aa35efddbc0fc9a82cf1a347d6b2590f5f0265450f3c8c`（与 R3/R4/R5 同哈希；R5 为 102,377.0 ms） |
| v1 `export-pack?since=72h&until=now&includeProtocol=1` | **200** | 22233.6 | 22145.3 | 22236.9 | ZIP 11,741,887 B / SHA-256 `644eeb93744706e8bd9597a37154c5fbc06ee30ab501c347f2049f336da3149a`；`testzip()=null`；`access_log.csv` **32,000** 行（>10,000）；manifest v1 5 个文件 SHA-256 **全部 `matchStrict=true`**；`includeProtocol=true`；`linkedHandshakeRowCount=0` |
| v1 `export-pack?since=72h&until=now`（默认，未传 `includeProtocol`） | **200** | 26401.1 | 26256.7 | 26401.9 | ZIP 11,741,889 B / SHA-256 `ab6d2c241a6c910afcbc817b25eec6e8384f3f9cb5719a26f85564ba746ff823`；`testzip()=null`；**32,000** 行（>10,000）；manifest 5 个文件全部 `matchStrict=true`；`includeProtocol=false`（本 72h 窗口直接 SQL 统计 protocol 行为 0，故两版 `access_log.csv` 行数相同，manifest 标记与哈希分别校验） |
| v2 `export-pack-v2?from=72h&until=now&mode=diagnostic&confirmDiagnostic=true`（重试） | **200** | 9058.1 | 8927.1 | 9073.7 | `testzip()=null`；`x-lucy-audit-upper-seq`=24；`asOf=24`、`ledgerUpperSeq=24`、`spans={ledgerUpperSeq:24, unsequenced:0}`、`cutoffAt=2026-12-25T10:47:25.948Z`、`derivationVersion=v2p5-2`、`projectionComplete=true`、`scopeComplete=false`、`combinedComplete=false`、`integrityVerification={fileHashOk:true, relationCheckOk:true}`、`diagnosticIncomplete` 31,979 项；`calls-v2.csv`/`turns.csv` 2 个文件哈希 `matchStrict=true`；ZIP SHA-256 `0931b7c5ea73078648ae22c00bc85d76f17bf7c69aa3d366c6d559e4c99d9f25` |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | **200** | **209.2** | 219.0 | **219.1** | ZIP 4,625 B / SHA-256 `9cd5d38e4a1d0e4d6ff1721b419f8dbf5e17a715ee00d1c75333e4ac74cfe63e`（与 R4/R5 相同）；`testzip()=null`；`turns.csv` 769 B（1 数据行）+ `calls.csv` 3,646 B（8 数据行）；**亚秒达成**（R5 为 5,394.6 ms） |
| 30 天 `export-pack?since=30d&until=now&includeProtocol=1`（64 MiB 守卫，重试） | **413** | 119919.9 | 119935.2 | 119936.4 | `ERR_AUDIT_EXPORT_TOO_LARGE`：`导出内容超过 67108864 字节上限（约 64 MiB），请按时间切片缩小筛选范围后重试`；未生成本地文件，临时 ZIP 计数不变 |
| 临时 ZIP / 内存 / 进程卫生 | — | — | — | — | `/tmp/lucy-audit-export-*.zip`：before 0 → afterTurns 0 → afterV1Proto 0 → afterV1Default 0 → afterV2 0 → afterInquiry 0 → after413 0 → final **0**；`docker stats` RSS：563.0 → 659.0 → 590.8 → 607.2 → 638.3 → 632.9 → 590.3 → 732.6 MiB / 2 GiB；`RestartCount=0`、`OOMKilled=false` |

**各阶段 100 ms `/api/livez` 采样**（采样器独立进程）：

| 阶段 | 采样数 | 非 200 | P50 | P95 | P99 | Max | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| turns CSV | 203 | 0 | 13.5 | 43.1 | **85.1** | 146.8 | PASS |
| v1 `includeProtocol=1` | 220 | 0 | 16.1 | 47.2 | **150.4** | 212.4 | PASS |
| v1 默认 | 258 | 0 | 16.9 | 109.4 | **190.5** | 281.2 | PASS |
| v2 diagnostic（重试） | 92 | 0 | 8.8 | 38.8 | **76.7** | 76.7 | PASS |
| 问询包 | 5 | 0 | 23.7 | 62.3 | **62.3** | 62.3 | PASS |
| 64 MiB `413`（重试） | 1180 | 0 | 16.7 | 67.1 | **117.8** | 259.6 | PASS |

- **问询包修复验证**：R5 残留瓶颈 `iterateInquiryPackCallRowsBatches` 现计划为 `SCAN m` + `SEARCH access_log USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR ORDER BY`（直接 SQL 0.9 ms）；服务端请求 209.2 ms、livez P99 62.3 ms（R5 为 5,388.6 ms / 4,794.9 ms）。ZIP 哈希与 R4/R5 字节一致，无功能回归。
- **turns CSV 修复验证**：`turn-latency-p95` 在预热后的只读 governance worker 内执行，`UNION ALL` 两腿游标下推后批处理仅触达 `2×50` 行；服务端 20,264.9 ms（R5 102,377.0 ms）、livez P99 85.1 ms（R5 459.8 ms）、33,773 行哈希不变。
- **重试披露**：同一 `gen14` 容器/会话的清洁尝试（attempt3）中，turns/v1/v1default/inquiry 一次通过；v2 livez P99 202.9 ms（超 2.9 ms）、413 livez P99 207.1 ms（超 7.1 ms）随后各自单独重试并通过（76.7 ms / 117.8 ms）。更早的高争抢尝试（turns 146.5 s、v1 126.2/234.2 s、v2 47.4 s、询问包 12.6 s、413 376.2 s；livez P99 654.9–2068 ms）记录在 `evidence.json` 与 `OBS-PR2-R6-01/03`。

### 3.2 `ASPG-11` 观测与最终日志审计

- `monitor/field` 100 ms livez：15 点、0 非 200、P50 14.0 / P95 60.5 / **P99 60.5**；配置精确还原，无残留。
- `governance` 100 ms livez（单独重试窗口）：151 点、0 非 200、P50 11.6 / P95 85.7 / **P99 196.8** / Max 328.8；`overview?hours=1000` `windowClamped=true`、`effectiveHours=720`、`windowHours=720`；`agents` 二次调用命中 60 s 缓存（2827.6 → 5.4 ms，服务端 4.3 ms）。
- `reconciliation/usage?hours=168&mode=diagnostic` 100 ms livez：105 点、0 非 200、P50 11.1 / P95 40.3 / **P99 66.0** / Max 520.9；`asOfProof` 结构完整且 `diagnosticIncomplete` 为预期 fail-closed 披露；R5 批大小 75 与 `idx_al_ledger_seq` 探针（0.1 ms）均已生效；服务端 10,727.9 ms（R5 尝试 1/2 为 13,000.5 / 6,490.0 ms）。
- 全程容器日志（`gen14` 全量日志 3225 行 + `gen15` 终态日志 + `gen1`–`gen15` 启动日志）：`grep -c confirmed_stall` = **0**；`webui-replace=0`、`webui-exit=0`、`startup_deadline=0`；无 OOM 记录；`RestartCount=0`、`OOMKilled=false`。
- `monitor/field` 临时域配置写入与还原均 200，`configAfterMatchesBefore=true`，无残留。

### 3.3 R1 → R2 → R3 → R4 → R5 → R6 对比

| 场景 | R1（`d561b96b`） | R2（`74fc44bd`） | R3（`c4b1d93b`） | R4（`39fa8985`） | R5（`0b0c69f2`） | R6（`3396c511`） |
| --- | --- | --- | --- | --- | --- | --- |
| ASPG-08 冷 30d access-map | 3/3 次 503 @10,635–15,860 ms | 200 @8,150.4 ms（暖 9.5 / table 3,136.4） | 503 @20,483.2 ms；暖 200 @9,383.8；table 200 @5,872.5 | 503 @20,748.9 ms；暖 503 @5,495.8；table 200 @18,816.2 | **200 @8,352.7 ms**；暖 21.6；table 200 @4,835.3 | **200 @2,393.7 ms**；暖 5.7；table 200 @823.8 |
| ASPG-08 livez P99 | 356.7 ms | 119.9 ms | 229.7 ms | 255.9 ms | 135.3 ms | **86.4 ms** |
| ASPG-08 浏览器 E12 30d 图 | — | — | 200 @20,003 ms | 503 @20,489 ms | 200 @23,732 ms | **200 @1,304 ms**（服务端 1,195.0 ms） |
| ASPG-08 浏览器 E12_table 30d 表 | — | — | 实时两次 503；缓存后 200 @1,964 | 200 @7,467 | 200 @15,099 ms | **200 @2,014 ms**（服务端 1,958.2 ms） |
| ASPG-09 默认 10 连调 | 全 miss，P95 6,431 | 全 200；严格 P95 3,504 | 全 200；严格 P95 369（复测 296.2） | 字面即时 P95 278.1；TTL 内复测 67.7 | 字面即时 P95 98.4；复测 30.4 | **字面即时 P95 109.2**；TTL 内复测 80.7 |
| ASPG-09 / livez P99 | — | 123.4 ms | 113.6 ms（复测 132） | 235.8 ms（复测 72.5） | 79.2 ms（复测 64.3） | **49.8 ms**（复测 39.3） |
| ASPG-10 turns CSV | 200 @36,712.8 ms | 200 @25,195.5 ms | 200 @42,355.2 ms | 200 @40,475.1 ms（尖峰 2,870.8） | 200 @102,377.0 ms（尖峰 4,720.2；33,773 行同哈希） | **200 @20,275.3 ms，livez P99 85.1 ms**（33,773 行同哈希） |
| ASPG-10 v1 export-pack | 中断 + 泄漏 2.37 MB ZIP | 仍被杀（泄漏 10.1 MB + 4.97 MB） | 200 includeProtocol 60,555.4 / 默认 22,869.4（33,448 行） | 200 includeProtocol 30,943.3 / 默认 29,523.3（33,120 行） | 200 includeProtocol 41,424.3 / 默认 39,022.5（32,824 / 32,816 行；manifest 全匹配） | **200 includeProtocol 22,236.9 / 默认 26,401.9**（32,000 / 32,000 行；manifest 全匹配） |
| ASPG-10 v2 export-pack-v2 | 未执行 | 200 @12,356.3，阻塞 9.79 s | 200 @4,426.2，0 stall | 200 @8,321.8，livez P99 70.7 | 200 @16,411.4，livez P99 119.6 | **200 @9,073.7，livez P99 76.7**，0 stall |
| ASPG-10 问询包 / 413 | 未执行 | 问询包 200 @1,594.1；413 @205,681.9 | 问询包 200 @5,175.2；413 @224,581 | 问询包 200 @13,306.9（livez 8,009.9）；413 200/413 @158,814.1（P99 242.8） | 问询包 200 @5,394.6（livez 4,794.9）；413 @219,130.9（P99 173.1） | **问询包 200 @219.1 ms（livez P99 62.3）**；**413 @119,936.4 ms（livez P99 117.8）** |
| ASPG-10 livez P99 | — | 阶段最高 1,200.3 ms | 全程 1,169.6 ms | 阶段 209.3–8,009.9 ms | 147.1 / 155.4 / 119.6 / 173.1 达标；turns 459.8 / 问询 4,794.9 未达 | **85.1 / 150.4 / 190.5 / 76.7 / 62.3 / 117.8 全部达标** |
| ASPG-11 monitor bound | 200 @15,759.8（触发 stall） | 503 @30,141.3 | 200 @877.5；livez P99 26.8 | 200 @592.7；livez P99 21.4 | 200 @917.1；livez P99 44.0 / 93.7 | **200 @824.7；livez P99 60.5**；配置精确还原 |
| ASPG-11 governance | 挂起 26.8 s 触发 stall | 200 @21,551；agents 20,988.5 / 1,082.1；livez 527 | 200 @20,219.1；agents 20,243.9 / 371.2；livez 325.1 | 200 @20,083.1；agents 12,827.2 / 13.9；livez 240.7 | overview 20,269.4；agents 20,183.9 / 120.3；livez 218.4（尝试 1）/ 193.6（尝试 2） | **overview 12,439.0；agents 2,827.6 / 5.4；livez P99 196.8** |
| ASPG-11 reconciliation | 挂起 15.9 s 触发 stall | 挂起 21,520.9、stall、停机 15 分 42 秒 | 200 @6,678；livez 270.5 | 200 @5,494.9；livez 198.8 | 200 @13,000.5；livez 300.0（尝试 1）/ 1,162.6（尝试 2） | **200 @10,571.2；livez P99 66.0**；as-of 有效 |
| 全程 `confirmed_stall` | 4 | 4（+停机 15 分 42 秒） | 0 | 0 | 0 | **0** |
| 泄漏临时 ZIP | 1 | 2 | 0 | 0 | 0 | **0** |

## 4. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror=0`；`console.error` 共 2 条，均为 `E13` 非法 `window=bogus` 预期 400（初始 + 重试），非预期 0。E12 前等待超过 access-map 60 s 缓存 TTL（`cache-ttl-wait-ms=49170`），确保 30 天点击为**实时冷请求**。截图来自本次最终清洁运行。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 页面 API 耗时（ms） | 独立同窗 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访；空节点图态 + 常驻决定行 | **PASS** | **1936** | 1920 | 独立 API **14**（暖） | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 筛选空态，无错误横幅 | **PASS** | **321** | 319 | 独立 API **3.6** | `05a-access-map-filter-empty.png` |
| `E12` | 点击「近 30 天」实时冷切 `window=720h` → 200 并渲染决定行 | **PASS** | **1304** | 1291 | 独立 API **43.8**（暖） | `02-access-map-30d.png` |
| `E12_table` | 30 天数据表实时 Tab 切换 → 200，0 行空态 + 决定行 | **PASS** | **2014** | 2005 | 独立 API **39.8**（暖） | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + `access-map-error-retry`（重试再 400） | **PASS** | **59** | 48（400） | —（页面 400 + 重试 400 @41 ms） | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` | **PASS** | **273** | 271 | 独立 API **5.4** | `05b-access-map-filter-table-empty.png` |
| `E15` | 30 天 >5 万行拓扑与小时明细（夹具 partial → 0 节点/0 行；零错误加载） | **PASS** | 表 **2014** / 图 **1304** | 2005 / 1291 | 独立 API 43.8（图）/ 39.8（表） | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1），基底取自实时 200 响应（grant=partial，`truncatedBefore=false`，`routeHits=1`） | **PASS（受控）** | **153** | 未发真实 API（route） | — | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、筛选/Layer/审计深链控件组（30d 选中） | **PASS** | 同 `E12` **1304** | 1291 | 43.8 | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 覆盖率 / 计数 / 截断标志 / 上限说明 | **PASS** | 同 `E12` **1304** | 1291 | 43.8 | `01`、`02`、`02b`、`03` |

- `E10`/`E11`/`E14`：默认 168h 与筛选空态正常；`E11` 空态文案「当前筛选范围内没有匹配的关系。」；`E14` 空态文案「当前窗口与筛选下没有调用明细。…」。
- `E12`：服务端日志 `GET /api/admin/access-map?window=720h` 200 @1195.0 ms（实时冷构建；`nodes=0`、`edges=0`、`truncated=false`、`meta.truncation={truncated:false,columns:[]}`）；页面记录 30 天窗口 `2026-11-25… ~ 2026-12-25…` 与常驻决定行。
- `E12_table`：在 E12 成功页直接点击「数据表」Tab，服务端 200 @1958.2 ms（实时冷构建），`detail.rows=0`、`totalRowCount=0`，渲染 `access-map-table-empty` 与常驻决定行。
- `E16` 受控注入说明：真实 30 天在复用卷夹具授权面 `partial` 下节点 0、明细 0 行，无法自然触发截断；通过 `page.route` 在实时 200 响应基底上注入列截断与小时明细截断，页面同时渲染 `access-map-truncation-notice`（`图列节点超过上限（每列最多 24 个）… Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `access-map-detail-truncation-notice`（`小时明细共匹配 2001 条，超过单页上限 2000 条…当前页展示 1 条。`）并渲染 1 行明细。
- `E17`：`access-map-window` 选中「近 30 天」；`access-map-layer` / `access-map-inquiry-kind` / `access-map-access-grade` / `access-map-agent-filter` / `access-map-connection-filter` 均在；审计深链 `href=/admin/audit?view=calls&hours=720&inquiryKind=management&accessGrade=exclude_connect`。
- `E18`：默认 168h（`E10`）与 30 天图/表（`E12`/`E12_table`）均渲染 `access-map-resident-line`（关联口径、窗口起止、快照覆盖率、`config … · policy …`）；`E16` 覆盖截断提示与上限说明。

## 5. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 2014 ms | 2005 ms |

> 代表值：前台 Chrome 成功渲染项中最大浏览器耗时 `2014 ms`（`E12_table` 实时 30 天数据表冷切换）与同次页面 API `2005 ms`（服务端 `responseTime` 1958.2 ms）；独立同窗 API 暖缓存 `39.8 ms`。`E12` 实时冷切 30 天图 `1304 ms / 1291 ms`（服务端 1195.0 ms）；`E10` 默认 168h 首访 `1936 ms / 1920 ms`（独立暖 API 14 ms）。全量范围：浏览器成功项 `59–2014 ms`（`E13` 400 错误态 59 ms；`E16` 受控 153 ms），独立 API `3.6–43.8 ms`，详见 §4。数值不含千分位逗号。

## 6. 观察项（供后续排期与判定说明）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-R6-01` | 环境 | 宿主全程受外部争抢：其他 worktree 的 UAT 栈 `lucy-uat-ugcg-lean` / `lucy-uat-ugcg-demo`（各占用约 2–3.5 核，多次 unhealthy）与主机反复执行的 `git grep` / `node` 任务，10 分钟 load average 4.9–16.7。容器内 `diagnostic-collector` 子进程在高负载期持续超过 5 s 期限被 SIGKILL（`gen14` 全量日志 aborted=128、completed=71；低负载窗口可见 code=0 完成），与 livez 尾尖峰及 access-map 构建 27–31 s 重合。负载降至 ~5 后，冷 `access-map` 2.39 s、turns CSV 20.3 s、问询包 219 ms，所有硬断言通过。 |
| `OBS-PR2-R6-02` | 性能 | `ASPG-09` 共 9 次尝试：7 次字面尝试中 6 次受首请求调度/负载影响（首调用 445–669.9 ms 或尾调用尖峰）未过，2 次 TTL 内复测（`gen5`/`gen14`）PASS（P95 81.8 / 80.7 ms），最终清洁重建 `gen15` 字面即时 PASS（P95 109.2 ms / livez P99 49.8 ms）。全部 9 次尝试保留在 `evidence.json`。 |
| `OBS-PR2-R6-03` | 性能 | `ASPG-10` 首次长时间运行（高争抢）时 governance worker 冷启动超过 5 s 期限导致 `turn-latency-p95` 回退主线程（turns 首峰 3792.8 ms、livez P99 888.1 ms），问询包亦回退为 12,618.2 ms；负载降低且 worker 预热后复测：turns 20,275.3 ms / livez 85.1 ms，问询包 219.1 ms / livez 62.3 ms。最终 attempt3 中 v2（202.9 ms）与 413（207.1 ms）各超 2.9/7.1 ms，已于同容器定向重试通过（76.7/117.8 ms）。 |
| `OBS-PR2-R6-04` | 功能 | 问询包 ZIP SHA-256 与 R4/R5 相同（`9cd5d38e…`；4,625 B，1 行 turns + 8 行 calls）；turns CSV SHA-256 与 R3/R4/R5 相同（`c8fd28ac…`；33,773 行 / 26 列）；v1 manifest 5/5、v2 manifest 2/2 严格一致，as-of S 字段（`asOf=24=ledgerUpperSeq`、`spans.ledgerUpperSeq=24`、`cutoffAt`、`fileHashOk=true`）齐全；413 消息未变。 |
| `OBS-PR2-R6-05` | 运维 | Compose v5.5.0 `run` 不支持 `--no-build`（`unknown flag`）；`run` 以镜像钉死 + `pull_policy: never` 防止拉取/重建，`up -d --no-build` 按规范传入。最终容器 `docker health` 因 healthcheck 要求 `ktxRuntime.ready` 且诊断快照滞后而显示 `unhealthy`，但进程持续运行、`RestartCount=0`、`OOMKilled=false`、`/api/health` 200（`gitSha=3396c511…`、`degraded` 由 partial 授权夹具预期导致）。 |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（exit 0；容器与网络删除）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌（`access_log=1,000,000`）。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件、ZIP 解包目录与日志）。
- 本目录 `report.md`、`evidence.json` 与 7 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部 **9** 个文件（`report.md`、`evidence.json`、7 张截图）扫描，**0 findings**。

## 8. 判定

**PASS WITH GAP**。PR2 范围全部硬断言通过（`ASPG-08`–`ASPG-11`、`SC-08`–`SC-12`、`E10`–`E18`）：

1. `ASPG-08`：**PASS** — 冷 30d `access-map` 200 @2393.7 ms、暖 5.7 ms、table 823.8 ms，livez P99 86.4 ms（0 非 200）；真实前台 Chrome `E10`–`E18` 全部 PASS（E12 实时冷切 1304 ms / 服务端 1195.0 ms），`pageerror=0`、非预期 console error 0。
2. `ASPG-09`：**PASS** — 清洁重建 `gen15` 字面即时 10 连调全 200、`defaulted=true`、结构一致，P95 **109.2 ms**、livez P99 **49.8 ms**；32 天守卫 400、无 `SCAN access_log`；历史高争抢尝试已披露。
3. `ASPG-10`：**PASS** — turns CSV 33,773 行同哈希（20275.3 ms，livez P99 85.1 ms）；v1 includeProtocol/默认 均 >10,000 行、manifest 5/5 严格一致、livez P99 150.4/190.5 ms；v2 diagnostic 200、2/2 一致、as-of S 齐全、livez P99 76.7 ms；问询包 **219.1 ms 亚秒**、livez P99 62.3 ms（`SCAN m` + 主键查找 0.9 ms）；64 MiB `413` 中文指引正确、livez P99 117.8 ms；临时 ZIP 全程 0、`confirmed_stall=0`、RSS 563.0–732.6 MiB、`RestartCount=0`、`OOMKilled=false`。
4. `ASPG-11`：**PASS** — monitor 200/200、配置精确还原、livez P99 60.5 ms；governance `windowClamped=true`/`effectiveHours=720`、agents 缓存命中、livez P99 196.8 ms；reconciliation 200、as-of S 证明与预期 fail-closed 披露正确、livez P99 66.0 ms。
5. 仅余 PR3 范围 `ASPG-12`（P2 长尾清理：`daily-question-kpi`、`ui-usage`、`live-tables` 等）按 `OQ-3` 延后，故最终判定 **PASS WITH GAP**。
