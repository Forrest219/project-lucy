# REQ-0314 PR2 UAT 报告 — Retest R3：隔离 Docker `scale`（2C/2Gi，复用 100 万行卷）+ 真实前台 Chrome（`E10`–`E18`）

| 元数据 | 值 |
| --- | --- |
| 套件 | `UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION`（PR2 范围：`ASPG-08`–`ASPG-11`，`SC-08`–`SC-12`、`E10`–`E18`） |
| 运行 ID | `2026-12-25-req0314-pr2-scale-r3` |
| 执行时间 | 2026-12-25（UTC 06:02–06:45 采集；其后收尾与取证） |
| 分支 / HEAD | `feat/req0314-pr2-site-wide-large-window` / `c4b1d93bb423e4708852e8a3321e320812750316`（短 SHA `c4b1d93b`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0314-pr2-c4b1d93b`，ID `sha256:6563a6507958a4280c3a28e02a43dc624f36c0387c281439269ee250a54ccdd5`（5,579,241,602 B，linux/arm64；`/app/BUILD_REVISION` = `c4b1d93bb423e4708852e8a3321e320812750316`） |
| 产品版本 | `0.44.2`（`/api/health` `lucyVersion`；`gitSha=c4b1d93bb423e4708852e8a3321e320812750316`、`gitDirty=false`） |
| 环境档位 | 隔离 compose 项目 `lucy-uat-req0314`，WebUI `127.0.0.1:55291`，Proxy `127.0.0.1:57991`，复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`（**未重灌**） |
| **最终判定** | **FAIL** — 功能修复全部验证通过（v1 `includeProtocol=1` 与默认导出均 200、ZIP/manifest SHA-256 一致；v2 200 且 as-of 字段齐全；monitor 绑定域 200；reconciliation 200 且 as-of proof 有效；governance `windowClamped=true/effectiveHours=720`；全程 **0 `confirmed_stall`**、**0 泄漏临时 ZIP**）。但严格延迟硬断言未通过：`ASPG-08` 冷 30d `access-map` **503 `ACCESS_MAP_READ_TIMEOUT` @20,483.2 ms**、livez P99 **229.7 ms**；`ASPG-09` 严格全 10 次 P95 **369 ms**（重启后定向复测 **296.2 ms**）≥ 200 ms；`ASPG-10` 各阶段 livez P99 **280–1,450 ms**（全程 P99 **1,169.6 ms**）；`ASPG-11` governance livez P99 **325.1 ms**、reconciliation livez P99 **270.5 ms**。按硬约束 8 如实判定 **FAIL**。 |

## 1. 隔离环境、候选镜像与启动

### 1.1 镜像与构建披露

| 项 | 实测 |
| --- | --- |
| 初始候选镜像检查 | `docker --context=default images project-lucy:uat-req0314-pr2-c4b1d93b` 起初显示 `06c0f3744e23`（5.72GB）。 |
| 异常与处置（如实披露） | 首次用 `docker compose run ... reset-auth` 时，Compose 对该 tag 触发了 `Pulling → Building`；终止该任务后 `docker images` 已无该 tag（`docker inspect 06c0f3744e23` 无对象；`project-lucy:demo` 为另一提交 `6c41f0fa…`）。为保持被测提交与构建参数完全一致，按 R2 记录的同一 buildx 命令从干净 HEAD `c4b1d93bb423e4708852e8a3321e320812750316`（`gitDirty=false`）重建同 tag 镜像。 |
| 重建命令 | `docker --context=default buildx build --builder default --load --platform linux/arm64 --build-arg KTX_VERSION=0.16.0 --build-arg TARGETPLATFORM=linux/arm64 --build-arg TARGETARCH=arm64 --build-arg LUCY_GIT_SHA=c4b1d93bb423e4708852e8a3321e320812750316 --build-arg LUCY_GIT_DIRTY=0 -t project-lucy:uat-req0314-pr2-c4b1d93b .`（`BUILD_EXIT=0`） |
| 重建后镜像 | `sha256:6563a6507958…`，5,579,241,602 B，linux/arm64；`/app/BUILD_REVISION` = `c4b1d93bb423e4708852e8a3321e320812750316` |
| `/api/health` | `gitSha=c4b1d93b…`、`gitDirty=false`、`lucyVersion=0.44.2`、`status=degraded`（`policy.healthy=false`，`degradedAgents=[demo_agent,east_agent]`，与复用卷授权夹具一致）；`ktxRuntime` 预热后为 `ready` |

