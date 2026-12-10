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

## 0.41 黄金题集增量实施（2026-12-10）

委托人授权增量 Spec、实现和 OrbStack 验收。先锁定原始请求的投影与权限，在现有响应装配中安全地输出业务列，并保留数值精度、回执、行数披露与不支持场景的诚实拒绝。对 API-01–03、06–08、09、11、14–16 构造含 NULL、重复投影与宽字段的本地固定视图，逐题与 Doris 直查对账。行粒度无法证明时验证拒绝与恢复路径。类型检查、相关单测和纯 MCP 用户路径均纳入验收。

### API-15 保留字预览缺陷：待实施与验收

当前 `lucy_query` 将已授权请求交给 KTX `sl_query`，KTX 在返回前完成编译及执行，`ods_ocpx_register.duplicate` 和别名未引用时 Doris 直接报语法错误；响应裁剪阶段无法修正已失败的执行。完整取数路径能够正确引用物理标识符，但只能证明其支持的固定视图范围，不能替代普通预览能力。

下一步先验证 Lucy 可控的编译／执行接缝：仓库已有 `webui/server/hive/compile-bridge.ts` 调用未修改的 `ktx-daemon semantic-query`，但该桥当前只接受 Hive 方言且有专用来源闭包；不能直接将其当成 MySQL／Doris 编译器。若扩展此接缝，必须在同一发布代、同一权限租约和既有查询预算下构造完整语义闭包，按目标方言对 AST 中的标识符及别名引用，再对最终 SQL 重新校验来源、隐藏列、行策略、分区边界与只读约束后执行；无法证明时沿用现有失败回执，禁止绕过安全或假报成功。须覆盖普通列、`duplicate`／`update`、字段别名、过滤／排序、同名表及拒绝权限、参数和字面量不被误改、数值精度，以及 API-15 的真实纯 MCP 回执。仅固定视图上的取全成功不满足此项。

2026-12-10 OrbStack 编译探针：已增加仅编译的 MySQL 固定方言入口和生成 SQL 的标识符引用处理；Hive 原入口仍固定 Hive。探针证实 KTX 生成 `duplicate` 未引用、转换后可引用，证据见 [编译探针](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-doris-compile-probe/report.md)。这是尚未接入业务的中间件，未完成执行与权限证明；API-15 仍为 FAIL。

受控编译中间层已补充目标物理表、输出列、上限和服务端强制谓词的 AST 对照；可从校验过的发布版本读取单表普通列输入，复杂来源不得按简化模型执行。下一步必须完成来源提取集成测试、接入前后 ACL／行策略和执行租约、分区守卫、数据库执行及完整响应装配，才能把这条路径开放给 MCP。

2026-12-11 已接入保留字错误后的受控单表明细重试，并在 [OrbStack 黄金题集](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-golden-api-keyword-retest/report.md)验证 API-15、行策略和连接拒绝。复杂语义源或无法证明发布代／ACL／谓词时保留原错误；同名表、字段权限及旧合同最终候选完整矩阵仍待补测，增量未收口。
