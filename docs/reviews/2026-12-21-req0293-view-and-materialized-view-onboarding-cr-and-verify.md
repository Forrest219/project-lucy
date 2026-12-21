# REQ-0293 代码评审（CR）与验证报告

- **需求编号**：REQ-0293（视图与物化视图作为一等可接入源——第一梯队五类连接）
- **基线版本**：Spec `v1.0` / Plan `v1.0` / Backlog `S3`（2026-12-21 定稿）
- **评审与验证日期**：2026-12-21
- **结论**：**代码实现与独立 CR 通过（PASS）**；单元/集成/前端回归测试（**321/321**）、类型检查、前端构建与 6 项仓库门禁全部 **PASS**；**Docker 活库验证**：原跑次因未传 `LUCY_GIT_SHA` 中断且二次补跑触发工具策略拦截 `POLICY_DECISION_DENY`，当时记为 `BLOCKED`；**2026-12-21 补跑（`LUCY_GIT_SHA=dfc0c8c4…`，`LUCY_GIT_DIRTY=1`）PostgreSQL 子集 PASS**（SC-01/02/04/05 与 SC-03 确认缺失分支，见 §4 与 [T0 PostgreSQL 活库验证报告](2026-12-21-req0293-t0-pg-live-verification.md)；同日在同一隔离栈补测 SC-03 `unknown` 分支：`permission_denied`／`truncated` B 级 PASS、`unknown` 不写 `missing` 事件 HTTP 端到端 PASS；v1.4 timeout 补测（经授权的最小探针超时识别修复 `KTX_QUERY_DEADLINE_RE`，未提交工作区改动经 `docker cp` 注入隔离容器后实跑）命中 `unknown(timeout)`（PG 驱动 1409ms，B 级 PASS），MySQL／外部 Catalog 因 `ktx sql` 只读守卫拒 `SHOW` 恒 `probe_error`（Finding F-1，登记 backlog REQ-0298 未修），见 [SC-03 unknown 故障注入报告](2026-12-21-req0293-sc03-unknown-fault-injection.md)）；**SC-09（Doris／SelectDB 外部 Catalog）与其余第一梯队驱动仍 `BLOCKED`**。

---

## 1. 交付范围与 SC-12 边界核查

### 1.1 新增文件（4 个）
- `webui/server/object-types.ts`：统一对象类型枚举（`BASE TABLE` / `VIEW` / `MATERIALIZED VIEW` / `UNKNOWN`）、连接类型白名单 `objectTypeWhitelist(protocol)`、大小写/变体归一与证据构造（绝不将 `UNKNOWN` 折叠为 `BASE TABLE`）。
- `webui/server/object-existence-probe.ts`：存在性三态探针（`exists` / `missing` / `unknown`），覆盖 PostgreSQL 5 分支、MySQL/MariaDB/Doris/StarRocks（含 `SHOW GRANTS` 显式过滤 `GRANT USAGE ON *.*` 零权限占位符）、SQL Server（`OBJECT_ID` + Schema `VIEW DEFINITION`）、SQLite（`sqlite_master`）及 External Catalog；批量探针受 50 对象上限、并发 1、10s 总预算与单对象 8s/3s 超时约束。
- `webui/server/object-types-sidecar.ts`：`.ktx-ui/object-types.json` 原子 sidecar（按 `projectRoot` 串行异步锁、`0o600` 临时文件 + `rename` 原子替换、stale-generation 丢弃、24h TTL / 损坏回退 `UNKNOWN`、高 `UNKNOWN` 占比降级判定）。
- `webui/server/__tests__/req0293-view-and-mv.test.ts`：17 项 REQ-0293 专项测试（覆盖 SC-01–SC-10 及真实 `better-sqlite3` 表 + 视图 + FTS5 虚表库）；v1.4 新增 1 条 KTX 超时文案识别用例后共 18 项。

