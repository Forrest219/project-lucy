# UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION — 多引擎对象名校验与 StarRocks 方言兼容

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION` |
| 总账 ID | **REQ-0246**（P1，目标列车 `v0.42.0`） |
| 合同版本 | Spec **v1.1**／Plan **v1.0**（S3｜开发授权已获得；目标 S5） |
| 关联 | [Spec](../../../../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan](../../../../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) · [需求正文](../../../../backlog/entries/REQ-0246-multi-engine-object-validation-and-starrocks-dialect.md) · [S2 终稿确权](../../../../reviews/2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](../../../../reviews/2026-12-12-req0246-s3-development-authorization.md) |
| 环境 | 本机隔离 Docker `lean`；真实 Microsoft SQL Server 2022（`linux/amd64`）；StarRocks-only 跑次使用外部 `lucy_ro`（`10.69.65.62:8090`，StarRocks `3.3.19`）；全量栈的 StarRocks all-in-one（`linux/amd64`）保留；候选 Lucy 镜像；纯 MCP／真实 HTTP 管理 API；无 WebUI 必做臂 |
| 验收面 | `faces=[mcp, api]`、`tier=strict`、`mip exempt`（功能合同，无吞吐／时延预算） |
| 结果 | **PASS WITH GAP**（2026-12-14 SQL Server-only 跑次 [`2026-12-14T03-25-22-856Z-req0246-multi-engine`](runs/2026-12-14T03-25-22-856Z-req0246-multi-engine/report.md)：`MEV-R0`／`MEV-01`／`MEV-02`／`MEV-06`／`MEV-07`／`MEV-09`／`MEV-10` 自动臂全绿；**2026-12-14 StarRocks-only 跑次 [`2026-12-14T03-32-09-574Z-req0246-multi-engine`](runs/2026-12-14T03-32-09-574Z-req0246-multi-engine/report.md)：`MEV-R0`／`MEV-03`／`MEV-05` 自动臂全绿，`MEV-04` 受控载荷手工**；受控载荷、五入口并发、`smoke:p0:sqlserver-demo` 等手工子臂仍为缺口。历史 2026-12-12 BLOCKED 保留。≠ 可上线） |

> **注册说明**：本目录由 REQ-0246 Dev Agent D 建立。`docs/qa/uat/INDEX.md` 与
> `docs/qa/uat/suite-faces.json` 的登记由总账维护人执行（本次写权限仅覆盖
> `deploy/compose/*`、本套件目录与 `scripts/uat/*`）。未登记前本套件不得作为
> INDEX 的 PASS 依据。

## 1. 目标与生产样本

本套件验证 Spec `SC-01`–`SC-10` 的功能合同，使用生产工单中的两条真实样本：

| 样本 | 生产表现 | 本套件复现 |
|---|---|---|
| SQL Server 两段名缺 schema | `Invalid object name 'BIDM.dm_app_test_voucher_sum'`（30 次） | `BIDM.dm_app_test_voucher_sum`（两段，`BIDM` 不是 `lucy_demo` 的 schema） |
| SQL Server 两段名缺 schema | `BIODS.uss_instance_info` | `BIODS.uss_instance_info`（`BIODS` 不是 `lucy_demo` 的 schema） |
| StarRocks 中文列名 | 37 次语法报错 | `lucy_demo.orders` 的 `中文列名`／`含 空格列` |
| StarRocks `Unexpected input '('` | 26 次 | 运行时分类探针／受控 mock 载荷（见 `cases.md` MEV-04） |

本套件**不**修改 KTX 源码、**不**自动改写客户存量语义 YAML、**不**新增独立
StarRocks 驱动，也**不**验证 WebUI 导航或页面。所有断言只覆盖服务端发布
门禁、MCP 源元数据与上游错误归因。

## 2. 环境与隔离

- Compose 文件：[`deploy/compose/docker-compose.req0246-multi-engine-uat.yml`](../../../../../deploy/compose/docker-compose.req0246-multi-engine-uat.yml)。
- 项目名：`lucy-req0246-uat`；默认端口：WebUI `55246`、MCP `57946`、
  SQL Server `51437`、StarRocks MySQL `59030`、StarRocks HTTP `58030`。
- 三个 named volume：`lucy-req0246-data`、`starrocks-fe-meta`、
  `starrocks-be-storage`。除明确弃用外不执行 `down -v`。
- **架构限制**：StarRocks all-in-one 仅有 `linux/amd64` 镜像。Apple
  Silicon 上以 QEMU 运行时 BE 可能 `SIGSEGV`（2026-12-12 本地复现），
  此时 StarRocks 臂记 `BLOCKED`，改在 `linux/amd64` 宿主执行；不得把
  SQL Server 单引擎结果冒充多引擎 PASS。
- 只读账号：SQL Server `lucy_ro`（`db_datareader`，无写／DDL 权限）；
  StarRocks `lucy_ro`（`SELECT` on `lucy_demo.*`）。
- 模板：`scripts/uat/req0246-multi-engine/project-template`（只读挂载，
  首次启动由 entrypoint 复制到 `/data/lucy`）。
- 密码文件：`lucy-data-init` 写入 `/data/lucy/.ktx/secrets/*`；**不得**在
  跑次报告中回显密码或连接串。
- 夹具真值、DDL、Token 哈希与清理步骤见 [`fixtures.md`](fixtures.md)。

## 3. 必做用例与 SC 映射

| 用例 | Spec | 覆盖面 | 必做断言摘要 |
|---|---|---|---|
| `MEV-R0` | 前置 | 环境与冻结真值 | 镜像 ID／`gitSha`／`gitDirty`／KTX 版本落盘；Compose 全 healthy；`dbo.orders` 6 行／`600.00`、`dbo.people` 3 行、StarRocks `orders` 2 行；`lucy_ro` 写操作被拒；MCP 工具清单可达 |
| `MEV-01` | SC-01 | SQL Server 发布前对象名矩阵 | 两段脏名拒绝 `SQLSERVER_SCHEMA_SEGMENT_MISSING`＋三段建议；`dbo.orders` 放行并返回 `SQLSERVER_AMBIGUOUS_TWO_PART`；三段名放行；单段／四段／临时表／方括号／空段／斜杠／控制字符拒绝 `SQLSERVER_OBJECT_NAME_INVALID`；`acknowledgeQueryBindRisk=true` 不得放行脏名；修正后无“期望两段”反向 warning |
| `MEV-02` | SC-02 | SQL Server 运行时 208 归因 | 脏两段名 208 保持失败并返回固定 hint；`data.recovery={owner:governance,action:handoff,phase:executing,executionStatus:failed,traceId,hint}`；`data.retryable=false`；`_meta.lucy.recovery.hint`／`_meta.lucy.retryable` 镜像；审计 `decision_reason=upstream_dialect_error:sqlserver_missing_schema`、`reason_code=upstream_error`、`error_category=upstream_failed`、`failureDimension=用法与语义`；三段名＋208、首段∈`knownSchemas` 的两段名＋208 均不得命中；无结构化码且不命中受控中文形态退回泛化 `upstream_error` |
| `MEV-03` | SC-03 | StarRocks 方言提示与暴露求交 | `starrocks`／`starrocks-mysql` 源返回 `dialect=starrocks` 与 `dialectHint.nonAsciiColumns`；`中文列名`／`含 空格列` 出现，`身份证号` 在任何形态（成功／trimmed／fail-closed）都不得出现；纯 MySQL 源无任何 `dialect`／`dialectHint` 键；`nonAsciiColumns` ≤50 项且序列化 ≤4 KiB、`guidance` ≤512 B；fail-closed 在 `result.detail.dialectHint` 给固定提示且无列名清单 |
| `MEV-04` | SC-04 | StarRocks 运行时分类与收敛 | `Unexpected input '('` → `upstream_dialect_error:starrocks_unexpected_paren`、`retryable=true`、`recovery.action=fix_input`、保留 `traceId`；标识符词法错 → `starrocks_identifier_quote`；同一指纹第 3 次 `retryable=false`＋治理方提示；跨 turn 重置、跨身份隔离、无 `turnId` 走 credential/session 回退；`AS field`＋`STRUCT(` 文本仍归因方言而非过滤下推；`failureDimension≠过滤条件下推` |
| `MEV-05` | SC-05 | StarRocks 静态反引号 | 六个表达式载体（Manifest `columns[].expr`、overlay `columns[].expr`、`measures[].expr`、`segments[].expr`、`joins[].on`、`joins[].expr`）均覆盖；合法 `` `` `` 转义放行；未闭合拒绝 `STARROCKS_IDENTIFIER_QUOTE_UNCLOSED` 并指明 `sourceName`＋字段名 |
| `MEV-06` | SC-06 | `knownSchemas` 自污染与探针预算 | `enabled_tables` 含 `BIDM.dm_x`、live `sys.schemas` 不含 `BIDM` 时仍拒绝，且 `knownSchemas` 不含 `bidm`；枚举失败且无显式白名单返回 `SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE`；`known_schemas`／`config/known-schemas.yaml` 显式白名单可放行 `private_schema.secret_orders`；含该键的 `ktx.yaml` 可被 KTX 正常加载；探针悬挂时 10s 预算内拒绝且锁及时释放 |
| `MEV-07` | SC-07 | SQL Server 缺省 `table:` | `POST /api/schema-manifests/:conn/:schema/tables` 未填 `table:` 时，`dryRun` 与正式写入均返回 `SQLSERVER_PHYSICAL_TABLE_REQUIRED`，不得静默生成 `${schema}.${table}`；三段名追加放行并与启用表闭环 |
| `MEV-08` | SC-08 | 五入口一致性 | `writeSourcePatch`、`writeSourceYamlImport`、`writeSchemaManifestAppend`、`semantic-batch-service` staging/publish、`semantic-assets` 上传/发布对同一脏名全部拦截且错误码一致；被拒发布无 `promoting` 残留、无 journal；并发双发均拒绝；未改动脏文件重复发布仍拒绝；`LUCY_SQLSERVER_TABLE_IDENTITY_GATE=0` 审计 `gate_disabled`；`LUCY_STARROCKS_DIALECT_GATE=0` 审计 `starrocks_gate_disabled`；多连接冷缓存批量发布在声明的单次发布聚合预算内完成或拒绝 |
| `MEV-09` | SC-09 | 审计与提示安全 | hint 为固定模板；`reason_param` 过 `redactAuditText` 且 ≤128 字节；`nonAsciiColumns`／`guidance` 不超上限；无凭据、堆栈、原始 SQL 或未脱敏中文列名回显 |
| `MEV-10` | SC-10 | 显式回归 | `enabled-table-identity.test.ts`、`semantic-query-bind-guard.test.ts`、`mcp-proxy-audit-meta.test.ts`、`api.semantic-assets.publish.test.ts`、REQ-0196 `sqlserver-connection-full-loop` 套件全绿；[`diffs.md`](diffs.md) 的 `QUERY_BIND_DIALECT_HINT` 旧断言改写清单、`data-qa-instructions.md` 重试口径与 D4 收敛、`mcp-proxy.ts` `staticCoreRuleLines` 双载体清单逐项核对 |

## 4. 执行顺序（Day-0 优先）

1. `MEV-R0`（环境门禁）→ `MEV-10`（回归门禁）。
2. `MEV-01` → `MEV-05` → `MEV-06` → `MEV-07`（发布门禁与静态校验）。
3. `MEV-02` → `MEV-03`（MCP 运行时元数据）。
4. `MEV-04` → `MEV-08` → `MEV-09`（运行时收敛、五入口并发与审计）。
5. 长周期／组合回归默认第二梯队；Day-0 未绿前不排。

## 5. 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有隔离 Docker 跑次落盘。
- 任一必做用例 `FAIL`／`BLOCKED` 保留，整套不得 `PASS`／`PASS WITH GAP`。
- 不得把静态评审、Code Review、仅 API smoke 或 mock 结果写成 UAT PASS。
- mock／受控载荷只用于无法稳定复现的上游错误文本；跑次必须写明
  “受控载荷”，并单独列出真实 StarRocks／SQL Server 已覆盖的臂。
- 本套件只证明 REQ-0246 的功能合同；≠ 可上线，≠ `REQ-0190` 闭口。

## 6. 精确命令

> 所有命令在仓库根目录执行（`/Users/zhangxingchen/Projects/project-lucy`）。
> 首次运行前确保 `deploy/compose/secrets/webui-bootstrap-token` 存在；
> 运行器会调用 `scripts/smoke/ensure-webui-bootstrap-token.mjs` 自动补齐。

### 6.1 构建 Lucy 镜像

```bash
export LUCY_GIT_SHA="$(git rev-parse HEAD)"
export LUCY_GIT_DIRTY="$(git status --porcelain | wc -l | tr -d ' ')"
export TARGETARCH="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/;s/arm64/arm64/')"
export TARGETPLATFORM="linux/${TARGETARCH}"

docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  build lucy

docker image inspect project-lucy:req0246-multi-engine-uat \
  --format '{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
```

### 6.2 启动隔离栈

```bash
# 首次或需要重建时（会构建 Lucy 镜像并等待所有 healthcheck）
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  up -d --build --wait

# 已构建过镜像时
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  up -d --wait

docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  ps
```

### 6.3 跑套件

```bash
# 全量（R0 + MEV-01..MEV-10）；自动写 run record
node scripts/uat/req0246-multi-engine/run-uat.mjs

# 只跑指定用例（逗号分隔）
node scripts/uat/req0246-multi-engine/run-uat.mjs --case MEV-R0,MEV-01,MEV-10

# 不重建／不启动栈，只对已运行栈做探针
node scripts/uat/req0246-multi-engine/run-uat.mjs --no-up

# 只打印将要执行的命令，不改变任何状态
node scripts/uat/req0246-multi-engine/run-uat.mjs --dry-run
```

跑次产物默认写到：

```text
docs/qa/uat/suites/req0246-multi-engine/runs/<UTC 时间戳>-req0246-multi-engine/report.md
```

### 6.4 回归命令（`MEV-10`）

```bash
cd webui
npx vitest run --maxWorkers=1 \
  server/__tests__/enabled-table-identity.test.ts \
  server/__tests__/semantic-query-bind-guard.test.ts \
  server/__tests__/mcp-proxy-audit-meta.test.ts \
  server/__tests__/api.semantic-assets.publish.test.ts

cd ..
npm run smoke:p0:sqlserver-demo
```

### 6.5 收尾

```bash
# 保留 named volume，便于复跑
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  down

# 仅在明确弃用数据时
# docker compose -f ... -p lucy-req0246-uat down -v
```

## 7. 跑次

| 跑次 | 镜像 | 结果 | 备注 |
|---|---|---|---|
| — | — | **NOT RUN** | 套件定义完成；待实现合入后执行 |

## 8. 边界

- 本套件不覆盖 WebUI 页面／导航；不覆盖 KTX 源码修改。
- 不自动改写客户存量 SQL Server 语义 YAML；存量治理另立专项。
- 不支持方括号转义、单段、四段及以上、链接服务器、临时表；这些统一
  断言 `SQLSERVER_OBJECT_NAME_INVALID`。
- 本套件 PASS 仅证明 REQ-0246 的功能合同收口，≠ 可上线。
