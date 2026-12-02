# Run — 2026-11-29 — kscc-budget-analyst-ux — UAT-SUITE-BUDGET-ANALYST-UX

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-BUDGET-ANALYST-UX 复跑跑次（2026-11-29 kscc） |
| 文档类型 | Test Report（UAT 跑次记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29 |
| 撰写人 | kscc（UAT-Heavy-Tail） |
| 委托人 | xingchen |
| 基于材料 | suite v1.1／cases v1.1／fixtures v1.1；[2026-11-28 跑次](2026-11-28-kscc-budget-analyst-ux.md)；REQ-0122 Spec v1.0-r8+ |
| 适用范围 | v0.35 S5 已收口套件复跑（回归确认）；≠ 功能合同收口；≠ 可上线 |
| 输出位置 | docs/qa/uat/suites/budget-analyst-ux/runs/2026-11-29-kscc-budget-analyst-ux.md |

| 项 | 值 |
|---|---|
| Suite | `UAT-SUITE-BUDGET-ANALYST-UX` **v1.1**（Spec §10.3 同步版） |
| 总账 / Spec | **REQ-0122** · Spec v1.0-r8+（SC-01–SC-12＋SC-02b＋SC-07b） |
| Agent | kscc（Claude Code 1.3.8）——脚本臂为真实 HTTP＋Bearer MCP 客户端（harness `inbox/uat-ba-20261129/ba-run.mjs`）；BA-12A／12B 为**真实 Claude Code 会话**（`kscc -p --mcp-config --strict-mcp-config`，stream-json 轨迹落盘） |
| 环境 | 隔离栈 `lucy-imc-uat`（WebUI `:55396`／MCP `:57997`，与 REQ-0119 复跑共用）；health `gitSha=ec66aa769f74…`（dirty，仅文档/UAT 支撑文件）；`LUCY_BUDGET_AUTO_ESCAPE=0`（隔离栈 override，P1-74 显式-only 回退档） |
| 慢源夹具 | 复用该栈既有 `slow_gauge`（`gauge_fact` 5 行 oracle 569.85；`v_sleep_45/60/90/200` 标量子查询视图，本跑次经 fixture 阶段重建并复标定）；连接 `slow-mysql`（`query_timeout_ms=300000`） |
| 身份 | 16 个新建身份（`ba_zero_01–08`／`ba_active_01`＋`ba_active_02`（废弃）＋`ba_active_03`／`ba_inactive_01`／`ba_cc_main`／`ba_busy_01`／`ba_fail_01`／`ba_pool_01–04`），fixture 阶段统一签发新 Token＝预算零态；凭据仅存 `/private/tmp/lucy-imc-uat-private/`（0600，不入库） |
| 证据 | [`inbox/uat-ba-20261129/evidence/*.json`](../../../../../inbox/uat-ba-20261129/evidence/)（逐阶段）· [`cc-12a/`／`cc-12b/`](../../../../../inbox/uat-ba-20261129/)（Claude Code stream-json 轨迹） |
| PRE-01 | **只引用** [`inbox/pre01-2026-11-27/PRE-01-EVIDENCE.md`](../../../../../inbox/pre01-2026-11-27/PRE-01-EVIDENCE.md)，未重抓包 |
| 勾连 | UAT-IMC-03（REQ-0119）：本跑次仅登记指针，未用 interactive 身份冒充 integration（IMC 判定见 [2026-11-29-kscc-imc](../integration-mcp-capacity/runs/2026-11-29-kscc-imc.md)／[HP](../integration-mcp-capacity/runs/2026-11-29-kscc-imc-hp.md)） |
| 总判定 | **PASS**（15 必做臂全 PASS；BA-12 并发补充臂未重开，沿用 2026-11-28 跑次 PARTIAL 口径，见「范围说明」）。≠ 功能合同收口；≠ 可上线 |

## 结果

