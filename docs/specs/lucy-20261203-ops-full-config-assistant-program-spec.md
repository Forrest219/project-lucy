# 完整配置助手 MCP 产品线（Program）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 完整配置助手 MCP 产品线 Spec |
| 文档类型 | Spec（产品线／伞形合同） |
| 版本 | v0.2-draft |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 本轮文档授权 | 2026-12-12 委托人批准 Before／After 建议及 P0／P1 Spec 套件文档优化；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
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
| 状态 | S0｜v0.2-draft。仅文档优化，伞形无独立实现出口；终稿未确权；未获开发授权；各子套件 UAT：NOT RUN。 |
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

1. 子条当前工具 ID 作为既有接口身份保留；目标命名与统一注册表遵循 [MCP 总纲 v0.4](../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的兼容迁移合同，不能按 `lucy_ops_` 前缀推导授权，也不在本轮切名。写类仍 `preview → commit`；提交带 `plan_id`／`confirm_digest`／`idempotency_key`（沿用 L25-16）。
2. 授权仅 `allow.ops` 精确 grant；禁止 `*` 连接通配；禁止跨 grant 拼接工具×域×连接。
3. 身份与高危门禁引用 REQ-0170：窄包 vs 全启用表／`allow.ops`；过渡期单钥；首次控制面写权转换以 [REQ-0161 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 三组统一预期为完整不变量，0170 §3.4／本产品线摘要不得替代该节。
4. 审计须区分 MCP 控制面来源与委托人；不得硬编码为纯 `ui_admin` 冒充（W-B／发布类另遵 G15 阶段限定）。
5. 数据面 `allow.tools` 与控制面分轴；问数主路径在合法变更后仍可用（子条写明保护合同）。

## 3. 分期与宣称规则

| 波 | 子 Spec | 阻塞 |
|---|---|---|
| C1a | Wiki 正文（±访问） | 无 L25-11 硬依赖 |
| C1b | 语义发布 | 复用 L25-11 已关闭功能合同；其 G30「报告不产计划」不打开 W-B。合法 staged 计划、W-B／G31、D8 消费证据及独立授权仍以子 Spec §3 为准 |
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


## 8. v0.45.0／P1-A 文档优化：四子项维护闭环

本伞形**仅含 C1a（0175）、C1b（0176）、C2（0177）、C3（0178）四子项**，没有独立业务实现／SC 跑次。不把 REQ-0179 身份说明、作者工具包、指标、Eval 全域、连接生命周期、系统动作或宿主机运维并入“完整配置助手”出口；它们分别按自己的合同跟踪。总纲的职责包并非本条授权字段或开发授权。

### 8.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.4 §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。

| 核心用户／场景 | Before：原设计差集 | After：四子项如何承接 |
|---|---|---|
| 数据部门 Ops 王五；OPS-01–04、STORY-03／04 | 四波工具清单容易被理解为全平台都要维护、全部实现才有价值 | 首次接入只列业务题所需资产；变更时列相关规程／语义／验证题；日常只处理变更与例外。一次维护列资产、责任、合法入口、生效及复验；子项分别交付、分别证实 |
| Explorer 赵六；EXP-01–04、STORY-02／07 | 助手保存成功可能代替用户实际采用 | 用原获授身份复读规则并答业务题、核对独立结果；新约束与合法主路径同时验，不能强迫最终用户学习治理后台 |
| 系统运维李四；STORY-01／06 | “完整 OPS”叙事可能把业务口径或宿主机责任混进同一包 | 本四项是业务治理与明确委托的窄包管理，系统健康／动作由各自合同承接；李四不默认获正文、业务数据与发权 |
| CIO 张三；CIO-01／03／04、STORY-05 | 伞形批准易被误认为全部开发与高危 MCP 授权 | 高危治理仍 Owner 既有 WebUI；四子项各自确权／授权；单钥、角色元组与写权转换权威引用保持 |

### 8.2 子项差集与增量验收勾连

| 子条 | 本轮 Before → After | 后继可验增量（不是本伞形 SC） |
|---|---|---|
| C1a／0175 | 未锁范围 → 精确 key／目录段前缀；正文／ACL 分授；预演、失败与安全重放可核对 | 该 Spec SC-13–SC-17；原 SC-01–12 原义保留 |
| C1b／0176 | 旧退回依赖 → L25-11 已关闭且不打开 W-B；合法 staged 计划与 D8 消费证据；保存／生效／复验分列 | 该 Spec SC-11–SC-14；原 SC-01–10 原义保留 |
| C2／0177 | 混合读写、只判窄宽 → 独立只读、持久委托上限、完整 grant／元组、高危 Owner WebUI 下一步 | 该 Spec SC-15–SC-19；原 SC-01–14 原义保留 |
| C3／0178 | 通用凭据管理 → 目标／动作委托、脱敏只读、高危 WebUI、一次明文交付与脱敏重放 | 该 Spec SC-13–SC-17；原 SC-01–12 原义保留 |

本条不新增独立 SC，也不把别条 SC 当作自己的实现出口。完整助手宣称继续要求四子条功能合同分别收口且各自测试台 PASS；某一条阻塞不得移到他波或删除其出口。局部合法维护可如实说明对应子项已完成范围，不能提前称完整助手已就绪。

### 8.3 后续验证与当前边界

最低充分档 **lean**，各子条复用已有 Docker named volume，专属小批量目标与独立身份；水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。四子项各先 Day-0 约束＋合法成交，按自己的 SC 补竞态／故障恢复；涉及既有 WebUI 回归仍前台浏览器＋即时计时，与 API 分列，不以整包旅程代替功能合同。

本轮只审文档与记录 Before／After、职责和验收设计，不启动 Docker、不实施权限或工具迁移、不执行 UAT。新 SC 与既有测试台尚须后续授权流程同步、执行并取得证据；当前四子项及伞形仍 S0、NOT RUN。0.45.0 是本次优化计划版本，不是可交付声明，也不使发布 MCP 的 W-B／G31／D8 门槛自动关闭。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿，供评审；暂不开发。Batch 3：共享协议第 3 条钉 0161 §5.2.1 为写权完整不变量 |
