# 完整配置助手 MCP 产品线（Program）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 完整配置助手 MCP 产品线 Spec |
| 文档类型 | Spec（产品线／伞形合同） |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [设计 v0.1](../design/design-2026-12-03-ops-full-config-assistant-mcp.md)；[L25-16](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md)；[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md) |
| 适用范围 | 分期成功标准、共享协议、与子条边界；Docker／MCP |
| 输出位置 | docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S0 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** 伞形无独立实现出口。UAT：各子套件 NOT RUN。≠ 可上线 |
| 稳定 ID | REQ-0182（旧草稿撞号 REQ-0174；总计划 0174 仍＝整实例恢复指代／待入池） |
| 关联需求 | [REQ-0182](../backlog/entries/REQ-0182-ops-full-config-assistant-mcp.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-full-config-assistant-program-plan.md) |
| 子条 | [C1a](lucy-20261203-ops-config-assistant-wiki-content-spec.md) · [C1b](lucy-20261203-ops-config-assistant-semantic-publish-spec.md) · [C2](lucy-20261203-ops-config-assistant-access-governance-spec.md) · [C3](lucy-20261203-ops-config-assistant-credentials-spec.md) |
| 测试台 | 见各子套件；本伞形不单独宣称 PASS |

## 闭口层级

- 层级：功能合同
- 本条承诺：伞形聚合，无独立实现或 SC 跑次；定义「完整配置助手」终点与分波出口关系；共享控制面协议与门禁引用。
- 本条出口：**无独立 SC 跑次**；宣称「完整配置助手就绪」当且仅当 C1a＋C1b＋C2＋C3 各自功能合同收口且测试台均为 PASS（C1b 若仍阻塞不得用其他波冒充）。
- 不在本条出口：任一子条的实现与 UAT；REQ-0161 Wave-1；REQ-0170 站点角色实现。
- 上线关系：本条收口不表示可上线。子条各自亦须满足各自上线关系句。

## 1. 背景

Wave-1 仅接通启用表与单表语义导入。运维上传 Wiki／改授权角色读范围／发 Token 仍依赖 WebUI。委托人要求运维经 MCP 完成核心操作（含语义与 Wiki），目标档为完整配置助手，分期交付。

## 2. 共享协议（子条必须遵守）

1. 工具前缀 `lucy_ops_`；写类 `preview → commit`；提交带 `plan_id`／`confirm_digest`／`idempotency_key`（沿用 L25-16）。
2. 授权仅 `allow.ops` 精确 grant；禁止 `*` 连接通配；禁止跨 grant 拼接工具×域×连接。
3. 身份与高危门禁引用 REQ-0170：窄包 vs 全启用表／`allow.ops`；过渡期单钥；首次控制面写权转换以 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 三组统一预期为完整不变量，0170 §3.4／本产品线摘要不得替代该节。
4. 审计须区分 MCP 控制面来源与委托人；不得硬编码为纯 `ui_admin` 冒充（W-B／发布类另遵 G15 阶段限定）。
5. 数据面 `allow.tools` 与控制面分轴；问数主路径在合法变更后仍可用（子条写明保护合同）。

## 3. 分期与宣称规则

| 波 | 子 Spec | 阻塞 |
|---|---|---|
| C1a | Wiki 正文（±访问） | 无 L25-11 硬依赖 |
| C1b | 语义发布 | L25-11 复审通过＋G30／G31；D8 |
| C2 | 授权角色／行策略 | 建议 C1a 协议评审通过后开开发（评审可并行） |
| C3 | Agent／Token | 建议 C2 门禁评审通过后 |

禁止：用 C1a PASS 宣传「完整配置助手」；在 C1b 阻塞时把语义发布写入其他波出口。

## 4. 与在途条目

| 条目 | 关系 |
|---|---|
| REQ-0161 | 接通层不扩 AC；本产品线扩工具／模板 |
| REQ-0170 | 门禁与术语 SOT |
| L25-16 | 协议与愿景工具名 |
| REQ-030-004（归档） | C1b 承接意图，新 ID＝REQ-0176 |
| REQ-0180 | 作者包生成 ≠ 本运行时写入面 |

## 5. 伪代码豁免

- 本条只定义聚合宣称、分波边界与权威引用（0161 §5.2.1、L25-16 preview→commit），不新增运行算法；不触发独立「核心流程（伪代码）」小节。
- 各子条须自有核心流程或精确豁免；复用 flow 须链到权威章节。

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。伞形判定向最差子条；S1／阻塞等交付状态只写在 Spec 头部「状态」，不混入下表。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：配置写经 WebUI，问数主路径独立。报告面：未触碰 | 问数面：各波 SC 保护后仍须 ＝。报告面：不变 | 问数面 ＝；报告面 ＝ | C1a SC-09；C1b SC-08；C2 SC-11 | 合法 Token 纯 MCP 重试 |
| P2 治理方 | 语义口径面／权限授权面：Wiki 上传、语义发布、Role／行策略、Agent／Token 以 WebUI 为主 | 语义口径面／权限授权面：授权后上述治理操作可 MCP（C1b 须前置满足） | 按子条 ↑ 或 ＝ | C1a SC-02、SC-07；C1b SC-02、SC-09；C2 SC-02–04；C3 SC-02–SC-07；0170 门禁 | 各子条 WebUI 回归 SC |
| P3 运维方 | 交付／升级／恢复路径：现网契约不变。运行观察面：既有审计 | 交付／升级／恢复路径仍不变（＝）。运行观察面：审计可区分性以子条实际 SC 为准（C1a SC-02；C1b SC-03／SC-06；C2 SC-09）；C3 不另立审计 ↑ | 交付路径 ＝；运行观察面按子条 | 上列子条 SC；C3 画像＝ | 各子条 WebUI 运维回归 SC |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不改 `webui/server/semantic-layer.ts` 聚合出口与 Live Report／管理层报表挂载；助手分波只扩控制面 MCP | — |

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（站点角色／授权角色／配置助手／全启用表／控制面沿用 §4.17；工具 ID、Role ID、Token、路径做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿，供评审；暂不开发。Batch 3：共享协议第 3 条钉 0161 §5.2.1 为写权完整不变量 |
