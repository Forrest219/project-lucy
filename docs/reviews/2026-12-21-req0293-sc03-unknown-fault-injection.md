# REQ-0293 SC-03 补充跑次：存在性探针 unknown 分支故障注入（隔离 Docker PostgreSQL 活库）

| 元数据 | 内容 |
|---|---|
| 版本 | v1.4（2026-12-21 timeout 分支补测追加；v1.3 为同日首轮未知分支跑次） |
| 需求编号 / 版本 | REQ-0293（Spec v1.4 / Plan v1.4 基线） |
| 跑次日期 | 2026-12-21（UTC 约 15:19–15:35 首轮；UTC 约 16:05–16:12 timeout 补测） |
| 代码基线 | `main` @ `dfc0c8c41559505a5959de71425580fa3f5de9ed`（`LUCY_GIT_SHA=dfc0c8c4…`，`LUCY_GIT_DIRTY=1`）；timeout 补测另含工作区未提交的最小探针补丁 `webui/server/object-existence-probe.ts`（新增 `KTX_QUERY_DEADLINE_RE`）＋定向单测，经 `docker cp` 注入运行中隔离容器后实跑（镜像本身仍构建自 `dfc0c8c4`） |
| 镜像 / 运行时 | `project-lucy:postgres-demo`（复用前一轮 T0 镜像与 named volume）；容器内 `lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`；隔离 MySQL 8.0.46 sidecar（timeout 补测临时 override，未入库）；PostgreSQL 16.16 |
| 环境 | 隔离 compose 项目 `lucy-req0293-pg-verify`（`deploy/compose/docker-compose.postgres-demo.yml`，timeout 补测另加 `/tmp/req0293-mysql-override.yml`），端口 `55193/57893/55493`；未触碰运行中的 `lucy-iqc-v043-iso-20261218-*` |
| 脚本 | [`scripts/uat/req0293-sc03-probe-harness.mts`](../../../scripts/uat/req0293-sc03-probe-harness.mts)（容器内 tsx 直调真实 `probeObjectExistence` / `probeObjectsExistenceBatch`）；[`scripts/uat/req0293-sc03-http-e2e.mjs`](../../../scripts/uat/req0293-sc03-http-e2e.mjs)（HTTP 持续发现端到端）；[`scripts/uat/req0293-sc03-timeout-diag.mts`](../../../scripts/uat/req0293-sc03-timeout-diag.mts)；[`scripts/uat/req0293-sc03-force-due.cjs`](../../../scripts/uat/req0293-sc03-force-due.cjs)（仅改状态文件调度时点）；[`scripts/uat/req0293-sc03-timeout-live.mts`](../../../scripts/uat/req0293-sc03-timeout-live.mts)（v1.4：真实修复后探针 → 真实 `ktx sql` → 活 PG／MySQL，mode `pg-control`／`pg-timeout`／`mysql-guard`） |
| 原始输出 | `docs/reviews/evidence/2026-12-21-req0293-sc03-unknown/`：[harness-all.json](evidence/2026-12-21-req0293-sc03-unknown/harness-all.json) · [harness-timeout.json](evidence/2026-12-21-req0293-sc03-unknown/harness-timeout.json) · [http-e2e.json](evidence/2026-12-21-req0293-sc03-unknown/http-e2e.json) · [timeout-observations.txt](evidence/2026-12-21-req0293-sc03-unknown/timeout-observations.txt) · [timeout-live-pg.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-pg.json)（v1.4） · [timeout-live-mysql-guard.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json)（v1.4） |
| 结论 | **SC-03 `unknown` 分支在 PostgreSQL 驱动上全部闭合**：`permission_denied`（3 子路径）、`truncated`（3 子路径）、HTTP 端到端（`unknown` 不写 `missing` 事件），以及 v1.4 的 **`timeout` 取得 B 级实测 PASS**（真实探针 → 真实 `ktx sql` → 活 PG 在 `pg_catalog.pg_namespace` 排他锁下返回 `{"state":"unknown","reason":"timeout"}`，1409ms）。**Finding F-1**：MySQL／外部 Catalog 分支经 `ktx sql` 发送 `SHOW CREATE TABLE` 被 KTX 0.16.0 只读守卫直接拒绝（`SQL contains read/write operation: Show`），实测恒为 `unknown(probe_error)`，本轮仅登记 finding 与 backlog（[REQ-0298](../../backlog/entries/REQ-0298-mysql-existence-probe-show-guard.md)），不改代码。**SC-09 与其余第一梯队驱动仍 `BLOCKED`；≠ 可上线** |

