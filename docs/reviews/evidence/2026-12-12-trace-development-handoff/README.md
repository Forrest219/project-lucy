# Trace 开发交接文档快照

这里保存本次Spec补件的可复查交接附件；不含运行代码、凭据、镜像或新UAT结果。

- `document-set.json`：代码基线、每个独占文档的字节数/SHA-256、共享索引的受控片段及补丁摘要。
- `document-set.patch`：独占文档的完整差异与共享索引仅本批行的差异；不复制其他会话的未提交需求。
- `apply-verification.json`：在隔离临时目录复制已提交基线，对patch执行check和应用后逐文件/片段核对的实际结果。
- `codex-review-round1.md`／`codex-review-round2.md`：独立语义审阅原始轮次，保留修订过程。
- `codex-final-review.md`：最终Codex CLI只读复审原始结论（PASS，仅文档出口）。
- `isolated-check.json`：已提交基线加受控patch的独立临时副本门禁结果；此生成结果不在patch内，记录被测文档集摘要。
- `static-gates.json`／`worktree-audit.json`：实际静态门禁与只读worktree盘点；后者是观测时刻快照，不代表之后工作区停止变化。

## 接手步骤

1. 先读[统筹Plan](../../../plans/lucy-20261212-trace-development-handoff-plan.md)与[正式复核](../../2026-12-12-trace-development-handoff-review.md)。核对manifest指定基线及patch摘要；当前代码基线不等于最终0.42冻结候选。
2. 新0.43 worktree按Plan从已提交基线建立。对`document-set.patch`执行`git apply --check <附件路径>`，成功后`git apply <附件路径>`；失败则停止，由集成人合并冲突，不使用强制覆盖/拒绝文件后假称已应用。成功后将本次原始`document-set.json`、`document-set.patch`、`apply-verification.json`、`isolated-check.json`原样复制到目标工作树同一证据目录；这四份生成附件不在patch内部，不能因只应用patch而漏交。
3. 按manifest核独占文件完整SHA-256；共享索引核受控行，其他行允许保留接手分支自己的内容。patch的共享行来自已提交基线与本批ID差异，不搬入其他会话条目。
4. 在接手工作树运行Plan列出的文档门禁，按正常hooks提交文档，记录该提交与documentSetDigest。后续代码/基建实施沿各Spec的原授权边界，0.45后继草案不自动获得授权。

快照包含正式复核、独立终审原文和静态检查记录；仅排除生成的`document-set.json`、`document-set.patch`、`apply-verification.json`与`isolated-check.json`自身，避免自引用摘要循环。逐文件摘要和实际应用结果由这些生成附件绑定。运行时镜像digest、夹具、样本等在实际开发/UAT时生成，不填造假的当前值。
