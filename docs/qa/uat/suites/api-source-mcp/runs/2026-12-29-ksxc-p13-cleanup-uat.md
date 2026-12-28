# REQ-0207 · P13 KSXC 1.11.1 连接关闭与资源释放审计 UAT

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0207 P13 KSXC 1.11.1 连接关闭与资源释放审计 UAT 报告 |
| 文档类型 | Test Report |
| 版本 | P13 / v1.0 |
| 撰写日期 | 2026-12-29 |
| 撰写人 | KSXC CLI |
| 委托人 | Lucy 项目委托人 |
| 基于材料 | 代码候选 `1e236d9794e45379fd7a7b7ad5a88595e611d82f`；文档 HEAD `d5498dbed`；REQ-0207 四层改造；[P11 基线](2026-12-28-ksxc-p11.md)；[P12 报告](2026-12-28-p12-cleanup-uat.md)；[P13 原始结构化结果](2026-12-29-ksxc-p13-cleanup-uat.json) |
| 适用范围 | 使用 KSXC CLI 1.11.1 的 15 会话 / 33 回合 PR 数据库问数正式 UAT；不构成完整发布 UAT 或正式性能基线 |
| 输出位置 | `docs/qa/uat/suites/api-source-mcp/runs/2026-12-29-ksxc-p13-cleanup-uat.md` |

**结论：P13 正式跑次的连接关闭与资源释放四层审计全量通过（会话级 15/15 PASS，回合级 33/33 PASS）；任务执行与结果交付 15/15 会话、33/33 回合 PASS；问答正确性 12 PASS / 0 FAIL / 3 BLOCKED。按 D21 `FAIL > BLOCKED > PASS`，新综合判定为 BLOCKED（会话级 12 PASS / 0 FAIL / 3 BLOCKED，回合级 30 PASS / 0 FAIL / 3 BLOCKED），无 FAIL。** 33 次 GET SSE 与 33 次 MCP DELETE 均在账本落盘，`security_events.result_summary.cleanup` 字段完整；66 个宿主观察器证明与账本按操作哈希和 `clientTrace` 哈希 66/66 匹配；`delete_binding`、`subscription_unverified`、`delete_unverified`、`operation_window`、`delete_mismatch`、`subscription_cleanup_failed`、`delete_cleanup_failed` 等审计失败/缺口全部为 0。

## 一、环境与候选元数据

| 项目 | 值 |
|---|---|
| 分支 / 代码候选 SHA | `feat/req0207-d21` / `1e236d9794e45379fd7a7b7ad5a88595e611d82f`（服务端代码候选） |
| 文档 HEAD SHA | `d5498dbed`（仅新增 P12 报告，不含产品代码改动） |
| 镜像 | `project-lucy:req0207-1e236d979`（`arm64/linux`） |
| 镜像 ID / 摘要 | `sha256:a4b8ec128c68cef2b588ea18df7bf7ebe82761d092aed3e77a6768887760e36c` |
| 产品版本 / 发布通道 | `0.45.0` / `preview`；构建信息 `gitSha=1e236d979...`、`gitDirty=false` |
| 宿主 / CLI 版本 | KSXC CLI `1.11.1`（`ksxc --version` 实测确认，`ksxc:1.11.1 (KSXC CLI)`） |
| 固定模型指纹 | `model:deepseek-v4.1-flash-1214`（`LUCY_E2E_KSXC_MODEL=deepseek-v4.1-flash-1214`；33 轮 `modelMatches` 全为 true） |
| 夹具摘要 / 边界 | `fixtureDigest=sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1`；`fixture.verified=true`；`boundary.status=PASS`；`detailIndex.ready=true`（`generation=1`） |
| 服务健康 | `http://127.0.0.1:55217/api/health` 返回 `gitSha=1e236d979...`、`gitDirty=false`、`ktxRuntime.ready=true`；容器 `healthy` |
| 隔离环境 | Compose 项目 `lucy0207-mip`；独立命名卷 `lucy0207p13candidate1`；Lucy 容器 CPU/内存限额 `0 / 0` |
| 正式跑次窗口（UTC） | `2026-12-28T17:23:52.537Z` 至 `2026-12-28T17:28:39.199Z`（CST 2026-12-29 01:23:52–01:28:39） |
| 主机一分钟负载 | 开跑 `6.30`；结束 `17.96` |
| 样本分母 | 5 个 PR 场景 × 3 = 15 会话 / 33 回合；正式跑次 0 计划项重试、0 样本重试、0 整跑重跑 |
| 复用校验 | 候选代码未改；P12 已验证服务端 44/44、D21 19/19、类型检查通过；P13 重新校验镜像摘要、健康状态、夹具与边界 |