## 1. 目标与边界

- 目标：为 REQ-0293 SC-03（存在性三态）补齐此前仅由单测覆盖的 `unknown` 分支 B 级证据（`permission_denied` / `truncated` / `timeout`），并验证「`unknown` 不得折叠为 `missing`」在持续发现生产调用链上成立。
- 边界（v1.3 首轮）：不改运行代码与 KTX 源码；故障注入全部发生在**隔离 Docker 夹具**内（受限角色、临时连接、隔离 PG／MySQL 内预置 schema／表、真实行锁）；`ktx.yaml` 临时连接仅写入容器 named volume 并在清理时还原；不触碰运行中的其它 compose 项目；不 `commit`。
- 边界（v1.4 timeout 补测）：经委托人明示授权，仅对 `webui/server/object-existence-probe.ts` 做**最小超时识别修复**（新增共享 `KTX_QUERY_DEADLINE_RE` 并接入 PG／MySQL／SQL Server 的 timeout 判定）＋补对应单测；仍**不改 KTX 源码**、不改其它运行代码；MySQL／外部 Catalog `SHOW` 守卫阻塞仅登记 finding 与 backlog，不扩大本轮范围。

## 2. 复现命令

```bash
# 0. 复用隔离栈（镜像与 named volume 保留自前一 T0 跑次）
docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify up -d

# 1. 注入夹具（隔离 PG 内由 psql 预置：受限角色 + req0293_sc03 schema/2 张表；容器内临时连接与 secret）
#    - 角色：req0293_nosel / req0293_nousage / req0293_timeout / req0293_noconnect / req0293_sc03
#    - 临时连接（ktx.yaml，仅 named volume）：req0293-nosel / -nousage / -timeout / -timeout-t(query_timeout_ms:1000) / -noconnect / -sc03
#    - 探针 harness 与脚本拷入容器 /tmp 后以镜像自带 tsx 运行

# 2. 非超时分支（真实探针模块 + 真实 ktx CLI + 活 PG）
docker exec lucy-req0293-pg-verify-lucy-1 sh -lc \
  'cd /app/webui && /app/webui/node_modules/.bin/tsx /tmp/req0293-sc03-harness.mts all'

# 3. timeout 分支：另一会话持有 pg_catalog.pg_class ACCESS EXCLUSIVE 锁（首轮，落 probe_error）
#    docker exec -d postgres-db psql -f <BEGIN; LOCK TABLE pg_catalog.pg_class IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(10); COMMIT;>
docker exec lucy-req0293-pg-verify-lucy-1 sh -lc \
  'cd /app/webui && /app/webui/node_modules/.bin/tsx /tmp/req0293-sc03-harness.mts timeout'

# 4. HTTP 端到端（真实持续发现 worker）：新连接 req0293-sc03 + 独立 schema
node scripts/uat/req0293-sc03-http-e2e.mjs

# 5. 清理：还原 ktx.yaml、DROP 夹具 schema/角色、清理 secret 与 state，compose down（保留 named volume）
docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify down
```

v1.4 timeout 补测新增步骤（口令／令牌为本次隔离环境自设临时值，以占位符表示，不写入仓库）：

