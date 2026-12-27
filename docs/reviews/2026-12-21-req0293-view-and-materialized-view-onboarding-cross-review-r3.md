# REQ-0293 视图与物化视图接入 — 第 3 轮（最终）对抗性复核

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（独立对抗性复核记录） |
| 复核对象 | [Spec v0.3-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.3-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) · [需求正文](../backlog/entries/REQ-0293-view-and-materialized-view-onboarding.md) |
| 上游记录 | [第 1 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r1.md) · [第 2 轮](2026-12-21-req0293-view-and-materialized-view-onboarding-cross-review-r2.md) |
| 评审方式 | Codex CLI 只读沙箱（`codex exec -s read-only`），独立会话，无运行代码改动 |
| 评审日期 | 2026-12-21 |
| 结论 | **退回修订**（5 阻塞／0 高／0 中；N1–N11 中 N5、N9 已闭合，其余部分闭合或未闭合） |
| 复评基线 | 修订后为 [Spec v0.4-draft](../specs/lucy-20261221-req0293-view-and-materialized-view-onboarding-spec.md) · [Plan v0.4-draft](../plans/lucy-20261221-req0293-view-and-materialized-view-onboarding-plan.md) |
| 授权轮次 | 委托人授权 3 轮以内；本报告为第 3 轮，第 4 轮未获授权 |
| 声明 | 只读评审；未改运行代码；未执行 SC；未终稿确权；未开发授权 |

## 1. 发现总表

| ID | 严重度 | 位置 | 源码事实与问题 | 处置（v0.4-draft） |
|---|---|---|---|---|
| B1 | 阻塞 | Spec §3.1／伪代码／SC-03 | MySQL、SQL Server 把「查询零行且无权限错误」等同于 `missing`；元数据可按账号权限过滤，零行不能证明不存在 | **已回写**：改为错误码／权限判定（1146／1044／1142／`has_*_privilege`／`HAS_PERMS_BY_NAME`），零行不再作为 `missing` 证据；SC-03 补「存在但不可见且零行」用例 |
| B2 | 阻塞 | Spec D8／伪代码／SC-08 | 只约束 `missing` 事件不足以消除用户可见误报：`diff.missing` 与 `notInLibrary` 仍由名称缺席产生，前端直接展示 | **已回写**：`diff.missing`／`notInLibrary` 只由确认 `missing` 产生；`unknown` 走 `objectStates`／`unknownObjects`，前端不得显示为删除 |
| B3 | 阻塞 | Spec 交互合同 E1–E9／SC-12；Plan T9–T10 | 当前组件无类型、证据来源、搜索与选中态；SC-12 又禁止改组件，T9 无法通过 | **已回写**：SC-12 白名单扩为 `types.ts`／`prepareSchemaStructure.ts`／`SchemaDiscoveryCells.tsx`／`ConnectionOverview.tsx`（类型展示、`UNKNOWN` 文案、类型筛选）；T9 明确最小前端实现＋真实浏览器 E1–E9＋计时 |
| B4 | 阻塞 | Spec D6／SC-04；Plan T4 | 指定路由不存在；实际为 `POST /api/catalog/assets/upload` 与 `POST /api/schema-manifests/:conn/:schema/tables`（`dryRun:false`） | **已回写**：主路径改用真实端点，显式 `dryRun:false`，并保留逐驱动手工步骤／BLOCKED 出口 |
| B5 | 阻塞 | Spec D5／伪代码／SC-05 | sidecar 结构 `entries[connectionId][schema]` 与伪代码 `entries[connection]` 不一致会覆盖同连接其它 schema；缺过期判据 | **已回写**：统一 `entries[connectionId][schema]`；补 24h／generation 过期判据与重建；SC-05 补多 schema、跨连接并发、损坏、过期、迟到写测试 |

## 2. N1–N11 闭合判定（第 3 轮）

| ID | 判定 | 残留（v0.3） | v0.4 处置 |
|---|---|---|---|
| N1 | 部分闭合 | 类型迁移不能实现交互合同的类型展示 | 已纳入最小前端实现（SC-12 白名单） |
| N2 | 部分闭合 | 多 schema 结构与过期判据缺失 | 已统一结构与 24h／generation 判据 |
| N3 | 未闭合 | 零行即 `missing` 的权限前提不足 | 已改错误码／权限判定 |
| N4 | 部分闭合 | 路由与预览→Manifest 转换未闭合 | 已改真实端点与 `dryRun:false` |
| N5 | 已闭合 | 设计闭合，未执行测试 | 保持 |
| N6 | 部分闭合 | 差异数组仍可暴露缺席 | 已收敛 `missing` 语义 |
| N7 | 部分闭合 | 第二梯队逐驱动基线未列 | 已在 SC-10 要求逐驱动断言，不可达记 BLOCKED |
| N8 | 部分闭合 | E1–E9 与禁改组件冲突；Q1–Q6 全未评 | 已解冲突；Q1–Q6 仍为 `未评`（S1 允许，S3 前必须转「通过」） |
| N9 | 已闭合 | — | 保持 |
| N10 | 部分闭合 | 三次窗口聚合、分母、运行时→静态矩阵映射未定 | 已在 D11 明确窗口、分母与降级动作；实现未验证 |
| N11 | 部分闭合 | 需求正文「按驱动」表述不一致 | 已逐驱动修正 |

## 3. 门禁与遗漏

- 本轮只判断能否提交 S2 终稿确权，不代替独立确权或后续开发、验收。
- SelectDB／Doris 目标版本 SQL、权限与耗时，PostgreSQL 物化视图、SQLite 实际运行库、KTX 编译及视图扫描均未核实；对应项保持 C 级或 BLOCKED。
- 第二梯队逐驱动基线、真实前台浏览器 E1–E9 与 API 分列计时、纯 MCP、权限及字段围栏回归均未执行；Plan 浏览器证据仍为「未执行」。
- 第 4 轮复核未获授权；v0.4-draft 的闭合需委托人另行确认或再开一轮独立评审。

## 4. 报告声明

本报告为只读评审；未修改任何文件，未改运行代码，未执行 git 写操作，未运行 Docker；SC 未执行；未终稿确权；未开发授权。
