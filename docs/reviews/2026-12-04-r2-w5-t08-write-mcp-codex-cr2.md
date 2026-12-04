# R2-W5／T08 · 公共 MCP 控制写转发 · 独立 CR2（Codex）

| 字段 | 内容 |
|---|---|
| 批次／轮次 | R2-W5 |
| TB | TB-171-D（T08 向 G-171-WRITE 推进；本轮非整项闭合） |
| 合同 | Spec §3 7879→5174 转发／幂等重放／`persisted`·`runtimeAck`；Plan T08；门禁 **G-171-WRITE** |
| 前置 | [CR1](./2026-12-04-r2-w5-t08-write-mcp-cr1.md) |
| 审阅人 | 独立 CR2：Codex CLI `o3`（`--ephemeral`，经 `127.0.0.1:7890`）＋本地核对／修 P1 |
| 基线 | `lucy-v0.40`，HEAD `bfb2582c`＋送审工作区 T08 切片（`ops-tools.ts`／`control-tool-public-mcp-write.test.ts`／CR1） |
| 日期 | 2026-12-04 |
| 结论 | **有条件通过（PASS after P1 fixes）** |
| G-171-WRITE | **仍为 TODO** — **不主张 DONE** |

## 结论摘要

Codex 独立审阅裁定 **PASS_WITH_FIXES**（无 P0）。本机已按 Must-fix 修齐 P1 并补测后，CR1 的 P-01～P-06 本机自动化证据成立：两 Wave-A 工具经公共 MCP→`forwardControlTool`→唯一写者成交；同键权威回执／丢包重放；未装配转发 fail-closed；回执分列 `persisted`／`runtimeAck`／`operationId`。

**诚实边界维持**：夹具 `lucy_config` ≠ owner 现网签发 0161 身份；in-process UDS≠ Docker／真实 7879↔5174 split；本进程 `runtimeAck:true` ≠ 跨进程 Proxy 激活代次证明。

**不放行 G-171-WRITE／G-171-FENCE**；不登记 TB-171-D 整项 DONE；不升 Spec 阶段；不主张 UAT PASS、功能合同收口或可上线。

## 审阅基线与限制

已阅读 [CR1](./2026-12-04-r2-w5-t08-write-mcp-cr1.md)，对照源码与定向 vitest（非 Docker）：

| 文件 | 角色 |
|---|---|
| `webui/server/ops/ops-tools.ts` | Wave-A 回执标注；幂等键规范化（CR2 P1 修复） |
| `webui/server/__tests__/control-tool-public-mcp-write.test.ts` | 公共 MCP 转发两工具＋幂等／丢包／sole-writer 负例＋回执／键门单元 |
| `webui/server/runtime/control-tool-channel.ts` | `forwardControlTool`／`unavailable`≤256 透传 |
| `webui/server/proxy/mcp-proxy.ts` | `dataPlane.invokeControlPlaneTool` 缺省 fail-closed |
| `webui/server/ops/__tests__/ops-authority.test.ts` | 快照权威／写路径回归 |
| `webui/server/runtime/control-tool-channel.test.ts` | 转发通道回归 |

未执行 Docker split／`demo:upgrade:split`、正式 UAT、浏览器、完整 SC-03 混压、全库 lint／build。未 git commit。未主张门禁 DONE。

## Codex 发现 → 本轮修复

| Sev | 发现 | 处置 |
|---|---|---|
| **P1** | `idempotency_key` 仅非空校验即回写为 `operationId`；与 `unavailable()` 仅透传 ≤256 分裂 | **已修**：`normalizeOpsIdempotencyKey`（trim、≤256、拒 C0／DEL）；写入口早拒 `ops_idempotency_key_required` |
| **P1** | 同上与 `control-tool-channel` 丢包回落对账风险 | **已修**（入口统一门禁）；`unavailable` 逻辑保持 ≤256 透传 |
| **P1** | `annotateWaveAWriteReceipt` 对 `pending`／未知态不标注，留给消费方猜 | **已修**：else → `persisted:false, runtimeAck:false`；注释写明诚实边界 |
| **P2** | 集成测未覆盖 failed／pending_activation 标注分支 | **已补**单元矩阵（含 `failed`／`pending_activation`／`recovery_required`／`pending`／未知） |
| **P2** | `runtimeAck` 跨进程语义待 Docker | **维持** CR1 D-03；不升主张 |

无 P0（安全／双写）缺陷。

## 合同对照（独立核对）

