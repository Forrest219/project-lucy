# REQ-0295（LUCY-040 P-01 + P-03）代码、单测与入池正文独立审阅及 S3 → S4.1 推进记录

- 审阅日期：2026-12-21
- 关联需求：[REQ-0295](../backlog/entries/REQ-0295-lucy040-described-gate-clear-and-reload-fallback.md)（`LUCY-040` P-01 + P-03，Track A 最小修复）
- 审阅范围：
  - 入池正文与台账：`docs/backlog/entries/REQ-0295-lucy040-described-gate-clear-and-reload-fallback.md`、`docs/backlog/README.md`、`docs/releases/v0.44.0-scope.md`、`docs/governance/e2e-ledger.md`
  - 运行代码：`webui/server/semantic-execution-settle.ts`、`webui/server/admin/mcp-runtime.ts`、`webui/server/admin/mcp-runtime-reload.ts`
  - 单元测试：`webui/server/__tests__/semantic-execution-settle-spx05.test.ts`、`webui/server/__tests__/mcp-runtime-reload.test.ts`
- 审阅结论：**首轮发现 2 项阻断缺陷（Blocker）+ 2 项中等缺陷（Major）+ 3 项台账一致性缺口，均已当场修复并复验通过；推进漏斗阶段 `S3 → S4.1`（UAT 进行中，待隔离 Docker／现场 UAT 验证后方可进入 S5；≠ UAT PASS；≠ 可上线）。**

## 1. 审阅发现与修复闭环

### 1.1 P-01（`webui/server/semantic-execution-settle.ts`）

- **代码核查（通过）**：
  - `try` 阶段已对 `settleKeys = [...input.changed, ...input.described]` 逐源执行 `readAcceptedDefinitionsFromDisk` → `independentOverlayCoversAccepted` → `readbackCoversAccepted` 三步校验，仅在全部源通过后进入 `status === "confirmed"`。
  - `confirmed` 分支清除 `[...new Set([...input.changed, ...input.described])]` 合理且安全；失败分支继续仅对 `gateSources` 武装，保持 fail-closed 且不扩大失败锁面。
- **单测补强（已完成）**：
  - 在 `semantic-execution-settle-spx05.test.ts` 中补充多源隔离断言：同时武装无关源 `uat_t3m_scale/t_unrelated`，确认 `described: [SOURCE_KEY]` 结算 `confirmed` 仅清除 `SOURCE_KEY`、不误清无关 stale 源。

### 1.2 P-03（`webui/server/admin/mcp-runtime.ts` + `mcp-runtime-reload.ts`）