### 1.2 复用卷、认证重置与启动

- 复用 named volume `lucy-uat-req0314_lucy-sqlite-demo-data`，**未重灌**；仅重置 WebUI 认证状态：删除 `/data/lucy/webui/config/admins.yaml`（重置时已不存在），`security.sqlite` 的 `bootstrap_state` 置为 `open`（`consumed_at/consumed_by_uid` 置空），清空 `admin_sessions` / `pending_operations` / `auth_rate_buckets`；`audit.sqlite` 完整保留（重置前后 mtime/size 均为 `1477345280 B`，`auditUntouched=true`）。临时 bootstrap token 引导临时 owner `uatowner-pr2r3`：**200 @ 1,437 ms**，`/api/auth/me` role=owner，`/api/auth/status` authMode=required。
- 启动（`docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml up -d --no-build`，2026-12-25T06:02:31Z 起）：从 06:02:36.257Z 开始 250 ms 轮询，首个 `/api/livez` 200 于 **82,406 ms**（06:03:58.810Z），首个 `/api/readyz` 200 于 **85,559 ms**（06:04:02.320Z）。
- 启动后台索引创建（`audit-index-maintenance`）：`scheduling background indexes [idx_al_ledger_seq, idx_al_monitor_field] for large access_log` → `background indexes ready in 32963ms: idx_al_ledger_seq, idx_al_monitor_field`（**32,963 ms**）。
- 启动 `audit-sources` 默认窗口预热（fire-and-forget，无日志行）：通过容器内 `/proc` 线程数与 `audit.sqlite` fd 变化观测，监听后约 **13–14 s** 完成（06:08:08Z→06:08:22Z；06:19:16Z→06:19:29Z；06:41:50Z→06:42:04Z）。默认缓存 TTL 为 **30 s**，warm worker 空闲回收 180 s。
- 为获得确定性的预热/冷缓存测量，运行期间执行过 4 次人工 `docker compose restart lucy`（均记录为 `webui-exit action=instance_stop parentSignal=TERM`）；`RestartCount` 始终 **0**，`OOMKilled=false`，全程 **0 `confirmed_stall`**。

### 1.3 容器限额（`docker inspect lucy-uat-req0314-lucy-1`）

| 字段 | 期望 | 实测 |
| --- | --- | --- |
| `NanoCpus` | `2000000000`（2.0 CPU） | `2000000000`（cgroup `cpu.max=200000 100000`） |
| `Memory` | `2147483648`（2 GiB） | `2147483648` |
| `MemorySwap` | — | `4294967296` |
| `RestartCount` / `OOMKilled` | `0` / `false` | **0 / false**（全程） |
| RSS | ≤ 2 GiB | 约 431.9–657.9 MiB / 2 GiB |

## 2. 夹具水位与查询计划

| 计数项 | 实测 |
| --- | --- |
| `access_log` 总数 / 近 30 天（720h） | **1,000,000** / **250,000** |
| `access_log_sources` | **83,467** |
| `conversation_turns`（总 / 30 天） | 30,000 / 30,000 |
| `inferred_turns`（总 / 30 天） | 3,773 / 3,773 |
| `auth_failure_log` | **500** |
| `access_log.ledger_seq` 非空 | **0**（1,000,000 行均为 NULL） |
| `access_log.role_ids` 非空 | **0** |
| `access_log.association_status` 分布 | **NULL × 1,000,000** |
| `access_trace_span` | **0** 行 |
| `sqlite_stat1` | **52** 行（R2 为 54；未手动重跑 `ANALYZE`） |
| 必需索引 | `idx_al_assoc_ts` ✅、`idx_als_ts` ✅、`idx_al_ledger_seq` ✅、`idx_al_monitor_field` ✅（四表索引合计 **38**） |

**`EXPLAIN QUERY PLAN`**（1M 库、容器内只读 `better-sqlite3` 直接执行）：

