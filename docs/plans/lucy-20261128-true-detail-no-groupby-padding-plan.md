# REQ-0124 真明细禁止 group-by 填充 Plan

| 元数据 | 内容 |
|---|---|
| 配对 Spec | [lucy-20261128-true-detail-query-no-groupby-padding-spec.md](../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md) v0.2 |
| 状态 | S5.func｜v1.3。功能合同已收口（2026-11-28）；QDE 真明细 PASS |
| 授权边界 | 已授权实现与 UAT 夹具；不改上游口径与既有导出路径 |
| 验收 | Spec SC-TD-01–SC-TD-08；QDE 真明细 PASS |
| 范围 | 关闭默认 technical_projection；grain 真行路径；无 grain 则 fail-closed；兼容开关；UAT／QDS 口径 |

## 目标

关闭默认 `technical_projection` 伪明细填充：grain 真行投影、无 grain 时 fail-closed、兼容开关与 UAT／QDS 口径对齐（对应 Spec SC-TD-01–SC-TD-08）。

## 开工前置

- 配对 Spec 终稿确权（v0.4，S5）；实现路径已确认（PRE 已选可行）；KTX／路径探查完成。

## 验收

- SC-TD-01–SC-TD-08 全绿；QDE 真明细 PASS（R0／01–05）；QDS 全压另账不冒充本条。

## 风险

- 兼容开关误伤既有拉数：按 Spec 口径回归 QDE lean 与主路径；QDS 全压缺口单列，不挡本条已收口史实。

## 文件地图

| 文件 | 职责 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` `prepareLucyQueryForUpstream` | 默认 grain 行投影；禁静默按用户维 GROUP BY 伪明细 |
| 相关单测 `api`／proxy detail | SC-TD |
| QDE／QDS cases／baseline | 真明细口径 |

## Tasks

### Task 0：KTX／路径探查（PRE） — **DONE**

1. 记录：无 measures＋只要 rows 时 KTX **无**非 GROUP BY 路径（仍硬要 measures）。  
2. 证据：[inbox/2026-11-28-req0124-pre-ktx-true-detail.md](../../inbox/2026-11-28-req0124-pre-ktx-true-detail.md)  
3. **选型**：真行适配＝把 overlay `grain` 并入 `dimensions`＋技术 `count(grain)`；无 grain → fail-closed；`LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 恢复旧投影。

### Task 1：默认禁止伪明细

1. 默认关闭按用户维 `technical_projection`（除非兼容开关）。  
2. 不能解析 grain／不能真行时返回明确 reason（SC-TD-05），禁止静默聚合。

### Task 2：真行成交（PRE 已选可行）

1. 实现 grain 行投影适配（`detailMode.mode=grain_row_projection`）。  
2. SC-TD-01／02 绿；分析臂 SC-TD-03 回归。

### Task 3：UAT 回写

1. QDE／QDS ST-02 改挂真明细。  
2. 文档：P1-89 增量终态指针改挂本 Spec。

## 完成定义

SC-TD-01–06 绿；ST-02 口径可解释；≠ 可上线。
