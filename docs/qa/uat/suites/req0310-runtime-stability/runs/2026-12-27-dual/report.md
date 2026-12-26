# REQ-0310 · RS-00 / RS-11 双路径校准

2026-12-27，功能候选 `7b77db53f407f046a04ec12ec0b91cf9d77f8e64`，镜像和实际版本见 [预检](preflight.json)。本次是 L 档短窗，不能作为 S、S-M、专项性能或历史版本放行证据。

## 环境与执行入口

- 独立 Compose 项目 `rsdual1227`，使用 `deploy/compose/docker-compose.sqlite-demo.yml` 加 [覆盖配置](../../../../../../../scripts/uat/req0310-dual.yml)，Lucy 2C/4Gi 和独立 Nginx 128MiB。仅回环，直连端口 19434、网关 19433。首次拟用的 19432 已占用，未对占用者发起测试。初始化 SQLite 样本 SHA-256 为 `3a0a7101dd66c06e7b386d0484c84930f7de8ee654d5ba17c05264ab7069cc27`。
- 环境预检时，非正式 1408MiB 下默认内存档 KTX 状态持续为 not_cached，显式 S 内存档重新启动后 14 秒时连接重置，后续观测健康。正式短窗前改回默认内存档并重建 4Gi 服务，复用专属合成卷。小内存记录不计入短窗，无法据此推出故障归因。
- 按 `scripts/smoke/p0-sqlite-demo-smoke.mjs` 初始化独立 owner、SQLite 连接、orders 和 people 的 manifest 与 overlay，启用两表并 reindex 到 OPEN。仅本地提供合成 owner 密码和 demo_agent 凭据（LUCY_DEMO_ADMIN_PASSWORD、LUCY_SQLITE_DEMO_FULL_TOKEN），独立设置 RS_COMMIT、RS_IMAGE_DIGEST、RS_VERSION，执行 [node scripts/uat/req0310-dual-run.mjs](../../../../../../../scripts/uat/req0310-dual-run.mjs)。脚本校验 Compose 项目、卷、端口、资源、镜像及双路径版本。错镜像对照将计划摘要换成全零，必须被准入器拒绝。
- [固定计划](plan.json) 每秒两路各三探针，另经网关核查 owner 会话和一笔 SQLite 冻结真值聚合，正向窗口不豁免错误。[采样](samples.json)、[排空和上游对账](drain.json)、[负控](controls.json) 以 [manifest](manifest.json) 中字节数与 SHA-256 复核。时间戳采用 UTC 毫秒，另存单调时钟。每次从宿主独立核对容器内 OS pid、启动 tick、RSS 页数、心跳、cgroup 与诊断日志游标。排空后再等待 11 秒取终值。

## 结果及边界

- [首轮](first/manifest.json) 20 秒双路径连续性 PASS，采样器进程却退出 1。[上游对账](first/drain.json) 固定要求 66 次，误把窗前的身份校准读计入正向。窗内实际为 60 个网关探针加 5 个独立业务请求（owner、初始化、通知、查询、关闭）。修复后逐笔匹配请求号、上游与客户端状态，包括通知 202，其他均 200。首轮缺口保留。
- 单测首次 14/15，测试共享心跳对象令 PID 复用反例连带改写两个 tick，改为单 tick 替换后 15/15。反洗绿门指出状态负向排除，已按两种网关错误分别做精确正向匹配并复核通过。
- 13 个反例与对照使用真实正向样本的副本或独立构造的事件，涵盖同 PID 换代、网关 502/503、应用 500、HTTP 200 工具错、超时、重置、漏采、旧事件、迟报去重以及允许一次、额外一次、错请求号。另经真实 Nginx 固定返回 502 与 503，直连同时健康。没有对正常样本减计。迟报、换 PID 复用、错误许可及应用错误等重放不代替对应实栈故障臂。
- 仅 SQLite 一条连接、合成 owner 与单一 MCP 授权，非四管理员、三 SSE 与自然周期。RS-00 其他臂仍需独立前置核查，RS-11 须贯穿后续正式正向窗口。这里未做日志轮转实测、迟到事件全链路归属、完整负载及持续内存评估，不能据此签署整项通过。

## 复测与清场

- 复测 20 秒 × 双路径 × 三端点共 120 次均成功，网关 65 笔逐请求号与上游状态匹配。owner 管理读和纯 MCP 聚合真值通过，错镜像拦截。既有 stall 1 次，正向新增 0。正向排空未新增异常退出、OOM 或进程换代。上述仅签署本次校准子集。
- [实栈换代负控](replacement.json) 在排空后另行执行。核对项目名与容器 ID、监管 PID、心跳 PID 及进程名后，对测试栈 WebUI 子进程单次 SIGKILL。容器宿主 PID 884036 不变，Node PID 300 → 4261，代际 1 → 2，processRunId 改变。两次心跳提交给同一连续性判定器，预期 FAIL，实得 FAIL，明确命中 generation_changed。本负控仅取两次心跳，保留探针、业务与时间间隔等缺样标记。观察到换代耗时 4.162 秒，不代表恢复时间。
- 项目执行 Compose down，容器与网络均为零，保留专属 named volume。初始化临时凭据已清除。[校验和](SHA256SUMS) 覆盖初测、复测与进程负控。