| 编号 | 级别 | 问题描述 | 根因与影响 | 修复与复验 |
|---|---|---|---|---|
| **B-01** | **Blocker** | `unsupported` 回退成功分支保留了空的 `requestedDigest` 与 `requestId` | 真实 `reloadExecutionRuntime` 返回 `unsupported` 时 `requestedDigest: ""`、`requestId: ""`（`mcp-runtime-reload.ts` L811–820）。`triggerSemanticExecutionLinkage`（`semantic-execution-linkage.ts` L29–34）要求 `Boolean(result.requestedDigest) && result.actualDigest === result.requestedDigest`，导致真实部署中 P-03 回退重载成功后 **REQ-0149 D3 语义联动永远静默不触发**；原单测 mock 伪造了 `requestedDigest: "digest-a"` 掩盖了该问题 | **已修**：fallback 前读取 `requestedDigest = result.requestedDigest \|\| await readKtxYamlDigest(projectRoot)` 并生成 `requestId = result.requestId \|\| cli-${randomUUID()}`；fallback 成功后复读 `actualDigest`，仅在两者一致时标 `configVerification: "verified"`，并发变更时诚实报 `unverified`。单测改为真实空 `requestedDigest`/`requestId` mock 并断言非空且一致 |
| **B-02** | **Blocker** | Fallback 重载未持久化 `.ktx-ui/ktx-reload.state.json` | `reloadKtxMcpExecutionRuntime` 与 P-03 fallback 分支均未调用 `persistReloadState`，导致 `POST /api/admin/mcp-runtime/reload` 返回 `succeeded`/`verified` 后，`GET /api/admin/mcp-runtime/status` 仍停留在旧的 `activation: "reload_required"` / `unknown` 与 `verification.state: "unverified"` | **已修**：从 `mcp-runtime-reload.ts` 导出 `persistReloadState`，在 fallback 成功与失败分支分别落盘对应状态（含 `activation`、`reload`、`verification`、`verifiedDigest`）。单测紧接着调用 `GET /api/admin/mcp-runtime/status` 断言状态闭环 |
| **M-01** | **Major** | `fallback.status === "skipped"` 未更新 `finishedAt`/`durationMs` 且缺单测 | `LUCY_KTX_MCP_RELOAD=0` 分支缺少耗时更新与自动化覆盖 | **已修**：补齐 `requestId`/`requestedDigest`/`finishedAt`/`durationMs` 并新增单测断言返回 `unsupported` 且落审计 |
| **M-02** | **Major** | `fallbackReloadFn` 抛异常无兜底，违背 Spec 191 §12.1 全路径审计约束 | 注入或动态 import 异常会直接 500 且不写 `recordReloadAudit` | **已修**：增加 `try/catch` 转为 `reloadStatus: "failed"`、`configVerification: "unverified"`、持久化失败状态并写审计；新增单测覆盖 |

### 1.3 入池正文与三台账对齐（已修）

1. **阶段与优先级冲突**：原正文写 `P0` + `S0｜`，原 `docs/backlog/README.md` 写 `P1（Track A 最小修复）` + `S3｜`。现统一推进至 **`S4.1｜`**，优先级口径统一为「`P1`（Track A 最小修复；承接现场 P0 门禁滞留阻塞症状；不入既有核心分母）」。
2. **范围单与勾连表缺口**：同步在 `docs/releases/v0.44.0-scope.md`（Wave 6 稳定性修复说明）与 `docs/governance/e2e-ledger.md`（挂 `REQ-0295` 勾连行，测试台标 `not_registered`）补齐登记。

## 2. 自动化验证记录

- 单测（`webui/server/__tests__/semantic-execution-settle-spx05.test.ts` + `webui/server/__tests__/mcp-runtime-reload.test.ts -t "REQ-0295"`）：**5/5 PASS**（覆盖 P-01 `described`-only 失败保锁/成功清锁/多源隔离；P-03 `reloaded` 状态持久化与摘要补齐、`failed` 状态持久化、`skipped` 保持 `unsupported`、抛异常兜底审计）。
- 类型检查（`cd webui && npx tsc --noEmit`）：**exit 0**。
- 治理门禁（`npm run lint:spec-docs`、`npm run lint:e2e-ledger`、`npm run lint:inventory-stage`）：**全绿**。

## 3. 下一阶段（S4.1 → S5）准入出口

按 `docs/governance/spec-and-ledger-governance.md`「产品侧修复收口」与「Day-0 第一梯队」规则，进入 `S5` 前须在可跑 Docker／目标环境中完成真实入口 UAT（并落 `docs/qa/uat/INDEX.md` 与 `runs/` 证据）：

1. **P-01 Day-0**：对已武装 `semantic_execution_stale` 的源执行仅 `described` 变更发布并 `confirmed`，验证门禁自动清除且纯 MCP 查询恢复可用；验证失败时仍 fail-closed。
2. **P-03 Day-0**：在无 supervisor 通道部署下调用 `POST /api/admin/mcp-runtime/reload`，验证回退 `reloadKtxMcpExecutionRuntime` 成功、`GET /api/admin/mcp-runtime/status` 同步为 `current`/`verified`，且存在 stale release 时 `semanticExecutionLinkage` 正确触发。
