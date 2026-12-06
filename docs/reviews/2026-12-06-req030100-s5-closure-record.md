# REQ-030-100（P1-79）长追问题组（性能专用）— S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-030-100（P1-79）长追问题组（性能专用）— S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.0](../specs/lucy-20261123-long-followup-question-pack-spec.md) · [Plan v1.0](../plans/lucy-20261123-long-followup-question-pack-plan.md) · `scripts/e2e/contracts/mcp-inquiry-long-followups.yaml` |
| 适用范围 | 纯测试内容与校验器工程合同 S5 收口（不改产品运行时；消费方性能跑次归 P1-78／REQ-030-099 独立追踪） |
| 输出位置 | docs/reviews/2026-12-06-req030100-s5-closure-record.md |
| 稳定 ID | REQ-030-100 |

## 收口判定

本条为纯测试内容与校验器合同（Spec §1 职责分离、§4 消费合同明确只拥有题组内容、结构、版本与校验口径，不设性能预算、不改产品运行时、不改 P1-54 题库及 P1-53 证据）。2026-12-06 复跑全部机器门禁与消费方守卫均通过：

| SC | 验收项 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | 题组形状、字段与 `packDigest` 可重算 | **PASS** | `node scripts/e2e/lib/mcp-inquiry-question-pack.mjs --pack scripts/e2e/contracts/mcp-inquiry-long-followups.yaml --validate` 退出码 `0`，`packDigest: sha256:41ce9d18a3a1508d21e909c2a1609eabaee644bfd7776e4b33b1404bb890a091` |
| SC-02 | 每链轮数 ≥21、`turnIndex` 连续、`dependsOnTurn` 无环 | **PASS** | `QB-LONG-01` 至 `QB-LONG-05` 全部 21 轮（共 105 轮），`mcp-inquiry-question-pack.test.mjs` 正负例验证通过 |
| SC-03 | 逐轮 `turns[].oracle` 独立可机检、禁指代词（D9）、`budgetClass` 域校验 | **PASS** | `node --test scripts/e2e/__tests__/mcp-inquiry-question-pack.test.mjs` **25/25 PASS**（含指代词、越界 `budgetClass`、篡改 digest 负例拒收） |
| SC-04 | ≥5 条链模板覆盖三档 `budgetClass` 与五类语义承接 | **PASS** | `mcp-inquiry-long-followups.yaml` 已提交入仓，5 条链模板覆盖 `simple`／`complex`／`follow-up-join` |
| SC-05 | 角色类身份与连接声明覆盖 | **PASS** | 覆盖普通只读、`lucy_admin`、受限角色 A、受限角色 B，校验器严格覆盖率断言通过 |
| SC-06 | 消费方 P1-78 只读守卫与 BLOCKED 路径 | **PASS** | `node --test scripts/e2e/__tests__/mcp-inquiry-performance.test.mjs` **116/116 PASS**；消费方 `P1-78`（REQ-030-099）已进入 `S4` 并实际消费该题组 |

→ **工程内容合同已收口（S5）**。

## 职责边界（外挂，不阻塞本条）

- 消费方 `P1-78`（REQ-030-099，`S4`）的 `LONG_FOLLOW` 性能跑次、oracle 非 exact kind 执行引擎与墙钟预算判定，归 `P1-78` 与 `UAT-SUITE-MCP-INQUIRY-PERF` 独立追踪。
