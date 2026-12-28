# REQ-0207 直连功能夹具

在独立任务工作树根执行。先将 `LUCY_SQLITE_DEMO_IMAGE` 指向要验证的本地候选镜像，记录候选 Git SHA 和镜像摘要，确认 55207、57207、59207 及项目名 `lucy0207` 未占用。仅使用隔离合成数据。

```sh
node scripts/uat/api-source-mcp/setup.mjs
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml config --quiet
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml up -d --no-build
node scripts/uat/api-source-mcp/control.mjs '{"reset":true}'
node scripts/uat/api-source-mcp/control.mjs
```

- 脚本在本工作树 `inbox/uat-api-source-mcp/` 生成一周有效的测试 CA、临时服务与控制凭据、引导文件及 `contracts/`。同目录重跑复用，避免损坏已有会话。不要提交该目录，不要将凭据输出到跑次。QA 和 Lucy 分处不同 Docker 网络，QA 仅读取脱敏计数、写入合成故障模式。Lucy 与业务服务通过真实 HTTPS 通信。
- 由 Owner 在现有管理端（本机 55207）导入或配置 `contracts/daily_net.json` 对应的手工声明，分别做离线校验、试查、预览、提交及授权。协议端口 57207。按[身份矩阵](../../../docs/qa/uat/suites/api-source-mcp/fixtures.md)分别新建或配置 East、West、Semantic、Dual、Split、Old 和 None。该夹具不会更改 Lucy 授权库。
- `sales_live.daily_net` 用 `from_date`、`to_date`，业务授权域为华东、华西。首问取 2026-12-01 至 03。订单操作 `sales_live.order_state` 用 `order_id`（E01、W01），返回 `order_id` 和 `status`。试查统一使用保留测试域，仅输出隔离样本。日序列分页操作 `sales_live.paged_net` 每页 1 行。容量测量用 `capacity.items`，输出 `seq`、`text`。另有 `load_1` 至 `load_5` 五个独立连接的同名操作。
- `control.mjs` 无参读取总数、试查数、业务请求数、在途、峰值、写入数和最多 512 条无业务值事件。传入 JSON 对象修改模式，未给的字段继承。可用 `{"version":"V2"}` 切换真值。用 `{"fault":"503_once","reset":true}` 在首次请求返回临时失败，`{"fault":"none"}` 解除。完整故障枚举见无参调用的 `faults`。用 `delay_ms`、`page_rows`、`total`、`padding`（解压后额外字节）和 `width`（每页首行文本宽度）控制容量。用 `{"reset":true}` 复原 V1、取消故障并重置计数，先等在途归零。
- 出口按[套件](../../../docs/qa/uat/suites/api-source-mcp/suite.md)逐项留证。夹具启动、组件测试和探测结果均不能代替真实 Agent、纯 MCP、前台浏览器或 MIP 结论。结束时清场并保留命名卷。

```sh
docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml down
```

## 资源限制与混合负载

仅在上游没有其他业务请求且已有独立 Owner 时运行。`mixed` 另需用集成脚本建立 `apieast` 数据库授权。运行前记录具体候选摘要到环境变量 `LUCY_0207_CANDIDATE`、部署方式到 `LUCY_0207_DEPLOYMENT`。拆分模式沿用 `client.mjs` 的 `LUCY_API_UAT_GOVERNANCE=1`。各阶段分别生成按时间命名的脱敏 JSON 证据，保留首次失败。

```sh
node scripts/uat/api-source-mcp/load.mjs prepare
node scripts/uat/api-source-mcp/load.mjs limits
node scripts/uat/api-source-mcp/load.mjs capacity
node scripts/uat/api-source-mcp/load.mjs mixed
node scripts/uat/api-source-mcp/load.mjs rate
node scripts/uat/api-source-mcp/load.mjs cancel
```

