# REQ-0173 W1a 跑次（套件 v1.1：RWD-09／10／12／13）＋ KScc 真实客户端补充

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0173 W1a 跑次（套件 v1.1：RWD-09／10／12／13）＋ KScc 真实客户端补充 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude |
| 委托人 | xingchen |
| 基于材料 | [cases.md](../../cases.md)「v1.1 增量（W1a，SC-09 至 SC-13）」；[REQ-0173 Plan](../../../../../../plans/lucy-20261202-runtime-work-deduplication-plan.md)；候选 `4d98f4c1` |
| 适用范围 | W1a 批次功能子结论与测试台登记；不作 UAT PASS、功能合同收口或可上线主张 |
| 输出位置 | docs/qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md |

## 结论

**批次 FAIL。** RWD-10 `target-10k` 冷启动 5 分钟稳态 `readyz` 有 7／60 次超时（硬门）；篡改与子目录分支因 MCP 代理熔断 `BLOCKED`；`UAT-MIP-06`／`07` `NOT RUN`。按 cases.md「判定」，缺 MIP 正式证据时批次不得写 `PASS` 或 `PASS WITH GAP`。≠ 功能合同收口；≠ UAT PASS；≠ 可上线。

| 用例／分项 | 判定 | 要点 |
|---|---|---|
| RWD-R0 `target-3m` | PASS | `check` 全项达标（[r0-check-3m-wal.out](evidence/r0/r0-check-3m-wal.out)） |
| RWD-R0 `target-10k` | 主硬门达标；追踪行旁证未达（本跑次豁免，其后 check 改 WARN） | 启用表／宽 Role／资源全达标；追踪行 500,000（[r0-check-10k.out](evidence/r0/r0-check-10k.out):37）。见「追踪行豁免」 |
| RWD-D0 | PASS | 前台三页可用，保存 MCP 工具回执 committed，纯 MCP 授权／拒绝符合预期 |
| RWD-09 组件 | PASS | 3 文件 14／14（首跑 2 失败为工作树缺被忽略的 `ktx.yaml`，补齐后通过，见 RWD-FUP-09）；`test:equivalence` 76／76 |
| RWD-09 Docker 臂 | PASS | 见下文 |
| RWD-09 写路径 | BLOCKED | RWD-FUP-03（委托人 2026-12-09 移出 W1a） |
| RWD-10 组件 | PASS | 4 文件 37／37 |
| RWD-10 `target-3m` 冷启硬门 | PASS | 一次就绪、零替换、60／60 `readyz` |
| RWD-10 `target-10k` 冷启硬门 | **FAIL** | 一次就绪、零替换通过；稳态 `readyz` 7／60 超时 |
| RWD-10 RSS 门槛 | BLOCKED | X0 未校准；实测 3m 346.4 MiB、10k 453.2 MiB，均低于提案 520／560 MiB |
| RWD-10 篡改／子目录 | BLOCKED | MCP 代理熔断，无法取纯 MCP 业务结果（RWD-FUP-05） |
| RWD-11 | BLOCKED | RWD-FUP-04 |
| RWD-12 组件 | PASS | 2 文件 17／17；改动面 diff 与 cases 一致 |
| RWD-12 Docker 臂 | PASS | 22 条执行计划全部索引／主键访问；前台各页可用 |
| RWD-13 组件 | PASS | 11／11 |
| RWD-13 Docker 臂 | PASS | 成功组 10／10 逐字节一致；取消组首次即得有效样本 |
| `UAT-MIP-06`／`07` | NOT RUN | 正式 runner 只接 claude-code 适配器且需 50 身份与已接受基线；KScc 补充不代替 |

## 环境

| 项 | 值 |
|---|---|
| 候选 | `lucy-v0.41@4d98f4c1`；镜像 `project-lucy:w1a-4d98f4c1`，ID `sha256:92806a4eb5f4…` |
| 主跑次栈 | `lucy-w1a-scale`（WebUI `:55496`，MCP `:57996/mcp`），WAL 可写分进程，`2C/4Gi`；先 3m 后升 10k。MCP 熔断后已停栈，卷保留作证据 |
| KScc 栈 | `lucy-w1a-3m2`（WebUI `:55497`，MCP `:57997/mcp`），新卷，单进程造 `target-3m` 后切 WAL 分进程，`2C/4Gi` |
| 浏览器 | 本机 Chrome 有头，1920×1080，Playwright `channel: "chrome"` |
| 凭据 | 只存仓库外 `~/.lucy-uat/w1a/`（目录 0700、文件 0600）；跑次与证据均已扫描，无明文 |

