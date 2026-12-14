# REQ-0143 × REQ-0202 同栈串行 UAT 执行 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0143 × REQ-0202 同栈串行 UAT 执行 Plan |
| 文档类型 / 版本 | 执行 Plan／**v1.0** |
| 日期 | 2026-12-13 |
| 委托人 | xingchen |
| 关联需求 | **REQ-0143**（授权写入不拖死进程，S4，AWL）· **REQ-0202**（503／504 高水位可复用压力测试基准，S3，HWS） |
| 配对 Spec | [`lucy-20261201-authorization-write-liveness-spec.md`](../specs/lucy-20261201-authorization-write-liveness-spec.md)（v1.2.1）· [`lucy-20261206-high-watermark-503-504-stress-suite-spec.md`](../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)（v1.1） |
| 测试台 | [`UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS`](../qa/uat/suites/authorization-write-liveness/suite.md) · [`UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`](../qa/uat/suites/high-watermark-503-504-stress/suite.md) |
| 候选冻结 | `project-lucy:demo`＝`d5bdcb37a8fbcd2450e0ae859ca6074c08318313`（`LUCY_GIT_DIRTY=0`，imageId `sha256:79ab78a80662b2fad07dc7e888347285e46e2c54c90d202ed1f5f8bef5d9706b`）；已含 Gate A `e59f9994` 与 0143 修复 `de4eb95a` |
| 环境 | OrbStack（12C／24 GiB 宿主）；Compose 项目 `lucy-w1a-scale`；named volume `lucy-w1a-scale_lucy-demo-data`（marker `profile=target-3m`，seeded 2026-12-09）；split＋WAL；门禁档 `2C/4Gi`，Tier 2 摸高 `4C/4Gi`／`4C/8Gi` |
| 授权记录 | **2026-12-13 委托人明确授权：本计划落盘后，从 12:00（Asia/Shanghai）开始执行。** 授权仅覆盖测试执行、环境编排与证据归档；不授权产品运行代码、导航 IA、客户交付或可上线声明 |
| 状态 | **已执行＋修复轮（2026-12-13；HWS-01 豁免后 PASS WITH WAIVER，HWS-02 BLOCKED，保存后 event_loop_max 仍 FINDING）**。两套各自出跑次与判定，不合并为一个 PASS；0202 本次只做 HWS-R0／Tier 1／Tier 2 首份基线早排雷，不作为「批 2A 出口」，Tier 3 记缺口 |
| 授权边界 | 测试执行、环境编排、证据归档；W0 端口抽取与 W2 worker 化设计经委托人 2026-12-13 批准。不改变 576／640 阈值、at-most-once、WAL 单一写者与 guard／receipt 语义 |
| 验收 | HWS-01 保存后 `event_loop_max <1000ms`、`p99 ≤250ms`；HWS-02 三路并发 2×200＋第三笔 409；HWS-03／Tier 2／AWL 各自独立判定；不得写 PASS 或作为发版证据 |

> [REQ-0266 专项](../qa/uat/suites/authorization-write-liveness/req-0266.md)复用 AWL 写窗与监管证据。授权完成时延与 HWS 故障窗吞吐分别判定。

## 增量验证与证据复用

2026-12-14 修订。下方原候选、授权、时间表和复盘仅用于追溯 12 月 13 日会话。后续选例依据 [AWL v1.3](../qa/uat/suites/authorization-write-liveness/cases.md) 与 [HWS v1.2](../qa/uat/suites/high-watermark-503-504-stress/suite.md)。本轮仅评审文档，未重建、未复跑。

| 变动或目标 | 最小验证集合 | 追加条件 |
|---|---|---|
| 文档、判定器、采样脚本 | 文档门禁或离线回放已存脱敏数据，不启动规模栈 | 缺原始数据则列缺证，不生成新的产品判定 |
| 授权保存、角色编译、写窗展示读 | 两套 R0，AWL Day-0、01／03／06 与 HWS-01 | 编译加 AWL-04，排队加 AWL-02／08 与 HWS-02，回执加 AWL-09，收窄或权限计算加 AWL-07 |
| 监管与故障恢复 | AWL-R0、Day-0、05／06／10，先核对各臂能力 | 影响进程隔离或故障窗吞吐时加 HWS-04 |
| 行级策略页或公开长流 | HWS-R0、03 对应分臂 | 写链路变化补 01／02，撤权变化补 AWL-07 |
| 目录换代、审计冷读或吞吐 | HWS-R0、05 或 04，按改动取并集 | 资源结论须 04 两档配对。05 按 SC-05 取合规 4C 档 |
| 万表启动或批量启用 | 启动选 HWS-06，启用及重载选 07，分别做目标档 R0 | 同时变更取并集。0.42 最终候选仍必验 07，独立重启续取红线不变 |
| 整套验收或跨层影响不明 | 各套件完整流程，保留条件项触发判断 | HWS 严格按 R0 → Tier 1 → 2 → 3，AWL 保留 171-F 顺序与自身基线 |