| 审查项 | 判定 | 证据 |
|---|---|---|
| 两 Wave-A 经公共 MCP＋forward 成交 | **通过（本机集成）** | `lucy_ops_connection_tables`＋`lucy_ops_source_import` preview→commit；落盘 ktx／overlay |
| 同幂等键重放权威回执、不双提交 | **通过** | `replayed:true`＋`persisted`／`runtimeAck`／`operationId`；`ops_operations`／`ops_targets` 各 2 |
| 写者已提交、转发回包丢失 → 同键恢复 | **通过** | 首次 `ACCESS_CONTROL_WRITER_UNAVAILABLE`；重放权威回执；YAML 不变；operation×1 |
| 未装配 `invokeControlPlaneTool` fail-closed | **通过** | 预览亦 UNAVAILABLE；ktx 不变 |
| 0161 合同形身份 | **夹具通过** | Role `lucy_config`＋两 grant＋精确连接；**≠** owner 签发 |
| Wave-A 双阶段回执 | **通过（含 CR2 补齐）** | succeeded／已认领失败态／pending·未知显式字段 |
| 幂等键与 forward 回落对齐 | **通过（CR2 修复）** | 超长键公共 MCP 早拒、零落盘 |
| Docker split／正式身份／policyRev | **未取证** | 仍挡 G-171-WRITE |

## CR1 主张核对

| CR1 证明 ID | CR2 |
|---|---|
| P-01 两 Wave-A 经公共 MCP＋forward 成交 | **确认**（本机代理集成） |
| P-02 0161 合同形夹具可驱动 | **确认**；诚实：fixture ≠ owner-minted |
| P-03 同键重放权威回执、不双提交 | **确认** |
| P-04 丢包后同键恢复 | **确认** |
| P-05 未装配转发 fail-closed | **确认** |
| P-06 控制面接收／落盘可核对 | **确认**（dispatch＋`ops_*`＋文件） |
| 「不主张 G-171-WRITE DONE」 | **维持** |

## 仍挡 G-171-WRITE 的缺口（照 CR1 D-01..D-05）

| ID | 缺口 | CR2 |
|---|---|---|
| D-01 | Docker／真实 7879↔5174＋`bindControlOpsAuthority`／激活端点 | **仍挡** |
| D-02 | 隔离卷 owner 签发 `lucy_config`／精确连接 Token | **仍挡** |
| D-03 | `policyRev`／跨进程 Proxy `runtimeAck` 与 N-01 同操作核对 | **仍挡**（in-process ≠ split） |
| D-04 | 默认 `splitReadOnlyTest` Admin HTTP 写口仍只读实验像 | **仍挡** |
| D-05 | 会同 T05–T07／N-01／FENCE 整项出口 | **仍挡** |

## 验证

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/control-tool-public-mcp-write.test.ts \
  server/ops/__tests__/ops-authority.test.ts \
  server/runtime/control-tool-channel.test.ts
→ 3 files / 24 tests passed
```

（CR1 报告 21；本轮 +3：回执矩阵、键规范化、超长键公共 MCP 早拒。）

直接 `npx vitest`；未跑 npm pretest／全库 lint／build。未 git commit。未执行 Docker 重建与 split 实跑。

## Gate G-171-WRITE

| 门禁句 | 本轮 |
|---|---|
| 公共 MCP 写经唯一写者转发／幂等／丢包可验 | **本机自动化切片：有条件满足** |
| 正式身份／Docker split／激活联验／FENCE 同出 | **未满足** |

**裁定：G-171-WRITE = TODO（不 DONE）。** 不放行 G-171-FENCE；不登记 TB-171-D 整项 DONE；Spec 不升阶段。

## 建议后续顺序

1. Docker split：7879↔5174 双进程＋Wave-A 成交／丢包重放（D-01／D-03）。  
2. 隔离卷 owner 签发 0161 身份联验（D-02）。  
3. 会同 T05–T07／N-01／FENCE 与 demo.split 写口出口后再评门禁（D-04／D-05）。

## 合并建议

- **T08 本机切片**：P1 已修齐、定向 24 测绿，可作为向 G-171-WRITE 推进的证据件合入开发树，**不得**单独作为门禁 DONE 证据。  
- **产品主张**：不得宣称公共 MCP 写已在 Docker／客户拓扑交付，不得宣称 G-171-WRITE 关闭。

**CR2 有条件通过 R2-W5／T08 公共 MCP 写转发本机证据切片；不主张 G-171-WRITE DONE。**
