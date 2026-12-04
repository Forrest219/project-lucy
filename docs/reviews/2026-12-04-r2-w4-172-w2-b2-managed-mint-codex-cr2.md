# R2 残项 · B-2 managed mint 接线 · 独立 CR2

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2 残项／TB-172-W2（B-2 managed mint wiring） |
| 基线 | Spec §「快路径权威代次（B-2）」；[managed-mint CR1](./2026-12-04-r2-w4-172-w2-b2-managed-mint-cr1.md)；[接口面 CR2](./2026-12-04-r2-w4-172-w2-b2-codex-cr2.md) |
| 审阅人 | 独立 reviewer 子代理（Composer）；**Codex MCP 本轮不可用**，以本机代码／Spec／门禁对照完成复核 |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过（conditional pass）** |
| G-172-B2 | **仍为 TODO** — 不主张 DONE |

## 结论摘要

managed-mint 接线切片在 CR1 基础上经复核可用：双 ALS 诚实（仅 publish／仅 connection 均不得 mint）、`roles.ts` 八处写入口均传入 `authorityComposite`＋`authorityProof`、unmanaged／空 proof 不得进快路径分支。本轮修掉 2 个 P1 并补测后单测全绿。  
Gate 仍要求 171 围栏生产持有、permission 生产者灌入与 SC-04 运行取证，故 **conditional pass，G-172-B2 保持 TODO**。

## 焦点对照

| 焦点 | 判定 | 证据 |
|---|---|---|
| Dual ALS honesty（publish-only 不得快路径） | **通过（修后加强）** | `resolveRowPolicyAuthorityEvidence` 双腿均须 `managed`；测例覆盖 publish-only、**connection-only**、双 ALS 成功 |
| `roles.ts` 八处传 `authorityComposite` | **通过** | 八处 `verifyRowPolicyPreviewConfirmation` 均带 `authorityComposite`／`authorityProof`；静态测例锁 8 |
| unmanaged mint 不为 null proof 开绿灯 | **通过（修后）** | verify 快路径门仅接受非空字符串；null／`""`／空白＋proven 复合仍不走 `path:"fast"` |
| `withConnectionCapabilityFence` sync 语义 | **通过（修后）** | 非 `async function` 包装；嵌套一律 `ALS.run` 重入；sync→async thenable 跨 await 仍 managed |

## Spec B-2／接线对照

| 要求 | 判定 | 说明 |
|---|---|---|
| 快路径仅 fence-managed 不可变代次 | **通过** | 双围栏缺一 → `fence_not_exclusive`＋null proof |
| Preview mint 嵌入／省略诚实 | **通过** | `resolveAuthorityProofForPreviewMint`；无 `authorityMint`／未管理 → null |
| 写窗 confirm 消费复合 | **通过** | `authorityCompositeForRowPolicySave` → 八处 verify |
| 缺证 → 严格复算 | **通过** | null／空白 proof 不进快路径；incomplete composite → strict |
| 明确漂移 → 409／`authority_drift` | **通过** | managed＋漂移测例；`path:"fast"` 拒绝姿势 |
| 171 提交／permission 生产绑定 | **未满足** | save helper 仍 `permission: null`；连接围栏生产持有点未接 |

## 本轮 P1 修复（CR2）

| ID | 问题 | 影响 | 修复 |
|---|---|---|---|
| P1-1 | `verifyRowPolicyPreviewConfirmation` 以 `authorityProof !== undefined` 进入快路径分支，显式 `null`／空白也会走进 `confirmExactCurrentProof` | unmanaged mint 的 null proof 在门面上被当成「有权威字段」；与「仅非空证据才可快确认」合同不符，后续改动易误开绿灯 | 仅当 trim 后非空字符串才进入快路径；null／`""`／空白直接严格复算；补测 proven 复合亦不得 `path:"fast"` |
| P1-2 | `withConnectionCapabilityFence` 为 `async function`＋嵌套 early-return `fn()`，与 publish-coordinator 嵌套重入不一致 | sync 外层返回内层 async thenable 时，依赖隐式 ALS 传播；语义脆弱，不符合本切片「sync semantics」合同 | 改为同步返回 `ALS.run` Promise；嵌套一律 re-`run`；补 sync／嵌套／退出后 `not_managed` 测例 |

未改 Spec 阶段；未 git commit；未登记 G-172-B2 DONE。

## 非阻塞／残项（承接 CR1／接口 CR2）

| ID | 项 | 说明 |
|---|---|---|
| R2′ | 171 FENCE／连接域锁未接 `withConnectionCapabilityFence`；写窗 permission 仍为 `null` | 现网 save 诚实严格复算；快路径生产仍未点亮 |
| R3 | 能力诊断成功／失败恢复全路径 `register`／`invalidate` | 接口面 CR2 已记；本切片未扩 |
| R4 | SC-04 快路径 P95／零逐表 I/O Docker／规模取证 | 未取 |
| R5 | WAL 外部目录腿与 171 提交联调 | 未做 |
| N1 | dry-run delete 在 publish 窗外跑 verify | 围栏答案诚实为 `not_managed` → 严格；可接受 |
| N2 | 显式 `authorityProof`／`authorityMint` 围栏 override 信任服务端生产者 | 与 CR1「可注入」一致；伪造仍须过 save 侧 fence-fresh 复合 |

## 测试

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
→ 3 files / 83 tests passed
```

（managed-mint CR1 为 80；本轮 +3：null／空白不绿通、fence sync 语义、roles 八处静态锁。既有 ALS 测例扩 connection-only。）

未执行 Docker／浏览器／规模 P95／全库 lint。

## Gate G-172-B2

| 门禁句 | 本轮 |
|---|---|
| 「B-2 接口经审查，覆盖兼容／WAL 精确代次、内容证明及缺证严格复算」 | **接线审查：有条件满足**（P1 已修） |
| 「171 提交接口已对接」 | **未满足** → 门禁不得 DONE |
| 运行快路径／共享消费取证 | **未做** |

**裁定：G-172-B2 = TODO（不 DONE）。** TB-172-W2 整项不标 DONE。Spec 不升 S4／S5。

## 建议修复顺序（后续）

1. 171 围栏 owner 生产路径包 `withConnectionCapabilityFence`，写窗灌入 fence-owned permission 绑定。  
2. 能力诊断成功／失败恢复全路径 `register`／`invalidate`。  
3. SC-04 快路径计时＋零逐表 I/O 计数取证。  
4. 再评 G-172-B2；会同 G-171-FENCE 接续 173 T01。

## 合并建议

- **本接线切片**：有条件可合入主线开发树（在已修 P1 前提下），不作为 Gate DONE 证据。  
- **产品主张**：不得宣称快路径已交付或 G-172-B2 关闭。