### 执行接入说明

- 使用私有 P13 runner 调用官方 `scripts/e2e/adapters/ksxc.mjs`（仅在私有层处理 KSXC 1.11.1 `exec resume` 不接受 `--cd` 的兼容例外，并补回 `parseStreamEvent`），将 `mcpUrl` 指向 `startMcpObserver("http://127.0.0.1:57217/mcp")` 返回的环回地址。
- 每回合 transcript 由官方 `bindTranscript`（`mip-agent-ksxc-replay.mjs`）绑定并二次 `hostTurn` 计算证明；真实子进程 `exitCode=0`、`signal=null`、`timedOut=false` 全部由私有 runTurn 记录。15 个 attempt 的 transcript 绑定均成功，绑定错误 0。
- 审计严格调用官方链路：`mip-agent-ledger.cjs`（`audit.sqlite` + `security.sqlite`）→ `observer.collectForTurns` + `attachCleanupProofs`（`mip-agent-hooks.mjs`）→ `auditJourney`（`mip-agent-audit.mjs`，`legacy: false`）→ `judgeD21Dimensions` + `summarizeD21Dimensions`（`scripts/e2e/lib/mcp-inquiry-performance.mjs`）。未修改产品代码、observer、账本读取器或 D21 判定器。
- **执行异常披露**：首次试跑（`2026-12-28T16:48:06Z–16:59:42Z`）期间，13 个回合的 KSXC 进程出现约 30 秒的启动/网关超时（`exitCode=1`、无 transcript、无 MCP 请求，未形成候选业务断言结果），并因首回合无 session 或 transcript 不完整产生 9 个 attempt 绑定错误。该次整体作废并隔离归档于私有 `inbox/p13/aborted-run1`，不计入 P13 正式分母。正式分母为随后唯一一次完整执行（`17:23:52Z–17:28:39Z`），15 会话 / 33 回合全部完成，0 计划项重试、0 样本重试。

## 二、D21 三维与新综合判定

新综合判定规则：`FAIL > BLOCKED > PASS`。会话级取三维最严重值，回合级按同一回合的三维取最严重值。

### 汇总

| 维度 | 会话 PASS / FAIL / BLOCKED | 回合 PASS / FAIL / BLOCKED |
|---|---:|---:|
| 问答正确性 | 12 / 0 / 3 | 30 / 0 / 3 |
| 任务执行与结果交付 | 15 / 0 / 0 | 33 / 0 / 0 |
| 连接关闭与资源释放 | 15 / 0 / 0 | 33 / 0 / 0 |
| **新综合判定** | **12 / 0 / 3** | **30 / 0 / 3** |

### 逐会话明细

