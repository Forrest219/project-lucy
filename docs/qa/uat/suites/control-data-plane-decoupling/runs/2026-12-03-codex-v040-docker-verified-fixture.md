# 2026-12-03 0.40 Docker 宽角色与经校验夹具复验

候选 `bd4d4fd371f4edb210e62397d36f81aa72b00bf3`，ARM64 镜像 `sha256:31b7f33e776478006974f6da8ac9df6a4c8c862f0728d5dbc4fe1f8faf7a175a`。两个隔离项目使用同一镜像和 2C/2Gi。环境核身返回完整提交与 `gitDirty=false`。 [前一轮及 WAL 补丁诊断](2026-12-03-codex-v040-docker-day0-retest.md)

| 证据 | 实测观察 |
|---|---|
| 原种子复验 | 规模预检通过。合法纯 MCP 端到端 3,775 ms，精确值 1,000，非法凭据 HTTP 401。宽 Role 预览 HTTP 200、业务结果失败，无确认。单独复跑返回 `ROW_POLICY_PREVIEW_FAILED`，原因 `role_resolution_failed:uat_role_217`。全卷只读检查发现两个已启用 Agent 引用不存在的 `uat_role_217`，其他引用均可解。 |
| 夹具修正 | 原卷保留。新克隆仅补充一个合成角色，范围限 `demo-mysql/dataforai/superstore_orders`，既有 Role、Agent 绑定及凭据保持一致。重新导入 WAL 核验 225 Role、560 Agent、1,680 Token，事务 6.754 ms，未解析引用为 0。修正卷规模预检通过。 |
| 宽 Role CDP-08 | 修正卷中，Chrome `158.0.8127.89`、1920×1080 首次可编辑 8,395 ms。初始预览与编辑预览均进入控制面。进程树达到 663 MiB，超过 640 MiB 门限，控制面 PID 257 → 1243。KTX PID 244、Proxy PID 250 持续。90 秒内未获得正式编辑预览回包，最终保存未发出。**FAIL**。 |
| 普通 Role | 修正卷中，20 表 Role 页面可用 2,248 ms，确认抽屉 1,162 ms，预览 API 1,088 ms，最终保存 API HTTP 200、9,699 ms，页面保存 9,889 ms。操作 `5f6152aa-3cc5-4d0d-9c4c-a556dfc41cc3` 返回 `runtimeAck:true`、`policyRev:2`。前台重新打开工具页确认选中，读取 20 张授权表。保存窗口启动的合法纯 MCP 在 1,778 ms 返回正确 1,000。 |
| 配置授权与 Ops | 专用配置 Agent 只列两项登记工具。普通 Agent 的两个配置调用均拒绝。对同一张表，配置 Agent 的问数调用按预期拒绝，普通 Agent 得到 1,000。连接表的合法预览返回 `ACCESS_CONTROL_WRITER_UNAVAILABLE`。来源探针遇到本地控制面断连，本轮未获得收敛回执。 |
| 回归 | 接线前代表性组合 63/63，控制通道和授权屏障组合 44/44。冻结候选并行构建时一次测试超时，单独复跑锁内与屏障 9/9。测试注解随后修正，类型检查通过。 `ca4b5ea5` 仅测试文件差异，复用原运行镜像。 |

正式 4 核分档压测仍等待宽 Role 快验。原始脱敏记录位于本机 `inbox/v040-simulation/gate3-bd4d4fd3`、`inbox/v040-simulation/gate4-bd4d4fd3` 及 `fixture-role217-{repair.json,wal-stage.log}`。
