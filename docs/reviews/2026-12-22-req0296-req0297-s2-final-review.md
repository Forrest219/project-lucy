# REQ-0296 与 REQ-0297 正式 Spec 套件 S2 独立终审报告

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `REQ-0296` 与 `REQ-0297` 正式 Spec 套件（`v1.0-draft` → `v1.0`） |
| 审阅目标 | 独立终审并评估推进至 `S2`（终稿已确权） |
| 审阅日期 | 2026-12-22 |
| 审阅范围 | 两份 Spec、两份 Plan、两份 Backlog 正文、两套 UAT 套件（`suite.md`/`cases.md`/`fixtures.md`）、三台账与索引（`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suite-faces.json`、`docs/governance/e2e-ledger.md`）、关键源码核对（`heavy-work-capacity.ts`、`audit.ts`、`causal-diagnostics.ts`、`event-loop-delay.ts`、`process-drain.ts`、`index.ts`） |
| 审阅结论 | **通过（READY FOR S2）**。独立终审发现 **5 项问题**（1 阻断、2 高、2 中），全部已在 `v1.0` 中原地闭环；落盘清单逐条可答、四画像与架构对齐复核通过、交互评审 Q1–Q6 全部「通过」、全量机器门禁 0 报错 0 告警。准予推进至 **`S2`（终稿已确权）**。**终稿确权 ≠ 开发授权**，未获委托人明示 `S3` 开发授权前严禁修改任何运行代码。 |

---

## 1. 本轮独立终审发现与闭环

| 编号 | 级别 | 位置（`v1.0-draft`） | 发现内容 | 闭环处置（`v1.0`） |
| --- | --- | --- | --- | --- |
| `S2-F01` | **阻断（三台账缺失）** | `docs/backlog/entries/`、`docs/backlog/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/suite-faces.json` | 违反落盘清单第 14、15、20 条：`REQ-0296` 与 `REQ-0297` 尚未在常青需求池 SOT（`docs/backlog/README.md`）入行、缺少 `docs/backlog/entries/` 单条正文、未在 `docs/governance/e2e-ledger.md` 勾连、且两套 UAT 套件未登记至 `docs/qa/uat/suite-faces.json`。 | 补建两份 Backlog 正文，补齐常青需求池、`e2e-ledger.md` 与 `suite-faces.json` 条目，全量同步至 `S2` / `v1.0`。 |
| `S2-F02` | **HIGH（源码契约）** | REQ-0296 Spec D1/伪代码/Plan T2；REQ-0297 Spec D4/伪代码/Plan T4 | 核对 `webui/server/runtime/heavy-work-capacity.ts:21-34,52-62` 与 `webui/server/admin/audit.ts:4176-4184`：`HeavyWorkClass` 现仅含 `"audit_rebuild" \| "audit_export" \| "schema_discovery"`，`withHeavyWorkPermit` 接受 `HeavyWorkSubmitOptions<T>` 对象（非位置字符串参数），且超限默认抛出 `WorkloadCapacityBusyError`（`statusCode = 429`）。原稿直接写 `withHeavyWorkPermit("heavyAuditScans", ...)` / `withHeavyWorkPermit("diagnosticBundle", ...)` 存在实现契约歧义。 | 在两份 Spec 与 Plan 中明确：S3 须扩展 `HeavyWorkClass`（及 `CLASS_ORDER`）新增 `"audit_summary"` 与 `"diagnostic_bundle"`，以 `withHeavyWorkPermit({ class, identity, deadlineMs, signal, run })` 对象签名调用，并在路由层捕获 `WorkloadCapacityBusyError` 映射为 `503 AUDIT_QUERY_BUSY` / `503 DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`。 |
| `S2-F03` | **HIGH（源码契约）** | REQ-0296 Spec D2/Plan T3；REQ-0297 Spec D1/D3/伪代码/Plan T1/T3 | 1. 核对 `webui/server/admin/audit.ts:4345`：`GET /api/admin/config-audit` 当前 `SELECT` 未查询 `error_reason` 列（表列已存在，见 965 行）。<br>2. 核对 `webui/server/runtime/causal-diagnostics.ts:89,169-198`：`CausalDiagnosticEntry.evidence` 仅接收扁平原始值（`string \| number \| boolean \| null`，最多 24 键、单值 ≤256 字符），直接传入数组对象 `lastInFlightRequests` 会被 `sanitizeCausalEvidence` 静默丢弃。 | 1. REQ-0296 D2 与 Plan T3 明确为 `/api/admin/config-audit` 与 `/export.csv` 的 `SELECT` 补齐 `error_reason` 列并同源脱敏输出。<br>2. REQ-0297 D1/D3/伪代码与 Plan T1/T3 明确：`inFlightRequests` 完整数组保留在 `runtime-heartbeat.json`，写入 `causal-diagnostics.jsonl` 的 `evidence` 时展平为原始字段（`inFlightCount`、`topInFlightRoute`、`topInFlightMethod`、`topInFlightElapsedMs`、`inFlightSummary` ≤256 字符）。 |
| `S2-F04` | **MEDIUM（路由一致性与夹具档）** | REQ-0297 Spec D4；两份 Spec `## 闭口层级` 与 UAT `fixtures.md` | 1. REQ-0297 Spec D4 第 144 行误写「`/admin/diagnostics` 最小入口」，与同文 `## 交互合同`、`## 元素清单`（E1–E9）及 Plan T5 的 `/admin/audit` 冲突。<br>2. 两份 Spec `## 闭口层级` 与两份 UAT `fixtures.md` 未按清单第 23 条声明最低充分夹具档、复用策略及 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 引用。 | 修正 REQ-0297 D4 路由为 `/admin/audit` 页内最小入口（零新增路由/导航，不触发 IA 独立确认）；补齐两份 Spec `## 闭口层级` 与 `fixtures.md` 的夹具档（REQ-0296：`lean`＋`scale`；REQ-0297：`lean`）、复用策略及 `scale-baseline.md` §0 引用。 |
| `S2-F05` | **MEDIUM（索引镜像漂移）** | `docs/plans/README.md:9-10` | `docs/plans/README.md` 仍停留在旧版 `v0.1-draft` 与旧摘要，与实际 `v1.0` Plan 及 `docs/README.md` 不一致。 | 全量同步 `docs/plans/README.md`、`docs/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`、两份 Spec/Plan/UAT `suite.md` 至 `S2` / `v1.0` 并回链本终审报告。 |