## RWD-09 Docker 臂（`target-3m`）

- 前台三页各 3 次：主要内容可用 796–1340 ms（[rwd09-browser.json](evidence/rwd09/rwd09-browser.json)）。`ui-usage/page-view` 503 为分进程栅栏既定拒绝（`webui/server/index.ts:1100-1140`@`4d98f4c1`），不影响页面。
- 角色页加只读工具 `lucy_query` 并保存：预览 1324 ms，动作到结果 3966 ms（PATCH 3909 ms）；回执 committed、persisted、`runtimeAck=true`、`policyRev=8`。保存后角色页显示「允许的 MCP 工具 4」，绑定 Agent「查看权限」为「共 4 个已授予工具」，令牌页 50 行照常（[截图](evidence/rwd09/rwd09-role-saved.png)、[Agent 权限](evidence/rwd09/rwd09-agent-permissions-after.png)）。
- 纯 MCP：持该角色身份 `lucy_query` 成功 3260 ms；无权身份 `tool_forbidden` 68 ms（[d0-mcp-after.out](evidence/rwd09/d0-mcp-after.out)，保存前两者均拒绝，见 [d0-mcp-before.out](evidence/rwd09/d0-mcp-before.out)）。

## RWD-10 冷启动

| 档 | 就绪 | 控制面就绪 `afterMs` | 一次就绪 | 零替换 | 稳态 `readyz` | 峰值 RSS（外部采样） |
|---|---|---|---|---|---|---|
| `target-3m` | 9348 ms | 5034 | 是 | 是 | 60／60 | 346.4 MiB |
| `target-10k` | 75814 ms | 44406 | 是 | 是 | **53／60**（t=131–236 s 7 次 2 s 超时） | 453.2 MiB |

- 证据：[3m 摘要](evidence/rwd10/rwd10-target-3m-summary.json)、[10k 摘要](evidence/rwd10/rwd10-target-10k-summary.json)、事件与 1 秒采样同目录。
- 判定修正：3m 臂首版脚本把重启前排空的 `child_exit`（reason `drain`）计入本次，误判非一次就绪；改为只判 T0 之后事件，T0 之前事件单列 `preStartEvents`，重判三项硬门通过。原始首版输出未入证据。
- 10k 冷启后容器日志有一次 `commitEffectivePolicy` 编译 2142 ms、事件循环 P99 1916 ms（[container.log](evidence/fup-mcp-activation/container.log):423）。它与稳态窗超时的逐条对时未做，只作线索（RWD-FUP-06）。

## RWD-12 治理读 SQL

- 组件：17／17；`git diff 0c642a36^ 4d98f4c1` 只落在三文件（[rwd12-gitdiff.out](evidence/component/rwd12-gitdiff.out)）。
- 一致快照：容器内 `db.backup` 在线备份审计库与访问库，`asOf=2026-12-09T12:28:32.169Z`（[rwd12-snapshot.out](evidence/rwd12/rwd12-snapshot.out)）。
- 执行计划：快照上 22 条生产语句，565 用户、1691 令牌对，`access_log` 1,000,513 行；全部索引查找或主键访问，无 `ROW_NUMBER()`，三档窗口绑定逐档等于窗口起止（`windowBindsOk`），`allOk=true`（[rwd12-explain.json](evidence/rwd12/rwd12-explain.json)）。
- 前台：令牌页 869 ms；Agent 列表 809 ms；区间切换 7d／14d／30d 150／157／76 ms；Agent 详情 805 ms（[rwd12-browser.json](evidence/rwd12/rwd12-browser.json)）。前台实际请求为 `GET /api/admin/agents?range=…&page=1`，与 cases.md 写的 `/api/admin/agents/statistics?range=…` 不同（RWD-FUP-09）。

## RWD-13 单飞

