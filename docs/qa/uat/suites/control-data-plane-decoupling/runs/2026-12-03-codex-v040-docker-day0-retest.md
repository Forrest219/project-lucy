# 2026-12-03 0.40 第二轮 Docker 写入快验

候选 `61352110dd733325287f9b7c9a931836f7cfa9b0`，Docker ARM64 镜像 `sha256:292b16d74ed262a6b70a69b498030a1b8b3c446c10234d4773f625b11b3fcc5f`。隔离项目 `lucy-v040-sim-arch-seed-gate2` 由原停机种子克隆，实际 2C/2Gi，镜像内运行 WAL 可写实验档。前一轮失败保存在[首次跑次](2026-12-03-codex-v040-docker-day0.md)。

**CDP-08、WRC-01、RWD-D0 本候选复验 FAIL。** 规模预检与合法纯 MCP 通过，宽 Role 未完成预览，普通 Role 到最终保存后失败。

| 证据 | 实测观察 |
|---|---|
| 规模与独立问数 | `target-3m` 脚本退出 0。12 连接、41 Schema、3,215 启用表、224 Role、560 Agent、1,680 Token、1,000,513 审计行、550,008 追踪行、2800 表宽 Role 与 500 引用 Agent。合法纯 MCP 得到预期 1,000，端到端 3,123 ms。无效凭据 HTTP 401。 |
| 宽 Role 前台 | Chrome `158.0.8127.89`，1920×1080。页面到勾选可用 3,282 ms。初始和修改预览均进入控制面，90 秒内未完成，最终 PATCH 未发出。 |
| 实际替换 | 控制面进程树达到 685 MiB，触发 576 MiB 暂停和 640 MiB 进程替换。控制面 PID 256 → 1197。KTX PID 249、Proxy PID 255 保持，容器 OOM 为 false、容器重启 0。 |
| 普通 Role 前台 | 同一候选使用 20 表 Role。页面可用 2,216 ms，确认抽屉可用 1,354 ms，预览 API HTTP 200、1,315 ms。最终 PATCH 在 5,297 ms 后返回 HTTP 500、`INTERNAL`，错误为可选 `ops` 值进入非法 JSON。缺运行态回执与操作编号。 |
| 配置授权 | 所有者签发受限配置凭据 HTTP 200。专用 Agent 列出两项登记工具，普通问数 Agent 列表不含两项工具且实际调用均被拒。连接表工具的合法预览一次返回 `ACCESS_CONTROL_WRITER_UNAVAILABLE`。 |
| 来源工具与实际回执 | 合法来源预览 HTTP 200，提交返回 HTTP 403。隔离安全台账记录 `mcp_eed4042a-ad87-4a30-9ada-87df0d461e1d` 为 `response_failed / authorization_revoked`。对应测试标记已出现在来源文件，摘要从 `bf17bd4019e2d…` 变为 `512cc6b361da…`，同窗 WAL 已有目录代次 1 且活跃确认的提交。恢复预览也返回 403，测试来源仍留在专用隔离卷，未用作后续资源基线。签发给来源探针的凭据已撤销，HTTP 200。 |
| 全量回归 | 704 文件，8,539 项通过、1 项失败、4 项跳过。失败项为用量跨页对账 HTTP 401。同提交该文件独立复跑 8/8。 |

两个 4 核资源档的同源卷已预建，正式测量等待 Day-0 通过。已保留原始脱敏文件 `gate2-container.log`、`gate2-scale-baseline.log`、`gate2-smoke.json`、`gate2-browser-day0.json`、`gate2-browser-small-role.json`、`gate2-observed-runtime.log`、`gate2-lcr.json`、`gate2-ops-source.json`、`gate2-ops-security-observation.json`、`gate2-wal-revisions-observation.json` 及用量独立复跑日志于本机 `inbox/v040-simulation`。

## WAL 序列化补丁单点诊断

16:50 在同镜像的独立卷中，只读挂载 `5377a768` 的 `config-digest.ts` 快照，复用 2C/2Gi。独立组合回归 40/40。20 表 Role 在前台 2,366 ms 可编辑，确认抽屉 1,178 ms，预览 API 1,130 ms。最终保存 API HTTP 200、7,255 ms，写后脏标记消失耗时 7,390 ms。运行态返回 `runtimeAck: true`、`policyRev: 2`。确认为保存发起的同窗合法纯 MCP 在 1,034 ms 返回正确 1,000。停机卷独立读取同一操作 `2734ade2-4f24-4066-a437-391594c7107d`，20 张表保持、工具存在、`persisted=1`、`runtime_ack=1`。

保存回到概览页，测程仍在原工具页等待复选框。后续测程在重新打开工具页后检查持久选中。此轮控制面随后在 668 MiB 被替换。该轮为挂载补丁诊断，Day-0 判定沿用上节。原始证据位于本机 `inbox/v040-simulation/role-json-diagnostic`。
