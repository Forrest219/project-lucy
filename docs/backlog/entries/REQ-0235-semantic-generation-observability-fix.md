# REQ-0235：语义执行世代观测与 ops-evidence 就绪态修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0235` |
| 类型 | `事故修复` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | S5｜scoped：D1/D2 功能合同已收口（2026-12-17；测试台 PASS WITH FINDINGS；SC-05 现网复核 NOT RUN 未豁免；原 D1/D2/D4 维持冻结；≠ 可上线；≠ 发布取证） |
| 目标版本 | v0.42.0（纳入正式验收） |
| 主 Spec | [v1.2](../../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) |
| 授权边界 | 2026-12-12 已批准合入，2026-12-14 授权补验。SC-05 仍需实证，未豁免（2026-12-17 scoped S5 不改变该事实）。 |
| 验收 | [套件](../../qa/uat/suites/req0235-ops-evidence-detail-observability/suite.md) · [2026-12-17 Docker 跑次](../../qa/uat/suites/req0235-ops-evidence-detail-observability/runs/2026-12-17-req0235-docker/report.md) · [S5 收口记录](../../reviews/2026-12-17-req0235-s5-closure-record.md) |

## 来源与背景

- 提出日期 / 来源：2026-12-09，现网取证（10.69.95.109，产品 0.40.0 / git 29b418375）；2026-12-10 Cursor 对抗评审否决 v0.1 的 E11 根因假设（KTX reload 改写共享索引摘要）——经代码复核确认 reload 路径不触碰 semantic-layer/共享索引/serving-generation.json，生产摘要沿用上一代值。
- 现网无度量明细长时失败的根因**未定**：替代归因为「REQ-0225 未部署的既有发布权威状态失配」或「reload 与 ops-evidence/进程重启耦合」，待现网升级 REQ-0225 后复核（主 Spec §2 硬前置）。

## 期望方向（非实现承诺；范围以主 Spec v1.1 D1/D2 为准）

- **D1 ops-evidence 就绪态修复**：reload **验证通过**后以 digest 对齐摘要戳（解摘要戳陈旧），并在其等于磁盘摘要时解除内存态 `ensureMemory.connectionWrite` 锁死（保留 `not_ready` 守卫）；双路径（`mcp-runtime-reload`＋`ktx-mcp-reload`）均须 `verified` 门禁；A2 仅同进程生效。
- **D2 明细异常三分与透传**：`detail-grain.ts` 纯判定（多层吞错三分）；对外 `denyReason` 保持 `field_exposure_unavailable`，`detail_reason` 细分 `detail_grain_internal_error`；审计经 `respondInvalidArguments` 的 `audit.reason` 命中 `INTERNAL_ERROR_REASONS`；`lucy_explain_query` 仅 `detailPlanning` 携带。
- **冻结（评审否决，待复核解冻另案）**：原 v0.1 的 reload 同步/自动提升/健康端点三项——否决理由见主 Spec §6。

2026-12-17 隔离 Docker lean 与本地单测复验完成（6 文件 106/106 绿；SC-01 reload 后 `lucy-ops` 恢复；SC-03 内部异常透传 `detail_grain_internal_error`／trace span `internal_error`与完整性失配 `acl_denied` 分列；SC-04 fail-closed 与带度量零回归），测试台判定 **PASS WITH FINDINGS** 并按 scoped 路径收口 S5（仅 D1/D2 功能合同，不含 SC-05 现网复核；LUCY-017 根因未定；原 D1/D2/D4 维持冻结）。保留 Finding 见收口记录。
