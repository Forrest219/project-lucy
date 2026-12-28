# 数据加工增值模块 Sidecar 隔离 Docker UAT Runbook

> 适用范围：`v0.50.0` 能力测试，`data_modeling` 可独立开关模块（默认关闭）的本地隔离双态验收。
> 夹具档：`lean`（`postgres-demo` 内置小数据量）；**禁止** `target-10k`。

## 1. 边界与约定

- 只用 `docker compose -f deploy/compose/...` 启停，**显式项目名** `-p lucy-modeling-uat`；禁止裸 `docker run`。
- 基础文件 `deploy/compose/docker-compose.postgres-demo.yml` 保持零改动；关闭态不合并 overlay，即零 sidecar、零数据加工注册、零外部探测。
- 所有清理统一 `down`（**不带 `-v`**），保留 `lucy-modeling-uat_lucy-postgres-demo-data` named volume，便于跨（关闭态 / 开启态）复用同一 lean 夹具。
- `modeling-spi` 仅开放带鉴权的 `GET /spi/*` 和 `POST /spi/handoffs` 入队，端口 `8788`（宿主 loopback `58788`，可用 `DW_SPI_HOST_PORT` 覆盖）。禁止通过 HTTP 执行构建、审批或发布。不得让 Lucy 核心路径依赖其在线。
- 宿主端口默认沿用基础 compose：Lucy WebUI/API `http://127.0.0.1:55177`、Lucy MCP Proxy `http://127.0.0.1:57882/mcp`、PostgreSQL `127.0.0.1:55432`。

### 私有部署的成品送审

