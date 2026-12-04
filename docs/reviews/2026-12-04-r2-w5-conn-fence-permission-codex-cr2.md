# R2-W5 · 连接能力围栏登记 + 写窗 permission 绑定 · 独立 CR2

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W5／TB-172-W2（B-2 residuals R2′／R3） |
| 基线 | Spec §「快路径权威代次（B-2）」；[conn-fence CR1](./2026-12-04-r2-w5-conn-fence-permission-cr1.md)；[managed-mint CR2](./2026-12-04-r2-w4-172-w2-b2-managed-mint-codex-cr2.md) |
| 审阅人 | 独立 reviewer 子代理；**Codex CLI `o3` via proxy**（`codex exec --ephemeral -m o3`）＋本机代码对照 |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过（conditional pass）** |
| G-172-B2 | **仍为 TODO** — 不主张 DONE |

## 结论摘要

R2-W5 切片在 CR1 接线基础上经独立复核可用：proven 登记持有 connection fence；unknown 只 invalidate、永不记为 proven；写窗 permission 由锁内基线诚实灌入（compat／WAL fail-closed）；双 ALS 仍要求 publish＋connection 同时 `managed`；save 路径在 `connectionFenceManaged=not_managed` 时保持 `fence_not_exclusive`／null proof（诚实严格复算）。Codex 与本轮人工对照均未发现 P1。补强 2 处回归断言后单测全绿。  
Gate 仍缺 171 提交围栏整段持有与 SC-04 运行取证，故 **conditional pass，G-172-B2 保持 TODO**。

## 焦点对照

| 焦点 | 判定 | 证据 |
|---|---|---|
| Dual-ALS honesty（仅 publish／仅 connection 不得 mint） | **通过** | `resolveRowPolicyAuthorityEvidence` 双腿均须 `managed`；测例覆盖 publish-only（save 模型）、connection-only、双 ALS 成功 |
| Unknown never registered as proven | **通过（测例加强）** | `registerProvenConnectionCapabilitySnapshot` 硬编码 `status:"proven"` 且在 `withConnectionCapabilityFenceSync` 内写入；`settleConnectionCapabilityAuthority` 对 unknown 仅 `invalidate`；测例断言登记当下 fence=`managed`，且 unknown 诊断后 registry 无条目 |
| Permission from lock baseline never invented | **通过（测例加强）** | `buildPermissionAuthorityBindingFromLockBaseline` → compat／WAL 构建器 fail-closed；缺字段／空白 `templateDigest` → null；缺模板 digest-of-null 仍为合法非空 digest；`roles.ts` `permissionBindingFromLockInternalBaseline` catch → null |
| Save path honest when `connectionFenceManaged=not_managed` | **通过** | `authorityCompositeForRowPolicySave` 未包 connection fence → 现网答案多为 `not_managed` → `fence_not_exclusive`＋null proof；publish-only ALS 测例显式锁 save 模型 |

## Spec B-2／接线对照

| 要求 | 判定 | 说明 |
|---|---|---|
| 能力诊断成功后 proven 登记进共享 registry，且在 connection fence 内 | **通过** | `registerProven`＋`settle` proven 分支；登记中 `isInsideConnectionCapabilityFence()===true` |
| unknown 不得登记为 proven；失败恢复先 invalidate | **通过** | settle unknown→invalidate；fixture 测例 |
| 写窗 permission 由锁内基线灌入，停止硬编码 `null` | **通过** | `permissionBindingFromLockInternalBaseline`＋静态锁测例；不再 `permission: null` |
| 缺证／围栏不齐 → 严格复算 | **通过** | incomplete permission／单腿 fence → unavailable；verify 不绿通 |
| 171 提交整段持有 connection fence | **未满足** | CR1 R2′′；本切片刻意不包整段 save |
| SC-04 快路径运行取证 | **未做** | R4 |

## 本轮 P1 修复（CR2）

无。Codex `o3` 与独立人工复核均未发现本切片诚实性／正确性 P1。

## 本轮测例加强（非 P1）

| ID | 加强点 | 说明 |
|---|---|---|
| T1 | 登记当下必须 `managed` | 对 `sharedConnectionCapabilitySnapshotRegistry.register` 临时代理，断言 `registerProven` 写入时 fence 为真，退出后为假 |
| T2 | 缺模板 digest-of-null／空白拒绝 | `digestTemplateAuthorityInput(undefined)` 产出非空 digest 可进 compat；`templateDigest: ""` 仍 fail-closed |
| T3 | save 模型 publish-only 显式 `authorityProof === null` | 在既有双 ALS 测例上标明 save 路径合同 |

## 非阻塞／残项（承接 CR1／managed-mint CR2）

| ID | 项 | 说明 |
|---|---|---|
| R2′′ | 写窗 save 整段仍未持有 `withConnectionCapabilityFence` | permission 已灌入；connection fence 答案多为 `not_managed` → 现网诚实严格复算 |
| R4 | SC-04 快路径 P95／零逐表 I/O Docker／规模取证 | 未取 |
| R5 | WAL 外部目录腿与 171 提交联调；生产 WAL baseline 自动灌入 | 本轮仅接受已确认 WAL 形状；compat 为默认生产者 |
| R6 | 171 FENCE／域锁 owner 与 G-171-FENCE 闭合 | Gate「171 提交接口已对接」仍未满足 |
| N1 | registry API 仍允许 `status:"unknown"` 登记 | 生产 settle／`registerProven` 不走该路径；composite 亦拒绝 unproven；非本切片阻塞 |

## 测试

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
→ 3 files / 87 tests passed
```

（与 CR1 同为 87：本轮在既有 `it` 内加强断言，未新增用例名。）

未执行 Docker／浏览器／规模 P95／全库 lint。未 git commit。未升 Spec 阶段。

## Gate G-172-B2

| 门禁句 | 本轮 |
|---|---|
| 「B-2 接口经审查，覆盖兼容／WAL 精确代次、内容证明及缺证严格复算」 | **接线审查：有条件满足**（登记＋permission 生产者诚实） |
| 「171 提交接口已对接」 | **未满足** → 门禁不得 DONE |
| 运行快路径／共享消费取证 | **未做** |

**裁定：G-172-B2 = TODO（不 DONE）。** TB-172-W2 整项不标 DONE。Spec 不升 S4／S5。不得宣称快路径已交付。

## 建议修复顺序（后续）

1. 171 围栏 owner 生产路径包 `withConnectionCapabilityFence`，写窗整段持有 connection fence。  
2. SC-04 快路径计时＋零逐表 I/O 计数取证。  
3. WAL 生产 baseline 自动灌入与 171 提交联调。  
4. 再评 G-172-B2；会同 G-171-FENCE 接续 173 T01。

## 合并建议

- **本接线切片**：有条件可合入主线开发树，不作为 Gate DONE 证据。  
- **产品主张**：不得宣称快路径已交付或 G-172-B2 关闭。
