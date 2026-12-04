# R2 路径 1 · G-172-B2 生产 mint→confirm 受保护不可变夹具 · 主会话 CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2 路径 1／TB-172-W2（B-2 production mint→confirm／protected immutable fixture） |
| 基线 | Spec §「快路径权威代次（B-2）」；[W6](./2026-12-04-r2-w6-codex-remediation.md) W6-B2；[managed-mint CR2](./2026-12-04-r2-w4-172-w2-b2-managed-mint-codex-cr2.md)；[conn-fence CR2](./2026-12-04-r2-w5-conn-fence-permission-codex-cr2.md)；Taskboard **G-172-B2** |
| 审阅人 | 主会话 coder（本切片） |
| 日期 | 2026-12-04 |
| 结论 | **夹具与内容围栏合同接线完成（有条件）** — 受保护不可变夹具下 mint→confirm 快路径已验明；**不**主张 G-172-B2 DONE |
| G-172-B2 | **仍为 REVIEW**（见下方门禁建议；本切片不自行勾 DONE） |
| 172-SC-04 | **运行分项仍 BLOCKED → 建议转 R3**（P95／规模零目录 I/O 未取） |

## 本轮目标

1. 接线或验明**受保护不可变夹具**路径：`publishFenceManaged` + `connectionFenceManaged` + **`contentFenceManaged`** 均为 `managed` 时，preview mint 嵌入 `authorityProof`，save 侧 `confirmExactCurrentProof` 走 `fast_confirm`，并在测试中断言**零逐表目录 I/O**。
2. 负控：无不可变／未管理 → `strict_recompute`；漂移 → `authority_drift`（409 姿势）。
3. 对照 Taskboard：记录 **G-172-B2 接口交付** 与 **172-SC-04 运行性能** 是否可分列（接口 DONE vs 运行 BLOCKED→R3）。

## 根因与接线

W6 已指出：默认可外部改盘内容**不能**凭 ALS 锁标记变成不可变内容。此前 dual ALS `managed` 即可 mint，与 Spec「快路径仅适用于可证明…不可变版本」及 W6 诚实口径不符。

本轮：

| 变更 | 作用 |
|---|---|
| `answerContentFenceManaged`／`contentFenceManaged` 第三腿 | 缺省 `not_managed`；ALS 独占不得发明内容不可变 |
| `protectedImmutableAuthorityFenceAnswers()` | 受保护夹具／未来内容围栏生产者显式声明三腿 `managed` |
| `resolveRowPolicyAuthorityEvidence`／`readAuthoritativeCompositeSnapshot` | 三腿缺一 → `fence_not_exclusive` + null proof |
| `RowPolicyPreviewAuthorityMintOptions.contentFenceManaged` | preview mint 透传 |
| 单测：受保护夹具 mint→confirm、双 ALS 可变内容负控、漂移 409 | 接口合同取证 |

