# 2026-12-07 统一候选 e59f9994 LCR 全套复验

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-LUCY-CONFIG-ROLE 统一候选全套复验 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [套件](../../suite.md)、[Spec v0.5](../../../../../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) AC1–AC11、[Plan「推进到 S5」](../../../../../plans/lucy-20261202-lucy-config-control-plane-role-plan.md)、[WAL 故障预验](../2026-12-07-lcr07-wal-preflight/report.md)、[Gate A 复验](../../../wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-gate-a/report.md) |
| 适用范围 | REQ-0161 测试台判定及 S5 收口依据；不代表可上线 |
| 输出位置 | docs/qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-07-e59f9994-s5-full/report.md |

## 结论

**PASS WITH GAP**。LCR-R0 至 LCR-11 必做用例在同一候选全部通过。前台 Chrome 计时与 API 分列，AC11 已有委托人具名接受的基线，候选相对比较通过。唯一缺口 G1 是 LCR-10 恢复 Schema 后的启用表回填，因隔离 Schema 无已扫描表而只能空集成立，详见「缺口与发现」。候选已合入本地 `lucy-v0.40`，合并后 `e30db14f` 的类型检查、定向回归和全新卷 Docker 冒烟通过。

## 候选与环境

| 项目 | 内容 |
|---|---|
| 候选 | `e59f9994193ae39d6f366ac60ec422ad55ec1c25`（工作树 `codex/req0161-s5-candidate`，主干叠加获准的水位修复与同标签重签修复），`/api/health` `gitDirty=false` |
| 镜像 | `project-lucy:req0161-e59f9994`，`sha256:b8d4c0318323c1bf9f0aea018edb9e2f268b0462485b6876ea220af1208a2551` |
| 栈 A | Compose `lucy-161-ma`，legacy，全新 lean 卷，正式 Role 复制路径 |
| 栈 B | Compose `lucy-161-mb`，legacy，全新 lean 卷，删除 `demo_config` 与正式 `lucy_config` 后走参考模板路径 |
| 栈 W | Compose `lucy-161-mw`，先 seed 合成夹具，再一次性 `stage-access-wal` 切到 split＋WAL（policyRev 1：4 Role、4 Agent、3 凭据，[日志](evidence/w-stage-wal.log)） |
| Gate A | 统一候选 `target-3m`、2C／4Gi 下 WRC-01 服务端＋前台 Chrome 两臂 PASS，零 `rss-replace`、23/23 写请求 200（[跑次](../../../wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-gate-a/report.md)） |
| 取证 | 真实 Admin API、Public MCP、前台 Google Chrome 1920×1080。证据不含凭据明文、Cookie 或密码，私有准备载体在仓库外 |

## 用例结果