| 查询 | 计划（实测） | 结果行数 | 直接 SQL 耗时 |
| --- | --- | --- | --- |
| `AUDIT_SOURCES_RECORDED_SQL` | `SCAN als` + `SEARCH al USING INTEGER PRIMARY KEY (rowid=?)` + `USE TEMP B-TREE FOR GROUP BY` | 2 | 2,404.7 ms |
| `AUDIT_SOURCES_LEGACY_SQL` | `SEARCH al USING INDEX idx_al_client_ip_ts (ANY(client_ip) AND ts>? AND ts<?)` + `CORRELATED SCALAR SUBQUERY 1` + `SEARCH als USING INDEX idx_als_log (access_log_id=?)` + `USE TEMP B-TREE FOR GROUP BY` | 8 | 3,853.1 ms |
| v1 握手直接查询（4 turns） | `SEARCH access_log USING INDEX idx_al_lucy_turn_id (lucy_turn_id=?)` + `LIST SUBQUERY` + `SCAN json_each` | 0 | 9.9 ms |
| v1 握手推断查询（4 turns） | `SEARCH ital USING COVERING INDEX sqlite_autoindex_inferred_turn_access_logs_1` + `LIST SUBQUERY` + `SCAN json_each` + `SEARCH al USING INTEGER PRIMARY KEY` | 0 | 1.6 ms |
| `MONITOR_FIELD_BULK_365D` | `SEARCH access_log USING COVERING INDEX idx_al_monitor_field (ts>?)` + `USE TEMP B-TREE FOR GROUP BY` | 0 | 0.9 ms |
| `RECONCILIATION_LEDGER_COUNT` | `SEARCH access_log USING COVERING INDEX idx_al_ledger_seq (ledger_seq<?)` | 1 | 0.8 ms |
| `ACCESS_MAP_ASSOC_TS_30D` | `SEARCH access_log USING COVERING INDEX idx_al_assoc_ts (association_status>?)` | 1 | 0.3 ms |

- 两条 audit-sources SQL 均**无 `SCAN access_log`**。观察：recorded SQL 在 R3 计划为 `SCAN als`（R2 为 `SEARCH als USING INDEX idx_als_ts`），legacy 计划为 `idx_al_client_ip_ts`（R2 为 `idx_al_trace_cover`）；与 `sqlite_stat1` 由 54 行变为 52 行同时出现，单次 direct 耗时仍为秒级。
- v1 握手已消除 R2 的 `SCAN access_log`（直接/推断查询均命中 `idx_al_lucy_turn_id` 与覆盖索引）。

**夹具授权观察（不重灌、不改夹具）**：复用卷 `grant.state=partial`（`demo_agent` / `east_agent` `role_resolution_failed`），图节点 **0**、小时明细 **0 行**；`ledger_seq` 全空导致 v2 CSV 0 行、`scopeComplete=false`、`diagnosticIncomplete` 33,451 项；`role_ids` 全空导致 monitor 绑定域返回合法空行 `[]`。

## 3. 用例结果（`ASPG-08`–`ASPG-11`）