```bash
# A. 拉起临时 MySQL 8.0 sidecar（override 未入库，无宿主端口）
docker compose -f deploy/compose/docker-compose.postgres-demo.yml -f /tmp/req0293-mysql-override.yml \
  -p lucy-req0293-pg-verify up -d
#    MySQL 夹具：t_keep／t_timeout；用户 req0293_mysql 用 mysql_native_password（caching_sha2_password 无 TLS 时 mysql2 报需 RSA public key）
#    PG 夹具角色：req0293_pgto（CONNECT + USAGE + SELECT）
#    临时连接注入容器 /data/lucy/ktx.yaml：
#      req0293-pg-timeout-t   driver postgres, query_timeout_ms: 1000, schemas [dataforai], enabled_tables []
#      req0293-mysql-timeout  driver mysql,    schemas [dataforai], enabled_tables []
#    备份原 ktx.yaml 为容器内 /data/lucy/.ktx/ktx.yaml.req0293-orig-2（清理时还原）

# B. 把工作区修复后探针与 harness 拷入运行中的隔离容器
docker cp webui/server/object-existence-probe.ts lucy-req0293-pg-verify-lucy-1:/app/webui/server/object-existence-probe.ts
docker cp scripts/uat/req0293-sc03-timeout-live.mts lucy-req0293-pg-verify-lucy-1:/tmp/req0293-sc03-timeout-live.mts

# C. 对照（无锁）→ {"state":"exists"}
docker exec lucy-req0293-pg-verify-lucy-1 sh -lc \
  'cd /app/webui && POSTHOG_DISABLED=1 /app/webui/node_modules/.bin/tsx /tmp/req0293-sc03-timeout-live.mts pg-control'

# D. timeout 注入：另一 PG 会话锁 pg_catalog.pg_namespace（不阻塞新连接建立），再跑 pg-timeout
docker exec -d lucy-req0293-pg-verify-postgres-db-1 sh -lc \
  'PGPASSWORD=<fixture-pg-password> psql -v ON_ERROR_STOP=1 -U lucy -d dataforai -f /tmp/l3.sql > /tmp/l3.out 2>&1'
#    /tmp/l3.sql: BEGIN; LOCK TABLE pg_catalog.pg_namespace IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(20); COMMIT;
docker exec lucy-req0293-pg-verify-lucy-1 sh -lc \
  'cd /app/webui && POSTHOG_DISABLED=1 /app/webui/node_modules/.bin/tsx /tmp/req0293-sc03-timeout-live.mts pg-timeout'

# E. MySQL 守卫观察（finding 取证，不改代码）
docker exec lucy-req0293-pg-verify-lucy-1 sh -lc \
  'cd /app/webui && POSTHOG_DISABLED=1 /app/webui/node_modules/.bin/tsx /tmp/req0293-sc03-timeout-live.mts mysql-guard'
```

> 夹具临时口令/令牌均为本次隔离环境自设值，不写入文档与仓库。

## 3. 注入夹具（隔离库内预置，不在产品代码内执行 DDL）

- **隔离 PG 角色**（`dataforai` 库；REVOKE PUBLIC CONNECT 后逐角色授权）：
  - `req0293_nosel`：CONNECT + schema USAGE，**无** SELECT；
  - `req0293_nousage`：仅 CONNECT，**无** schema USAGE；
  - `req0293_timeout`：CONNECT + USAGE + SELECT，额外 `ALTER ROLE … SET statement_timeout='1ms'`（用于对照实测：KTX 会以连接级 `statement_timeout` 覆盖该设置，故对 `-timeout-t` 连接改用 `query_timeout_ms: 1000`）；
  - `req0293_noconnect`：无 CONNECT 权限（连接阶段即报 `permission denied for database "dataforai"`）；
  - `req0293_sc03`（HTTP 端到端专用）：CONNECT + 仅 `req0293_sc03` schema 的 USAGE/SELECT。