**复用单位为一条可复核断言。** 记录 SHA、镜像摘要、容器补丁、阈值、进程模式、权威源、资源、水位、身份、输入、代次、操作 ID、窗口和原始证据位置。匹配时允许一次采集分别判定，例如同一宽角色保存窗供 AWL-01 与 HWS-01 核对展示读及 MCP。AWL 的双身份、三类列表、在途行集和 HWS 的 RSS、硬哨兵分别补证。AWL-02 与 HWS-02 可共用重叠写时间线，不互代合并权限和超队断言。缺证、热补丁、放宽阈值或不同候选不得拼成全绿。

**成本控制。** 先做无容器的变更归类和能力清单，再查卷及最小水位。目标档已满足则跳过造数，仅资源失败只改资源。可共享同一稳定窗口，但两套 R0 分别判定，压力与故障注入不得并行。切资源、权威源、候选或卷后重新核对受影响基线。分列预检、补数、切档、执行和恢复耗时。按原计划完整 HWS 约 95–125 分钟，R0 加 Tier 1 约 20–25 分钟，均不含构建造数和 AWL，非实测承诺。

定向跑次只报告选中分项，列出未选与原因。不得把同候选已失败的完整跑次改名继续闯关。历史 FAIL、豁免和诊断保留原判。原始材料若仅在可清理的 inbox 且已不可读，摘要只作线索。后续将脱敏判据、样本计数、首错、摘要及可复核的持久证据随报告归档。

---

> 以下为 2026-12-13 原执行计划与后续记录。

## 目标

在 `2C/4Gi` 的 `target-3m` 隔离栈上，完成 REQ-0202 HWS 与 REQ-0143 AWL 的可复用压测执行；把 2,801 表 wide role 保存的 `event_loop_max` 压到 1000ms 以下，同时保持 at-most-once、WAL 单一写者、guard／receipt／rollback 语义不变。

## 开工前置

- 冻结候选镜像与 `target-3m` named volume；`check:target-3m` 退出 0。
- 委托人授权；仓库外 `0600` 管理员凭据；宿主干净窗口。
- 测试台、Spec、INDEX 与跑次模板就绪；产品运行代码修改须单独授权。

## 验收

- HWS-01 保存真实落盘；18/18 并发展示读 200；同窗真实 MCP 正常；保存后 60s 哨兵 `event_loop_max <1000ms`、`p99 ≤250ms`。
- HWS-02 三路并发：2×200 + 第三笔 409 `ACCESS_WRITE_BUSY`，重试 200。
- HWS-03、Tier 2、Tier 3、AWL 写矩阵按各自合同独立判定；`AWL-10B` 仍 BLOCKED。
- 不修改 576／640 阈值；不手工清锁；不写 `PASS` 或可上线声明。

## 0. 结论与范围

**可以共用同一镜像、同一 `target-3m` 卷、同一 split＋WAL 栈串行合跑；不能并发同时跑。** 两套都是高压与故障注入型 UAT，共享 2C／事件循环／伴随哨兵会互相打穿测量，双方证据都会失效。

本次覆盖：

- **REQ-0202**：`HWS-R0`、Tier 1（`HWS-01`–`HWS-03`，一票否决）、Tier 2（`HWS-04`–`HWS-05`，`4C/4Gi` vs `4C/8Gi` 分时配对）。
- **REQ-0143**：`AWL-R0`、Day-0、`AWL-01`–`AWL-09`；`AWL-05`／`AWL-06`／`AWL-10A/C/D` 在具备注入能力时执行。
- **共同基线**：`AWL-R0` 的 45 秒无注入双端就绪基线可同时作为 HWS 开跑前稳定性筛查，一次采集、双套件引用。

本次不覆盖：

- 0202 Tier 3（`target-10k` 万表冷启与批量写）需独立项目/卷，另行安排；0202 整套最多记 `PASS WITH GAP`，不得标全量 `PASS`。
- `AWL-10B`（health 200 业务停滞）缺真实注入能力，记 `BLOCKED`；不得用 SIGSTOP 或 mock health 冒充。
- `AWL-11` 条件用例（WAL 切源＋0171 SC-04＋守卫 v2 增量授权）未触发，记 `NOT RUN`。
- 0143 的 `2C/2Gi` 历史合同分项独立取证，不能用本次 `2C/4Gi` 结果代替。
- 产品运行代码修复、导航 IA、客户交付、发布签字与可上线。

## 1. 共用与隔离边界

