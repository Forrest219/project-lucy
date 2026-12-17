# UAT-SUITE-REQ0235-OPS-EVIDENCE-DETAIL-OBSERVABILITY — 2026-12-17-req0235-docker

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0235 语义执行世代观测与 ops-evidence 就绪态修复 UAT Docker 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-17 |
| 撰写人 | MiniMax Code（UAT / S5 收口） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../../../../../../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) · [Plan v1.1](../../../../../../plans/lucy-20261210-req0235-semantic-generation-observability-fix-plan.md) · [suite](../../suite.md) · [cases](../../cases.md) · [fixtures](../../fixtures.md) |
| 适用范围 | 隔离 Docker lean UAT；纯 MCP；**S5｜scoped：D1/D2 功能合同收口，不含 SC-05 现网复核**；≠ 可上线；≠ 发布取证 |
| 输出位置 | `docs/qa/uat/suites/req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md` |

## 0. 候选与环境

| 项 | 值 |
|---|---|
| 工作树 | `/Users/zhangxingchen/Projects/project-lucy/.worktrees/uat-req0263-req0235` |
| 分支 | `uat/req0263-req0235-closure`（基于 `origin/main`） |
| 候选 SHA | `ccf00a41dd546c5c371142d085714f3e5e2b12f4`（干净 `origin/main`） |
| 工作树脏 | 否（镜像构建时 `LUCY_GIT_DIRTY=0`） |
| Lucy 版本 | `0.43.0`；KTX `0.16.0`（`ktxRuntime.ready=true`） |
| 候选镜像 | `project-lucy:uat-req0263-0235-ccf00a41` · `sha256:c227e1085901e1110d5824ecc2e84d926d55f1764464c9f870cbd4b4ce16a74b`（linux/arm64 本机） |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/uat-req0263-0235/compose-override.yml` · project `lucy-uat-req0263-0235` |
| WebUI／MCP／MySQL | `http://127.0.0.1:55380`／`http://127.0.0.1:57990/mcp`／`127.0.0.1:53320` |
| 档位 | **lean**，独立 named volume；demo 种子 |
| 数据卷 | `lucy-uat-req0263-0235_lucy-demo-data` 保留；跑次结束已 `docker compose ... down`，`docker ps -a` 无 `lucy-uat-req0263-0235` 残留容器 |
| 夹具 | [fixtures](../../fixtures.md)（`r263_full`／`r263_limited`／`r263_rowpol`／`r235_ops_agent`；凭据未入库且仅存于隔离卷） |
| 发布基线 | `POST /api/semantic-assets/reindex {force:true}` 成功（baselineGeneration 1）；`publish-authority={state:"proven",generation:1}` |

## 1. 总判定

**PASS WITH FINDINGS**（开发台阶段 **S5｜scoped：D1/D2 功能合同收口，不含 SC-05 现网复核**；≠ 可上线；≠ 发布取证）。

SC-01–SC-04 单测与 Docker 实测均有证据；SC-05（客户现网复核）因本机无现网访问权限 **NOT RUN**，未伪造、未豁免。保留 Finding 见 §4。

## 2. 单测（本地非沙箱）

| 套件文件 | 结果 |
|---|---|
| `req0235-ops-evidence-reload-readiness.test.ts` | 通过（含在 6 文件 106/106 内） |
| `req0235-detail-grain-observability.test.ts` | 通过（含在 6 文件 106/106 内） |
| `mcp-runtime-reload.test.ts` | 通过（含在 6 文件 106/106 内） |
| `sqlite-detail-grain-publish.test.ts` | 通过（含在 6 文件 106/106 内） |
| `audit-trace-span.test.ts` | 通过（含在 6 文件 106/106 内） |
| `published-plain-doris-detail.test.ts` | 通过（含在 6 文件 106/106 内） |
| **合计** | **Test Files 6 passed (6) · Tests 106 passed (106) · exit 0** |
| 对照（REQ-0263 schema 单文件） | 1 passed (1) · 6 passed (6) |
| `tsc --noEmit --incremental false -p tsconfig.json` | exit 0 |

证据：`evidence/req0235-unit-tests.txt`。

## 3. SC-01 … SC-04 逐项（Docker 臂）

