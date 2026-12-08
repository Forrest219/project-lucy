# REQ-0183 MCP 明细 grain 对齐与过滤值来源引用诚实 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0183 MCP 明细 grain 对齐与过滤值来源引用诚实 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.1](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) · [Plan v1.1](../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md) · [Suite](../qa/uat/suites/mcp-detail-grain-filter-ref/suite.md) · [r4 S5 跑次](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-08-cursor-dfr-r4-s5.md) |
| 适用范围 | `REQ-0183` 功能合同 S5。≠ 0.40 核心完成；≠ 可上线 |
| 输出位置 | `docs/reviews/2026-12-08-req0183-s5-closure-record.md` |

## 收口判定

委托人 2026-12-08 原话裁定：**支持修订合同，推进到 S5**。

r4 在隔离栈 `lucy-dfr-0183-r4` 完成，镜像 `project-lucy:dfr-r2`（`sha256:14495004…aaebf9`），`BUILD_REVISION=09a5e23c…` + 本次三处发布链路修复，修复正式提交 `30dee401`。

**UAT-SUITE-MCP-DETAIL-FILTER-REF：PASS 45/45，零 FAIL／零 BLOCKED／零 PARTIAL。**

| 面 | 判定 | 证据 |
|---|---|---|
| core（R0/G01/G03/G04/G06/G02/G05/G07/F01/F02） | **PASS 15/15** | `inbox/req0183-r4/logs/core-evidence.json` |
| G08 + F06-exposure + G09 ledger/recovery/draft | **PASS 11/11** | `g08-evidence.json` |
| G10／G09 blob+rollback／F07/F08/F09 | **PASS 12/12** | `negative-evidence.json` |
| F06 跨连接／>4源／ACL／行策略／口径绑定 | **PASS 5/5** | `f06-evidence.json` |
| G09 跨 schema 同名隔离 + 回退 | **PASS 2/2** | `cross-schema-evidence.json` |

## 合同修订（v1.1，委托人 2026-12-08 支持）

| SC | 修订 |
|---|---|
| SC-G05 | N 臂预期 `row_identity_unproven`（`no_grain` 零列形态在 KTX 0.16 不可发布，由单测覆盖） |
| SC-G08 | 「grain 引用未暴露列」在正式发布路径**不可达**——contract gate 正确拦截并保留拒绝回执；可达受限 grain 用安全 grain 版本实际触发 MCP 最终字段拒绝；恢复安全完整 grain 后合法请求成交。单测与 MCP 证据分列 |

## 本次新增修复（commit `30dee401`）

| 修复 | 根因 | 影响 |
|---|---|---|
`verifyFinalTargetDigests` 跳过 `_exposure` | 台账发布后 mirror 按设计不含 `_exposure`，终态 digest 校验必然不匹配 → promote_failed | 台账从未能 published |
`releaseTouchedSemanticLayer` 排除 `_exposure` | 台账被当作语义内容要求 execution settlement，但 ledger 发布不触发 settlement | ledger 发布后全查询拒 `field_exposure_unavailable` |
grain-only overlay 置 `semanticExecutionStatus=confirmed` | 无 measure/description 变更时 settlement 不触发，release 缺该字段 | 纯 grain 发布后 publish authority 拒绝 |

## SC 覆盖说明

| SC | 判定 | 关键臂 |
|---|---|---|
| SC-G01 | PASS | core G01：缺/空 measures、limit 2 对照，行键 oracle 对账 |
| SC-G02 | PASS | core G02 + G08 explain-parity：query/explain 同判 |
| SC-G03 | PASS | core G03 K/O：grain 来源可对账 |
| SC-G04 | PASS | core G04：复合键完全重复行 oracle |
| SC-G05 | PASS | core G05：`detail_true_rows_unavailable`，N 臂改判 `row_identity_unproven`（契约修订） |
| SC-G06 | PASS | core G06 orders/k_dup |
| SC-G07 | PASS | core G07：D deny + read_source + K 行 |
| SC-G08 | PASS | G08 全 11 臂：gate-block→safe-grain→ledger→deny→explain→revert→recovery→draft |
| SC-G09 | PASS | negative G09 blob-loss+rollback + cross-schema 2 臂 + draft isolation |
| SC-G10 | PASS | negative G10 六臂 + restore |
| SC-F01 | PASS | core F01：CEO contains=[1,2,8] |
| SC-F02 | PASS | core F02：钉源过滤成交 |
| SC-F03 | PASS | F01/F02/F07-F09 双端同参（explain 放行 + query 成交） |
| SC-F04 | PASS | negative F04 形态（field/dimensions/order 分别拒） |
| SC-F05 | PASS | 单测覆盖（候选单测 2/2） |
| SC-F06 | PASS | F06 5/5：跨连接/＞4源/ACL/行策略/绑定 + 合法对照 |
| SC-F07 | PASS | negative F07：可见表名 hits=[3]／无权表名 hits=[4] |
| SC-F08 | PASS | negative F08：JSON↔数组等价 + 坏 JSON 拒零上游 |
| SC-F09 | PASS | negative F09：in.values + 引号文本逐行对账 |
| SC-F10 | PASS | tools/list 无新增 sl_query；公开参数形态不扩展 |

## 干扰检查

- `config_change_log` 全部 actor=`dfr_admin`，本次跑次零外部写入。
- 所有 deny 臂上游计数=0（audit `lucy_query outcome=ok` 计数验证）。
- r4 独立 compose project，未复用 r2/r3；并行 agent 栈未触碰。
- 跨 schema 夹具 `dataforai2` 已 DROP，ktx.yaml/manifest 已还原。

## Lint 门禁

| 检查 | 结果 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint:spec-docs` | exit 0（803 files, 1034 baseline exemptions） |
| `npm run lint:inventory-stage` | exit 0（同上） |
| `npm run lint:terminology` | exit 0（1349 files） |
| `node scripts/uat/check-e2e-ledger.mjs` | exit 0（勾连行 139，违规 0） |
| `npm run pm:gaps:sync` | exit 0（刷新路线图聚合；本条 + REQ-0198 并行会话共同计入，路上单独提交仅本任务行） |

## 边界声明

- ≠ 可上线（生产发布另走 release 流程）
- ≠ 0.40 核心完成
- 套件范围外已知限制：restore 为同态回滚（跨后续发布 drift 会 conflict，属设计安全边界）；`lucy_begin_question` 口径绑定仅在上报启用时可观测（本臂用 manifest corrupt→begin 拒→恢复验证）
