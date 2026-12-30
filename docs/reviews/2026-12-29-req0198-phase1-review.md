# REQ-0198 Phase 1 增量复审

2026-12-29，基线 `origin/main @ 05c2a5c58`。范围为[需求](../backlog/entries/REQ-0198-governed-semantic-data-api.md)、[Spec v1.1](../specs/lucy-20261206-governed-semantic-data-api-spec.md)、[Plan v1.1](../plans/lucy-20261206-governed-semantic-data-api-plan.md)。[v1.0 历史终审](2026-12-25-req0198-s2-incremental-review.md)仅作原范围依据。未获开发授权，UAT NOT RUN。

## 独立终审与修订

委托人确认两项能力同时进入 Phase 1。Codex CLI 在独立只读会话中审阅差异。首轮结论为需修订，下列三项均阻断原稿。

| 问题 | 修订依据和复核方法 |
|---|---|
| 原执行图只有 KTX，无法解释 MySQL 的重复物理行 | §2、§3 和 T7 按已发布明细适配与语义执行分流。对照 [REQ-0267](../backlog/entries/REQ-0267-mysql-detail-duplicate-preservation.md) 的 12 行变 11 行反例，SC-10 核对原始行重数，语义分支出现折叠时 REST 拒绝，纯 MCP 保持原披露。 |
| 把目录浏览和字段读取混为同一权限 | §2.4、SC-01、T2 分开校验目录浏览、单源定义和查询权限。仅目录权仍能列目录，不能由此发现字段和分页键。SC-12 覆盖拼权拒绝、完整分支合成与授权扩大后的旧游标。 |
| 仅声明主键不足以证明不可变 | §2.4、T8 要求生效目录、物理键与有期限的源方稳定键声明一致。SC-11–13 覆盖缺失、撤回、过期、重启及动态写入。源方违反声明无法完全检测，结果仅承诺逐页读取。 |

[双语言分片记录](../qa/uat/suites/integration-mcp-capacity/runs/2026-12-02-codex-imc-client-pressure.md)支持超单页任务。不能据此推断通用快照、接入节省或用户频率。验收对照两端手写边界和恢复步骤，静态集合漏重即退回，不以限流或不支持替代合法取数。

**第二轮结论为 READY。** 修订后由另一只读 Codex CLI 会话对照首轮意见独立复核，确认三项阻断均闭合，两条建议已采纳，未发现新增实质阻断。v1.1 完成 S2 终稿确权，未授予 S3 开发权限。

## 适用性复核

- 按[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) v1.0 核对 MCP v0.10-draft 与 ADJ-004／005、权限 v1.0 的完整授权分支和发送屏障、治理面 v1.1 的生效和预算。无新增 MCP 工具或导航。保留 v1.0 协议签发、Q1–Q4 和 E1–E32，不承诺额外端点、SQL 或取全。
- 画像逐面见 Spec。问数方增加逐页取数，报告面不变。治理方沿用已有权限，管理层可对账。运维方增加稳定键声明维护，按最差子面判 P3 ↓，触发产品级复核。缺声明仍可启动并执行原 MCP 与有界明细，SC-11、12、14 验证补偿与恢复，若破坏原路径则退回。未发现遗漏画像。
- 需求、配对文档和索引沿用原编号。无新增命令、术语或 WebUI 变更。实际开发后的浏览器、专项 MIP、双语言与隔离验收见 Plan。当前不登记实测结论。0.46 仍为弹性目标，估时增量需在排期时核算。

## 文档检查

Spec、Plan、路线图分别执行 `node scripts/lint-spec-docs.mjs --file` 通过。`npm run lint:inventory-stage`、`npm run lint:spec-suite` 和 `git diff --check` 通过。测试台检查仅核对登记，229 条勾连无违规，存量 UAT 告警 36 条，不计为本需求实测。
