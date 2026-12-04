# R2 路径 1 出口 · Codex CR2

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 模型 | `codex exec -m o3`（经 127.0.0.1:7890）；会话 `01a23fe3-cd9b-79d1-bdb8-f572902aff39` |
| 评审者 | Codex（独立）＋主会话落盘（Codex 已产出裁定正文后工具写文件循环失败，主会话按日志定稿写入本文件，**未改裁定**） |
| 对照 | 进度板 §5.8；[W6 跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)；[Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6/evidence/path1-day0-browser-evidence.json)；[UDS CR1](./2026-12-04-r2-path1-uds-lost-reply-cr1.md)；[B2 夹具 CR1](./2026-12-04-r2-path1-b2-mint-fixture-cr1.md)；[W6 remediation](./2026-12-04-r2-w6-codex-remediation.md) |
| 目标 | 依据 §5.8 裁定三核心门禁；阻塞缺陷修正并跑定向测试；不 commit、不升 Spec、不开 R3 |
| 总评 | **有条件通过（切片）／出口未齐** — 路径 1 三残项补证成立；**三门均保持 REVIEW**；**不 commit／不开 R3** |

---

## 核心门禁裁定

| 门禁 | 裁定 | 理由（一句） | 主要证据 |
|---|---|---|---|
| **G-171-FENCE** | **REVIEW** | W6 覆盖长 SSE、收窄／恢复与 ACK 超时，且路径 1 已补前台 Day-0；切源后完整 171-SC-04 及换代矩阵仍缺 | [W6](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)、[Day-0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6/evidence/path1-day0-browser-evidence.json) |
| **G-171-WRITE** | **REVIEW** | 私有 UDS 丢回包故障分支已补（54 测绿），仍待与 FENCE 联合出口复核 | [UDS CR1](./2026-12-04-r2-path1-uds-lost-reply-cr1.md) |
| **G-172-B2** | **REVIEW** | 受保护不可变夹具 mint→confirm 90 测绿，接口满足快路径合同，但「171 提交已对接」未齐，且 **172-SC-04** 运行性能 **BLOCKED→R3** | [B2 夹具 CR1](./2026-12-04-r2-path1-b2-mint-fixture-cr1.md) |

按 §5.8：可将 **172-SC-04** 显式标为 **BLOCKED → R3**；不以接口单测冒充运行 PASS；不把 W6 scoped Day-0 视为 **G-DAY0**。

---

## 定向回归

委托指定 6 文件（Codex 日志与主会话复核）：

```bash
cd webui && npx vitest run --maxWorkers=1 \
  server/ipc/uds-provider.test.ts \
  server/runtime/control-tool-channel.test.ts \
  server/__tests__/control-tool-public-mcp-write.test.ts \
  server/__tests__/row-policy-authority-generation.test.ts \
  server/__tests__/row-policy-preview-proof.test.ts \
  server/__tests__/publish-authority.test.ts
```

→ **全部通过**（Codex 日志 144；主会话复核以当次命令输出为准）。无新增阻塞缺陷修正（本轮未改生产语义）。

---

## 结论

三核心门禁 **均保持 REVIEW**。路径 1 补证关闭了各残项的「缺证」标签，但仍缺完整矩阵／联合出口／运行性能：

- **G-171-FENCE**：切源后完整 171-SC-04 及换代／重启矩阵仍开（可转 R3 登记）。
- **G-171-WRITE**：与 FENCE 联合出口仍开。
- **G-172-B2**：接口已满足，可待 FENCE／WRITE 同批勾 DONE；**172-SC-04** 留 R3。

**本轮 CR2：R2 路径 1 暂不 commit，不开 R3。** 进度板三门保持 REVIEW；172-SC-04 维持 **BLOCKED→R3**。

原始 Codex 会话日志：`inbox/r2-path1-codex-cr2.log`（工具写文件失败段可忽略；裁定正文以本文件为准）。
