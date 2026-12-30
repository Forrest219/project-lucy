# UAT-SUITE-REQ0367-SCALABLE-RUNTIME-TOPOLOGY 用例清单

| 用例 ID | 对应 SC | 波次 | 拓扑档 | 正反类型 | 核心步骤与通过判据 |
|---|---|---|---|---|---|
| **RT-R0** | 基线 | 全波次 | T1 `lean` | 正向 | 启动未配置 `LUCY_NODE_ROLE` 的默认单容器（`2C/4Gi`），核对版本、健康检查与纯 MCP 问数基线全通，确认零外部 PG/S3 依赖。 |
| **RT-01** | SC-01 | Wave 0 | T1 `lean` | 正向 | `LUCY_NODE_ROLE=all` 下执行管理面 Agent/角色/令牌三页与纯 MCP 问数回归，结果与基线一致。 |
| **RT-02** | SC-02 | Wave 0 | T1 | 反向 | 分别传入非法 `LUCY_NODE_ROLE=unknown` 与 `LUCY_NODE_ROLE=query`（缺共享 `StateStore`），容器均 fail-fast 非零退出并输出结构化诊断，不创建孤立本地 SQLite。 |
| **RT-03** | SC-03 | Wave 0 | 离线/T1 | 正反 | 校验 `ArtifactStore` 写入/读取 `PolicyBundle` 正常；人为篡改产物字节触发 `sha256` 校验失败时，拒绝切换并保留上一有效代。 |
| **RT-04** | SC-04 | Wave 1 | T2 `lean` | 正向 | 启动独立 `control` + `query` + `worker` 容器，完成语义发布、纯 MCP 问数与后台任务执行，全部合法成交。 |
| **RT-05** | SC-05 | Wave 1 | T2 `lean` | 正反 | 在 `worker` 容器注入高 CPU/内存压力（模拟 Moz 治数/导出突发），并行向 `query` 发起连续纯 MCP 问数，全程零 503 且延迟稳定；随后停止 `worker` 容器，验证 `query` 与 `control` 仍正常服务。 |
| **RT-06** | SC-06 | Wave 1 | T1 `lean` | 反向 | 在 `role=all` 单机内触发轻 `worker` 重任务的同时提交 Token 吊销，验证吊销安全动作按治理面 §4 优先获准完成，不被后台任务饿死。 |
| **RT-07** | SC-07 | Wave 2 | T3 `lean` | 正向 | 接入 PG + MinIO + 2×`query`，`control` 提交普通语义更新，验证两台 `query` 均按新 `generation` 拉取 `PolicyBundle` 热切换成功、零进程重启、MCP 问数立即可见新口径。 |
| **RT-08** | SC-08 | Wave 2 | T3 `lean` | 反向（高危） | 2×`query` 下执行 Token 吊销与 Role 收权：`control` 返回确认后，立即并行向两台 `query` 用旧凭据查数，100% 拒绝；进一步断网隔离 `query-2` 超过心跳阈值，验证 `query-2` 自动 `fail-closed` 返回 503 拒绝新请求，网络恢复并同步 `revocation_seq` 后合法凭据恢复成交。 |
| **RT-09** | SC-09 | Wave 2 | T3 `lean` | 正反 | 验证 `control` 写回执中 `persisted`、`runtimeAck`、`readModelRev` 三字段独立准确；单活 `control` 下连续执行草稿预览与多页 `previewId` 翻页，100% 命中无异常 409。 |
| **RT-10** | SC-10 | Wave 2 | T3 `lean` | 反向 | 阻断 `query` 节点对 PG 义务审计表的写入权限或连接，发起敏感数据查询，验证 `query` 严格 fail-closed 拒绝释放内容（`AUTH-10`）。 |
| **RT-11** | SC-11 | Wave 2 | T3 `lean` | 正反 | 启动 2×`worker` 并发消费 20 条后台任务，验证无重复执行；强制 `kill -9` 正在执行的 `worker-1`，租约超时后由 `worker-2` 自动接管完成；在任务执行中吊销任务绑定主体权限，验证 `worker` 立即中止并丢弃未提交产物。 |
| **RT-12** | SC-12 | Wave 2 | T3 `lean` | 正反 | 经 Nginx `gateway`（`Mcp-Session-Id` 粘性路由）向 2×`query` 发起多轮纯 MCP 追问全通；中途击杀承接该会话的 `query-1`，客户端继续发问触发 `REQ-0319` 无感重建并在 `query-2` 成交。 |
| **RT-13** | SC-13 | Wave 2 | T3 `lean` | 正反 | 系统运维身份调用 `obs_status_get` 返回含 `topology.nodes[]` 的脱敏集群视图（含角色、心跳、代次、队列数，无凭据/连接串/业务行）；普通未授权 Explorer 调用返回拒绝。 |
| **RT-14** | SC-14 | Wave 3 | T3 `lean` | 正向 | 挂载可选扩展组件（Data API / Workspace），人为停止或打满扩展组件资源，验证核心 `query` 纯 MCP 问数主路径持续可用且不受影响。 |