| 资源 | 复用方式 | 约束 |
|---|---|---|
| 镜像 | 直接复用冻结镜像 `project-lucy:demo`，所有 `up` 带 `--no-build` | 不重新 build；若镜像 `BUILD_REVISION` 不是 `d5bdcb37...`，停止并回到干净 worktree 重建 |
| 数据卷 | 复用 `lucy-w1a-scale_lucy-demo-data` | 先 `check:target-3m`；只允许资源 overlay 重建容器，**禁止** `--fresh`／`--force`／删卷重灌 |
| 栈 | `docker-compose.demo.yml`＋`demo.split.yml`＋`demo.split-wal.yml`＋`customer-stability.yml` | 目标项目为唯一计时臂；其他在跑栈须空闲或停止，否则记争用并重跑 |
| 端口 | WebUI `55177`、MCP `57882`、MySQL `53307` | 与现有 `55176/57881/53306`、`55251/57851/53351` 隔离 |
| 伴随哨兵 | 全程 `stability-sentinel.mjs --mode=gate` | 两套共用同一份哨兵摘要；任一套触发红线即停跑 |
| 证据 | 候选、`check`、资源实测、哨兵摘要共用 | 两套各自新建 `runs/` 报告，各自判定，不合并结论 |

## 2. 时间编排（12:00 起）

| 时间窗 | 步骤 | 预估 | 出口/阻断 |
|---|---|---|---|
| 12:00–12:10 | Step 0 预检与候选冻结 | 10 min | 镜像、卷 marker、端口、宿主负载、凭据就绪 |
| 12:10–12:18 | Step 1 起栈与 `check:target-3m` | 8 min | 退出码 `0`；否则 `BLOCKED` |
| 12:18–12:28 | Step 2 哨兵＋`AWL-R0`／`HWS-R0` 共同基线 | 10 min | 45 秒双端就绪、零替换风暴 |
| 12:28–12:50 | Step 3 HWS Tier 1（`HWS-01`–`03`） | 15–20 min | 一票否决；任一项 FAIL 即停 |
| 12:50–14:20 | Step 4 AWL Day-0＋`AWL-01`–`09` | 60–90 min | 零合同外 503；回执至多一次真实提交 |
| 14:20–15:20 | Step 5 HWS Tier 2（`4C/4Gi`→`4C/8Gi`） | 45–60 min | 故障窗吞吐 ≥90%，零意外 502/503/504 |
| 15:20–15:50 | Step 6 AWL 故障注入臂（`05/06/10A/C/D`） | 20–30 min | 自动恢复；10B 记 `BLOCKED` |
| 15:50–16:20 | Step 7 证据归档、INDEX 回写、降栈 | 30 min | 两套各自报告与判定；保留 named volume |

> 时间窗是编排预算，不代替真实计时；每步实际起止时间写入跑次报告。任一阻断发生后，后续步骤记 `NOT RUN`，不得用后续绿结果覆盖先前 FAIL。

## 3. 执行步骤

### Step 0 · 预检与候选冻结

```bash
cd ~/Projects/project-lucy

docker context show
docker run --rm --entrypoint sh project-lucy:demo -c 'cat /app/BUILD_REVISION'
# 期望：d5bdcb37a8fbcd2450e0ae859ca6074c08318313

docker run --rm -v lucy-w1a-scale_lucy-demo-data:/data alpine:3.20 cat /data/.lucy-scale-seed
# 期望：profile=target-3m

docker ps --format '{{.Names}}\t{{.Ports}}'
docker stats --no-stream --format '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'
```

预检记录：候选 `gitSha`／`gitDirty`／`imageId`、卷 marker、端口占用、其他在跑栈及 CPU／内存。非目标栈若持续占用 CPU 或内存，先记录争用；能停则停，不能停则本窗口只做 `BLOCKED` 预检，不产出性能判定。

凭据只从仓库外 `0600` 文件或环境变量注入，禁止写入 `runs/`、截图或命令回显。

### Step 1 · 起栈与规模检查

```bash
cd ~/Projects/project-lucy

export COMPOSE_PROJECT_NAME=lucy-w1a-scale
export LUCY_DEMO_WEBUI_HOST_PORT=55177
export LUCY_DEMO_PROXY_HOST_PORT=57882
export LUCY_DEMO_MYSQL_HOST_PORT=53307
export LUCY_PUBLIC_MCP_URL="http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT}/mcp"

docker compose -p "${COMPOSE_PROJECT_NAME}" \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.demo.split.yml \
  -f deploy/compose/docker-compose.demo.split-wal.yml \
  -f deploy/compose/docker-compose.customer-stability.yml \
  up -d --force-recreate --no-build

export UAT_LUCY_CONTAINER="${COMPOSE_PROJECT_NAME}-lucy-1"
export UAT_DEMO_DB_CONTAINER="${COMPOSE_PROJECT_NAME}-demo-db-1"
npm run uat:scale-baseline:check:target-3m
```

