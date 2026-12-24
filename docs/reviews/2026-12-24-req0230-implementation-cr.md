# REQ-0230 实现自 CR 记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-24（Asia/Shanghai） |
| 评审类型 | 实现自 CR（对照 Spec D1–D4 与 Plan T2–T5）。**不是** UAT，**不是** S5 收口 |
| 评审对象 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) v1.0 · [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · 运行代码与单测 |
| 授权 | 2026-12-24 委托人授权 S3 运行代码开发，推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证 |
| 结论 | **CR 通过（代码可进入测试台待测）**。P0／P1 实现缺口已闭合（含 CI 暴露的 Pre-parse ACL 信封）。UAT **NOT RUN**。Docker T1／T6 按委托人指示 **SKIPPED**。OQ-01 维持 P1；OQ-02 影响版本保持未知 |

## 1. 合同对照

| 条款 | 实现落点 | 判定 |
|---|---|---|
| D1.1 连接别名归一／省略连接不推断 lucy-ops | `canonicalizeAllConnectionAliases`；冲突／非法 → `invalid_arguments`；省略连接走既有缺连接校验 | 通过 |
| D1.2 `gov.*` 预解析后再采集来源 | `parseAndStripGovFilters`；未知 `gov.*` 仍走既有错误 | 通过 |
| D1.3 四 source 别名全核 | 冲突 → `ops_governance_source_conflict` | 通过 |
| D1.4 严格单谓词；结构化全算子；非正式载体不猜源 | `parseStrictSinglePredicateStringFilter`；不以 `parseFilterStringField` 为门禁；segments 不作为来源位 | 通过（CR 中闭合） |
| D1.5 严格 `(connectionId, sourceName)`；禁用 infer 兜底 | `resolveCanonicalSourceKey`；省略来源治理路径跳过 `inferSingleSourceQueryArgs` | 通过 |
| D2.1 Pre-parse ACL；细粒度 ACL 先于物化 | 无 lucy-ops 显式连接／源权限时既有 ACL 拒绝；`rebuildGovernanceSnapshotAtomic` 在 `aclCheck` 之后 | 通过 |
| D2.3 最终出站合取断言 | `canonicalizeLucyQueryArgs`／强制过滤／`normalizeLucyFiltersForUpstream` 之后断言；失败 → `OPS_EVIDENCE_GOVERNANCE_UNREADY` | 通过 |
| D2.4 客户端 `snapshot_id` 拒绝；读源不暴露 | 正式载体检测；治理源读源剥离 `snapshot_id` | 通过 |
| D3 唯一 bind id；读完释放；失败关闭 | `${traceId}:${randomUUID()}`；上游返回 `try/finally`；`res.close` 幂等释放 | 通过 |
| D4 四新码、反馈分类、profile 工具名 | `audit-privacy.ts`／`inquiry-feedback.ts`；`canonical`→`data_query_run`／`data_schema_get`；`legacy`→`lucy_query`／`lucy_read_source` | 通过 |

## 2. 本轮发现与闭合

| 编号 | 级别 | 发现 | 处置 |
|---|---|---|---|
| CR-01 | P0 | `collectStrictSourceRefs` 把 `segments` 当来源位，违反 D1.4，可能把合法单源查询打成 unresolved／multi-source | 已去掉 segments 来源采集；`snapshot_id` 仍在 segments 位拒绝。单测覆盖 |
| CR-02 | P1 | 治理绑定后强制过滤若优先 `decision.normalizedArgs`，行策略改写可能丢掉 snapshot 合取；若完全忽略 `normalizedArgs` 又会丢掉行策略改写 | 保留 `normalizedArgs`，合取缺失时再注入 snapshot 过滤，再套强制过滤 |
| CR-03 | P1 | `OPS_EVIDENCE_GOVERNANCE_UNREADY` 未进入反馈已知公开码／分类表，D4 要求保持 `governance`／`local` | 已登记小写别名与 `category=governance` |
| CR-04 | P1 | Hive／明细规划等物化后的早退路径原先主要依赖 `res.close` 释放绑定 | 早退路径显式 `releaseGovernanceBind()`，与 `finally`／`close` 幂等协同 |
| CR-05 | P1 | Pre-parse ACL 拒绝信封走 `jsonRpcToolResult`，公开失败体只有 `data.feedback`、没有 `data.reason`。MIP `DENIAL_READONLY_OPS_WARM` 因此把既有 ACL 拒绝记成 crash（CI `mcp-inquiry-performance-pr` 20／20） | 已改为走主路径 `renderFailureBody`＋`data.reason=publicFailureCode(...)`；单测覆盖无 `sourceName` 的只读拒绝。MIP Docker 复跑交 CI |
| CR-06 | — | 成功绑定读数、三代、冷启动、性能对照依赖真实 Docker／独立真值 | 按委托人指示不跑 Docker／UAT；不得把单测记为 UAT PASS |

## 3. 测试证据（本机，非 Docker）

| 命令 | 结果 |
|---|---|
| `ops-governance-query.test.ts`＋`ops-governance-query-proxy.test.ts` | 36／36 通过（CI 修复后含无 `sourceName` 的 ACL 机器码断言） |
| 既有 `ops-evidence-governance-s1`／`s2`／`closure`（与上两项合跑时 67／67；CR 后 REQ-0230 两文件复跑 35／35） | 通过 |
| `mcp-proxy-smoke.test.ts`＋`mcp-proxy-acl.test.ts`＋`inquiry-feedback.test.ts` | 133／133 通过 |
| `webui` `tsc --noEmit` | 通过 |
| `lint-spec-docs --file` Spec／Plan；`lint:inventory-stage`；`lint:e2e-ledger`；`lint:status-funnel` | 通过 |

未执行：Docker compose、UAT suite、T1 改前基线、T6 Day-0。未写 `runs/`，INDEX 保持 **NOT RUN**。

## 4. 未关闭项

- Plan T1／T6 与 Spec SC-01／02／06／08／09 的 Docker 纯 MCP 证据：委托人指示暂缓。
- OQ-01：是否升 P0 与历史回补，维持 P1。
- OQ-02：运行版本矩阵未取证，保持未知。
- 本条目标阶段 **S4.1**（代码已交付，UAT 进行中／NOT RUN）。功能合同收口须测试台实测，不由本 CR 代替。