- **临时连接**：在容器内 `/data/lucy/ktx.yaml` 追加上述连接（密码指向 `/data/lucy/.ktx/secrets/*`，mode 600）；实验前备份原文件，清理时还原。
- **HTTP 端到端 schema**：`CREATE SCHEMA req0293_sc03`，初置 `t_keep` 与 `t_target_unknown`。
- **超时故障（首轮）**：隔离 PG 另一会话持有 `pg_catalog.pg_class` 的 `ACCESS EXCLUSIVE` 行级表锁（仅 10s 窗口），令探针只读查询真实受阻；该锁同时阻塞新连接启动，最终落在探针 8s `execFile` 预算之外（见 §7）。
- **超时故障（v1.4）**：隔离 PG 另一会话持有 `pg_catalog.pg_namespace` 的 `ACCESS EXCLUSIVE` 锁（`BEGIN; LOCK TABLE pg_catalog.pg_namespace IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(20); COMMIT;`），连接建立不受影响，探针只读查询真实触发 `query_timeout_ms: 1000` deadline。
- **v1.4 额外夹具**：隔离 MySQL 8.0.46 sidecar 内 `dataforai.t_keep`／`t_timeout` 与受限账号 `req0293_mysql`（`mysql_native_password`，仅 `SELECT ON dataforai.*`）；隔离 PG 角色 `req0293_pgto`（CONNECT＋USAGE＋SELECT）；两条临时连接 `req0293-pg-timeout-t`（`query_timeout_ms: 1000`）与 `req0293-mysql-timeout`。
- **调度时点**：`req0293-sc03-force-due.cjs` 仅删除 `live-table-discovery.json` 中该 schema 的 `lastAttemptAt`（不改产品逻辑），把下一轮 discovery 提前到下一个 30s tick。

## 4. 逐项结果（全部为实跑 B 级观察）

| 场景 | 注入 / 输入 | 观察结果 | 判定 |
|---|---|---|---|
| 对照：存在 | `demo-postgres`（lucy 超管）探针 `dataforai.superstore_orders` | `{"state":"exists"}` | PASS |
| 对照：缺失 | 同连接探针不存在表 `req0293_absent_table` | `{"state":"missing"}` | PASS |
| `permission_denied`（无 SELECT） | `req0293-nosel` 探针 `superstore_orders`（有 USAGE） | `{"state":"unknown","reason":"permission_denied","detail":"pg:no_select_privilege"}` | **PASS（B）** |
| `permission_denied`（无 schema USAGE） | `req0293-nousage` 探针 `superstore_orders` | `{"state":"unknown","reason":"permission_denied"}` | **PASS（B）** |
| `permission_denied`（PG 错误文本路径） | `req0293-noconnect` 探针（连接阶段 `permission denied for database "dataforai"`） | `{"state":"unknown","reason":"permission_denied"}` | **PASS（B）** |
| `truncated`（maxObjects 分支） | `probeObjectsExistenceBatch(..., { maxObjects: 2 })`，4 个候选 | 索引 0–1 返回 `exists`；索引 2–3 `{"state":"unknown","reason":"truncated"}` | **PASS（B）** |
| `truncated`（budgetMs 分支） | `probeObjectsExistenceBatch(..., { budgetMs: 1 })`，3 个候选 | 索引 0 `exists`；索引 1–2 `unknown(truncated)` | **PASS（B）** |
| `truncated`（真实默认上限 50 / 10s） | 52 个候选（1 存在 + 51 不存在） | 耗时约 10238ms：`exists`=1、`missing`=25、`unknown(truncated)`=26（约 0.38s/对象，**10s 预算先于 50 对象上限触发**；见 §5.2） | **PASS（B，截断生效）** |
| `timeout`（v1.4 修复后探针，PG 驱动活库） | 连接 `req0293-pg-timeout-t`（`query_timeout_ms: 1000`），另一会话持 `pg_namespace` ACCESS EXCLUSIVE 锁；同连接无锁对照先返回 `exists`（455ms） | **`{"state":"unknown","reason":"timeout"}`**，1409ms（[timeout-live-pg.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-pg.json)）；同窗口 raw `ktx sql` exit=1、stderr `query exceeded 1s` | **PASS（B）** |
| `timeout`（首轮修复前，PG 驱动活库，历史记录） | `pg_class` ACCESS EXCLUSIVE 锁 10s（阻塞新连接启动） | 探针返回 `{"state":"unknown","reason":"probe_error"}`（**未**折叠为 `missing`；`reason` 不是 `timeout`） | PARTIAL → 已由 v1.4 取代（保留原始输出） |
| MySQL 探针（v1.4 finding 取证） | 连接 `req0293-mysql-timeout`，表 `dataforai.t_keep`；raw `ktx sql` 先证 `SELECT 1` 成功 | raw `SHOW CREATE TABLE` exit=1、stderr `SQL contains read/write operation: Show`；探针 `{"state":"unknown","reason":"probe_error"}`，419ms（[timeout-live-mysql-guard.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json)） | **FINDING F-1（未修；不折叠为 `missing`）** |
| HTTP 端到端：`unknown` 不写 `missing` 事件 | 连接 `req0293-sc03` 触发 4 轮 discovery：①初置 2 表；②DROP `t_target_unknown` + REVOKE schema USAGE；③GRANT USAGE + 新建 `t_target_missing`；④DROP `t_target_missing` | 轮 2 快照移除该表且 `listDiffMissing=["req0293_sc03.t_target_unknown"]`，但 `events=[]`（**无 missing 事件**）；轮 4 权限完整时 DROP → `events` 出现 `kind:"missing"` 且 `tables=["req0293_sc03.t_target_missing"]`（见 [http-e2e.json](evidence/2026-12-21-req0293-sc03-unknown/http-e2e.json)） | **PASS（B）** |

