# 配置助手 C1a：Wiki 正文 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C1a：Wiki 正文 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[设计](../design/design-2026-12-03-ops-full-config-assistant-mcp.md)；既有 `/api/wiki/upload/*`、`PUT /api/wiki/:key`、restore |
| 适用范围 | 纯 MCP Wiki 正文写入；可选同波访问授权 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | **v0.1-draft。仅登记与起草，供评审。未终稿确权；未获开发授权；禁止改运行代码。** UAT：NOT RUN。≠ 可上线 |
| 关联需求 | [REQ-0175](../backlog/entries/REQ-0175-ops-config-assistant-wiki-content.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-WIKI](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 对授权范围内 Wiki 做正文上传／创建／更新／版本恢复；可选同波 Wiki 对象 ACL 批量。
- 本条出口：SC-01–SC-12（见 §6）。
- 不在本条出口：语义发布、授权角色 tableSelectors、Token 签发、目录树大规模重构 UX、客户交付。
- 上线关系：本条收口不表示可上线。≠ 完整配置助手就绪；C1b 阻塞时不得借本条宣称。

## 1. 背景与目标

现网控制面清单仅有远期 `lucy_ops_wiki_access_apply`（访问授权），**无**正文写工具。运维上传包后须回 WebUI。本条新建正文写工具，包装已有 Wiki 写服务。

## 2. 工具合同

### 2.1 `lucy_ops_wiki_content_apply`（新建，名评审可改）

| 项 | 合同 |
|---|---|
| `asset_kinds` | `wiki` |
| 范围 | 实例级或显式 path／key 前缀列表（评审锁定一种；禁止 `*` 无界） |
| 子操作 | upload（对齐 `/api/wiki/upload/preview|commit`）；单篇 create／update（对齐 `PUT /api/wiki/:key`）；指定版本 restore |
| 写语义 | preview → commit；幂等与审计键分层沿用 L25-16 |
| 并发 | 沿用 `expected`／content hash；冲突返回既有业务码，无静默覆盖 |
| 访问 | **本工具不改对象 ACL**；缺 ACL 时行为与 WebUI 上传合同一致（含 `wiki_upload_access_required` 类拒绝） |

### 2.2 `lucy_ops_wiki_access_apply`（可选同波）

| 项 | 合同 |
|---|---|
| 等价 | `/api/wiki/access/batch/preview|commit` |
| 分授 | 与正文工具分列 grant；仅有 access 不得写正文，仅有正文不得改 ACL |
| 匹配 | 对象 ACL 与工具通道须**同一授权角色**满足（架构 D3）；禁止跨角色拼接 |

### 2.3 授权与身份

- 仅持有效 `allow.ops` 且覆盖本工具＋`wiki` 的配置助手可调用。
- 创建／变更携带本工具的 Role、以及为绑定该写权的 Agent 签发 Token：沿用 REQ-0170／0161 **Admin 高危**（控制面写）。
- 已授权调用不要求控制台 Admin 会话。
- **写权转换（REQ-0161 §5.2.1）：** 首次／扩权／失权重授一律按 Agent **完整有效写权集合**判定，非按「首次获得本工具」判定。无写权首次获写及失权重授须先持久吊销旧 Token 后重签；已有有效写权新增 Wiki 工具属扩权，须所有者复核，**原有效单钥继续可用且不重复整钥吊销**。

## 3. 问数与发现保护

- Wiki 正文变更不得导致无关问数 Agent 的数据面查询失败。
- 若上传要求配套 ACL：预览须披露将写入的对象与角色；部分失败可恢复，不得把「正文已写」宣传为「完整规程授权成功」。

## 4. 种子／模板（开发授权后）

- 可在 `lucy_config` 扩包或新增「配置助手·Wiki」参考模板；本条评审不强制改 Wave-1 种子文件。
- Demo 验收用独立 Agent／Token；证据不落明文。

## 5. 核心流程（伪代码）

```text
grant 匹配 wiki 范围 → tools/list 可见性
upload／PUT／restore：preview → commit（沿用 /api/wiki/* 与 L25-16 幂等）
可选 access：分授；跨角色拼接拒绝
问数保护：变更后对照 Agent 复读查询
Token／Role 写权：重读 ACL → §5.2.1 区分首次／扩权／失权重授
```

**伪代码豁免（复用段）：** Wiki 上传 preview→commit 的提交复核、持久化、运行确认与失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板) 与 [§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码) 通用门禁，以及既有 `/api/wiki/*` 并发 `expected`／hash 合同；不重写算法。Token／Role 写权转换、共同提交与部分失败／重启恢复以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为唯一权威。

## 6. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权配置助手 `tools/list` 可见正文工具；无 grant 不可见且直调拒绝 |
| SC-02 | 预览＋提交上传／更新至少一篇 Wiki；磁盘与运行态一致；审计可区分 MCP |
| SC-03 | 版本恢复成交；冲突／缺 expected 拒绝且无静默覆盖 |
| SC-04 | 越权 path／未授权范围：目标级拒绝，无业务写入 |
| SC-05 | （若同波 access）批量 ACL preview／commit；与正文分授 |
| SC-06 | （若同波）跨角色拼接工具×ACL 拒绝 |
| SC-07 | 运维站点角色不能自行签发本写权 Token（Admin 门禁） |
| SC-08 | 纯 MCP 端到端：无 WebUI 会话完成一次正文更新并复读 |
| SC-09 | 对照问数 Agent 在变更前后合法查询仍可用 |
| SC-10 | 写权转换：验**首次获写**（无完整有效控制面写→须先吊销旧 Token）与**扩权**（已有写权增 Wiki→所有者复核、原单钥仍可用）两类及失权重授；谓词以 [0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准 |
| SC-11 | WebUI Wiki 上传／编辑主路径回归仍可用 |
| SC-12 | 术语与翻译防御；不把本条宣传为完整配置助手 |

## 7. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：Wiki 变更不挡合法查询。报告面：未触碰 | 问数面：仍可用。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-09 | 对照 Agent 失败则 SC-09 不通过 |
| P2 治理方 | 语义口径面：WebUI 上传 Wiki。权限授权面：发 Wiki 写权 Token | 语义口径面：可纯 MCP 写正文。权限授权面：高危发权不变 | 语义口径面 ↑；权限授权面 ＝ | SC-02、SC-07、SC-10 | Admin 既有 WebUI 上传与发权（SC-11） |
| P3 运维方 | 交付／升级／恢复路径：本波不改客户交付契约。运行观察面：审计可区分性一般 | 交付／升级／恢复路径不变（＝）。运行观察面：MCP 写操作来源可区分 | 交付路径 ＝；运行观察面 ↑ | SC-02 | WebUI Wiki 主路径回归（SC-11） |
| P4 管理层 | 口径质量面：Wiki 规程托管方式不变 | 不变 | 口径质量面 ＝ | 不改语义层指标定义与报表聚合口径（`webui/server/semantic-layer.ts` 聚合出口未触碰） | — |

## 8. 导航 IA

不增删一级／二级／Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；新建 MCP 工具包装既有 Wiki 上传 API；SC-11 为既有页回归。
- 不改变：Wiki 管理页、上传向导、版本恢复入口的控件与文案。

## 9. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（Wiki、配置助手、授权角色、path／key 沿用术语标准 §4.17；工具 ID、Agent id 做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-03 | 初稿供评审；暂不开发 |
