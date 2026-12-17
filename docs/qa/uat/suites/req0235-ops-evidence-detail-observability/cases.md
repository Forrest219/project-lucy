# UAT-SUITE-REQ0235-OPS-EVIDENCE-DETAIL-OBSERVABILITY — 用例

| 用例 | 合同 | 臂 | 期望 | 证据 |
|---|---|---|---|---|
| SC-01-Docker | SC-01 | 修改 `ktx.yaml` 后未 reload → 查询 `lucy-ops` | 编辑后返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`（复现）；owner 重载 `reloadStatus=succeeded`、`configVerification=verified`、`mcpReachable=reachable`、`requestedDigest===actualDigest` 后同查询成功且不再返回该码 | `evidence/req0235-sc01-reload-ops.json` |
| SC-01-Unit | SC-01／SC-02 | `req0235-ops-evidence-reload-readiness.test.ts`、`mcp-runtime-reload.test.ts` | 五臂 readiness＋门禁臂（failed/unverified 或缺 actualDigest 不写戳）；重载后再编辑不错写摘要戳 | 见 `evidence/req0235-unit-tests.txt` |
| SC-03-A1 | SC-03 ①③ | 注入未预期运行时异常（强制重载 `loadServingGeneration` 抛 `TypeError`） | `lucy_query` 无度量明细：`isError=true`、`reason=field_exposure_unavailable`、`detail_reason=detail_grain_internal_error`、`next_step.retryable=true`；审计 `decision_reason=detail_grain_internal_error`、trace span `reason_code=internal_error`（非 `acl_denied`）；随后恢复成功 | `evidence/req0235-sc03-internal-error.json` · `evidence/req0235-audit-classification.json` |
| SC-03-A2 | SC-03 ②③ | 篡改已发布 manifest blob（哈希失配） | 无度量明细：`reason=field_exposure_unavailable`、`detail_reason=definition_or_generation_unavailable`（不得误判 internal_error）；审计 `decision_reason=field_exposure_unavailable`、trace span `reason_code=acl_denied`；恢复 blob 后明细恢复 | `evidence/req0235-sc03-integrity-mismatch.json` · `evidence/req0235-audit-classification.json` |
| SC-03-A4 | SC-03 ④ | `lucy_explain_query` 同格式请求（内部异常与完整性失配） | `detailPlanning.available=false`、`denyReason=field_exposure_unavailable`、携带 `detail_reason` 与 `retryable=true`，不产生 `answer_verifiability` | `evidence/req0235-sc03-internal-error.json` · `evidence/req0235-sc03-integrity-mismatch.json` |
| SC-04-Docker | SC-04 | 移走 `baseline.json`（发布权未证明）＋带度量查询 | 明细 fail-closed `field_exposure_unavailable`／`definition_or_generation_unavailable`；带度量查询仍成功且结果与 oracle 一致；恢复后明细恢复 | `evidence/req0235-sc04-fail-closed.json` |
| SC-04-Unit | SC-04 | `sqlite-detail-grain-publish.test.ts`、`req0235-detail-grain-observability.test.ts`、`audit-trace-span.test.ts`、`published-plain-doris-detail.test.ts` | 带度量路径不进入 detail 分支；`detail_grain_internal_error` 登记 `INTERNAL_ERROR_REASONS`；既有带度量 vitest 全量回归 | `evidence/req0235-unit-tests.txt`（6 文件 106/106） |
| SC-05 | SC-05 | 现网复核（升级 REQ-0225 后 `publish-authority`＋reload 分层探测并归档 LUCY-017） | **NOT RUN（Finding）**：本机无客户现网访问权限，未执行、未豁免、未伪造 | 见跑次报告 §4 |
