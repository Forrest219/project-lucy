# Lucy Product Docs Index

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Product Docs Index |
| 文档类型 | Product Docs Index |
| 版本 | v0.10 |
| 撰写日期 | 2026-06-22；2026-07-06 v0.3；2026-07-24 v0.4（新增 WebUI 模块设计规范索引）；2026-07-26 v0.5（新增 WebUI 部署/连接体验升级 spec）；2026-09-29 v0.6（索引 Agent Live Report 设计）；2026-10-21 v0.7（索引 MCP Session 400 升级动作单与客户环境取证验收）；2026-10-23 v0.8（同步愿景 v1.6 定位引用与 §1.2 差异化主张）；2026-10-23 v0.9（索引发版列车流程 `docs/runbooks/lucy-release-train-workflow.md`） |
| 最近更新 | 2026-12-28 v0.10 增加用户故事与产品迭代入口 |
| 适用范围 | 产品评审、客户交付文档、管理员文档、用户文档、Agent 接入文档 |

## 产品迭代与用户价值

从[用户故事库](../stories/README.md)进入，结合[用户画像](user-personas.md)和[问题验证](spec-and-ledger-governance.md#problem-validation)判断投入。首例为 [LUS-001 从一次问数到每天复用](../stories/LUS-001-query-to-daily-analysis.md)。

## 1. Customer-Facing Guides

The customer delivery is headless. Customer-facing docs start with Docker Compose or the single-replica Helm path, customer configuration, Lucy MCP Proxy, Agent MCP client config, and smoke/eval evidence.

Lucy 面向企业 Data-for-AI，把数据与业务口径编译为模型无关的语义契约，为消费侧和治理侧 Agent 提供受治理的数据运行时。Agent Live Report 属于下游扩展。定位与取舍见[产品愿景](vision.md) §1、§5、§6，当前交付能力以专项合同和验证记录为准。

| Source | Purpose |
|---|---|
| `docs/governance/vision.md` | 产品愿景与长期定位（含平台数据飞轮） |
| [应用托管用户故事](../stories/LUS-005-agent-app-hosting.md) · [路线图](../roadmap/lucy-20261230-agent-app-hosting-roadmap.md) | [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md) · [四项补证复审](../reviews/2027-01-01-req0373-static-s2-recheck.md) · [静态准入复审](../reviews/2027-01-01-req0373-static-s2-gate.md) · [应用托管决策 v0.8](../design/design-2026-12-30-agent-app-hosting-decisions.md) · [Demo MVP](../roadmap/lucy-20261231-app-hosting-demo-mvp-checklist.md) · [Lite 准入评审](../reviews/2027-01-01-req0373-demo-lite-s2-readiness.md) · [A1](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [B1-a](../specs/lucy-20261231-named-sharing-spec.md) · [B1-b](../backlog/entries/REQ-0387-enterprise-sharing-governance.md) · [A3 交互增强](../backlog/entries/REQ-0399-interactive-snapshot-reports.md) · [范围复核](../reviews/2027-01-01-req0373-static-scope-review.md) · [技术合同](../design/design-2027-01-01-app-hosting-core-contracts.md)，共用托管能力，保留 Live Report 与 0304 原合同 |
| `docs/design/design-agent-live-report.md` | Agent Live Report 技术架构、演进与用户故事（v1.5；当前不拆 Spec / WO） |
| `docs/governance/project-overview.md` | 当前能力边界、目录索引和交付状态 |
| `docs/specs/lucy-platform-goal-checklist.md` | 产品化验收目标和边界 |

| Audience | Guide | Purpose |
|---|---|---|
| Admin | `docs/runbooks/admin-guide.md` | Deploy, continuously configure semantic-layer/wiki/evals/access, operate, upgrade |
| User | `docs/user-guide.md` | How business users ask governed data questions |
| Agent integrator | `docs/runbooks/agent-integration-guide.md` | MCP endpoint, bearer token, client config |
| Operator | `docs/runbooks/troubleshooting-guide.md` | Common failures and escalation packet |
| Security reviewer | `docs/runbooks/security-guide.md` | Token, ACL, audit, secrets, release gate |

## 2. Deployment And Release

| Guide | Purpose |
|---|---|
| `docs/runbooks/customer-deployment-guide.md` | End-to-end customer deployment, headless config package, operations |
| `docs/customer-deployer-quickstart.md` | Minimal customer installer guide for Docker deployment, Doris validation, and future `customer-config` maintenance |
| `docs/runbooks/customer-k8s-deployer-quickstart.md` | Minimal Helm installer guide for single-replica K8s deployment, Doris validation, persistence, and rollback |
| `docs/runbooks/customer-mcp-session-400-upgrade.md` | MCP Session 400 root cause, version comparison, upgrade action sheet and customer-facing brief |
| `docs/qa/uat/INDEX.md` | **测试台唯一 SOT**（suite＋最近跑次）。旧 `docs/uat/*` 仅为历史归档／重定向 |
| `docs/uat/uat-mcp-session-customer-verification.md` | （归档）Customer-environment evidence capture for the MCP Session fix — **not** the live UAT SOT |
| `docs/customer-ops-deployment-runbook.md` | Customer operations manager deployment, acceptance, monitoring, load-test evidence, rollback, and incident runbook |
| `docs/runbooks/deployment-docker.md` | Docker Compose details and `customer-config/` bind mount |
| `docs/governance/release-ci.md` | Release CI and KTX upgrade gates |
| `docs/governance/version-matrix.md` | Supported runtime and compatibility matrix |
| `docs/governance/test-layers-and-release-gates.md` | Runtime/platform/business eval gate split |
| `docs/runbooks/lucy-release-train-workflow.md` | Release train procedure: branch model, version cuts, merge and delivery stages, gate matrix, rollback |

## 3. WebUI Docs

| Guide | Purpose |
|---|---|
| `docs/webui/webui-impl-status.md` | Repository quality/productization reference; not a customer headless entry |
| `docs/webui/webui-module-guide.md` | Optional WebUI module reference for later productization |
| `webui/docs/06-navigation-ia.md` | Navigation and information architecture reference |
| `webui/docs/07-mcp-auth-proxy-spec.md` | MCP auth proxy technical spec |

## 4. WebUI Module Design Specs

Builder-facing technical designs that gate codex M-tickets. Spec is the source of truth; the WebUI module guide derives from these.

| Spec | Purpose |
|---|---|
| `docs/design/design-db-connection.md` | WebUI 连接管理模块（连接概览 / 表白名单 / 连通测试） |
| `docs/design/design-schema-onboarding.md` | WebUI schema onboarding 模块（M6：给已有连接追加 schema，ADR-11） |
| `webui/docs/design-system/21-patterns-docs-site.md` | 现行 `/help` 公开文档站设计规范（布局、字阶、目录、表格、代码块、搜索、响应式与验收） |
| `docs/design/design-system-handbook-help.md` | 历史 M15 Help Center 初始方案（全局 `?`、`/help`、上下文帮助抽屉；已被 21 取代视觉规范） |
| `docs/design/design-agent-live-report.md` | Agent Live Report 表面（架构、分期演进、用户故事；愿景飞轮人读出口） |
| `webui/docs/10-deployment-connection-ux-refresh.md` | WebUI 部署向导与数据库连接概览体验升级（交付闭环、指标语义、连接卡片、Add Schema 抽屉） |

## 5. Existing HTML Help Center

The existing HTML help center remains under:

```text
docs/user-guide/
  lucy-architecture-diagram.html   # product architecture overview (canonical)
  lucy-docs-flows.html             # ingestion + serving flows (canonical)
```

The Markdown guides above are the release-facing source of truth for productization work. The HTML help center can be regenerated or refreshed from these docs in a later documentation pass. In-app Help (`/help`) also surfaces the two architecture diagrams via `SYSTEM_HANDBOOK.md` §1.6.
