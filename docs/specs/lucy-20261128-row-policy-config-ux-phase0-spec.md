# 行权限配置体验 Phase 0 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 呈现修订 / **v0.1** |
| 日期 / 目标版本 | 2026-11-28 / 不绑定产品版本号 |
| 功能编号 / 优先级 | REQ-0129 / **P1** |
| 阶段 | S5.func |
| 状态 | S5.func｜**v0.1；功能合同已收口（2026-11-29）**，[收口记录](../reviews/2026-11-29-req0129-s5-closure-record.md)。出口＝SC-01–SC-10 组件测全绿＋`lint:terminology` 本条改动范围 0 命中。本条出口无浏览器 UAT；**≠ 浏览器 UAT PASS；≠ 用户场景 UAT PASS；≠ 可上线** |
| 决策来源 | [2026-11-28 审阅](../reviews/2026-11-28-row-policy-ux-functional-review.md)；Phase 0＝A／B／C／D |
| 实施主体 | WebUI：`RoleRowPolicyPanel`、`RowPolicyTemplatePicker`、`RowPolicyDnfPreview`、`RowPolicyView`、`AuthorizationResourceCard` 及相关组件测试。不改 KTX；不改 Proxy 行权限语义 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「Spec 落位规则」 |
| 与既有 Spec 的关系 | **修订呈现，不改语义。** Spec 99／100、模板与视图 Spec、呈现 Spec SC-01–SC-30 语义保留；本条只改可读性与空态诚实 |

## 闭口层级

- 层级：功能合同
- 本条承诺：Phase 0 四项呈现／空态诚实（见 §4）；不改拦截代数。
- 本条出口：SC-01–SC-10（组件测试）；`lint:terminology` 无新增禁用词。
- 不在本条出口：任务向导、导航 IA、取值存在性、浏览器 E2E、客户部署。用户场景浏览器冒烟另案＝[`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`](../qa/uat/suites/row-policy-ux-browser-smoke/suite.md)（lean；INDEX **NOT RUN**；[缺口台账](../reviews/2026-11-30-s5-browser-dimension-gap.md)）；不挡本条已收口史实；**不重开本条 S5**。
- 上线关系：本条收口不表示可上线

## 伪代码豁免

- 伪代码豁免：本条为呈现修订（呈现／空态诚实）Spec，核心流程复用既有角色配置管线，无独立算法步骤，不触发「核心流程（伪代码）」小节。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None.

控件文案（不登记为新术语）：

| 控件 | 文案 |
|---|---|
| 本角色条件区标题 | 本角色对该表的行条件 |
| 并集放宽警示 | 本角色配置了行条件；下列角色并集因存在全部行角色而放宽为全部行。仅绑定本角色的 Agent 仍按本角色条件生效。 |
| 模板加载中 | 正在加载行策略模板… |
| 隐藏全部行 Agent | 已隐藏 {n} 个最终行为全部行的 Agent |
| 显示全部行 Agent | 显示全部行 Agent |
| 未包装工具附注 | 受保护源上不能取数（需包装查询工具） |

Forbidden:

