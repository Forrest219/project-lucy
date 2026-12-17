# REQ-0235 S5 功能合同收口记录（scoped）

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0235` |
| 标题 | 语义执行世代观测与 ops-evidence 就绪态修复 |
| 目标版本 | `v0.42.0` |
| 日期 | 2026-12-17 |
| 闭口层级 | 功能合同（**S5｜scoped：D1/D2 功能合同收口，不含 SC-05 现网复核**；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS WITH FINDINGS** |
| 候选提交 | `ccf00a41dd546c5c371142d085714f3e5e2b12f4`（干净 `origin/main`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:uat-req0263-0235-ccf00a41`（`sha256:c227e1085901e1110d5824ecc2e84d926d55f1764464c9f870cbd4b4ce16a74b`，linux/arm64） |
| Spec / Plan | [Spec](../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) · [Plan](../plans/lucy-20261210-req0235-semantic-generation-observability-fix-plan.md) |
| UAT 证据 | [套件](../qa/uat/suites/req0235-ops-evidence-detail-observability/suite.md) · [2026-12-17-req0235-docker 跑次](../qa/uat/suites/req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md) |

## 1. 验收逐项核对（SC-01–SC-05）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 修改 ktx.yaml 触发 reload 验证通过后，`lucy-ops` 查询不再返回 `OPS_EVIDENCE_RUNTIME_NOT_READY`；readiness 五臂与门禁臂单测 | Docker：初始成功 → 追加注释后返回 `OPS_EVIDENCE_RUNTIME_NOT_READY` → owner `POST /api/admin/mcp-runtime/reload` `reloadStatus=succeeded`／`configVerification=verified`／`requestedDigest===actualDigest` → 同查询成功（`evidence/req0235-sc01-reload-ops.json`）；单测见 6 文件 106/106（`evidence/req0235-unit-tests.txt`） | **PASS** |
| SC-02 | reload 后再编辑不把未生效摘要错写为已就绪 | 单测 `req0235-ops-evidence-reload-readiness.test.ts`／`mcp-runtime-reload.test.ts`（含在 6 文件 106/106） | **PASS（单测）** |
| SC-03 | ① 未预期运行时异常透传；② 完整性失败不误判；③ 审计分类 internal_error（非 acl_denied）／acl_denied 分列；④ explain `detailPlanning` 携带 `detail_reason` | Docker：internal_error 臂（`loadServingGeneration` TypeError）返回 `field_exposure_unavailable`／`detail_grain_internal_error`／`retryable=true`＋hint；审计 `decision_reason=detail_grain_internal_error`、trace span `reason_code=internal_error`；完整性失配臂（manifest blob 篡改）返回 `definition_or_generation_unavailable`，trace span `acl_denied`；explain 两臂均经 `detailPlanning` 透传；证据 `evidence/req0235-sc03-internal-error.json`／`req0235-sc03-integrity-mismatch.json`／`req0235-audit-classification.json`；单测 106/106 | **PASS（Finding F-02／F-03）** |
| SC-04 | 世代失配／发布权未证明仍 fail-closed；带度量聚合零变化 | Docker：移走 baseline.json → 明细 `field_exposure_unavailable`／`definition_or_generation_unavailable`，期间带度量聚合成功且 4 区域与 oracle 一致，恢复后明细 3 行成功（`evidence/req0235-sc04-fail-closed.json`）；单测与既有带度量回归 106/106 | **PASS** |
| SC-05 | 现网复核（升级 REQ-0225 后 `publish-authority`＋reload 分层探测并归档 LUCY-017） | 本机无客户现网访问权限，**NOT RUN**；未伪造、未豁免 | **NOT RUN（Finding F-01）** |

## 2. 单测与 Docker 证据

- 本地非沙箱单测：6 个目标文件 **Test Files 6 passed (6) · Tests 106 passed (106) · exit 0**；同时 `schema-prefixed-field-reference.test.ts` 1/1 文件 6/6 用例通过、`tsc` exit 0。
- Docker：干净 `origin/main` 统一镜像，lean 档，隔离 project `lucy-uat-req0263-0235`；WebUI `55380`／MCP `57990`／MySQL `53320`；`/api/health` 确认 `gitSha=ccf00a41…`、`gitDirty=false`。
- 故障注入均在 `finally` 还原并校验内容／sha256；跑次结束 `docker compose ... down` 保留 named volume `lucy-uat-req0263-0235_lucy-demo-data`，`docker ps -a` 无残留；`project-lucy:demo` 保持原镜像 `d8465b3a1e0f…`。

## 3. 保留 Finding

- **F-01 SC-05 现网复核未执行**：本机无客户现网访问权限，未伪造、未豁免；LUCY-017 根因仍未定（替代归因待现网复核）；原 v0.1 D1/D2/D4 维持评审冻结。本次 S5 为 scoped（仅 D1/D2 功能合同），不主张现网根因闭合。
- **F-02 SC-03 审计明细持久化缺口**：实现已按 Spec D2 向 `respondInvalidArguments` 传入 `audit.detail`（脱敏/截断后分别 198／81 字节），但 REQ-0219 外部文本闸门仅豁免 `error_detail === decision_reason`，带 `: stage=... cause=...` 后缀的 `error_detail` 被替换为 `[external_text bytes=N sha256=H]` 且 `error_detail_replaced=1`。决策码与 trace span 分类正确（`internal_error` vs `acl_denied`），但持久化审计行看不到异常类名/stage/cause。建议另案修复：在受控审计字段或 trace span 白名单 attrs 保留脱敏 stage/cause，或为固定内部格式放宽闸门；本轮不改业务代码。
- **F-03 内部异常注入路径**：移走 `ktx.yaml` 触发 `resolveProjectRoot` `ProjectError` 会在代理更早入口返回 502 `proxy_error`，到不了明细规划拒绝信封；Docker 臂采用 SC-03 ① 允许的 `loadServingGeneration` 运行时异常注入完成验证。
- **F-04 夹具留存约定**：临时 UAT 角色／Agent／Token 仅保存在隔离 named volume（凭据本地 0600、未入库、30 天过期），未删除该卷；不主张该卷可复用于其它验收。

## 4. 收口门禁复核（2026-12-17）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（912 files scanned，1034 baseline exemptions；仅既有 arch-align 提示） |
| `npm run lint:inventory-stage` | exit 0（Spec／需求池阶段一致：两项均为 `S5｜`） |
| `node scripts/uat/check-e2e-ledger.mjs` | exit 0（勾连行 174；违规 0） |
| `npm run lint:uat-verdict` | exit 0（套件行 144；strict 违规 0；legacy 告警 37） |
| `npm run lint:evidence-redaction` | exit 0（新增证据仅脱敏 JSON／TXT，无凭据／token） |
| `npm run pm:gaps` | exit 0；**REQ-0263 与 REQ-0235 均不在 `GAP-STAGNANT`**（该行 12 条均不含二者）；`GAP-LEDGER` 仍为既有 `REQ-0268`／`REQ-0267` 两项（无新增红项）；活跃 Gap 维持 6 红／4 黄 |
| Docker 清理 | `docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0263-0235/compose-override.yml -p lucy-uat-req0263-0235 down` 完成；`docker ps -a` 无残留；named volume 保留；`project-lucy:demo` 指向原镜像 `d8465b3a1e0f…` |