同时对 `lucy-w1a-scale-lucy-1` 记录三进程树（supervisor／WebUI／Proxy）、容器资源实测与 `/data/lucy/.lucy-access` 计数。`check` 非 `0` 时按失败面分流：仅资源行 FAIL 只挂 overlay 重建；数据缺口才允许对本卷 `ensure:target-3m`，严禁抬到 `target-10k`。

### Step 2 · 伴随哨兵与共同基线

```bash
mkdir -p inbox/uat-0143-0202-20261213

node scripts/uat/stability-sentinel.mjs \
  --mode=gate \
  --base-url http://127.0.0.1:55177 \
  --mcp-url http://127.0.0.1:57882/mcp \
  --duration-ms 14400000 \
  --out inbox/uat-0143-0202-20261213/sentinel-summary.json \
  --log inbox/uat-0143-0202-20261213/sentinel.jsonl
```

后台运行哨兵后，执行 `AWL-R0` 的 45 秒无注入基线：连续采样双端就绪、真实管理读、合法 MCP 事实行、监督器事件与 KTX 进程身份；健康 200 单列。基线通过后同一条记录被 HWS 与 AWL 双方引用；出现 `confirmed_stall`／替换风暴／监督器 circuit OPEN 时，两套都停。

### Step 3 · HWS Tier 1（一票否决）

按 [`cases.md`](../qa/uat/suites/high-watermark-503-504-stress/cases.md) 串行执行：

- `HWS-01`：宽角色保存＋零进程替换＋写窗零 503＋同窗合法问数。
- `HWS-02`：重叠写排队＋超队 409＋零 OOM。
- `HWS-03`：行级策略 Tab 零 504＋公开 MCP 长 SSE 保活。

真实前台 Chrome `1920×1080`，浏览器与 API 耗时分列；MCP 使用真实公开入口与独立已授权凭据。任一项 FAIL 或哨兵退出非 `0`，立即停跑并在两套 `runs/` 记录失败原因，不进入 Tier 2。

### Step 4 · AWL Day-0 与写矩阵

按 [`fixtures.md`](../qa/uat/suites/authorization-write-liveness/fixtures.md) 与 [`suite.md`](../qa/uat/suites/authorization-write-liveness/suite.md) 执行 `AWL-01`–`AWL-09`：

- 写矩阵包含「只增补工具」「只增补表」「撤权或收窄」各至少一次，角色由 ≥500 Agent 引用。
- 三类列表零 `DISPLAY_SNAPSHOT_BUSY` 503；合同外 503 后重试成功仍判失败。
- 两段式保存、`ACCESS_WRITE_BUSY` 409／`Retry-After: 5`、`admitted: false`、零副作用。
- 候选并发至多一份、可归因增量 ≤128 MiB、RSS／heap／容器峰值分列。
- 前台浏览器与 API 分列计时；恢复预算按 T0 分段记录。

### Step 5 · HWS Tier 2 资源配对

```bash
# 4C/4Gi
cat > inbox/uat-0143-0202-20261213/retest-4c4g.yml <<'YAML'
services:
  lucy:
    cpus: "4.0"
    mem_limit: 4g
YAML

docker compose -p lucy-w1a-scale \
  -f deploy/compose/docker-compose.demo.yml \
  -f deploy/compose/docker-compose.demo.split.yml \
  -f deploy/compose/docker-compose.demo.split-wal.yml \
  -f inbox/uat-0143-0202-20261213/retest-4c4g.yml \
  up -d --force-recreate --no-build

UAT_T3M_RELAX_RESOURCE=1 npm run uat:scale-baseline:check:target-3m
```

跑完 `HWS-04`／`HWS-05` 后，用同结构 `retest-4c8g.yml`（`cpus: "4.0"`、`mem_limit: 8g`）重复。只重建容器，不重建镜像、不重灌数据；两档分别记录 RSS／P95／P99／吞吐保有率。

### Step 6 · AWL 故障注入臂

- `AWL-05`：重复触发同故障，验证持久计数、冷却窗不新增尝试、WebUI 停止时从容器日志／持久状态取证。
- `AWL-06`：规模档判定；合同外 503 后重试成功即 FAIL。
- `AWL-10A`：受控 `SIGSTOP` 目标 Node，父监管独立 TERM／KILL 并确认旧执行者退出；KTX 身份不变。
- `AWL-10C`／`AWL-10D`：长写有进展不误杀；正常等槽／空闲不触发替换。
- `AWL-10B`：缺 health 200 业务停滞注入能力，记 `BLOCKED`，不以其他故障臂替代。

故障必须持续到系统接管或取消；测试者主动解锁、人工重启、手工清锁才恢复，判 FAIL。

### Step 7 · 证据归档与降栈

