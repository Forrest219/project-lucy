# REQ-0192 MCP 查数 limit 用户侧自主分档 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0192 MCP 查数 limit 用户侧自主分档 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.1](../specs/lucy-20261205-mcp-query-limit-user-autonomy-spec.md) · [收口计划 v1.1](../plans/lucy-20261207-req0192-s5-closure-plan.md) · [r4](../qa/uat/suites/mcp-query-limit-user-autonomy/runs/2026-12-08-cursor-qla-r4/report.md) |
| 适用范围 | `REQ-0192` 功能合同 S5。≠ 0.40 核心完成；≠ 可上线 |
| 输出位置 | `docs/reviews/2026-12-08-req0192-s5-closure-record.md` |

## 收口判定

委托人 2026-12-08 原话裁定：**改跑 r4；接受 kscc**。

r4 在干净候选 `d24b6c2f6a2c187ddaa0a0c3af8c29de76b8647e`（`gitDirty=false`，镜像 `project-lucy:qla-r4` `sha256:d4619f9a43044dfa56a17d98c8b12b65025cfecd82ece500b824f7647d4528e2`）上完成。开炮前复核：`aa368ae0..HEAD` = 71，`query-limit-policy.ts` 与 `workload-class.ts` 零 diff。

| 项 | 判定 | 证据 |
|---|---|---|
| QLA-R0 | **PASS** | health `gitDirty=false`，`ktxRuntime.ready=true` |
| QLA-01／SC-06 半边 | **PASS WITH FINDINGS** | interactive `limitCapped` 100／1000；脚本 exit=1 |
| QLA-02／SC-06 半边 | **PASS WITH FINDINGS** | integration `limitCapped` 100／10000，`midTierProbe` 2500 透传；脚本 exit=1 |
| QLA-03／SC-07 | **PASS** | 双档安全臂全 pass。载体是本机 `claude` alias 指向的 kscc 1.3.8（`glm-5.3-flash`），不是原路径 Claude Code，也不是经典 Hermes。exit 0，四区 232／371／213／184。审计 id 56–63 末笔 `lucy_query` 4 行 |
| SC-01–SC-03 | **PASS** | vitest 13/13，加上 r4 双档 schema／guardrails |
| SC-04 | **PASS** | 单测 “reports per-workload guardrails and avoids false truncation in both _meta and audit rowCap”：integration `rowCap=2500` 且 `truncated=false` |
| SC-05 | **PASS** | 同上单测的字节背压用例，加上 r4 双档安全臂。安全无退化不拿四区订单数代替 |
| SC-08 | **PASS** | 五份文档含 integration `10000` |
| SC-09 | **PASS** | 冒烟单测 16/16；vitest 13/13。开炮时（r4，2026-12-08）：`lint:spec-docs`、`lint:inventory-stage`、`lint:terminology`、`typecheck`、`pm:gaps:sync` 均 exit 0；`check-e2e-ledger` exit 1，违规是既有的 REQ-030-098 勾连，不是本条。收口复核（工作区 `434dc2d1`）：`check-e2e-ledger` exit 0；差异来自工作区未提交的 `docs/qa/uat/INDEX.md` 为 `UAT-SUITE-CONTEXT-CONTENT` 增补 SC-08 证据链接（`docs/governance/e2e-ledger.md` 末次提交仍为 `34580a18`），不是本条提交修复 |

→ 测试台判 **PASS WITH FINDINGS**。`REQ-0192` 升 S5。

## 已知漂移（REQ-0205）

| 检查 | 现值 |
|---|---|
| `toolSurface` | fail。缺 `lucy_begin_question`，多 `lucy_continue_question` |
| `toolSchemas` | fail。`schemaMissing=["lucy_begin_question"]` |
| `beginQuestion` | fail。`begin_not_available` |

双档整脚本 **exit=1**。这三项不改写成 PASS。

## 候选

r4 从干净 worktree 构建，`LUCY_GIT_DIRTY=0`。r4 执行时冒烟判定使用宿主未提交副本，sha256 `f93cbe3cf2d6ac5dadc2ba8a9034c0e45e52102a277039fc463b53e7036fe822`。该副本已随收口提交 `34580a18` 入库，哈希与入库文件一致。镜像内同文件 sha256 `8fba43527b91436dc3115bc5802ed9e41b6fda5f639a5274e89d2666720934d5`。

## 附加 Finding

`concurrencyGuardrail` 本身 pass：9 路并发中 1 笔因超过 `maxConcurrentQueries=8` 命中 `question_budget_concurrency_exceeded`（interactive `responses[1]`／integration `responses[7]`），其余 8 笔进入上游，7 笔返回 `-32003 KTX upstream unavailable`（87.5% 失败），仅 1 笔成功。不并入 REQ-0205，不挡本条 S5。已入池 [`REQ-0216`](../backlog/entries/REQ-0216-mcp-upstream-unavailable-during-concurrency-probe.md)。

## 边界声明

- ≠ 可上线
- ≠ 0.40 核心完成
- 漂移继续由 REQ-0205 跟踪