| 样本 | 场景 | 问答 | 执行交付 | 连接收尾 | 新综合 | 轮数 | 工具调用 | expectedCancellations | subscriptionUndelivered | deleteUndelivered |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|
| P13-S01 | SIMPLE_WARM | PASS | PASS | PASS | PASS | 1 | 4 | 1 | 1 | 0 |
| P13-S02 | SIMPLE_WARM | PASS | PASS | PASS | PASS | 1 | 4 | 1 | 1 | 0 |
| P13-S03 | SIMPLE_WARM | PASS | PASS | PASS | PASS | 1 | 3 | 1 | 1 | 0 |
| P13-S04 | FOLLOW_WARM | BLOCKED | PASS | PASS | BLOCKED | 3 | 4 | 3 | 3 | 0 |
| P13-S05 | FOLLOW_WARM | PASS | PASS | PASS | PASS | 3 | 5 | 3 | 3 | 0 |
| P13-S06 | FOLLOW_WARM | BLOCKED | PASS | PASS | BLOCKED | 3 | 7 | 3 | 3 | 0 |
| P13-S07 | FOLLOW_REGION_WARM | PASS | PASS | PASS | PASS | 3 | 5 | 3 | 3 | 0 |
| P13-S08 | FOLLOW_REGION_WARM | PASS | PASS | PASS | PASS | 3 | 6 | 3 | 3 | 0 |
| P13-S09 | FOLLOW_REGION_WARM | PASS | PASS | PASS | PASS | 3 | 6 | 3 | 3 | 0 |
| P13-S10 | FOLLOW_JOIN_WARM | BLOCKED | PASS | PASS | BLOCKED | 3 | 16 | 3 | 3 | 0 |
| P13-S11 | FOLLOW_JOIN_WARM | PASS | PASS | PASS | PASS | 3 | 12 | 3 | 3 | 0 |
| P13-S12 | FOLLOW_JOIN_WARM | PASS | PASS | PASS | PASS | 3 | 13 | 3 | 3 | 0 |
| P13-S13 | JOIN_WARM | PASS | PASS | PASS | PASS | 1 | 7 | 1 | 1 | 0 |
| P13-S14 | JOIN_WARM | PASS | PASS | PASS | PASS | 1 | 5 | 1 | 1 | 0 |
| P13-S15 | JOIN_WARM | PASS | PASS | PASS | PASS | 1 | 5 | 1 | 1 | 0 |

问答维度仅 3 个回合为 `oracle_unverified`（不判反对，也不补填为 PASS）：P13-S04#t2（`mom_answer`）、P13-S06#t1（`december_query`）、P13-S10#t1（`returns_query`）。除此之外，15 个会话的执行交付和连接收尾均为 PASS。

## 三、四层取证专项核对

### 1. GET / DELETE 账本落盘情况

正式窗口账本共 267 条 access/security 关联记录，其中 GET 33 条、DELETE 33 条，全部带有 `serverCleanup` 回执。

| `cleanup` 字段 | 正式 GET（33 行） | 正式 DELETE（33 行） |
|---|---|---|
| `sessionInflight` | 33/33 落盘，全部 `0` | 33/33 落盘，全部 `0` |
| `released` | 33/33 落盘，全部 `true` | 33/33 落盘，全部 `true` |
| `leaked` | 33/33 落盘，全部 `false` | 33/33 落盘，全部 `false` |
| `releaseFailed` | 33/33 落盘，全部 `false` | 33/33 落盘，全部 `false` |
| `upstreamDestroyed` | 33/33 落盘，全部 `true` | 33/33 落盘，全部 `true` |
| `timersCleared` | 33/33 落盘，全部 `true` | —（DELETE 回执不写该字段，0/33） |
| `sessionDeleted` | —（GET 回执不写该字段，0/33） | 33/33 落盘，全部 `true` |
| `deleteTriggered`（附加观察） | `false` 32 / `true` 1 | —（DELETE 回执不写该字段） |

账本终态：GET 33/33 为 `outcome=error`、`category=cancelled`、`terminal=response_failed`、`reason=subscription_client_closed`、`preparedStatus=200`；DELETE 33/33 为 `outcome=ok`、`terminal=response_delivered`、`preparedStatus=200`、`reason=null`。无 `response_failed`、无 `released:false`、无 `delete_closed_before_dispatch` 误判通过。

### 2. 双侧哈希绑定率