- `prepare` 通过真实管理入口建立 `apilimits`、`apirateload` 与 `apiload11` 至 `apiload53` 共 17 个业务主体，5 条压力连接各三份独立授权。可重跑，禁止借用现有高权访问。
- `limits` 分别测试 500 与 501 行、3 与 4 页、重试及同一页的重复和漂移、累计解压后 1 MiB 与多 1 字节、最终结果 256 KiB 与多 1 字节、单次 3 秒和累计 8 秒的阈内与超时。解压字节读取服务端独立计数。结果长度先以空文本测量固定开销，再通过 ASCII 与转义换行调节奇偶性。
- `deadlines` 可单独复测 3 秒与 8 秒的阈内、超时以及恢复。单次尝试从上游收包到断开独立计时，累计时间需实达第三页，另记包含 MCP 准入的端到端耗时。
- `capacity` 和 `mixed` 按实际服务在途样本判定，并核对额外请求被快速拒绝时的发送次数及资源回落。混跑在 8 个慢请求期间核对 SQLite 合法、直连拒绝和管理读取，再取消一个请求，并验证其余 7 个仍在途时同一主体恢复。若未达压力则记录未能覆盖的场景。`rate` 用同一连接上两个主体同时翻三页，核对 5 次突发后下一页被限流，220ms 后单页恢复。`cancel` 单独验证客户端主动中止、上游断连及同主体立即恢复。
- 上述结果仅属于 SC-09、15 的功能实验。专项 MIP 依原测程、真实 Agent 与基线分别判定。

## 纯 MCP、撤权和审计

已有测试卷复用同一套专用身份文件。若 Compose 明示重新创建了卷，先确认是空的合成实例，将旧身份文件在本机受限目录隔离保存，重新发放测试身份，不能宣称跨旧卷验证。不要对共享 demo 操作。

```sh
node scripts/uat/api-source-mcp/seed.mjs --db --roles
node scripts/uat/api-source-mcp/journey.mjs
node scripts/uat/api-source-mcp/fence.mjs
node scripts/uat/api-source-mcp/audit.mjs
node scripts/uat/api-source-mcp/load.mjs prepare
node scripts/uat/api-source-mcp/compatibility.mjs
node scripts/uat/api-source-mcp/expiry.mjs
```

每个脚本独占合成业务流量。撤权脚本交错修改专用 apifence，检查恢复前后上游发送数。若修改完成之前第二页已经发出，该臂不满足停点要求，保留并复测。审计脚本仅在这个隔离栈的测试卷内临时创建故障触发器，最后撤销。过期脚本实等五分钟。冻结 R1 必须另备问题类型绑定和冻结协议的运行配置。拆分治理、轮换和崩溃留痕见[治理夹具](governance.md)。

预算臂在上述两个 Compose 文件之后再加 `-f deploy/compose/docker-compose.api-source-budget.yml`，以相同项目名重新执行 `up -d --no-build`。仅关闭自动续期，保持 60 次默认额度。新会话运行 `node scripts/uat/api-source-mcp/budget.mjs`。按相同文件和项目名执行 `down`。

真实宿主路径分别为 `agent.mjs`（Kimi CLI，合成华东业务）和 `mip-agent.mjs`（独立 MIP PR 栈，Claude Code，原题五场景每组 3 样本）。调用宿主会把题目及合成结果送至配置的模型服务，应在获得相应授权后执行。后者使用仓库正式适配器，先将 `LUCY_E2E_CLAUDE_MODEL` 设为宿主实际回报的精确模型名，不使用默认别名。固定 55217／57217，以 `UAT_EXPECTED_CANDIDATE` 与当前实例交叉校验，使用栈专属 `UAT_MCP_PERF_TOKEN_FILE` 与 `UAT_COMPAT_TOKEN_FILE` 两个受限文件。只记录无原文的计时和判定。该分项不产生已接受基线，也不能自行替代关联专项的正式判定。

## 定向补验