| 用例 | 结果 | 核心实测 |
| --- | --- | --- |
| `ASPG-08` | **FAIL** | 冷 30d `GET /api/admin/access-map?window=720h` **503 `ACCESS_MAP_READ_TIMEOUT` @ 20,483.2 ms**（期望 200、零 503）；暖 **200 @ 9,383.8 ms**；`view=table` **200 @ 5,872.5 ms**；`nodes=0/edges=0/detail.rows=0`。100 ms livez 采样 0 非 200，**P99 229.7 ms ≥ 200 ms**（max 431.2 ms）。真实前台 Chrome `E10`–`E18` 见 §5（E12_table 两次实时尝试 503，独立 API 200 @18,635.9 ms，缓存截图 1,964 ms）。 |
| `ASPG-09` | **FAIL**（严格全 10 次 P95） | 10 次默认窗口全 **200**、`effectiveWindow.defaulted=true`、结构一致 `{connections:2, schemas:1, topTables:4, deniedTables:4, tables==topTables}`；32 天守卫 **400 `AUDIT_TIME_RANGE_EXCEEDED`**（`detail={maxDays:31, requestedDays:32}`）。干净顺序运行耗时 `[369, 20.1, 103.7, 123.8, 64.8, 23.1, 71, 115.4, 129, 72.7] ms`，**P95(全 10)=369 ms ≥ 200 ms**（稳态 2–10 P95=129 ms）；livez P99 **113.6 ms**（<200）。重启后“预热完成再等 2 s”定向复测：`[296.2, 104.2, 10.8, 10.3, 10.8, 26.6, 21.4, 107.2, 100, 79.2] ms`，**P95(全 10)=296.2 ms**、稳态 P95=107.2 ms、livez P99=132 ms。 |
| `ASPG-10` | **FAIL**（功能全过；livez P99 未达标） | 全部 6 项导出功能 **PASS**（见 §3.1）：turns CSV、v1 `includeProtocol=1`、v1 默认（实跑 `loadLinkedHandshakeRowsByTurnIds` 路径）、v2 diagnostic、问询包、64 MiB `413` 守卫均符合契约；容器 `/tmp/lucy-audit-export-*.zip` 全程及终态 **0**；`RestartCount=0`、`OOMKilled=false`、**0 `confirmed_stall`**。但各阶段 100 ms livez P99 为 **280 / 387.4 / 398.8 / 1,196.1 / 1,450.3 ms**（inquiry 单点 4,520.1 ms），全程 1,319 采样 0 非 200、**P99 1,169.6 ms ≥ 200 ms**。 |
| `ASPG-11` | **FAIL**（功能全过；livez P99 未达标） | `monitor/field`：未绑域 **200 @175.6 ms**（`bound:false`）；绑定临时域 `uat-pr2-r3-tmp` **200 @877.5 ms**（`bound:true`、`rows:[]` 合法空数组、`rowCount=0`）、livez P99 **26.8 ms**；临时配置精确还原（`matched=true`）。`governance/overview?hours=1000` **200 @20,219.1 ms**（`windowClamped=true`、`effectiveHours=720`、`windowHours=720`）；`agents?hours=720` **200 @20,243.9 ms → 200 @371.2 ms**（30 s 缓存命中）；livez P99 **325.1 ms ≥ 200 ms**（max 407.9）。`reconciliation/usage?hours=168&mode=diagnostic` **200 @6,678 ms**、`ok=true`、`asOfProof` 有效（`proofVersion=v2p5-1`, `seqUpperBound=7`, `dimensions=4`）；livez P99 **270.5 ms ≥ 200 ms**；无 stall、无停机。 |

### 3.1 `ASPG-10` 导出明细

| 导出 | 状态 | 耗时（ms） | 结果 |
| --- | --- | --- | --- |
| `GET /api/admin/audit/turns/export?hours=720` | **200** | 42,355.2 | CSV **33,773** 数据行 / 26 列 / 12,974,037 B / SHA-256 `c8fd28ac6b2762f403aa35efddbc0fc9a82cf1a347d6b2590f5f0265450f3c8c` |
| v1 `export-pack?since=72h&until=now&includeProtocol=1` | **200** | 60,555.4 | ZIP 12,277,014 B / SHA-256 `075e892aeec1a8f1dd7294ee4c87ff649e7ff15a3b0c16e9ea9d1f4c6831524d`；`testzip()` 通过；`access_log.csv` **33,448** 行（SHA-256 与 manifest 一致，所有 manifest 文件哈希一致） |
| v1 `export-pack?since=72h&until=now`（默认，未传 `includeProtocol`） | **200** | 22,869.4 | ZIP 12,277,016 B / SHA-256 `abf20a276dbd1d56763681322761296a7e0fe3f9de98fb9de2ede8db4f23f3eb`；`testzip()` 通过；**33,448** 行；manifest SHA-256 与所有文件哈希一致（实跑 v1 默认握手路径，无 stall、无泄漏） |
| v2 `export-pack-v2?from=72h&until=now&mode=diagnostic&confirmDiagnostic=true` | **200** | 4,426.2 | ZIP 1,376,266 B / SHA-256 `43f9a661c02b7c61fa5a9cd634dc14a48ccef03939612fc7b04d3fea420a4484`；`testzip()` 通过；`asOf=6`、`ledgerUpperSeq=6`、`spans.ledgerUpperSeq=6`、`spans.unsequenced=0`、`projectionComplete=true`、`scopeComplete=false`、`diagnosticIncomplete` 33,451 项；`calls-v2.csv` 0 行（`ledger_seq` 全 NULL）；manifest SHA-256 一致 |
| `export-inquiry-pack?turnId=lucy_req0314_t_29999` | **200** | 5,175.2 | ZIP 4,625 B / SHA-256 `9cd5d38e4a1d0e4d6ff1721b419f8dbf5e17a715ee00d1c75333e4ac74cfe63e`；`testzip()` 通过；条目 `turns.csv`(769 B) + `calls.csv`(3,646 B) |
| 30 天 `export-pack?since=30d&until=now&includeProtocol=1`（64 MiB 守卫） | **413** | 224,581 | `ERR_AUDIT_EXPORT_TOO_LARGE`：`导出内容超过 67108864 字节上限（约 64 MiB），请按时间切片缩小筛选范围后重试`；未生成本地文件，临时 ZIP 计数不变 |
| 临时 ZIP / 内存 / 进程卫生 | — | — | `/tmp/lucy-audit-export-*.zip`：before 0 → afterTurns 0 → afterV1 0 → afterV1Default 0 → afterV2 0 → afterInquiry 0 → afterBig 0 → final **0**；`docker stats` RSS：479.3 MiB → 411.6 → 456.7 → 624 → 558.1 → 475.1 → 623.7 → 657.9 MiB / 2 GiB；`RestartCount=0`、`OOMKilled=false` |

