# Wave 2.3 — G1 正式封存进度

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 席位 | Wave 2／096-uat（Cursor） |
| 环境 | `compose-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；**2C／2Gi**；`target-3m` |
| 证据 | `inbox/uat-096-wave2-g1-2026-11-30/` |

## 已完成子项

| 项 | 判定 | 要点 |
|---|---|---|
| **R0 规模／资源冻结** | **PASS** | `uat:scale-baseline:check:target-3m` 全项 PASS（含 2C／2Gi）；身份见 `r0-identity.json` |
| **G1-02 暖态微基准（initialize）** | **PASS** | 顺序 200：P50＝47；并发 20：P50＝**194**／零基础指引。见 [G1-02 PASS](2026-11-30-cursor-wave2-g1-02-pass.md) |

## 修复要点（G1-02）

- 同 identity 指引 in-flight 合流；initialize 指引∥上游握手；上游 initialize 放行间隔 5ms（防 2C thrash）

## 未跑（完整 G1 封存仍缺）

- G1-01 取证校准；G1-02 完整旅程／正式变更窗；G1-03–06；G1-08（含 08-B v1.4 降级 200）
- 正式 `lucy_admin` 角色绑定回执与逐连接 Source 冻结表（暖态用 `demo_agent` bearer）

后续 G2／09-C…F 阻塞登记见 [wave2-g2-mix](2026-11-30-cursor-wave2-g2-mix.md)。

## 不可主张

- ≠ 完整 G1 全项封存；≠ G2；≠ SC-09／X6 全绿；≠ 功能合同收口；≠ 可上线
