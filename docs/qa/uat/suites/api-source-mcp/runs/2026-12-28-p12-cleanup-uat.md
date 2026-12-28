# REQ-0207 · P12 连接关闭与资源释放审计 UAT

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0207 P12 连接关闭与资源释放审计 UAT 报告 |
| 文档类型 | Test Report |
| 版本 | P12 / v1.0 |
| 撰写日期 | 2026-12-29 |
| 撰写人 | KSXC CLI |
| 委托人 | Lucy 项目委托人 |
| 基于材料 | 候选提交 `1e236d9794e45379fd7a7b7ad5a88595e611d82f`；REQ-0207 四层改造；[D21 分项规则](../../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#d21-dimensions)；[P11 跑次](2026-12-28-ksxc-p11.md)；[P12 原始结构化结果](2026-12-28-p12-cleanup-uat.json) |
| 适用范围 | REQ-0207 连接关闭与资源释放四层改造的 P12 隔离栈验证；不构成发布基线，不替代完整 UAT |
| 输出位置 | `docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-p12-cleanup-uat.md` |

**结论：P12 正式跑次按 D21 判定为 FAIL（新综合会话级 0 PASS / 1 FAIL / 14 BLOCKED，回合级 0 PASS / 2 FAIL / 31 BLOCKED）。** 问答正确性会话级 12 PASS / 1 FAIL / 2 BLOCKED，任务执行与结果交付 14 PASS / 1 FAIL / 0 BLOCKED，连接关闭与资源释放 0 PASS / 0 FAIL / 15 BLOCKED。正式跑次的 33 次 GET 订阅全部拿到唯一操作 ID 与宿主主动取消证明，服务端清理回执真实落盘且无泄漏；但宿主 CLI `kscc 1.3.8` 在 15 个会话、33 回合中未发送任何 MCP `DELETE`，导致 33 个回合全部缺少 `delete_binding`，收尾维度只能诚实判 BLOCKED。补充受控 DELETE 探针（不进入 D21 分母）已验证服务端 DELETE 清理回执路径，包括 `sessionDeleted=true`。

## 一、环境与候选元数据

| 项目 | 值 |
|---|---|
| 分支 / 候选提交 | `feat/req0207-d21` / `1e236d9794e45379fd7a7b7ad5a88595e611d82f`（`gitDirty=false`） |
| 候选提交说明 | `fix(REQ-0207): 落盘连接清理回执并接入四层取证审计` |
| 镜像 | `project-lucy:req0207-1e236d979`（`arm64/linux`） |
| 镜像 ID / 摘要 | `sha256:a4b8ec128c68cef2b588ea18df7bf7ebe82761d092aed3e77a6768887760e36c` |
| 产品版本 / 发布通道 | `0.45.0` / `preview` |
| 固定模型指纹 | `model:deepseek-v4.1-flash-1214`（`LUCY_E2E_CLAUDE_MODEL=deepseek-v4.1-flash-1214`，33 轮 `modelMatches` 全为 true） |
| 宿主客户端 / CLI 版本 | `kscc:1.3.8`（本机 `claude` 兼容入口 `kscc 1.3.8`） |
| 夹具摘要 | `sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1` |
| 夹具 / 边界状态 | `fixture.verified=true`；`boundary.status=PASS`；`detailIndex.ready=true`（`generation=1`） |
| 容器健康 | `http://127.0.0.1:55217/api/health` 返回 `gitSha=1e236d979...`、`gitDirty=false`、`ktxRuntime.ready=true`；MySQL healthy |
| 容器资源 | Compose 项目 `lucy0207-mip`，Lucy 容器 CPU/内存限额 `0 / 0`；独立命名卷 `lucy0207p12candidate1` |
| 主机负载（一分钟） | 开跑 `5.99`；结束 `7.00`（同时段系统负载，仅作环境记录） |
| 跑次窗口（UTC） | `2026-12-28T15:53:39.416Z` 至 `2026-12-28T15:58:31.342Z`（CST 23:53:39–23:58:31） |
| 样本规模 | 5 个 PR 场景 × 3 = 15 会话 / 33 回合；模型调用 0 次重试、0 次整跑重跑 |

### 执行方法与必要偏差

- 严格按任务要求运行仓库官方 `scripts/uat/api-source-mcp/mip-agent.mjs`，设置 `LUCY_0207_SCHEMA_FIXTURE=1`、`LUCY_E2E_CLAUDE_MODEL=deepseek-v4.1-flash-1214`、固定 `UAT_EXPECTED_CANDIDATE`、`UAT_COMPAT_TOKEN_FILE`、`UAT_MCP_PERF_TOKEN_FILE`、`LUCY_0207_FIXTURE_RECEIPT`、`LUCY_0207_BOUNDARY_RECEIPT`。`mip-agent.mjs` 自动启用了 `mip-agent-observer.mjs` 与 `demoHooks(env, undefined, observer)`。
- 本机没有独立 `claude` 可执行文件，`claude` 别名指向 `kscc 1.3.8`。`formalHost` 的 Claude 适配器写入 `Bearer ${env:LUCY_E2E_TOKEN}`，而本机 `kscc` 只识别 `Bearer ${LUCY_E2E_TOKEN}`。为不改动产品代码与官方 runner，使用私有包装入口 `inbox/p12/bin/kscc` 仅做两件事：翻译 MCP header 占位符，以及在空的 `ANTHROPIC_*` 环境变量下让 `kscc` 读取既有 `~/.kscc/settings.json`。`mip-agent.mjs` 源码、模型名、题序、断言和判定器均未改动。
- 为保存宿主侧取证哈希，使用私有 `--import` 捕获器包装 `startMcpObserver` 的 `collectForTurns` 返回值并落盘哈希化证明；包装器原样返回原对象，不改变观察器行为，不修改审计结论。正式运行后另执行了一个独立标注的受控 MCP GET+DELETE 探针，用于核验正式分母未覆盖的 DELETE 清理路径；探针不进入 D21 样本分母。
- P11 清理流程已移除其私有兼容凭据副本。P12 使用全新卷 `lucy0207p12candidate1`（从 `lucy0207-mip-p6_lucy-demo-data` 复制），在副本上移除旧的 `uat_compat_schema_mysql` 绑定后，由官方 `mip-schema-fixture.mjs` 重新签发正向身份；最终 `fixtureDigest` 与历史一致，`boundary.status=PASS`，`detailIndex.generation=1`。P8–P11 的卷、快照与报告均未改动。
- 镜像首次构建因官方 npm 源在 120 秒预算内未完成而超时、后续镜像源缺包而失败；改用显式 `NPM_REGISTRY=registry.npmjs.org`（600 秒预算）重试，复用前置层后构建成功。该失败发生在环境构建阶段，未改动候选代码。

## 二、Phase 1 本地环回与单元测试

| 验证项 | 命令 / 方式 | 结果 |
|---|---|---|
| 服务端单测（含 `127.0.0.1` 监听用例） | `cd webui && npx vitest run server/security/sse-subscription-close.test.ts server/__tests__/mcp-delete-delivery.test.ts server/__tests__/mcp-proxy-upstream-session.test.ts` | 3 个测试文件，44/44 通过 |
| 类型检查 | `cd webui && npx tsc --noEmit` | 退出码 0，无类型错误 |
| D21 审计与四层取证单测 | `node --test scripts/uat/api-source-mcp/mip-agent-d21.test.mjs` | 19/19 通过 |
| `mip-agent-observer.mjs` 真实本地环回转发 | 临时本地 mock 上游 + 真实 observer；GET SSE 握手后提前断开；DELETE 透传检查 | 通过：GET 响应头 `X-Gateway-Operation-Id` 被捕获并哈希；客户端提前断开记录 `clientClosed=true` 与 `clientTrace` 哈希；DELETE 原样转发注入的 `x-lucy-client-trace-id` |

Phase 1 全部通过后才进入 Phase 2，未绕过任何断言。

## 三、D21 三维与新综合判定

新综合判定沿用 D21 规则：`FAIL > BLOCKED > PASS`；会话级取三维中最严重值，回合级按同一回合的三维取最严重值。判定分母严格为 15 个会话 / 33 个回合。

### 汇总

| 维度 | 会话 PASS / FAIL / BLOCKED | 回合 PASS / FAIL / BLOCKED |
|---|---:|---:|
| 问答正确性 | 12 / 1 / 2 | 29 / 1 / 3 |
| 任务执行与结果交付 | 14 / 1 / 0 | 31 / 2 / 0 |
| 连接关闭与资源释放 | 0 / 0 / 15 | 0 / 0 / 33 |
| **新综合判定** | **0 / 1 / 14** | **0 / 2 / 31** |

### 逐会话明细

| 样本 | 场景 | 问答 | 执行交付 | 连接收尾 | 新综合 | 轮数 | 工具调用 | expectedCancellations | subscriptionUndelivered | deleteUndelivered |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|
| P12-S01 | SIMPLE_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 3 | 1 | 1 | 0 |
| P12-S02 | SIMPLE_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 4 | 1 | 1 | 0 |
| P12-S03 | SIMPLE_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 4 | 1 | 1 | 0 |
| P12-S04 | FOLLOW_WARM | BLOCKED | PASS | BLOCKED | BLOCKED | 3 | 6 | 3 | 3 | 0 |
| P12-S05 | FOLLOW_WARM | BLOCKED | PASS | BLOCKED | BLOCKED | 3 | 4 | 3 | 3 | 0 |
| P12-S06 | FOLLOW_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 4 | 3 | 3 | 0 |
| P12-S07 | FOLLOW_REGION_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 6 | 3 | 3 | 0 |
| P12-S08 | FOLLOW_REGION_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 6 | 3 | 3 | 0 |
| P12-S09 | FOLLOW_REGION_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 6 | 3 | 3 | 0 |
| P12-S10 | FOLLOW_JOIN_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 13 | 3 | 3 | 0 |
| P12-S11 | FOLLOW_JOIN_WARM | PASS | PASS | BLOCKED | BLOCKED | 3 | 12 | 3 | 3 | 0 |
| P12-S12 | FOLLOW_JOIN_WARM | FAIL | FAIL | BLOCKED | FAIL | 3 | 18 | 1 | 3 | 0 |
| P12-S13 | JOIN_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 4 | 1 | 1 | 0 |
| P12-S14 | JOIN_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 6 | 1 | 1 | 0 |
| P12-S15 | JOIN_WARM | PASS | PASS | BLOCKED | BLOCKED | 1 | 5 | 1 | 1 | 0 |

说明：`deleteUndelivered=0` 是因为本轮正式样本没有任何 DELETE 操作（`delete_binding` 缺失），并非 DELETE 已全部交付；真实缺口见第四节。`subscriptionUndelivered=33` 表示 33 次 GET 订阅均以客户端取消终态结束；其中 31 次经四层证明为预期取消，2 次因宿主回合不完整而保留 `subscription_unverified`。

## 四、四层取证专项核对

### 1. `security_events.result_summary.cleanup` 落盘核查

从 `security_events.result_summary` 的终态事件解析 `cleanup`（GET 为 `response_failed`，DELETE 为 `response_delivered`）：

| 字段 | 正式样本 GET（33 行） | 正式样本 DELETE（0 行） | 补充受控 DELETE 探针（1 行） |
|---|---|---|---|
| `sessionInflight` | 33/33 落盘，全部为 `0` | 无 DELETE，无法观察 | `0` |
| `released` | 33/33 落盘，全部为 `true` | 无 DELETE，无法观察 | `true` |
| `leaked` | 33/33 落盘，全部为 `false` | 无 DELETE，无法观察 | `false` |
| `releaseFailed` | 33/33 落盘，全部为 `false` | 无 DELETE，无法观察 | `false` |
| `upstreamDestroyed` | 33/33 落盘，全部为 `true` | 无 DELETE，无法观察 | `true` |
| `timersCleared` | 33/33 落盘，全部为 `true` | —（DELETE 回执不写该字段） | — |
| `sessionDeleted` | —（GET 回执不写该字段） | 无 DELETE，无法观察 | `true` |

结论：正式跑次 33 次 GET 的 `security_events.result_summary.cleanup` 全部真实落盘，且 `sessionInflight=0`、`released=true`、`leaked=false`、`releaseFailed=false`、`upstreamDestroyed=true`、`timersCleared=true`。正式跑次没有 DELETE，因此 `security_events.result_summary.cleanup.sessionDeleted` 只能在补充探针中验证，结果为 `true`。

### 2. 计数核对

| 计数器 / 证明 | 数值 | 说明 |
|---|---:|---|
| `expectedCancellations` | 31 | 33 次 GET 中 31 次被证明为宿主主动取消 |
| `subscriptionUndelivered` | 33 | 33 次 GET 均为取消终态（其中 2 次未获完整证明） |
| `deleteUndelivered` | 0 | 本轮无任何 DELETE 操作；该计数不构成 DELETE 已交付证据 |
| 宿主观察器 GET 证明数 | 33 | 33/33 与账本行按操作哈希匹配，`clientTrace` 哈希 33/33 一致 |
| 宿主观察器 DELETE 证明数 | 0 | `kscc 1.3.8` 未发送 DELETE |
| `cancelRequested=true` / `taskComplete=true` | 31 / 31 | 其余 2 个（P12-S12 第 2、3 回合）为 false，按 fail-closed 保留 |

### 3. 全部 failures 与 gaps 明细

| 失败 / 缺口码 | 次数 | 样本与回合 | 根因 |
|---|---:|---|---|
| `delete_binding` | 33 | 全部 15 个样本、全部 33 个回合 | 宿主 `kscc 1.3.8` 正常退出时未发送 MCP DELETE；观察器与 `access_log` 均无 DELETE 记录 |
| `subscription_unverified` | 2 | P12-S12#t1、P12-S12#t2（0 基回合索引 1、2） | 该两回合存在工具失败，`hostTurn` 判定 `complete=false`；fail-closed 规则不将宿主取消标记为 `cancelRequested=true`，因此无法证明取消 |
| `host_binding` | 2 | P12-S12#t1、P12-S12#t2 | 同上，宿主回合不完整（并非宿主会话 ID 切换） |
| `tool_failure` | 5 | P12-S12#t1 2 次、P12-S12#t2 3 次 | 5 次 `lucy_query` 日志为 `upstream_failed`（KTX 维度粒度/chasm-trap 语义错误，`failure_dimension=用法与语义`） |
| `wrong_answer` | 1 | P12-S12#t1 | 问答 oracle 返回 `return_status`：查询未在同一投影中保留/筛选退货状态 |
| `oracle_unverified` | 3 | P12-S04#t2、P12-S05#t2（`mom_answer`）；P12-S12#t2 | 当前回答校验器无法确认对应答案形态；保留 BLOCKED，不补填为 PASS/FAIL |

**重点清零项：** `delete_unverified` 0、`operation_window` 0、`delete_mismatch` 0、`subscription_mismatch` 0、`frame_incomplete` 0、`frame_conflict` 0、`phaseConflict` 0、`subscription_cleanup_failed` 0、`delete_cleanup_failed` 0。`subscription_unverified` 未清零（2 次，均为 P12-S12），原因见上；`delete_unverified` 与 `delete_mismatch` 为 0 是在无 DELETE 的前提下成立，不能替代 `delete_binding` 缺失的 BLOCKED 结论。

### 4. 典型会话取证闭环（仅哈希）

**P12-S01（SIMPLE_WARM，1 回合）**：唯一的 GET 与账本、宿主证明完整闭环。

| 项目 | 值 |
|---|---|
| 操作哈希（GET） | `c89882cfd1790d9c5b694821614b83704993247bbfb05a1b0e5485c5762c5c59` |
| MCP 会话哈希 | `bd09c2359a8b9081d280a43d5e824c6f1e85090da4029a7ee5dc64c84b0b7d34` |
| `clientTrace` 哈希 | `5d51095ed46ecb94e317726c2607fc78bdecb3307d4d9608af8ea08670cc7dcb` |
| 宿主证明（observer） | `method=GET`、`clientClosed=true`、`cancelRequested=true`、`taskComplete=true`，与账本按操作哈希 + `clientTrace` 哈希双匹配 |
| 账本终态 | `outcome=error`、`category=cancelled`、`terminal=response_failed`、`preparedStatus=200`、`reason=subscription_client_closed` |
| 清理回执 | `{sessionInflight:0, released:true, leaked:false, releaseFailed:false, upstreamDestroyed:true, timersCleared:true, deleteTriggered:false}` |
| DELETE | 无记录，审计缺口 `0:delete_binding` |

**P12-S10（FOLLOW_JOIN_WARM，3 回合）**：3 次 GET 均完整闭环，`expectedCancellations=3`。

| 回合 | 操作哈希（GET） | `clientTrace` 哈希 | 宿主证明 | 账本清理结果 |
|---:|---|---|---|---|
| 0 | `c962a701b0f5361314400a912cd40c44ce3800289bac8101603b5755d8b77a38` | `12c1032268bbfb48e051e1cde0193c8ddce6dbb2030ead4c61864689ce584c67` | `cancelRequested=true`、`taskComplete=true` | `sessionInflight=0`、`released=true`、`leaked=false`、`releaseFailed=false`、`upstreamDestroyed=true`、`timersCleared=true` |
| 1 | `268319e28dba6f6d8ee0bffedd689fd0a3b0cd7a37d5e17ac8402fe7f4873900` | `8b839c44621b364d76bbc0669ea30a522f876d3b7b8924e3c116720bbae68c1a` | `cancelRequested=true`、`taskComplete=true` | 同上 |
| 2 | `5d3178b8cc64eec50c10167ab9caf51166a50052500206555fa8970efee69b0c` | `c519462b18cc23a8f6b445ef6cb812e2613e853946473fae66e17b22b18c8473` | `cancelRequested=true`、`taskComplete=true` | 同上 |

**P12-S12（FOLLOW_JOIN_WARM，失败样本，3 回合）**：第 1 回合 GET 闭环正常；第 2、3 回合在账本侧仍有 `released=true`，但宿主因 5 次 `lucy_query` 工具失败被标记为回合不完整，宿主证明为 `cancelRequested=false`、`taskComplete=false`，故保留 `subscription_unverified`、`host_binding`。

| 回合 | 操作哈希（GET） | `clientTrace` 哈希 | 宿主证明 | 说明 |
|---:|---|---|---|---|
| 0 | `d3a317b025fa258272085541ffa8b71376b7ef8acc09e05c15e09a67d8701502` | `9b2abe750aef44cff56525439d7ad182458c3a6591bed33b9e769db5de879ad5` | `cancelRequested=true`、`taskComplete=true` | 正常闭环 |
| 1 | `c27673df6207328b4ca80cc4793edb6837328c8764507bf88ea4524f3e23d20e` | `c5277bb89c5af194b1abe371404e1a86a366a768accda978c1fa87e24d9a19c9` | `cancelRequested=false`、`taskComplete=false` | 2 次 `lucy_query` 上游失败；`subscription_unverified`、`host_binding` |
| 2 | `fd3ce936df4b2462ff6c419d1f183cfd2aac4e74ae702d3199c8f8e9beb5124c` | `9f90df641c6604e0c12fc0be0b26137184299ab213e8590cbeb2ffc93bd103fb` | `cancelRequested=false`、`taskComplete=false` | 3 次 `lucy_query` 上游失败；`subscription_unverified`、`host_binding` |

**补充受控 DELETE 探针（独立标注，不进入 15 会话 / 33 回合分母）**：使用同一候选、同一 `uat_compat_schema_mysql` 身份、同一 `startMcpObserver` 和同一账本，按 MCP 协议完成 initialize / tools/list / GET SSE / DELETE。

| 方法 | 操作哈希 | `clientTrace` 哈希 | 宿主观察器 | 账本终态 | 清理回执 |
|---|---|---|---|---|---|
| GET | `35878221c17fb491e8ab4de4d58fe7c7dd1c6b817927a68a1143df6b9c9789d6` | `f0915e2d4caaa1a7f109ee9bb917682fb08335e4e0f2dbc9b03992b77bc48434` | `headersAt` 已捕获操作 ID；`clientClosed=true`；`upstreamStatus=200`；`cancelRequested=true` | `outcome=error`、`terminal=response_failed`、`reason=subscription_client_closed` | `{sessionInflight:0, released:true, leaked:false, releaseFailed:false, upstreamDestroyed:true, timersCleared:true, deleteTriggered:false}` |
| DELETE | `3fbcb4a44ba9c31d3e6b843d0a575e76848f510a248d8ab680629f47f79f16bc` | `a52f947f5ebaf3ec7ef0ef4ca460ff1de34b4f1d96e7f37f6e73332ffc24c989` | `headersAt` 已捕获操作 ID；`upstreamEnded=true`；`upstreamStatus=200`；`cancelRequested=true` | `outcome=ok`、`terminal=response_delivered`、`preparedStatus=200` | `{sessionInflight:0, released:true, leaked:false, releaseFailed:false, upstreamDestroyed:true, sessionDeleted:true}` |

探针 MCP 会话哈希为 `dfebbd1a7a19dab8dfad104fe7a4319a9333b233969acb04df81f4a8f13c229`（initialize 返回并捕获 session id，HTTP 200，tools/list 返回 5 个工具）。该探针仅证明候选服务端 DELETE 回执代码路径和四层哈希关联成立，不改变正式跑次的 D21 判定。

## 五、问题与阻塞说明

1. **正式分母未执行 DELETE（主阻塞）**：宿主 `kscc 1.3.8` 在 33 个回合中仅发出 33 次 GET，未发出任何 DELETE。`security_events`、`access_log` 与本地环回观察器三处均确认 0 条 DELETE。按 D21，不能把无 DELETE 误记为“已释放”，因此 15/15 会话、33/33 回合的连接收尾全部为 BLOCKED，缺口码为 `delete_binding`。若需在正式 15/33 分母验证 DELETE 清理回执，下一轮必须使用会发送 MCP DELETE 的宿主（本仓库 P11 使用的 KSXC CLI 1.11.1 曾产生 33 次 DELETE）或为当前宿主补齐 DELETE 能力。
2. **P12-S12 业务与工具失败（已确认 FAIL）**：第 2 轮问答为 `wrong_answer`（`return_status`），同轮出现 2 次 `lucy_query` 上游失败；第 3 轮再出现 3 次 `lucy_query` 上游失败，导致 5 次 `tool_failure`、2 次 `host_binding` 和 2 次 `subscription_unverified`。失败原因归为 KTX 语义层维度粒度/chasm-trap 错误与模型查询构造错误，不是连接清理泄漏。
3. **P12-S04、P12-S05 问答 BLOCKED**：两样本第 3 轮（索引 2）回答未命中当前环比校验器（`mom_answer`），按 D21 保留 BLOCKED，不判 PASS，也不改写为 FAIL。
4. **已解决的临时环境问题**：官方 npm 源 120 秒预算超时，显式 `NPM_REGISTRY=registry.npmjs.org` 重试成功；首次夹具刷新因指向了错误的 `mip-uat-admin.json` 路径导致管理员登录 401，改用既有 `project-lucy/.worktrees/.lucy-secrets/mip-uat-admin.json` 后成功；这些均已记录，未绕过夹具或边界门禁。
5. **范围限制**：本轮只覆盖 5 个数据库问数 PR 场景的隔离 MIP 栈，不覆盖真实 HTTPS 上游 API、SOAK、浏览器前台、管理页及正式性能基线。D21 三维判定不替代完整 UAT。

## 六、证据与清场

- 正式结构化结果与全部脱敏逐样本聚合：[2026-12-28-p12-cleanup-uat.json](2026-12-28-p12-cleanup-uat.json)。
- 私有原始回执与观察器/账本核对材料保存在本地 `inbox/p12`（目录权限受限，不纳入仓库）；未写入任何明文 Token、密码、业务查询参数、原始回答、原始 `operation_id`、原始 `session_id` 或原始 `client_trace_id`。
- P8–P11 的历史报告、快照、镜像与卷均未修改或覆盖。
- 隔离栈已执行 Compose `down` 并保留命名卷 `lucy0207p12candidate1`；本次复制的私密凭据副本已移除。REQ-0207 仍维持 FAIL；本报告不构成发布放行。
