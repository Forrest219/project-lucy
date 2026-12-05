# S4-B1 静态 Code Review（T4b／REQ-0172 · 闭合 H-01 相位终态释放与 B-04 防漂移守卫）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4-B1 静态 Code Review（T4b／REQ-0172 · 闭合 H-01 相位终态释放与 B-04 防漂移守卫） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 审阅角色 | Wave 3 独立静态 Code Review（Task: CR-T4b，审阅 DEV-T4b 交付） |
| 审阅范围 | 工作区 DEV-T4b 修改的 6 个文件（4 运行代码 + 2 测试，基于 `lucy-v0.40` `HEAD=9938916d`） |
| 合同对照 | [REQ-0172 Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md)（v1.0）；[REQ-0172 Plan](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md)（v1.0）；[Batch 0 二修复审](2026-12-03-batch0-wide-role-preview-fix-codex-rereview2.md)（H-01／B-04／M-01） |
| 结论 | **静态 CR-PASS（无阻塞项）**。H-01 已在静态代码与单测层闭合且保持 B-04 fail-closed 防漂移；可纳入 S4-B1 静态收口，不放行 UAT／功能合同收口／上线，不升 Spec 阶段。 |
| 输出位置 | `docs/reviews/2026-12-05-s4-b1-t4b-static-cr.md` |

## 1. 审阅基线

本轮独立审阅 DEV-T4b 修改的全部 6 个文件：

1. `webui/server/proxy/row-policy-catalog.ts`
2. `webui/server/proxy/row-policy-preview.ts`
3. `webui/server/admin/row-policy-routes.ts`
4. `webui/server/admin/roles.ts`
5. `webui/server/__tests__/row-policy-catalog-phase.test.ts`
6. `webui/server/__tests__/row-policy-patch-window.test.ts`

说明：当前工作区同时包含同分支其他已批准并行的未提交改动（例如 `REQ-0189` 在 `row-policy-preview.ts` 中的 `displayRequestScope`/`requestedEcho`、`REQ-0191` 在 `acl.ts` 中的 D6 SQLite 只读守卫及 DEV-T3 在 `req0161-first-grant.ts` 中的变更）；本轮仅针对 DEV-T4b 变更裁定，并核验未破坏 DEV-T3 及禁区边界。本轮严格只写本审阅文件，未修改运行代码，未修改 `docs/plans/`，未执行 `git commit`。

## 2. 核验清单

### 2.1 逐文件变更核对