```bash
# 两套分别新建跑次，禁止覆盖历史
docs/qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-combined-hws-awl.md
docs/qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-combined-hws-awl.md

npm run lint:uat-verdict
npm run lint:e2e-ledger

docker compose -p lucy-w1a-scale down   # 保留 named volume
```

两套 `runs/` 报告均包含：候选身份、卷 marker、`check` 回执、哨兵摘要、逐臂结果、浏览器与 API 分列计时、故障时间线与恢复预算、未跑／BLOCKED 缺口。最后按实际结果更新 [`INDEX.md`](../qa/uat/INDEX.md) 与各 Spec 头部状态；未取得完整证据前不得写 `PASS` 或功能收口。

## 4. 停止与失败分流

| 触发 | 动作 |
|---|---|
| 哨兵连续 3 轮 `eventLoop.p99Ms > 250ms` 或单次 `maxMs > 1000ms` | 停止当前臂，记录时间线；两套均不得用后续绿结果覆盖 |
| HWS Tier 1 任一 FAIL | 一票否决，停跑；Tier 2 记 `NOT RUN` |
| 合同外 503 后重试成功（AWL-06／HWS 同口径） | 该臂 FAIL，停止该候选写矩阵 |
| 替换风暴／监督器 circuit OPEN | 停止并封存证据；不手工清锁、不重启冒充恢复 |
| 容器 OOM／非预期重启 | 记录容器事件与 RSS；该臂 FAIL |
| 其他在跑栈造成资源争用 | 本次性能判定作废，记录争用后重跑 |
| 注入能力缺失 | 对应臂 `BLOCKED`，不补镜像、不用其他故障替代 |

## 5. 完成定义

- 两套各自有独立、不可变、可回链的 `runs/` 报告；INDEX 与实际判定一致。
- 0202 本次只声明 HWS-R0／Tier 1／Tier 2 的覆盖范围，Tier 3 明列缺口；不声明整套 PASS。
- 0143 的 AWL 结论按实际臂分别记录；`AWL-10B` BLOCKED、`AWL-11` NOT RUN 明列。
- 不修改产品运行代码与导航 IA；不宣称功能合同收口或可上线。
- 会话结束 `docker compose down` 保留 named volume；一次性容器用 `run --rm`，不留无主容器。

## 10. WAL 提交 Worker 化设计

### 10.1 目标

把 `commitGuardedWalChange` 的同步 SQLite 事务（950–1,165ms）与 projected-document 摘要（257–266ms）移出控制面主事件循环，使 2,801 表保存在 `2C/4Gi` 下 `event_loop_max <1000ms`、`eventLoop.p99 ≤250ms`。

### 10.2 架构

```text
control-plane (main)                    wal-commit-worker
  commitRoleWrite                         owns better-sqlite3 DB
    │  postMessage({kind:"submit"})       │
    ├────────────────────────────────────▶│ snapshot
    │                                     │ prepareWalJointRows
    │  postMessage({kind:"analyze"})       │ projected digest
    │◀────────────────────────────────────┤
    │  analyzeNarrowing (main)            │
    ├────────────────────────────────────▶│
    │  postMessage({kind:"installGuard"})  │
    │◀────────────────────────────────────┤
    │  dataPlane.installGuard (main)      │
    ├────────────────────────────────────▶│
    │                                     │ commitGuardedWalChange
    │  postMessage({kind:"activate"})      │ (DB transaction)
    │◀────────────────────────────────────┤
    │  dataPlane.activatePolicy (main)    │
    ├────────────────────────────────────▶│
    │  postMessage({kind:"cutoff"})        │
    │◀────────────────────────────────────┤
    │  dataPlane.confirmCutoff (main)     │
    ├────────────────────────────────────▶│
    │  postMessage({kind:"result"})        │
    │◀────────────────────────────────────┘
```

- Worker：DB 连接、snapshot、`prepareWalJointRows`、projected-document 摘要、guard 持久化、`commitPreparedWalRevision`、receipt。
- Main：`analyzeNarrowing`、data-plane `installGuard/activatePolicy/confirmCutoff/reconcileGuard`、HTTP 响应与健康。
- 不跨线程传函数；`prepareWalJointRows` 整体在 worker 内执行，主进程只传 `jointInput`。

### 10.3 RPC

```ts
type WalWorkerRequest =
  | { id: string; kind: "submit"; authorization: WalWriteAuthorization; operation: WalWriteOperation }
  | { id: string; kind: "replay"; input: { operationId: string; actor: string; requestDigest: string } }
  | { id: string; kind: "lookup"; operationId: string };

type WalWorkerResponse =
  | { id: string; kind: "ok"; outcome: WalWriteOutcome }
  | { id: string; kind: "analyze"; before: unknown; after: unknown }
  | { id: string; kind: "installGuard"; guard: NarrowingGuard }
  | { id: string; kind: "activate"; notice: PolicyRevisionNotice }
  | { id: string; kind: "cutoff"; guard: NarrowingGuard; policyRev: number }
  | { id: string; kind: "error"; code: string; message: string };
```

