# REQ-0312 v0.3 独立终审与设计冻结记录

> 编号校正记录：PR #218 将提交 `33dd8a79c` 的企业价值指标套件统一登记为 REQ-0312，保留原评审基线、日期及结论。

| 字段 | 记录 |
| --- | --- |
| 日期与基线 | 2026-12-24，`fix/req0286-v1p2-readiness-ux-and-lucy041`，HEAD `c7a2b4c55`，审阅对象为该工作区文档 |
| 审阅对象 | [Spec](../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md) · [Plan](../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md) · [需求正文](../backlog/entries/REQ-0312-enterprise-value-kpi-and-lucy-ops-extension.md) · [Suite](../qa/uat/suites/enterprise-value-kpi-lucy-ops/suite.md) · [用例](../qa/uat/suites/enterprise-value-kpi-lucy-ops/cases.md) · [夹具](../qa/uat/suites/enterprise-value-kpi-lucy-ops/fixtures.md) |
| 历史 | [v0.2 终审](2026-12-24-req0312-s2-final-review.md) 保留原评审结论。现行套件以 v0.3 为准 |
| 审阅方式 | 独立审阅代理只读复查六件套、源码字段与治理合同，修订者逐项处理后提交复验 |
| 判定 | **PASS（S2 文档设计）**。独立终审复验六件套，11 项设计闭合，无剩余阻断项。开发与实跑均未授权 |

## 交付前 11 项问题逐项处置

下表为设计与验收条件的闭合记录，验收编号均指未来必测项。

| 编号 | 风险与修订依据 | 合同与验证 |
| --- | --- | --- |
| B01 | [audit.ts](../../webui/server/proxy/audit.ts#L1161) 的连接键属于来源表。按用户、turn、事件 ID 两层关联，含物理名兜底 | §4.2、T2、EVKO-04 |
| B02 | [异步 listSources](../../webui/server/semantic-layer.ts#L727) 在[同步事务](../../webui/server/ops-evidence/governance-snapshot.ts#L869)外预读。严格模式拒绝静默降级 | §5、T3、EVKO-12 及失败单测 |
| B03 | [已有角色直接返回](../../webui/server/admin/ensure-system-formal-roles.ts#L260)。按 D22 保留原厂和定制选择器，仅缺则创建，Owner 显式扩权、复验及回退 | §4.5、T4、EVKO-09/10 |
| H01 | [过滤器](../../webui/server/ops-evidence/gov-filters.ts#L111) 只处理顶层。形状校验、控制项预解析、严格来源解析、适用性复查与拒绝顺序按 REQ-0230 | §4.1、T1、EVKO-01/11 |
| H02 | [原表人口仅取授权](../../webui/server/ops-evidence/governance-snapshot.ts#L441)。改用同代全部启用业务表左联成功 Q，按事件和表去重 | §3.1、T3、EVKO-06/13 |
| H03 | 正访问表数向上取整，按三元组打破并列，单表物化计数与 Top 标志，空集返回 NULL | §3.1、T3、EVKO-13 |
| H04 | 全调用、成功、有效时延分开计数，按[最近秩](../../webui/server/proxy/audit.ts#L2385)计算。非空库列的 NULL 由聚合单测验证 | §4.3、T3、EVKO-07/15 |
| H05 | 扩展代键加入语义内容、启用集合与月界，命中与发布前校验。旧治理源隔离，漂移拒绝 | §5、T3、EVKO-12 |
| M01 | 六个已结束自然月加前置月，锚点受 asOf 限制，避免[日历窗](../../webui/server/admin/metric-window.ts#L155)月底提前结算 | §4.3、T3、EVKO-03/14 |
| M02 | 按 Agent 和有效 turn 去重，至少一次 ok 且 usable 算解决，缺归因另报 | §3.1、T4、EVKO-05 |
| M03 | SC 自动化、15 项必测和受影响场景 MIP 均须通过。X-01 未合入仍须实证零污染 | §6、T5、EVKO-02/05/08 |

## 独立审阅中的追加修订

- 核对 [REQ-0230 D1–D4](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) 后取消 v0.2 的多治理源注入及正则猜源，拒绝未限定单源兜底。M5/M6 由单一扩展源提供。当前基线未具备该依赖，T1 需在开发基线复核，未合入则阻塞该任务。两项需求分别授权、分别验收。
- 恢复规范伪代码标题，区分配置 workloadClass 与数据库 workload_class，补齐同步事务外严格读取、月末边界、原有主路径隔离及跨请求性能证据。
- 复核 [modelFromTable](../../webui/server/semantic-layer.ts#L488) 与 [computeCompletion](../../webui/server/completion.ts) 后修正 F3。b 在 manifest 预置主键和全部描述，仅由 overlay 补粒度和度量。F1 取前一完整周，覆盖测试包含 EVKO-08。
- 复核边界为文档和源码静态对照。未修改运行态、未授权 S3、未执行单测、Docker UAT 或 MIP，测试台 NOT RUN。设计冻结不代表运行验证或上线许可。

## 文档门禁

`lint:spec-docs`、`lint:inventory-stage`、`lint:e2e-ledger` 通过。REQ-0312 相关告警为零。另核对相对链接、SC 与 EVKO 编号覆盖及工作区差异。
