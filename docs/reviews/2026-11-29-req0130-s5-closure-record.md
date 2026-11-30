# REQ-0130 行权限配置任务向导 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md`](../specs/lucy-20261128-row-policy-setup-wizard-spec.md)（收口后 **v1.0／S5**） |
| Plan | [`docs/plans/lucy-20261128-row-policy-setup-wizard-plan.md`](../plans/lucy-20261128-row-policy-setup-wizard-plan.md) |
| 台账号 | **REQ-0130**（常青需求池；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-18 合同项均有证据**：组件／接口测 2 文件 **16 用例全绿**＋SC-12 `lint:terminology` 本条改动文件范围 0 命中。本条出口**不含浏览器 UAT**（Spec 明示「不在本条出口」）；本收口 **≠ 浏览器 UAT PASS**，**不表示可上线** |
| 授权链 | 终稿确权（Kimi 三轮对抗；R3＝Approve with nits／2026-11-28）→ 开发授权（委托人 2026-11-28「开 phase1」）→ 组件／接口测全绿 → 功能合同收口（2026-11-29） |

## 一、出口矩阵（SC → 证据）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01（CTA 入口） | 通过 | `webui/src/__tests__/row-policy-setup-wizard.test.tsx`「SC-01 shows 配置行权限 CTA on row policy view」 |
| SC-02（不新增侧栏项） | 通过 | 同文件「SC-02 does not add a new sidebar nav item for the wizard」 |
| SC-03（替换锁定句＋constraints 披露） | 通过 | 同文件「SC-03 confirm step shows replace lock」＋「SC-03 constraints disclosure when dryRun reports constraintsDisclosure」 |
| SC-04（dryRun 零写盘） | 通过 | `webui/server/__tests__/row-policy-setup-wizard.test.ts`「SC-04 dryRun does not create Role or change Agent」 |
| SC-05／06／11／18（成交落库／单表 scoped Role／深链／审计） | 通过 | 同文件「SC-05／SC-06／SC-11／SC-18 commit replaces Agent roles with scoped single-table Role」 |
| SC-07（默认工具集） | 通过 | 同文件「SC-07 default tools include lucy_query and exclude lucy_read_source」 |
| SC-08（候选失败不挡手填） | 通过 | 接口测「SC-08 returns unavailable without blocking (honest empty candidates)」＋组件测「SC-08 candidates unavailable still allows hand-typed value path to preview」 |
| SC-09（非法 Agent 中文拒绝） | 通过 | 「SC-09 rejects unknown Agent with Chinese reason」 |
| SC-10（半成功 partial＋补偿） | 通过 | 「SC-10 Role ok + Agent fail → partial, not ok, with compensate」 |
| SC-12（terminology 门禁） | 通过 | `lint:terminology`：仓库唯一命中在 `PublishSnapshotConfirmPanel.tsx`（REQ-0123 范围引入，非本条改动文件）；本条改动文件范围 0 命中 |
| SC-13／14（commit 双门零写盘） | 通过 | 「SC-13／SC-14 commit gates: missing confirmation → 409; missing replaceRoles → 400; zero write」 |
| SC-15（roleId 生成／冲突不改绑） | 通过 | 「SC-15 sanitizes and allocates without colliding」＋「SC-15 preferred existing roleId → 409 and no rebind」 |
| SC-16（非 owner 先拒后写） | 通过 | 「SC-16 non-owner against ops-touching Agent → refuse before write」 |
| SC-17（候选外取值可成交） | 通过 | 「SC-17 contract: candidates never become a hard reject surface on missing values」 |

测试命令与结果（2026-11-29）：

```text
cd webui && npx vitest run server/__tests__/row-policy-setup-wizard.test.ts \
  src/__tests__/row-policy-setup-wizard.test.tsx
Test Files  2 passed (2)   Tests  16 passed (16)
```

## 二、状态与镜像

- Spec／Plan／需求池／plans README／e2e 勾连表：**S3 → S5**（本记录为现值锚点）。
- 测试台：本条**功能合同出口**无浏览器 UAT（组件／接口测为合同证据；不主张浏览器／用户场景 UAT PASS）。浏览器维另案已登记 [`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`](../qa/uat/suites/row-policy-ux-browser-smoke/suite.md)（lean；INDEX **NOT RUN**；[缺口台账](2026-11-30-s5-browser-dimension-gap.md)）；**不重开**本条 S5。

## 三、边界与遗留

- **≠ 浏览器 UAT PASS**；**≠ 用户场景 UAT PASS**：Spec 闭口层级明示浏览器 UAT 不在本条出口；后续若主张页面级验证，须另立套件并挂测试台，不得追溯引用本记录。
- **≠ 可上线**；发布取证／客户环境不在本条出口。
- 不在本条出口（见 Spec 闭口层级）：客户部署、P1-29 硬存在性、新建 Agent、多表、侧栏新菜单。用户场景浏览器冒烟另案登记，不挡本条已收口史实、不重开 S5。大目录向导流畅度归 REQ-0131／`UAT-PDS-08`，不回写本条必做压力档。
- 观察：`lint:terminology` 既有命中（`PublishSnapshotConfirmPanel.tsx`，REQ-0123 范围）属既有问题，本条不顺手修。

## 四、2026-11-30 表述修订

仅加粗「**≠ 用户场景 UAT PASS**」、浏览器冒烟另案与「大目录流畅度→REQ-0131／UAT-PDS-08」边界表述；**阶段仍为 S5**；不重开 SC、不增必做浏览器／压力门。同日另案套件已挂 INDEX（见上节测试台指针）。