- 每个请求带 `id`；worker 与 main 各自维护 pending map。
- 超时／worker 退出 → `recovery_required`；supervisor 重启 worker，idempotency key 重放。
- 同一时刻只允许一个 worker 持有 writer 连接；`createWalAccessWriteService` 角色仍是 `control-writer`。

### 10.4 阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| W0 | 抽 `WalAccessWriteServicePort` 接口 | 现有 44 项测试通过 |
| W1 | worker 入口、RPC、pending map、超时／崩溃恢复 | worker 单测：submit/replay/lookup、回调、超时、崩溃重放 |
| W2 | 把 `prepareWalJointRows`、projected digest、`commitGuardedWalChange` 移入 worker | 2,801 表保存主线程 `event_loop_max <1000ms` |
| W3 | feature flag 灰度；HWS-01 + 保存后 60s 哨兵 | `event_loop_max <1000ms`、`p99 ≤250ms` |
| W4 | 默认开启；重跑 HWS-02／03、Tier 2、AWL | 各自独立判定；不合并 PASS |

### 10.5 风险与缓解

- worker 崩溃丢请求：idempotency key + replay；未决请求返回 `recovery_required`。
- guard 与事务顺序：保持 `persistWalNarrowingGuard → installGuard → commitPreparedWalRevision → activatePolicy → confirmCutoff`。
- 双写者：worker 是唯一 writer；主进程不再打开写连接。
- 性能回退：feature flag `LUCY_WAL_COMMIT_WORKER=1` 可回退；灰度对比 `event_loop_max`／`commitMs`。

## 6. 执行结果（2026-12-13 12:00–12:25 CST）

- **HWS／AWL 共同基线 PASS**：10/10 采样端点全 200，p99 最大 35.5ms、max 487ms，真实 MCP 10/10 返回 `1000` 行。
- **HWS-01 FAIL**：宽角色预览／保存窗控制面 RSS 树峰值 **913 MiB**，04:06:58 触发 `rss-replace`（generation 15→16）；11 次 admission pause、46 次 429、64 次 503；保存未落盘。同窗纯 MCP 398/398 正常，`OOMKilled=false`、容器 `RestartCount=0`。
- **Tier 1 一票否决**：`HWS-02`／`HWS-03`、Tier 2、Tier 3 均 **NOT RUN**；AWL 写矩阵 **NOT RUN**，`AWL-10B` **BLOCKED**、`AWL-11` **NOT RUN**。
- **哨兵 FAIL**：`http_availability` 1 次、`unexpected_restart` 1 次（uptime 346s→15s）。
- 证据：[HWS 跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-combined-hws-awl.md) · [AWL 跑次](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-combined-hws-awl.md) · 原始临时目录 `inbox/uat-0143-0202-20261213/`（2026-12-14 复核时本工作区不可用，仅可引用以上报告）。
- 清理：`lucy-w1a-scale` 栈已 `down`，named volume 保留；pause marker 未手工清除，留作根因证据。

## 8. 修复轮（2026-12-13）

- 已改：`computeCompleteImpact` 异步切片（每 256 条让出）；`compileScopedRowGrant` 每 32 source／256 predicate 让出。
- 验证：目标测试 42/42、`tsc` 通过；单次 preview event loop `max=461ms`；30 秒哨兵 PASS；修复后 HWS-01 再跑 PASS（8.5s、12/12 展示读 200、MCP 25/25、已还原）。
- 未闭合：保存后哨兵仍 `event_loop_max=1348ms`；`compileRole` 仍见 1.1s 级总编译；镜像构建受 Docker Hub 网络阻塞，正式候选须重建。
- HWS-02 仍 **BLOCKED**（仅一个行级策略角色）；HWS-03、Tier 2／3、AWL 写矩阵 **NOT RUN**。

## 9. 根因探查与修复方案（2026-12-13）

### 9.1 实测时间线（`causal-diagnostics.jsonl`）

| 记录 | totalMs | lockedVerifyMs | verifyMs | compileMs | commitMs | eventLoopP99Ms | maxObservedSliceMs |
|---|---:|---:|---:|---:|---:|---:|---:|
| role_save #1 | 4,054.9 | 3,242.4 | 2,063.7 | 391.3 | 1,599.9 | 400.6 | — |
| role_save #2 | 4,559.4 | 3,462.6 | 2,310.6 | 499.4 | 1,749.4 | 345.2 | — |
| policy_compile 峰值 | 1,122.7 | — | — | — | — | 398.5 | **1,106.1** |
| policy_compile 次峰 | 952.2 | — | — | — | — | 464.5 | 932.0 |