生产写窗（`runRolesAgentPublishWindow`）仍持有 publish＋connection；**内容围栏缺省仍 `not_managed`** → 现网默认可改盘树继续诚实严格复算，直到真实内容围栏生产者或受保护夹具注入 `managed`。

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
→ 3 files / 90 tests passed
```

（W5 conn-fence 为 87；本轮 +3：受保护夹具 mint→confirm＋零 I/O／同快照、无内容围栏严格复算、夹具漂移 409。）

定向断言：

| 场景 | 期望 | 结果 |
|---|---|---|
| 受保护夹具：双 ALS + `contentFenceManaged=managed` | mint 嵌入 proof；`confirmExactCurrentProof` → `fast_confirm`；verify `path:"fast"`；`onCatalogIo===0`；mint／confirm 同 snapshot digest | **通过** |
| 双 ALS 但无内容围栏（默认可改盘） | null proof；`fence_not_exclusive`／`contentFenceManaged=not_managed`；verify 不进 `path:"fast"` | **通过** |
| 受保护夹具 + 代次漂移 | `authority_drift`（409 姿势）；无 recompute session | **通过** |
| 仅 publish／仅 connection ALS | 仍 `fence_not_exclusive` | **通过（既有）** |

未执行 Docker／浏览器／规模 P95／全库 lint。未 git commit。未升 Spec 阶段。

## 编译器同快照消费

夹具断言：mint 时 `digestAuthoritativeCompositeSnapshot` 与 save 侧再读复合后的 digest **相等**，且 `confirmExactCurrentProof` 消费该同一 proven snapshot。  
这覆盖 B-2「控制面与策略编译器应消费同一已验证快照」的**接口面同代次合同**。完整策略编译器在生产写窗内绑定该 snapshot 的运行联调／规模取证仍属 172-SC-04／共享消费残项，不在本切片关闭。

## 残项

| ID | 项 | 说明 |
|---|---|---|
| R-PROD-MINT | 生产 preview 路由仍未主动注入 `authorityMint`＋真实内容围栏答案 | 缺省诚实严格；夹具已证明合同。真实 `verifyManagedContentFence` 生产者落地后再点亮现网 mint |
| R-SC04 | **172-SC-04** 快路径 P95 ≤ 100 ms、规模零逐表目录 I/O、四入口计时 | **未取** → 运行分项 **BLOCKED → R3** |
| R-171 | Gate 句「171 提交接口已对接」 | 仍依赖 G-171-FENCE／WRITE 闭合；不由本夹具单独满足 |
| R-SHARE | 173 T01 共享消费 | 须 G-172-B2＋G-171-FENCE；无可证明运行夹具时共享分项 BLOCKED |

## Gate G-172-B2 — 建议（本切片不自行勾 DONE）

对照 Taskboard：

> **G-172-B2**：172 Wave 2 B-2 **接口**经审查，覆盖兼容／WAL 的精确代次、内容证明及缺证严格复算分支；171 提交接口已对接。  
> G-172-B2 通过仅允许按接口接续……**无可证明夹具则该分项 BLOCKED**……  
> TB-172-W2：…**B-2 接口审查贡献 G-172-B2，运行快路径另取证**。

| 门禁句 | 本轮 | 建议 |
|---|---|---|
| B-2 接口：精确代次／内容证明／缺证严格／漂移拒绝 | **有条件满足**（受保护夹具＋内容围栏第三腿＋90 测绿） | 送独立 CR2 后，**接口面可主张 DONE** |
| 171 提交接口已对接 | **未由本切片关闭** | 仍须会同 G-171-FENCE／WRITE 出口；若门禁字面强制「已对接」则整门保持 REVIEW 直至 171 齐 |
| 172-SC-04 运行快路径 P95／零目录 I/O | **未做** | **运行分项 BLOCKED → R3**；**不得**用严格复算或接口单测冒充 SC-04 PASS |

### 分列裁定（推荐）

1. **接口交付 vs 运行性能可以分列**（与 Taskboard／进度板「无可证明夹具仅对应运行分项 BLOCKED，不自动放行接口」一致）：  
   - **172-SC-04 运行** → **BLOCKED → R3**（本轮明确）。  
   - **G-172-B2 接口** → 在独立 CR2 通过、且委托人／Codex 对「171 提交接口已对接」字面作出口解释（已对接／明示豁免／与 FENCE 同批勾）后，**可以 DONE**；**本 CR1 不勾**。
2. 若严格按门禁全文「171 提交接口已对接」一字不漏：在 171 未齐前 **G-172-B2 保持 REVIEW**，即使 B-2 夹具已绿——**本切片推荐维持 REVIEW，待 CR2＋171 口径闭合后再勾**。
3. **禁止**：宣称快路径已在默认可改盘生产树上交付；宣称 172-SC-04 PASS；本切片作者自勾 G-172-B2 DONE。

**本 CR1 正式状态：G-172-B2 = REVIEW（有条件加强，送 CR2）。172-SC-04 = BLOCKED→R3。**

## 合并建议

- 本切片（内容围栏第三腿＋受保护夹具测例）有条件可合入开发树，作为接口取证，**不是** Gate DONE 证据包的最终勾销。  
- 产品主张：不得宣称快路径已交付或 G-172-B2 关闭。
