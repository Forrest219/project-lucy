# REQ-0262 Wave P0 S5 收口记录（Scoped：PASS WITH FINDINGS）

- **日期**：2026-12-25
- **分支**：`feat/req0262-decodenaming-wave-p0`
- **范围**：**仅限 Wave P0**（P0-B Eval Schema 双读单写 + P0-A 内置角色/遥测连接 ID v2→v3 迁移与 `v3→v2` 回滚 + 网关错误信封枚举核对）。Wave P1/P2 留后续独立 PR，需求池总阶段保留 `S2｜` 或注明 Wave P0 已收口。
- **结论**：**Wave P0｜UAT PASS WITH FINDINGS**（9/10 用例组全 PASS；`DEC-04` 冲突夹具在无 WAL 的临时目录先行触发 `BUILTIN_ID_ACCESS_RECOVERY_REQUIRED` fail-closed 且原文件未改，精确 `BUILTIN_ID_CONFLICT` diff 由单测覆盖；≠ 可上线）

## 证据链

- Spec：[`docs/specs/lucy-20261212-system-contracts-decodenaming-spec.md`](../specs/lucy-20261212-system-contracts-decodenaming-spec.md)
- Plan：[`docs/plans/lucy-20261212-system-contracts-decodenaming-plan.md`](../plans/lucy-20261212-system-contracts-decodenaming-plan.md)
- 独立终审（S2）：[`docs/reviews/2026-12-25-req0262-s2-independent-review.md`](2026-12-25-req0262-s2-independent-review.md)
- UAT 套件：[`docs/qa/uat/suites/req0262-system-contracts-decodenaming/suite.md`](../qa/uat/suites/req0262-system-contracts-decodenaming/suite.md)
- UAT 跑次：[`docs/qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-req0262-lean/report.md`](../qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-req0262-lean/report.md)

## 门禁与单测

- `eval-schema-alias.test.ts`：16/16 PASS
- 内置 ID 迁移/回滚/双 ID 运行时测试 + 601 backend + 237 frontend tests：PASS
- 隔离 Docker `demo` UAT：`DEC-R0` 3/3、`DEC-01` 9/9、`DEC-02` 3/3、`DEC-03` 9/9、`DEC-05` 6/6、`DEC-06` 4/4、`DEC-07` 5/5、`DEC-08` 2/2、`DEC-09` 3/3。
