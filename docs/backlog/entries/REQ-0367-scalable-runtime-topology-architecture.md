# REQ-0367：可扩展运行时拓扑与进程角色架构总纲

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文；架构总纲与实施套件统筹 |
| 稳定 ID | REQ-0367 |
| 类型 / 优先级 | 需求 / P0（架构总纲底座，跨版本演进；不入既有核心分母） |
| 阶段 | S1（以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | —（跨版本 Wave 0–3 分波次演进，具体实施由对应波次承接） |
| 日期 | 2026-12-30 |
| 来源 | 委托人确认：WebUI、MCP 问询、Semantic Data API、应用/看板托管、Moz 数据治理与调度均为高资源消耗负载，需参考 Tableau Server 进程角色分治思路，提前布局“中小企业单机起步 → 万表大企业横向集群扩展”的可扩展技术架构，作为全局第四份同级总纲以支撑完整飞轮效应 |
| 关联文档 | [可扩展运行时拓扑总纲](../../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) · [Spec](../../specs/lucy-20261230-scalable-runtime-topology-spec.md) · [Plan](../../plans/lucy-20261230-scalable-runtime-topology-plan.md) · [UAT](../../qa/uat/suites/req0367-scalable-runtime-topology/suite.md)（NOT RUN） · [交叉核对](../../reviews/2026-12-30-req0367-topology-master-cross-review.md) · [ADJ-015–018](../../governance/arch-decisions.md) · [产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) |
| 授权边界 | 2026-12-30 委托人批准增设为第四份同级总纲、批准 10 项交叉核对修正与 `ADJ-015`–`ADJ-018`，并指令升级 Spec 套件。当前套件处于 **S1｜v0.1-draft**，尚未完成 S2 独立终审与确权；**不构成任何运行代码开发、部署配置变更或导航变更授权** |

## 目标与出口

建立与 MCP 能力体系总纲、权限与授权体系总纲、治理面统一架构合同同级的第四份全局总纲——《可扩展运行时拓扑与进程角色架构总纲》，统一定义：

- **五类标准进程角色**：`gateway` / `control` / `query` / `worker`（Backgrounder） / `workspace`；
- **八条架构不变量（`TOPO-01`–`TOPO-08`）**：单镜像多角色、在线消费与后台重任务物理隔离、计算节点无状态 + `StateStore` / `ArtifactStore` 双层存储抽象、不可变版本化编译产物分发、跨节点撤权即时屏障、基于数据库租约的零协调器调度、守住 `2C/4Gi` 单机起步底线、故障单向隔离；
- **三档渐进式部署拓扑（T1 轻量单机 → T2 分离增强 → T3 万表集群）**与 Wave 0–3 演进路径。

本条仅统筹全局运行时拓扑总纲与跨域对齐，不承接单个运行功能实现或 UAT，不改变既有三份总纲及 `REQ-0198`、`REQ-0304`、`REQ-0318` 等条目的现行阶段与批准范围。

## 关键约束

- 新增总纲按[产品架构框架 §5](../../roadmap/lucy-20261212-product-architecture-framework.md) 登记并保持与既有三份总纲边界正交，不以新稿覆盖已确权合同。
- 权限总纲 §1.1 单实例边界、撤权延迟窗口与集群态一致性等差集，须在后续交叉核对中逐条登记至 [ADJ 台账](../../governance/arch-decisions.md) 并经独立终审确权。
- 严守 `TOPO-07`：不得为兼容集群态抬高中小企业 T1 单机档起步门槛（维持 `2C/4Gi` 单容器 + SQLite + 本地卷零外部依赖）。

## 当前进度

2026-12-30 已完成总纲 `v0.2-draft`、三总纲[交叉核对](../../reviews/2026-12-30-req0367-topology-master-cross-review.md)、[`ADJ-015`–`ADJ-018`](../../governance/arch-decisions.md) 登记，并升级为完整 **S1 Spec 套件**（[Spec](../../specs/lucy-20261230-scalable-runtime-topology-spec.md) v0.1-draft · [Plan](../../plans/lucy-20261230-scalable-runtime-topology-plan.md) v0.1-draft · [UAT](../../qa/uat/suites/req0367-scalable-runtime-topology/suite.md) NOT RUN）。后续待 S2 独立终审与确权、以及按波次（Wave 0 起步）申请 S3 开发授权。