| 用例 | 栈 | 结果 | 实测 |
|---|---|---|---|
| LCR-R0 | A／B／W | PASS | 三栈健康。正式 `lucy_config` 来源 yaml，两项 ops 授权，仅 `demo-mysql`；`demo_config` 单角色、0 凭据。写前纯 MCP 订单数 1,000、退货数 60。B 经所有者预览＋提交删除 `demo_config` 与正式 Role 后，`lucy_config` 显示为参考模板（有 ops、无连接）。隔离 Schema `lcr_iso` 加入 `ktx.yaml`（[R0](evidence/r0.jsonl)） |
| LCR-01／02 | A | PASS | 所有者签发后 MCP initialize 200（15 ms），列表只有两项配置工具。白名单外工具返回 `ops_not_granted:lucy_ops_concept_list`，数据工具返回 `tool_forbidden`。A 的凭据在 B 返回 401 |
| LCR-03 | A | PASS | 停用 `superstore_returns`、移除 `lcr_iso` 两个子操作分别预览、提交、同键重放，均 `succeeded`，`ktx.yaml` 对应变化，审计归属 `mcp_control_plane`。以 `lucy-ops` 为目标返回 `ops_grant_unmatched`（`connection_out_of_scope`、`tool_not_listed`），无业务写入 |
| LCR-04 | A | PASS | 导入版本 A→B，再按 `versionId` 恢复 A，三笔均 `succeeded`。落盘 Overlay 与 `lucy_read_source` 均为 A，审计 3 条 committed `semantic_table_import`。越权目标 `ops_grant_unmatched`，订单数仍 1,000 |
| LCR-05 | A | PASS | 既有问数 Agent 列表无 ops 工具，直接调用两工具返回 `ops_not_granted`，`ktx.yaml` 未变 |
| LCR-06 | A | PASS | 复制用空连接、未知连接、通配在预览与直接提交均 `400 CONFIG_ROLE_OPS_CONNECTION_INVALID`，未落 Role；有效连接预览＋提交成功。运维复制 `403 OWNER_REQUIRED` |
| LCR-07 | A | PASS | 所有者续期只改到期时间、不再交付明文；吊销后旧会话与新会话 401。运维对 8 个控制面 Agent 动作均 `403 OWNER_REQUIRED` 且配置未变。绑定、Role 写授权、已过期旧凭据（到期后 25 秒尝试）、停用 Agent 四条首次授权路径均 `409 FIRST_GRANT_TOKENS_NOT_REVOKED`；改用独立 Agent 或先吊销后成交，旧凭据 401。运维管理普通问数 Agent 凭据正向。旧预览提交 `409 VERSION_CONFLICT`（[核心用例](evidence/core.jsonl)） |
| LCR-07A | W | PASS | 共享 Role 在 rev 5 整笔拒绝，吊销后 rev 7 成交，两 Agent 重签后各见两项工具。凭据先提交与失权重授均先 409、吊销后成交（[07A／07B](evidence/w-07ab.jsonl)） |
| LCR-07B | W | PASS | B1 吊销回滚 `WAL_TOKEN_WRITE_ROLLED_BACK`／`not_committed`，同请求重试后 401。B2、B3 返回 `WAL_TOKEN_WRITE_UNCONFIRMED`，吊销已持久、`runtime_ack=0`，旧凭据拒绝，合法问数 1,000。B2 恢复后对账确认；B4 重启后确认、旧凭据 401、合法 initialize 200 |
| 概念写恢复围栏 | W | PASS | 待确认窗内 Wave-1 预览由成功变为 `ACCESS_CONTROL_WRITER_UNAVAILABLE`（可重试），概念 scan／set_canonical 同码拒绝，概念 list 照常，合法问数 1,000。恢复后 Wave-1 预览、提交、复原均 `succeeded`。拓扑口径见 F1 |
| LCR-07C | W | PASS | 运维扩权 403、无写入。所有者给有效概念写权 Agent 加 Wave-1 后，原凭据未被吊销，可预览 Wave-1 计划。对照：仅概念只读首加 Wave-1 返回 `409 JOINT_COMMIT_REJECTED`，吊销后成交，旧凭据 401，新凭据可见工具（[07C](evidence/c07.jsonl)） |
| LCR-09 | A／B | PASS | 见下节 |
| LCR-10 | A | PASS WITH GAP | 同 Agent、同凭据、同客户端：订单数 1,000／1,000／1,000；退货数 60／`table_forbidden:dataforai`／60。启用表经配置 MCP 复原；`lcr_iso` 经所有者入口恢复（G1）。零匹配臂：预览 blocker `ops_retained_query_denied`，强行提交 `ops_plan_blocked`，`ktx.yaml` 字节不变；修正 Role 后预览＋提交成功并复原 |
| LCR-11 | 性能栈 | PASS | 见「AC11」 |

## LCR-09 前台复制

两种来源都用真实 Chrome（`channel=chrome`，`headless=false`，1920×1080）分别以运维、所有者会话完成 E1–E10。前台里程碑与 API 分列（[A 计时](evidence/lcr09-A/lcr09-browser.json)、[B 计时](evidence/lcr09-B/lcr09-browser.json)、[汇总行](evidence/lcr09.jsonl)，其中 B 的前两行为脚本失败尝试）。

| 来源 | 列表载入 | 菜单到表单 | 保存到审阅 | 确认到完成 |
|---|---|---|---|---|
| A 正式 Role | 117 ms | 256 ms | 3.75 s | 0.8 s |
| B 参考模板 | 3.6 s | 0.9 s | 6.3 s | 3.3 s |

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 3.75 s | 557 ms |

同窗口径：浏览器计时为 A 栈「保存到审阅页可见」（`E9_saveToReviewMs`），API 为同窗 copy commit（`557 ms`）；B 栈对应 6.3 s／3.05 s（见上表与 `evidence/lcr09.jsonl`）。

