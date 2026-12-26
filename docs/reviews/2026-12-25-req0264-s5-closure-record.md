# REQ-0264 S5 功能合同收口记录

| 字段 | 记录 |
| --- | --- |
| 稳定 ID | `REQ-0264`（Schema Manifest 新增表追加与单表语义只读 MCP：`gov_schema_manifest_apply`、`gov_source_semantic_get`） |
| 日期 | 2026-12-25 |
| 开发分支 / PR | `feat/req0264-schema-manifest-mcp` · PR #242（实现 `0974d46d` + 复测修复 `1bfc9109`） |
| 候选镜像 | `project-lucy:uat-req0264-1bfc9109`（`sha256:83efcb46b7ecd3e2197744e7f64f5698354a2c2d85c99543240d8d9140141a6b`，`gitDirty=false`，KTX `0.16.0`） |
| 测试台套件 | [`UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP`](../qa/uat/suites/ops-schema-manifest-mcp/suite.md) |
| 跑次证据 | [首轮跑次（`0974d46d`）](../qa/uat/suites/ops-schema-manifest-mcp/runs/2026-12-25-req0264-lean-day0/report.md) · [复测跑次（`1bfc9109`，59/59 PASS）](../qa/uat/suites/ops-schema-manifest-mcp/runs/2026-12-25-req0264-lean-day0-rerun/report.md) |
| 综合判定 | **S5｜UAT PASS WITH FINDINGS 已收口**（功能合同收口；≠ 可上线；≠ 替代发布取证） |

## 1. 交付与验收摘要

1. **代码与独立 CR**：完成 Steps 1–4 全部实现（控制面注册、ACL `roleOpsToolNames(role, configuredConnectionIds)` 同源、`gov_source_semantic_get` 四视图只读、`writeSchemaManifestAppendLocked` 无锁内层拆分、C4.9 锁内复核、Split Runtime `dataPlane`、单归口 `mcp:gov_schema_manifest_apply` 审计及 `/admin/ops-steps` 记账）；两轮独立 CR 均通过并闭环全部 Minor/边缘项。
2. **自动化与门禁**：`tsc --noEmit` 0 错误；新增单测 29/29 PASS；33 个关联回归套件 489/489 PASS；`lint-spec`、`handbook-tool-surface`（43 tools）、`lint-codename-freeze`、`lint-terminology`、`lint-spec-suite`、`test:ci-workflow-contracts` 全绿。
3. **隔离 Docker `lean` Day-0 UAT**：
   - 首轮（`0974d46d`）通过 10/13（含对比基线 `c902d0d1` 的 `mip local` 10 轮交替对照：Explorer `data_query_run` p50 `+18.34%` / p95 `+12.03%`，0% 错误率，在 20% 红线内），检出 F-05/F-04/F-03/F-02。
   - 修复提交 `1bfc9109` 后复测 **59/59 全项 PASS**：`OSM-09 / F-05`（`source_ambiguous` 写前拦截、零写盘、Explorer 10/10 正常）、`OSM-08 / F-04`（`/api/admin/ops-steps` 记录 `write_config`/`catalog_reload`/`policy_commit` + `config_change_log` 单源）、`OSM-07 / F-03`（跨操作人同/异参均返 `ops_idempotency_actor_mismatch`）、`OSM-06 / F-02`（C1 计划级拒绝含 `persisted:false, runtimeAck:false, next_action:"re_preview"`）全部实栈闭环。
   - 清理核验：临时 Token 全部撤销、配置还原、`docker compose down` 保卷、0 残留容器、脱敏无泄露。

## 2. 保留非阻断 Finding

- **`G-01`**：写后管线（`reloadCatalog`/`validateSource`/`applySharedSemanticLegality`）故障注入与 Split Runtime `pending_activation` 由 Vitest 单测覆盖，隔离 `lean` 生产镜像无测试注入开关未做实栈注入。
- **`F-01`**：公共 MCP 失败信封将 `ops_not_granted:<tool>` 归一为 `ops_not_granted`（完整码保留在 `access_log.error_detail`），属既有公共信封行为。