### 3.2 `ASPG-11` 观测与最终日志审计

- 全程容器日志 `grep -c confirmed_stall` = **0**；无 `webui-replace` / 替换冷却 / WebUI 停机（R2 的 4 次 stall 与 15 分 42 秒停机均未复现）。
- 容器级 `RestartCount=0`、`OOMKilled=false`；WebUI 进程正常运行至 teardown。
- `monitor/field` 临时域配置写入与还原均 200，`configAfterMatchesBefore=true`，无残留。
- 轮询采样：`ASPG-11` 三阶段 100 ms `/api/livez` 均 0 非 200；仅 P99 阈值在 governance（325.1 ms）与 reconciliation（270.5 ms）超 200 ms。

### 3.3 R1 → R2 → R3 对比

| 场景 | R1（`d561b96b`） | R2（`74fc44bd`） | R3（`c4b1d93b`） |
| --- | --- | --- | --- |
| ASPG-08 冷 30d access-map | 3/3 次 503 @10,635–15,860 ms | 200 @8,150.4 ms（暖 9.5 / table 3,136.4） | **冷 503 @20,483.2 ms**；暖 200 @9,383.8 ms；table 200 @5,872.5 ms |
| ASPG-08 livez P99 | 356.7 ms | 119.9 ms | **229.7 ms**（0 非 200） |
| ASPG-09 默认 10 连调 | 全 miss，1,627–6,431 ms；P95 6,431 ms | 全 200；冷 3,504 ms；稳态 4.3–12.4 ms；严格 P95 3,504 ms | 全 200；冷 369 ms；稳态 20–129 ms；**严格 P95 369 ms**（复测 296.2 ms，稳态 10–107 ms） |
| ASPG-09 / livez P99 | — | 123.4 ms | **113.6 ms**（复测 132 ms） |
| ASPG-10 turns CSV | 200 @36,712.8 ms | 200 @25,195.5 ms（33,773 行） | 200 @42,355.2 ms（33,773 行，同结构） |
| ASPG-10 v1 export-pack | 中断 + 泄漏 2.37 MB ZIP | 仍被杀（2 次 stall，泄漏 10.1 MB + 4.97 MB） | **200**：includeProtocol=1 @60,555.4 ms / 默认 @22,869.4 ms，均 33,448 行、ZIP/manifest 校验通过 |
| ASPG-10 v2 export-pack-v2 | 未执行 | 200 @12,356.3 ms，但阻塞 9.79 s 触发 stall | **200 @4,426.2 ms**，ZIP/SHA-256/as-of 字段通过，0 stall |
| ASPG-10 问询包 / 413 | 未执行 | 重试 200 @1,594.1 ms；413 @205,681.9 ms | 200 @5,175.2 ms；413 @224,581 ms（中文时间切片指引，临时文件 0） |
| ASPG-10 livez P99 | — | 阶段最高 1,200.3 ms | 全程 **1,169.6 ms**（阶段 280–1,450 ms） |
| ASPG-11 monitor bound | 200 @15,759.8 ms（触发 stall） | 503 @30,141.3 ms（两次） | **200 @877.5 ms**（`bound:true`，livez P99 26.8 ms） |
| ASPG-11 governance | 挂起 26.8 s 触发 stall | 200 @21,551 ms；agents 20,988.5 / 1,082.1 ms；livez P99 527 ms | 200 @20,219.1 ms；agents 20,243.9 / 371.2 ms；livez P99 **325.1 ms** |
| ASPG-11 reconciliation | 挂起 15.9 s 触发 stall | status 0 @21,520.9 ms，触发 stall，WebUI 停机 15 分 42 秒 | **200 @6,678 ms**（as-of proof 有效）；livez P99 **270.5 ms**；无 stall |
| 全程 `confirmed_stall` | 4 次 | 4 次（+停机 15 分 42 秒） | **0 次** |
| 泄漏临时 ZIP | 1 个 | 2 个 | **0 个** |

