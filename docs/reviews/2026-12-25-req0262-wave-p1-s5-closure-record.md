# REQ-0262 Wave P1 S5 收口记录（Wave P0+P1 功能合同闭环）

- **日期**：2026-12-25
- **分支**：`feat/req0262-decodenaming-wave-p1`
- **范围**：**Wave P1**（隐性传输与编译面：SC-02 HTTP 协议头双读双写与防走私、SC-03 会话/OIDC 双 Cookie 过渡与登出双清、SC-04 `/api/version` & `/api/health` `productVersion` 双写、SC-08 `_detail_row_count` 编译技术列中性化、SC-09 品牌正交不变性、SC-10 冻名基线对账与零锁表改名）。接续已合入的 Wave P0（PR `#236`），至此 `REQ-0262` `v0.45.0` 全部 P0+P1 合同条款（SC-01–SC-10）均已完成功能合同收口；Wave P2（SQLite 物理列等纯内部存储）按 Spec 留远期无锁演进，不阻塞本条收口。
- **结论**：**Wave P1｜UAT PASS（6/6 用例组、40/40 断言全 PASS）**；**`REQ-0262` 推进至 S5（Wave P0 PASS WITH FINDINGS + Wave P1 PASS；≠ 可上线）**

## 证据链

- Spec：[`docs/specs/lucy-20261212-system-contracts-decodenaming-spec.md`](../specs/lucy-20261212-system-contracts-decodenaming-spec.md)
- Plan：[`docs/plans/lucy-20261212-system-contracts-decodenaming-plan.md`](../plans/lucy-20261212-system-contracts-decodenaming-plan.md)
- 独立终审（S2）：[`docs/reviews/2026-12-25-req0262-s2-independent-review.md`](2026-12-25-req0262-s2-independent-review.md)
- Wave P0 收口：[`docs/reviews/2026-12-25-req0262-wave-p0-s5-closure-record.md`](2026-12-25-req0262-wave-p0-s5-closure-record.md)
- UAT 套件：[`docs/qa/uat/suites/req0262-system-contracts-decodenaming/suite.md`](../qa/uat/suites/req0262-system-contracts-decodenaming/suite.md)
- Wave P1 UAT 跑次：[`docs/qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-req0262-p1-lean/report.md`](../qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-req0262-p1-lean/report.md)

## 门禁与验证摘要

- `npm run typecheck`、`npm --prefix webui run build`：通过
- `node scripts/gates/lint-codename-freeze.mjs`：`codename-freeze: pass`（兼容窗内 34 项双读/双写旧头保持 1:1 对账，无新增、无 stale）
- `lint:spec`、`lint:spec-docs`、`lint:terminology`、`lint:ia-boundary`、`lint:design-system`、`lint:url-driven-input`、`lint:e2e-ledger`、`lint:inventory-stage`：全绿
- 新增与受影响单测：`req0262-wave-p1-contracts.test.ts`（16/16）、`req0262-wave-p1-headers.test.tsx`、`version-info.test.tsx`（16/16）、`oidc-single-sign-on.test.ts`（29/29）、`webui-session-revocation.test.ts`（21/21）、`webui-admin-auth.test.ts`（21/21）等全绿
- 隔离 Docker `demo` UAT（`lucy-req0262-p1-uat`）：`P1-01` 3/3、`P1-02` 17/17、`P1-03` 3/3、`P1-04` 8/8、`P1-05` 4/4、`P1-06` 5/5（全 PASS）
