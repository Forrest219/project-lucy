# R2-W2续／N-01 · YAML 成功路径 Proxy 激活确认 · 主会话 CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W2续／N-01 |
| 基线 | CR2 N-01 缺口（`docs/reviews/2026-12-04-r2-w2-171d-fence-codex-cr2.md`） |
| 审阅人 | 主会话（CR1 草稿） |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过 → 送独立 CR2**；仅闭合「远程 guardSync 时 runtimeAck 不得来自本地 commit」切片 |

## 本轮交付

1. **`AccessWriteGuardSync` 扩展**（`webui/server/admin/access-config.ts`）：可选 `confirmCommittedPolicy`／`confirmCutoff`／`releaseCommitted`。缺方法时诚实保持 `runtimeAck:false`。
2. **YAML 成功路径**：存在 `guardSync` 时，本地 `commitEffectivePolicy` 只证明控制面落盘；`runtimeAck` 仅取自 Proxy `confirmCommittedPolicy`。收窄保护须再经 `confirmCutoff`（2s）并写入 durable drained 标记后才 `releaseCommitted`；cutoff 失败保留远程保护，返回 `recovery_required` + `written:true` + `runtimeAck:true`（Spec §3 对齐）。
3. **ACL 准备**：成功提交后 `captureCommittedAclPreparation` + `writeAclPreparationFile`，供 Proxy 装载。
4. **UDS client**（`access-guard-client.ts`）：实现上述 confirm／release；新增 `ACCESS_POLICY_LEGACY_SWITCH`（`policyLegacy.switch`）。
5. **Proxy handler**（`start-split-test-plane.ts`）：`policyLegacy.switch` 校验 epoch／cold proof／digest／version，安装 prep，分配单调 `policyRev`，返回 activated 信封（legacy 冷快照无 `policyRevision`）。
6. **legacy `readGuardState`**：仅在 durable 审计标记证明时返回 `committed_pending_cutoff`／`committed_and_drained`；纯 `committed` 仍为 `null`。

## 修改文件

| 文件 | 变更 |
|---|---|
| `webui/server/admin/access-config.ts` | 接口扩展、成功路径 Proxy 确认、审计标记、`persisted` 回执 |
| `webui/server/runtime/access-guard-client.ts` | `confirm*`／`releaseCommitted`／`policyLegacy.switch` |
| `webui/server/runtime/start-split-test-plane.ts` | Proxy `ACCESS_POLICY_LEGACY_SWITCH` handler |
| `webui/server/proxy/authorization-barrier.ts` | 激活／排空 summary 标记 helper |
| `webui/server/access-store/legacy.ts` | `readGuardState` 证明态 |
| `webui/server/__tests__/access-config-audit-closure.test.ts` | N-01 正／负路径；纯增补不再虚报 runtimeAck |
| `webui/server/runtime/access-guard-client.test.ts` | legacy switch 信封校验 |
| `webui/server/__tests__/access-store-legacy.test.ts` | pending_cutoff／drained 读证明 |

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/access-config-audit-closure.test.ts \
  server/runtime/access-guard-client.test.ts \
  server/__tests__/access-store-legacy.test.ts
→ 3 files / 37 tests passed
```

未执行 Docker split 实跑、正式 UAT、浏览器、SSE 长连接或全库 lint／build。未 git commit。未开放 legacy split 写口（仍 `splitReadOnlyTest`）。未主张 G-171-FENCE／WRITE DONE，未升 Spec 阶段。

## 残项（仍挡整项出口）

| ID | 项 |
|---|---|
| T07 SSE | 2s 下游截断的真实 MCP／SSE 长连接取证未本轮 |
| Docker split | demo.split／跨进程实跑未本轮；本切片以单测＋handler 接线为主 |
| T08 | 正式身份＋两工具公共 MCP 配置写／幂等重放未本轮 |
| N-02／N-03 | 释放失败重连收敛、默认 split 写口仍关闭（见 CR2） |

**不放行** G-171-FENCE／G-171-WRITE；不登记 TB-171-D 整项 DONE。
