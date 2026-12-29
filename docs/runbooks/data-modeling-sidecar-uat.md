# 数据加工增值模块 Sidecar 隔离 Docker UAT Runbook

> 适用范围：`v0.50.0` 能力测试，`data_modeling` 可独立开关模块（默认关闭）的本地隔离双态验收。
> 夹具档：`lean`（`postgres-demo` 内置小数据量）；**禁止** `target-10k`。

## 1. 边界与约定

- 只用 `docker compose -f deploy/compose/...` 启停，**显式项目名** `-p lucy-modeling-uat`；禁止裸 `docker run`。
- 基础文件 `deploy/compose/docker-compose.postgres-demo.yml` 保持零改动；关闭态不合并 overlay，即零 sidecar、零数据加工注册、零外部探测。
- 所有清理统一 `down`（**不带 `-v`**），保留 `lucy-modeling-uat_lucy-postgres-demo-data` named volume，便于跨（关闭态 / 开启态）复用同一 lean 夹具。
- `moz-spi` 仅开放带鉴权的 `GET /spi/*` 和 `POST /spi/handoffs` 入队，端口 `8788`（宿主 loopback `58788`，可用 `MOZ_SPI_HOST_PORT` 覆盖）。禁止通过 HTTP 执行构建、审批或发布。不得让 Lucy 核心路径依赖其在线。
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
export MOZ_SPI_REPO_PATH="${MOZ_SPI_REPO_PATH:?set absolute path of the verified Moz worktree}"
export MOZ_SPI_TOKEN="$(openssl rand -hex 32)"
BUILDX_BUILDER=default TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 \
  docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml \
  -p lucy-modeling-uat up -d
```

overlay 注入：

- `lucy`：`LUCY_MODULE_DATA_MODELING_ENABLED=true`、`LUCY_MODULE_DATA_MODELING_ENDPOINT=http://moz-spi:8788`、`LUCY_MODULE_DATA_MODELING_TOKEN=${MOZ_SPI_TOKEN}`。
- `moz-spi`：源码只读挂载在 `/moz-src`，隔离 named volume `/moz-work` 持久化任务、卡片和预览。首次启动按目录初始化，复用时先核对夹具版本。SPI 包装层，`GET /spi/capabilities` 需匹配 Bearer Token；无 Token 返回 `401`。

验证项：

```bash
SPI_TOKEN="${MOZ_SPI_TOKEN}"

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

# 7) 故障隔离：短暂停止 moz-spi，本模块降级但 Lucy 核心不降级
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat stop moz-spi
curl -sS -o /dev/null -w 'livez HTTP %{http_code}\n' http://127.0.0.1:55177/api/livez
curl -sS -b /tmp/lucy-modeling-uat.cookies \
  http://127.0.0.1:55177/api/admin/data-modeling/status   # engineUnavailable: true
docker compose -f deploy/compose/docker-compose.postgres-demo.yml \
  -f deploy/compose/docker-compose.modeling.yml -p lucy-modeling-uat start moz-spi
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
  exec -T moz-spi python -c 'from pathlib import Path; from dw.worker import run_worker; print(run_worker(Path("/moz-work"), once=True).result)'
```

核对同一交接单、任务和产品，待确认应为 BLOCKED、queued/draft，预览返回 409。重启后复查无重复卡。此最小镜像没有完整 dbt 工具链或业务数据连接。正向续跑须在具备对应模型、依赖、数据与独立凭据的 Moz 沙箱内，使用同一任务、完整且经业务确认的验收卡，按 Moz 规范执行默认 Worker。不得将其他卡的 DW_CHECK 结果移植到该任务。结束后按开启态配置 down，保留卷。

## REQ-0344 常驻服务

组合进程 `server/index.ts` 在启动监听前装配读取器。启用数据建模、设置 HTTPS SPI 与独立服务凭据后，将以下 `consumption` 字段合入由部署方管理的 `LUCY_MANAGED_BATCH_REGISTRY`。注册文件使用绝对路径，须由服务用户或 root 持有，禁止组和其他用户写入。未启用模块或省略该字段时沿用原入口。配置错误时中止启动。运行中变更消费策略会拒绝旧进程的受管读取，重启后重新装配。关闭批次接收仍保留已批准读取及后台续验。

```json
{
  "consumption": {
    "readerPort": 18620,
    "products": [{
      "org": "example", "product": "inventory",
      "directory": "/run/lucy/inventory", "queryPort": 18621, "connection": "local",
      "roles": ["reader"],
      "grants": [{"role":"reader","source":"stock","policy":"regional","equals":{"region":"east"}}],
      "outside": {"region":"west"},
      "metrics": [{"connectionId":"reporting","logicalId":"items","measure":"quantity",
        "aggregate":"sum_quantity","unit":"件","precision":0}]
    }]
  }
}
```

- 每个产品独占一个受保护的真实目录和同网络空间的回环 MCP 端口。产品的执行与代理监督进程读取 `request.json`，按相同随机标识、指纹、视图、代次分别写回 `execution.json` 与 `proxy.json`。代理同时回传实装行策略摘要。可选的 `latest-attempt.json` 只提供最近尝试信息。
- 在目录中单独挂载权限为 0600 的 `reader.token` 与 `denied.token`，分别绑定受控查询身份与无表权的有效探针身份。严禁在注册文件中填写凭据。监督进程及这两个身份由安装环境提供。查询只使用登记的单列聚合，金额使用十进制字符串。阻断上游异常、来源不符、越界返回数据及代次不一致。每个继承键配置一个异于获准值的真实越界对照值。
- 审批人在 reviewers 中以管理员账户 UID 对应 subject_id，须有指定产品全部逻辑视图的独立人工预览资格。审批角色来自该产品的 roles。读取者须同时具有当前 Lucy 角色、逻辑连接下 logical 模式对应源的 lucy_query 完整授权，以及与已批准范围相符的来源授权。普通客户端只能在回环读取端口提交登记的逻辑指标，如 `{"connectionId":"reporting","measures":[{"field":"items.quantity"}]}`。停主代理时该端口同步关闭。
- 在 webui 目录执行 `npm test -- server/proxy/managed-service.test.ts`。覆盖默认启动、重复配置拒绝、未授权预览、行权正反探针、配置变更、回执失效与端口回收。测试用回环服务模拟产品代理，真实现场须另核对上述监督进程。
