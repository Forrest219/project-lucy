# REQ-0362 企业 OIDC 单点登录与 MCP OAuth 授权

| 元数据 | 内容 |
|---|---|
| 类型 | 需求 · [常青需求池](../README.md#scope-errata-20261228) |
| 目标版本 | v0.50.0 |
| 优先级 | P0 核心主线 · [执行范围、容量与五波计划](../../roadmap/lucy-20261229-v050-enterprise-oauth-roadmap.md) · [Moz 实施计划](https://github.com/Forrest219/project-moz/blob/main/docs/plans/2026-12-29-v050-enterprise-oauth-plan.md) |
| 阶段 | S2｜v1.0 终稿已确权，未授权开发 · [独立终审](../../reviews/2026-12-29-enterprise-oauth-final-review.md) |
| 授权边界 | 2026-12-29 委托人指定两仓入池和架构及 Spec 套件设计。定稿后委托人确认 P0 排序与跨仓实施计划。未授权开发、联调或发布。 |

## 来源与背景

- 任务：员工用既有身份从 Agent 访问授权数据，平台团队集中管理接入，自动化完成交接与回传。
- 证据：[WebUI 合同 D01～D03](../../specs/lucy-20261025-v0p25-oidc-single-sign-on-spec.md) 已有 OIDC 预绑定，[MCP 身份解析](../../../webui/server/proxy/identity.ts) 仍匹配配置凭据。若同一员工仅通过现行企业登录即可获得目标受限、可撤销的 MCP 授权，应缩减改造。现有合同隔离两域，尚无客户实跑数据。
- 决定：继续设计。以同一用户、数据和角色对照旧凭据与企业授权，验证免手工分发、无权限漂移、服务轮换不中断。兼容清单待按版本实测。

## 任务与依据

[愿景](../../governance/vision.md) §1、§5、§6 与[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)要求保障消费侧、治理侧 Agent 和单组织私有化。企业身份源可选，保留纯 MCP、本地恢复与现有数据授权。

## 期望方向与边界

员工在支持 OAuth 的宿主以企业账号登录，无需 WebUI 管理员身份。管理员启用前可核对身份、范围和回退路径。未绑定、错受众、已撤权请求不得读数。

Lucy 调用加工服务与 Moz 回传暂存分别授权。保留模块开关和审批。不自研身份平台，不自动建号、同步组发权或新增 Moz MCP Server。

[REQ-0210](REQ-0210-enterprise-identity-and-delegated-governance.md) 保留组织生命周期和业务域委派范围。本项只承接认证、服务身份及其撤销。衔接 [移交](REQ-0248-moz-handoff-export.md)、[暂存](REQ-0249-moz-publish-staging-and-acl-prefill.md)、[新鲜度](REQ-0250-moz-freshness-and-unified-journey.md)。

## 关联

[第二轮独立 CR](../../reviews/2026-12-29-enterprise-oauth-cr2.md) · [统一架构](../../access-control/enterprise-oauth-architecture.md) · [Spec](../../specs/lucy-20261229-enterprise-oauth-spec.md) · [Plan](../../plans/lucy-20261229-enterprise-oauth-plan.md) · [联合验收](../../qa/uat/suites/req0362-enterprise-oauth/suite.md) · [Moz 需求池](https://github.com/Forrest219/project-moz/blob/main/docs/roadmap.md#enterprise-oauth) · [US-058～060](https://github.com/Forrest219/project-moz/blob/main/docs/stories/v0.50.0.md) · [SPEC-017](https://github.com/Forrest219/project-moz/blob/main/docs/specs/spec-017-enterprise-oauth.md)
