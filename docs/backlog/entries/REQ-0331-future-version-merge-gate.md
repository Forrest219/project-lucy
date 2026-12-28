# REQ-0331 未来版本合并门禁（PR 目标版本高于主干 VERSION 时默认拒绝）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（工程门禁；不改产品运行代码） |
| 稳定 ID | `REQ-0331` |
| 类型 | 工程治理 |
| 优先级 | `P1`（工程门禁，不入核心分母） |
| 阶段 | S3｜实施中（门禁脚本、CI 接线与单测） |
| 目标版本 | —（常青治理，服务后续版本列车） |
| 授权边界 | 2026-12-28 委托人授权立即实施：以 `main` 当前 `VERSION` 为基线，PR 目标版本高于当前 `major.minor` 时默认拒绝合并，须人工确认；范围限工作流、门禁脚本、测试与治理文档。 |

## 来源与验收

- 背景：0.45 主干上出现过目标版本为 `v0.46.0` 的分支（PR #278）；现有 `ci-scope`／`lint:version-target` 只校验版本投影与发布一致性，缺少「未来版本合并」默认拒绝门禁。
- 门禁：`scripts/gates/future-version-merge-gate.mjs` 读取 base `VERSION` 与 PR 引入／改动的目标版本声明（Spec／Plan「目标版本」元数据、目标版本表格列、`docs/releases/vX.Y.Z-scope.md`、根 `VERSION`、分支名中带 `v`／`V` 前缀的版本 token），目标 `major.minor` 高于 base 时失败。
- 接线：作为 `spec-checks` 步骤运行于所有 `pull_request`；`spec-checks` 失败会使必检 `spec-and-webui` 失败，从而默认阻断合并；`ci-required` 同步失败。
- 人工确认：白名单账号提交对当前 head 的 `APPROVED` review（`commit_id` 等于 head），或评论独立一行 `APPROVED: future-version <当前完整 head SHA>`；确认绑定当前 head SHA，新提交自动失效。白名单默认取仓库所有者，可用仓库变量 `FUTURE_VERSION_APPROVERS` 覆盖；单所有者仓库允许作者本人显式确认。判定逻辑与反例见 `scripts/gates/future-version-merge-gate.test.mjs`。
- 文档：规则见 [`DEVELOPMENT.md`「未来版本合并门禁」](../../governance/DEVELOPMENT.md#future-version-merge-gate)；CI 合同见 [`release-ci.md`](../../governance/release-ci.md)；命令见 [`test-layers-and-release-gates.md`](../../governance/test-layers-and-release-gates.md)。

## 关联

- 工作流：`.github/workflows/lucy-ci.yml`
- 脚本：`scripts/gates/future-version-merge-gate.mjs`
- 单测：`scripts/gates/future-version-merge-gate.test.mjs`
- 审核：[Codex CLI 三轮交叉审核与 CR](../../reviews/2026-12-28-req0331-future-version-merge-gate-cr.md)