## 5. 关键观察与缺口

1. **`reason:"timeout"` 的 PG 路径已闭合（v1.4）**：首轮曾观察到「探针 PG 分支以 `/timed out|statement timeout/i` 匹配错误文本（`webui/server/object-existence-probe.ts`），但 KTX 0.16.0 把 PostgreSQL SQLSTATE `57014` 改写为通用文案 `query exceeded Ns`，真实超时落到 `probe_error`」。经委托人授权，v1.4 新增共享常量 `KTX_QUERY_DEADLINE_RE = /query exceeded\s+\d+s\b/i` 并接入 PG／MySQL／SQL Server 三个 timeout 判定（[`webui/server/object-existence-probe.ts:51`](../../../webui/server/object-existence-probe.ts)），补定向单测（[`webui/server/__tests__/req0293-view-and-mv.test.ts:324`](../../../webui/server/__tests__/req0293-view-and-mv.test.ts)）；随后在隔离活 PG 上实测命中 `unknown(timeout)`（1409ms）。该修复在本次落盘时仍为**未提交工作区改动**（见 §7）。
2. **Finding F-1（不修，仅登记）：MySQL／外部 Catalog 探针经 `ktx sql` 发 `SHOW CREATE TABLE` 被只读守卫恒拒**。KTX 0.16.0 的 `ktx_daemon/sql_analysis.py`（`assets/python/kaelio_ktx-0.16.0-py3-none-any.whl`）要求只读 SQL 根节点为 `exp.Select`／`exp.Union`，`exp.Show` 在读写节点禁止列表中；`ktx sql` 在到达 MySQL 之前即返回 `SQL contains read/write operation: Show`。隔离 MySQL 8.0.46 实测 `SELECT 1` 经 `ktx sql` 正常成功、`SHOW CREATE TABLE dataforai.t_keep` exit=1 被拒，真实探针 `mysql-guard` 返回 `unknown(probe_error)`（419ms）。这一边界仓库早已确立（[`docs/specs/lucy-20261111-catalog-scan-read-path-spec.md:89`](../../specs/lucy-20261111-catalog-scan-read-path-spec.md)「`ktx sql` 在 KTX 0.16.0 中拒绝 `SHOW`…因此 `SHOW` 不得再交给 `ktx sql`」；[`docs/specs/lucy-20261113-external-catalog-column-read-spec.md:82`](../../specs/lucy-20261113-external-catalog-column-read-spec.md)），REQ-0293 的 MySQL／外部 Catalog 存在性探针违反该既有边界。后果：该通道下探针**恒为 `unknown(probe_error)`**（安全，不折叠为 `missing`），但 MySQL 驱动的 `missing`／`permission_denied`／`timeout` 都无法经该通道取得；且 1146／1044／1142 数字错误码永远到不了探针，Spec §1.3 第 7/8 项仍为 C 级。建议另立项改为 mysql2 直连（参考 `webui/server/metadata-channel.ts`／`catalog-show.ts` 既有通道）并重取 MySQL 三态证据；本轮按委托人裁决只登记 finding 与 backlog（[REQ-0298](../../backlog/entries/REQ-0298-mysql-existence-probe-show-guard.md)）。
3. **默认批预算先于对象上限触发**：本环境每次 `ktx sql` 探针约 0.38s，10s 预算实际在第 25–26 个候选处截断（返回 `unknown(truncated)`），50 对象上限未成为首个瓶颈；D3 有界性与「超限不得判 missing」仍被实测验证。
4. **PG 活库表清单不过滤权限**：`live-tables` 的 `pg_class` 查询不带权限过滤（`webui/server/live-tables.ts:102-111`），因此「对象仍在但无权限」不会成为 missing 候选；本轮 HTTP 端到端按「先删对象 + 再撤 USAGE」构造，才能在生产调用链上真实触达 `unknown` 并验证事件抑制。
5. **仍未覆盖**：SC-09（Doris／SelectDB 外部 Catalog）仍 `BLOCKED`（缺 `config_for_agents/hive.txt` 与 `selectdb/doris.*:2.1.7` 镜像）；SQL Server／SQLite 驱动未跑（SQLite 探针源码无 timeout 分类分支、SQL Server 连接器仅映射 `ETIMEOUT`，均为 A 级）；MySQL `timeout`／`permission_denied`／`missing` 被 Finding F-1 阻塞；SC-06/07 MCP 取数与 `freshness: unknown` 披露未跑；T9 前台浏览器未执行。**≠ 可上线**。

