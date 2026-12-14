# REQ-0246 多引擎 UAT 运行器

隔离 `lean` 栈：Microsoft SQL Server 2022（`linux/amd64`）＋ StarRocks
all-in-one（`linux/amd64`）＋ 候选 Lucy 镜像。完整合同与用例见
[`docs/qa/uat/suites/req0246-multi-engine/`](../../../docs/qa/uat/suites/req0246-multi-engine/suite.md)。

## 1. 前置

- Docker Desktop／OrbStack 可用；`docker compose version` ≥ 2.24。
- 仓库根目录已 `npm ci`（运行器本身只用 Node 内置模块）。
- 首次运行会拉取 SQL Server（约 1.5 GB）与 StarRocks（约 6.9 GB）；
  网络受限时先设置镜像：

```bash
export MSSQL_IMAGE="mcr.microsoft.com/mssql/server:2022-latest"
export STARROCKS_IMAGE="docker.m.daocloud.io/starrocks/allin1-ubuntu:3.3.3"
```

- 默认端口：WebUI `55246`、MCP `57946`、MSSQL `51437`、
  StarRocks MySQL `59030`、StarRocks HTTP `58030`。冲突时用
  `LUCY_REQ0246_*_HOST_PORT` 覆盖（见 Compose 文件）。
- **架构限制**：StarRocks all-in-one 仅有 `linux/amd64` 镜像；Apple
  Silicon 上 QEMU 运行 BE 可能 `SIGSEGV`。此时 StarRocks 臂记
  `BLOCKED`，改在 `linux/amd64` 宿主执行；不得把 SQL Server 单引擎
  结果冒充多引擎 PASS。

## 2. 构建 Lucy 镜像

```bash
export LUCY_GIT_SHA="$(git rev-parse HEAD)"
export LUCY_GIT_DIRTY="$(git status --porcelain | wc -l | tr -d ' ')"
export TARGETARCH="$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/;s/arm64/arm64/')"
export TARGETPLATFORM="linux/${TARGETARCH}"

docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  build lucy
```

## 3. 启动／停止

```bash
# 启动并等待 healthcheck（首次会构建镜像）
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  up -d --build --wait

# 查看
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  ps

# 停止（保留 named volume）
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  down
```

## 4. 跑套件

```bash
# 全量自动子集（R0 + 确定性探针 + 四个 vitest）
node scripts/uat/req0246-multi-engine/run-uat.mjs

# 只跑指定用例
node scripts/uat/req0246-multi-engine/run-uat.mjs --case MEV-R0,MEV-01,MEV-10

# 栈已运行时只做探针，不重建
node scripts/uat/req0246-multi-engine/run-uat.mjs --no-up

# 只打印命令，不改变状态
node scripts/uat/req0246-multi-engine/run-uat.mjs --dry-run
```

跑次报告写到：

```text
docs/qa/uat/suites/req0246-multi-engine/runs/<UTC 时间戳>-req0246-multi-engine/report.md
```

自动子集只覆盖确定性探针；`NOT RUN` 的用例按
[`cases.md`](../../../docs/qa/uat/suites/req0246-multi-engine/cases.md)
手工执行后另写跑次。**不得**把自动子集报告当作整套 PASS。

## 5. 受控 MCP 载荷（MEV-04）

```bash
# 终端 A
MOCK_PORT=17878 node scripts/uat/req0246-multi-engine/mock-upstream.mjs

# 终端 B：把 Lucy 指到宿主 mock
LUCY_REQ0246_UPSTREAM_HOST=host.docker.internal \
LUCY_REQ0246_UPSTREAM_PORT=17878 \
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  up -d --no-deps lucy

# 触发文本：在 lucy_query 的任意字符串参数里放
#   __unexpected_paren__ / __identifier_quote__ / __as_field_struct__
#   __sqlserver_208_zh__ / __sqlserver_208_text_only__ / __sqlserver_noncontrolled_zh__

# 恢复真实上游
docker compose \
  -f deploy/compose/docker-compose.req0246-multi-engine-uat.yml \
  -p lucy-req0246-uat \
  up -d --no-deps lucy
```

## 6. 回归命令（MEV-10）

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

## 7. 故障排查

| 现象 | 处理 |
|---|---|
| `starrocks` 拉取超时 | 重试或设置 `STARROCKS_IMAGE` 为本地已缓存 tag；`docker pull` 走 daemon mirror |
| `starrocks-init` 失败 | `docker compose ... logs starrocks-init`；确认 9030 已就绪；手动 `docker compose exec starrocks mysql -uroot -e "SELECT 1"` |
| `mssql-init` 失败 | `docker compose ... logs mssql-init`；确认 `LUCY_REQ0246_SA_PASSWORD` 满足 SQL Server 复杂度 |
| `lucy` 503 `BOOTSTRAP_NOT_PROVISIONED` | 确认 `deploy/compose/secrets/webui-bootstrap-token` 为 0644 且非空 |
| `lucy_ro` 登录失败 | 确认 `mssql-init` 已 exited 0；密码文件与 Compose env 一致 |
| 端口冲突 | 覆盖 `LUCY_REQ0246_WEBUI_HOST_PORT`／`LUCY_REQ0246_PROXY_HOST_PORT` 等 |

## 8. 禁写

- 不写客户生产环境；不读取 `.ktx/secrets/` 内容；不在报告中输出
  Token／密码／连接串。
- 不把 mock／受控载荷结果写成真实上游 PASS。
