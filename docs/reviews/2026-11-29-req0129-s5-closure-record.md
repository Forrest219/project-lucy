# REQ-0129 行权限配置体验 Phase 0 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261128-row-policy-config-ux-phase0-spec.md`](../specs/lucy-20261128-row-policy-config-ux-phase0-spec.md)（收口后 **v0.1／S5**） |
| Plan | [`docs/plans/lucy-20261128-row-policy-config-ux-phase0-plan.md`](../plans/lucy-20261128-row-policy-config-ux-phase0-plan.md) |
| 台账号 | **REQ-0129**（常青需求池；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-10 合同项均有证据**：组件测 3 文件 **57 用例全绿**（`row-policy-dnf-preview`／`row-policy-templates`／`authorization-summary`）。本条出口无浏览器 UAT；本收口**不表示可上线**，**不得主张浏览器 UAT PASS** |
| 授权链 | 开发授权（委托人 2026-11-28）→ A／B／C／D 落地＋SC-01–SC-10 组件测通过（2026-11-28）→ 复跑全绿 → 功能合同收口（2026-11-29） |

## 一、出口矩阵（SC → 证据）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01～03（本角色条件区／放宽警示） | 通过 | `webui/src/__tests__/row-policy-dnf-preview.test.tsx`「Phase 0 A／B（REQ-0129）」：SC-01 可见「本角色对该表的行条件」／SC-02 可见「放宽为全部行」＋「仅绑定本角色」／SC-03 无行条件不显示警示 |
| SC-04～06（全部行 Agent 默认隐藏＋显示） | 通过 | 同上：SC-04 `hideAllRowAgents` 混排时默认不渲染全部行逐条行／SC-05「已隐藏」计数＋「显示全部行 Agent」／SC-06 点击后可出现 |
| SC-07／08（模板下拉加载／空态诚实） | 通过 | `webui/src/__tests__/row-policy-templates.test.tsx`（RTP-08）：loading 显示「正在加载」不见空态句／空 templates 显示空态句 |
| SC-09／10（scoped 未包装工具附注） | 通过 | `webui/src/__tests__/authorization-summary.test.tsx`：`lucy_read_source` 含「不能取数／需包装查询工具」／`lucy_query` 不出现该附注 |
| 门禁 | 通过 | `lint:terminology`：仓库唯一命中在 `PublishSnapshotConfirmPanel.tsx`（REQ-0123 范围引入，非本条改动文件）；本条改动文件范围 0 命中 |

测试命令与结果（2026-11-29 复跑）：

```text
cd webui && npx vitest run src/__tests__/row-policy-dnf-preview.test.tsx \
  src/__tests__/row-policy-templates.test.tsx src/__tests__/authorization-summary.test.tsx
Test Files  3 passed (3)   Tests  57 passed (57)
```

## 二、状态与镜像

- Spec／Plan／需求池／plans README／e2e 勾连表：**S4 → S5**（本记录为现值锚点）。
- 测试台：本条**功能合同出口**无浏览器 UAT（组件测为合同证据；不主张浏览器／用户场景 UAT PASS）。浏览器维另案已登记 [`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`](../qa/uat/suites/row-policy-ux-browser-smoke/suite.md)（lean；INDEX **NOT RUN**；[缺口台账](2026-11-30-s5-browser-dimension-gap.md)）；**不重开**本条 S5。

## 三、边界与遗留

- **≠ 可上线**；发布取证／客户环境不在本条出口。
- **不得主张浏览器 UAT PASS**；**≠ 用户场景 UAT PASS**：本条出口即 SC-01–SC-10 组件测试，无浏览器验证面。
- 不在本条出口（见 Spec 闭口层级）：任务向导（REQ-0130 另条）、导航 IA、取值存在性、浏览器 E2E、客户部署。用户场景浏览器冒烟另案登记，不挡本条已收口史实、不重开 S5。
- 观察：`lint:terminology` 既有命中（`PublishSnapshotConfirmPanel.tsx`，REQ-0123 范围）属既有问题，本条不顺手修，归 REQ-0123 范围自行处理。

## 四、2026-11-30 表述修订

仅加粗「**≠ 用户场景 UAT PASS**」与闭口「浏览器冒烟另案／不重开 S5」表述；**阶段仍为 S5**；不重开 SC、不增必做浏览器／压力门。同日另案套件已挂 INDEX（见上节测试台指针）。