### 1.2 修改文件（服务端 / 共享 / 前端 / 治理文档）
- **共享与服务端（9 个）**：
  - `webui/shared/schema-table-rejection.ts`
  - `webui/server/sqlite-metadata.ts`
  - `webui/server/live-catalog.ts`
  - `webui/server/live-tables.ts`
  - `webui/server/schema-structure.ts`
  - `webui/server/schema-structure-batch.ts`
  - `webui/server/live-table-discovery.ts`
  - `webui/server/project.ts`
  - `webui/server/proxy/mcp-proxy.ts`
- **前端白名单（SC-12 精确 4 文件，经 `git diff --name-only -- webui/src/` 验证零越界）**：
  1. `webui/src/lib/types.ts`
  2. `webui/src/lib/prepareSchemaStructure.ts`
  3. `webui/src/components/connections/SchemaDiscoveryCells.tsx`
  4. `webui/src/pages/connections/ConnectionOverview.tsx`
  - `EditConnectionDialog.tsx` 保持零改动。
- **治理文档与索引（SC-11）**：
  - `docs/governance/database-support-matrix.md`（新增 §3.3 第一梯队视图与物化视图支持矩阵）
  - `docs/governance/project-overview.md`（`v1.158` → `v1.159`）
  - Spec / Plan / Backlog 及 `docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md` 同步升级至 `v1.0` / `S3`。

---

## 2. 独立 Code Review（CR）结论

### 2.1 硬约束逐项核查
| 核查项 | 结果 | 依据 |
| --- | --- | --- |
| 严格只读（无 DDL/DML、无 `REFRESH MATERIALIZED VIEW`） | **PASS** | `grep` 核查全部新增与修改服务端模块，零 DDL/DML 语句。 |
| 零 KTX 上游源码改动 | **PASS** | `git status --short` 确认仅改动 Lucy `webui/` 与 `docs/`。 |
| 绝不将 `UNKNOWN` 折叠为 `BASE TABLE` | **PASS** | `normalizeObjectType` / `readSqliteTables`（virtual/shadow → `UNKNOWN`）/ sidecar 过期损坏回退 `UNKNOWN`。 |
| 绝不未经确认误报 `missing` | **PASS** | `reconcileConnection` 与 `defaultPresenceCheck` 对缺席候选对象执行存在性探针，遇到 `unknown` / 权限受限 / 超时 / 角色未展开均降级为 `unknown` 或 `not_completed (existence_unconfirmed)`。 |
| Schema Manifest 零类型元数据污染 | **PASS** | 类型元数据仅落盘 `.ktx-ui/object-types.json` sidecar，`schema-structure` 生成的 YAML 保持原有契约。 |
| 语义层 / MCP 治理引导边界（SC-07） | **PASS** | `mcp-proxy.ts` 仅当 sidecar 确认为 `VIEW` 或 `MATERIALIZED VIEW` 时输出视图无物理主键的 grain 声明引导；`lucy_freshness` 对物化视图显式返回 `freshnessStatus: "unknown"` 且不编造物理刷新时间。 |
| SC-12 前端 4 文件白名单 | **PASS** | `git diff --name-only -- webui/src/` 精确匹配 4 个白名单文件。 |

### 2.2 CR 与自测阶段发现并已修复的 3 个真实缺陷
1. **`webui/server/live-tables.ts`（Wire 兼容与异步竞态）**：初版对 `BASE TABLE`/`VIEW` 行也附带了 `objectTypeEvidence` 且异步写入 sidecar 未 `await`，导致 `live-tables.test.ts` 精确结构断言失败及临时目录清理 `ENOTEMPTY`。已修复为仅对 `UNKNOWN` 在 wire 层附带 `objectTypeEvidence`（完整证据落盘 sidecar），并 `await recordObjectTypes(...)`。
2. **`webui/server/sqlite-metadata.ts`（FTS5 虚表计数污染）**：初版 `countSqliteUserTables` 直接返回 `readSqliteTables(db).length`，将 FTS5 虚表及其 5 张 shadow 表计入 `tableCount`（应为 2 却返回 8）。已修复为过滤 `row.tableType !== "UNKNOWN"`。
3. **`webui/server/object-existence-probe.ts`（MySQL 零权限误判）**：初版 `hasMysqlSchemaOrGlobalGrant` 将 MySQL 默认零权限占位符 `GRANT USAGE ON *.*` 误判为全局权限。已修复为显式跳过 `GRANT USAGE ON`，要求存在 `ALL PRIVILEGES`、`SELECT` 或 `SHOW VIEW`。