客户运行环境无需安装 Git 或提供源码仓。以下 Compose 源码挂载仅用于开发联调。成品版本由加工端生成，使用 [REQ-0249 §2.2](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#native-revision) 规定的 `moz-to-lucy.publish.v1` 包。

1. 在加工端导出成品。保留原始 `product.id`、`product.revision_id`、`publish_id`、`idempotency_key`、语义草稿与 Wiki 正文。原生包省略 `git_sha`，不能填空串或 `null`。旧版导出包继续原样提交。
2. 以获授权的服务身份调用 `gov_staging_submit`。核对返回标识与批次状态，`staged` 只代表进入待审队列。若收包失败，先核对产品、完整版本和键是否同源，不能截短摘要或自行拼替标识。
3. 回执丢失时用同一身份重放完整原包。原批次应保持不变。若产物或附件有所变更，由加工端重新生成版本并走新批次。行策略、证据及管理员审批仍逐批生效。

## 2. 前置：bootstrap 与 PostgreSQL 密钥（仅首次）

基础 compose 需要两份文件型密钥（均已在 `.gitignore` 排除）：

```bash
mkdir -p secrets deploy/compose/secrets
[ -s secrets/postgres-password ] || openssl rand -hex 24 > secrets/postgres-password
[ -s deploy/compose/secrets/webui-bootstrap-token ] || openssl rand -hex 32 > deploy/compose/secrets/webui-bootstrap-token
chmod 644 secrets/postgres-password deploy/compose/secrets/webui-bootstrap-token
```

也可把两文件放到同一目录并通过 `LUCY_POSTGRES_DEMO_SECRET_DIR=/abs/path` 注入。文件必须对容器 UID `10001` 可读（`0644`），值不要写进日志或提交。

首次启动后，WebUI 为 `customer` 模式且处于 bootstrap 态，用 `deploy/compose/secrets/webui-bootstrap-token` 的值调用：

```bash
BOOT_TOKEN="$(cat deploy/compose/secrets/webui-bootstrap-token)"
curl -sS -c /tmp/lucy-modeling-uat.cookies \
  -H 'content-type: application/json' \
  -H "x-lucy-bootstrap-token: ${BOOT_TOKEN}" \
  -d "{\"adminId\":\"wave2admin\",\"displayName\":\"Wave2 UAT Owner\",\"password\":\"${UAT_ADMIN_PASS:?set local UAT password}\"}" \
  http://127.0.0.1:55177/api/auth/bootstrap
```

已有管理员时改用 `POST /api/auth/login` 取 `lucy_admin_session` Cookie。

## 3. 关闭态（DISABLED）启动与验证

```bash
BUILDX_BUILDER=default TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 \
  docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -p lucy-modeling-uat up -d --build
```

验证项：

```bash
# 1) 探针
curl -sS -o /dev/null -w 'livez HTTP %{http_code} %{time_total}s\n' http://127.0.0.1:55177/api/livez
curl -sS -o /dev/null -w 'readyz HTTP %{http_code} %{time_total}s\n' http://127.0.0.1:55177/api/readyz

# 2) 管理端条件路由：未启用必须 404 DATA_MODELING_MODULE_DISABLED（带管理员会话 Cookie）
curl -sS -b /tmp/lucy-modeling-uat.cookies -w '\nHTTP %{http_code} %{time_total}s\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/staging
curl -sS -b /tmp/lucy-modeling-uat.cookies -w '\nHTTP %{http_code} %{time_total}s\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/status

# 3) MCP 零暴露：initialize instructions 无 Data Modeling 片段；tools/list 无
#    data_handoff_prepare / gov_staging_submit
#    使用本地 postgres-demo 环境中配置的示例 Agent Bearer Token：
TOKEN="${DEMO_AGENT_TOKEN:?set demo agent token}"
curl -sS -D /tmp/lucy-init.headers -H "authorization: Bearer ${TOKEN}" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"wave2-uat","version":"1"}}}' \
  http://127.0.0.1:57882/mcp
SID="$(awk 'tolower($1)=="mcp-session-id:" {gsub("\r","",$2); print $2}' /tmp/lucy-init.headers)"
curl -sS -H "authorization: Bearer ${TOKEN}" -H "mcp-session-id: ${SID}" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  http://127.0.0.1:57882/mcp

# 4) 既有核心能力仍可用：tools/call data_catalog_list 与 data_query_run
```

退出关闭态（保留卷）后再进入开启态：

```bash
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -p lucy-modeling-uat down
```

## 4. 开启态（ENABLED）启动与验证

选择固定版本的 Moz SPEC-006 + SPEC-007 源码工作区，开发联调时记录双方对应的源码版本。暂存服务主体须在同一条可写 `allow.ops` 中显式授予 `tools: [gov_staging_submit]` 及 `asset_kinds: [governance, semantic, wiki]`。使用专属 MCP 服务身份，不能用 SPI 探测密钥或普通问数 Token 代替。

```bash
export DW_WORK_VOLUME="${DW_WORK_VOLUME:?verified external volume required}"
export DW_WORK_MODE=existing
export DW_NEUTRAL_WRITES=0
export DW_SPI_REPO_PATH="${DW_SPI_REPO_PATH:?set absolute path of the verified Moz worktree}"
export DW_SPI_TOKEN="${DW_SPI_TOKEN:?use the paired isolated token}"
BUILDX_BUILDER=default TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 \
  docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml \
  -p lucy-modeling-uat up -d
```

升级前在旧项目下停写并排空，记录原 Compose 项目名、容器实际挂载的卷名及队列、卡片、水位和权限清单，备份后用旧配置 down 保卷。将旧 `moz-work` 的实际卷名交给 `DW_WORK_VOLUME`，旧 `MOZ_SPI_REPO_PATH`、`MOZ_SPI_HOST_PORT`、`MOZ_SPI_TOKEN` 同代转入新配置。先核对副本的清单与原卷一致。服务 DNS 随 overlay 同时切换，禁用遗留的宿主端点和凭据覆盖。默认已有卷缺目录即停；仅新建独立空白试验卷允许首次指定 `DW_WORK_MODE=fixture`，完成初始化后改回 existing。新旧服务禁止并发挂载写入。两端握手、旧包回放及审批核对通过后，双方显式开启 `DW_NEUTRAL_WRITES=1`。回退先关新写，按 [REQ-0343 验证记录](../reviews/2026-12-28-neutral-runtime.md) 排空并在副本证明旧端可读；不满足条件保留双读。

overlay 注入配置如下

- `lucy`：`DW_MODULE_ENABLED=1`、`DW_MODULE_ENDPOINT=http://modeling-spi:8788`、`DW_SPI_TOKEN=${DW_SPI_TOKEN}`。
- `modeling-spi`：源码只读挂载在 `/modeling-src`，隔离 named volume `/modeling-work` 持久化任务、卡片和预览。首次启动按目录初始化，复用时先核对夹具版本。SPI 包装层，`GET /spi/capabilities` 需匹配 Bearer Token；无 Token 返回 `401`。

验证项：

```bash
SPI_TOKEN="${DW_SPI_TOKEN}"

# 1) SPI 鉴权与能力握手
curl -sS -w '\nHTTP %{http_code} %{time_total}s\n' \
  -H "authorization: Bearer ${SPI_TOKEN}" \
  http://127.0.0.1:58788/spi/capabilities
curl -sS -o /dev/null -w 'no-token HTTP %{http_code}\n' http://127.0.0.1:58788/spi/capabilities

# 2) Lucy 探针与条件路由
curl -sS -o /dev/null -w 'livez HTTP %{http_code} %{time_total}s\n' http://127.0.0.1:55177/api/livez
curl -sS -o /dev/null -w 'readyz HTTP %{http_code} %{time_total}s\n' http://127.0.0.1:55177/api/readyz
curl -sS -b /tmp/lucy-modeling-uat.cookies -w '\nHTTP %{http_code} %{time_total}s\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/status
curl -sS -b /tmp/lucy-modeling-uat.cookies -w '\nHTTP %{http_code} %{time_total}s\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/staging

# 3) MCP initialize 必须追加中性 Data Modeling 路由片段（不含 moz 代号）
# 4) 授权 Agent：data_handoff_prepare 导出 lucy-to-moz.handoff.v1（零凭据/零明细）
# 5) 授权 Agent：gov_staging_submit 依次验证
#    - 普通 Agent 未授权即拒（鉴权先于参数校验）
#    - 视图名 ods_* 被拒（ods_table_forbidden）
#    - 合法 publish.v1 仅进入 staging（生效态 ktx.yaml/access.yaml/语义层不变）
#    - 相同 idempotency_key 重放返回 deduplicated=true 且 batch_id 不变
# 6) 管理员审批硬门闩与真实结算
curl -sS -b /tmp/lucy-modeling-uat.cookies -H 'content-type: application/json' \
  -d '{"targetRoles":["demo_readonly"]}' \
  -w '\nHTTP %{http_code}\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/staging/<batchId>/approve
# 缺少行策略覆盖 -> 期望 422 row_policy_hard_gate_blocked

curl -sS -b /tmp/lucy-modeling-uat.cookies -H 'content-type: application/json' \
  -d '{"targetRoles":["demo_readonly"],"rowPoliciesByView":{"<view>":{"predicates":[{"field":"region","op":"in","values":["East","Southwest"]}]}}}' \
  -w '\nHTTP %{http_code}\n' \
  http://127.0.0.1:55177/api/admin/data-modeling/staging/<batchId>/approve
# 成功后核对：
#   /data/lucy/config/semantic-layer/demo-postgres/<view>.yaml
#   /data/lucy/config/wiki/<wiki 文件>.md
#   /data/lucy/ktx.yaml 的 connections.demo-postgres.enabled_tables
#   /data/lucy/webui/config/access.yaml 的目标 Role selector 与 row_policy
#   /data/lucy/.ktx-ui/audit.sqlite config_change_log 的 D8 双主体（submit / approve）

# 7) 故障隔离：短暂停止 modeling-spi，本模块降级但 Lucy 核心不降级
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat stop modeling-spi
curl -sS -o /dev/null -w 'livez HTTP %{http_code}\n' http://127.0.0.1:55177/api/livez
curl -sS -b /tmp/lucy-modeling-uat.cookies \
  http://127.0.0.1:55177/api/admin/data-modeling/status   # engineUnavailable: true
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat start modeling-spi
```

故障恢复后重新确认 `livez` / `readyz` 为 200，`GET /spi/capabilities` 为 200，`GET /api/admin/data-modeling/status` 为 200，再交付浏览器验收（`http://127.0.0.1:55177/publish/workbench`）。

## 5. 会话结束清理（保留 volume）

```bash
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat down
```

**禁止 `down -v`**（除非明确决定弃用该 lean named volume）。若只启过关闭态，`down` 时仅传基础 compose 文件即可（同样不带 `-v`）。

## 6. 证据留存要点

- 记录镜像 `RepoDigests` / Image ID、成品版本、发布标识和批次号。仅源码联调时另记提交号与工作区状态。
- 关闭态：`livez` / `readyz` / `staging` / `status` 的 HTTP 码与毫秒耗时；MCP instructions 与 tools/list 断言。
- 开启态：SPI 有/无 Token 结果；`staging` / `status` 耗时；handoff、staging submit、硬门闩 422、真实结算产物、D8 审计、故障隔离结果。
- 前台浏览器验收用管理员凭据/登录入口（仅写本地私有证据，不入库）。

## I4 入队与待确认复测

当前 overlay 只常驻 SPI。向专属 Agent 发送 `data_handoff_prepare(submit_async=true)`，核对回执再手动运行一次 Worker。仅对空白隔离卷或已核实其中只有本轮待确认任务的卷执行。

```bash
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat \
  exec -T modeling-spi python -c 'from pathlib import Path; from dw.worker import run_worker; print(run_worker(Path("/modeling-work"), once=True).result)'
```

核对同一交接单、任务和产品，待确认应为 BLOCKED、queued/draft，预览返回 409。重启后复查无重复卡。此最小镜像没有完整 dbt 工具链或业务数据连接。正向续跑须在具备对应模型、依赖、数据与独立凭据的 Moz 沙箱内，使用同一任务、完整且经业务确认的验收卡，按 Moz 规范执行默认 Worker。不得将其他卡的 DW_CHECK 结果移植到该任务。结束后按开启态配置 down，保留卷。