## 6. 清理

首轮（v1.3）：

- 先停 `lucy` 容器冻结发现 worker 写入，再还原容器内 `/data/lucy/ktx.yaml`（移除 6 条临时连接与前一 T0 跑次追加的两条测试 `enabled_tables` 条目，恢复为 `superstore_orders`／`superstore_returns`／`superstore_people` 三条）；删除容器 `.ktx/secrets/req0293-*-password`（目录已空）与卷内备份文件 `.ktx/ktx.yaml.req0293-orig`。
- 隔离 PG 内（单事务）：`DROP SCHEMA IF EXISTS req0293_sc03 CASCADE`（级联删除 `t_keep`）、`GRANT CONNECT ON DATABASE dataforai TO PUBLIC`、`DROP OWNED BY` 后逐个 `DROP ROLE` 全部 5 个 `req0293_*` 夹具角色；复核 `pg_namespace`／`pg_roles`／`pg_class` 均无 `req0293` 残留，库 ACL 恢复为 `{=Tc/lucy,lucy=CTc/lucy}`、`dataforai` schema ACL 为 `{lucy=UC/lucy}`。
- 清理 `.ktx-ui/live-table-discovery.json`、`live-table-snapshots.json`、`live-table-events.json`、`object-types.json` 中 `req0293-sc03` 条目与附带测试对象引用（复写后核验四文件均无 `req0293` 字样，属主仍为 `lucy` uid 10001）；容器 `/tmp` 下 harness 副本随容器移除。
- `docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify down`：三个容器与默认网络均已移除，named volume `lucy-req0293-pg-verify_lucy-postgres-demo-data` 保留；删除宿主 `/tmp/req0293-*` 全部临时文件与 `inbox/req0293-sc03-harness.mts`／`inbox/req0293-timeout-diag.mts` 副本（早前轮次的 `inbox/review-req0293-*-prompt.md` 评审提示词保留，未触碰）。
- 清理后最终核对：`docker ps -a` 无 `lucy-req0293` 容器；卷内 `ktx.yaml` 与四个状态文件 `grep -il req0293` 无命中。未触碰任何运行中的 `lucy-iqc-v043-iso-20261218-*` 容器。

v1.4 timeout 补测（本轮追加，清理明细见 §7.4）：

