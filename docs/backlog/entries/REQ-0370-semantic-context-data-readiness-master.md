# REQ-0370：语义资产、上下文编译与数据就绪总纲

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文；L1 架构总纲统筹，不是功能 Spec |
| 稳定 ID | REQ-0370 |
| 类型 / 优先级 | 概念探索与设计治理 / P0（设计先行，新增第六份 L1 同级总纲；不入既有核心分母） |
| 阶段 | S0 |
| 目标版本 | —（架构总纲先行，具体运行实施由各专项 REQ 及其版本列车承接） |
| 日期 | 2026-12-30 |
| 来源 | 委托人确认全局总纲版图并分批补全。语义资产、上下文编译与数据就绪是 Lucy `Data for AI` 第一支柱与核心护城河，此前散落在 20+ 篇专项 Spec、`ktx-and-semantic-layer.md` 与 `database-support-matrix.md` 中，缺统一 L1 总纲收口跨域不变量 |
| 关联文档 | [语义资产、上下文编译与数据就绪总纲](../../design/design-2026-12-30-semantic-context-data-readiness-architecture-spec.md) · [产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) · [L0 产品蓝图与定位总纲](../../governance/vision.md) · [KTX 与语义层治理](../../governance/ktx-and-semantic-layer.md) · [数据库支持矩阵](../../governance/database-support-matrix.md) |
| 授权边界 | 2026-12-30 委托人批准全局总纲版图并分批补全。本条仅起草第六份 L1 同级总纲（`v0.1-draft`）并登记入产品架构框架；待跨域交叉核对与 S2 独立终审后升格 `v1.0`；**不修改既有语义层运行代码或已确权功能 Spec，不产生运行代码开发授权** |

## 目标与出口

建立第六份 L1 同级总纲——《语义资产、上下文编译与数据就绪总纲》，统一定义：

- **四类 Context Pack 权威资产模型与 Manifest / Overlay / 指标清单分层边界**；
- **十条语义与数据就绪不变量（`SEM-01`–`SEM-10`）**：涵盖净表修剪、Manifest 越界拦截、资产即代码与不可变产物、口径绑定与大表 `query_guard` 零上游拦截、表/指标双级消歧、语义聚合与原生明细直查双轨边界、物理新鲜度与漂移披露、多引擎实机认证与上游只读 API（通道 B）、KTX/Moz 外部边界、以及 `CertifiedQueryContract` 语义记忆与单源无联邦边界；
- **与权限、MCP、治理面、运行时拓扑及可观测总纲的跨域数据流接口**。

## 关键约束

- 严守 `AR-01` 唯一正文：各引擎实机支持等级仍以 `database-support-matrix.md` 为准，KTX 构建期补丁与部署细节仍以 `ktx-and-semantic-layer.md` 为准，具体字段与错误码仍归各专项 Spec。
- 严守 `PROD-03` 与 `PROD-04`：100% 只读数据源边界，Lucy × Moz 双引擎松耦合分工。

## 当前进度

2026-12-30 Batch 3 完成需求入池（`REQ-0370`）与[语义资产、上下文编译与数据就绪总纲 v0.1-draft](../../design/design-2026-12-30-semantic-context-data-readiness-architecture-spec.md) 起草。待跨域交叉核对、ADJ 差集登记与 S2 独立终审后升格 `v1.0`。无独立功能 Spec，阶段保持 `S0`。
