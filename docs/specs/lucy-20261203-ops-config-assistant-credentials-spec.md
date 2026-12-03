# 配置助手 C3：凭证面 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C3：凭证面 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0161 §5](lucy-20261202-lucy-config-control-plane-role-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；L25-16 `agent_apply`／`token_issue` |
| 适用范围 | Agent 绑定与 Token 签发／续期／吊销的 MCP 面 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** UAT：NOT RUN。≠ 可上线 |
| 关联需求 | [REQ-0178](../backlog/entries/REQ-0178-ops-config-assistant-credentials.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-credentials-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-CREDENTIALS](../qa/uat/suites/ops-config-assistant-credentials/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 管理 Agent 绑定／启停／个人行限制，以及 Token 签发／续期／吊销；门禁与首次写权转换与 REQ-0161／0170 一致。
- 本条出口：SC-01–SC-12。
- 不在本条出口：登录账户（`lucy_ops_admin_apply`）；Role 字段编辑（C2）；Wiki／语义内容写。
- 上线关系：本条收口不表示可上线。仅当 C1a、C1b、C2、C3 各自功能合同收口且测试台均为 PASS，方可宣称完整配置助手就绪；C1b 仍阻塞时不得宣称，其他波不得替代。

## 1. 工具合同

### 1.1 `lucy_ops_agent_apply`

| 项 | 合同 |
|---|---|
| 等价 | `/api/admin/agents`、详情绑定／启停／个人行限制 |
| 窄绑定 | 仅数据面窄包：持 grant 的配置助手可提交 |
| 高危绑定 | 绑定全启用表等价宽包或控制面写授权：仅 Admin |
| 校验 | 共同提交窗口；过渡期允许 data+ops 同 Agent |

### 1.2 `lucy_ops_token_issue`

| 项 | 合同 |
|---|---|
| 等价 | `/api/admin/tokens`、`/api/admin/agents/:userId/tokens` |
| 普通问数 Token | 对无控制面写、非宽包的 Agent：Ops 级配置助手可签发／续期／吊销（与 REQ-0170 Ops 合同对齐） |
| 高危 Token | 控制面写或宽包 Agent：仅 Admin；运维得 `OWNER_REQUIRED` 类拒绝、无明文 |
| 明文 | 仅签发响应交付一次；日志／UAT／仓库禁止落明文 |
| 首次写权 | 从无控制面写到可写：旧 Token 须已持久吊销后再授；扩权复核规则引用 REQ-0170 §3.4／[REQ-0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)（等价摘要不得替代该节完整不变量） |

## 2. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权可见 agent_apply／token_issue；无 grant 拒绝 |
| SC-02 | 窄包 Agent 绑定成交；复读一致 |
| SC-03 | 宽包／ops 绑定非 Admin 拒绝 |
| SC-04 | 普通问数 Token 签发后纯 MCP 可初始化；吊销后新旧会话均拒 |
| SC-05 | 高危 Token：非 Admin 拒绝且无明文 |
| SC-06 | **首次获写**（按 §5.2.1 通用谓词，Agent 完整授权集中无任何有效控制面写能力）：未先持久吊销旧 Token 则授予失败；失权重授（失去全部有效控制面写后再授）同按首次，先吊销后重签 |
| SC-07 | **已有写权扩权**（已有至少一项有效控制面写能力）：走所有者复核；原有效单钥合法调用且不重复整钥吊销；不得误标为首次 |
| SC-08 | 消费 REQ-0161 §5.2.1 三组：共享 Role 多 Agent、普通凭据先提交／授予先提交两顺序、失败／重启及同一恢复围栏；未确认写权不交付明文（对齐 [0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)） |
| SC-09 | WebUI Token／Agent 主路径回归 |
| SC-10 | 证据无明文 Token |
| SC-11 | 术语与翻译防御 |
| SC-12 | 完整配置助手宣称仅当产品线各波合同满足 |

## 3. 核心流程（伪代码）

```text
解析 grant → 窄绑／高危绑／token_issue 门禁（REQ-0170 Admin 高危）
preview → commit（plan_id／confirm_digest／idempotency_key，沿用 L25-16）
Token 写入：重读 ACL 共享窗口 → 按 §5.2.1 三组判定首次／扩权／失权重授
首次／失权重授：旧 Token 持久吊销后重签；扩权：所有者复核、原单钥仍可用
部分失败／重启：未确认写权与受影响概念写调用同一恢复围栏；已吊销不复活
```

**伪代码豁免（复用段）：** 共同提交窗口、§5.2.1 完整谓词与恢复围栏不重写算法，以 [REQ-0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为唯一权威；本条只定义 MCP 包装与 SC 消费口径。

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。不混用岗位名与画像。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：凭既有 Token 查数。报告面：未触碰 | 问数面：合法变更后仍可用。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-04、SC-09 对照问数 | 范围外仍拒绝；WebUI 问数主路径回归 |
| P2 治理方 | 权限授权面：所有者绑定 Agent／签发／吊销 Token；语义口径面：未触碰 | 权限授权面：窄包可 MCP；高危仍 Admin、首次／扩权谓词不变。语义口径面：不变 | 权限授权面 ↑（窄）／高危 ＝；语义口径面 ＝ | SC-02–SC-08；0161 §5.2.1 | 所有者经既有 WebUI Admin 入口代签／复核（SC-07、SC-09） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：既有 Admin API 审计 | 交付／升级／恢复路径不变（＝）。运行观察面：不另立审计 SC；若验 MCP 来源可区分，承接既有控制面审计合同／WebUI 访问日志口径（本条不宣称 ↑） | 交付路径 ＝；运行观察面 ＝ | 闭口「不在本条出口」审计独立化；SC-09 WebUI 回归 | 高危绑定仍 Admin（SC-03、SC-05） |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不改问数口径定义与报表聚合出口（`webui/server/semantic-layer.ts`） | — |

## 5. 导航 IA

不增删导航。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅新增 MCP 工具包装既有 Admin API；SC-09 为既有 Token／Agent 页回归。
- 不改变：访问治理 Agent／Token 页的控件、布局与文案。

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（「配置助手」「授权角色」「站点角色」沿用 §4.17；工具 ID、Agent id、错误码做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿供评审；暂不开发。Batch 3：首次写权／SC-08 钉 0161 §5.2.1 |