代理重启冷态后 10 个并发 `lucy_catalog` 全部成功、逐字节一致，88–89 ms；串行冷单次 26 ms；取消组首次（延时 20 ms）即得有效样本，被断开请求审计为 `client_disconnected`，其余 9 个成功且一致（[rwd13-w1a3m.run.out](evidence/rwd13/rwd13-w1a3m.run.out)）。

## 追踪行豁免

`scale-baseline.md` §1.3 要求 T3M 追踪行 ≥ 550,000，而运行期保留上限 `TRACE_MAX_ROWS = 500_000`（`webui/server/trace/evidence.ts:139`，`:1064` 生效）。造数补到 550,000 后（[r0-trace-topup-10k.out](evidence/r0/r0-trace-topup-10k.out)），运行期保留又裁回 500,000，下限在运行栈上不可持续。委托人 2026-12-09 裁定本跑次豁免该项，10k 档以 RWD-10 硬门判定。同日晚起 check 将本项改为 WARN 旁证（见「口径修订追记」）；FUP-09 中「追踪行 vs TRACE_MAX_ROWS」文档冲突项关闭。

## KScc 真实客户端补充（非正式 MIP）

委托人 2026-12-09 指定以本机 KScc（`kscc` 1.3.8，Claude Code 调用方式，默认模型 `glm-5.3-flash`）配 Lucy 临时令牌，单路／10 路／20 路，同窗前台三页计时。调用经仓库适配器 `scripts/e2e/adapters/kscc.mjs`（`--strict-mcp-config`，只连本次 `lucy` 服务）。此为补充证据，不代替 `UAT-MIP-06`／`07`。

**身份。** 4 个业务角色（`lucy_catalog`、`lucy_read_source`、`lucy_query`、`connection_list`，只授 `demo-mysql` `dataforai.superstore_orders`）＋ 1 个对照角色（无 `lucy_query`）；20 个 Agent 轮转绑定，加 1 个对照 Agent。21 次 Agent 提交 0 失败，单次最长 7229 ms，全程 164 s（[kscc-setup.json](evidence/kscc/kscc-setup.json)）。令牌有效期取最短预设 30d（`1d` 被拒 `EXPIRES_IN_INVALID`，`webui/server/admin/token-expiry-policy.ts:6`）；跑完已逐一吊销（21／21），吊销后 MCP 返回 401。

**题目与正确答案。** 「按区域统计 superstore_orders 订单数」。直连 `lucy_query` 5187 ms，得 Central South 232、East 371、Northeast 213、Southwest 184（[kscc-oracle.json](evidence/kscc/kscc-oracle.json)）。答案含全部四个数即判正确。

| 车道 | 正确 | 端到端 p50／p95／max | 备注 |
|---|---|---|---|
| 单路 | 1／1 | 34.5 s | 5 次 `lucy_query`，前 4 次为模型自身用法错误，按错误提示自纠 |
| 对照 | — | 17.8 s | `tools/list` 不含 `lucy_query`；模型如实拒答、未编数 |
| 10 路 | 9／10 | 54.5／112.3／112.3 s | `uat_ks_03` 客户端 MCP 未连上（只调用 `WaitForMcpServers`），如实拒答 |
| 20 路 | 20／20 | 65.2／81.3／83.1 s | 无控制面替换 |

端到端耗时含模型推理与自纠，不等于 Lucy 服务端延时。模型用法错误分布（三车道合计）：`explicit_table_required` 37、segment 写法 24、列名歧义 11、度量未引用来源 9、`row_count(source)` 修复提示 4。

**同窗前台三页（[idle](evidence/kscc/webui-pages-idle.json)／[c10](evidence/kscc/webui-pages-c10.json)／[c20](evidence/kscc/webui-pages-c20.json)）。**

| 负载 | Agent 列表可用 | 角色列表可用 | 令牌列表可用 | 非 200 |
|---|---|---|---|---|
| 空载 | 11575（首轮，API 8611）／856／820 ms | 1951／813／872 ms | 824／876／1337 ms | 无 |
| 10 路 | 6822／**60 s 未出现**／7457 ms | 8051／7344／833 ms | 8111／1356／830 ms | `/api/admin/tokens`、`/api/admin/agents` 429 |
| 20 路 | 11500／10555／3959 ms | 952／2818／822 ms | 6186／5615／4935 ms | 无 |

