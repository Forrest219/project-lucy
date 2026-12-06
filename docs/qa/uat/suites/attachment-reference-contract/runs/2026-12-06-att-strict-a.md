# Run — 2026-12-06-att-strict-a — UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT（strict-a 轨：字段暴露台账取证臂）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`（REQ-0201，Spec/Plan/Suite v0.3-draft） |
| 执行 | 自动化编排 `scripts/uat/attachment-ref-uat.mjs --no-up --track strict-a --keep-stack`（复用 compat 栈，零重复构建） |
| 环境 | 同 compat 跑次（隔离 Docker lean 栈 `lucy-attachment-ref`） |
| 证据 | [`evidence.json`](2026-12-06-att-strict-a/evidence.json)、[`redline-git.txt`](2026-12-06-att-strict-a/redline-git.txt)、compat 轨 [`agent-run-notes.md`](2026-12-06-att-compat/agent-run-notes.md) |
| 总判定 | **PASS WITH GAP**（compat 同源 ATT-02 KNOWN_GAP 如实登记；ATT-EXP-STRICT 取证臂 PASS；≠ 功能合同收口；≠ 可上线） |

## ATT-EXP-STRICT 取证臂（本轨增量）

| 步骤 | 实测 |
|---|---|
| 发布 `_exposure/approval_attachment_ref.yaml` 台账（validate+publish） | accepted，`rel_20261206_094642…` |
| 发布批次终态 | `status=reindex_failed` |
| 查询面影响（实测探针） | `semantic-layer/att-approval/_exposure/approval_attachment_ref.yaml: composeOverlay: overlay for 'approval_attachment_ref' has unhandled keys [version, source, excluded_columns, updated_at]...`——**wave-B 型平台缺陷在 lucy-v0.40＋KTX 0.16.0 完整复现** |
| 恢复 | restore（绑定 previewId/planDigest）`restore-sent` ＋ 强制 reindex `ok` ＋ 复测 `attachment_count` 返回 4 行——查询面恢复 |
| 判定 | **PASS**（GAP 证据按预期采集且栈自动恢复；该证据即是落点修复 Spec 的复测输入） |

## 结论与落位

- 台账落点（`semantic-layer/<conn>/_exposure/`）在本分支依然是打挂整连接的发布即失败形态；**ATT-02 隐藏列「不暴露」子断言在修复落地前无法通过**，compat/strict-a 两轨均如实记 FAIL(KNOWN_GAP)；
- 修复 Spec：`docs/specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md`（v0.1-draft，未授权实现）＋历史证据 `semantic-source-field-exposure/runs/2026-11-14-claude-macmini-p0-wave-b.md`；
- 其余 14 用例与 compat 全等 PASS（ATT-13 join 臂同记 NOT_SUPPORTED 附 fanout 守门原文；ATT-14 为 INFO，实测证据在 compat 目录）。
