# lucy-supervisor — Lucy 单容器 PID 1 监督器（REQ-0171 T04）

Go 静态二进制（`CGO_ENABLED=0`，仅标准库），在单容器内作为 PID 1 独立托管三个命名子进程，
实施 Spec `lucy-20261202-control-data-plane-decoupling-spec.md` §5 的结构化监督与
「单容器控制面资源预算」合同。**本任务（T04）只交付二进制与镜像接入；默认 entrypoint
切换属于 T05/T08，本镜像中 `tini + docker-entrypoint.sh` 不变。**

## 托管的子进程（契约名称）

| 名称 | 默认探针 | 恢复时限（账） | 说明 |
|---|---|---|---|
| `ktx-daemon` | tcp `127.0.0.1:7878` | ≤60s | 语义编译与 SQL 执行 |
| `lucy-mcp-proxy` | tcp `127.0.0.1:7879` | ≤15s | 数据面 7879 入口 |
| `lucy-control-plane` | http `http://127.0.0.1:5174/api/health` | ≤60s（替换） | 控制面：WebUI + 唯一配置写者 |

端口/主机默认值与 `docker-entrypoint.sh` 的环境变量一致（`KTX_MCP_HOST/PORT`、
`LUCY_PROXY_HOST/PORT`、`LUCY_WEBUI_HOST/PORT`），可用 flag 或配置文件覆盖。

## 命令行接口

```text
lucy-supervisor [flags]                 # 作为 PID 1 运行
lucy-supervisor -check                  # 校验配置与环境、输出计划 JSON、退出（不进运行态）
lucy-supervisor -print-default-config   # 打印默认 JSON 配置
lucy-supervisor launch --cpu N --nice M -- argv...   # 内部：预算 re-exec 启动器
```

关键 flag：`-config <file.json>`，`-ipc-dir`，`-state-dir`，`-ktx-yaml`，
`-ktx-daemon-argv` / `-lucy-mcp-proxy-argv` / `-lucy-control-plane-argv`
（JSON 数组字符串，如`'["ktx","mcp","start","--foreground"]'`），
`-control-plane-cpu`（-1 = 取监督器自身允许集中最后一个逻辑 CPU），`-control-plane-nice`，
`-v8-old-space-mib`，`-rss-pause-mib`，`-rss-replace-mib`，`-cgroup-dir`，`-proc-root`。

`-config` 的 JSON schema 即包 `supervisor` 的 `Config` 结构（见 `supervisor/config.go`），
flag 覆盖配置文件。

## 行为合同（SC-01 / SC-08 对应）

- **独立探针与退避**：每子进程独立探针节奏与启动预算；异常退出按 `1s→2s→4s→8s→16s` 退避。
- **滚动 30 分钟断路器**：`circuitWindowMs`（默认 30 min）窗口内失败达 `circuitFailureLimit`
  （默认 5）即 `circuit-open`，停止重试；窗口滑过自动半放送一次试探，干净 ready 后闭合。
  断路器和退避状态**持久化**到 `<stateDir>/<name>.state.json`，容器重建后延续
  （只延续计数，不收养旧 PID）。
- **范围受限的恢复（scoped recovery）**：控制面假死（探针连续失败）、RSS 越阈值退出、
  或自身 V8 堆耗尽退出时，**只替换 lucy-control-plane**——`lucy-mcp-proxy` 与 `ktx-daemon`
  的 PID 与 generation 保持不变（测试 `TestScopedControlPlaneReplacement`）。
- **恢复时限账户**：退出侦测 → ready 超过子进程 `recoveryDeadlineMs`（Proxy 15s / KTX 60s）
  记 `recovery_deadline_breached` 事件与状态（**证据而非熔断**）。
- **有序排空**：收到 `SIGTERM/SIGINT/SIGQUIT` 后按「排空数据面与控制面 → 停止 KTX」执行，
  预算默认 ack 5s / 排空 20s / 每子进程停停 10s / 孤儿清扫 5s（总 ≤40s，匹配 45s docker stop
  grace），TERM→KILL 有界升级。退出码：0 干净关停，1 初始化失败，2 配置/flag 错误。
- **PID 生命周期**：每个子进程记录 `pid + /proc/<pid>/stat starttime` 身份令牌；
  数字 PID 复用不会被误判为存活（夹具测试覆盖）。

## 控制面 Linux 资源预算（软合同——**不是 cgroup 硬顶**）

- **启动期亲和性（launch affinity）**：控制面经 `lucy-supervisor launch` 包装启动，
  在 `execve` **之前**对包装器自身调用 `sched_setaffinity`（单个许可逻辑 CPU）与
  `setpriority(nice=+10)`，因此其**全部线程与 worker 子进程天然继承**同一预算。
  监督器在承认 ready 之前核对 `/proc` 中实际亲和性与优先级（`budget_verify` 事件 +
  状态落盘）；核对失败会回收该次启动并按失败记账。
- **V8 老生代**：`v8OldSpaceMiB` 默认 384 MiB。argv 为 node 时若缺
  `--max-old-space-size` 由监督器注入；若已存在且值不同，**装配阶段拒绝**。
