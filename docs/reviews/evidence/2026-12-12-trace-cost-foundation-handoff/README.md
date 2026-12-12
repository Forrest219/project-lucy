# Trace 成本采集底座增量交接

本目录仅保存REQ-0257及0.43登记增量的文档证据，不含运行代码、凭据、模型原文或新UAT结果。原五条43文件包保持冻结。

- `document-set.json`：代码基线、原包documentSetDigest/patch摘要、增量每文件/受控片段摘要。
- `document-set.patch`：在原包目标正文之上的受控差异；不能直接套到裸代码基线。
- `apply-verification.json`：按原包→增量顺序执行check/apply与逐文件核对的实际结果。
- `isolated-check.json`：已提交代码基线导出后顺序应用两个包的完整文档门禁结果；记录最终被测摘要。
- `approval-block.json`：Codex CLI终审被自动审批拒绝的记录；当前没有CLI终审结论，不将会话内复核记为该终稿出口。
- `in-session-review.md`：会话内交叉复核及问题处置；不代替治理要求的CLI终稿确权。
- `static-gates.json`：本批严格文档/链接/阶段/范围/容量等实际检查；共享工作区的其他会话结果不隐瞒。

## 接手步骤

1. 从manifest指定代码基线建目标工作树，先按[原交接包README](../2026-12-12-trace-development-handoff/README.md)完整验证和应用原包，包括其四份生成附件。核原包摘要与本包baseDocumentSetDigest一致；不推定代码基线就是最终0.42冻结候选。
2. 对本目录patch执行`git apply --check <附件路径>`，成功再`git apply <附件路径>`；失败则停止由集成人合并，不强行覆盖。
3. 校验manifest中full文件完整SHA；共享索引只核受控行/section/JSON对象，其他行允许是接手分支自己的内容。补丁的前值来自原冻结包，不搬入当前工作区其他会话内容。
4. 本包patch不包含自身生成的`document-set.json`、`document-set.patch`、`apply-verification.json`、`isolated-check.json`，应用后将这四份原始附件原样复制到目标同目录；避免漏交或自引用摘要循环。
5. 运行本Plan文档门禁并按正常hooks提交，记录两个包的摘要和文档提交。原功能授权与新REQ-0257设计/运行授权分别按Spec执行，不以登记/文档终审推定运行代码已授权或UAT已通过。

运行时镜像/夹具/样本/实际producer回执均在未来实施时产生，不填造假当前值。无生产usage源时继续明确未知，普通MCP不因计量缺失而不可用。
