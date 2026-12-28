# REQ-0334 核心总纲纳入全局开发规范与持续校验

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0334` |
| 类型 | 工程治理 |
| 优先级 | P1（建议，跨版本工程治理，不入既有核心分母） |
| 阶段 | S3（v0.3 终稿已确权，2026-12-28 [独立终审](../../reviews/2026-12-28-req0334-s2-independent-review.md)，开发授权已获得，已集成 REQ-0335，待同提交验证） |
| 授权边界 | 2026-12-28 委托人明示授予 REQ-0334 S3 开发授权，按确权合同实施四批并验收。SC-10 另确认文档站断点。无运行导航变更或发布授权。 |

## 来源与背景

核查发现产品索引沿用旧愿景，部分 S5 文件的架构引用无法在原文定位，UI 全量范围与版本清单口径不一。开发者可以通过现有检查却未说明本次变更如何满足适用的总纲。

## 预期结果

1. 从开发入口、需求与版本取舍能追到[愿景](../../governance/vision.md)和批准记录，区分长期方向、当期范围和运行事实。
2. 按[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)核对 MCP、权限、治理面正文及裁定，修复失效引用，新增错误可被拦截。
3. [设计系统](../../../webui/docs/design-system/README.md)覆盖所有 WebUI 可见面，主导航覆盖清单、特殊页面、版本余量和验收证据各有明确依据。

## 非目标与边界

保留历史证据和现有授权。不得据此改排期、导航、样式、MCP 行为或权限。独立 Spec、评审和确权已完成，四批工程整改已获开发授权。见[工程验收](../../reviews/2026-12-28-req0334-engineering-acceptance.md)。

## 关联

[需求池](../README.md) · [Spec](../../specs/lucy-20261228-core-standards-spec.md) · [实施计划](../../plans/lucy-20261228-core-standards-plan.md) · [既有架构分工 REQ-0258](REQ-0258-permission-authorization-blueprint.md) · [UI 统一 REQ-0214](REQ-0214-lucy-0-45-ux-ui-unification.md)