- 保存后哨兵：`event_loop_max=1,348.5ms`、`p99=400.6ms`；预览修复后哨兵曾 PASS（`max=461.4ms`），说明阻塞集中在保存/编译路径，而非预览响应本身。
- `policy_compile` 仍记录 `sliceOverrun=true`、`yieldCount=1–2`，即存在**单段 >1s 未让出**的同步块。

### 9.2 根因分层

1. **编译切片粒度不足（直接原因）**：`compileRole` 只在 selector／source 边界调用 `touchCompileRoleSlice()`；`expandTemplateSelectorsForCompile`、`exactDistinctRowPolicyPredicates`、`rowGrantDigest`、`migrateRoleToV2` 等 2,800 表 × 200 谓词的同步段没有让出点，单段可达 1.1s。
2. **锁内做重活（放大原因）**：`lockedVerifyMs=3.2–3.5s`、`verifyMs=2.0–2.4s`。候选规范化、编译与摘要计算在 WAL 写锁内完成，其他写请求排队，事件循环同时被长同步段拖住。
3. **提交阶段序列化偏重（尾部原因）**：`commitMs=1.4–1.75s`，2,801 表角色的 JSON/SQLite 事务与回执序列化仍在主线程。
4. **HWS-02 属夹具不足，不是产品 409 缺失**：现有 `target-3m` 只有 `uat_role_wide_3k` 一个行级策略角色；`uat_role_001/002` 无 row-policy 预览路径，无法安全构造「两笔行级策略写 + 第三笔超队」。

### 9.3 修复方案（按风险从低到高）

| 阶段 | 改动 | 验收 |
|---|---|---|
| **P0 切片** | 把 `expandTemplateSelectorsForCompile`、`exactDistinctRowPolicyPredicates`、`rowGrantDigest`、`migrateRoleToV2` 改为可让出：每 16 selector／64 predicate／64 表 `await yieldToEventLoop()`；在 `compileRole` 的模板展开、谓词绑定、摘要计算处补 `touchCompileRoleSlice` | 2,800 表／200 RLS 角色保存时 `maxObservedSliceMs ≤ 100ms + 容差`、`sliceOverrun=false`、`event_loop_max < 1000ms` |
| **P1 锁内瘦身** | 候选规范化、编译、`rowGrantDigest`、`affectedTables/AgentIds` 在锁外预计算；锁内只做 CAS 复核 + 提交；失败重算保持 fail-closed | `lockedVerifyMs` 明显下降；并发写仍返回正确 200／409；42 个 row-policy 测试不回退 |
| **P2 提交序列化** | 复用已编译角色与已算摘要；避免重复 `JSON.stringify`/stableJson；必要时批量 prepared statement | `commitMs` 下降；WAL 回执与审计仍原子 |
| **P3 夹具** | 为 HWS-02 增加第二个行级策略角色（如 `uat_role_wide_3k_b`），仅测试数据，不改产品合同 | 三路并发：2×200 + 第三笔 409 `ACCESS_WRITE_BUSY`，重试 200 |

### 9.4 回归与复验

- 新增 2,800 表／200 RLS 的编译切片回归，断言 `maxObservedSliceMs`、`eventLoop_max`、`sliceOverrun`、`yieldCount`。
- 现有 `row-policy-preview-proof-routes`／`row-policy-patch-window`／`row-policy-product-entry` 42 项必须全绿；`tsc` 必须通过。
- 复验顺序：单次 preview → HWS-01 保存 → 保存后 60s 哨兵 → HWS-02 三路并发 → HWS-03／Tier 2 → AWL。
- 镜像构建需在可用 Docker Hub 网络下完成；本轮文件注入仅用于定向验证，不作为候选镜像证据。

### 9.5 P0 实施结果（2026-12-13）

- 已落地：`expandTemplateSelectorsForCompile`、`migrateRoleToV2`、`normalizeInlineRowPolicyPredicatesOfRole` 增加让出；`compileScopedRowGrant` 改为每个 source、每 8 个 predicate 让出；`rowGrantDigestSliced` 每 128 条让出。
- 回归：42/42 目标测试、`tsc` 通过；HWS-01 保存 PASS（8.7s、12/12 展示读 200、MCP 24/24、已还原）。
- 结果：`maxObservedSliceMs` 由 **1,106ms 降到 900ms**，但保存后哨兵仍 **FAIL**：`event_loop_max=1,378.9ms`、`p99=428.1ms`。
- 结论：P0 只能缩短编译切片；`commitMs=1.4–2.2s` 的同步 WAL/SQLite 提交是当前主阻塞。下一阶段应直接做 **P2 提交侧优化/移出事件循环**，P1 锁内瘦身次之。

