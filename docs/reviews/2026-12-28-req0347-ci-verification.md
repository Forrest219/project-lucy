# REQ-0347 CI 基线同步验收

2026-12-28，工程合同 **PASS**。[Spec](../specs/lucy-20261228-req0347-ci-base-spec.md) · [Plan](../plans/lucy-20261228-req0347-ci-base-plan.md) · [独立终审](2026-12-28-req0345-0347-independent-review.md) · [PR #293](https://github.com/Forrest219/project-lucy/pull/293)。

| 验收 | 事实 | 判定 |
|---|---|---|
| SC-01 | [原失败](https://github.com/Forrest219/project-lucy/actions/runs/52285941158)的事件基线为 `ecc00558e`，平台拟合并树 `f9ea62866` 的父提交是 `a035c56c8` 与 `3c29c3615`。同一版本检查器对原值拒绝，对实际父链通过。仅同步开发分支不能保证排队事件与检出树一致 | PASS |
| SC-02 | `07b27b4d4` 同步主干，`e8d8ad24e` 在运行候选脚本前核对平台 SHA、合并引用、目标远端引用、事件 tip 和完整双亲，旧 base 必须为当前目标祖先。缺对象、目标被改写、非双亲或检出后又前移均阻断 | PASS |
| SC-03 | 原事件只读，仅在临时副本替换 base.sha。版本检查器及其依赖从已核实的目标树提取，缺可信检查器直接失败。未来版本、证据脱敏与名称冻结共享同一基线。保留 push 与 merge_group 行为 | PASS |
| SC-04 | 工作流合同 108/108，补充可信入口反例后的日常合同 44/44，未来版本 13/13。真实 [CI 52291261928](https://github.com/Forrest219/project-lucy/actions/runs/52291261928) 完成 20/20，含 ci-scope、spec-checks、workflow-contracts、spec-and-webui 与 ci-required | PASS |

## 复核边界

远端日志记录如下。该轮是相等分支，祖先滞后由历史事件和双亲重放验证。独立复核 independent_final 要求移除 PR 缺可信检查器时的回退，R2 通过。原先失败不改判。

`PR #293 event=70da7d2c9477c7c62832d9f94cfb548bdb4b5e01 verified=70da7d2c9477c7c62832d9f94cfb548bdb4b5e01 tip=0e62f0a835cde44468759de8956ba8459ace9317 merge=2d77ea30e70eebe0d1f6dc14009f8ba928b73398`

版本测试另有本机 Git URL 重写污染，影响两项审批夹具断言。旧失败输出可能包含本机敏感配置，原日志已脱敏，不在此复写。`a23518bb6` 在测试进程隔离 Git 全局及系统配置，显式核对夹具原点，失败仅输出固定信息。首次尝试的作用域过短，被模拟重写检出。该中间版本的测试还遇到临时库 git apply 挂起，停止该子进程后旧轮共 5 项失败，未采为通过。修正后合成无效域名重写与本机默认配置下 `release-consistency.test.mjs` 各 11/11，完整 `npm run lint:version-target:test` 37/37。未改发布脚本、审批匹配、目标版本或本机配置。远端 20/20 限于上列提交，后续夹具和文档提交另看 PR 实时结果。