- `export-check.mjs` 仅适用于本地合成普通栈。先指定完整运行提交 `LUCY_0207_CANDIDATE`，完成 `audit.mjs` 标记实验，再用专用所有者检查三个 CSV 导出。只保存 HTTP 状态、大小、类型与标记匹配判定，禁止记录原文。
- `fence.mjs filter` 从华东、华西同一可用状态出发，只移除华东的可选筛选列。保留日期下推必要列，分别测两个范围，结束后恢复原授权。
- `agent-budget.mjs --local-check` 在普通栈、显式续查配置和独占业务窗口执行。先实耗 60 次预算，再以本地客户端核对停止、占位符还原、继续与计数。另获外部合成问数授权后，`agent-budget.mjs --live` 重新建立并耗用一个独立窗口，改由两轮 Kimi CLI 发问。回环转发器只在进程内绑定测试身份与同一后端会话，真实凭据保留本机。两个命令的额度与结果分开记。
- 冻结 R1 在同一普通栈独占窗口、空绑定、无其他待发布文件时运行。使用 `LUCY_0207_CANDIDATE` 指定完整运行提交，`LUCY_SQLITE_DEMO_IMAGE` 为对应本地候选。先确认 SQLite 订单数为 6。执行 `node scripts/uat/api-source-mcp/frozen-r1.mjs --run`，观察专用目录绑定发布、读回、撤回、恢复默认预算和清空待发布差异。保留原冒烟及独立诊断，不把请求编号对照替代原判。异常时先核实同一临时目录的单条待撤回差异，避免合并提交其他配置。

## 发送校验和在途撤权

仅供正在运行的独占 `lucy0207` 普通测试栈，需预先完成 `seed.mjs --roles`，设置 `LUCY_SQLITE_DEMO_IMAGE` 并核对当前镜像 SHA 和工作树一致。不要在还有其他请求时注入故障。测试脚本只在忽略目录生成两个临时源码副本并只读覆盖到测试服务。记录原件及副本摘要。停点只暂停合成身份 apifence，等待上限 6 秒。故障为一次性标记，给下一份有业务结果的响应依次破坏 text、structured 或 meta。正式实现没有停点开关。

```sh
node scripts/uat/api-source-mcp/checkpoints.mjs generate
compose0207() {
  docker compose -p lucy0207 -f deploy/compose/docker-compose.sqlite-demo.yml -f deploy/compose/docker-compose.api-source-mcp.yml -f deploy/compose/docker-compose.api-source-budget.yml "$@"
}
compose0207 -f inbox/uat-api-source-mcp/checkpoints/overlay.yml up -d --no-build --no-deps --wait lucy
node scripts/uat/api-source-mcp/checkpoints.mjs corrupt
for phase in pre between final
do
  LUCY_0207_CHECKPOINT="$phase" node scripts/uat/api-source-mcp/fence.mjs
done
compose0207 up -d --no-build --no-deps --wait lucy
compose0207 exec -T lucy sha256sum /app/webui/server/modules/api-sources/mcp.ts /app/webui/server/modules/api-sources/executor.ts
node scripts/uat/api-source-mcp/journey.mjs
```

停点预期已发 0、1、2 次。每次先校验授权已持久化，再释放请求，复查上游次数与原会话新请求。中断也须去除挂载、核对原摘要并清场。无会话样本共用身份预算，累计多轮可能停止，确认原因后用同一身份明确续查。负载完成后在对应栈运行 `node scripts/uat/api-source-mcp/load-receipts.mjs ordinary "$LUCY_0207_CANDIDATE"`，拆分原项目使用 `split`，勿跨卷混读。

## MIP 证据复核

真实宿主外发范围需有授权，具体抽取与独立 SQL 步骤见[宿主复核](mip-agent-replay.md)。同一 PR 档的两份纯 MCP 原件可在本机用 `node scripts/uat/api-source-mcp/mip-control.mjs "$main_dir" "$candidate_dir"` 检查。每个目录含 attempts.ndjson、runner.json 和 sentinel.json。逐一验算原件摘要、题组及合法对照、每组 20 个样本、判定器分组结果和夹具指纹。结果仅用于归因，退出码 0 只说明可以复算。单次 FAIL、哨兵告警、基线状态和缺证要分别登记，禁止只取正确样本作为成功率分母。