---

## 2. 落盘清单与核心治理项逐条核对

| # | 审查项 | 结论 | 核对依据 | 意见 |
| --- | --- | --- | --- | --- |
| 1 | 落位与命名（清单 #1, #9） | **通过** | `docs/specs/lucy-20261222-req0296-...-spec.md`、`docs/specs/lucy-20261222-req0297-...-spec.md` 及配对 `docs/plans/...-plan.md` | 日期与 slug 严格成对一致，无版本号入文件名，台账号仅写于元数据 |
| 2 | 头部元数据、阶段码与中文状态词（清单 #3, #19, #20） | **通过** | 两份 Spec/Plan 头部 `阶段: S2`、`状态: S2｜v1.0 终稿已确权...`；`docs/backlog/README.md` `S2｜` | 无禁用英文状态词，未越权写入「开发授权已获得」 |
| 3 | 闭口层级与作废句检查（清单 #11, #12） | **通过** | 两份 Spec `## 闭口层级`（层级：功能合同；上线关系：本条收口不表示可上线） | 出口仅含本条功能合同与局部故障注入，无已作废状态句 |
| 4 | 核心流程伪代码（清单 #2） | **通过** | 两份 Spec `## 核心流程（伪代码）` | 已按 `S2-F02`/`S2-F03` 对齐 `heavy-work-capacity.ts` 与 `causal-diagnostics.ts` 真实签名与序列化约束 |
| 5 | 交互合同、元素清单与交互评审（清单 #13） | **通过** | REQ-0296（E1–E18，Q1–Q6 全通过）；REQ-0297（E1–E9，Q1–Q6 全通过） | 路由 `/admin/audit`、`/admin/config-audit` 均为已登记路由，两份 Plan 均含 `## 浏览器验证`（`1920×1080`，证据：未执行） |
| 6 | 导航 IA 边界（清单 #21） | **通过** | `S2-F04` 修正 REQ-0297 D4 后，两需求均不增删改一级/二级导航或页内分页 Tab | 无需额外导航 IA 独立确认 |
| 7 | 受影响画像判定（4 画像，清单 #17） | **通过** | 两份 Spec `## 受影响画像`；`SC-01`–`SC-08` / `SC-01`–`SC-07` | 均符合 `user-personas.md` §5.1 标准 6 列模板，详见 §3 五问回答 |
| 8 | 架构对齐与总纲版本复核（清单 #24） | **通过** | 两份 Spec/Plan 头部 `治理面 §3`；核对 [`lucy-20261212-product-architecture-framework.md`](../roadmap/lucy-20261212-product-architecture-framework.md) §1 与 [`arch-decisions.md`](../governance/arch-decisions.md) | 治理面统一架构合同 `v1.1（2026-12-09）` 与两需求准入/容量/反乘法规则一致；不改变 MCP 协议注册与权限裁决语义，未触发 `ADJ-001`–`ADJ-005` 冲突 |
| 9 | 最低充分夹具档与复用策略（清单 #23） | **通过** | 两份 Spec `## 闭口层级`、Plan `## 开工前置`、UAT `suite.md`/`fixtures.md` | `S2-F04` 已补齐夹具档、复用策略与 `scale-baseline.md` §0 引用 |
| 10 | 术语规范与三台账勾连（清单 #5, #7, #14, #15） | **通过** | 两份 Spec `Terminology Compliance`；`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suite-faces.json`、`docs/governance/e2e-ledger.md` | `S2-F01`/`S2-F05` 全部闭环，机器门禁 0 报错 |
| 11 | 主路径可用性优先（清单 #16） | **通过** | REQ-0296 `SC-01`–`SC-08`；REQ-0297 `SC-01`–`SC-07` | 同时覆盖约束生效（31 天/24h 上限、503 限流、非管理员 403、脱敏零泄露）与合法用户主路径可用（默认 24h 兼容旧调用方、汇总降级仍返明细、日志写错不崩业务、冷启动保 `/api/livez`） |

