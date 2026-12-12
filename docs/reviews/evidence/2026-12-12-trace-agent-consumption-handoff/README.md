# 企业Agent数据消费采集底座交接

本包对应REQ-0257 v0.2-draft及0.43集成登记，只有文档，不含运行代码/凭据/模型原文/新UAT结果。

提交前按任务归属复核后，范围单采用本批Trace五条与0257的六条投影；共享工作区另会话的0259登记保留在工作文件中，不随本包携带，也不链接其尚未提交的Spec/Plan/QA。共享文件工作区全文可能继续演进，完整SHA绑定的是本包应用后的目标内容。

- `document-set.json`、`document-set.patch`：绑定最初43文件Trace包摘要及本批受控差异。
- `apply-verification.json`、`isolated-check.json`：实际顺序应用/哈希和独立临时副本完整文档门禁结果。
- `in-session-review.md`：本轮独立内部复核及处置，不代替CLI终稿确权。
- `static-gates.json`：严格文档、受控链接、三台/范围/容量等本地检查。
- `original-cli-block.json`、`approval-status.json`：上一轮CLI终审审批拒绝原文副本与本轮未执行/未重试状态。

## 接手步骤

1. 在manifest指定代码基线上，按[最初43文件包](../2026-12-12-trace-development-handoff/README.md)验证/应用原patch并复制它的四份生成附件，核对本包baseDocumentSetDigest。
2. 本包是原43文件包的**最新0257增量**，完整替代早期v0.1成本底座草案包；不要先套v0.1二十文件包。已套旧草案的工作树由集成人按版本差异合并，不强行套本patch覆盖。
3. 对本包patch执行`git apply --check <附件>`后再`git apply <附件>`；失败停止。验证full文件完整SHA，共享索引仅验证受控行/section/JSON对象，避免混入其他会话修改。
4. patch不包含自身生成的`document-set.json`、`document-set.patch`、`apply-verification.json`、`isolated-check.json`，应用后将这四份原始附件复制到目标同目录。此排除避免自引用摘要循环。
5. 按正常hooks提交，记录base/本包摘要和文档提交。Spec阶段/授权及UAT现值各按其事实源执行；公开报告参考、内部复核或本地门禁不构成CLI外部披露授权、运行开发授权或UAT通过。

数据可复算范围仍受365天明细和采集覆盖约束；未来报告生成/多年归档/看板不在本包。采集字段/CLI/内部模块均有待实际开发，不能将文档路径当成已存在实现。