| 文件 | 变更内容 | 合同对照与核验结果 |
|---|---|---|
| `webui/server/proxy/row-policy-catalog.ts` | `RowPolicyCatalogPhase` 新增 `disposed: boolean`（`createRowPolicyCatalogPhase()` 初始化为 `false`）；新增幂等终态释放 `disposeRowPolicyCatalogPhase(phase)`，清空 `phase.entries` 与 `phase.files`、置 `phase.disposed = true`，保留 `phase.manifestFileReads` 真实计数；在 `phaseResolvedManifestFile`（L600–602）与 `cachedCatalogEntry`（L912–914）两处入口增加 `if (phase.disposed)` fail-closed 守卫，抛出 `row_policy_catalog_phase_disposed`。 | **通过**。彻底释放字段 `Set` 与已解析 Schema Manifest AST（闭合 H-01），并从底层阻止释放后在空 Map 上静默 miss 重读磁盘漂移内容（守住 Codex B-04）。 |
| `webui/server/proxy/row-policy-preview.ts` | `RowPolicyPreviewWindow` 新增 `dispose(): void`（清空 `catalogBySource`、`capabilityByConnection`、`internedFinalRowsKeys` 并调用 `disposeRowPolicyCatalogPhase(catalogPhase)`，保留 `counts` 与 `roleCompileMemo.compileCount()`）；`previewRowPolicyDraft`（L1769–1803）与 `verifyRowPolicyPreviewConfirmation`（L2123–2136）均在遍历 `try ... finally` 中仅对内部所有权窗口（`!request.window`／`!params.window`）调用 `session.window.dispose()`；同步修正 `traverseSessionTables` 两处过时的 `releaseFieldCatalogs` 注释（对应二修复审 §5 建议）。 | **通过**。`finally` 之后仅消费已计算好的 `session` 摘要、`outcomes`/`observation` 或执行 proof mint，不再读取 `session.window`；caller-owned window 保持密封不提前释放，与 B-04 契约完全一致。 |
| `webui/server/admin/row-policy-routes.ts` | `POST /api/admin/roles/preview-row-policy` 将 `previewWindow` 创建后的规范化校验、proof 组装及 `previewRowPolicyDraft` 全部纳入 `try ... finally { previewWindow.dispose(); }`（L207–306），确保正常完成、400 早退及客户端断开中止均在流式发送响应体之前释放 phase 内存。 | **通过**。`finally` 之后仅执行 `serializeRowPolicyPreviewSuccessBody(outcome, ...)` 流式输出，无任何 `previewWindow` 残留消费。 |
| `webui/server/admin/roles.ts` | WAL PATCH（`handleWalRolePatch`, L2621–2825）与兼容 PATCH（`registerRoleRoutes`, L4740–5068）均在创建 `phaseWindow` 后立即进入 `try ... finally { phaseWindow.dispose(); }`，并在全部锁内消费者（`resolveRoleForWrite`、`verifyRowPolicyPreviewConfirmation`、`buildRoleGateInput`、`readRolesAgentCompileInputsDigest`）结束后、WAL 提交／YAML 落盘与 runtime reload 之前显式调用 `phaseWindow.dispose()`（L2739、L4888）。 | **通过**。既避免释放过早（所有消费者均在 `dispose()` 之前完成），又在提交／重载峰值前及时释放 parsed Manifest 与 field Sets；兼容 PATCH 在 L5038–5040 仍准确读取 `roleCompileMemo.compileCount()` 与 `counts.{capabilityReads,fieldCatalogReads}` 写入因果诊断；异常与 409 早退路径由幂等 `finally` 兜底。 |
| `webui/server/__tests__/row-policy-catalog-phase.test.ts` | 新增 H-01／B-04 专项回归用例（共 4 tests）：验证 `dispose()` 清空 `entries`/`files`、保留 `manifestFileReads === 1`、post-dispose 读抛 `row_policy_catalog_phase_disposed`；验证内部所有权 compact verify 自动释放；验证 caller-owned 密封窗口在磁盘删除 `category` 后仍基于密封快照通过且不被 verify 提前释放，手动释放后清空，新建窗口则捕获漂移并 fail-closed 拒绝且自动释放。 | **通过**。已将二修复审中仅靠临时探针验证的 B-04 漂移与 caller-owned 场景沉淀为仓内持久化回归。 |
| `webui/server/__tests__/row-policy-patch-window.test.ts` | 在独立预览路由、legacy PATCH 保存、object-version RACS PATCH 保存及 409 拒绝路径的既有测试中补充 `catalogPhase.disposed === true`、`entries.size === 0`、`files.size === 0`、`manifestFileReads === 1` 断言，同时保留 `roleCompileMemo.compileCount()`、`counts.capabilityReads`、`counts.fieldCatalogReads` 断言。 | **通过**。覆盖正常提交与早退路径的端到端相位释放与诊断计数守恒。 |

### 2.2 重点专项核查

| 核查项 | 核查方法 | 结果 |
|---|---|---|
| H-01 闭合与 B-04 防漂移 | 源码核对 `disposeRowPolicyCatalogPhase`、`RowPolicyPreviewWindow.dispose`、`phaseResolvedManifestFile`、`cachedCatalogEntry` 及两处入口的 `!window` 所有权判据 | **通过**。`entries`/`files` 在终态彻底清空；释放后再读经 `phase.disposed` fail-closed 抛错，杜绝静默重读磁盘漂移。 |
| `roles.ts` 与 `row-policy-routes.ts` 释放时机与诊断计数 | 逐行核对 `roles.ts:2621–2825`、`roles.ts:4740–5068`、`row-policy-routes.ts:207–306` 全部消费者顺序与 `finally` 块 | **通过**。无提前释放正在使用的快照；`roleCompileMemo.compileCount()`、`counts.capabilityReads`、`counts.fieldCatalogReads`、`catalogPhase.manifestFileReads` 均无丢失。 |
| DEV-T3 未被破坏 | 检查 `git diff -- webui/server/admin/req0161-first-grant.ts` 及 `roles.ts` 中 `enforceFirstGrantRevocationInvariant` 调用链 | **通过**。DEV-T3 统一控制面写权谓词逻辑完整保留，未受任何影响。 |
| 禁区文件边界（`acl.ts`、`ops-ktx-batch.ts`、前端） | 检查 `git diff` 与 `git status` | **通过**。DEV-T4b 未触碰 `acl.ts`（工作区 `acl.ts` 的 29 行新增全部为 `REQ-0191 D6` SQLite 只读守卫）、`ops-ktx-batch.ts` 及任何前端文件。 |
| M-01 边界确认 | `git grep -n "function mergeCapabilitySourceRefs" webui/server/proxy/acl.ts` | **如实记录**。`acl.ts:1210` 的 `mergeCapabilitySourceRefs`（多 Role 中间结构按 tool+physical 建桶）未在本批触碰，保持既有未关闭边界。 |
| Diff 格式检查 | `git diff --check -- <6 files>` | **通过**。退出码 `0`，无尾随空白或冲突标记。 |

## 3. 问题与非阻塞发现

**阻塞项：0。**

**非阻塞发现（不阻塞 T4b 静态收口，记作后续观察）：**

