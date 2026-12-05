# 审计证据主链 A1：合同与导出纪律 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 审计证据主链 A1 — 合同与导出纪律 Spec |
| 文档类型 / 版本 | Spec（功能合同）／**v1.0** |
| 日期 / 目标版本 | 2026-11-29／`—`（可调；未挂发版列车） |
| 功能编号 / 优先级 | **REQ-0127**／**P1**。**不入核心分母** |
| 台账号 | 无。挂常青需求池 `REQ-0127` |
| 阶段 | S5.func |
| 状态 | S5.func｜**v1.0；功能合同已收口（2026-11-29）**，[收口记录](../reviews/2026-11-29-req0127-s5-closure-record.md)。出口＝SC-A1-01–06（测试台 `UAT-SUITE-AUDIT-EVIDENCE-A1` **PASS**：wave2＋gapclose；F-8 等价守卫＋钩子单测全绿）。**≠ 可上线**；A2／B／C 另立 |
| 需求来源 | 委托人 2026-11-28～29；设计稿 [design-2026-11-29-audit-evidence-chain-a1.md](../design/design-2026-11-29-audit-evidence-chain-a1.md)；对抗 [reviews/2026-11-29-req0127-audit-evidence-chain-a1-adversarial-review.md](../reviews/2026-11-29-req0127-audit-evidence-chain-a1-adversarial-review.md) |
| 实施主体 | Lucy WebUI／Proxy 审计导出与投影披露；**不改 KTX**；**不改导航 IA** |
| 配对计划 | [lucy-20261129-audit-evidence-chain-a1-plan.md](../plans/lucy-20261129-audit-evidence-chain-a1-plan.md) |
| 测试台 | `UAT-SUITE-AUDIT-EVIDENCE-A1` → [suites/audit-evidence-chain-a1](../qa/uat/suites/audit-evidence-chain-a1/suite.md) |
| 评审 | Kimi Code 三轮对抗进行中（委托人 2026-11-29 授权） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-29 初稿 |
| v0.1-r1 | 2026-11-29 Kimi R1：闭合 B1–B6／吸收 N1–N6——钉合同载体＝`export-pack-v2`、关闭 OQ、改写 SC、UAT 可跑化、形态四件、v1 legacy、空窗语义 |
| v0.1-r2 | 2026-11-29 Kimi R2：闭合 B7／B8；钉滞后注入／夹具可达／empty_scope；补 Follow-up／元素清单／交互评审；吸收 N1–N8 |
| v0.1-r3 | 2026-11-29 Kimi R3：闭合 B9——F-8 下任何加列均须委托人批准＋goldenRevision bump；钉死钩子 (a)；用例镜像至 AEC-08 |
| v1.0 | 2026-11-29 **终稿确权（S1→S2）**：委托人明示「终稿确权」；对抗记录见 reviews；同日 **开发授权（S2→S3）**「开发授权 REQ-0127」 |
| v1.0（收口） | 2026-11-29 **功能合同收口（S3→S5）**：测试台 PASS（wave2＋gapclose；AEC-02 钩子臂闭合）；[收口记录](../reviews/2026-11-29-req0127-s5-closure-record.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：A1 **合同载体**（§3）上的正式证据包在 `complete` 模式下遵守投影／as-of 门禁与主链勾稽披露；`diagnostic` 诚实标不足；非主链通道不得进入主链 CSV；v1 出口不得再被主张为正式审计验收。
- 本条出口：SC-A1-01–06 关闭且有收口记录；测试台有跑次后方可主张 PASS。
- 不在本条出口：A2 深链、B 外部保全、C person／SoD、语言分面、改 ACL／预算、可上线。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

| Term (EN) | 中文主标签 | 说明 |
|---|---|---|
| Audit Evidence Pack (A1) | 审计证据包 | **合同载体**＝`GET /api/admin/audit/export-pack-v2`；zip 内 `manifest.json`；仅当 `exportMode=complete` 且 manifest 事实完整键为真时可用于正式审计验收 |
| exportMode complete | 正式完整导出 | 投影追平 ∧ as-of 可证 ∧ 主链文件齐全 ∧ 范围可证；失败不得假完整 |
| exportMode diagnostic | 诊断性导出 | 须 `confirm_diagnostic=true`；允许不足；不得称正式保全 |
| investigation main chain | 调查主链 | L1–L5 合同用语；**禁止**用户可见面写「SOX」字样冒充法规认证 |
| out_of_scope | 非主链／范围外 | manifest 数组；不进主链 CSV |
| asOf | as-of 水位 | 账本上界 S（canonical `maxEventSeq`），非投影自证 |
| legacy evidence pack (v1) | 旧版证据包 | `GET /api/admin/audit/export-pack`；A1 后不得用于正式审计验收 |

Forbidden user-visible copy:「已 SOX 合规」「已 WORM」「正式保全」「身份已验证」（仅凭 UA／platform）、裸「SOX」作验收标签。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/10-components-button.md`

### What This Change Follows

- [ ] 不新增侧栏导航；仅改 `/admin/audit` 既有导出控件
- [ ] 破坏性／正式导出与诊断导出文案区分；错误态可读
- [ ] 专业标识 `notranslate`

### Exceptions (If Any)

- None.

### Follow-up Needed

- A2 调查台深链另开 REQ；本条不跟进导航增项。
- 若日后恢复 v1 正式验收能力，须另开条并改术语标准，不得静默回潮。

## 交互合同

- 路由：/admin/audit
- 基准页：/admin/agents
- 一件事：管理员导出 A1 合同载体证据包（诊断或正式完整），投影未追平时仍能通过诊断逃生拿到包或可读失败原因；列表查询不受导出门禁拖垮。
- 状态：首访：页头可见导出区与投影未追平徽章（若滞后）；空：无筛选结果时列表诚实空态；加载：导出进行中不伪装已完成；错误：complete／diagnostic 失败展示中文原因与机读码及诊断逃生；0 条：空窗 complete 失败、diagnostic 须含 empty_scope 不足项；成功：下载不伪装正式保全；部分：不足项披露不得标完整。
- 主动作：页头导出区至多一个 primary；诊断与正式完整不得两个同时 primary；不做第二 primary 抢导出。
- 决定信息：导出前／失败后可见模式、投影状态、失败原因；若 UI 筛选键超出 v2 可比对集，须显式披露导出范围不得静默丢弃筛选。
- 术语：本条新增术语已登记；用户可见面禁止 SOX 字样。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定；浏览器验证视口 1920×1080，导出文案／模式／失败逃生真实前台浏览器＋即时计时（与 API 分列），对应用例 UAT-AEC-06／UAT-AEC-07。

## 元素清单

- E1｜/admin/audit｜首访｜页头导出区｜可见诊断或正式完整导出入口
- E2｜/admin/audit｜主动作｜页头导出区｜该组至多一个 primary
- E3｜/admin/audit｜空｜列表主区｜无结果时不伪装有数据
- E4｜/admin/audit｜加载｜页头导出区｜导出进行中不显示已完成下载
- E5｜/admin/audit｜决定信息｜页头／失败提示｜可见模式或投影状态或失败原因之一
- E6｜/admin/audit｜错误｜失败提示区｜complete 失败展示中文原因与诊断逃生
- E7｜/admin/audit｜0 条｜失败或诊断结果｜空窗 complete 失败或 diagnostic 不足项可见
- E8｜/admin/audit｜成功｜下载结果｜成功不出现正式保全或 SOX 文案
- E9｜/admin/audit｜部分｜诊断结果披露｜不足项披露不得标完整

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 不受影响 | 查数主路径不变 | ＝ | SC 不含数据面改写 | — |
| P2 治理方 | 证据包边界含糊；v1 可假绿 | 合同载体可答辩；v1 降级 | ↑ | SC-A1-01／02／05／06 | — |
| P3 运维方 | 大范围导出可能「看起来完整」 | complete 失败可读；diagnostic 逃生 | ＝／↑ | SC-A1-02／06；交互合同 | 帮助区分两模式 |
| P4 管理层 | 无新导航 | 无新导航 | ＝ | IA 不变 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。不改 MCP／问数主路径 |
| 2 | 拒绝／门禁是否有同部署逃生？ | complete 失败 → UI／API 提供 diagnostic（`confirm_diagnostic=true`）；访问日志**列表**不得因导出门禁不可用 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 须验「滞后则 complete 失败」与「追平且有快照引用则 complete 成功可串链」 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是 |

## 1. 背景与非目标

继承设计稿 §1–§2。非目标：A2／B／C；REST／语言分面；第二套账本；主导航变更。

## 2. 与现网关系

- 复用 `audit.sqlite`、security 账本、`export-pack-v2` 既有 fail-closed／as-of／diagnostic 门槛；本条 **收紧 manifest 合同、补 turns、对齐分类、改 UI 指向、降级 v1**。
- 禁止并行第三套 CSV 语义；改 `calls-v2.csv` 分类列须评估等价守卫 F-8／F-9（Plan Task 0）。
- `request_id` 不得当全局事件主键。

## 3. 合同载体（B1／B2／B6 冻结）

| 项 | 裁定 |
|---|---|
| **A1 正式合同端点** | `GET /api/admin/audit/export-pack-v2` |
| **UI「导出审计证据包」** | 改指 v2；提供 **诊断**与 **正式完整** 两种动作（或一主一辅）；complete 失败须可读原因＋诊断逃生 |
| **API `mode` 默认** | 保持现网：省略时＝`complete`（兼容既有 API 客户端）。**UI 默认动作＝diagnostic**（须 `confirm_diagnostic=true`），正式完整须显式选择 |
| **v1 `export-pack`** | **legacy**：A1 落地后不得用于正式审计验收；须使 v1 manifest 无法被解读为 A1 正式完整（例如强制 `legacyExport=true` 且正式验收键为假，或停止 UI 入口）。术语标准「Audit Evidence Pack」行同步修订为指向 v2 |
| **筛选面** | A1 要求 v2 合同验收所用筛选与 list API **可比对的最小集**：至少 `from`／`until`／`userId`；若 SC-A1-03 主张「同筛选八桶」，则实现须扩展 v2 筛选至与该次 list 请求相同的 filter 键，或 UAT／SC 明确「仅在三键交集窗」下验收 |
| **`turns.csv`** | **必须进入 v2 包**（不得用 `export-inquiry-pack` 冒充）。筛选：与包内 calls 同一 `from`/`until`（及已扩展的 filter）；问询行 **仅以关联 call 落入窗为准**（不采用「仅 turn ts 入窗」）。turns 无 `ledger_seq`：as-of 以包级账本 S 为准 |
| **空选择窗** | `complete` 在无可证范围（含 `permissionSnapshotRows=0` 等现网 `scopeComplete` 假）时 **失败**——属设计意图。空窗 `diagnostic` **必须**写入不足项码 **`empty_scope`**（Wave 0 DocLock 钉名；**禁止**使用 `scope_empty`），以满足 SC-A1-06「不足项非空」 |

### 3.0 字段元数据（Wave 0 DocLock，下游实现合同）

#### list↔v2 参数映射

| list／UI | v2 query | 备注 |
|---|---|---|
| `since` | `from` | ISO |
| `until` | `until` | ISO |
| `user` | `userId` | Agent id |
| 超集（`tool`／`outcome`／…） | **不进** v2 合同窗 | UI 须披露或剥离（Plan Task 4；UAT-AEC-07） |

#### manifest 别名（`asOf`）

- 现网 manifest 保留 **`ledgerUpperSeq`**（水位上界 S，与现网行为一致）。
- A1 合同另写 **`asOf`**，取值 **与 `ledgerUpperSeq` 相同**（同值并存，满足 SC-A1-01「键存在」）。
- 实现须在 manifest 合同说明中写明：`asOf` ≡ `ledgerUpperSeq`（别名表见 §5.2）。

#### 空窗 diagnostic 不足项码

- 钉名：**`empty_scope`**（不用 `scope_empty`）。

#### SC-A1-03／F-8 默认裁定（Wave 0）

| 项 | 裁定 |
|---|---|
| `calls-v2.csv` 列 | **不加列**；表头保持 F-8 冻结前缀＋P1-36 三列表尾 |
| 八桶汇总 | list 与 pack 两侧均经 **`readPrimaryStatus`**（NULL／非法→`unknown`）后汇总比对 |
| `goldenRevision` | **无 bump**（本方案下） |
| 若实现期发现必须加列 | 实现 Agent **STOP**；须委托人批准＋changelog＋`goldenRevision` bump＋守卫更新；**不得**自行 bump 或默认加列 |

`MAPPING_READY=1`（list↔v2 表已写入本小节）；F-8 默认：**`no_column_add`**。

### 3.1 现网 → 目标形状差异（摘要）

| 制品 | 现网 v1 | 现网 v2 | A1 目标 |
|---|---|---|---|
| turns.csv | 无（在 inquiry-pack） | 无 | **有** |
| calls | access_log.csv | calls-v2.csv | calls-v2.csv（分类口径见 SC-A1-03） |
| manifest 键 | 无 exportMode／out_of_scope／chainKeys | 有 as-of／complete 族，缺 A1 键 | 见 §5 |
| fail-closed | 无 | 有 | 保持并合同化 |
| UI 入口 | 指 v1 | 无主按钮 | 指 v2 |

### 3.2 包内文件映射（N3）

| 文件／目录 | 归属 |
|---|---|
| `turns.csv` | L1 主链 |
| `calls-v2.csv`、`access_log_sources`（若保留） | L2 主链 |
| `spans.csv`／trace 等价 | L3；无则 manifest.missing |
| `config-changes.csv` | L4 可选（默认不附；`includeConfigChanges=true`） |
| `manifest.json` | L5 |
| `permission_snapshots.csv` | 主链附证（权限快照），非 out_of_scope |
| `linked_handshake_rows.jsonl` | 附证；不计入业务问询分母 |
| `sidecars/auth-failures.csv`（或等价） | sidecar；不计入 complete 主链分母 |
| `audit_maintenance_log` | sidecar／运维附证；不进主链 CSV 主张 |
| ops-steps／eval／ui-usage／call-monitor 聚合 | **仅** `out_of_scope[]` |

## 4. 数据合同（目标形状）

### 4.1 主链分层

| 层 | 事实源 | 导出角色 |
|---|---|---|
| L1 | `conversation_turns` + `inferred_turns` | `turns.csv` |
| L2 | `access_log` + `access_log_sources` | `calls-v2.csv` 等 |
| L3 | spans／trace read model | `spans.csv` 或 `trace/`；无则 missing |
| L4 | `config_change_log` | 可选 |
| L5 | projection／ledger S／as-of | `manifest.json` |

### 4.2 勾稽键（manifest.chainKeys 与行内必带）

问询：`turnId`｜`inferredTurnId`、`inquiryNo`（有则）。  
调用：`access_log.id`、`lucy_turn_id`／`inferred_turn_id`、`trace_id`、`ingress_event_id`（有则）、`request_id`（非全局主键）。  
配置：`id`、`actor`、`assetKind`、`targetId`、`ts`。  
包级：`exportMode`、`classificationVersion`、`derivationVersion`、`asOf`（或现网等价水位字段＋本条新增键）、`projectionComplete`。

### 4.3 out_of_scope

`ops-steps`、`eval`（`runs.sqlite`）、`ui_page_views`、`/ops/calls` 聚合、Access Map 聚合。

## 5. 导出纪律与验收

### 5.1 模式

| 模式 | 行为 |
|---|---|
| `complete` | 投影追平 ∧ as-of 可证 ∧ turns＋calls＋manifest 齐全 ∧ 范围可证（现网 `combinedComplete`／`scopeComplete` 语义保留）；否则 **明确失败**（409／503 与现网 `error.code` 对齐），**禁止**落假完整 zip |
| `diagnostic` | 须 `confirm_diagnostic=true`；可出包；manifest 事实完整键为假；列不足项；用户可见面不得含「正式保全」或「SOX」 |

### 5.2 manifest 必含键（钉名）

`exportMode`、`asOf`（**与现网 `ledgerUpperSeq` 同值并存**；别名表：`asOf` ≡ `ledgerUpperSeq`，见 §3.0）、`projectionComplete`、`chainKeys`、`out_of_scope`、事实完整键（沿用或别名映射现网 `combinedComplete`，**禁止**仅用「mode==complete」回声冒充事实）、`missing`／`diagnosticIncomplete`（diagnostic 时非空或等价；空窗须含 **`empty_scope`**）。

### 5.3 Success Criteria

| ID | 断言 |
|---|---|
| SC-A1-01 | 合同载体 zip 内 `manifest.json` 含 §5.2 必含键（**键存在，或可经 §5.2 明确别名表解析到同一语义**）；`out_of_scope` 为数组（可空） |
| SC-A1-02 | 投影未追平或 as-of 不可证时，`mode=complete` 失败且不产生宣称完整的 zip |
| SC-A1-03 | **前置**：单页未截断；**时序**：先 list 后 pack（或同刻冻结），避免窗口内新行竞态。在可比对筛选窗内：八桶与包内主状态列经 **同一** `readPrimaryStatus`（NULL／非法→`unknown`）汇总一致。实现门：按 F-8 现行守卫（`audit-export-v2-columns.equivalence.test.ts`），`calls-v2.csv` 表头＝冻结前缀＋恰为 P1-36 三列表尾；**任何加列（含纯追加 A1 分类列）均打红 F-8**，须经『委托人批准记入 Spec changelog＋`goldenRevision` bump＋守卫测试更新』；**不存在无需批准的默认加列路径**。list↔v2 参数名映射（`since/until/user`↔`from/until/userId`）写入字段元数据 |
| SC-A1-04 | 夹具须 **complete 可达**：confirmed 问询＋关联 call 带非空 `permission_snapshot_hash` 且 **snapshots 表存在该 hash 行**＋该 call ≥1 条 `access_log_sources`＋call `ledger_seq` 非空且可定位于 S；包内 turns↔calls 可串；有 spans／trace 则附入或 missing 显式 |
| SC-A1-05 | 主链 CSV 不含 ops-steps／eval／ui-usage 行；仅出现在 `out_of_scope` |
| SC-A1-06 | diagnostic：事实完整键为假且不足项非空（空窗须含 **`empty_scope`**）；导出 UI 文案、下载文件名、若设置 Content-Disposition 则其值，均不得含「正式保全」或「SOX」；**v1 包不得再被 UI 宣称为正式审计证据包** |

## 6. UI 最小面

- `/admin/audit`：导出改指 v2；诊断默认逃生；正式完整显式；投影未追平用语与失败原因对齐。
- **禁止**新增一级／二级导航或分页 Tab。

## 7. 核心流程（伪代码）

```
on ExportPackV2(filter, mode, confirmDiagnostic):
  if mode == diagnostic and not confirmDiagnostic: fail
  status ← auditProjectionStatus()
  S ← canonicalLedger.maxEventSeq()
  if mode == complete:
    if not status.complete or not asOfProvable(S) or not scopeCertifiable(filter):
      fail closed  # no zip claiming complete
  turns ← queryTurnsForPack(filter)   # same window as calls; not inquiry-pack
  calls ← queryCallsForPack(filter)   # classify via readPrimaryStatus for A1 column
  manifest ← {
    exportMode: mode,
    asOf: S, projectionComplete: status.complete,
    chainKeys, out_of_scope,
    combinedComplete: <fact>,  # not (mode==complete)
    missing: [...]
  }
  return zip(manifest, turns.csv, calls-v2.csv, ...)
```

## 8. 测试策略

- 单测：manifest、complete 失败、分类同源、out_of_scope、v1 降级、`empty_scope`。
- UAT：见套件；API 主臂＋浏览器臂（1920×1080＋计时）。
- **投影滞后注入（已钉死）**：**钉死 (a) 测试专用钩子**制造 lag；UAT-AEC-02 必须可重复。若钩子未就绪，不得主张 AEC-02 PASS。

## 9. 分期指针

A1＝本条；A2／B／C 另开。

## 10. 开放问题（R1 已关闭）

| ID | 裁定 |
|---|---|
| OQ-1 | API 默认仍 complete；**UI 默认动作＝diagnostic**；正式完整显式；complete 失败须诊断逃生 |
| OQ-2 | L4 默认不附；`includeConfigChanges=true` 时附 |
| OQ-3 | 合同载体＝v2；v1＝legacy，不得正式验收 |
