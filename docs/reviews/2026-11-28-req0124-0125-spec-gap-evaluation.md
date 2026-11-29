# Spec 差评：REQ-0124／REQ-0125（相对既有合同）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 决议 | [qds-detail-and-budget-continuity-decisions](2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| 结论 | **既有 Spec 未覆盖终态**；须新立／修订 Spec 后才能改运行代码。P1-89 增量 S5 **不回滚**写诚实；其 D9 技术投影合同被 REQ-0124 **取代为非终态** |

## 1. REQ-0124 ↔ P1-89／REQ-030-110

| 既有合同 | 现状 | 与 D-DETAIL 关系 |
|---|---|---|
| D9(a) 拉数逃生 | 允许无业务 measures；Proxy 注入技术性投影 | **部分满足「不要业务 measure」**，但用 group-by／count **违反**「真明细」 |
| OQ-4 | 锁死 `count(source.anchor)`＋`_lucy_detail_count`＋`detailMode` | **正是 ST-02 根因形态**；须废止其作为明细主路径终态 |
| SC-11–14／UAT-QDE | PASS＝「能出数＋披露适配」 | 验收的是**伪明细可成交**；**不足以**证明真拉数 |
| 非目标「不改 KTX」 | 仍默认 | 真明细若 KTX 硬挡：Lucy 层换路径或诚实失败；碰 KTX 另案 |

**推荐落位**：新建功能 Spec（`lucy-20261128-true-detail-query-no-groupby-padding-spec.md`），明确：

1. 明细意图判定（无业务 measures＋dimensions／filters／segments／limit 等）。
2. **禁止**为过门禁而注入会触发 GROUP BY 填充的假聚合（含现行 `technical_projection` 主路径）。
3. 真实行返回合同（行语义、`limit`、与 REQ-0119 大明细背压的边界）。
4. 不能实现时的诚实失败码／`next_step`（禁止静默聚合冒充）。
5. 迁移：旧 `detailMode` 披露路径降级或仅兼容开关；QDE／QDS ST-02 改挂真明细口径。

**不推荐**：只在 P1-89 头部改一句——D9／OQ-4／SC-11–14 整链需新 SC，避免 S5 写诚实段被误重开。

## 2. REQ-0125 ↔ P1-74／REQ-0122

| 既有合同 | 现状 | 与 D-BUDGET-CONT 关系 |
|---|---|---|
| P1-74 主路径逃生 | continue／new_question／begin；Agent 静默逃生 | **合同假定调用方会逃**；QDS 探针证明**不逃则断用** |
| REQ-0122 D7 | 去掉 stop looping，改静默引导 | 文案层；**不保证**非合作客户端不断用 |
| `QUESTION_BUDGET_MAX_CALLS=60` | 硬触顶 | 与「上下文归 Agent」张力：次数墙被当成会话生命周期 |
| BA-12 UAT | 真实 Claude Code 会逃 | 覆盖合作 Agent；**未覆盖**「同进程无逃必死」 |

**推荐落位**：新建补强 Spec（或修订 P1-74 增量节），锁死至少一案：

| 案 | 摘要 | 利弊 |
|---|---|---|
| **A（荐）** | 触顶后 Proxy／协议层提供**自动续窗**（同 identity 下一 tool 自动 continue 或等价），Agent 仍可见信封；硬停仅对声明的 runaway／`hard_budget_stop` | 满足「不断用」；须防无限 runaway（续档上限／速率） |
| B | 仅强制所有 Lucy 一等客户端（WebUI／官方 runner／compat）内置逃生；第三方自担 | 实现小；**不满足**决议「不能让用户无法继续」的普遍性 |
| C | 取消次数预算，只留并发／速率 runaway | 最贴「上下文归 Agent」；防火墙形态大变，须另裁 |

**推荐 A**：保留防火墙语义，但把「触顶」从断用改为**可自动越过的舱壁**；上下文压缩仍归 Agent。

## 3. 开发授权落地顺序（已获委托人 2026-11-28 授权）

1. **本差评＋决议＋需求池**（本批）。
2. 起草两份 Spec（决策点冻结 D-DETAIL／D-BUDGET-CONT；OQ 仅留实现选型如案 A／KTX 边界）。
3. Spec 终稿确认（委托人过一眼 Spec 正文／SC）→ 阶段提至可改码。
4. Plan＋实现＋单测＋UAT（含 QDS ST-02／ST-03 口径回写或新臂）。
5. **禁止**在 Spec SC 未写清前直接改 `prepareLucyQueryForUpstream`／预算硬停语义。

## 4. 明确不混写

- P1-89 **写诚实** S5 与 QDE lean PASS **不回滚**。
- REQ-0122／P1-74 **已交付的静默逃生与并发修订不作废**；REQ-0125 补「不断用」缺口。
- QDS 污染 r3 仍不计产品 FAIL；干净 r3-retry 的 ST-02／03 作为本两 REQ 的发现问题证据。
