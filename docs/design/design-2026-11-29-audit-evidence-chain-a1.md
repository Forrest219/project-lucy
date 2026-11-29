# 审计证据主链补齐 A1：证据合同与导出纪律（设计稿）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 设计稿（Design）；定稿后另开功能 Spec／落地 Plan／需求池行；**不构成**开发授权 |
| 版本 | **v0.1（设计协商定稿）** |
| 日期 | 2026-11-29 |
| 委托人 | xingchen |
| 方案 | **方案 2** — 证据包合同 + 导出同源门禁；UI 本批仅最小披露；调查工作台深链归 A2 |
| 路线 | 产品能力补齐：**先 A 再 B**；A 内 **先合同＋导出（A1）再工作台（A2）**；C（person／SoD）外置 |
| 需求池 | [`REQ-0127`](../backlog/entries/REQ-0127-audit-evidence-chain-a1.md) |
| 上游关联 | [审计可信度与管理员调查 Spec](../specs/lucy-20261019-audit-trust-and-admin-investigation-spec.md)；[v0.25 审计增量](../specs/lucy-20261020-v2p5-audit-increment-spec.md)；[审计对账视图](../specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md)；[导出规模与等价门禁](../specs/lucy-20261115-audit-export-scale-and-equivalence-guard-spec.md)；[trace span 账本](../specs/lucy-20261116-trace-span-ledger-spec.md)（若已落地则复用，不另起账本） |
| 状态 | 设计协商已确认（2026-11-29）。[Spec](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md)／[Plan](../plans/lucy-20261129-audit-evidence-chain-a1-plan.md) **S2｜v1.0 终稿已确权**（委托人 2026-11-29）。**未获开发授权**前禁止改运行代码 |

## 0. 已裁定决策

| 议题 | 裁定 |
|---|---|
| 总路线 | 先 A（证据闭环）再 B（完整性与保全）；C 待客户明示 SoD |
| A 内切分 | **先 2 后 1**：A1＝证据合同＋导出；A2＝`/admin/audit` 深链与口径 |
| A1 方案 | 方案 2：冻结主链与勾稽键；正式导出／证据包与 API **同源同函数**；complete 不可静默降级；非主链 `out_of_scope` |
| 导航 IA | A1 **不**新增一级／二级菜单或 Tab；免 IA 独立确认 |
| 语言／SDK 分日志 | **不做** Python／Java 独立审计面；数据面仍为 MCP；宿主类型靠既有 `lucy_platform`／client／（未来）`workloadClass` |
| 第二套账本 | **不建**；收紧现有 `audit.sqlite` 投影＋导出合同 |
| 本设计授权 | **不构成**开发授权；先入常青需求池再开 Spec／Plan |

## 1. 背景与目标

现网已有访问日志（问询／调用）、配置审计、对账、调用监控、使用概况等页面，底层以 `access_log` 与 `config_change_log` 为主，字段经投影与脱敏，**非**全列倾倒。产品口径是管理员调查可信，**不是**开箱 SOX 认证。

缺口（相对「产品能力补齐」）：主链与非主链边界未在导出／manifest 合同化；正式完整导出与诊断导出的纪律需写死可验收；勾稽键未在证据包层强制串链披露。

**A1 目标：** 交付可验收的「SOX 调查主链」证据合同与导出纪律，使一次问询在证据包内可按冻结键追溯，并诚实披露缺失维与非主链通道。

**非目标（A1）：** 调查台深链大改、SIEM／WORM、person／maker-checker、REST 查数审计通道、按语言分面、改 ACL／预算语义。

## 2. A1 范围

### 2.1 含

1. **主链定义（合同）**  
   `conversation_turns`／`inferred_turns` ↔ `access_log`（+ `access_log_sources`）↔ `trace`／evidence ↔ `config_change_log` ↔ 正式导出／证据包。  
   勾稽键：`inquiryNo`、`turnId`／`inferredTurnId`、`access_log.id`、`traceId`、`ingress_event_id`（有则必出）、配置变更 `id`。

2. **正式导出纪律**  
   `exportMode=complete`：投影未追平或 as-of 不可证 → **失败／可重试**，禁止静默换成较新数据。  
   API／CSV／证据包主状态与分类 **同源同函数**（八桶／`classificationVersion`／`derivationVersion`）。

3. **非主链披露**  
   `ops-steps`、`eval/*`、`ui_page_views`、`/ops/calls` 聚合、Access Map 聚合：标 **`out_of_scope`**；不得主张「主链完整含上述通道」。

4. **最小 UI 披露**  
   对齐「投影未追平」等既有信号与合同用语；导出／字段说明链到主链字典；**不新开导航页**。

5. **落位**  
   常青需求池一行 + Spec（本设计之后）；本批不含 `workloadClass`／SoD／WORM。

### 2.2 不含

- A2 深链矩阵  
- B 外部保全挂钩  
- C person／SoD  
- 独立 REST／按语言审计面  
- 客户 K8s 出包（除非日后 B profile 明确要求）

## 3. 数据合同与导出形状

### 3.1 主链分层

| 层 | 事实源 | 导出角色 |
|---|---|---|
| L1 问询 | `conversation_turns` + `inferred_turns` | 问询清单；`real`／`unreported_query`／`session_visit` |
| L2 调用 | `access_log` + `access_log_sources` | 调用流水；关联轴与执行轴分离 |
| L3 轨迹 | 现有 trace／evidence read model | 按 `traceId`／`turnId` 附入；无则 manifest 记 missing |
| L4 配置写 | `config_change_log` | 可选：窗内命中或显式勾选「含配置变更」 |
| L5 水位 | security ledger／projection／`ledger_seq` | manifest：`asOf`、`projectionComplete`、缺失维 |