---

## 3. 验证矩阵

### 3.1 自动化测试（321/321 PASS）
| 测试套件 | 结果 | 数量 |
| --- | --- | --- |
| `webui/server/__tests__/req0293-view-and-mv.test.ts` | PASS | 17 / 17 |
| `webui/server/__tests__/live-tables.test.ts` | PASS | 41 / 41 |
| `webui/server/__tests__/continuous-discovery.test.ts` | PASS | 32 / 32 |
| `webui/server/__tests__/live-catalog.test.ts` | PASS | 15 / 15 |
| `webui/server/__tests__/schema-structure.test.ts` | PASS | 16 / 16 |
| `webui/server/__tests__/schema-structure-batch.test.ts` | PASS | 39 / 39 |
| `webui/server/__tests__/sqlite-connection-full-loop.test.ts` | PASS | 47 / 47 |
| `webui/server/__tests__/project.test.ts` | PASS | 5 / 5 |
| `webui/server/__tests__/project.add-schema.test.ts` | PASS | 10 / 10 |
| `webui/server/__tests__/req0267-mysql-detail-proxy.test.ts` | PASS | 25 / 25 |
| `webui/src/__tests__/connection-overview.test.tsx` | PASS | 74 / 74 |
| **合计** | **PASS** | **321 / 321** |

### 3.2 类型检查、构建与门禁检查（全部 PASS）
- `npm --prefix webui run typecheck`：**PASS**（exit 0）
- `vite build`：**PASS**（2348 modules；注：`precompress-assets.mts` 在无网络沙箱下受 `tsx` pipe `EPERM` 限制，Docker 镜像内构建不受影响）
- 6 项仓库与 UI 门禁全部 **PASS**（exit 0）：`lint:spec-docs`、`lint:spec`、`lint:terminology`、`lint:ia-boundary`、`lint:url-driven-input`、`lint:design-system`

### 3.3 Docker 端到端验证（`BLOCKED`）
- **已验证部分**：Docker 守护进程可达，使用隔离项目 `lucy-req0293-pg-verify`（端口 `55193`/`57893`/`55493`，未触碰运行中的 `lucy-iqc-v043-iso-20261218-*`）执行 `docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify up -d --build`，成功完成 Step 1–46/54（Debian 基础层、Go supervisor、`@kaelio/ktx@0.16.0`、Python runtime、root & webui `npm ci`、`COPY . .` 均已本地缓存）。
- **阻塞原因**：Step 47/54 执行 `scripts/release/lucy-build-revision.mjs` 时要求传入 40 位 `LUCY_GIT_SHA`；随后补传 `LUCY_GIT_SHA` 重跑时被执行环境策略拦截（`POLICY_DECISION_DENY`），未能完成容器启动后的 PostgreSQL 活库 `VIEW` / `MATERIALIZED VIEW`（含 `WITH NO DATA`）端到端断言。已执行 `docker compose ... down -v` 清理临时资源。
- **本机一键补跑命令**（已复用 Step 1–46 缓存，预计 ~20s 完成）：
  ```bash
  export LUCY_GIT_SHA=$(git rev-parse HEAD) LUCY_GIT_DIRTY=1 BUILDX_BUILDER=default
  node /tmp/req0293-docker-verify.mjs
  ```
  及 SQLite 全链路 Docker 回归：
  ```bash
  LUCY_GIT_SHA=$(git rev-parse HEAD) LUCY_GIT_DIRTY=1 npm run smoke:p0:sqlite-demo
  ```