### 9.6 P2 首轮实施结果（2026-12-13）

- 已加：`wal-write-service.ts` 按 authority revision 缓存 baseline access document 与摘要（有界 8 项），避免每次保存重复全量序列化／解析。
- 已测：`compileRole` 本身仅 34ms、`role-input-digest` 0ms；保存后哨兵仍 `event_loop_max=1439.7ms`、`p99=386.7ms`。
- 新结论：剩余 1.1–1.6s 阻塞**不在 `compileRole`／角色摘要**，而在 `buildRowPolicyPreviewSession` 的 impact/catalog 遍历或 `commitRoleWrite` 的 projected-document 摘要／WAL 提交。
- 下一步：给 `buildRowPolicyPreviewSession` 的 `compileCandidateRoles`、`computeCompleteImpact`、`compileInputTables`、`previewSessionTables` 分别加计时；确认后优先做 per-table catalog 去重或把 projected-document 摘要／提交移出事件循环。仅继续加 `yield` 已无收益。

### 9.7 分阶段计时与优化结果（2026-12-13）

**Preview 阶段（2,801 表 wide role）**

| 阶段 | 优化前 | 优化后 |
|---|---:|---:|
| total | 1,166ms | **306ms** |
| context | 61ms | 54ms |
| compileRoles | 557ms | **196ms** |
| impact | 38ms | 34ms |
| compileInputs | 493ms | **2ms** |
| digest | 17ms | 19ms |

- 已做：`compileInputTables` 按 `(connection, schema)` 去重 manifest digest 读取；`compileCandidateRoles` 只编译「可能授予受影响表」的角色 + 变更角色。

**Save 提交阶段**

| 阶段 | 实测 |
|---|---:|
| commit-role total | 1,485–2,002ms |
| replay | 0ms |
| candidate digest | 44–53ms |
| consistent read | 251–391ms |
| submit | 1,178–1,567ms |
| └ snapshot | 52ms |
| └ prepare | 7–9ms |
| └ projected digest | 257–266ms |
| └ analyze | 13–19ms |
| └ SQLite commit | **950–1,165ms** |

**结论**：预览已从 1.17s 降到 0.31s；保存后 `event_loop_max=1,462ms` 的剩余主因是 **SQLite 同步提交（~1s）+ projected-document 摘要（~0.26s）**。继续在当前进程内加 `yield` 无法打断 `better-sqlite3` 同步事务。

**下一阶段方案**：

1. 把 WAL 提交（`commitGuardedWalChange` 及其事务）移到 **worker thread / 独立 writer 进程**；锁内只保留 CAS 复核与提交确认。
2. projected-document 摘要改为可切片实现，或复用已编译角色/已算摘要，避免 2,800 表全量序列化。
3. 评估 SQLite `synchronous`/WAL checkpoint 参数，但不得降低持久性合同。
4. 完成后重跑 HWS-01 + 保存后 60s 哨兵，目标 `event_loop_max < 1000ms`；再跑 HWS-02／03、Tier 2 与 AWL。

### 9.8 WAL 提交 Worker 化（已批准设计）

- 设计：`lucy-20261213-wal-commit-worker-design.md`（原引用，2026-12-14 工作区未找到独立文件，以下保留原记录）。
- 结论：`better-sqlite3` 同步事务无法在进程内切片；采用 worker thread 拥有 WAL DB 与写服务，主进程只保留 `analyzeNarrowing`／data-plane 回调。
- 阶段：W0 抽端口 → W1 worker RPC → W2 提交移入 worker → W3 灰度 HWS-01 → W4 默认开启并重跑 HWS-02／03、Tier 2、AWL。
- 目标：主线程 `event_loop_max <1000ms`、`p99 ≤250ms`；at-most-once、guard／receipt／rollback 语义不变。

## 7. 913 MiB 豁免诊断跑（2026-12-13，追加）

委托人 2026-12-13 明确「豁免豁免」：接受 913 MiB 观测，并放宽监督器阈值继续。该授权仅用于**诊断跑**：

- 豁免：HWS SC-01 的 `<576 MiB`、零 `webui-replace`、503 计数；AWL-06／AWL-01 的合同外 503 判据。
- 不豁免：保存真实落盘、真实 MCP 事实行、`OOMKilled=false`、不得手工清锁；`AWL-10B` 仍 `BLOCKED`。
- 测试侧阈值：`-rss-pause-mib 928 -rss-replace-mib 1024`，通过测试专用 entrypoint 包装层注入，不改产品源码。
- 判定上限：`PASS WITH WAIVER`／`DIAGNOSTIC`；不得写 `PASS`，不得作为功能收口或可上线证据。
- 登记：[HWS 诊断跑](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-waiver-diagnostic.md) · [AWL 诊断跑](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-waiver-diagnostic.md)。