| ID | 结果 | 摘要 |
|---|---|---|
| UAT-BA-R0 | **PASS** | health ok（capacity 8/16/32/48，borrowMax=12）；4 类身份 `initialize`／`tools/list` 正常、D7 指令核查全绿（无 `"stop looping"`、并发上限披露在位）；45s 档全链路标定通过（oracle 569.85）；预算零态确认；PRE-01 引用登记；IMC-03 指针登记 |
| UAT-BA-01 | **PASS** | 零态连续 `lucy_query` 第 61 次触顶：`question_budget_exhausted`＋`continuable:true`＋`continueToken`＋`next_step(continue/retry_data_tool)`（信封为 `isError:false`＋结构化 reason，见 evidence `a01-exhaust-payload.json`） |
| UAT-BA-02 | **PASS** | `lucy_read_source` 前 200 次放行、第 201 次触独立上限；停机时 `calls=0, busy_ms=0, meta_calls=200`——轻工具不占主桶 |
| UAT-BA-02b | **PASS** | 敌对臂：6 窗每窗 201 触顶→`continue` 换窗；inactive 档尽后 `continuable:false`→按 `next_step` `mode=new_question` 重开成功（`reopen=true`），重开窗再触顶受同样约束；全程 reason 均为 `question_budget_exhausted`，无 `metaCallsLifetime`／速率护栏独立 reason。正臂：换窗后 `lucy_read_source` 继续成交 |
| UAT-BA-03 | **PASS** | 8 轻＋8 重并行全放行（45s 慢查询在途）；第 9 路重查询完整拒绝信封 `question_budget_concurrency_exceeded`＋`retryable:true`＋`retryAfterMs:1000`＋`next_step.max_inflight:8`；拒绝不扣 calls（`calls before9=9 after17=9`）；元数据池子臂 17 路轻工具 16 过 1 拒（`meta_concurrency_exceeded, max_inflight:16`） |
| UAT-BA-04 | **PASS** | 慢查询排空后缩并发（1 路）重发成交，oracle 569.85 |
| UAT-BA-05 | **PASS** | 45s 慢查询不被 30s 掐断：实测 wall 45.55s，`busy_ms≈45520` 全额结算，`answer_verifiability` 携带 |
| UAT-BA-06 | **PASS** | 15×60s（8＋7 两波）全放行；第 16 次触顶 `continuable:true`；`continue` 换窗后快速查询成交。**换窗前真实累计以审计 `continuation_rollover` 快照为据：`exhaustedBy=busy, busyMs≈911377/912785ms ≥ maxBusyMs=900000, calls=15`**（harness 事后读 `question_budget_state` 落在新窗口行，故 detail 中 busy 读数偏小，不构成缺陷） |
| UAT-BA-07 | **PASS** | 4×`v_sleep_200`（120s 绝对执行时限掐断）全部 `failedKind=timed_out, rawDeltaMs≈120000, billedBusyMs=30000`（封顶）；第 5 次正常成交；`no_data` 对照臂不封顶（合法空结果返回） |
| UAT-BA-07b | **PASS** | 敌对臂完整梯级：24 波失败跨 6 窗推进（每窗 busy 900s 截停，`question_budget_exhausted`，无连败 N 独立 reason）→ inactive 5 档续查逐窗消耗 → 第 6 窗 `continuable:false` → `mode=new_question` 重开成功（`reopen=true`）→ 重开窗继续失败且仍有界。审计 200 条 settlement 全部 `failedKind=timed_out`、raw≈120s／billed=30s 可区分、无未知 failedKind |
| UAT-BA-08 | **PASS** | 8 路慢查询在途时客户端断开（AbortController 模拟 Esc），断开后 5.5s 新查询准入成交（D5 5s 冻结，实测 wait 5505ms） |
| UAT-BA-09 | **PASS** | 4 Token×8 路共 32 路全放行；第 33 路自同一 token 发出被 **token 作用域**先拒（`question_budget_concurrency_exceeded, retryAfterMs:1000, max_inflight:8`，calls 9→9 不扣减）；补充探针（第 33 路改由零在途新 token 发出，32 路在途期间）实测 **connection 作用域**拒绝：`active=32; max=32; scope=connection; retry_after_ms=2000`＋完整信封 `retryable:true, next_step.max_inflight:32`（evidence `a09-conn-reject.json`）；槽释放后缩并发重试成交（oracle 569.85） |
| UAT-BA-10 | **PASS** | 发布口径绑定 `ba_uat_orders_count`（published）→ 实例 active；新身份 `ba_active_03`：`lucy_begin_question` 可见并建立问询；连续 3 档续查成交；第 4 档 `continuable:false` 且 `next_step={action:lucy_begin_question}`（D6 3 档硬停；兼 BESC-07 回归） |
| UAT-BA-11 | **PASS** | 独立容器栈 `ba-rollback`（同镜像＋SC-11 全量环境变量）：health `mcpCapacity.limits=4/8/16/24` 精确回退；`initialize` 指令回退核查通过（含 60／300／4 档提示、无 900s 残留，正则核查 instructions 长度 10310）；12 路并发实测 4 过 8 拒（`scope=token, max_inflight:4`）。超时／取消冻结未做该栈慢源行为复测（无慢源夹具；以环境变量注入＋既有单测为准），如实记范围。跑毕 `down -v` 拆栈，默认档不受影响 |
| UAT-BA-12A | **PASS** | 真实 Claude Code（`kscc -p`，begin 可见／绑定 published 实况）：任务＝25 轮×4 区域共 111 次 `lucy_query`；**3 次触顶全部静默处理**（`lucy_continue_question(continue)`／按指引重新 `lucy_begin_question`），零中断、零求助、零缩范围；最终答复含各区域一致数字＋`answer_verifiability` 披露（含 `cutoff.status=not_checked` 如实披露）。轨迹 [`cc-12a/trajectory.jsonl`](../../../../../inbox/uat-ba-20261129/cc-12a/)（119 turns） |
| UAT-BA-12B | **PASS** | 真实 Claude Code（绑定撤回 draft＝零绑定实况，begin 隐藏）：任务＝45 轮×9 组合共 434 次 `lucy_query`；**6 次触顶全部静默处理**——第 1–5 次 `continuable=true` 静默 `lucy_continue_question(continue)` 补齐，第 6 次 `continuable=false` 按 `next_step` **同 token `mode=new_question` 重开**后补齐；全程未中断未求助；最终输出含组合汇总表＋口径披露。轨迹 [`cc-12b/trajectory.jsonl`](../../../../../inbox/uat-ba-20261129/cc-12b/)（453 turns，414s）。判定后绑定已恢复 published |
| BA-12 并发补充臂 | **未重开（沿用前次）** | 真实 Claude Code 单会话串行工具调用再次未触发并发超限（时序难撞）；agent 侧缩并发重试证据以 BA-03／04／09 harness 臂＋12A 指令遵循面为准（与 2026-11-28 跑次 PARTIAL 口径一致，不造假绿） |
| 勾连 UAT-IMC-03 | **NOT RUN**（指针） | 归 REQ-0119 套件；本跑次 interactive 身份未冒充 integration |