| ID | 发现说明 | 现状与后续边界 |
|---|---|---|
| N-01 | `createRowPolicyPreviewWindow` 中 `fieldCatalogFor` 与 `capabilityFor`（`webui/server/proxy/row-policy-preview.ts:744–768`）未在入口处直接前置检查 `catalogPhase.disposed`，而是依赖底层 `cachedCatalogEntry`／`phaseResolvedManifestFile` 抛错。 | 若误在 post-dispose 后调用 `capabilityFor` 或对 `schemaManifestCatalogProven !== true` 的连接调用 `fieldCatalogFor`，会先触发能力探测并递增 `counts.capabilityReads`（但绝不会静默重读磁盘 Manifest，B-04 仍严格闭合）。后续维护可在两处入口前置 `if (catalogPhase.disposed) return Promise.reject(new Error("row_policy_catalog_phase_disposed"))` 使 fail-closed 更早且不污染计数。 |
| N-02 | `roles.ts` 两处新增 `try { ... } finally { phaseWindow.dispose(); }`（L2622–2825、L4741–5068）为最小化 diff 未重排内部数百行缩进。 | 语法与语义完全正确，仅属可读性风格，可在后续顺手整理。 |
| N-03 | `previewRowPolicyDraft` 与 `verifyRowPolicyPreviewConfirmation` 的 `try ... finally` 位于 `buildRowPolicyPreviewSession` 返回之后。 | 若未传外部 `window` 且 `buildRowPolicyPreviewSession` 内部中途抛错，临时 `window` 无外部引用可由 GC 回收，无泄漏风险；行为安全。 |

## 4. 独立复跑验证结果

于 2026-12-05 在本机独立复跑（`PATH` 含 `/usr/local/bin`）：

### 4.1 定向 Vitest 回归套件

```bash
export PATH="/usr/local/bin:$PATH" && cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-save-normalize.test.ts \
  server/__tests__/row-policy-preview-compact.test.ts \
  server/__tests__/row-policy-catalog-phase.test.ts \
  server/__tests__/row-policy-patch-window.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/row-policy-preview-proof-routes.test.ts \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/capability-source-refs-projection.test.ts \
  server/__tests__/wal-role-routes.test.ts
```

- **总结果**：退出码 `0`；**Test Files: 9 passed (9)**，**Tests: 125 passed (125)**，总耗时 `16.67s`。
- **分文件明细**：
  - `server/__tests__/row-policy-patch-window.test.ts`：**3/3 passed**（4389ms）
  - `server/__tests__/row-policy-save-normalize.test.ts`：**12/12 passed**（3174ms）
  - `server/__tests__/row-policy-preview-proof-routes.test.ts`：**18/18 passed**（2399ms）
  - `server/__tests__/wal-role-routes.test.ts`：**17/17 passed**（540ms）
  - `server/__tests__/row-policy-preview-compact.test.ts`：**5/5 passed**（436ms）
  - `server/__tests__/row-policy-catalog-phase.test.ts`：**4/4 passed**（281ms）
  - `server/__tests__/row-policy-authority-generation.test.ts`：**32/32 passed**（126ms）
  - `server/__tests__/row-policy-preview-proof.test.ts`：**30/30 passed**（23ms）
  - `server/__tests__/capability-source-refs-projection.test.ts`：**4/4 passed**（9ms）

### 4.2 TypeScript 类型检查

```bash
export PATH="/usr/local/bin:$PATH" && npm --prefix webui run typecheck
```

- **结果**：退出码 `0`（`tsc --noEmit --incremental false -p tsconfig.json`，0 errors）。

## 5. 诚实边界

1. **静态 CR-PASS ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线。** 本报告仅确认 DEV-T4b 6 个文件的静态实现、H-01 释放与 B-04 防漂移守卫、禁区边界及定向单测／类型检查通过，不构成 UAT PASS、REQ-0172 功能合同收口或上线放行依据。
2. **Day-0 实测 RSS 峰值与 WRC 全套统一后置。** 本轮为静态审阅与本地临时项目单测，未在隔离 Docker（`target-3m` `2C/2Gi`）实测宽角色预览／保存的 RSS 峰值回落，也未执行 `UAT-SUITE-WIDE-ROLE-CARTESIAN`（WRC-R0、WRC-01–WRC-07）及真实前台浏览器＋即时计时；上述运行态与性能取证统一后置。
3. **M-01 未在本批触碰。** `webui/server/proxy/acl.ts:1210` 的 `mergeCapabilitySourceRefs` 多 Role 中间结构按 tool+physical 建桶问题不在 DEV-T4b 范围，本批未修改 `acl.ts`，该边界继续保留。
4. **审阅操作边界。** 本轮仅落盘本审阅报告，未修改任何运行代码，未修改 `docs/plans/`，未执行 `git commit`。