- 运维可读不可写：菜单标「需所有者」，表单只读，服务端预览与提交 403。确认摘要列出两项工具与完整连接 ID。
- 保存后复读落盘 Role 与 `access.yaml`，只改说明的二次保存保留 `allow.ops`。每份复制品绑定独立 Agent，纯 MCP 列出两项工具，预览得到计划。
- 截图：[A 列表](evidence/lcr09-A/E1-E5-list.png)、[A 审阅](evidence/lcr09-A/E9-E10-review.png)、[A 已保存](evidence/lcr09-A/E8-saved-detail.png)、[B 列表](evidence/lcr09-B/E1-E5-list.png)、[B 审阅](evidence/lcr09-B/E9-E10-review.png)、[B 已保存](evidence/lcr09-B/E8-saved-detail.png)。

## AC11

专用 Compose `lucy-lcr-161-perf`，2 CPU／4 GiB 加 P1-78 容量覆盖，MCP `http://127.0.0.1:57933/mcp`，环境档 `lucy-lcr-161-perf-capB`。参考栈与候选栈共用同一数据卷，只替换镜像，MySQL 规模夹具每次重灌后水位检查全过（1,201 表、215 Role、563 Agent、1,562 凭据；[参考](evidence/ac11/reference-scale-baseline.txt)、[候选](evidence/ac11/candidate-scale-baseline.txt)）。两次的 `environmentFingerprint` 均为 `sha256:c0f02eb18c0682e1b5211281f9d8b5814aa42c6684837bd1be596ee04adb98bb`。

| 项目 | 参考（基线） | 候选 |
|---|---|---|
| 镜像 | `project-lucy:rss-fix5`，Git `39c2db18`，`sha256:0a55a737…07f9` | `project-lucy:req0161-e59f9994`，`sha256:b8d4c031…2551` |
| runId | `mip-mxctbpdm-giw0k6` | `mip-mxcv6gmo-bmfi4h` |
| 原始正文摘要 | `sha256:c905ee58b6c185fc076c90d4ddabc92c9ed95cca7d6effdeff675b7e2bb5024d` | `sha256:0fdbd53b7d4d06a629060afdbf875d2a0d8319af9931bafec2d11063d26a8065` |
| 判定 | SEED_ONLY → 委托人 xingchen 2026-12-07 具名接受（`acceptBaseline()`，基线摘要 `a2435a9a…5dac`；[基线](evidence/ac11/baselines/)、[指针](evidence/ac11/baselines/LATEST.json)） | **PASS**，`releaseReady=true`（[摘要](evidence/ac11/candidate-perf-summary.json)） |

| 场景 | 样本／正确 | 基线 P95 | 候选 P95 | D8 相对 | 绝对线 |
|---|---|---|---|---|---|
| `SIMPLE_WARM` | 100／100 | 698 ms | 811 ms | +112 ms、+16.1%，未同时超 20% 与 50 ms | 首条正确结果 P95 ≤ 5 s、旅程 P95 ≤ 10 s：通过；单次最长 3.6 s < 15 s |
| `DENIAL_NO_QUERY_WARM` | 100／100 | 44 ms | 34 ms | −23.1% | P95 ≤ 500 ms、P99 ≤ 2 s：通过 |
| 配对合法对照 `QB-BIZ-01` | 100／100 | 818 ms | 728 ms | −11.0% | 合法查询全部正确成交 |

- 暖态 initialize（客户端 RTT）候选 P50 22／21 ms，P99 178／228 ms，最大 236 ms，无超过 30 秒样本，满足 P1-78 §5.1。
- 主机同时运行其他代理的栈。参考与候选采样窗内全部容器 CPU 合计 P50 分别为 296%、294%，P95 344%、421%；性能栈 Lucy 容器 CPU P50 147%、135%。两次负载可比，绝对数值带共租户噪声。
- 原始尝试按 P1-78 惯例放在 [mip-mxctbpdm-giw0k6](../../../mcp-inquiry-performance/evidence/mip-mxctbpdm-giw0k6/EVIDENCE_SHA256.txt) 与 [mip-mxcv6gmo-bmfi4h](../../../mcp-inquiry-performance/evidence/mip-mxcv6gmo-bmfi4h/EVIDENCE_SHA256.txt)，压缩正文不入库，摘要文件可核对。
- 该基线指纹绑定本隔离环境档，只作为 REQ-0161 AC11 的同键基线保存于本跑次证据目录，未写入 P1-78 公共 [`baselines/LATEST.json`](../../../mcp-inquiry-performance/baselines/README.md)。