---

## 3. 受影响画像评审五问（`user-personas.md` §6.1）

1. **本次变更触及哪几个画像的哪几个子面？依据是什么？**
   - `REQ-0296`：正向触及 **P1·问数面**（保护共享事件循环与 `/api/livez`，消除管理端慢查询/冷启动引发的整站 502/503）、**P2·权限授权面**（`/admin/audit` 快速分页与 `/admin/config-audit` 失败态可见性）、**P3·运行观察面**（失败态审计对齐重载异常与冷启动保活）；未触及 P1·报告面、P2·语义口径面、P3·交付运维面、P4 管理层。
   - `REQ-0297`：正向触及 **P2·权限授权面**（诊断包附带含失败态的配置审计摘要）与 **P3·运行观察面 / P3·交付运维面**（无需 K8s/Nginx 权限即可自包含完成心跳/退出遗言/尸检/访问日志/卡顿抓拍与一键诊断包导出）；未触及 P1 问数方（异步写、异常不崩、不改 MCP 协议）、P2·语义口径面、P4 管理层。
2. **每个被触及画像变更前后的可观察行为分别是什么？**
   - 变更前：无界审计查询或 3,378+ 源冷启动可阻塞主线程 5–11s 引发整站 502/503 与重启风暴；`config-audit` 隐藏失败态写入；无 K8s/Nginx 日志时重启长期无法定性。
   - 变更后：审计查询默认 24h 且重聚合下沉只读 Worker 并受并发许可与降级保护，`config-audit` 与 CSV 支持全状态过滤与脱敏 `errorReason`，大规模源冷启动分片让出且高频写入防抖合并编译；同时 `.ktx-ui/` 持续落盘心跳、退出遗言、重启尸检、脱敏访问日志与卡顿抓拍并支持受护栏的一键诊断包导出。
3. **判定为 `↓` 的行：补偿路径是什么、在哪个部署实况下可达、挂哪条验收编号？**
   - 两份 Spec 均无 `↓` 行。`REQ-0296` 对单次审计查询加 31 天时间窗上限，已在 P2 行注明分段查询导出补偿路径（`SC-01`、`SC-02`、`SC-08`），且默认 24h 自动收敛不破坏旧调用方。
4. **是否触发 §4.4 的「最差口径」或「产品级复核」？结论是什么？**
   - 涉及多子面的 P1、P2、P3 均已按子面分列判定，无 `↓` 子面，未触发产品级负向复核。
5. **是否存在未列出但实际受影响的画像（画像集漏检）？**
   - 核对完毕，无漏检。

---

## 4. 终审结论与后续动作

- **S2 终稿确权结论**：`REQ-0296` 与 `REQ-0297` 正式 Spec 套件（`v1.0`）阻断项与高/中风险发现已全部闭环，文档形态、源码契约、安全红线、四画像与三台账镜像全部齐备，**正式推进至 `S2`（终稿已确权）**。
- **授权边界**：当前未获委托人 `S3` 开发授权，全仓库零运行代码修改；待委托人明示 `S3` 开发授权后，分别按配对 Plan（REQ-0296 T1–T6；REQ-0297 T1–T5）实施并执行对应 UAT 套件。
