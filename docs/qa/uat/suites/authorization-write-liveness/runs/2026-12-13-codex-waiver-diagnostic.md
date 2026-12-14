# 2026-12-13 AWL 913 MiB 豁免诊断跑（DIAGNOSTIC）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **诊断跑／PASS WITH WAIVER（不是 PASS，不是发版证据）** |
| 授权 | 委托人 xingchen 2026-12-13 明确「豁免豁免」：接受 913 MiB 观测，并放宽监督器 RSS 阈值继续 |
| 候选 | `project-lucy:demo` @ `d5bdcb37a8fbcd2450e0ae859ca6074c08318313`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；2C／4Gi |
| 豁免范围 | AWL-06／AWL-01 的合同外 503 判据；与 HWS 共享的 RSS／替换阈值 |
| 不豁免 | 保存真实落盘、真实 MCP 事实行、`OOMKilled=false`、不得手工清锁；`AWL-10B` 仍 BLOCKED |
| 测试侧阈值 | `lucy-supervisor -rss-pause-mib 928 -rss-replace-mib 1024`（仅本诊断跑） |
| 前序 FAIL | [2026-12-13 同栈串行 AWL／HWS](2026-12-13-codex-combined-hws-awl.md) 保持 FAIL，不被本跑次覆盖 |

## 结论

- **AWL-R0**：沿用同栈基线，PASS。
- **AWL-01–09**：**NOT RUN**（本轮只完成 HWS-01 保存窗，未进入 AWL 写矩阵）。
- **AWL-10B**：**BLOCKED**；**AWL-11**：**NOT RUN**。
- 保存后 60 秒门禁哨兵 **FAIL**（`event_loop_max=1270.874ms > 1000ms`），该 FINDING 不在本次 913 MiB 豁免范围，不能主张稳定性通过。
- 判定上限：`PASS WITH WAIVER`／`DIAGNOSTIC`；不得写 `PASS`。