- 还原容器内 `ktx.yaml`（用 `.ktx/ktx.yaml.req0293-orig-2` 回退并 `chown 10001:10001`／`chmod 600`；复核 `grep -c req0293 /data/lucy/ktx.yaml` = 0）、把备份文件与两条临时连接 secret 移出 volume 到容器 `/tmp/req0293-quarantine`，随 `down` 与注入的探针文件、harness 副本一并移除（volume 内 `.ktx/secrets/` 已空）。
- 隔离 MySQL 内 `DROP TABLE dataforai.t_keep, dataforai.t_timeout`、`DROP USER 'req0293_mysql'@'%'`、`FLUSH PRIVILEGES`（复核 `mysql.user` 无 `req0293` 用户、库内无残留表；MySQL sidecar 无 named volume，容器移除即销毁）；隔离 PG 内 `REVOKE ALL`（数据库与 schema）／`DROP OWNED BY`／`DROP ROLE req0293_pgto`，复核 `pg_roles` 无 `req0293` 角色、无夹具表，库 ACL 回到 `{=Tc/lucy,lucy=CTc/lucy}`、`dataforai` schema ACL 回到 `{lucy=UC/lucy}`。
- 停 `lucy` 容器后复核 `.ktx-ui/*.json` 无 `req0293` 残留；`docker compose -f deploy/compose/docker-compose.postgres-demo.yml -f /tmp/req0293-mysql-override.yml -p lucy-req0293-pg-verify down`（保留 named volume）；删除宿主 `/tmp/req0293-*`（含 `/tmp/req0293-ev`、`/tmp/req0293-secrets`、`/tmp/req0293-mysql-override.yml`、`/tmp/req0293-out-*`、SQL 文件）。
- 清理后核对：`docker ps -a` 无 `lucy-req0293` 容器；卷内 `ktx.yaml` 无 `req0293` 连接；未触碰其它运行中的隔离栈。

## 7. timeout 分支补测（v1.4 追加）

### 7.1 数据与授权

- 首轮结论：`timeout` 分支在真实 PG 超时／锁阻塞下仅返回 `unknown(probe_error)`（不折叠为 `missing`），`reason:"timeout"` 无 B 级证据。
- 委托人两项裁决：① **授权最小修复探针超时识别**，在隔离 PG 活库重跑补 B 级证据；② MySQL／外部 Catalog 探针 `SHOW` 只读守卫阻塞**只登记 finding 与 backlog**，不扩大本轮代码范围。
- 改动范围（未提交）：`webui/server/object-existence-probe.ts` 新增导出常量 `KTX_QUERY_DEADLINE_RE`（`:51`），并接入 `classifyMysqlError`（`:82`）、`probePostgresExistence`（`:259`）、`probeSqlServerExistence`（`:309`）；`webui/server/__tests__/req0293-view-and-mv.test.ts` 新增一条覆盖正则正反例、MySQL 分类器、PG 规范／原生 timeout 文案、SQL Server 规范文案与无关错误仍 `probe_error` 的用例（`:324`）。定向单测 `npx vitest run webui/server/__tests__/req0293-view-and-mv.test.ts` → **18 passed**；`npm run typecheck` → exit 0。新增 harness `scripts/uat/req0293-sc03-timeout-live.mts`。

### 7.2 KTX 0.16.0 行为定论（A 级源码，镜像内 `/usr/local/lib/node_modules/@kaelio/ktx`）

- `dist/context/connections/query-deadline.js`：`queryDeadlineExceededError` 文案为 `` `query exceeded ${Math.round(deadlineMs/1000)}s` ``；默认 30000ms，可由连接 `query_timeout_ms` 覆盖。
- `dist/connectors/postgres/connector.js`：PG 池 startup option `-c statement_timeout=<deadlineMs>`；SQLSTATE `57014` 统一映射为该规范文案。
- `dist/connectors/mysql/connector.js`：仅 errno `3024` 映射为规范文案（1317 等原样透传）；每条查询前 `SET SESSION max_execution_time = <deadlineMs>`。
- `dist/connectors/sqlserver/connector.js`：仅 `error.code === 'ETIMEOUT'` 映射为规范文案。
- `dist/sql.js`：catch 仅将 `error.message` 写入 stderr，无 cause 链——原始 vendor 文案（如 `statement timeout`）不过 CLI。
- 因此探针必须识别 `query exceeded Ns` 才能得到 `reason:"timeout"`；这也是 v1.4 最小修复的依据。

