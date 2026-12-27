# REQ-0207 治理与回退验证

使用独立工作树、项目 `lucy0207gov`、专属命名卷和端口 55237、57237、59237。该脚本会变更合成角色、临时替换部署方 QA 目标策略、注入夹具故障。不可与主验证共享目录、卷或端口。先按[夹具说明](README.md)核对磁盘、候选镜像摘要与端口，设置本地 `LUCY_SQLITE_DEMO_IMAGE`。在仓库根目录执行。

```sh
export LUCY_API_UAT_GOVERNANCE=1
node scripts/uat/api-source-mcp/setup.mjs
governance_compose() {
  docker compose -p lucy0207gov \
    -f deploy/compose/docker-compose.sqlite-demo.yml \
    -f deploy/compose/docker-compose.api-source-mcp.yml \
    -f deploy/compose/docker-compose.api-source-governance.yml "$@"
}
governance_split() {
  governance_compose -f deploy/compose/docker-compose.demo.split.yml \
    -f deploy/compose/docker-compose.demo.split-wal.yml "$@"
}
governance_compose up -d --no-build --pull never
# 等待 55237 的 /api/health 及 57237 的 /healthz 可连接，每次切换后同样检查。
node scripts/uat/api-source-mcp/governance.mjs ordinary
LUCY_API_SOURCES_ENABLED=0 governance_compose up -d --no-deps --no-build --pull never lucy
node scripts/uat/api-source-mcp/governance.mjs off
LUCY_API_SOURCES_ENABLED=1 governance_compose up -d --no-deps --no-build --pull never lucy
node scripts/uat/api-source-mcp/governance.mjs restored
governance_split up -d --no-deps --no-build --pull never lucy
node scripts/uat/api-source-mcp/governance.mjs split
node scripts/uat/api-source-mcp/governance.mjs interruption
node scripts/uat/api-source-mcp/governance.mjs expiry
```

只在本独立项目中运行 `interruption` 和 `expiry`。前者分别在保护确认前与切换后暂停发送进程约 3.2 秒，核对持久意图、待确认展示、原号恢复与代次。后者等待约 5 分钟至实际证明过期边界，核对等待确认期间过期的操作不会切换版本。应串行运行，期间不修改夹具或重启容器。

另测角色运行确认延迟时，先在本栈创建并授权测试角色 `apiuitest`。限定无人执行压测时运行 `node scripts/uat/api-source-mcp/governance.mjs role`。看到 `armed` 后在前台浏览器 75 秒内完成该角色的一次显式变更。观察器只读核对该角色的新提交已持久且尚未收到运行确认，匹配后暂停本专属代理 6.5 秒并恢复。须另取浏览器保存、操作号查询与恢复证据。

先普通后拆分，沿用同一卷使首次 WAL 迁移包含已保存的主体。拆分后以 WAL 为权限事实源，禁止直接复用旧 YAML 充当当前权限。若复测开关，在拆分模式下对 `governance_split` 执行同一组开关命令。运行结束无论成败均执行 `governance_split down`，保留卷。运行时身份文件仅留在本工作树受限的 `inbox/uat-api-source-mcp` 下。仅 `governance-<模式>-<时间>.json` 可作治理脚本分臂证据，不公布该目录整体。

脚本覆盖 UAT-API-01、02、03、16 的对应入口、上游计数、停用和重新显式授权。首败和再次执行的结果分别保留。分臂成功不覆盖未执行的断电时点、人工前台、真实 Agent、MIP 或其他 UAT 验收项。

## 切回较旧构建前

在替换实例前停止配置变更。额外挂载与实际目标镜像摘要绑定的**只读解包目录**，使用可信当前镜像内的 Node 和下面的脚本。脚本只比较候选中的代码，不执行候选或更改运行数据。保留当前实例的项目路径和 `LUCY_API_SOURCES_DB` 覆盖路径。参数必须是绝对路径。

```sh
governance_split run --rm --no-deps --entrypoint node \
  --volume "$PWD/scripts/upgrade/check-api-source-downgrade.mjs:/preflight.mjs:ro" \
  --volume "${TARGET_TREE:?}:/target:ro" lucy /preflight.mjs \
  --project /data/lucy --current /app --target /target
```

仅在退出码为 0 时通过本项检查。缺失组件、未知部署状态或相关权限与发送模块有任一字节差异均保守阻断，退出码为 2。关闭直连仍保留治理状态，无法以关闭开关跳过本项。确认无 API 状态且仅有无直连授权的历史 YAML 时，可走常规回退流程。通过本项仍须满足既有权限库、WAL 和发布回退条件。预检独立于自动升级命令，需要在人工降级流程中显式执行。

## 在途撤权与重启留痕补测

仅用于独占的合成拆分环境。此验证会停用并重建 `paged_net`，临时轮换 QA 目标与服务密钥，隔离所有共享该目标的操作，并撤销测试身份。不要与前台验收或压测并行使用。先准备[合成夹具](README.md)，使用上文专属项目和原卷，确保没有其他业务。将以下命令中的 `governance_split` 限定在该环境。

```sh
export LUCY_API_UAT_GOVERNANCE=1
node scripts/uat/api-source-mcp/governance-fence.mjs prepare
governance_marker() {
  governance_split -f inbox/uat-api-source-mcp/marker.yml "$@"
}
governance_marker up -d --no-build --pull never
# 每次等待 Web 和 MCP 两个端口均可用。
node scripts/uat/api-source-mcp/governance-fence.mjs fences
node scripts/uat/api-source-mcp/governance-fence.mjs markers
governance_marker exec -T -w /app/webui lucy node --input-type=module \
  <scripts/uat/api-source-mcp/governance-retention.mjs
```

`fences` 在第一页已发出且结果未返回时依次解绑角色、吊销令牌、停用资产、撤销共享网络范围及轮换实际合成密钥。观察旧会话、在途行、后续页和重新授权。若测试进程被强制打断，应先确认 QA 目标策略和合成密钥已恢复，才能重新启用。

`markers` 使用单独的合成游标、隐藏字段、可见结果、原话和输入标记。容器只读扫描仅输出计数和 SQL 字段名。另在此栈有一条合成分页请求处于活动状态时验证进程崩溃。观察客户端断开及上游请求计数，保留专属卷，重启同一候选。关闭态使用 `governance_marker -f inbox/uat-api-source-mcp/preview-off.yml up -d --no-deps --no-build --pull never lucy`，再依次运行 `governance-fence.mjs restored`、`governance-fence.mjs suppressed` 并重新扫描。恢复预览后运行 `governance-fence.mjs repeat`，这次把先前的可见结果显式作为新输入，独立核查问询原话的允许落点。各阶段证据分开保留。最后执行 `governance_marker down` 保卷。
