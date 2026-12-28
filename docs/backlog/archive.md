# Lucy 常青需求池 — 历史归档（Archive）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池沉降归档（已随版本正式发布或已退出 `S5.defer`／`S5.wont`／`S5.superseded` 的条目）。保持完整可追溯，不承载仍在途的 S1–S4 需求 |
| 版本 / 日期 | v1.0 / 2026-11-26 |
| 状态 | S5｜生效归档（承接自 0.30 总账退出条目；2026-12-05 起阶段码迁至 `S5.defer`／`S5.wont`／`S5.superseded`，顶层 `X_*` 取消）。**≠ 可上线** |
| 授权边界 | 归档条目均无现行开发授权；如需重启须先回迁活跃池并重新走 Spec→Plan→终稿确权→开发授权 |

## 归档条目表

| 稳定 ID | 历史别名 | 类型 | 优先级 | 标题 | 漏斗阶段 | 目标版本 | 关联文档 |
|---|---|---|---|---|---|---|---|
| REQ-0335 | — | 需求 | P2（不入核心分母） | 明细不可用时维度取值列举的优雅降级 | S5.wont｜ | — | [正文](entries/REQ-0335-dimension-value-listing-degradation.md) · [Spec](../specs/lucy-20261228-req0335-dimension-value-listing-degradation-spec.md) · [终审（BLOCK）](../reviews/2026-12-28-req0335-s1-draft-review.md) |
| REQ-0166 | — | 需求 | P1（不入既有核心分母） | 连接概览「查看表清单」冷读性能 | S5.defer｜ | — | [正文](entries/REQ-0166-live-tables-cold-read-perf.md) · [Spec](../specs/lucy-20261202-live-tables-cold-read-perf-spec.md) · [Plan](../plans/lucy-20261202-live-tables-cold-read-perf-plan.md) · [UAT](../qa/uat/suites/live-tables-cold-read-perf/suite.md) |
| REQ-030-092 | P1-71 | 需求 | P1 | SQLite 风险防范与 PostgreSQL 迁移准备 | S5.defer｜ | — | [Spec](../specs/lucy-20261120-storage-readiness-spec.md) · [Plan](../plans/lucy-20261120-storage-readiness-plan.md) |
| REQ-030-014 | P1-7 | 需求 | P1 | 行权限模板展开保留 templateRefs | S5.defer｜ | — | [Plan](../plans/lucy-20261107-lucy-0-30-deferred-acceptance-execution-plan.md) |
| REQ-030-031 | P1-10 | 需求 | P1 | 轻量概念注册表（ontology-lite；上游合同） | S5.wont｜ | — | [Spec](../specs/lucy-20261108-concept-registry-ontology-lite-spec.md) · [Plan](../plans/lucy-20261108-concept-registry-ontology-lite-plan.md) |
| REQ-030-032 | P1-11 | 需求 | P1 | 概念注册表接入 Lucy Ops 控制面 | S5.defer｜ | — | [Spec](../specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md) · [Plan](../plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md) |
| REQ-030-071 | P1-50 | 需求 | P1 | 重建快照上界与完成水位不一致：并发新增调用未入推断却被标已覆盖（FDE R01／P0） | S5.superseded｜ | — | [Plan](../plans/lucy-20261118-fde-pack-gate-parallel-plan.md) |
| REQ-030-076 | P1-55 | 需求 | P1 | FDE 3b1c62af 打包前检查本机复现 UAT | S5.defer｜ | — | [Plan](../plans/lucy-20261119-fde-3b1c62af-local-repro-uat-plan.md) |
| REQ-030-078 | P1-57 | 需求 | P1 | FDE 修复复评整改：单表拒绝后的合法表续读、按进展收敛与验收补齐 | S5.defer｜ | — | [Plan](../plans/lucy-20261119-fde-acceptance-remediation-plan.md) |
| REQ-030-077 | P1-56 | 需求 | P1 | FDE 3b1c62af 候选缺陷补录：F01 正式导出等待追平／F02 慢合法 Hive 语法回退／… | S5.defer｜ | — | [Plan](../plans/lucy-20261119-fde-3b1c62af-contract-remediation-plan.md) |
| REQ-030-050 | P1-29 | 需求 | P1 | 行级取值存在性校验 | S5.defer｜ | — | [`UAT-SUITE-R](../qa/uat/suites/row-policy-finance-scenario/suite.md) |
| REQ-030-002 | P2-2 | 需求 | P2 | 帮助中心体验 | S5.defer｜ | — | [Spec](../specs/lucy-20261031-help-center-experience-spec.md) · [Plan](../plans/lucy-20261031-help-center-experience-plan.md) |
| REQ-030-004 | P2-3 | 需求 | P2 | 运维控制面 W-B（语义发布） | S5.defer｜ | — | — |
| REQ-030-005 | P2-4 | 需求 | P2 | 客户升级 E2E 自动化 | S5.defer｜ | — | — |
| REQ-030-006 | P2-5 | 需求 | P2 | 升级候选验证环境 | S5.defer｜ | — | — |
| REQ-030-007 | P2-6 | 需求 | P2 | E2E 主线与旁线优化 | S5.defer｜ | — | — |
| REQ-030-008 | P2-7 | 需求 | P2 | 访问关系图 Spec 187 验收矩阵 | S5.defer｜ | — | [Plan](../plans/lucy-20261107-lucy-0-30-deferred-acceptance-execution-plan.md) |
| REQ-030-009 | P2-8 | 需求 | P2 | OIDC 功能合同验收 | S5.defer｜ | — | — |
| REQ-030-010 | P2-9 | 需求 | P2 | 语义整批恢复 SRR 验收 | S5.defer｜ | — | — |
| REQ-030-011 | P2-10 | 需求 | P2 | 运维控制面 W-A VOPS 验收 | S5.defer｜ | — | — |
| REQ-0125 | — | 需求 | P0 | 问询预算触顶不断用：上下文生命周期归 Agent（补强 P1-74／REQ-0122） | S5.func｜ | v0.35.0 | [正文](entries/REQ-0125-budget-continuity-agent-owns-context.md) · [Spec](../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md) · [Plan](../plans/lucy-20261128-question-budget-continuity-auto-escape-plan.md) · [收口](../reviews/2026-11-28-req0125-s5-closure-record.md) · [UAT PASS](../qa/uat/suites/budget-continuity/runs/2026-11-28-cursor-claude-budget-continuity.md) · [决议](../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| REQ-0124 | — | 需求 | P0 | 真明细拉数：禁止 group-by 技术填充（修订 P1-89 D9／OQ-4 终态） | S5.func｜ | v0.35.0 | [正文](entries/REQ-0124-true-detail-no-groupby-padding.md) · [Spec](../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) · [收口](../reviews/2026-11-28-req0124-s5-closure-record.md) · [UAT PASS](../qa/uat/suites/query-detail-escape/runs/2026-11-28-cursor-qde-true-detail.md) · [决议](../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| REQ-0119 | — | 需求 | P1 | 系统间 MCP 查数容量保留、大明细背压与开发者水位 | S5.func｜ | v0.35.0 | [正文](entries/REQ-0119-integration-mcp-capacity-backpressure.md) · [Spec](../specs/lucy-20261127-integration-mcp-capacity-backpressure-spec.md) · [Plan](../plans/lucy-20261127-integration-mcp-capacity-backpressure-plan.md) · [设计](../design/design-2026-11-27-integration-mcp-capacity-backpressure.md) · [UAT](../qa/uat/suites/integration-mcp-capacity/suite.md) |
| REQ-030-112 | P1-91 | 需求 | P1 | 语义层 overlay 发布通道冲突护栏与生命周期修复 | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261125-overlay-publish-guard-spec.md) · [Plan](../plans/lucy-20261125-overlay-publish-guard-plan.md) |
| REQ-030-111 | P1-90 | 需求 | P1 | Schema Manifest 按表追加与路径归一化 | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261125-schema-manifest-table-append-spec.md) · [Plan](../plans/lucy-20261125-schema-manifest-table-append-plan.md) · [收口](../reviews/2026-11-29-p190-s5-closure-record.md) |
| REQ-030-109 | P1-88 | 需求 | P1 | 敏感元数据工具可见性对齐与拒绝修复引导 | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md) · [Plan](../plans/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-plan.md) · [收口](../reviews/2026-11-29-p188-s5-closure-record.md) |
| REQ-030-108 | P1-87 | 需求 | P1 | 门禁速赢四项：Q1 CI 触发分支改 `lucy-v0.35`＋定时；Q2 正式性能基线迁出 `inbox/`；Q3 升级默认 MCP compat；Q4 升级保护语义快照 | S5.func｜ | v0.35.0 | [正文](entries/REQ-030-108-gate-quick-wins.md) · [Spec](../specs/lucy-20261130-gate-quick-wins-p187-spec.md) · [Plan](../plans/lucy-20261130-gate-quick-wins-p187-plan.md) · [收口](../reviews/2026-11-30-p187-s5-closure-record.md) · [审阅 §5.1](../reviews/2026-11-24-image-candidate-gate-review.md#51-速赢四项总账-p1-87每项可单独授权) |
| REQ-030-105 | P1-84 | 需求 | P1 | 公共首页与静态公开接口隔离（同进程；混压下入口仍可用） | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261124-public-entry-static-isolation-spec.md) · [Plan](../plans/lucy-20261124-public-entry-static-isolation-plan.md) · [收口](../reviews/2026-11-28-p184-s5-closure-record.md) |
| REQ-030-103 | P1-82 | 需求 | P1 | MCP 数据面执行舱壁与跨 Agent 故障隔离 | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261124-mcp-data-plane-isolation-ha-spec.md) · [Plan](../plans/lucy-20261124-mcp-data-plane-isolation-ha-plan.md) · [收口](../reviews/2026-11-29-p182-s5-closure-record.md) |
| REQ-030-097 | P1-76 | 需求 | P1 | YAML 产物禁 alias 治理（统一写出口＋静态门禁） | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261123-yaml-alias-free-artifacts-spec.md) · [Plan](../plans/lucy-20261123-yaml-alias-free-artifacts-plan.md) · [收口](../reviews/2026-11-29-p176-s5-closure-record.md) |
| REQ-030-100 | P1-79 | 需求 | P1 | 长追问题组（性能专用，≥20 轮单进程长链） | S5｜ | v0.35.0 | [Spec](../specs/lucy-20261123-long-followup-question-pack-spec.md) · [Plan](../plans/lucy-20261123-long-followup-question-pack-plan.md) · [收口](../reviews/2026-12-06-req030100-s5-closure-record.md) |
| REQ-0123 | — | 需求 | P1 | WebUI 设计系统强制落地：受限 UI 原语库、`lint:design-system` 门禁与新建页面蓝图 | S5.func｜ | v0.35.0 | [正文](entries/REQ-0123-design-system-enforcement.md) · [Spec](../specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md) · [收口](../reviews/2026-11-29-req0123-s5-closure-record.md) · [UAT 补证 PASS](../qa/uat/suites/design-system-enforcement/runs/2026-12-07-cursor-ds123-supp.md)（2026-12-07 前台分列计时补齐后沉降） |
| REQ-030-110 | P1-89 | 需求 | P1 | 语义层 source 写接口诚实响应与描述写入陷阱修复（增量：查数拉数不得强制业务 measures） | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261125-source-write-api-honesty-spec.md) · [Plan](../plans/lucy-20261125-source-write-api-honesty-plan.md) · [收口](../reviews/2026-11-28-p189-s5-closure-record.md) · [UAT 补证 PASS WITH FINDINGS](../qa/uat/suites/source-write-honesty/runs/2026-12-07-cursor-swh06-supp.md)（2026-12-07 SWH-06 PUT 耗时补齐后沉降） |
| REQ-030-102 | P1-81 | 需求 | P1 | 假活状态自愈与探针一致性（探针全绿、业务持续失败且不自愈） | S5.func｜ | v0.35.0 | [Spec](../specs/lucy-20261124-stuck-state-self-healing-spec.md) · [Plan](../plans/lucy-20261124-stuck-state-self-healing-plan.md) · [收口](../reviews/2026-11-29-p181-s5-closure-record.md) · [UAT 补证 PASS](../qa/uat/suites/self-healing/runs/2026-12-07-kscc-p181-supp.md)（2026-12-07 隔离栈真实假活＋前台页面就绪分列耗时补齐后沉降） |