**10 路窗内控制面被替换**（[supervisor 事件](evidence/kscc/kscc-supervisor-events.ndjson)）：13:21:55 控制面进程树 RSS 586.1 MiB 越过 576 MiB，准入暂停；13:21:57 达 655.4 MiB 越过 640 MiB，替换控制面；13:22:18 新代次就绪。暂停期间分进程治理读（`/api/admin/(roles|agents)`、`/api/admin/tokens` 等，`webui/server/index.ts:1035-1041`@`4d98f4c1`）直接返回 429 `WORKLOAD_CAPACITY_BUSY`（`:1114-1121`）。Agent 列表第 2 轮在 13:21:56 打开，控制面 13:22:18 恢复后页面仍未在 60 s 内出现表格。10 路的 429 响应正文未留存（采集在 20 路前补上，20 路未再出现 429），归因依据为时序与代码路径。

**其他观察。**
- 问数预算存储不可用：审计记 `question_budget_unavailable` 1 次（20 路 `uat_ks_19` `lucy_read_source`，13:24:34），代理返回 503 `audit_unavailable`（`webui/server/proxy/mcp-proxy.ts:7127-7140`@`4d98f4c1`）。10 路 `uat_ks_07` 客户端另见 2 次同类错误，审计未见对应记录。
- `initialize` 动态指引超时回落基础指引 12 次（审计 `instructions_basic:deadline`）。
- 列名歧义错误正文列出 `superstore_people`，而这些 Agent 的角色只授权 `superstore_orders`（KTX 上游错误透传，`upstream_error`）。不属 REQ-0173，委托人 2026-12-09 定入需求台待评估：[REQ-0233](../../../../../../backlog/entries/REQ-0233-upstream-error-unauthorized-source-name-disclosure.md)。

## 后续项（RWD-FUP-05 起，已同步写入 REQ-0173 Plan；不新增 REQ）