---

## 4. T0 补跑（2026-12-21）：PostgreSQL 活库 B 级验证

- **代码基线**：`main` @ `dfc0c8c41559505a5959de71425580fa3f5de9ed`（`LUCY_GIT_SHA=dfc0c8c4…`，`LUCY_GIT_DIRTY=1`）；隔离 compose 项目 `lucy-req0293-pg-verify`（`docker-compose.postgres-demo.yml`，端口 `55193/57893/55493`）。
- **脚本**：`scripts/uat/req0293-t0-pg-verify.mjs`（原 /tmp 脚本的 stale 断言已按当前实现修正）。
- **夹具**：隔离 PostgreSQL 16 内 ``psql`` 预置 `VIEW`、已填充 `MATERIALIZED VIEW`、`WITH NO DATA` 物化视图各一。
- **结果**：
  - SC-01 **PASS**：`live-schemas` `tableCount=6`；`live-tables` 精确返回 `BASE TABLE`×3／`VIEW`×1／`MATERIALIZED VIEW`×2（列数 3/3/2）。
  - SC-02 **PASS**：批量 `schema-structure` 读取 3 个对象 `tableCount=3 columnCount=8 rejections=0`，未填充 MV 列可读；YAML 无类型元数据泄漏。
  - SC-03 **PARTIAL（缺失分支 PASS；unknown 分支已补测）**：开启持续感知（5 分钟）后首轮快照含视图与 2 张 MV；`DROP VIEW` 后下一轮 reconcile 发出 `kind=missing` 事件且仅含被删视图。补充跑次（[SC-03 unknown 故障注入报告](2026-12-21-req0293-sc03-unknown-fault-injection.md)）：`permission_denied` 三子路径与 `truncated` 三子路径 B 级 PASS；HTTP 端到端确认 `unknown` 不写 `missing` 事件、恢复权限后真实删除仍发出 `missing`；v1.4 timeout 补测：最小探针超时识别修复（`KTX_QUERY_DEADLINE_RE`，未提交）在隔离 PG `pg_namespace` 排他锁 + `query_timeout_ms:1000` 下命中 `unknown(timeout)`（1409ms），PG 驱动 unknown 三态全部取得 B 级证据；MySQL／外部 Catalog 的 `SHOW CREATE TABLE` 被 `ktx sql` 只读守卫拒绝（`SQL contains read/write operation: Show`）→ 恒 `probe_error`，登记 Finding F-1 与 backlog REQ-0298。
  - SC-04 **PASS**：未写 Manifest 直接启用 → 400 `TABLE_NOT_SCANNED`；逐对象 preview → `schema-manifests …/tables`（`dryRun:false`）成功；重复 append → `TABLE_ALREADY_EXISTS`；`PUT enabled-tables` 接受 3 基表＋视图＋MV。
  - SC-05 **PASS**：`.ktx-ui/object-types.json` `version=1`、`entries["demo-postgres"]["dataforai"]` 类型与 `evidence.source=catalog`、`confidence=high` 正确，文件权限 `600`；磁盘 Schema Manifest 零类型元数据。
  - **SC-09 仍 BLOCKED**：无 Doris／SelectDB 外部 Catalog 夹具（`config_for_agents/hive.txt` 缺失，`docker-compose.doris-hive-uat.yml` 所需 `2.1.7` 镜像未缓存）。
- **证据**：[T0 PostgreSQL 活库验证报告](2026-12-21-req0293-t0-pg-live-verification.md) · [原始输出](evidence/2026-12-21-req0293-t0-pg-live/verify-output.txt) · [SC-03 unknown 故障注入报告](2026-12-21-req0293-sc03-unknown-fault-injection.md) · [补充跑次原始输出目录](evidence/2026-12-21-req0293-sc03-unknown/) · [timeout 活库 PG 证据](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-pg.json) · [MySQL 守卫证据](evidence/2026-12-21-req0293-sc03-unknown/timeout-live-mysql-guard.json)。