## 4. 真实前台 Chrome（`ASPG-08` / `E10`–`E18`）

浏览器：Playwright `chromium`，`channel:"chrome"`，`headless:false`，`viewport 1920×1080`，`deviceScaleFactor:1`，`timezoneId:"Asia/Shanghai"`；页面实测 `innerWidth=1920, innerHeight=1080, dpr=1, timezone=Asia/Shanghai`，UA `Chrome/159.0.0.0`。`pageerror=0`；`console.error` 共 4 条：2 条为 `E12_table` 实时请求 503（非预期，已记录），2 条为 `E13` 非法 `window=bogus` 预期 400（初始 + 重试）。

| 元素 | 覆盖场景 | 结果 | 浏览器耗时（ms） | 独立同窗 API 耗时（ms） | 截图 |
| --- | --- | --- | --- | --- | --- |
| `E10` | `/admin/access-map` 默认 168h 首访；空节点图态渲染常驻决定行 | **PASS** | **11,696** | 独立 API **297.5**（暖）；页面 API 10,304 | `01-access-map-default.png` |
| `E11` | 非匹配 `agent=__uat_nonexistent_agent__` → 筛选空态，无错误横幅 | **PASS** | **5,190** | 独立 API **34**；页面 API 5,127 | `05a-access-map-filter-empty.png` |
| `E12` | 点击「近 30 天」切换 `window=720h` → 200，空节点图态含决定信息 | **PASS** | **20,003** | 独立 API **201**（缓存）；页面 API 19,957（冷构建，接近 20 s 超时线） | `02-access-map-30d.png` |
| `E12_table` | 30 天数据表小时明细 → 200，0 行空态提示 | **FAIL（实时两次 503；缓存后 200）** | 2 次实时尝试 503：26,918 / 20,911；缓存后 **1,964** | 独立 API 第三次 **200 @18,635.9**；缓存响应 1,935 | `02b-access-map-30d-table.png` |
| `E13` | 非法 `window=bogus` → 中文错误横幅 + `access-map-error-retry`（重试再 400） | **PASS** | **262** | 独立 API **20.1**（400 `INVALID_ACCESS_MAP_PARAMETER`）；重试 400 | `04-access-map-error.png` |
| `E14` | 168h + 非匹配 agent 的 0 行小时明细 → `access-map-table-empty` 专用提示 | **PASS** | **2,221** | 独立 API **317**（detail rows 0）；页面 API 2,163 | `05b-access-map-filter-table-empty.png` |
| `E15` | 30 天 >5 万行拓扑与小时明细（夹具授权面 partial → 0 节点/0 行） | **PASS（加载/契约；live table 曾超时）** | 同 `E12` **20,003** | 30d API 200（冷构建实为 503/暖 9,383.8）；table 独立 API 200 @18,635.9 | `02-access-map-30d.png`、`02b-access-map-30d-table.png` |
| `E16` | 截断披露：受控 `page.route` 注入 `truncated:true`（列 42/24/24 + 明细 2001/2000/1），base 来自实时响应 | **PASS（受控）** | **454** | 未发真实请求（`routeHits=1` 受控注入） | `03-access-map-truncation.png` |
| `E17` | 时间窗切换、视图 Tab、筛选/Layer/审计深链控件组 | **PASS** | 同 `E12` **20,003** | 独立 API 201；审计深链 `hours=720` | `02-access-map-30d.png` |
| `E18` | 决定信息：窗口范围 / 快照哈希 / 覆盖率 / 计数 / 截断标志 / 上限说明 | **PASS** | 1,964（30d 表缓存）–20,003（30d 图） | 独立 API 201–18,635.9；E16 受控截断提示 | `02b-access-map-30d-table.png`、`03-access-map-truncation.png` |