- 把并集「全部行」写成「本角色未生效」或「配置失败」。
- 加载中显示「还没有可引用的行策略模板」。
- 暗示 `lucy_read_source`／`lucy_freshness` 在 scoped 源上可成功取数。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/20-patterns-page-layout.md`

### What This Change Follows

- [x] 警示用既有 warning／muted 层级，不新增硬编码色
- [x] 默认折叠噪声列表；展开用次级按钮，不用 primary 抢主 CTA
- [x] 专业标识保留 `notranslate`
- [x] 文案符合术语标准

### Exceptions (If Any)

- None.

### Follow-up Needed

- 任务向导主路径见 [REQ-0130](../backlog/entries/REQ-0130-row-policy-setup-wizard.md)／[Phase 1 Spec](lucy-20261128-row-policy-setup-wizard-spec.md)。

## 受影响画像

| 画像 | 判定 | 说明／补偿 |
|---|---|---|
| P2 治理方 | ↑ | 配置与核查可读；并集放宽可解释 |
| P1 问数方 | ＝ | 不改运行时拦截 |
| P3／P4 | ＝ | 未改运维／管理层面 |

## 1. 目标（Phase 0）

| ID | 目标 |
|---|---|
| A | Role「行级策略」预览：本角色条件与角色并集分读；并集为全部行且本角色有行条件时显示放宽警示 |
| B | 行权限视图 Agent 列表：默认隐藏 `finalRows.kind === "all"`；显示计数与「显示全部行 Agent」 |
| C | 模板选择器：加载中不显示「还没有可引用的行策略模板」；加载失败走既有失败文案；加载完成且空列表才显示空态 |
| D | 授权资源卡片：当该表 `rowGrant.kind === "scoped"` 且工具为 `lucy_read_source`／`lucy_freshness` 时附注「受保护源上不能取数（需包装查询工具）」 |

## 2. Non-Goals

| 不做 | 理由 |
|---|---|
| 改 FinalRows／forced_filters／拒绝码 | 拦截原则已成立 |
| 任务向导／改导航 | Phase 1 |
| 取值候选／存在性 | P1-29 `X_DEF` |
| 默认改「仅受限表」机器口径 | 文案可在警示中解释；不改 grantStatus 算法本条可豁免 |

## 3. 呈现规格要点

### 3.1 A — Role 预览

- 在 `RowPolicyDnfPreview` 之上或之内增加「本角色对该表的行条件」：有模板名则展示模板名；有内联谓词则展示格式化条件；二者皆无则「全部行（本角色未加行条件）」。
- 当本角色有行条件（模板或内联）且 `effectiveRowGrant.kind === "all"` 且无 `unavailableReason`：展示并集放宽警示（规范句见 Terminology 表）。
- 并集区标题可保持「最终行约束（角色并集）」或传入更清晰标题；不得删除并集展示。

### 3.2 B — 视图 Agent 列表

- `RowPolicyView` 对 `RowPolicyDnfPreview` 启用「默认隐藏全部行 Agent」。
- 隐藏数 `n>0` 时显示「已隐藏 n 个…」与展开控件；展开后行为与今日平铺一致。
- 若全部 Agent 均为全部行：可继续使用既有 `collapseUniformAllRows` 统一句，或与隐藏控件合并——组件测试锁定「默认不逐条渲染全部行 Agent」。

### 3.3 C — 模板空态

- `RowPolicyTemplatePicker` 增加 `loading?: boolean`（或等价）。
- `loading===true`：显示「正在加载行策略模板…」；**禁止**空态句。
- `loading===false && templates.length===0`：保留「还没有可引用的行策略模板。」

### 3.4 D — 工具诚实

- 仅改授权资源卡片单元格附注；不从 `allow.tools` 删除工具（能力仍可授予，运行时仍拒）。

## 4. 验收（SC）

| ID | 断言 | 证据 |
|---|---|---|
| SC-01 | 本角色有模板或内联条件时，预览区可见「本角色对该表的行条件」 | 组件测 |
| SC-02 | 本角色有行条件且并集为全部行时，可见放宽警示规范子串「放宽为全部行」与「仅绑定本角色」 | 组件测 |
| SC-03 | 本角色无行条件时，不显示该放宽警示 | 组件测 |
| SC-04 | 视图 Agent 列表默认不渲染 `finalRows.kind==="all"` 的逐条行（有受限 Agent 混排时） | 组件测 |
| SC-05 | 存在被隐藏的全部行 Agent 时，可见「已隐藏」计数与「显示全部行 Agent」 | 组件测 |
| SC-06 | 点击显示后，全部行 Agent 行可出现 | 组件测 |
| SC-07 | `loading` 时可见「正在加载」，不可见「还没有可引用的行策略模板」 | 组件测 |
| SC-08 | `loading=false` 且 templates 空：可见空态句 | 组件测 |
| SC-09 | scoped 表上 `lucy_read_source` 单元格含「不能取数」或「需包装查询工具」 | 组件测 |
| SC-10 | `lucy_query` 在同表 scoped 时不出现该附注 | 组件测 |

## 5. 风险

| 风险 | 缓解 |
|---|---|
| 隐藏全部行 Agent 被误解为「没有这些人」 | 计数 + 显式展开 |
| 并集警示与代数不一致 | 规范句保留 OR 放宽事实，不说配置失败 |

## 6. Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-11-28 | Phase 0 开条；委托人开发授权；同日 A／B／C／D 落地，SC-01–SC-10 组件测通过 → S4 |