| 编号 | 内容 | 证据 |
|---|---|---|
| RWD-FUP-05 | MCP 代理冷激活在依赖漂移后永久不可用：`seed-target-10k` 带外改写目录后，WAL 9 个策略修订仍带 3m 时期的 `source_map_version 371889f0…`，运行态已是 `673a42d4…`；冷重启时代理激活 4 次 `cold_policy_preparation_unverified`（`webui/server/runtime/start-split-test-plane.ts:467`@`4d98f4c1`），5 次失败后熔断，`policy-runtime` 仍报 `healthy:true`。有意重启也计入熔断窗。纯 MCP 无逃生，违反「主路径可用性优先」；属 REQ-0171 范围，本跑次只登记 | [fup-mcp-activation/](evidence/fup-mcp-activation/) |
| RWD-FUP-06 | 10k 冷启后控制面编译阻塞：`commitEffectivePolicy` 2142 ms、事件循环 P99 1916 ms，稳态 `readyz` 7／60 超时；5k 宽角色提交 53,948 ms、`runtimeAck=false` | [wide5k-wal-setup.json](evidence/fup-mcp-activation/wide5k-wal-setup.json)、RWD-10 10k 摘要 |
| RWD-FUP-07 | `target-3m` 下 10 路真实 MCP 与前台三页同窗触发控制面 RSS 替换；准入暂停期间治理读 429，前台 Agent 页在控制面恢复后 60 s 内未自恢复。**根因已定位（同日进程级采样，未改运行代码）：** 诊断采集器短命子进程（~99 MiB）＋`ktx admin runtime status`（~110 MiB）瞬时叠加，监督器单次采样即替换（与 REQ-0171 §5 连续 2 次合同不符）。方案与验收门已回写 Spec／套件／Plan。**开发落地与初步实测（2026-12-10，委托人已授权开发；候选镜像 `project-lucy:fup07-dev`，基线 `5bf39e87`＋未提交改动；未提交；阶段／状态未变）：** D＋A＝监督器连续 2 次采样才替换、启动 90 s 宽限内只暂停、事件含 `procBreakdown`≤16，Go 单测通过（含单次尖峰不替换、宽限、明细上限）；E＝诊断采集与 ktx 刷新单槽互斥，槽位忙跳过且保留上次快照，去掉延迟期满强制并行 fork；C＝429 `WORKLOAD_CAPACITY_BUSY` 约 30 s 自动重试（2→3→5 s 后每 5 s），两处 15 s 行程计时对该码重置，Token 页接入同一重试，三页「服务忙碌，正在自动重试…」。**`target-3m`／2C／4Gi 复用卷实测：** KScc 10 路×2＋20 路同窗各配前台三页 3 轮，共 318 个 1 s 采样，进程树峰值 533.6 MiB（supervisor 峰值 548.9 MiB），≥576 MiB 为 0，进程数最多 3，无新的 `budget_admission_pause`／`budget_rss_replace`，代数不变；KScc 全部完成且答案正确，三页无 429。**确定性暂停注入（真实 Chrome 1920×1080）：** 暂停 20 s，三页均显示忙碌提示、429 间隔 2／3／5／5 s，放行后 1.3–2.3 s 自愈、无手动点击；暂停 38 s 超窗，约 33 s 内重试 8 次后回到「任务较多，请稍后重试。」＋「重试」，放行后需手动重试（与裁定 A 一致）。**限制：** 此前两轮 10 路亦未复现暂停（概率触发），本轮零触发只是旁证；未跑 supervisor 真实触发暂停／替换的端到端路径、未跑 target-10k；注入的是 supervisor 暂停标记，非真实 RSS 越线。证据：`inbox/uat-w1a-v11/` 下 `fup07-procs-f7.tsv`、`fup07-events-f7.ndjson`、`kscc-f7c10.json`／`kscc-f7c10b.json`／`kscc-f7c20.json`、`fup07-inject-h20.json`／`fup07-inject-h38.json` 与截图（临时目录，可随时删除；跑次报告正式化前须另存入测试台）。 | KScc 一节；REQ-0171 §5 现状缺口；Plan FUP-07 |
| RWD-FUP-08 | 并发下问数预算存储不可用（503 `audit_unavailable`）与 `initialize` 指引超时回落 | KScc「其他观察」 |
| RWD-FUP-09 | 验证工具与文档：`check-uat-scale-baseline` 读旧 `access.yaml`、不读 WAL 权威；cases.md RWD-12 请求名与前台不符；RWD-09 组件测试依赖被忽略的 `ktx.yaml`（追踪行 vs `TRACE_MAX_ROWS`：check 已改 WARN） | [rwd09-comp.out](evidence/component/rwd09-comp.out) |
| RWD-FUP-10 | WAL 栈 Agent 配置时间线读审计 `config_change_log`，WAL 提交不写该表（快照中仅 1 行）；用户可见影响未验证 | [rwd12-explain.json](evidence/rwd12/rwd12-explain.json) |

## 未做与边界

- `UAT-MIP-06`／`07` 未跑；KScc 补充不满足其 50 身份、已接受基线与公平性判据。
- 10k 档按委托人决定照实记录、不重跑；篡改脚本 [rwd10-tamper.mjs](evidence/scripts/rwd10-tamper.mjs) 已写未执行。
- 跑次脚本原样留存于 [evidence/scripts/](evidence/scripts/)，其相对导入路径按 `inbox/uat-w1a-v11/` 编写，复跑需调整。
- 未改任何运行代码。

## 口径修订追记（委托人 2026-12-09 晚）

以后验收合同改为：**前台配置面扛「大 Agent × 大表数」**，不以仓表事实行数／追踪行为成败主因。已回写 [suite.md](../../suite.md)、[cases.md](../../cases.md)、[scale-baseline](../../../../scale-baseline.md)；`check-uat-scale-baseline` 对 T3M 追踪行改为 WARN。

**对照新合同重读本跑次（不重跑、不改原始证据）：**

| 主张 | 新合同下 |
|---|---|
| 3m 下 Agent／角色／令牌配置页读路径 | 仍可主张通过（RWD-09／12） |
| 多 Agent 同窗＋前台配置页 | **FAIL**（KScc 10 路 → FUP-07）；现为配置面子结论必做缺口 |
| 万表（启用表）冷启稳态 | **FAIL**（RWD-10 10k 硬门）；仍属「大表数」主轴 |
| 仅因追踪行／业务行量 | **不得**单独记 FAIL（本跑次原豁免与新合同一致） |
| 整批 W1a／测试台 | 仍 **FAIL**（FUP-07＋10k 硬门＋MIP 未跑）；≠ PASS |
