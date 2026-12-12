# REQ-0149 Schema Manifest 度量边界与语义执行门禁逃生（P0-1 收口）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0149` |
| 类型 | 事故修复 |
| 优先级 | P0（`v0.42.0` 生产止血核心；原 P1，2026-12-11 结合生产工单 P0-1 提级） |
| 阶段 | S5（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.42.0` |
| 关联制品 | [Spec v1.0](../../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [Plan v1.0](../../plans/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-plan.md) · [终稿确权评审](../../reviews/2026-12-11-req0149-req0208-final-review.md) · [UAT 套件](../../qa/uat/suites/semantic-execution-gate-escape/suite.md) |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。开发授权已获得（2026-12-12）；按 v1.0 Plan 实施 |

## 来源与背景

1. **既有边界缺陷（2026-12-01 ksc 现场）**：所有者执行层重载已是 `succeeded`／`verified`，`lucy_read_source` 描述已更新，但写入 Schema Manifest（`semantic-layer/<connection>/_schema/<schema>.yaml`）条目里的 `measures`／`segments` 永远不会进入 KTX 问数编译；唯有移入独立 overlay 源文件（`semantic-layer/<connection>/<source>.yaml`）才可问到。`webui/server/semantic-execution-settle.ts` 中 `retrySemanticExecution` 无法使 manifest-only 度量转为 `confirmed`。
2. **2026-12-11 生产工单 P0-1 故障升级**：客户生产环境（`ktx 0.16.0`，Admin `8276`，MCP `8277`）出现两张高价值核心表（`sql_server.BIDW.dwd_cost_gpu_server_price_info_dtl`、`sql_server.BIDM.hs_sy_cost_jt_gpu_dtl`）被 `semantic_execution_stale` 永久锁死。运维依次执行 `POST /api/admin/mcp-runtime/reload`、`POST /api/catalog/reload`、`POST /api/admin/mcp-runtime/canary` 均返回 `200`/通过，但 KTX 侧 `config.updatedAt` 仍停留在 `2026-12-09T13:18:48`（digest `e4e7852c…`），门禁既无法定位根因，也没有安全的管理员恢复／逃生路径。

## 期望方向

在**不修改 KTX 源码**的前提下，将「Schema Manifest 度量入口封堵」与「`semantic_execution_stale` 门禁可观测及安全逃生」合为一个完整的功能合同：

1. **发布前置封堵（源头防锁死）**：语义正式发布校验统一拦截 Schema Manifest 条目中的业务语义字段（`measures`／`segments`／`grain`），与连接页上传既有 `OVERLAY_FIELD_IN_MANIFEST` 规则对齐，避免资产静默落入“发布已接受但问数永久未确认”的死态。
2. **门禁可观测与根因拆解**：提供只读诊断视图，精确返回每个 `stale` 源的阻断原因（如 `manifest_measure_unsupported`、`ktx_config_digest_lag`、`reload_unverified`）、当前 `.ktx-ui/semantic-execution-stale.json` 快照与 KTX 实际 `config.updatedAt`／digest 对账结果。
3. **管理员安全逃生路径**：在 `reload` 经验证确实消费新配置，或管理员确认已修复/移除不可执行度量后，提供带审计留痕的受控重核与显式解除接口，打破「reload/canary 全绿但 stale 永不解除」的死锁，同时保持 fail-closed 原则（未通过实测校验不得静默清零）。

## 边界

- 与 [REQ-0148](REQ-0148-semantic-publish-execution-reload.md) 分工：REQ-0148 负责发布后执行层重载与 stale 置位门禁；本条负责源头拦截不可执行的 Manifest 度量、stale 诊断可观测与受控逃生恢复。
- 与 [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md)／[REQ-0235](REQ-0235-semantic-generation-observability-fix.md) 分工：不触碰发布权威链（serving generation）与 `ops-evidence` 就绪态修复。
- 不改 KTX 源码；不改 WebUI 一级/二级导航 IA。

## 2026-12-12 CR 修复补充

- 委托人已批准修复 0.42 相对 main 的 CR 发现：R1 stale 门禁并发覆盖、R6 同一 Manifest 后续违规表绕过风险确认。
- 执行与证据：[0.42 CR 修复记录](../../reviews/2026-12-12-v042-cr-fixes.md)。本轮仅代码修复、定向自动化和 CR，不构建镜像，不新增 UAT／上线通过主张；不改既有阶段码。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P0-1）
- 历史取证：`Inbox@Projects/20261201-1043-lucy-ksc-audit-trace.md` §5；`Inbox@Projects/20261201-1123-lucy-semantic-publish-ktx-reload-gap.md` §9
