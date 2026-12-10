# REQ-0235：语义执行世代观测与 ops-evidence 就绪态修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0235` |
| 类型 | `事故修复` |
| 优先级 | `P1`（建议；待委托人裁定） |
| 阶段 | `S1`（以主 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | 待委托人裁定 |
| 主 Spec | [lucy-20261210-req0235-semantic-generation-observability-fix-spec.md](../../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md)（v0.3-draft，评审收敛版） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。待委托人裁定；升 S2 以现网复核完成为硬前置 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，现网取证（10.69.95.109，产品 0.40.0 / git 29b418375）；2026-12-10 Cursor 对抗评审否决 v0.1 的 E11 根因假设（KTX reload 改写共享索引摘要）——经代码复核确认 reload 路径不触碰 semantic-layer/共享索引/serving-generation.json，生产摘要沿用上一代值。
- 现网无度量明细长时失败的根因**未定**：替代归因为「REQ-0225 未部署的既有发布权威状态失配」或「reload 与 ops-evidence/进程重启耦合」，待现网升级 REQ-0225 后复核（主 Spec §2 硬前置）。

## 期望方向（非实现承诺；范围以主 Spec v0.3 D1/D2 为准）

- **D1 ops-evidence 就绪态修复**：reload 消费后以 `receipt.actualDigest` 对齐摘要戳并解除内存态 `ensureMemory.connectionWrite` 锁死（保留 `not_ready` 守卫），消除 `OPS_EVIDENCE_RUNTIME_NOT_READY` 残留（现网实测至今未恢复）。
- **D2 明细异常三分与透传**：`detail-grain.ts` 双层静默 catch（`captureDetailGrainView` / `resolvePublishedDetailGrain`）异常三分——发布内容完整性失败维持 fail-closed，仅未预期运行时异常以判别联合返回透传 `detail_grain_internal_error` 并记审计；世代失配 fail-closed 语义不变；`mcp-proxy.ts`（`planLucyDetailQuery` / `detailPlanDenial` / hint / retryable / `lucy_explain_query`）同步。
- **冻结（评审否决，待复核解冻另案）**：原 v0.1 的 reload 同步/自动提升/健康端点三项——否决理由见主 Spec §6。
