# R2-W5 · 连接能力围栏登记 + 写窗 permission 绑定 · 主会话 CR1

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W5／TB-172-W2（B-2 residuals R2′／R3） |
| 基线 | Spec §「快路径权威代次（B-2）」；[managed-mint CR2](./2026-12-04-r2-w4-172-w2-b2-managed-mint-codex-cr2.md) R2′／R3 |
| 审阅人 | 主会话 coder（本切片） |
| 日期 | 2026-12-04 |
| 结论 | **接线完成（有条件）** — 生产登记持有围栏；写窗 permission 由锁内基线诚实灌入；**不**主张 G-172-B2 DONE |
| G-172-B2 | **仍为 TODO** |

## 本轮目标（仅本切片）

1. **连接能力围栏生产持有（登记）**：能力诊断／probe 成功后，仅将 `status=proven` 快照 `register` 进 `sharedConnectionCapabilitySnapshotRegistry`，且登记发生在 `withConnectionCapabilityFence`（sync）内；`unknown` 不得登记为 proven；失败恢复／配置变更先 `invalidate` 再允许新登记（`project.ts` 改盘路径既有 invalidate 保留）。
2. **写窗 permission 绑定**：`authorityCompositeForRowPolicySave` 停止硬编码 `permission: null`；从锁内基线组装 compat（CAS／内容／角色·Agent／模板／启用表／工具分类）或 WAL（调用方已确认的 revs）；缺证 → null → 严格复算；**不**伪造字段。
3. 保持双 ALS 诚实：仅 publish 或仅 connection 围栏仍 `fence_not_exclusive`；本切片**不**把整段 save 窗包进 connection fence（171 域锁 owner 仍开）。

## 接线内容

| 文件 | 变更 |
|---|---|
| `webui/server/proxy/row-policy-capability.ts` | `registerProvenConnectionCapabilitySnapshot`（围栏内 register）；`settleConnectionCapabilityAuthority`：proven→register，unknown→invalidate；`resolveCatalogCapabilityForConnection` 缓存未命中后 settle |
| `webui/server/admin/row-policy-authority-generation.ts` | `digestRolesAgentsAuthorityInputs`／`digestTemplateAuthorityInput`；`buildPermissionAuthorityBindingFromLockBaseline`（compat／WAL fail-closed） |
| `webui/server/admin/roles.ts` | `permissionBindingFromLockInternalBaseline`（优先完整 WAL 基线，否则 access.yaml + ACL prep／启用表 digest 组装 compat）；`authorityCompositeForRowPolicySave` 传入该 permission |
| `webui/server/__tests__/row-policy-authority-generation.test.ts` | +4：围栏登记、unknown 失效不登记、lock-baseline helper、roles 静态锁 |

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
→ 3 files / 87 tests passed
```

（managed-mint CR2 为 83；本轮 +4。）

定向断言：

| 场景 | 期望 |
|---|---|
| proven register | 在 connection fence 内写入；退出后 `not_managed` |
| unknown 诊断 | 清除既有 proven；registry 无 unknown「proven」登记 |
| lock-baseline helper | 完整 compat／WAL → binding；缺字段 → null |
| save composite | 调用 lock-baseline 生产者；不再 `permission: null` |
| 双 ALS | 既有测例仍要求 publish＋connection 同时 managed |

未执行 Docker／浏览器／规模 P95／全库 lint。未 git commit。未升 Spec 阶段。

## 残项（G-172-B2 仍开）

| ID | 项 | 说明 |
|---|---|---|
| R2′′ | 写窗 save 路径仍未在整段 confirm 上持有 `withConnectionCapabilityFence` | permission 已灌入；connection fence 答案在 save 链上仍多为 `not_managed` → 现网仍诚实严格复算 |
| R4 | SC-04 快路径 P95／零逐表 I/O Docker／规模取证 | 未取 |
| R5 | WAL 外部目录腿与 171 提交联调；生产 WAL baseline 自动灌入 | 本轮仅接受已确认 WAL 形状；compat 为默认生产者 |
| R6 | 171 FENCE／域锁 owner 与 G-171-FENCE 闭合 | Gate「171 提交接口已对接」仍未满足 |

## Gate G-172-B2

| 门禁句 | 本轮 |
|---|---|
| 「B-2 接口经审查…」 | 接口＋登记／permission 生产者：**有条件加强** |
| 「171 提交接口已对接」 | **未满足** |
| 运行快路径／共享消费取证 | **未做** |

**裁定：G-172-B2 = TODO（不 DONE）。** 不得宣称快路径已交付。
