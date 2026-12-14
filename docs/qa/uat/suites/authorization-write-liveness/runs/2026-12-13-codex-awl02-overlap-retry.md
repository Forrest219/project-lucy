# 2026-12-13 AWL-02 重叠保存与忙回包（PASS WITH GAP）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-02 核心忙回包与重试 PASS；batch_import／legacy／RACS 未跑** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；覆盖层 `rss-waiver`（928／1024） |
| 复用证据 | [HWS-02 三路重叠写](../../../high-watermark-503-504-stress/runs/2026-12-13-codex-hws02-overlap.md)（同一候选、同一栈、同一夹具） |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws02/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws02/report.json) |

## 结论

**PASS WITH GAP**：三笔同域重叠写（`uat_role_wide_3k`／`_wide_3k_b`／`_wide_3k_c`，各 2,800 表）中，首笔 **200**、第二笔 **409 `ROW_POLICY_PREVIEW_REQUIRED`（`baseline_changed`）**、第三笔 **409 `ACCESS_WRITE_BUSY`**（`retryAfterSeconds=5`、`admitted=false`、`holder=null`）；对失败笔重新预览＋重试均 **200**，还原 200，零副作用、零 OOM、`ktx-daemon` 零重启。

## 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 三笔同域重叠 | 1×200、1×`baseline_changed`、1×`ACCESS_WRITE_BUSY` | PASS（含重试） |
| 5 秒 `Retry-After` | `retryAfterSeconds=5` | PASS |
| `admitted: false` | 出现 | PASS |
| 允许的 holder 字段 | `holder=null` | PASS |
| 零副作用 | 失败笔未写入；还原 200 | PASS |
| 释放后可再提交 | 重试 **200** | PASS |
| 容器 | `OOMKilled=false`、`ktx-daemon` 零重启 | PASS |

## GAP

- 「两笔不同对象重叠且锁在预算内释放时**均 200**」未满足：第二笔需客户端重新预览＋重试才 200；与 HWS-02 同源，属 Spec 语义差异（见总计划 §5.8）。
- 真实 `batch_import` 持槽跨 15 秒未跑。
- 两条 PATCH 的 legacy 与 RACS 模式未分别取证。
- Role／Agent 创建及 Role 复制的忙回包未对照。
- `REQ-0144` 同一会话 429 对照未跑。
