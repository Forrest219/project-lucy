# Fixtures — UAT-SUITE-HIGH-WATERMARK-503-504-STRESS

> 数据规模与资源档下限以 [`scale-baseline.md`](../../scale-baseline.md) 为**唯一 SOT**（本文件只引用，不另写第二套计数口径）。

## 先判断是否需要准备卷

- 先按选例核对候选与卷标记、实际资源、进程模式、端口、WAL 权威源和写入口。使用已有 named volume，运行所选档 check。仅资源不足只切资源并复检。数据确实不足才定向补齐，避免每轮 ensure 或覆盖其他会话的数据。
- HWS-02 预置三份互不依赖且有真实行级策略的可写角色，核对生效等待位和独立会话。HWS-05 先核对 7 天窗口数据和底层构建计数可观测性。HWS-07 先用受控小批验证真实保存与回读能力，确认可恢复后再准备万表批次。只读栈不为验证写能力重复造数。
- 复用候选时跳过下方构建步骤，仅使用显式项目名及匹配的 Compose 文件。切档后重新检查水位和资源，哨兵按档归档。结束时以同一组文件和项目名 down 保留卷。

## 新卷预检

- 先检查端口和卷。示例端口如已占用，给本套件另选 loopback 端口，并同步更新 `LUCY_PUBLIC_MCP_URL` 和各探针参数。以 `docker compose config` 核对项目、卷、镜像及容器资源，造数脚本显式指定两个隔离容器。
- 新卷先用 split 的 legacy 权威模式启动，运行对应的 `uat:scale-baseline:ensure:<profile>`，通过后再切 split + WAL 可写模式。核对 `stage-access-wal` 的迁移状态为 `completed`，并从 `.lucy-access/access.sqlite` 复核角色、Agent 和 Token 数量。既有 WAL 卷先做只读 `check`，需要补造 legacy 夹具时另建隔离卷。见 [WAL 灌数复盘](../../../../lessons/2026-12-06-gday0-uat-runbook-findings.md)。
- 规模预检的 55 万追踪行包含 `trace_events` 与 `evidence_events`。隔离卷应同时造受 `reviewer_override`／`promoted` 保护的合成追踪和可清理的普通追踪，按默认保留策略运行一次后复核水位。原造数脚本只写普通追踪，满 55 万后仍可能被保留任务清到门槛以下。补齐夹具时先确认隔离卷归属并备份审计库。
- 预检可使用已知的本地测试镜像。正式 HWS-R0 记录批 2A 候选的 `gitSha`、`gitDirty`、`imageId`，换镜像并切换 WAL 后重新检查两端入口和规模水位。在 Compose 合并校验因 `build.cache_from` 报错的本机环境，可用测试专属覆盖层固定镜像并只映射 split 运行时开关与 WAL 开关，再通过 `config` 和容器实际值复核配置。

## 1. Tier 1 隔离栈（`target-3m` + `split + WAL` + `2C/4Gi`）

> 下方命令用于已完成新卷预检的隔离栈。正式候选用 `npm run demo:upgrade:split` 直接构建一次，随后叠加 WAL 与资源层时带 `--no-build`。默认保留卷内数据。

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

# 3) 复核 target-3m 水位（≥12 连接 / ≥40 Schema / ≥3,200 启用表 / ≥200 Role / ≥500 Agent / 2C·4Gi）
export UAT_LUCY_CONTAINER="${COMPOSE_PROJECT_NAME}-lucy-1"
export UAT_DEMO_DB_CONTAINER="${COMPOSE_PROJECT_NAME}-demo-db-1"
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

使用已完成新卷预检的独立项目与独立卷：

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
npm run uat:scale-baseline:check:target-10k
```

## 4. 必用夹具与凭据安全

- 宽角色夹具：`uat_role_wide_3k`（`target-3m`：2,800 表／200 行级策略／≥500 引用 Agent）；`uat_role_wide_5k`（`target-10k`：≥5,000 表）。
- 业务真值表：`superstore_orders`（用于所有同窗纯 MCP `lucy_query` 事实行校验）。
- 凭据与口令：管理员口令与 Agent Bearer Token 仅存于仓库外 `0600` 私有目录，通过环境变量或 `--password-file` 注入，禁止写入本目录或 `runs/` 报告。
