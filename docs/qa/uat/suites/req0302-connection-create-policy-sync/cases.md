# UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC 用例清单

| 用例 ID | 对齐 SC | 档位 | 场景与输入 | 预期结果与通过标准 |
| --- | --- | --- | --- | --- |
| `PCS-R0` | 前置门禁 | `lean` | 核验容器 `gitSha`、`/api/health`、`/api/livez` 与初始 `policySync` | 版本与候选一致；health/livez 200；`policySync` 存在且 `scope=connection_create_and_coalesced_compile` |
| `PCS-01` | `SC-01` | `lean` | 100ms 间隔连续 5 次 `POST /api/connections`（`dryRun:false`），模拟重载单飞 503；随后等待 `policySync` 收敛 | 5 个连接全部写入 `ktx.yaml` 并列于 `/api/connections`；`/api/admin/policy-runtime` 的 `enabledTablesDigest` 与磁盘连接摘要一致；`policySync.lagging=false`、`diskWriteSeq=compiledWriteSeq=5` |
| `PCS-02` | `SC-02` | `lean` | 上述 100ms×5 突发，读取 `causal-diagnostics.jsonl` 的 `policy_compile` 事件 | 5 个连接落盘且运行时策略覆盖全部 5 个连接；`policySync.lagging=false`；`/api/livez` 全 200；**GAP**：真实栈因写锁+CLI 连通测试串行，5 次 schedule 间隔 >300ms，实测 `runs=5/requests=5`，未观测 `<5`；单测 `createPolicyCompileCoalescer` 已证 100ms 并发合并契约 |
| `PCS-03` | `SC-03` | `lean` | 对每个 503 响应核验 `Retry-After`、`error.code`、中文提示与 `detail`；另测非重载异常不误包装 | 503 含 `Retry-After: 3`、`code=EXECUTION_RUNTIME_NOT_LOADED`、`written=true`、`writtenFiles` 相对路径数组且密钥脱敏、`policyCompiled=true`、`policyVersion` 非空、`policyRuntimeAck=true`、`retryable=true`、`nextAction=retry_reload_or_refresh`、`reloadHint`；非重载异常保持原错误 |
| `PCS-04` | `SC-04` | `lean` | 编译降级/失败时回执与 `/api/health.policySync`，随后成功编译自愈 | 降级时 `policyCompiled=true`/`policyRuntimeAck=false` 并附脱敏 `policyCompileError`；失败后 `lagging=true`、`lastCompileError` 非空；下次成功编译后 `lagging=false`、错误清零 |
| `PCS-05` | `SC-05` | `lean` | 400 非法输入与 409 重名冲突，核验未写盘前后 `policySync` | 不调用 `markPolicyDiskWrite`、不触发编译/重载，`diskWriteSeq`/`lagging` 不变 |
| `PCS-06` | `SC-06` | `lean` | 成功路径 200 响应兼容；`/api/health` 纯内存读取；回归重载单飞 | 200 响应字段向后兼容；`/api/health` 含 `policySync` 且零磁盘 I/O；`ktx-mcp-reload.test.ts` 全绿 |
