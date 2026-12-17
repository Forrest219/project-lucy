# UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP — Schema Manifest 新增表追加与单表语义只读 MCP

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0264 · [Spec](../../../../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) · [Plan](../../../../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) |
| 当前判定 | **NOT RUN** · v0.2-draft，套件初稿已登记，未执行（未获开发授权） |
| 必做面 | MCP · API · strict · Docker lean |
| 性能 | `mip exempt` · 本套件验证无头语义只读与 create-only 追加控制面主路径，不主张问数热路径性能 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，准备四类身份（持 `allow.ops` semantic 读写 grant 的 Ops Agent、仅持只读 grant 的 Ops Agent、无 grant 或仅系统运维包 Agent、对照 Explorer 问数 Agent）及目标连接既有 Schema Manifest。
2. **授权隔离与四视图只读（SC-01～SC-03）**：验证 `tools/list` 可见性与跨连接/跨 grant 拒绝，执行 `gov_source_semantic_get` 的 `list`/`detail`/`history`/`diff` 四视图（零客户库连接开销、超限诚实截断、不存在返 `not_found`）。
3. **两段式追加、锁内复核、幂等与回归保护（SC-04～SC-12）**：执行 `gov_schema_manifest_apply` 的 `dry_run: true → commit` 闭环，验证 `P1-90` 重复表名拒绝/schema 规范化/shadow 告警、预演后变更或撤权的锁内拒绝、同 `idempotency_key` 重放与异参冲突、`config_change_log` 归因、对照 Explorer 零回归与不隐式扩权、写权转换不变量及既有 REST/`lucy_ops_source_import` 回归。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| OSM-01 | SC-01 | 仅持有效 `allow.ops`（`semantic` + 显式 `connection_id`）可见对应工具；无 grant/系统运维包/`*` 不可见且直调拒绝 |
| OSM-02 | SC-02 | 读写分授：仅只读 grant 可调 `gov_source_semantic_get`、调 `gov_schema_manifest_apply` 被拒；跨连接拒绝零泄露 |
| OSM-03 | SC-03 | `gov_source_semantic_get` 四视图正常返回，零客户库连接开销，超限披露 `truncated: true`，不存在返 `not_found` |
| OSM-04 | SC-04 | `dry_run: true` 零磁盘写入并返 `plan_id`/`confirm_digest`；提交后落盘且可被复读及 `lucy_ops_source_import` 更新 |
| OSM-05 | SC-05 | 完整继承 `P1-90`：重复表名拒绝（create-only）、schema 大小写规范化、`standalone` shadow 告警如实透出 |
| OSM-06 | SC-06 | 预演后 Manifest 变更或撤权导致 `confirm_digest`/权限失配时，锁内拒绝且零业务写入 |
| OSM-07 | SC-07 | 同 `idempotency_key` 同参重放不重复追加、异参拒绝；持久化或 reload 失败如实披露 `persisted`/`runtime_ack` |
| OSM-08 | SC-08 | 审计落盘 `config_change_log` 与 `/admin/ops-steps`，记录 `source=mcp`、`actor`、`delegated_from` 与规范工具名 |
| OSM-09 | SC-09 | 追加新表并 reload 后，对照 Explorer 原查询 100% 成交且未隐式获得新表读取权 |
| OSM-10 | SC-10 | 按 `REQ-0161 §5.2.1` 验证写权转换三路径；Ops 角色不得自签写权 Token |
| OSM-11 | SC-11 | 既有 REST `POST /api/schema-manifests/:conn/:schema/tables` 与 `lucy_ops_source_import` 回归正常 |
| OSM-12 | SC-12 | 全量工具名与入参严格 `snake_case`（无新增 `lucy_ops_*`）并符合术语规范 |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留脱敏 MCP 报文、磁盘 Manifest 变更前后快照、审计记录与对照 Explorer 查询真值。逐项全过且清理完成才可登记 PASS。