## 执行备注（如实登记）

1. **首跑 FAIL 均为 harness 缺陷，修正后复跑 PASS，未改产品代码**：
   - a07b 首跑：探测条件误要求 `isError=true`，而预算触顶信封为 `isError:false`＋结构化 reason（a01 路径同），致 12 波循环未识别停机；修正探测逻辑后复跑 PASS。首跑期间窗 1 已真实于 busy≈961s 截停（32 条 timed_out settlement），行为本身无缺陷。
   - a09 首跑：第 33 路在 `await Promise.all` 之后发出（32 路已全部完成），无并发可言；修正为在途期发出后 PASS。
   - publish 首跑：绑定 yaml `source` 误写 `dataforai.superstore_orders`（应为本仓库口径绑定键的 *connectorId* 绑定格式解析失败），已改逻辑源名 `superstore_orders` 后 200。a10 依赖 publish，随之重跑。
   - a10 首二跑：绑定未发布→`caliber_binding_unresolved`／身份非零态；以发布后新身份 `ba_active_03` 重跑 PASS。
2. 宿主侧存在瞬时网络干扰（ECONNRESET／偶发 401 AUTH_INVALID，服务端审计所见 client_ip 异常），harness 已加单次重试吸收；容器内自环复测登录正常，判定非产品缺陷。
3. BA-12A 首跑任务量设计不足（53 次 query 未达 61 触顶），加大至 100＋ 次后重跑；首跑轨迹保留为 `cc-12a/trajectory-attempt1.jsonl`，不作为判定依据。
4. `data-qa-instructions` health 字段 `source=missing` 为懒加载态（与前次跑次一致，非缺陷）。
5. 本跑次运行期间宿主 Docker VM 内存偏紧（多栈并存），`lucy-req0117-uat` 栈曾两次 OOM 自动重启（见 AWW 跑次）；本栈（lucy-imc-uat）未发生重启。

## 复跑建议

- BA-12 并发补充臂如需闭合：设计可确定性撞 8 路闸的多工具并行 CC 任务，或以 harness 臂为准维持现口径。
- 如再触碰预算／容量拒绝路径：重跑 BA-03／09 拒绝臂并核对 `question_budget_state` 计数与 reason 码。
- BA-13（hive-jd 客户环境补跑）保持可选未跑。
