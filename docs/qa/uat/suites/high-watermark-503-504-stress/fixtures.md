# Fixtures — UAT-SUITE-HIGH-WATERMARK-503-504-STRESS

> 数据规模与资源档下限以 [`scale-baseline.md`](../../scale-baseline.md) 为**唯一 SOT**（本文件只引用，不另写第二套计数口径）。

## 1. Tier 1 隔离栈（`target-3m` + `split + WAL` + `2C/4Gi`）

> 避坑提示：先用 `npm run demo:upgrade:split` 直接 `docker build` 本地镜像（避免 BuildKit `cache_from` 探镜像源挂起），随后叠加 WAL 与资源层时**必须带 `--no-build`**。默认保留卷内数据，**勿加 `--fresh`**。

```bash
export COMPOSE_PROJECT_NAME=lucy-retest-split
export LUCY_DEMO_WEBUI_HOST_PORT=55177
export LUCY_DEMO_PROXY_HOST_PORT=57882
export LUCY_DEMO_MYSQL_HOST_PORT=53307
export LUCY_PUBLIC_MCP_URL="http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT}/mcp"

# 1) 构建当前提交镜像（仅本次构建，后续各层复用同一镜像）
npm run demo:upgrade:split

# 2) 叠加 WAL 权威可写 + 2C/4Gi 门禁上限
docker compose -p "${COMPOSE_PROJECT_NAME}" \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.demo.split.yml \
  -f deploy/compose/docker-compose.demo.split-wal.yml \
  -f deploy/compose/docker-compose.customer-stability.yml \
  up -d --force-recreate --no-build

# 3) 校验并确保 target-3m 水位达标（≥12 连接 / ≥40 Schema / ≥3,200 启用表 / ≥200 Role / ≥500 Agent / 2C·4Gi）
export UAT_LUCY_CONTAINER="${COMPOSE_PROJECT_NAME}-lucy-1"
export UAT_DEMO_DB_CONTAINER="${COMPOSE_PROJECT_NAME}-demo-db-1"
npm run uat:scale-baseline:ensure:target-3m
npm run uat:scale-baseline:check:target-3m
```

## 2. Tier 2 资源摸高档切换（`4C/4Gi` vs `4C/8Gi`）

在 `inbox/` 创建两份临时资源覆盖文件（不入库），复用同一镜像与同一 `target-3m` 卷分时切换：

- `inbox/retest-4c4g.yml`：`services.lucy` 设 `cpus: "4.0"`、`mem_limit: 4g`
- `inbox/retest-4c8g.yml`：`services.lucy` 设 `cpus: "4.0"`、`mem_limit: 8g`

```bash
# 切换至 4C/4Gi（跑完后改为 inbox/retest-4c8g.yml 做同条件对照）
docker compose -p "${COMPOSE_PROJECT_NAME}" \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.demo.split.yml \
  -f deploy/compose/docker-compose.demo.split-wal.yml \
  -f inbox/retest-4c4g.yml \
  up -d --force-recreate --no-build

# 4 核摸高档校验同一数据水位时需显式声明放松资源门禁
UAT_T3M_RELAX_RESOURCE=1 npm run uat:scale-baseline:check:target-3m
```

## 3. Tier 3 万表隔离栈（`target-10k` + `2C/4Gi`）

必须使用独立项目与独立卷，严禁把万表夹具写入日常 demo 卷：

```bash
COMPOSE_PROJECT_NAME=lucy-retest-10k \
LUCY_DEMO_WEBUI_HOST_PORT=55476 \
LUCY_DEMO_PROXY_HOST_PORT=57981 \
LUCY_DEMO_MYSQL_HOST_PORT=53406 \
LUCY_PUBLIC_MCP_URL="http://127.0.0.1:57981/mcp" \
docker compose -p lucy-retest-10k \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.demo.split.yml \
  -f deploy/compose/docker-compose.demo.split-wal.yml \
  -f deploy/compose/docker-compose.customer-stability.yml \
  up -d --no-build

export UAT_LUCY_CONTAINER=lucy-retest-10k-lucy-1
export UAT_DEMO_DB_CONTAINER=lucy-retest-10k-demo-db-1
export LUCY_DEMO_WEBUI_HOST_PORT=55476
npm run uat:scale-baseline:ensure:target-10k
npm run uat:scale-baseline:check:target-10k
```

## 4. 必用夹具与凭据安全

- 宽角色夹具：`uat_role_wide_3k`（`target-3m`：2,800 表／200 行级策略／≥500 引用 Agent）；`uat_role_wide_5k`（`target-10k`：≥5,000 表）。
- 业务真值表：`superstore_orders`（用于所有同窗纯 MCP `lucy_query` 事实行校验）。
- 凭据与口令：管理员口令与 Agent Bearer Token 仅存于仓库外 `0600` 私有目录，通过环境变量或 `--password-file` 注入，禁止写入本目录或 `runs/` 报告。