`auth_failure_log`：可进调查附包并标 `sidecar`，**不计入**主链完整门禁分母。

### 3.2 勾稽键（导出必带）

- 问询：`turnId`｜`inferredTurnId`、`inquiryNo`（有则）  
- 调用：`access_log.id`、`lucy_turn_id`／`inferred_turn_id`、`trace_id`、`ingress_event_id`（有则）、`request_id`（**禁止**当全局主键）  
- 配置：`config_change_log.id`、`actor`、`assetKind`、`targetId`、`ts`  
- 包级：`exportMode`、`classificationVersion`、`derivationVersion`

### 3.3 证据包形状（收紧现网，不另起文件名体系）

```text
audit-evidence-pack.zip
  manifest.json          # asOf、模式、投影状态、缺失维、out_of_scope[]
  turns.csv              # L1
  calls.csv              # L2（与 list API 同源分类）
  field-metadata.json    # 主链字段字典 + out_of_scope 说明
  trace/…                # 有键则附入；否则 manifest.missing
  config-changes.csv     # 仅 L4 启用时
  sidecars/auth-failures.csv  # 可选
```

| 模式 | 纪律 |
|---|---|
| `complete` | 投影追平 ∧ as-of 可证 ∧ turns／calls／manifest 齐全；否则明确失败，禁止假完整包 |
| `diagnostic` | 允许 `complete=false`；manifest 必须列不足项；不得称为正式保全包 |

### 3.4 out_of_scope

仅写入 `manifest.out_of_scope`；**不**进入主链 CSV：`ops-steps`、`eval`（`runs.sqlite`）、`ui_page_views`、调用监控聚合、Access Map 聚合。

字典中可将 `workloadClass`、person、WORM 标为 `future`，**非** A1 必选字段。

## 4. 分期与门禁

| 批次 | 主题 | 交付 |
|---|---|---|
| **A1** | 证据合同 + 导出 | 需求池 + Spec；manifest／complete；同源 CSV；out_of_scope；最小披露 |
| **A2** | 调查工作台 | `/admin/audit` 深链（问询↔调用↔trace↔配置审计↔对账）；口径条；默认不新导航 |
| **B** | 保全 | SIEM／WORM／签名（客户 profile）；未接入诚实态 |
| **C** | 外置 | person／SoD／maker-checker |

横贯门禁：主路径可用性优先；先入需求池；立项 ≠ 开发授权；功能合同收口 ≠ UAT PASS ≠ 可上线；日常验证对齐 Docker。

### 4.1 A1 验收（Spec AC 草案）

| ID | 断言 |
|---|---|
| AC-A1-01 | `manifest` 含 `exportMode`、`asOf`、`projectionComplete`、主链键列表、`out_of_scope[]` |
| AC-A1-02 | `complete` 在投影未追平或 as-of 不可证时失败，且不落假完整包 |
| AC-A1-03 | 同筛选下 list API 八桶汇总与 `calls.csv` 分类一致（同源函数） |
| AC-A1-04 | 一次 confirmed 问询：包内可按冻结键 turn → calls →（有则）trace |
| AC-A1-05 | ops-steps／eval／ui-usage 不出现在主链 CSV；仅 `out_of_scope` |
| AC-A1-06 | `diagnostic` 为 `complete=false` 且不足项非空；文案不得称正式保全 |

### 4.2 A2／B 占位

- **A2：** 从调用行 ≤2 次点击到同键配置变更或对账；若需新 Tab 另走 IA 确认。  
- **B：** profile 要求保全时有外发回执；未接入只显示「未接入」。

### 4.3 风险

| 风险 | 缓释 |
|---|---|
| 与既有 export-pack／v2 漂移 | Spec 附「收紧现网」映射表；禁止第三套 CSV 语义 |
| complete 过严 | 保留 diagnostic；帮助文档区分两模式 |
| A2 回灌 A1 | A1 AC 不含深链矩阵 |

## 5. 受影响画像（预登记，Spec 细写）

| 画像 | 判定 | 说明 |
|---|---|---|
| 治理方 | ↑ | 证据包可答辩、缺失诚实 |
| 运维方 | ＝／↑ | 正式失败可读；diagnostic 仍可用 |
| 问数方 | ＝ | 不改查数主路径 |
| 管理层 | ＝ | 无新导航；后续 B 才谈保全对外主张 |

若 Spec 细化时出现 `↓`，必须写补偿路径并挂验收编号。

## 6. 下一步（本设计之后）

1. ~~委托人审阅本设计稿~~（已批准 2026-11-29）。  
2. ~~入常青需求池~~ → **REQ-0127**；~~Spec／Plan／UAT 骨架~~已挂接。  
3. ~~Spec 终稿确权~~（2026-11-29）。**待办：** 委托人另发开发授权 → 按 Plan Tasks 实施 → UAT 跑次。  
4. A1 收口后再开 A2 设计增量；B 单独立项。

## 7. Spec 自检（设计稿）

| 检查 | 结果 |
|---|---|
| 无 TBD／空壳节 | 通过（A2／B 为占位门禁，非空壳范围） |
| 与方案 2／已确认三节一致 | 通过 |
| 单批可实施 | 通过（仅 A1；A2／B 分期） |
| 歧义 | `request_id` 非全局主键已写死；L4 配置变更为可选附包已写死 |
