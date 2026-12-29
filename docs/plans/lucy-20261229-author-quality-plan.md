# 语义作者套件离线质量 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 工程维护 Plan / v1.0 |
| 状态 | S5｜2026-12-29 仅离线工程合同已收口，SC-01～05 [独立终审与工程验收](../reviews/2026-12-29-req0360-author-quality.md) |
| 稳定 ID | [REQ-0360](../backlog/entries/REQ-0360-author-quality.md) |
| 目标版本 | v0.45.1 |
| 增量复核 | [20261229.2 目录审查](../reviews/2026-12-29-req0360-directory-review.md) · [联验 BLOCKED](../reviews/2026-12-29-v0451-joint-acceptance.md)，原 S5 边界不变 |
| 版本依据 | 2026-12-29 委托人指定，见[排期记录](../backlog/entries/REQ-0360-author-quality.md#release-target) |
| 授权边界 | 仅仓内离线作者升级，不代签业务口径，不发布 |
| 验收 | [Spec](../specs/lucy-20261229-author-quality-spec.md) SC-01～05，lean 小批合成文件，无容器或共享卷 |
| 适用域 | 产品取舍 |
| 对齐依据 | [愿景 §1、5、6](../governance/vision.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |

## 目标

用同一套依据审阅新旧语义。

## 产品取舍

任务：治理方使用外部 Agent 起草配置并复核既有字段含义。

取舍：优先提供可离线复核的草稿及依据，不接管运行时选源或客户授权。

可验证结果：合成正例可用，错单位、错引用及未经确认的口径有独立诊断。

## v0.45.1 版本交接

[范围决定](../releases/v0.45.1-scope.md#decision)与[新增联验](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#author-joint)另行跟踪共同检索词、短用途说明、审查反例和目录读回。下文仅记录原离线工程的实施与验收。

## 开工前置

独立终审通过并登记授权。以 21e5b9b0a 的 .cursor/skills 四作者为维护源。对照静态 lint 放过占位和错单位的基线，先写失败测试。

## 实施步骤

增补业务 Skill 作者、只读审查器和示例，四作者按需调用。分别记结构、证据、引用与运行验证。依据独立提供，不从被审稿自动提取为真值。

## 验收

跑离线 CLI、现有分区检查、真实本地解析器和独立试用。无客户数据入库。证据落 docs/reviews，产品 UAT 与独立客户包维持原合同。

## 完成定义

五项逐项有可复验结果，未验证事项披露，不借此修改产品 UAT。

## 风险与回退

如有破坏兼容、错误放行或回写，停止推广并修复，必要时撤回本条作者文件与脚本变更。无数据迁移。

## 浏览器验证

不适用：只变更离线作者工具，无可见页面变更。
