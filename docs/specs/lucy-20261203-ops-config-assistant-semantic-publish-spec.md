# 配置助手 C1b：语义发布 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C1b：语义发布 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[L25-16 §3.3 W-B](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md)；L25-11 语义批量 |
| 适用范围 | `lucy_ops_semantic_publish`；阻塞显式 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S0 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** **开发前置未满足**（见 §3）。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | [REQ-0176](../backlog/entries/REQ-0176-ops-config-assistant-semantic-publish.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 历史别名 | 承接归档 [REQ-030-004](../backlog/archive.md)（运维控制面 W-B）意图 |
| 测试台 | [UAT-SUITE-OPS-CA-SEMANTIC-PUBLISH](../qa/uat/suites/ops-config-assistant-semantic-publish/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 执行语义资产批量发布／索引（整批阻断），审计与批次交接符合 D8。
- 本条出口：SC-01–SC-10（前置满足后方可开发与验收）。
- 不在本条出口：单表 `source_import`（已有）；Wiki；角色／Token；在阻塞未解时开工。
- 上线关系：本条收口不表示可上线。前置未满足时不得开工或宣称交付。

## 1. 工具合同

| 工具 | 合同 |
|---|---|
| `lucy_ops_semantic_publish` | 等价 Catalog＋发布工作台；`asset_kinds` 含 `publish`／语义发布域（与 L25-16 登记表对齐）；**整批阻断**；执行集＝完整已确认影响集；控制面不外层抢发布锁 |
| 批次 | D8＝(b) 显式批次交接：建批与消费分授权、分审计；禁止伪装 actor |
| 预览提交 | `planDigest` CAS；缺失／不匹配拒绝 |

## 2. 与 W-A 边界

- `lucy_ops_source_import` 保持独立；本条不把它改造成发布。
- 问数在发布后装载新口径的行为引用既有发布／reload 合同（如 REQ-0148），本条负责 MCP 包装与授权。

## 3. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. L25-11 独立审阅结论不再为「退回」（B01／H01–H05 关闭并复审通过）；  
2. G30／G31 按 L25-16 现行定义关闭；  
3. D8 合同在发布消费路径可测；  
4. 本条终稿确权＋委托人开发授权。

前置未满足时：允许文档评审与依赖跟踪；**禁止**实现与「即将交付」叙事。

## 4. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 授权助手可见且仅见已授发布工具；无 grant 拒绝 |
| SC-02 | 预览产出 plan／digest；提交整批成功或整批失败，无半发布 |
| SC-03 | D8：Agent 消费须独立授权；审计可分建批／消费 |
| SC-04 | 伪装 actor／错 instance 拒绝 |
| SC-05 | 发布锁不由控制面外层重复获取导致自死锁 |
| SC-06 | 审计非伪造 `ui_admin`（G15／W-B 归因） |
| SC-07 | 越权连接／未授权批次拒绝、无业务提升 |
| SC-08 | 发布后既有问数 Token 按合同可见新口径或诚实失败 |
| SC-09 | Admin 高危：签发本写权 Token |
| SC-10 | 不宣称完整配置助手；C1a 等他波独立 |

## 5. 核心流程（伪代码）

```text
grant 匹配 publish 域 → tools/list
预览 planDigest／影响集 → commit 整批阻断
D8：建批与消费分授权、分审计
发布后问数装载：对照既有 reload 合同
```

**伪代码豁免（复用段）：** 语义发布 preview→commit 的 plan／digest 复核、持久化、运行确认（含 `committed` 审计与幂等终态）及失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板)、[§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码) 与 W-B 消费规则，以及 REQ-0148、D8 批次交接；本条不重写整批算法。写权转换与恢复围栏（若同波签发发布写权）以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准。

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：发布后装载依现网。报告面：未触碰 | 问数面：SC-08 保护。报告面：不变 | 问数面 ＝；报告面 ＝ | SC-08 | WebUI 发布路径（前置满足后仍可用） |
| P2 治理方 | 语义口径面：WebUI 发布工作台。权限授权面：发发布写权 | 语义口径面：授权后可纯 MCP 整批发布。权限授权面：Admin 发权不变 | 语义口径面 ↑；权限授权面 ＝ | SC-02、SC-09 | WebUI 发布工作台（交互合同豁免回归） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：批次审计一般 | 交付／升级／恢复路径不变（＝）。运行观察面：批次与 MCP 来源可区分 | 交付路径 ＝；运行观察面 ↑ | SC-03、SC-06 | WebUI 发布运维路径保留 |
| P4 管理层 | 口径质量面：不变 | 不变 | 口径质量面 ＝ | 不改语义批次口径定义链（Catalog／发布工作台托管口径，非报表聚合出口） | — |

## 7. 导航 IA

不增删导航。不触发 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条 MCP-only，问数装载验 MCP／既有 reload。
- 不改变：语义发布工作台、Catalog 页的控件与文案。

## 8. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（语义发布、配置助手、批次沿用既有术语；工具 ID、planDigest 做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿；显式阻塞；暂不开发 |
