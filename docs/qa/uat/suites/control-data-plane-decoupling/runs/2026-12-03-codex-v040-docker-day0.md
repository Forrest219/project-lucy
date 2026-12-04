# 2026-12-03 0.40 写入候选 Docker Day-0

候选提交 `ba877789220662c40efc5333e652fff186a62e0d`，Docker ARM64 镜像 `sha256:e96fe1dab3b4f179ec47913b6333e05272483b64477eeb14daa5d725dbb212ef`。项目 `lucy-v040-sim-arch-seed-gate` 使用 2C/2Gi WAL 可写档。镜像与 [REQ-0161 跑次](../../lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md) 共用。

**Day-0 FAIL。** 合法的宽 Role 加工具操作触发控制面 RSS 替换，浏览器预览无响应，保存无确认。合法纯 MCP 查询可用。常态容量比较和持续故障窗在此版候选上未进入正式计量。

| 证据项 | 观察 |
|---|---|
| `target-3m` 规模 | 脚本退出 0。12 连接、41 Schema、3,215 启用表、224 Role、560 Agent、1,680 Token、200 RLS 表，2,800 表宽 Role 被 500 Agent 引用。审计 1,000,517 行、追踪 550,024 行。实际容器限额为 2 核与 2,147,483,648 字节。 |
| 迁移 | 停机种子从 YAML 导入 WAL，返回 `policyRev=1`、224 Role、560 Agent、1,680 Token，导入事务 7.44 ms。KTX、Proxy 和控制面均就绪，独立纯 MCP 连接合法结果为 1,000，非法 Token HTTP 401。候选纯 MCP 端到端样本 1,226 ms。 |
| CDP-08 前台 | Chrome `158.0.8127.89`、1920×1080。打开宽 Role 工具页并完成勾选耗时 3,767／3,424 ms。两轮均发出初始预览及修改预览请求，等待代次内返回超过 90 秒。预览 API 无完成时间，最终 PATCH 未发出。 |
| 进程替换 | 控制面进程树分别达到 659／667 MiB，触发 640 MiB 门限，监督器先发终止信号，10 秒后强制停止该子进程并启动下一代。观察窗口中 KTX PID 231 与 Proxy PID 237 保持。 |
| 双客户端诊断 | 隔离候选同时发出 KSCC 1.3.8 和 KSXC 1.8.0 各 4 次，使用 8 个独立 Agent。全部实际发出并完成至少一次工具调用。按能核对订单数的业务答复规则，1/8 通过。此样本单列，2C2G 与 4 核对照待正式采集。 |
| 回归 | 冻结提交 704 个 WebUI 文件，8,535 项通过、1 项失败、4 项跳过。失败为 Eval 导入 HTTP `socket hang up`，同提交独立复跑 9/9。 |

原始脱敏结果位于本机工作树 `inbox/v040-simulation` 的 `seed-wal-stage.log`、`gate-scale-baseline.log`、`gate-smoke.json`、`gate-browser-day0*.json` 和 `gate-mixed-agent-diagnostic*.json`。
