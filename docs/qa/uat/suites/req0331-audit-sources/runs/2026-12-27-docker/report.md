# REQ-0331 代理审计与 MCP 冒烟验收

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-27 |
| 验收 | Codex 独立复核 Claude Code 的实现，代码审查通过 |
| 判定 | **BLOCKED**。审计修复与局部对照通过，关联的真实 Agent 专项缺少可判定证据，另有一组连续三轮未返回业务数据。保留阻塞，未收口。 |
| 依据 | [用例](../../cases.md) · [夹具](../../fixtures.md) · [独立 CR](../../../../../../reviews/2026-12-27-req0331-cr.md) · [UAT-MIP](../../../mcp-inquiry-performance/suite.md) · [数据及候选摘要](results.json) |

## 版本与环境

- 主干 A 为 `3da0b0fcc69c52afbb03e3a228ca68fefe77d051`。B 为其上应用九个实施与测试文件的候选快照。工作树与验收快照按 SHA-256 校对。中间版本 review2 另列，末轮仅在生产投递模块修正异常文本和调度失败计数。运行器的 Git 摘要可能同为 `+dirty`，识别版本用 results.json 内各文件摘要及 prodDigest。
- 采用本机 Docker Compose、Node 22.23.5，复用 `project-lucy:req0207-eb00bfe3b` 的依赖和 KTX，生产源码与脚本经只读挂载。未重建发布镜像。独立 MCP 容器为 2 CPU / 4 GiB，使用临时授权、真实代理、回环 HTTP 模拟上游及 SQLite，MIP 专项另用独立 demo 栈、真实 KTX 和 MySQL。无 UI 变更。
- 按 main 归档快照运行 `npm run typecheck`、Vitest（每次单 worker，文件清单见结果）、服务端同步 I/O、术语、IA 及文档门禁。保留首轮 220/221、次轮 271/272 的失败和 [PR #190 原因调查](../../../../../../backlog/entries/REQ-0331-audit-sources.md)。本轮未改 CI、未重跑远端任务。

## 用例结果

| 编号 | 结果 | 实测 |
|---|---|---|
| AS-01 | PASS | 每轮发 16 个 HTTP 请求，15 个合法 RPC 各有一条来源明细，越权调用未转发，随后成功。成功断言另核对工具名、来源六字段、用户及上游次数。 |
| AS-02 | PASS | 用 Promise 阻止取得来源序号，先看到 pending，等待 320 ms 后明细仍空，释放才完成。等待总预算 1300 ms。超时给出预期数、实写数、物理数与状态。清理先等主写入排空再停来源工作，关库换库后无迟到污染。 |
| AS-03 | PASS | 工具错误下分别核对 2、1、0 个来源。目录零来源为 completed，注入解析异常仍可获得成功 RPC，状态为 failed，错误码 source_parse_failed，无明细或载荷。 |
| AS-04 | PASS | 第二条写入失败时明细整体回滚，重开恢复。另在容器阻断来源写入，主行 ok、序号 3，状态 pending。无新请求重启后明细序号 4，再次重启仍只有该条，后两次上游命中均为 0。相同故障在主干的恢复观察窗 6 秒内仍无来源。 |
| AS-05 | PASS | 主干创建含两条主行的库，候选迁移并重开，再回退主干，原主行和来源逐字段不变。65 条 failed 与 16 条 pending 跨批次恢复，81 个不同主键对应 81 条准确来源，重复操作未改写。EXPLAIN 命中两个局部索引。另验 256 条与 128 KiB 限制、熔断、as-of 普通和流式路径。 |
| AS-06 | BLOCKED | 本地对照与纯 MCP 数据见下，真实宿主结果单列。 |

### MCP 计时

首组未隔离负载的主干／初版候选冷请求为 184.55／336.85 ms，保留观察，不用于单变量判定。停止候选 MIP 栈后执行 A1 B1 B2 A2，随后按 B3 A3 A4 B4 B5 A5 A6 B6 反序复测，后一组存在并行宿主负载。每轮启动一个新进程，计时从发出工具请求至完整解析 JSON，冷请求不含容器拉起。各 6 次冷请求、60 次暖请求、6 次拒绝、6 次恢复和 18 次三路并发请求。均以单次请求为样本，单位 ms。

| 记录 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 冷请求中位数 | 119.64 ms | 125.72 ms |
| MCP 计时 | 暖请求中位数 | 19.24 ms | 17.93 ms |
| MCP 计时 | 暖请求 P95 | 117.67 ms | 37.47 ms |
| MCP 计时 | 拒绝中位数 | 10.57 ms | 12.22 ms |
| MCP 计时 | 合法恢复中位数 | 19.91 ms | 19.66 ms |
| MCP 计时 | 三路并发中位数 | 37.49 ms | 38.06 ms |

B1、B2 冷请求分别为 211.96、192 ms。B3–B6 在 109.64–130.25 ms，A3–A6 在 104.19–119.87 ms。A5 暖请求波动明显，未剔除。未复现稳定的同方向大幅变化，小样本不作为性能优化或等价性证明。

### 共享链路专项

运行 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite`，包含合法销售额和未知连接拒绝 R0。真实宿主独立使用仓内 formalHost、runAgentPerformanceJourneys、PR 场景选择器、标准问题集与回答校验器，首轮须有真实工具结果。Claude Code 2.1.346，模型 DeepSeek-Flash。两栈使用同一配置档、独立地址、同角色独立测试身份。正式发布、全规模和已接受相对性能基线不在本次验收内。

| 纯 MCP 跑次 | 绝对预算 | 正确尝试 | 稳定性哨兵 | 原始结论 |
|---|---|---|---|---|
| 主干 mip-my5j2e95-amadsm | 17/17 | 340/340 | PASS，16 次采样 | SEED_ONLY |
| 返修中间版 mip-my5jjqlf-aaduov | 17/17 | 340/340 | PASS，14 次采样 | SEED_ONLY |
| 最终版 mip-my5k6utc-3en7k7 | 17/17 | 340/340 | PASS，10 次采样 | SEED_ONLY |

纯 MCP 的每组有 20 次样本，含拒绝和对应合法对照。最终版从 R0 准备到跑次结束，专用库有 2256 条主审计记录，441 条明细，全部 completed，逐主键期望、实写与物理计数不符为 0。工具调用量与题目尝试数不同。未登记已接受的相对基线，未做正式性能放行。

### Agent 与异常复核

主干与最终候选各 5 组，每组 3 次，共各 15 次会话、33 轮。两边均为 SIMPLE_WARM 3/3 通过，FOLLOW_WARM、FOLLOW_REGION_WARM、FOLLOW_JOIN_WARM、JOIN_WARM 各 3 次缺少判定依据。两版均为 **BLOCKED**，无供应商重试和重跑。主干运行 mip-req0331-1798357865410，候选运行 mip-req0331-1798357616241。主干窗口查询审计分别为成功 80、拒绝 14、错误 120。主干宿主记录了 215 次查询工具调用意图，库内有 214 次查询，未做逐 RPC ID 对账，不能由此判定主干丢审计。候选两端计数均为 200。两边的模型选参、重试及回答不完全相同，不据此归因回退。

- 同一套题的简单项可校验 1000 单及销售额。三类同会话追问和多表关联共 12 次均返回 `oracle_unverified`。读取本次专用宿主目录核对同会话证据，单独记录会话时间、查询次数与若干数值，未保存原始回答。数值出现不能证明口径、公式或关联路径。没有把抽查改判为机器通过。
- [正式宿主入口](../../../../../../../scripts/e2e/run-mcp-inquiry-performance-formal.mjs#L175) 调用 [逐轮判定](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance-chain-executor.mjs#L407)。使用 [原题库](../../../../../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml#L337) 独立复核，FOLLOW-01/02 需要跨轮指标、窗口或公式证据，FOLLOW-03 只有布尔约束，JOIN-01 只有独立 SQL 引用。四题即使提供包含已知业务数值的文本仍返回 unknown。纯 MCP 已有 [结构化结果比较](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance-demo-oracle.mjs#L104)，不能直接证明 Agent 回答正确。
- 候选 Agent 窗口 420 行主记录，104 条来源明细，完成计数一致。查询工具共 61 次成功、14 次拒绝、125 次错误。工具执行结果与审计完成是两个独立维度。
- 候选 FOLLOW_JOIN_WARM 第 2 个会话三轮均明确未得到数据。07:54:56–07:55:34 UTC 同一隔离栈的查询出现 1 次缺表前缀拒绝和 9 次 upstream_error，10 条审计均完成。保留这一真实未答样本，不归入单纯的判题缺口。

**同参数回放。** 在两栈分别使用 demo_readonly，初始化后调用 data_query_run。七组请求的 HTTP 均为 200，逐一检查工具层错误。主干、候选同样拒绝或报错的五组为无前缀 SUM(Sales)、SUM(superstore_orders.Sales) 带或不带 sourceName、在 returns 与 people 上各使用一次 COUNT(*) 和 sourceName。仅将带来源名的 Sales 改为 [夹具声明的 sales](../../../../../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml#L90)，或使用 [total_sales](../../../../../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml#L15)，两版均返回 1459476.0953。此结果解释了未答会话中一类可复现的错误，未归因所有上游错误，不能替代真实宿主的跨轮判定。

### 独立复验

核心 18 文件 273 项，扩展 33 文件 380 项，均通过。十个独立 Vitest 进程各筛选六项冒烟用例，60/60 通过。每轮其余 30 项按筛选条件跳过，已在核心回归中运行。 重点用例位于 `mcp-proxy-smoke.test.ts` 和 `req0331-audit-source-delivery.test.ts`。重启复验使用同卷的三次一次性容器。首次创建拒绝来源 INSERT 的触发器并只请求一次，观察主行、状态及明细后结束进程。第二次删除触发器后仅启动代理，第三次保持同样数据库复开。迁移对照使用另一测试库。局部对照和触发器驱动程序只在临时验收目录执行，机器证据不含凭据和原始问答。

### 收口条件

**S4.1，BLOCKED。** 代码审查的两轮问题已修复，AS-01–05 和 AS-06 的局部对照均通过。MIP 真实宿主分支缺完整真值，实际未答样本仍需复验。建议由专项维护者补齐可验证的同会话查询与答案对照，再按同题、同身份、同宿主复测并核实异常请求的恢复。代理修复不扩展到判定器、模型指导或查询适配。未改 REQ-0304，未进行发布验收。