### 7.3 实跑结果（B 级）

| 观测 | 命令 / 注入 | 结果 |
|---|---|---|
| PG 无锁对照 | `timeout-live.mts pg-control`（`req0293-pg-timeout-t`，`query_timeout_ms: 1000`） | `{"state":"exists"}`，455ms |
| PG deadline 基线 | `ktx sql -c req0293-pg-timeout-t "SELECT pg_sleep(2)"` | exit=1，stderr `query exceeded 1s`（约 1s） |
| PG 锁窗口 raw | `pg_namespace` ACCESS EXCLUSIVE 锁下 `ktx sql "SELECT oid FROM pg_catalog.pg_namespace LIMIT 1"` | exit=1，stderr `query exceeded 1s`（约 2s）；同窗口 `SELECT 1` 无锁成功，连接建立不受阻 |
| **PG 探针 timeout** | 同一锁窗口内 `timeout-live.mts pg-timeout` | **`{"state":"unknown","reason":"timeout"}`，1409ms**（[timeout-live-pg.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-pg.json)） |
| MySQL 通道可用性 | `ktx sql -c req0293-mysql-timeout "SELECT 1 AS ok"` | exit=0，正常 JSON（`rowCount=1`） |
| MySQL `SHOW` 守卫 | `ktx sql -c req0293-mysql-timeout "SHOW CREATE TABLE dataforai.t_keep"` | exit=1，stderr `SQL contains read/write operation: Show` |
| MySQL 探针 | `timeout-live.mts mysql-guard` | `{"state":"unknown","reason":"probe_error"}`，419ms（[timeout-live-mysql-guard.json](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json)） |

- 运行说明：隔离镜像构建于 `dfc0c8c4`（探针无补丁）；本轮将工作区修复后的 `object-existence-probe.ts` 经 `docker cp` 拷入运行中容器 `/app/webui/server/object-existence-probe.ts`（容器内 grep 已确认 `KTX_QUERY_DEADLINE_RE`），harness 亦 `docker cp` 至 `/tmp` 并由镜像自带 tsx 运行。**未经表名／连接名夹带文案，未 stub `runSqlImpl`**——全部为真实探针 → 真实 `ktx sql` CLI → 活库。
- 未采用／不可行的注入路径（记录以免重试）：`pg_class` 排他锁会阻塞新连接启动（10s pg-pool `Connection terminated due to connection timeout`，且探针 8s `execFile` 先杀）→ 首轮已证落 `probe_error`；MySQL KILL QUERY 路线因 `SHOW` 被守卫拒绝而不可达；MySQL 默认 `caching_sha2_password` 无 TLS 时报需 RSA public key，夹具改用 `mysql_native_password`。

### 7.4 残留缺口（不虚标）

- `reason:"timeout"` 的 B 级证据**仅覆盖 PostgreSQL 驱动**；PG 路径完整闭合（`permission_denied`／`truncated`／`timeout`／HTTP 端到端）。
- MySQL／外部 Catalog 驱动被 Finding F-1（`SHOW` 只读守卫）阻塞：`timeout`／`permission_denied`／`missing` 均无法经 `ktx sql` 通道取得，已登记 backlog [REQ-0298](../../backlog/entries/REQ-0298-mysql-existence-probe-show-guard.md)（S0，未立 Spec）。
- SQLite 探针源码无 timeout 分类分支（A 级）；SQL Server 无本地镜像且 KTX 仅映射 `ETIMEOUT`（A 级）——二者均未取得 `timeout` B 级证据。
- SC-09（Doris／SelectDB 外部 Catalog）仍 `BLOCKED`；SC-06/07 MCP 取数、T9 前台浏览器未执行。**≠ 可上线；≠ S5 收口**。