- **RSS 阶梯**（进程树 VmRSS 合计，2s 采样）：
  - ≥576 MiB：写 `lucy-control-plane.admission-pause` 标记文件（T05 控制面据其暂停接收
    新的重治理任务），低于 544 MiB（迟滞 32 MiB）才摘除，防抖；
  - ≥640 MiB：**只终止并替换控制面**（`budget_rss_replace` 事件），数据面不动。
- **证据而非硬顶**：监督器只读 cgroup（`memory.peak`、`memory.events`/`memory.oom_control`
  的 `oom_kill` 计数）并随心跳采样入状态；**从不写 cgroup 限制**。整容器 OOM 属共同
  故障域（`container_oom_observed` 事件）。

## 保留的既有文件契约（无上游/TS 变更）

`<ipcDir>`（默认 `$KTX_PROJECT_ROOT/.ktx-ui`）下的既有消费者（Spec 191 §4/§9、P1-63、
`scripts/verify/verify-ktx-reload-lifecycle.sh`）所需文件原样提供：

- `ktx-reload.capability`：心跳 `{protocol:"lucy-ktx-reload/1",supervisorPid,startedAt,
  heartbeatAt,state:idle|reloading,currentRequestId,completedRequestId}`；
- `ktx-reload.request` / `ktx-reload.result`：rename 原子消费请求，回执
  `{requestId,actualDigest,status,finishedAt,detail?}`；`actualDigest` 为 `ktx.yaml`
  的 sha256 hex，与 bash `ktx_sha256` 一致；请求期限规则同 bash（缺省/封顶 now+60s；
  过期或排空中回失败回执且**不动** daemon；启动期间配置变化如实回 failed）；
- `ktx.pid`、`ktx-supervisor.pid`、`ktx-ready`（存在即就绪）；
- `lucy-process-drain.request`（`phase=DRAIN\n`）/ `lucy-process-drain.ack`：排空握手。

新增（不破坏既有）：`<ipcDir>/<name>.pid`（三子进程）、
`<ipcDir>/lucy-control-plane.admission-pause`、`<stateDir>/events.ndjson`（结构化诊断：
`child_spawn/child_ready/child_exit/child_restart/child_replace/circuit_*/recovery_deadline_breached/budget_*/reload_*/drain_*/container_oom_observed` 等）。

## 私有 Unix Domain Socket

每次启动分配一个 0700 私有目录，并通过 `LUCY_IPC_RUNTIME_DIR` 只传给控制面和 MCP Proxy。控制面绑定 `control.sock`，MCP Proxy 绑定 `proxy.sock`。KTX 不接收此环境变量。

监督器收到子进程退出后，在启动该进程的新一代前，只清理其已确认无监听者的遗留 Socket。发现活监听、符号链接或其他文件时保留原条目并记录事件。关停清理仅移除已退出进程的遗留 Socket 和空目录。

## 与 bash 版的刻意差异

- KTX 首次启动失败**不再**整体退出：按退避 + 断路器持续重试，状态对外可见
  （容器级健康由 T05 的 healthcheck 读这些状态文件，不再依赖"拒绝降级启动"）。
- `SIGHUP` 明确忽略（监督器自身不支持自重载）。

## 构建与测试（Linux Docker；父任务执行）

```bash
# 测试门禁（gofmt + go vet + 单测/夹具 + 真实 fork/exec 冒烟）
docker buildx build --platform linux/arm64 \
  -f scripts/runtime/lucy-supervisor/Dockerfile \
  --target test scripts/runtime/lucy-supervisor

# 仅导出静态二进制
docker buildx build --platform linux/arm64 \
  -f scripts/runtime/lucy-supervisor/Dockerfile \
  --target export --output type=local,dest=/tmp/lucy-supervisor-out \
  scripts/runtime/lucy-supervisor
```

工具链为**固定的官方 Go 1.27.4 linux 归档**，amd64/arm64 双 sha256 硬校验
（`GO_SHA256_LINUX_AMD64` / `GO_SHA256_LINUX_ARM64`）。根 `Dockerfile` 内的
`lucy-supervisor-build` 段用同一组校验构建并把二进制拷到
`/usr/local/bin/lucy-supervisor`；其余构建行为不变。

`--target test` 内含 `gofmt -l`、`go vet ./...`、`go test -count=1 ./...`
（设 `LUCY_SUPERVISOR_INTEGRATION=1` 时附加真实 `sleep` spawn/TERM/reap 冒烟）。

## 已知边界（交给 T05+）

- 不对接 entrypoint：`docker-entrypoint.sh` 完成 seeding/预检后 `exec` 本监督器
  属于 T05/T08，届时需在 entrypoint 末尾组装三个 argv 并 `exec`。
- 两个 Node 入口在 T05 接入受监督的 Socket。保护与代次同步由 T06 实现。
- 控制面 `/api/internal/liveness-progress` 的业务级写活性判定（REQ-0143 状态机）
  暂不在本监督器内实现；当前探针为通用 HTTP/TCP。若 T05 需要把写活性纳入替换判据，
  可在 `ProbeConfig.ExpectJSONField` 或子进程专用探针上扩展。
- cgroup v1 的 `memory.peak` 无对等物；v1 下用 `memory.max_usage_in_bytes` 近似。
