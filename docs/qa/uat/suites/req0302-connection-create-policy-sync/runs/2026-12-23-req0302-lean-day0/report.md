# REQ-0302 并发新建连接策略补编译 — 隔离 Docker lean Day-0 UAT 跑次（2026-12-23）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0302 隔离 Docker `lean` Day-0 UAT 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Codex（KSXC 主会话） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0302 Spec v1.0](../../../../../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md) · [Plan v1.0](../../../../../plans/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-plan.md) · 分支 `fix/req0302-connection-create-policy-lag` |
| 适用范围 | REQ-0302 S4.1→S5 Day-0 UAT 判定（PASS WITH GAP，2026-12-23 委托人接受 GAP） |
| 输出位置 | `docs/qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md` |

| 项 | 内容 |
| --- | --- |
| Suite | `UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC` |
| 栈 | 隔离 Compose `lucy-uat-req0302`（`docker-compose.demo.yml` + 本地 override，WebUI `55302`）；复用 named volume `compose_lucy-demo-data` |
| 候选镜像 / git | `project-lucy:uat-req0302-day0` @ `1eaacbf6dbe54829b7ee72a99505b80816fec248`，`gitDirty=false`（含测试发现的 `writtenFiles` 按请求隔离修复） |
| 判定 | **PASS WITH GAP**（SC-01/03/04/05/06 通过，SC-02 核心收敛通过；SC-02「编译次数<请求次数」在真实写锁+CLI 串行下未观测，2026-12-23 委托人明示接受为 PASS WITH GAP 并推进 S5） |

## 结论

Day-0 首跑发现并修复 1 个真实缺陷：`POST /api/connections` 复用会话级 `writtenFiles` 导致并发 503 信封累积其他请求的写入路径；修复为按请求构造 `connectionWrittenFiles` 后，503 信封 `writtenFiles` 稳定为 `["ktx.yaml", ".ktx/secrets/<redacted>"]`。

干净 lean 复跑（5 次 100ms 间隔 `POST /api/connections`）结果：

- 5 个连接全部落盘 `ktx.yaml` 且 `/api/connections` 全列出；
- `/api/admin/policy-runtime.enabledTablesDigest` 与磁盘最新 5 连接摘要一致（运行时策略覆盖全部 5 个连接）；
- `/api/health.data.policySync` 收敛为 `lagging=false`、`diskWriteSeq=compiledWriteSeq=5`、`lastCompileFailed=false`；
- 4 个 503 响应全部满足 SC-03 信封（`Retry-After: 3`、`written:true`、策略编译成功、密钥脱敏）；
- `/api/livez` 48 次采样全 200，P50 1ms / P95 3ms / P99 7ms / max 7ms；容器 cgroup 峰值 730.5MB。

**GAP（SC-02）**：`causal-diagnostics.jsonl` 实测 5 次请求产生 **5 次编译 run**（`requests` 累计 1/3/3/4/5，`runs` 1..5），未观测到 `< 请求次数`。根因：`createConnection` 在 `ktx.yaml` 写锁内执行 `ktx connection test`（单次约 500ms），5 个请求到达 `scheduleCoalescedPolicyCompile()` 的间隔 >300ms 防抖窗口，故不重叠。单元测试 `createPolicyCompileCoalescer` 已锁死「300ms 防抖窗口 + 100ms 间隔并发调用合并为 <5 runs」契约；真实栈要观测合并需调整写锁/连通测试范围或合并窗口口径，超出本需求 S3 授权边界，待委托人裁决。

## 单测与类型检查

- `server/__tests__/req0302-connection-create-policy-lag.test.ts`：**10/10 PASS**（SC-01–SC-06；含 300ms 防抖窗口并发写盘不卡死 `lagging` 专项竞态与 `writtenFiles` 按请求隔离）。
- 回归：`api.create-connection.test.ts`、`policy-compile-coalescer.test.ts`、`ktx-mcp-reload.test.ts` 共 **34/34 PASS**；合计 **4 文件 44/44 PASS**。
- `cd webui && npx tsc --noEmit --incremental false -p tsconfig.json`：**exit 0**。

## 用例结果

| 用例 | SC | 判定 | 证据要点 |
| --- | --- | --- | --- |
| `PCS-R0` | 前置 | PASS | health 200、`gitSha=1eaacbf6…`、`gitDirty=false`、livez 200、`policySync.lagging=false` |
| `PCS-01` | SC-01 | PASS | 5 连接全落盘/列出；`enabledTablesDigest` 与磁盘一致；`policySync` 收敛 `5/5`、`lagging=false` |
| `PCS-02` | SC-02 | **GAP** | 5 连接收敛与 livez 全 200 通过；编译事件实测 `runs=5 / requests=5`（见上）；单测合并契约 10/10 证明窗口合并逻辑 |
| `PCS-03` | SC-03 | PASS | 4×503：`Retry-After: 3`、`EXECUTION_RUNTIME_NOT_LOADED`、`written=true`、`writtenFiles` 脱敏数组、`policyCompiled=true`、`policyVersion` 64hex、`policyRuntimeAck=true`、`nextAction`/`reloadHint`；非重载异常保持原错误（单测） |
| `PCS-04` | SC-04 | PASS | 降级/编译失败诚实披露于回执与 `/api/health.policySync`，下次成功编译自愈（单测 `req0302`） |
| `PCS-05` | SC-05 | PASS | 400/409 不增加 `diskWriteSeq`、不触编译/重载（单测 + lean 复测） |
| `PCS-06` | SC-06 | PASS | 200 路径兼容；`/api/health` 纯内存 `policySync`；`ktx-mcp-reload.test.ts` 全绿 |

## 实测指标

- 突发墙钟 4253ms；4×503 + 1×200；503 响应耗时 1512–3952ms（受写锁/CLI 测试与重载单飞影响）。
- `/api/livez`：48 采样、非 200=0、P50 1ms / P95 3ms / P99 7ms / max 7ms。
- 容器内存：cgroup peak 730.5MB、current 559.6MB；无重启。
- 浏览器：N/A（本需求豁免交互合同，无 WebUI 可见面改动）。

## 证据文件与清理

- [req0302-day0.json](./req0302-day0.json)：全部 checks、5 请求状态/耗时/信封、`policySync`、`causal-diagnostics` `policy_compile` 事件、livez 与内存。
- 清理：`docker compose -p lucy-uat-req0302 ... down` 保留 named volume；`ktx.yaml`、`admins.yaml` 已还原，临时密钥已删除。
- 首跑（复用了含重复源名冲突的卷）暴露并修复 `writtenFiles` 串扰；该卷临时改动已全部还原。
