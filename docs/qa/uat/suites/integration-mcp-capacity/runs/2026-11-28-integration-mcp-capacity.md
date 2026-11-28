# UAT-SUITE-INTEGRATION-MCP-CAP · 2026-11-28

| 项 | 值 |
|---|---|
| Suite / 版本 | `UAT-SUITE-INTEGRATION-MCP-CAP` / v1.0-r4 |
| 判定 | **PASS WITH FINDINGS** |
| 环境 | 本机 Docker demo（`project-lucy-lucy-1`）；热补丁落地 REQ-0119 运行时代码（完整镜像重建因 Docker Hub `dockerfile:1.7` 拉取卡住未完成；容器内 `/app/webui/server/**` 已替换并 `docker restart` 验证） |
| gitSha（镜像元数据） | `9b88e354…`（容器启动标签）；实现源 Auth HEAD `38ad1c19`＋工作树 REQ-0119 改动 |
| WebUI | http://127.0.0.1:55176 |
| MCP Proxy | http://127.0.0.1:57881 |
| 脚本 | `scripts/uat/integration-mcp-capacity-run.mjs` |
| 证据日志 | `/private/tmp/lucy-req0119-uat-run3.log` |
| Task 0 冻结 | [2026-11-28-task0-freeze.md](2026-11-28-task0-freeze.md) |

## 用例结果

| ID | 结果 | 证据摘要 |
|---|---|---|
| UAT-IMC-R0 | **PASS** | health `borrowMax=12`、limits `8/16/32/48`、SC-06 caps `64MiB/400MiB`；interactive 小查询成交 |
| UAT-IMC-01 | **PASS** | OpenAPI enum；缺省 interactive；patch integration 持久化 |
| UAT-IMC-02 | **PASS** | I1／I2 均为 `workloadClass=integration`；未用 interactive 冒充 |
| UAT-IMC-03 | **PASS WITH FINDINGS** | 单元：`mcp-execution-capacity.test.ts` 多 Agent borrow 触顶 `scope=workload`；实机慢查询保活全量 borrowMax=12 臂未跑（无慢源夹具／短查询无法保活槽位）→ Finding F1 |
| UAT-IMC-04 | **PASS WITH FINDINGS** | 与 F1 同因；单元证明 borrow 满时 interactive 可 acquire；实机混压保活臂未跑 |
| UAT-IMC-05 | **PASS WITH FINDINGS** | health 暴露 caps；流式闸单测全绿；超大响应实机触顶未构造 → F2 |
| UAT-IMC-06 | **PASS** | Task 0 普查 disposition：`readUpstreamBody`→`readLimited`；`pipeResponse`／passthrough／skills→meter Transform；单测含 pipe 触顶 |
| UAT-IMC-07 | **PASS** | integration 连续 65 次 query 无 `question_budget_exhausted`；`budgetShadowRejected` 增至 5 |
| UAT-IMC-08 | **PARTIAL** | T2 混压＋OQ-A3 时延分母未跑满（依赖 F1 慢源／压力窗）→ F3 |
| UAT-IMC-09 | **N/A** | WebUI 枚举本轮不做；以 IMC-01 OpenAPI 为据 |
| UAT-IMC-10 | **PARTIAL** | T4 hold+5s 回落未跑（依赖停压窗）→ F4 |
| UAT-IMC-11 | **PASS WITH FINDINGS** | health 含 `rejectedByScope.workload`、`agentUsageTopN`、`misTagProxyTopN`、`budgetShadowRejected`、`upstreamBody`；指引已落盘；sentinel 全程 soak 未跑 → F5 |
| UAT-IMC-13 | **PASS** | integration initialize＋`tools/list` 含 `lucy_query`（10 tools） |

## Findings

| ID | 严重度 | 说明 | 处置 |
|---|---|---|---|
| F1 | 重要 | 实机多 Agent borrow 打满需慢查询保活；本跑次无慢源夹具 | **高压门禁** [`UAT-IMC-HP-01`](../cases.md)（全量 `borrowMax`＋轻／重混合）；单元已覆盖合同代数 |
| F2 | 重要 | 实机超 per-response 大包未构造 | **高压门禁** [`UAT-IMC-HP-02`](../cases.md)；单测可挂链不可替代 |
| F3 | 一般 | T2／OQ-A3 预注册时延分母未实测 | **高压门禁** [`UAT-IMC-HP-03`](../cases.md)（主档 10／加压 20／≥60s） |
| F4 | 一般 | T4 hold 回落未跑 | **高压门禁** [`UAT-IMC-HP-04`](../cases.md) |
| F5 | 一般 | sentinel soak 未跑 | **高压门禁** [`UAT-IMC-HP-05`](../cases.md)（IMC-12 并入） |

## 单测门禁（同日）

```text
npx vitest run server/__tests__/mcp-execution-capacity.test.ts \
  server/__tests__/upstream-body-limit.test.ts \
  server/__tests__/workload-class.test.ts
→ 24 passed
npx vitest run server/__tests__/admin-agents.test.ts -t "REQ-0119 workloadClass"
→ 1 passed
```

## 结论

脚本化必做臂＋单测使 SC-01／02／06／07／10（形状）／11（文档）／13 有实机或单测证据；SC-03／04／05／08／09／12 部分依赖压力／慢源／大包夹具 → **PASS WITH FINDINGS**。  
**≠ 功能合同收口；≠ 可上线。**