- `E16` 受控注入说明：真实 30 天在复用卷夹具授权面 `partial` 下节点 0、明细 0 行，无法自然触发截断；通过 `page.route` 注入 `meta.truncation={truncated:true, columns:[{column:"agent", depth:0, totalCount:42, displayedCount:24, cap:24}]}` 与 `detail={rows:[1 row], totalRowCount:2001, truncated:true, totalCount:2001, cap:2000, displayedCount:1}`，页面同时渲染 `[data-testid="access-map-truncation-notice"]`（`图列节点超过上限（每列最多 24 个），已折叠并截断显示：Agent 实际 42 个，显示 24 个（上限 24 个）`）与 `[data-testid="access-map-detail-truncation-notice"]`（`小时明细共匹配 2001 条，超过单页上限 2000 条，已按上限截断显示：当前页展示 1 条。`）。
- `E12_table` 说明：两次实时浏览器请求均在 ~20 s 超时后返回 `503 ACCESS_MAP_READ_TIMEOUT`（与 `ASPG-08` 冷 30d 超时同源）；紧接着独立 API 第三次返回 200 @18,635.9 ms 并写入 60 s 缓存，随后 02b 截图在缓存命中下 1,935 ms 返回并成功渲染空态与决定信息。故 `02b` 截图有效但实时 30d 表首次加载在本环境超时，需如实记为失败尝试。
- `E18` 说明：默认 168h、30d 图与 30d 表均渲染 `access-map-resident-line`（关联口径、窗口起止、快照覆盖率、`config 77448f019bae92df · policy 46a63229…`）；默认/30d 正常响应 `truncation.truncated=false`，截断提示由 `E16` 受控注入覆盖。

## 5. WebUI 证据（机器可读汇总）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | --- | --- |
| WebUI 证据 | 前台 | 20003 ms | 19957 ms |

> 代表值：前台 Chrome 成功渲染项中最大浏览器耗时 `20003 ms`（`E12` 30d 切换）与同窗口页面 API `19957 ms`；独立同窗 API 缓存命中 `201 ms`（冷 30d API 本次超时 503；暖构建 9383.8 ms）。全量范围：浏览器成功项 `262–20003 ms`（`E12_table` 实时尝试 503 @26918/20911 ms），独立 API `20.1–18635.9 ms`，详见 §4。数值不含千分位逗号。

## 6. 观察项（供后续排期与判定说明）

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| `OBS-PR2-R3-01` | P1 | `ASPG-08` 冷 30d `access-map` 超过 20 s worker 超时（503 @20,483.2 ms）；暖构建 9,383.8 ms、table 5,872.5 ms；浏览器 `E12` 以 19,997 ms 擦线通过，`E12_table` 两次实时尝试均 503，第三次独立 API 200 @18,635.9 ms。 |
| `OBS-PR2-R3-02` | P1 | `ASPG-09` 严格全 10 次 P95 为 369 ms（干净顺序运行）/ 296.2 ms（预热完成后等待 2 s 的定向复测），均 ≥ 200 ms；瓶颈为重启后的首次调用（296–369 ms），后续调用可降至 10–129 ms；livez P99 达标（113.6 / 132 ms）。 |
| `OBS-PR2-R3-03` | P1 | `ASPG-10` 全部导出功能通过、0 stall、0 泄漏临时 ZIP；但各阶段 livez P99 为 280–1,450 ms（全程 1,169.6 ms），未达 200 ms 响应性目标。 |
| `OBS-PR2-R3-04` | P1 | `ASPG-11` monitor 200 @877.5 ms；governance overview/agents 冷 ~20.2 s、缓存命中 371.2 ms，livez P99 325.1 ms；reconciliation 200 @6,678 ms 且 as-of proof 有效，livez P99 270.5 ms。 |
| `OBS-PR2-R3-05` | 环境（判定说明） | 运行期宿主/VM 负载波动明显（容器内 `/proc/loadavg` 观测 4.33–25.88；同一 1M 行候选查询连续重复耗时 1.3–17.5 s）；其他会话容器（doris/hive/d10）在跑且未触碰。这是本次严格延迟断言失败的主要外因；功能修复本身全部通过。 |
| `OBS-PR2-R3-06` | P2 | 本次 `EXPLAIN`：audit-sources recorded SQL 选择 `SCAN als`（direct 2,404.7 ms；R2 为 `idx_als_ts`），legacy 选择 `idx_al_client_ip_ts`（R2 为 `idx_al_trace_cover`）；`sqlite_stat1` 52 行（R2 54）。两者仍无 `SCAN access_log`。 |
| `OBS-PR2-R3-07` | P2 | access-map worker 20 s 超时时 `worker.terminate()` 不能中断同步 `better-sqlite3` 查询；观察到线程数短时由 28 升至 50（超时工作继续完成），后续请求重建 worker 可能与残留查询竞争。 |
| `OBS-PR2-R3-08` | 运维 | 初始候选镜像 tag 在一次意外的 compose pull/build 后丢失；已从干净 HEAD `c4b1d93b` 按相同 build 参数重建同 tag 镜像并校验 `/app/BUILD_REVISION`（新镜像 ID `sha256:6563a6507958…`），如实披露。 |
| `OBS-PR2-R3-09` | 夹具 | 复用卷未改动：`grant.state=partial`（2 个 Agent `role_resolution_failed`）、节点 0、明细 0；`ledger_seq` 与 `role_ids` 全空，故 v2 CSV 0 行（`diagnosticIncomplete` 33,451 项）、monitor 绑定域返回合法空数组。 |

