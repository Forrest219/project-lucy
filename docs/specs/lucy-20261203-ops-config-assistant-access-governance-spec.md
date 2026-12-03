# 配置助手 C2：授权面 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C2：授权面 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；L25-16 后续期 `lucy_ops_role_apply`／`row_policy_apply` |
| 适用范围 | 授权角色与行策略的 MCP 治理；对接「追加 token 读范围」类场景 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** UAT：NOT RUN。≠ 可上线 |
| 关联需求 | [REQ-0177](../backlog/entries/REQ-0177-ops-config-assistant-access-governance.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-ACCESS](../qa/uat/suites/ops-config-assistant-access-governance/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 创建／复制／修改**窄／部分表**授权角色（含 tableSelectors／工具包）与行策略；等价全启用表宽包与 `allow.ops` 变更仍仅 Admin。
- 本条出口：SC-01–SC-14。
- 不在本条出口：Token 签发（C3）；Wiki 正文（C1a）；语义发布（C1b）；登录账户。
- 上线关系：本条收口不表示可上线。≠ 完整配置助手就绪。

## 1. 工具合同

### 1.1 `lucy_ops_role_apply`

| 项 | 合同 |
|---|---|
| 等价 | `/api/admin/roles`、`/api/admin/roles/:roleId` 预览／保存语义 |
| 能力 | 列表／读详情；新建／复制／原地修改数据面授权（connections、tableSelectors、tools、行授予等既有字段） |
| 窄包 | 有效范围**未**覆盖「当前全部业务已启用表」时，持本工具 grant 的配置助手可提交（站点 Ops 叙事） |
| 宽包 | 有效范围覆盖全部已启用表（含手工拼出的等价包）、或写入／变更 `allow.ops`：**预览可显示，提交拒绝**，除非调用方绑定的治理身份满足 REQ-0170 Admin 高危（实现上复用所有者门禁，不得用「助手自称 Admin」绕过） |
| 校验 | capability 元组并集、非法配置失败关闭；过渡期不因 data+ops 同在而拒绝（REQ-0170） |
| 影响集 | 预览列出引用该 Role 的 Agent；保存走既有访问配置写协调 |

### 1.2 `lucy_ops_row_policy_apply`

| 项 | 合同 |
|---|---|
| 等价 | 行策略模板／校验／绑定既有 Admin API |
| 边界 | 与 Role 窄／宽门禁一致；放大谓词等既有事故合同不得回退 |

### 1.3 可选：对象 ACL 批量

Skill／Wiki 挂角色时：同角色匹配；跨角色拼接拒绝；分步可恢复（架构 D3）。若本波不做，须在状态行写明集外。

## 2. 典型旅程（验收叙事）

纯 MCP：读取目标授权角色 → 预览追加只读表／视图 → 提交 → 绑定该角色的问数 Token（如既有 `token_caigou_yunying` 所绑 Role）复读目录／查询可见新范围。Token **明文签发**仍属 C3；本条可只验 Role 变更对**已有** Token 的热读生效（与现网 Role 热读一致处须写明）。

## 3. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权助手可见 role_apply；无 grant 拒绝 |
| SC-02 | 窄包：追加只读表／视图成交；复读 Role 与问数可见性一致 |
| SC-03 | 等价全启用表宽包：非 Admin 提交拒绝、无写入 |
| SC-04 | 变更 `allow.ops`：非 Admin 拒绝 |
| SC-05 | 非法／未知选择器失败关闭 |
| SC-06 | 多授权角色 capability 并集：不笛卡尔放大（对照 REQ-0170 SC-13） |
| SC-07 | 行策略 apply 成交与拒绝路径 |
| SC-08 | 预览影响 Agent 列表完整可核对 |
| SC-09 | 审计可区分 MCP；失败无成功变更审计 |
| SC-10 | WebUI 角色权限页主路径回归 |
| SC-11 | 问数方：范围外仍拒绝；范围内可用 |
| SC-12 | （若含对象 ACL）同角色匹配与跨角色拒绝 |
| SC-13 | 术语：授权角色 ≠ 站点角色 |
| SC-14 | 不宣称完整配置助手／不吞 C3 |

## 4. 核心流程（伪代码）

```text
grant → role_apply：读 Role → preview 变更 → commit（窄包／宽包门禁）
row_policy_apply：同等门禁
可选对象 ACL：同角色匹配
问数热读：已有 Token 复读可见性
```

**伪代码豁免（复用段）：** `role_apply`／`row_policy_apply` 的 preview→commit 提交复核、持久化、运行确认与失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板)、[§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码)、[REQ-0170 §3.4 校验与提交边界](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md#34-校验与提交边界) 与既有 Admin API；不重写。写权转换与恢复围栏以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：Role 变更后热读。报告面：未触碰 | 问数面：范围内仍可用。报告面：不变 | 问数面 ＝；报告面 ＝ | SC-11 | 范围外诚实拒绝 |
| P2 治理方 | 语义口径面：未触碰。权限授权面：WebUI 改 Role／行策略 | 语义口径面 ＝。权限授权面：窄包可 MCP、宽包仍 Admin | 权限授权面 ↑（窄）／高危 ＝ | SC-02–04、SC-06 | Admin WebUI 改宽包（SC-03） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：一般 | 交付／升级／恢复路径不变（＝）。运行观察面：MCP 权限变更审计可区分 | 交付路径 ＝；运行观察面 ↑ | SC-09 | 宽包仍 WebUI Admin（SC-03） |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不改 `webui/server/semantic-layer.ts` 聚合出口与 Live Report／管理层报表挂载；本条只改授权 Role／行策略 MCP 包装 | — |

## 6. 导航 IA

不增删导航。文案若改角色页说明，不触发 IA 结构确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；MCP 包装既有角色权限 API；SC-10 为既有 `/admin/roles` 回归。
- 不改变：角色列表、详情、预览确认控件与文案。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（授权角色≠站点角色；tableSelectors、全启用表沿用 §4.17）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿供评审；覆盖「MCP 补齐 Token 读范围」缺口 |