| 用例 | 判定 | 实测摘要 | 证据 |
|---|---|---|---|
| SC-01 | **PASS** | `r235_ops_agent` 查询 `lucy-ops`（`ops_calls.tool` × `ops_calls.call_count`）初始成功；向容器 `/data/lucy/ktx.yaml` 追加注释后立刻查询返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`（`isError=true`）；owner 调 `POST /api/admin/mcp-runtime/reload` 返回 `reloadStatus=succeeded`、`configVerification=verified`、`mcpReachable=reachable`、`requestedDigest===actualDigest`；reload 后同查询成功且不再返回该码 | `evidence/req0235-sc01-reload-ops.json` |
| SC-03 ①③（内部异常） | **PASS** | 注入未预期运行时异常（临时篡改 `serving-generation.json.ledgers` 值类型，使强制重载 `loadServingGeneration` 抛 `TypeError`，finally 还原且文件逐字一致）：`lucy_query` 无度量明细返回 `isError=true`、`reason=field_exposure_unavailable`、`detail_reason=detail_grain_internal_error`、`next_step.retryable=true` 并带 hint；审计行 `decision_reason=detail_grain_internal_error`、`outcome=error`、`error_category=upstream_failed`；trace span `reason_code=internal_error`、`reason_param=detail_grain_internal_error`（**非** `acl_denied`）；恢复后同查询 3 行成功 | `evidence/req0235-sc03-internal-error.json` · `evidence/req0235-audit-classification.json` |
| SC-03 ②③（完整性失配） | **PASS** | 篡改 proof `coveredFiles` 指向的 manifest blob（sha256 失配，finally 还原并校验 sha256 一致）：无度量明细返回 `reason=field_exposure_unavailable`、`detail_reason=definition_or_generation_unavailable`（未误判 internal_error）、`next_step.retryable=true`；审计 `decision_reason=field_exposure_unavailable`、trace span `reason_code=acl_denied`、`reason_param=field_exposure_unavailable`；恢复后明细 3 行成功 | `evidence/req0235-sc03-integrity-mismatch.json` · `evidence/req0235-audit-classification.json` |
| SC-03 ④（explain 透传） | **PASS** | `lucy_explain_query` 在内部异常时返回 `detailPlanning={available:false, denyReason:"field_exposure_unavailable", detail_reason:"detail_grain_internal_error", next_step.retryable:true}`；完整性失配时为 `detail_reason:"definition_or_generation_unavailable"`；无 `answer_verifiability` 字段、`executionMode=plan_only` 未执行语义不变 | `evidence/req0235-sc03-internal-error.json` · `evidence/req0235-sc03-integrity-mismatch.json` |
| SC-04 | **PASS** | 移走 `baseline.json` 触发发布权未证明：明细 fail-closed `field_exposure_unavailable`／`definition_or_generation_unavailable`，explain 同语义；期间带度量聚合查询仍成功且 4 区域与 oracle 一致（Central South 363958.9831／East 550670.8159／Northeast 302200.0925／Southwest 242646.2038）；恢复后明细 3 行成功 | `evidence/req0235-sc04-fail-closed.json` |
| SC-05 | **NOT RUN** | 现网复核（升级 REQ-0225 后 `publish-authority`＋reload 分层探测并归档 LUCY-017）未执行：本机无客户现网权限；未伪造、未豁免 | — |

## 4. 保留 Finding

| 编号 | 内容 | 影响/处置 |
|---|---|---|
| **F-01** | **SC-05 现网复核未执行**：本机无客户现网访问权限；LUCY-017 根因仍未定；原 v0.1 D1/D2/D4 维持评审冻结。 | S5 按方案指定首选路径 **scoped 收口**（仅 D1/D2 功能合同）；SC-05 不伪造、不豁免；待现网升级含 REQ-0225 版本后另案复核回写 LUCY-017。 |
| **F-02** | **SC-03 审计明细 stage/cause 持久化缺口**：`respondInvalidArguments` 已按设计传入 `audit.detail`（内部异常 198 字节、完整性失配 81 字节），但 REQ-0219 外部文本闸门只豁免 `error_detail === decision_reason` 的情况；带 `: stage=... cause=...` 后缀的 `error_detail` 被替换为 `[external_text bytes=N sha256=H]` 且 `error_detail_replaced=1`，故持久化行看不到 stage/cause 摘要。分类码与 trace span 正确（`internal_error` vs `acl_denied`）。 | 非阻断 SC-03 ①–④ 机器码与分类臂，但 SC-03「审计含异常类名、stage 与 cause 摘要」在落库层未达成；本轮不改业务代码。**建议修复**：由治理侧评审后在受控审计字段（如白名单化的 `detail_grain_audit`/trace span attrs）保留脱敏 stage/cause，或为固定内部格式放宽 REQ-0219 闸门并保留现有脱敏/截断。另案登记。 |
| **F-03** | 内部异常臂若通过移走 `ktx.yaml` 触发 `resolveProjectRoot` `ProjectError`，请求在代理更早入口即返回 HTTP 502 `proxy_error`，到不了 `planLucyDetailQuery` 的 `detail_grain_internal_error` 收敛。 | 采用 SC-03 ① 允许的 `loadServingGeneration` 抛 I/O／运行时异常臂完成 Docker 实测；移走 `ktx.yaml` 不作为本套件注入手段。 |
| **F-04** | 本跑次夹具角色／Agent／Token 仍保留在隔离栈已 `down` 后的 named volume `lucy-uat-req0263-0235_lucy-demo-data` 中（凭据只在本地 `inbox/` 0600 文件，未入库，token 30 天过期）。 | 按套件 [fixtures](../../fixtures.md) 清理约定记录；不主张该卷可复用于其它验收，不放置敏感材料到共享卷。 |

## 5. 清理与门禁

- `docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0263-0235/compose-override.yml -p lucy-uat-req0263-0235 down`：容器与网络已移除；named volume 保留；`docker ps -a` 无 `lucy-uat-req0263-0235` 残留。
- `project-lucy:demo` 标签维持原镜像 `sha256:d8465b3a1e0f…`；本跑次候选镜像独立标签 `project-lucy:uat-req0263-0235-ccf00a41`。
- 本套件不主张 WebUI 页面通过、不主张 UAT-MIP 性能通过（`mip exempt`）。