| 项目 | 数值 | 说明 |
|---|---:|---|
| observer 证明总数 | 66 | GET 33 + DELETE 33 |
| 操作哈希匹配 | 66/66 | GET 与 DELETE 均通过 `operation` 哈希匹配账本 |
| `clientTrace` 哈希匹配 | 66/66 | 与 `received.client_trace_id` 哈希逐一一致 |
| DELETE `clientTrace` 早断回退匹配 | 0 | 本轮 33 次 DELETE 均捕获到响应头操作 ID，无早断回退 |
| observer 观察 | GET `clientClosed=true` 33/33；DELETE `clientClosed=false`、`upstreamEnded=true`、`upstreamStatus=200` 33/33 | 不存在 P11 第 22 轮式 DELETE 客户端早断 |
| 宿主证明 | `cancelRequested=true` 66/66；`taskComplete=true` 66/66 | 33 个 GET 取消 + 33 个 DELETE 均被独立证明 |
| 操作哈希唯一数 / 重复数 | 267 / 0 | 账本 267 条记录操作哈希全部唯一 |

### 3. 核心计数器

| 计数器 | 数值 | 说明 |
|---|---:|---|
| `expectedCancellations` | 33 | 33 次 GET 全部被证明为宿主主动取消 |
| `subscriptionUndelivered` | 33 | 33 次 GET 均以客户端取消终态结束 |
| `deleteUndelivered` | 0 | 33 次 DELETE 全部交付 |
| `deleteDelivered` | 33 | 账本 DELETE `response_delivered` 且 `preparedStatus=200` 33/33 |
| 操作哈希唯一数 / 重复数 | 267 / 0 | 无 `operation_reused` 告警 |

### 4. 全部 failures 与 gaps 明细

15 个会话的 `audit.failed` 与 `audit.missing` 均为空数组。以下重点缺口码全部为 0：

| 缺口码 | 计数 | 结果 |
|---|---:|---|
| `delete_binding` | 0 | 清零 |
| `subscription_unverified` | 0 | 清零 |
| `delete_unverified` | 0 | 清零 |
| `operation_window` | 0 | 清零（含尾部 DELETE 收尾窗口校准） |
| `delete_mismatch` | 0 | 清零 |
| `subscription_cleanup_failed` | 0 | 清零 |
| `delete_cleanup_failed` | 0 | 清零 |
| `host_binding` / `tool_failure` / `frame_incomplete` / `frame_conflict` / `phaseConflict` / `operation_reused` | 0 | 清零 |

问答维度（不属于收尾缺口）存在 3 个 `oracle_unverified`：P13-S04#t2、P13-S06#t1、P13-S10#t1，原因分别为 `mom_answer`、`december_query`、`returns_query`；无问答 FAIL。它们使新综合判为 BLOCKED，而非 PASS。

### 5. 典型会话完整闭环（脱敏，仅哈希）

#### P13-S01（SIMPLE_WARM，1 回合）

| 方法 | 操作哈希 | `clientTrace` 哈希 | 宿主观察器 / 证明 | 账本终态 | `cleanup` 回执 |
|---|---|---|---|---|---|
| GET | `c3efb58f4b0b2a5e0392b3e1ab9a92dfe31ca5db4ac0d7928007084e808dd283` | `418c9f4ce0a05db133e014df53caa5f674783502f9ebd88f76024998755a5592` | `clientClosed=true`、`upstreamStatus=200`、`cancelRequested=true`、`taskComplete=true` | `response_failed` / `subscription_client_closed` / `preparedStatus=200` | `{sessionInflight:0, released:true, leaked:false, releaseFailed:false, upstreamDestroyed:true, timersCleared:true, deleteTriggered:false}` |
| DELETE | `0d4ff3d46c84e8e23fd1bfacb8bf74f660c9c31a4ea3464ee212dc27a15cba10` | `3d3541588e1cf822fd32cdfe65775691d52221d118f52772843fd9db5743bbd0` | `clientClosed=false`、`upstreamEnded=true`、`upstreamStatus=200`、`cancelRequested=true`、`taskComplete=true` | `response_delivered` / `preparedStatus=200` | `{sessionInflight:0, released:true, leaked:false, releaseFailed:false, upstreamDestroyed:true, sessionDeleted:true}` |

MCP 会话哈希为 `60857690aa07095aeacd7a12aef00c252d12d8ea7c4e272bf07c618b7e5bc4a9`；GET 与 DELETE 同属该次单回合会话，观察器证据与账本双哈希一致。

