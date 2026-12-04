# R2 残项 · B-2 围栏 managed mint 接线 · 主会话 CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2 残项／TB-172-W2（B-2 managed mint） |
| 基线 | Spec §「快路径权威代次（B-2）」；[CR2 residual R1／R2](./2026-12-04-r2-w4-172-w2-b2-codex-cr2.md) |
| 审阅人 | 主会话 coder（本切片） |
| 日期 | 2026-12-04 |
| 结论 | **接线完成（有条件）** — 诚实围栏答案下可 mint／confirm；**不**主张 G-172-B2 DONE |
| G-172-B2 | **仍为 TODO** |

## 本轮目标（仅本切片）

当 `publishFenceManaged` **且** `connectionFenceManaged` 实际为 `managed` 时，preview mint／写窗路径嵌入可供 `confirmExactCurrentProof` 快确认的 `authorityProof`／`authorityComposite`；围栏未管理时保持诚实 `strict_recompute`（**不**伪造 managed）。

## 接线内容

1. **连接能力围栏 ALS**（`connection-capability-fence.ts`）：`withConnectionCapabilityFence`／`isInsideConnectionCapabilityFence`；缺席＝`not_managed`。
2. **`resolveRowPolicyAuthorityEvidence`**（`row-policy-authority-generation.ts`）：按诚实围栏答案读复合快照并 `mintAuthorityProofFromSnapshot`；未独占 → `fence_not_exclusive` + null proof。
3. **Preview mint**：`resolveAuthorityProofForPreviewMint`；`proof.authorityMint` 可注入腿／围栏；显式 `authorityProof` 仍优先；未管理 → null。
4. **写窗 save**（`roles.ts` 八处）：`authorityCompositeForRowPolicySave` → `verifyRowPolicyPreviewConfirmation({ authorityComposite })`。发布窗内 publish＝managed；连接围栏未持有时仍 `fence_not_exclusive`（诚实严格复算）。permission 生产绑定仍待 171／能力登记生产者（本轮传 `null`）。

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
→ 3 files / 80 tests passed
```

（CR2 为 76；本轮 +4：unmanaged 严格、managed 快确认、managed 漂移 409、ALS 双围栏诚实性。）

定向断言：

| 场景 | 期望 |
|---|---|
| unmanaged 围栏 | mint proof = null；verify 不走 `path:"fast"` |
| managed + 匹配复合 | mint 嵌入 proof；verify `fast_confirm` |
| managed + 漂移 | verify `authority_drift`（409 姿势） |
| 仅 publish ALS | 仍 `fence_not_exclusive`（不伪造 connection managed） |

## 残项（G-172-B2 仍开）

| ID | 项 |
|---|---|
| R2′ | 171 FENCE／连接域锁生产持有点未接 `withConnectionCapabilityFence`；写窗 permission 绑定未由生产者灌入 |
| R3 | 能力诊断成功／失败恢复全路径 `register`／`invalidate` 未齐 |
| R4 | SC-04 快路径 P95／零逐表 I/O Docker／规模取证 |
| R5 | WAL 外部目录腿与 171 提交联调 |

**不放行** G-172-B2；不升 Spec 阶段；不 git commit。