## 合入与合并后复核

委托人 2026-12-07 确认合入后，候选以 `e4d726af`（`--no-ff`）合入本地 `lucy-v0.40`，未推送。主干独有的 3 个提交只涉及文档与 SQLite demo 冒烟，运行代码与候选一致。

| 项目 | 实测 |
|---|---|
| 类型检查 | 候选自 `d0f06065` 起有 4 处类型错误（Token 变更结果联合未收窄、测试替身只读字段），合入前主干无错。`e30db14f` 只改类型：`tokens.ts` 经 esbuild 转译的产物前后字节一致（`sha256:ed63e108…`），`npm --prefix webui run typecheck` 退出 0 |
| 定向回归 | 干净工作树 `e30db14f`：9 个测试文件、127 项通过（REQ-0161 首次授予、WAL Role 路由、两工具转发、WAL 联合写入与修订提交、Token WAL 端口、split WAL 写运行时、控制工具通道、Role 复制组件） |
| 镜像 | `project-lucy:req0161-e30db14f`，`sha256:c9fe08a8f18b8a21c97753ff73d382634a8ae1a405dbcffc301d001fc9a41694`，arm64，`/app/BUILD_REVISION` 与 `/api/health` 均为 `e30db14f`、`gitDirty=false` |
| Docker 冒烟 | 新 Compose `lucy-161-ms`、全新 lean 卷、2C／4Gi，Docker healthy、KTX 就绪。正式 `lucy_config` 两项 ops、`demo_config` 0 凭据；所有者签发后 MCP 200、仅两项配置工具、启用表预览得到计划且无 blocker；独立问数 Agent 无 ops 工具，订单数 1,000；吊销后 401（[冒烟](evidence/merged-smoke.jsonl)） |

## 缺口与发现

| 编号 | 类型 | 内容 |
|---|---|---|
| G1 | GAP | LCR-10「恢复 Schema 后回填启用表」只能空集成立。WebUI 增加 Schema 只写 `ktx.yaml`，当前没有扫描入口（`/api/connections/:id/ingest` 已改为静态目录重载），隔离 Schema 无已扫描表，启用表 PUT 返回 `TABLE_NOT_SCANNED`。可移除并恢复的 Schema 与需回填的启用表因此不能同时落在同一隔离目标；启用表的停用与复原已在 `dataforai.superstore_returns` 上单独取证 |
| F1 | FINDING | split＋WAL 平面只登记两项 Wave-1 写工具（`5c8e0cea`，`control-tool-channel.test.ts` 锁定），概念写在该拓扑恒返回 `ACCESS_CONTROL_WRITER_UNAVAILABLE`。围栏「待恢复期间不可用」可观察并通过；「恢复后概念写重新开放」在本拓扑不可观察，legacy 拓扑不经该围栏 |
| F2 | FINDING | 参考模板默认被「正式 Role」筛选隐藏，需切换「筛选角色范围」到参考模板才能看到复制入口 |
| F3 | FINDING | Gate A 见该跑次 F1–F3：确认按钮在行约束预览完成前可点（安全失败、可重试）、trace 夹具水位与 `TRACE_MAX_ROWS` 冲突、主机争用 |
| F4 | FINDING | 一次 Schema 添加在主机负载约 13 时返回 `CONNECTION_TEST_FAILED`，重试 200 |
| F5 | FINDING | `split-wal-write-runtime.test.ts` 的 Token 用例依赖当前目录向上可找到 `ktx.yaml`；在无该文件的干净工作树里稳定失败，合入前主干同样失败，提供 `KTX_PROJECT_ROOT` 后 9/9 通过。属测试隔离问题，未改 |

## 收尾

LCR-03／04／10 的写入已在用例内复原。A、B、W 三栈、性能栈与合并后冒烟栈执行不带 `-v` 的 `down`，卷保留供复核，隔离栈凭据随栈停止不可用。主 demo `compose-lucy-1` 未触碰。
