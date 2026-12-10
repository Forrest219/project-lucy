# 真明细拉数：禁止 group-by 技术填充 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能设计基线／**v0.4** |
| 日期 | 2026-11-28 |
| 功能编号 / 优先级 | **REQ-0124**／**P0**（修订 P1-89／REQ-030-110 增量终态） |
| 阶段 | S5.func |
| 状态 | S5.func｜v0.4。**功能合同已收口**（2026-11-28，[收口记录](../reviews/2026-11-28-req0124-s5-closure-record.md)）。测试台 [QDE 真明细 PASS](../qa/uat/suites/query-detail-escape/runs/2026-11-28-cursor-qde-true-detail.md)（R0／01–05）。QDS 全压另账。≠ 可上线 |
| 决议 | [2026-11-28-qds-detail-and-budget-continuity-decisions](../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| 差评 | [2026-11-28-req0124-0125-spec-gap-evaluation](../reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md) |
| 与既有 Spec | **取代终态**：P1-89 §2.4 D9(a)／OQ-4。QDE lean PASS 仍有效为「过渡适配曾成交」史实，**不再**证明真明细。勾连 REQ-0119 |
| 实施主体 | Lucy Proxy／查数适配；默认不改 KTX（若必须碰 KTX → 另案） |

## 闭口层级

- 层级：功能合同
- 本条承诺：明细意图成交＝**行语义**；禁止 group-by／假聚合填充冒充明细。
- 本条出口：SC-TD-01–SC-TD-08。
- 不在本条出口：无界拉数；取消 limit／IMC 背压；改写诚实；可上线。
- 上线关系：本条收口不表示可上线

## 伪代码豁免

- 伪代码豁免：本条为查询语义合同（非算法实现 Spec），核心流程是既有查询管线的参数化，无独立算法步骤，不触发「核心流程（伪代码）」小节。

## 1. 问题

历史（P1-89 过渡）：`prepareLucyQueryForUpstream` 对成形拉数注入 `count(anchor)` → 按用户维 `GROUP BY` → 1～4 行伪明细。UAT-QDE lean 曾只验「非 measures_required＋披露」。QDS ST-02 暴露门限与语义双失真。现行默认＝grain 行投影（本 Spec）。

## 2. 已锁决策

| ID | 裁定 |
|---|---|
| D-DETAIL | 明细意图禁止 group-by 技术填充；不能真明细则显式失败／诚实降级 |
| **D1** | 明细意图定义 | (a) 无业务 measures，且含 dimensions／filters／segments／limit 之一的成形拉数<br>(b) 仅文档约定 | **(a)** |
| **D2** | 禁止形态 | (a) 禁止注入会迫使按用户维度 GROUP BY 的技术聚合（含现行 `technical_projection`）作为**默认主路径**<br>(b) 保留为默认 | **(a)** |
| **D3** | 真明细成功合同 | (a) 返回行集合；`rows.length`／投影列对应请求字段粒度；不得仅返回按 dimension 聚合计数<br>(b) 任意非空结果即可 | **(a)** |
| **D4** | 不能实现时 | (a) 显式 `reason`＋可执行 `next_step`（禁止静默聚合冒充）<br>(b) 静默 technical_projection | **(a)** |
| **D5** | 兼容 | (a) `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 可恢复旧投影（默认关）<br>(b) 无开关直接删 | **(a)** |
| **D6** | KTX 边界 | (a) 优先 Lucy 适配真行路径；不可则 D4；碰 KTX 另案<br>(b) 本条改 KTX | **(a)** |

## 3. 验收（SC）

| ID | 场景 | 判定 |
|---|---|---|
| SC-TD-01 | 无业务 measures＋`dimensions=region`＋合理 limit | 成交行语义；**不得**仅 4 行区域聚合计数冒充 |
| SC-TD-02 | 带 filter 的拉数 | 过滤后的行集；非单行 GROUP BY 计数 |
| SC-TD-03 | 显式业务 measures 分析臂 | 回归成交（不破坏 M5／M6） |
| SC-TD-04 | 默认路径不得写 `detailMode.mode=technical_projection` 作为成功主路径 | 成功响应无该模式，或仅兼容开关打开时出现 |
| SC-TD-05 | 无法真明细 | 显式失败／诚实降级；禁止静默伪造成交 |
| SC-TD-06 | 兼容开关打开 | 可恢复旧投影；须披露 |
| SC-TD-07 | QDE／QDS | 更新套件：ST-02／QDE 改挂真明细口径；旧 lean PASS 不重开写诚实 |
| SC-TD-08 | 画像问数方 ↑ | 明细＝行 |

## 4. 实现提示（非唯一）

候选（Plan 内选型，须过 SC-TD-01）：

1. 拉数改为「投影列」而非 semantic `dimensions` 分组键（若上游支持）。  
2. 有界主键／行枚举查询＋limit。  
3. 阶段性：不能真明细则 **fail-closed**（D4），同时关掉默认 technical_projection。

## 5. 受影响画像

| 画像 | 判定 | 补偿 |
|---|---|---|
| 问数方 | ↑ | — |
| 治理方 | ↑ | 口径不再把技术 count 当拉数 |
| 运维方 | ＝ | D5 开关 |
| 管理层 | ＝ | ≠ 可上线 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.4 | 2026-11-28 | S4→S5 功能合同收口；QDE 真明细 PASS |
| v0.3 | 2026-11-28 | S3→S4：grain_row_projection 落地；PRE 选型证据；QDE／P1-89 指针回写 |
| v0.2 | 2026-11-28 | 锁 D1–D6；补 SC-TD-01–08 |
| v0.1-draft | 2026-11-28 | 立项草案 |

## 0.41 黄金题集增量合同（实施中）

2026-12-10 委托人授权按现场明细 API 黄金题集优化并实施。本增量在既有 SC-TD-01–08 历史验收上增加以下合同，0.41 集成候选须另行通过增量验收。历史跑次不证明本增量已完成。

- 请求有明确 `dimensions` 时，成功回执的业务 `headers` 与每行按请求字段及顺序输出，内部粒度列和技术计数只可用于内部规划，不进入业务结果。未指定投影的既有请求保持原有合同。列别名、重复请求字段、隐藏字段、表达式等不满足无歧义安全投影时显式失败，不得默默输出错误列。
- 空结果仍提供同样列结构；NULL 与空串、精确数值、日期和原行重复次数保持一致。具备已验证行粒度的原始记录即使投影相同也要分别返回；不得以技术聚合将多个原始记录合并为一行。
- 预览继续执行现有行数和体积限制。游标提示不得依赖响应中已经裁去的内部键；无法安全续查时明确给出不可用原因。
- 当执行引擎 SQL 标识符包含保留字时，Lucy 应使用经过验证的标识符引用路径，或给出可执行的真实失败回执。API-15 的 `duplicate` 字段需在目标执行路径验证。

增量验收采用 OrbStack lean。API-01–03、06–08、09、11、14–16 验行数、精确列名／顺序、逐行值、NULL 和重复记录，分别保留纯 MCP 合法与权限拒绝对照；无排序预览以同一固定视图的允许结果多重集核对。用户未提供可回放原始行的现场黄金，此处使用可独立核验的合成数据并保留现场统计对照。增量结果登记测试台。

2026-12-10 集成增量复测 **FAIL，未收口**：[逐题证据](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-golden-api-increment/report.md)。API-15 普通预览保留字缺陷仍在；旧合同及权限审计回归待补。

2026-12-11 [OrbStack 黄金题集复测](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-golden-api-keyword-retest/report.md)：API-15 本地预览已修复并对账；旧合同及字段权限矩阵仍待在最终候选补齐，增量未收口。