## 7. 收尾与脱敏

- 已执行 `docker compose -p lucy-uat-req0314 -f deploy/compose/docker-compose.sqlite-demo.yml -f inbox/docker-compose.req0314-scale.override.yml down`（容器与网络删除）；`docker ps -a --filter name=lucy-uat-req0314` 容器数为 **0**；named volume `lucy-uat-req0314_lucy-sqlite-demo-data` **保留**，未重灌。
- 已删除 `inbox/req0314-secrets`、`inbox/req0314-tmp`、`inbox/docker-compose.req0314-scale.override.yml`（含临时脚本、凭据、会话 Cookie、导出临时文件与容器日志）。
- 本目录 `report.md`、`evidence.json` 与 7 张截图不包含任何密码、bootstrap token、会话 Cookie、`Bearer`、JWT、密钥或 `readToken` 原文；已用 `scripts/gates/evidence-redaction-gate.mjs` 的 `scanBuffer` 对本目录全部文件扫描，**0 findings**。

## 8. 判定

**FAIL**。按硬约束 8 如实判定，不放宽任何硬断言：

1. `ASPG-08`：冷 30d `access-map` 返回 **503 `ACCESS_MAP_READ_TIMEOUT` @20,483.2 ms**（硬要求 200、零 503），livez P99 **229.7 ms ≥ 200 ms**；`E12_table` 两次实时浏览器请求均 503（独立 API 第三次 200 @18,635.9 ms；缓存后截图成功）。
2. `ASPG-09`：10 次均 200、默认窗口标记与结构一致、32 天守卫 400 正确、livez P99 113.6 ms，但严格全 10 次 P95 = **369 ms ≥ 200 ms**（定向复测 296.2 ms，稳态 10–129 ms）。
3. `ASPG-10`：6 项导出功能均通过、ZIP/manifest SHA-256 与 as-of 字段齐全、临时 ZIP 0、`confirmed_stall` 0；但 livez P99 全程 **1,169.6 ms**（阶段 280–1,450 ms）≥ 200 ms。
4. `ASPG-11`：三个端点功能均通过（monitor 200、governance `windowClamped=true/effectiveHours=720`、reconciliation 200 且 as-of proof 有效），无 stall/停机；但 governance livez P99 **325.1 ms**、reconciliation **270.5 ms** ≥ 200 ms。
5. 全程 `confirmed_stall` **0 次**（期望 0，R2 为 4 次）、泄漏临时 ZIP **0 个**（期望 0，R2 为 2 个）、`RestartCount=0`、`OOMKilled=false` —— R3 修复的核心阻断缺陷（导出主循环停顿、临时文件泄漏、monitor 超时、reconciliation 阻塞、v1 全表扫）均已消除；但在本次观测到的宿主负载条件下，若干严格延迟/冷启动硬断言（冷 30d map 503、严格首调用 P95、导出/治理阶段 livez P99）未通过，故不满足 `PASS WITH GAP` 条件，判定 **FAIL**。