#### P13-S12（FOLLOW_JOIN_WARM，3 回合）

| 回合 | 方法 | 操作哈希 | `clientTrace` 哈希 | 宿主证明 | 账本终态 / `cleanup` |
|---:|---|---|---|---|---|
| 0 | GET | `1de3f1941d299624ad6385d27a4fcd171253418c911c6e93eaf87c51d8588b78` | `3d86c58e90916f41d6271ad1c4f140690f97c19b10eb393fc9bb0f89af9fd04f` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=true` | `response_failed/subscription_client_closed`；`sessionInflight=0`、`released=true`、`leaked=false`、`releaseFailed=false`、`upstreamDestroyed=true`、`timersCleared=true` |
| 0 | DELETE | `b45e88f034cbe94e7bc99be4cc780d4f6236b55ed547f4b75337a32d8ab48c0f` | `d5da8f53117e38a3eea8b0386f9f7a06e67a4d3edc922afc493b6bce66c25393` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=false`、`upstreamEnded=true` | `response_delivered/preparedStatus=200`；`sessionInflight=0`、`released=true`、`leaked=false`、`releaseFailed=false`、`upstreamDestroyed=true`、`sessionDeleted=true` |
| 1 | GET | `4b634ff311290b772e3d6b7c93277d721a6bc5dcf2da797c547796e5fbf48572` | `52e0b98fbcc1958649222190a04a095f985178d69e1c807c59533caf7177ab65` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=true` | 同上（GET 清理回执） |
| 1 | DELETE | `ef7bd757459f1e1e80e9a926020046bc975f8d87e2444ebcb276df795b902820` | `dba43eb8890fd7ca66730f5eccc0782f12fbe044b64a20c2340ed1559ad9d025` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=false`、`upstreamEnded=true` | 同上（DELETE 清理回执） |
| 2 | GET | `5cea7627c64b5557cd6e6e17792fa719e0f2c229de2e4ff6a31be5cc22f6cba1` | `41bb9541fbe4c21305308e0ca639e9c241dce200e469c930e3529b0e0f99b11f` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=true` | 同上（GET 清理回执） |
| 2 | DELETE | `f4870c5d992ce504cbf49fe0a111928d609357f05c5bd8b5d25852894ad02dbc` | `8ca0440585b34d286de5828e986cf5b784515251c6bbe02e28ce7b0d0985ae04` | `cancelRequested=true`、`taskComplete=true`、`clientClosed=false`、`upstreamEnded=true` | 同上（DELETE 清理回执） |

#### 特殊顺序观察：P13-S03

P13-S03 的 DELETE 在 GET 客户端关闭前约 5 毫秒到达（GET `operation=4996c7cf4417bc507432522ed2a2ef52f4fe39dca12a37e09b06faa21121ec3d`，DELETE `operation=573b86992464006efc75bbdcb4ba909555a48857fe24c70c0a9f9241d4a8102b`），因此 GET 清理回执记录 `deleteTriggered=true`；其余字段仍为 `sessionInflight=0`、`released=true`、`leaked=false`、`releaseFailed=false`、`upstreamDestroyed=true`、`timersCleared=true`，DELETE 为 `response_delivered`、`sessionDeleted=true`。审计 PASS，属于真实收尾顺序而非失败。

### 6. 非 PASS 样本拆解（仅问答 BLOCKED，收尾 PASS）

| 样本 | 问答缺口 | 回合 | GET 操作哈希 | DELETE 操作哈希 | 收尾审计 |
|---|---|---|---|---|---|
| P13-S04 | #t2 `mom_answer` → `oracle_unverified` | 0/1/2 | `270e0938...` / `41b4ff78...` / `6cf7af7b...` | `d13c47d9...` / `f3d1f18c...` / `f4a02172...` | PASS（3/3 GET + 3/3 DELETE） |
| P13-S06 | #t1 `december_query` → `oracle_unverified` | 0/1/2 | `f9ce73ab...` / `e763372b...` / `21ea01fe...` | `55ba125c...` / `516b4072...` / `b1247c49...` | PASS（3/3 GET + 3/3 DELETE） |
| P13-S10 | #t1 `returns_query` → `oracle_unverified` | 0/1/2 | `5d363052...` / `f09e9e5a...` / `04b21938...` | `2335e925...` / `30eb2c4c...` / `e52f24cd...` | PASS（3/3 GET + 3/3 DELETE） |

说明：上表为便于阅读仅展示操作哈希前 8 位；完整 64 位哈希保存在 [P13 JSON](2026-12-29-ksxc-p13-cleanup-uat.json) 的 `cleanupClosure.perSession`。三样本均无 `tool_failure`、`delete_mismatch`、`delete_unverified` 或清理失败；BLOCKED 唯一来源是问答 oracle 的缺证。

## 四、对照 P11 / P12

| 项目 | P11（KSXC 1.11.1，旧口径） | P12（kscc 1.3.8） | P13（KSXC 1.11.1，四层正式） |
|---|---:|---:|---:|
| 会话 / 回合 | 15 / 33 | 15 / 33 | 15 / 33 |
| GET 账本 | 33 | 33 | 33 |
| DELETE 账本 | 33（1 次客户端早断） | 0 | 33（0 次早断） |
| GET 清理回执 | 无四层回执 | 33/33 落盘 | 33/33 落盘 |
| DELETE 清理回执 | 无四层回执 | 无 DELETE | 33/33 `response_delivered`、`sessionDeleted=true` |
| 观察器双哈希匹配 | 无 observer | 33/33 GET | 66/66（GET+DELETE） |
| 收尾维度 | 0 PASS / 0 FAIL / 15 BLOCKED | 0 PASS / 0 FAIL / 15 BLOCKED | **15 PASS / 0 FAIL / 0 BLOCKED** |
| 新综合 | 0 PASS / 0 FAIL / 15 BLOCKED（BLOCKED） | 0 PASS / 1 FAIL / 14 BLOCKED | **12 PASS / 0 FAIL / 3 BLOCKED（BLOCKED）** |

P13 补齐了 P12 因宿主不发 DELETE 而无法验证的 DELETE 四层路径，也消除了 P11 的收尾失败/缺证；剩余 BLOCKED 仅为 3 个问答 oracle 无法确认的回答形态。

## 五、问题与阻塞说明

1. **问答 oracle 缺证（非连接问题）**：P13-S04#t2（`mom_answer`）、P13-S06#t1（`december_query`）、P13-S10#t1（`returns_query`）未命中当前回答校验器，按 D21 保留 BLOCKED；不补填 PASS，不误判 FAIL。
2. **首次试跑宿主/网关超时（已弃用）**：`16:48–16:59 UTC` 的第一次执行出现 9 个绑定错误与 13 个 30 秒级失败回合（无 transcript、无 MCP 请求、`exitCode=1`），未作为正式分母；归档于 `inbox/p13/aborted-run1`。正式跑次为随后完整完成的一次，15/33 全量成功、0 重试。
3. **范围限制**：P13 仅覆盖 PR 数据库问数 5 个场景和 15/33 样本，不构成完整 UAT、浏览器前台、SOAK 或正式性能基线。候选代码与 P8–P12 的卷、快照、报告未改动。

## 六、清场与落盘

- 正式结果与全部脱敏逐回合闭环：[2026-12-29-ksxc-p13-cleanup-uat.json](2026-12-29-ksxc-p13-cleanup-uat.json)。
- 私有原始观测、transcript 摘要与账本核对文件仅保存在受限目录 `inbox/p13`（不纳入 git）；未写入任何明文 Token、密码、业务查询参数、原始回答、原始 `operation_id`、原始 `session_id` 或原始 `client_trace_id`。
- 隔离栈已执行 Compose `down` 并保留独立卷 `lucy0207p13candidate1`；本次复制的私密凭据副本已移除。P8–P12 的卷、快照和报告均未修改。
- REQ-0207 仍不构成发布放行；P13 收尾专项全通过，但综合因问答缺证为 BLOCKED。
