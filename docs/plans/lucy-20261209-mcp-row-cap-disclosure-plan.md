# MCP 行数围栏披露与分批取数指引 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.4** |
| 日期 / 功能编号 | 2026-12-09／**REQ-0221**（P1，不入既有核心分母） |
| 状态 | S5｜v0.4；功能合同已收口（2026-12-10，scoped：核心套件）。测试台核心 PASS WITH FINDINGS（[2026-12-10-v041-s5-core](../qa/uat/suites/mcp-row-cap-disclosure/runs/2026-12-10-v041-s5-core/report.md)）；FUP NOT RUN（挂 `v0.45.0`）。≠ 可上线 |
| 授权边界 | 委托人 2026-12-09 明示授权开发（KSCC 实施，Cursor 拆解／评审／验收）；终稿确权已具备。仅限本 Plan 任务；未列入的改动须另行授权 |
| 验收 | Spec `SC-01`–`SC-10` |
| 关联 | [Spec](../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [需求正文](../backlog/entries/REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md) · [UAT 核心](../qa/uat/suites/mcp-row-cap-disclosure/suite.md) · [UAT FUP](../qa/uat/suites/mcp-row-cap-disclosure-fup/suite.md) · [REQ-0192](../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [answer-verifiability Spec](../specs/lucy-20261107-answer-verifiability-spec.md) · [Spec 09](../../webui/docs/09-lucy-r1-mcp-tool-contract.md) |

## 目标

在不改变任何行数上限与分档、不新增服务端分页协议、不放松 REQ-0119 字节背压的前提下，让 `lucy_query` 的成功行结果在已有 `answer_verifiability` 块内披露行数围栏的作用结果，并让 Agent 知道如何按分区或按单列主键游标分批取完大结果。

## 开工前置

1. 终稿确权，并取得委托人对 `REQ-0221` 的**独立开发授权**；Spec／Plan／常青池阶段同步推进至 `S3`。
2. 开工前复核：`answer-verifiability.ts` 的块类型、三载体投影与失败路径；`mcp-proxy.ts` 与 `query-limit-policy.ts` 中生效上限与 `_meta.lucy.guardrails`、`_meta.lucy.result` 的写入点；`rowCap` 与其同源。
3. 复核 REQ-0183 的明细颗粒度读取接口，确认响应后处理处可取得「已发布颗粒度的列数与列名」及该列对调用身份的可见性与可过滤性。
4. REQ-0119 字节背压在富化前按上游原始 body 计量（已核对 `upstream-body-limit.ts`）；开工前冻结 SC-07 临界夹具的上游 body 阈值构造，以及逻辑字段与 wire 增量的测量点。
5. 复核 `staticCoreRuleLines` 与 `data-qa-instructions.md` 的关系，确认两处事实源与完整／基础／回退三路指引。
6. 夹具：沿用 `REQ-0217` 补充范围中的四分区数据夹具（500／1000／5000／20000 行，`id` 唯一）；另需复合键来源、无主键来源与宽行临界夹具。夹具未入库前，在隔离本机 Docker 自建，不触碰 demo 数据卷。
7. 测试台挂载：`UAT-SUITE-MCP-ROW-CAP-DISCLOSURE` 已登记；`docs/governance/e2e-ledger.md` 已登记勾连。

## 开工前冻结记录（2026-12-09，Cursor 据 KSCC 只读复核报告冻结，委托人未另行裁定的项均可撤回）

| 项 | 冻结结论 | 依据 |
|---|---|---|
| `batchHint` 键资格 | `grainOrigin === "manifest_pk"` 且单列才给游标；overlay／manifest 治理 `grain` 即使单列也不给（`batchHintUnavailable="key_not_declared_primary"`）。宁缺勿错（漏行风险不对称） | `proxy/detail-grain.ts:138-146`：`manifest_pk` 仅在 overlay 与 manifest 均无 grain 声明时出现 |
| OQ-6 行数推断 | `returnedRows` 用独立严格提取（只认 `rows` 数组，不用 `totalRows`）；不改 `inspectRowsAndColumns`；D2 优先。D2 所称「与 `_meta.lucy.result` 同源」指同一响应、不同提取规则，实施时在 answer-verifiability Spec 增补里写明 | `mcp-proxy.ts:1191-1218` 以 `totalRows` 回落 |
| 上游截断标志 | 复用 `withLucyResultMeta` 的 `effectiveTruncated`／`findBooleanFlag`，不新造第三处口径 | `mcp-proxy.ts:4430-4440` |
| `requestedLimit` 缺省 | 缺省时为 `null`，生效值为 defaultLimit（100）；指引文案限定「用户需要更多行或完整明细时才分批」，避免默认 100 行满页引发无谓分批 | `query-limit-policy.ts:50` |
| 指引同步 | `staticCoreRuleLines` 与 `webui/config/data-qa-instructions.md` 同批改；回退路径直接用 md 原文，故回退下发的新指导只能靠改 md；补 `data-qa-instructions-contract.test.ts` 断言与 `initialize` 实际文本捕获 | 复核报告 §5、§8-6 |
| `mcp-reference.html` | 该文档当前无 `answer_verifiability`／`guardrails` 任何段落，Task 3 按「新增小节」估工 | 复核报告 §6 |
| OQ-4 | 指引契约归属：本条只持有 `rowCap`／分批取数指引；通用 Agent 指引契约归 REQ-0229 | 委托人已登记 REQ-0229 |
| 执行方式 | KSCC 在独立 worktree 分支 `kscc/req-0221-rowcap` 实施；Cursor 拆解、审 diff、复跑验收命令；未经委托人另行授权不合入主线、不提交主线 | 委托人 2026-12-09 授权 |

## 任务分解

### Task 1：`rowCap` 字段与块增补（TDD）

- **目标文件**：`webui/server/proxy/answer-verifiability.ts`、`webui/server/proxy/mcp-proxy.ts`、`webui/server/__tests__/`（新增行数围栏披露单测）、[answer-verifiability Spec](../specs/lucy-20261107-answer-verifiability-spec.md) §5。
- 先写失败用例：交互身份原始请求 `limit=5000` 与合规 `limit=1000`、集成身份 `limit=2500`／`10000`、授权视图仅 500 行、聚合触顶、上游标记截断、返回行数不可得、结构化载体缺失或非对象、同名键冲突、错误响应。断言三载体一致、`_meta.lucy.guardrails` 与 `_meta.lucy.result` 不变、体积上限。
- 实现 `buildRowCap` 并并入块；增补 answer-verifiability Spec 可选字段定义。覆盖 `SC-01`–`SC-03`、`SC-06`、`SC-07`（单测部分）。

### Task 2：`batchHint` 与游标分批

- **目标文件**：同 Task 1。
- 读取明细颗粒度；仅单列、可见且可过滤时生成 `batchHint`；复合键写 `batchHintUnavailable`；聚合与无键来源无提示。
- 纯 MCP 脚本验证 5 个数据页加空终止页，逐页对账有序主键序列。覆盖 `SC-04`、`SC-06` 负控。

### Task 3：运行时指导与文档同步

- **目标文件**：`webui/config/data-qa-instructions.md`、`webui/server/proxy/mcp-proxy.ts`（`staticCoreRuleLines`）、`webui/docs/09-lucy-r1-mcp-tool-contract.md`、`docs/user-guide/mcp-reference.html`。
- 增补「明细按所指分区过滤并分批取数；跨分区汇总、去重、全局排序与 Top-N 保留原跨分区查询」「触顶不得声称完整」「按单列主键游标分批」「不以聚合表达式冒充明细」「受问询预算约束」。同步两处事实源与镜像。覆盖 `SC-08`。
- 在候选镜像上捕获 `initialize.result.instructions`，分别验完整、基础与回退路径；用 `ksxc` 载体做行为验证，至少 3 次尝试，固定通过规则。覆盖 `SC-05`、`SC-08`。

### Task 4：兼容、背压临界与回归

- 跑 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 必过项（延续 REQ-0205 已知失败记录）与旧形态解析脚本；跑安全回归；跑宽行临界用例。覆盖 `SC-07`、`SC-09`。

## 验证顺序（Day-0 优先）

先跑 5～10 分钟的 Day-0：原始请求 `limit=5000` 的披露、`limit=10000` 在 5000 行分区上的不触顶、复合键与无键负控、三载体一致；之后再跑 Agent 载体（`ksxc`）行为验证、宽行临界与全量回归。长时间与高压用例排在第二梯队，不抢先、不代替 Day-0。

## 浏览器验证

不适用：本条为纯 MCP 响应契约变更，不改变用户可见 WebUI 表面，非 WebUI，默认不做浏览器测试。

## 验收

- 覆盖 Spec `SC-01`–`SC-10` 全部条款。
- 定向 vitest、TypeScript 编译检查、`npm run lint:spec-docs`、`npm run lint:terminology` 全绿。
- 本机 Docker 实机纯 MCP 双身份实测；Agent 载体行为验证。

## 完成定义

1. `SC-01`–`SC-10` 全部具备可复核命令输出或测试台跑次证据。
2. 相关文档同步完成，无双真源矛盾；`CLAUDE.md` 未被写入数据问答规则。
3. 静态与文档门禁全绿；收口记录落盘后再按治理流程推进阶段。本条收口不表示可上线。

## 风险

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| `mayHaveMore` 满页恒不为 `false`，多一次空终止页请求 | 多一次请求 | 接受，写入 Spec OQ-2；精确判定会改变上游 `LIMIT` |
| 披露字段增大最终响应体积 | 对端客户端体积敏感 | 逻辑字段与 wire 增量分别量；上游背压闸不含 `rowCap` 增量，临界夹具以上游 body 阈值构造；标识符超长降级；减小 `limit` 可重试 |
| 复合键、`NULL` 键、分页期间数据变化导致漏行重行 | 游标分批不可靠 | 首版只提供单列已发布键的提示；复合键明确不提供；不承诺一致性并在文案中说明 |
| 指导文字导致 Agent 过度分批、拉取量增大 | 容量压力 | 保持上限与 REQ-0119 背压不放松；分批受问询预算约束；仅在 `mayHaveMore` 不为 `false` 时触发 |
| 新指导只改文件、运行时未下发 | 行为验证落空 | SC-08 以 `initialize` 实际下发文本为准；`staticCoreRuleLines` 与文件同步 |
| `rowCap` 泄露不可见字段名或被过滤行数 | 违反 ACL 边界 | `batchHint` 只引用有权返回且可过滤的字段；SC-06 断言 |
| `rowCap` 计算或装配失败使原成功请求变失败 | 违反主路径可用性 | 计算为全函数，失败降级为 `{mayHaveMore:null}`（SC-03 注入失败用例） |
| 修改 answer-verifiability 冻结合同引发与原条目冲突 | 契约漂移 | 沿 `sourceSelection` 先例；在 answer-verifiability Spec §5 同批增补可选字段 |
