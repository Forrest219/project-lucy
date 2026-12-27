# REQ-0293 T0 补充跑次：PostgreSQL 活库 B 级验证（SC-01/02/04/05 与 SC-03 确认缺失分支）

| 元数据 | 内容 |
|---|---|
| 需求编号 / 版本 | REQ-0293（Spec v1.1 / Plan v1.1 基线） |
| 跑次日期 | 2026-12-21（UTC 约 14:57–15:05） |
| 代码基线 | `main` @ `dfc0c8c41559505a5959de71425580fa3f5de9ed`（`LUCY_GIT_SHA=dfc0c8c4…`，`LUCY_GIT_DIRTY=1`） |
| 镜像 / 运行时 | `project-lucy:postgres-demo`（构建时已传 `LUCY_GIT_SHA`）；容器内 `lucyVersion=0.43.0`、`bundledKtxVersion=0.16.0`、`/api/health` 回显同 SHA 且 `gitDirty=true` |
| 环境 | 隔离 compose 项目 `lucy-req0293-pg-verify`（`deploy/compose/docker-compose.postgres-demo.yml`），端口 `55193/57893/55493`，未触碰运行中的 `lucy-iqc-v043-iso-20261218-*` |
| 脚本 | [`scripts/uat/req0293-t0-pg-verify.mjs`](../../../scripts/uat/req0293-t0-pg-verify.mjs)（首版 /tmp 脚本的 stale 断言已按当前实现修正：sidecar 为 `entries[connId][schema].tables`、schema-structure 用 `rejections`、启用前须先 append Manifest、reconcile 走 `table-diff`） |
| 原始输出 | [`docs/reviews/evidence/2026-12-21-req0293-t0-pg-live/verify-output.txt`](evidence/2026-12-21-req0293-t0-pg-live/verify-output.txt) |
| 结论 | **PostgreSQL 子集 PASS**（SC-01/02/04/05 闭合；SC-03 确认缺失分支 live PASS；unknown 分支见 2026-12-21 补充跑次 [SC-03 unknown 故障注入报告](2026-12-21-req0293-sc03-unknown-fault-injection.md)：permission_denied／truncated 取得 B 级证据，timeout 于 v1.4 补测取得 PG 驱动 B 级证据 `unknown(timeout)`；MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW` 恒 `probe_error`，登记 Finding F-1）；**SC-09 与其余第一梯队驱动仍 BLOCKED**；≠ 可上线 |

## 1. 复现命令

```bash
mkdir -p /tmp/req0293-secrets
printf '<bootstrap-token>' > /tmp/req0293-secrets/webui-bootstrap-token
printf '<pg-password>' > /tmp/req0293-secrets/postgres-password
chmod 600 /tmp/req0293-secrets/*
export LUCY_GIT_SHA=$(git rev-parse HEAD) LUCY_GIT_DIRTY=1 \
  TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 BUILDX_BUILDER=default \
  LUCY_POSTGRES_DEMO_WEBUI_HOST_PORT=55193 LUCY_POSTGRES_DEMO_PROXY_HOST_PORT=57893 \
  LUCY_DEMO_POSTGRES_HOST_PORT=55493 LUCY_POSTGRES_DEMO_SECRET_DIR=/tmp/req0293-secrets
docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify up -d --build
node scripts/uat/req0293-t0-pg-verify.mjs
docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify down
```

## 2. 夹具（隔离库内预置，不在产品代码内执行 DDL）

demo 库 `dataforai` 原有 3 张基表（`superstore_orders` / `superstore_returns` / `superstore_people`），本跑次在隔离 PostgreSQL 16 容器内经 `psql` 预置：

- `v_req0293_orders_summary`（普通 `VIEW`，3 列）
- `mv_req0293_region_totals`（已填充 `MATERIALIZED VIEW`，3 列）
- `mv_req0293_unpopulated`（`WITH NO DATA` 物化视图，2 列）

## 3. 逐项结果

| SC | 结果 | B 级观察（实跑） |
|---|---|---|
| **SC-01** 发现口径 | **PASS（PostgreSQL 子集）** | `GET /live-schemas?refresh=1`：`dataforai.tableCount=6`（3 基表＋1 视图＋2 物化视图同口径计数）；`GET /live-tables`：`BASE TABLE`×3、`VIEW`×1、`MATERIALIZED VIEW`×2（含 `WITH NO DATA`），列数 3/3/2 一致 |
| **SC-02** 结构可读 | **PASS（PostgreSQL 子集）** | 批量 `POST /schema-structure`（3 个对象）：`tableCount=3`、`columnCount=8`、`rejections=0`、`deferred=0`，未填充物化视图列可读；返回 YAML 不含 `objectType/tableType/objectTypeEvidence` |
| **SC-03** 存在性三态 | **PARTIAL** | 开启持续感知（`PUT /discovery`，5 分钟）→ 首轮完成，快照 `discoveredInLibrary` 含视图与两张物化视图；`DROP VIEW` 后下一轮 reconcile 发出 `kind=missing` 变更事件且仅含 `dataforai.v_req0293_orders_summary`，`discoveredInLibrary` 随之移除该视图，`table-diff` 的 `notInLibrary` 精确命中该视图。**原跑次未**取得 permission_denied / timeout / truncated 的 `unknown` 分支 B 级证据；该部分已由 [2026-12-21 SC-03 unknown 故障注入补充跑次](2026-12-21-req0293-sc03-unknown-fault-injection.md) 补测（permission_denied／truncated PASS；timeout 于 v1.4 取得 PG 驱动 B 级证据 `unknown(timeout)`，见该报告 §7） |
| **SC-04** 启用主路径 | **PASS（PostgreSQL 子集）** | 未写 Manifest 直接启用视图 → HTTP 400 `TABLE_NOT_SCANNED` 硬拒；逐对象 `POST /schema-structure` 取 YAML → `POST /schema-manifests/demo-postgres/dataforai/tables`（`dryRun:false`）×3 成功；重复 append → `TABLE_ALREADY_EXISTS`（create-only 幂等）；随后 `PUT /enabled-tables` 接受 3 基表＋视图＋物化视图 |
| **SC-05** 类型元数据 sidecar | **PASS（PostgreSQL 子集）** | 容器内 `/data/lucy/.ktx-ui/object-types.json`：`version=1`、`entries["demo-postgres"]["dataforai"].generation` 为探针 `startedAt` 单调值、`tables.*` 类型精确（VIEW／MATERIALIZED VIEW／BASE TABLE）、`evidence.source="catalog"`、`confidence="high"`；文件权限 `600`；`grep objectType|tableType|objectTypeEvidence` 扫描 `/data/lucy/semantic-layer` 与 `/data/lucy/config/semantic-layer` 零命中（零 Manifest 污染） |
| **SC-09** 外部 Catalog | **未取得（BLOCKED）** | 本跑次未提供 Doris／SelectDB 外部 Catalog 夹具：`scripts/uat/setup-doris-hive-catalog.sh` 依赖的 `config_for_agents/hive.txt` 不存在，`docker-compose.doris-hive-uat.yml` 所需 `selectdb/doris.*:2.1.7` 镜像本地未缓存（本地仅有 `2.0.14`）。`SHOW FULL TABLES` 门禁／回退 `UNKNOWN`／`unknown(truncated)` 仍无 B 级证据，矩阵保持 `gated` |

## 4. 未覆盖 / 仍为 BLOCKED 的部分

- **SC-09**：Doris／SelectDB 外部 Catalog（见上）。
- **第一梯队其余驱动**：MySQL、SQL Server、SQLite 外部 Catalog 的活库 B 级证据本次未跑（仍保持 `gated`）；MySQL「权限隐藏对象真实错误码」与 `ktx sql` 错误码可达性（Spec §1.3 第 7/8 项）未取证。
- **SC-03 `unknown` 分支**：本跑次未覆盖；已由 [SC-03 unknown 故障注入补充跑次](2026-12-21-req0293-sc03-unknown-fault-injection.md) 在隔离 PG 内实测（permission_denied 三子路径与 truncated 三子路径 PASS；v1.4 经委托人授权做最小探针超时识别修复后在活 PG 锁注入下命中 `unknown(timeout)`，1409ms；MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW` 恒 `probe_error`，登记 Finding F-1 与 backlog REQ-0298）。
- **SC-06 / SC-07**：MCP 聚合／明细取数与 `freshness: unknown` 披露未纳入本次跑次。
- **T9**：前台浏览器 E1–E9 仍未执行。

## 5. 清理

- `docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify down`：容器与网络已移除；按 AGENTS 规则保留 named volume `lucy-req0293-pg-verify_lucy-postgres-demo-data`。
- 临时 secret 目录 `/tmp/req0293-secrets` 跑次后删除。

### 5.1 v1.4 timeout 补测收尾清理校验（2026-12-21 UTC 约 16:17–16:23）

- **关闭隔离栈**：`docker compose -f deploy/compose/docker-compose.postgres-demo.yml -f /tmp/req0293-mysql-override.yml -p lucy-req0293-pg-verify down --remove-orphans` → `lucy`／`postgres-db`／`mysql-db` 三容器与 `lucy-req0293-pg-verify_default` 网络均已移除；named volume `lucy-req0293-pg-verify_lucy-postgres-demo-data` 保留（未加 `-v`）。
- **残留核对（实际命令与输出）**：
  - `docker ps -a --format '{{.Names}}\t{{.Status}}' | grep -i req0293` → 无命中（`docker ps -a` 含已停止容器，确认无残留容器）。
  - `docker ps -a --filter label=com.docker.compose.project=lucy-req0293-pg-verify --format '{{.Names}}'` → 无输出。
  - `docker network ls --format '{{.Name}}' | grep -i req0293` → 无命中。
  - `docker volume ls --format '{{.Name}}' | grep -i req0293` → 仅 `lucy-req0293-pg-verify_lucy-postgres-demo-data`。
- **卷内与夹具回收核对（down 前）**：容器内 `ktx.yaml` 由 `.ktx/ktx.yaml.req0293-orig-2` 还原并 `chown 10001:10001`／`chmod 600`，`grep -c req0293 /data/lucy/ktx.yaml` = `0`；`.ktx/secrets/` 已空；`.ktx-ui/*.json` 无 `req0293` 字样；隔离 PG 内 `pg_roles` 无 `req0293` 角色、无夹具表，库 ACL 回到 `{=Tc/lucy,lucy=CTc/lucy}`、`dataforai` schema ACL 回到 `{lucy=UC/lucy}`；隔离 MySQL 内 `req0293` 用户数 `0`、`dataforai` 无残留表（MySQL sidecar 无 named volume，容器移除即销毁）；宿主 `/tmp/req0293-*` 已清空。
- **未触碰**：未操作任何运行中的 `lucy-iqc-v043-iso-20261218-*` 容器。

## 6. 补充跑次（SC-03 unknown 分支故障注入）

- 2026-12-21 在同一个隔离 compose 项目 `lucy-req0293-pg-verify`（复用镜像与 named volume）内补跑 SC-03 `unknown` 分支：受限角色 + 临时连接 + 真实 `pg_class` 行锁 + HTTP 持续发现端到端。
- 结果：`permission_denied`（无 SELECT／无 schema USAGE／PG 错误文本）与 `truncated`（maxObjects／budgetMs／默认 50 对象 10s 预算）均取得 B 级实测；`unknown` 不写 `missing` 事件已由 HTTP 端到端复验；v1.4 timeout 补测在 `pg_catalog.pg_namespace` 排他锁 + `query_timeout_ms:1000` 下由真实探针命中 `unknown(timeout)`（1409ms；同连接无锁对照 `exists` 455ms）；MySQL `SHOW CREATE TABLE` 经 `ktx sql` 被只读守卫拒绝（`SQL contains read/write operation: Show`）→ Finding F-1，登记 backlog REQ-0298。
- 详情与原始输出：[SC-03 unknown 故障注入报告](2026-12-21-req0293-sc03-unknown-fault-injection.md)。
