# 企业三档角色模型（Admin／Ops／Explorer）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 企业三档角色模型（Admin／Ops／Explorer）Spec |
| 文档类型 | Spec |
| 版本 | v1.10 |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent（原稿）、Codex CLI（v1.5）、Cursor Agent（v1.6–v1.9）、Codex（v1.10） |
| 委托人 | xingchen |
| 基于材料 | v1.9 同步稿与本轮复核；[权限与 MCP 授权架构 v0.9](../design/design-2026-12-03-permission-and-mcp-grant-architecture.md)；委托人 2026-12-03 授权优化并定稿 |
| 适用范围 | 企业站点角色、授权角色、Agent／Token 边界；Docker demo／管理台／MCP |
| 输出位置 | docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S4 |
| 状态 | S4｜实现已落地，待验收。终稿已确权（v1.10）。**开发授权已获得**（2026-12-04）。UAT：**NOT PASS**（同候选 [R0](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-isolate-r0.md)／[W-A](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wa.md)／[W-C](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wc.md) PASS；AOC-06 PASS WITH GAP；[AOC-17 PASS](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc17.md)；**12／18 仍 BLOCKED**——[12 SEED 候选已固化、待具名接受](../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-05-cursor-aoc12-seed-candidate.md)；18＝[概念 08／06](../qa/uat/suites/ops-concepts/runs/2026-12-05-cursor-aoc-concept-0608.md) 有进展，**缺故障注入**，见 [remain-unlock](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wb-remain-unlock.md)）。≠ 功能合同收口；≠ 可上线。 |
| 终审记录 | [v1.2](../reviews/2026-12-03-req0170-v12-final-review.md) · [v1.3 Explorer 主称](../reviews/2026-12-03-req0170-v13-explorer-rename.md) · [v1.4 收尾](../reviews/2026-12-03-req0170-v14-site-access-roles.md) · [v1.4 终审](../reviews/2026-12-03-req0170-v14-codex-final-review.md) · [v1.5 修订定稿](../reviews/2026-12-03-req0170-v15-codex-fix.md) · [v1.5 独立审阅](../reviews/2026-12-03-req0170-v15-independent-review.md) · [v1.6 宽包与兼岗](../reviews/2026-12-03-req0170-v16-wide-grant-and-dual-hat.md) · [v1.7 运维双 MCP](../reviews/2026-12-03-req0170-v17-ops-dual-mcp.md) · [v1.8 过渡单钥](../reviews/2026-12-03-req0170-v18-single-key-interim.md) · [v1.9 SYNC-01／02](../reviews/2026-12-03-req0170-v19-sync-01-02.md) · [2026-12-03 文档定稿](../reviews/2026-12-03-permission-and-mcp-grant-final-review.md) |
| 关联需求 | [REQ-0170](../backlog/entries/REQ-0170-enterprise-admin-ops-consumer-roles.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md) |
| 测试台 | [UAT-SUITE-ENTERPRISE-AOC-ROLES](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：用 **站点角色**（Admin／Ops／Explorer）与 **授权角色**（问数／配置权限包）两套概念讲清身份；**站点档与 Agent 能力分轴**（Explorer 获显式控制面后站点档不变）；Admin 只经 WebUI 治理且不签发 Admin 专用 MCP Token；全库感知经可控的 **全启用表**（及等价全启用表宽包），其创建／复制／绑定／Token 签发属 Admin 高危发权；**过渡期维持全系统单钥**：同一 Agent／Token 可同时具备问数与控制面写（含 `allow.ops` Wave-1 与已显式授予的概念写入），运维只配一条 MCP；**首次控制面写权**须旧 Token 持久吊销与重签；**双钥拆分与 hasData／hasOps 互斥硬门禁为远期目标**，本阶段不作为强制出口。
- 本条出口：SC-01–SC-18、**SC-20、SC-21**（不含已降为远期的 SC-19）。
- 不在本条出口：第四站点角色、Infra／K8s、REQ-0161 Wave-1 工具接通独立 AC（仍挂 LCR）、概念工具业务语义（见概念控制面 Spec）、Live Report 账户重做、`admin_principal_id` 专用 MCP 通道（**v1.4 废止**）、**本阶段强制双 MCP／互斥拆钥**（见 §3.2.1 远期）。
- 上线关系：本条收口不表示可上线。

## 1. 两种「角色」如何区分

本次文档主称遵循术语标准 §4.17：站点 Admin 中文主称「所有者」，Platform Explorer／平台探索的目标主称为「全启用表」；旧界面与机器 ID 按兼容边界保留，显示名迁移待开发验收。

产品与文档**禁止**裸称「角色」而不加限定（易与 Tableau／内部口语混淆）。固定两词：

| 术语 | 英文 | 是什么 | 落在哪 | 例子 |
|---|---|---|---|---|
| **站点角色** | Site Role | 你在这个 Lucy **站点／实例**上的成员档位 | 控制台账户（Admin／Ops）；纯 MCP 使用者隐含为 Explorer（**不为 Explorer 新增登录枚举**） | Admin、Ops、Explorer |
| **授权角色** | Access Role | 给 Agent 用的**权限包**（数据能力元组／独立控制面写授权） | `access.yaml` 的 Role；「角色权限」页创建／编辑 | 销售只读、财务问数、**全启用表**、配置助手 |
| **问数 Agent／配置助手** | — | **Agent 能力称呼**（按有效授权展示） | 同一 Agent 配置结构 | 有控制面写权时展示为配置助手；**不是**第四站点档 |

| 规则 | 说明 |
|---|---|
| 站点角色 ≠ 授权角色 | 不能在「新建 Agent」里用 Admin／Ops／Explorer 三个站点档代替授权角色勾选 |
| 站点档 ≠ Agent 能力称呼 | 站点 Explorer 获显式控制面后，人的站点档仍是 Explorer；Agent 可展示为配置助手。**不得**按站点称呼或展示名拒绝／授予权限 |
| Agent 绑的是授权角色 | 可多选；**数据面**授权角色的 **capability 元组集合取并集** |
| 人可以身兼 | 同一人＝站点 Ops＋**一条**主 Agent／Token（过渡期可同时问数与常用配置） |
| 过渡期单钥 | **允许**同一 Agent／Token 同时绑数据面授权角色与控制面写授权；装机只配一个 Bearer |
| 远期双钥 | 目标仍为问数钥与配置钥分离（原 v1.7）；**本阶段不强制、不验收为失败条件** |
| Admin 与 MCP | Admin **站点角色**不产生 MCP Bearer；全库感知另授 **全启用表** 授权角色（Admin 发权） |

历史口语「企业档／三档」＝**站点角色**；「业务 Role／问数角色」＝**授权角色**。

## 2. 站点角色（Admin／Ops／Explorer）

| 站点角色 | 中文 | 赋予方式 | 一句话 |
|---|---|---|---|
| **Admin** | 所有者 | 控制台账户 `owner`；Admin 为英文站点档称呼 | 全局治理与高危发权；**仅 WebUI**，不配 Admin 专用 Token |
| **Ops** | 运维 | 控制台账户 `operator`（显示名 Ops） | 日常治理：连接／语义／授权角色／Agent／普通 Token 等 |
| **Explorer** | 探索者 | 通常无控制台账户；靠 Agent＋Token | 产品第三成员档；**默认**仅消费显式获授的数据面能力；**额外**控制面能力须 Admin 显式授权，获权后**站点档不变**。**≠** Tableau Explorer 创作能力。旧称 Consumer＝弃用别名 |

读入旧控制台 `role: admin` 仍等价 **Ops**，不得升为 Admin。不为 Explorer 新增 `owner`／`operator` 之外的登录角色枚举。

## 3. 授权角色与 Agent

### 3.1 一般规则

- 仅 Admin／Ops 在「角色权限」中创建／复制授权角色，再绑到 Agent、发 Token。
- 一个 Agent 可绑定多个数据面授权角色；授权结果为各授权角色 **capability 元组集合并集**，元组为 `(tool, canonicalSourceKey, rowGrant)`。同一工具、同源的行授予取 **OR**；Agent Constraints（个人行限制）在其外独立 **AND**，全局 deny、启用表与对象 ACL 等仍生效。
- 权威为 [AC-P0 §5.1 能力并集](../../webui/docs/98-access-control-p0-runtime-spec.md#51-定义)、[术语标准「数据能力元组／有效数据能力集」](../../webui/docs/00-product-terminology-standard.md)、[AC-P1 §4.2 行 OR](../../webui/docs/99-access-control-p1-row-policy-spec.md#42-effectiverowgrant--finalrows)及 [AC-P1.5 §5 个人行限制 AND](../../webui/docs/100-access-control-p15-agent-constraints-spec.md#5-finalrows--effectiverowgrant-and-agentconstraintsdnf)。不得拆成工具与表两个独立集合再组合放大授权。
- 反例：A 仅授予 X/T1、B 仅授予 Y/T2，则 X/T1、Y/T2 可用，X/T2、Y/T1 拒绝；同源行授予 `region=A` 与 `region=B` 合成为 A 或 B，再与个人行限制相交。全启用表叠加窄授权角色不会收回已授予的宽能力；个人行限制仍生效。
- **能力标签（远期互斥用）**：`hasData`＝含数据面问数能力；`hasOps`＝含有效 `allow.ops`。实现可保留探测，供审计与未来拆钥；**本阶段不得以「同时为真」为由拒绝保存／编译／MCP 授权**（过渡期单钥）。远期启用互斥时须另开修订／迁移出口（原 §3.5／AOC-14／15 思路），不得无补偿突然关主路径。
- 名称／模板名不产生站点角色；把授权角色改名「Admin」无效。

### 3.2 全启用表（旧称 Platform Explorer，全库感知模板）

| 项 | 合同 |
|---|---|
| 性质 | 系统**参考授权角色**模板（可复制出多份正式授权角色）；属 Explorer 站点叙事下的权限包，**不是**第四站点角色，**不是** Admin |
| 能力 | 数据面问数工具；范围＝全部业务连接的**当前已启用表**（不含平台用量，须另行显式授权）（动态随启用表变化）；默认全行；受全局 deny、未启用表、对象 ACL、审计等安全边界约束 |
| 不含 | 控制面写 tools；登录账户治理 |
| 高危发权 | **仅 Admin**：从该模板创建／复制正式授权角色、把此类宽包绑到 Agent、签发／续期／吊销对应问数 Token、停用／删除仅承载该类宽包的 Agent。**等价全启用表宽包**（有效数据范围覆盖当前全部已启用表，含手工拼出的等价包）同一门禁。Ops 预览可见、提交拒绝 |
| 用法 | 可挂到 **多个 Agent**（如平台负责人、CFO、COO、兼岗数据同学各一把 Token）；须 Admin 显式授予、可吊销 |
| 与旧名 | 对外废止以 `lucy_admin` 称 Admin；演示／模板主称统一为「全启用表」；Platform Explorer／平台探索为兼容旧称；当前机器 ID 保留，改名迁移属架构 D4 |

负责人若**不是** 站点 Admin：由 Admin 授予全启用表 Agent／Token 即可全库感知，不必升站点 Admin。若**是** 站点 Admin：治理走 WebUI，感知仍建议另持全启用表 Token（职责分离）。

### 3.2.1 过渡期单钥（现行）与远期双钥

**目标体验（不变）：** 数据运维除 MCP 问数外，还须能经 MCP 做常用配置（＝[REQ-0161](lucy-20261202-lucy-config-control-plane-role-spec.md) `allow.ops` 工具面）。WebUI 日常治理仍可用。

**本阶段实现（委托人 2026-12-03）：全系统暂维持单钥设计。**

| 项 | 合同 |
|---|---|
| 装机 | 运维只配置 **一条** MCP／**一枚** Bearer（Agent＝这个人） |
| 授权 | 同一 Agent 可同时绑定数据面授权角色（含 Admin 已签发的全启用表）与 `allow.ops` 配置能力 |
| 签发 | 宽包与 `allow.ops` 仍属 **Admin 高危发权**（v1.6）；可以发到**同一** Agent／Token |
| 诚实风险 | 单钥失窃＝问数＋写配置同时暴露；须靠短 TTL、少签发、泄露即整钥吊销缓解；**不**假装已有双钥隔离 |
| 远期 | 再升级为双钥／互斥硬门禁（原 v1.7 SC-19 思路）；启用前须独立修订＋迁移补偿，本条不提前强制 |

### 3.3 控制面写能力（`allow.ops` 及概念写）

- **连接配置写（REQ-0161 Wave-1）**：以 `allow.ops` 精确授权两项连接域工具；行为沿用 [REQ-0161 §4](lucy-20261202-lucy-config-control-plane-role-spec.md#4-mcp-工具权限合同)／[§5](lucy-20261202-lucy-config-control-plane-role-spec.md#5-token-权限与-webui-复制)。**不**因本条把概念写并进 REQ-0161 的 Wave-1 交付出口。
- **概念只读／写入**：工具族与业务语义见 [概念控制面 Spec](lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md)；须 `allow.ops` 显式列出工具；概念工具为**实例级**（`connectionScoped: false`），不被所选业务连接限域；概念只读与概念写入分授，`instance_scope=read_only` 不得用于写工具。
- **过渡期**：控制面写可与数据面授权角色同挂在同一 Agent／Token；Token 生命周期仍仅 Admin 签发／吊销；已授权调用不要求控制台 Admin 会话。
- **远期**：宜拆到独立配置助手 Agent；本阶段不强制拆。
- 本条术语覆盖 REQ-0170 用户可见面与统一写权转换；不改 REQ-0161 机器 ID／独立 AC 出口范围。
- 证据依赖：LCR Suite／跑次仍须在 AOC-06 挂指针；概念写转换证据挂 AOC-18／概念套件；不替代各条独立 AC。

### 3.4 校验与提交边界

| 入口 | 必须校验的候选和影响集 | 失败边界 |
|---|---|---|
| 授权角色新建／复制／原地修改 | 候选授权角色；引用它的 Agent 完整授权集；Admin 高危（宽包／控制面写）权限 | 无权限或非法配置：预览拒绝，无业务写入／成功变更审计。**过渡期不因 data+ops 同在而拒绝**；**不**因站点档为 Explorer 或展示名而拒绝 |
| Agent 新建／绑定／改绑 | 完整授权角色集及旧式 allow；宽包／控制面写须 Admin | 同上 |
| 配置读入／编译 | 全部授权角色及 Agent | 非法／未知失败关闭；**过渡期允许**单 Agent 同时含 data 与控制面写 |

以下为待开发合同。

**统一首次控制面写权判定（SYNC-02）：** 按完整已提交／候选授权，聚合控制面工具登记表中全部有效且 `write: true` 的能力（含 Wave-1 两项连接配置工具，以及 `lucy_ops_concept_scan`／`lucy_ops_concept_set_canonical`／`lucy_ops_concept_reject`）。仅有数据面或概念只读（`write: false`）不算已有写权。从无写权变为可写——含新增／恢复绑定、改变范围使写授权首次可用、失权后重授——均触发转换；Role 变更影响多个 Agent 时逐个满足。

**凭据转换：** 复用 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则) 的共同提交、先吊销再授予、部分失败与重启恢复不变量；**对概念写入适用同一转换是本条及概念 Spec 的扩展要求**，不把概念写伪装成 REQ-0161 Wave-1 既有出口（见 REQ-0161 §5.2.1）。转换前全部旧 Token 须已持久吊销；授权确认生效后由 Admin 显式签发新凭据。已具备有效写权后再扩工具／范围：须 Admin 显式复核能力变更，**不**误称为首次获权（Proxy 按现网 Role 热读时，复核生效后既有单钥即获新写面）。站点档、用途名、展示称呼均不能绕过上述规则。

**三组统一预期（TB-D3）：** 以下为 [REQ-0161 v0.5 §5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 三组统一预期的**等价摘要**；完整判定、顺序及恢复不变量以该节为准。

1. **无写权／仅概念只读 → 任一有效控制面写。** 转换前旧 Token 全部持久吊销后重签。
2. **已有概念写 → Wave-1，以及已有 Wave-1 → 概念写。** 属扩权：所有者复核；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用；Ops 同组扩权拒绝。
3. **失权重授、共享 Role 多 Agent、两种签发并发、部分失败／重启。** 与 §5.2 同一恢复围栏；未确认写权与受影响概念写调用同拦；已吊销 Token 不复活。

共同提交窗口内重读最新状态后校验**授权与高危发权**（非互斥硬拒绝）。并发两种顺序均须按最新状态成交或安全拒绝。

“失败无副作用”＝校验／授权拒绝无业务写入、无成功变更审计，可有拒绝／访问审计。通过校验后的持久化故障沿用 REQ-0161 §5.2。

### 3.5 远期：双钥互斥启用时的迁移（本阶段不实施）

**本阶段不启用** hasData／hasOps 互斥硬门禁，故**不要求**升级前拆分混合身份，AOC-14／AOC-15 **不作为本阶段必做出口**。

远期若启用双钥：须另修订合同，恢复「启用前预检／拆分／原问数可达／失败不激活」补偿（原 v1.5 §3.5 思路），并重开对应 SC／AOC。未完成迁移不得突然编译拒绝问数主路径。

## 4. 站点角色权限合同

### 4.1 Admin（WebUI-only）

| 面 | 合同 |
|---|---|
| WebUI | 全部日常治理 + 登录账户治理 + break-glass |
| 高危 | ① 创建／变更 `allow.ops` 授权角色；为配置助手 Agent 签发／续期／吊销 Token；停用／删除此类 Agent。② 创建／复制／绑定 **全启用表** 及**等价全启用表宽包**；为其 Agent 签发／续期／吊销问数 Token；停用／删除仅承载该类宽包的 Agent |
| MCP | **不提供** Admin 站点专用 Bearer／`admin_principal_id` 通道；不得为「因为是 Admin」自动发全局 MCP Token |
| 全库感知 | 经 **全启用表**（或 Admin 已签发的等价宽包）Agent＋Token，与普通人同一机制 |

### 4.2 Ops

| 面 | 合同 |
|---|---|
| WebUI | 连接、启用表、语义／Wiki／Skill／Eval、**窄／部分表**授权角色／Agent／行权限、普通问数 Token、审计、调试台等 |
| 不可 | 管理其他控制台账户；提权为 Admin；未获 Admin 时持有／签发 `allow.ops` 凭据；创建／复制／绑定全启用表或等价全启用表宽包，或为其签发 Token |
| MCP | 无默认全库；可使用 Admin 已签发的问数 Token（含本人被授予的全启用表）；配置写仅经 Admin 签发的助手 Token。不得自行把宽包绑到 Agent 后当成已授权 |
| 诚实边界 | **全启用表宽包**有 Admin 硬门禁；Ops 仍可管理窄／部分表业务包。本条不把「任意多表但未盖全启用表」自动升为宽包高危——判定看有效范围是否覆盖当前全部已启用表 |

### 4.3 Explorer

| 面 | 合同 |
|---|---|
| WebUI | **默认**无登录账户；不为 Explorer 新增登录角色枚举 |
| MCP（默认） | 仅显式**数据面**授权角色；站点档**本身不授予**控制面写；多授权角色 capability 元组集合并集 |
| MCP（额外授权） | Admin 可显式授予控制面写（连接配置和／或概念写入）到该成员所持 Agent；完成后 Agent 可展示为**配置助手**，**人的站点档仍为 Explorer**。须满足 §3.4 统一首次写权转换。无 grant 时控制面调用拒绝 |
| 禁止 | 因站点档自动获得问数／控制面权限；自行签发高危授权；因 Agent 获权自动升为 Ops／Admin；仅改展示名／称呼产生或回收写权 |

## 5. 现行映射与兼容

| 概念 | 现行主映射 | 兼容 |
|---|---|---|
| 站点 Admin | `owner` | 显示名 Admin；无 Admin MCP 专用通道 |
| 站点 Ops | `operator` | 显示名 Ops |
| 站点 Explorer | 纯 MCP 使用者（通常无登录账户） | Consumer＝弃用别名；获控面后站点档不变 |
| 全启用表 | `lucy_admin` 宽只读种子／模板 | 改对外主称；机器 id 可保留别名 |
| 访问审计只读 | `lucy_ops_reader` | 数据面授权角色（平台用量问数），非站点档、非控制面 |
| 配置助手 | 含控制面写的 Agent 能力称呼；种子常绑 REQ-0161 `lucy_config` | **不是**第四站点档；可同时绑数据面角色 |

升级**不**自动给 owner 发 MCP Token，**不**引入或保留 `admin_principal_id` 生产路径。若存量误加相关字段，预检报明路径、读入拒绝，由维护者显式清理后重试并验收，不静默赋予或映射 Admin 权限。

## 6. 核心流程（伪代码）

```text
function siteRole(authenticatedAccount):
  # 仅接受已认证账户及 normalizeWebuiAdminRole 已校验的 owner/operator 枚举
  # legacy admin 在此之前归一化为 operator；未知/缺失输入失败关闭
  require validatedEnum(authenticatedAccount.role, {owner, operator})
  return {owner: Admin, operator: Ops}[authenticatedAccount.role]

function authorizeConsole(actor, action):
  if managesAccounts(action) or affectsOpsAuthorityOrCredentials(action) \
     or affectsPlatformExplorerOrFullEnabledWideGrant(action):
    require siteRole(actor) == Admin
  else if dailyGovernance(action):
    require siteRole(actor) in {Admin, Ops}

function validateCandidate(candidate):
  resolved = resolveWithExistingAclRules(candidate)  # 非法/未知先拒绝
  requireAdminForWideOrOpsGrants(resolved)         # v1.6 高危发权
  # 过渡期：允许 hasData 与 hasOps 同时为真；远期互斥在此加 require not both

function publishAccessChange(request):
  previewAndValidate(request)
  in REQ0161.sharedCommitWindow:
    latest = rereadCommittedAclActorRevocationsAndRecovery()
    require authorizedAgainst(latest, request)
    validateCandidate(applyToSnapshot(latest, request))
    REQ0161.commitAndRecover(request)

function readOrCompile(candidate):
  validateCandidate(candidate)
  return compile(candidate)

function authorizeMcp(token):
  agent = resolve(token)
  require enabled and not revoked and confirmedPolicy
  # 过渡期单钥：同一 Token 可同时暴露问数与控制面写工具；站点档／展示名不参与裁决
  if hasControlPlaneWrite(agent):  # Wave-1 或概念 write:true
    require one complete grant per target  # 连接域校验连接；概念域不校验连接
  if hasData(agent):
    capabilities = union(RoleCapabilities(r) for r in agent.accessRoles)
    finalRows = effectiveRowGrant(capabilities) AND agentConstraints(agent)
    require requestedCapability in capabilities and finalRows and safetyBounds
```

## 7. 验收标准

| ID | 首次完成波次（复核见 Plan） | 判据 |
|---|---|---|
| SC-01 | W-A | 术语登记 **站点角色**／**授权角色** 与 Admin／Ops／Explorer／全启用表；登记问数 Agent／配置助手为能力称呼；Consumer 弃用别名；披露 Explorer≠Tableau、站点档≠能力称呼；禁止裸用「角色」作唯一词而不加限定（帮助／向导主路径） |
| SC-02 | W-A | 账户页展示站点角色 Admin／Ops；对照表含站点 vs 授权二分 |
| SC-03 | W-A | 新建**授权角色**向导标明用途（含 Explorer／全启用表说明）；不暗示站点三档可当授权角色勾选 |
| SC-04 | W-B | Admin 账户治理成功；Ops 同组操作逐项拒绝，无业务写入／成功变更审计，允许拒绝／访问审计 |
| SC-05 | W-B | Admin 站点身份无法获得专用 MCP Token／`admin_principal_id` 通道；全库感知须经显式授权角色 Agent |
| SC-06 | W-B | 全启用表／等价全启用表宽包：仅 Admin 可创建／复制／绑定／签发 Token；Ops 同组动作拒绝。至少两 Agent 各绑该授权角色（或复制品）可问全已启用表；安全边界仍在。**过渡期**允许同一运维 Agent 另含 `allow.ops`（AOC-05） |
| SC-07 | W-B | `allow.ops` 凭证生命周期仅 Admin；Ops 拒绝签发；已授权后可调用且不要求 Admin 会话；**过渡期单钥**：运维主 Agent 同一 Token 同会话可问数＋常用配置（至少预览；写入挂 LCR）（AOC-06／16）；与 SC-06 宽包门禁并列 |
| SC-19 | 远期 | 双 MCP／互斥硬门禁：**本阶段不出口**。启用时另修订并恢复迁移补偿 |
| SC-08 | W-C | 对外不以 `lucy_admin`＝Admin；主称全启用表／平台探索 |
| SC-09 | W-C | 审计只读／配置助手不列为第四站点角色 |
| SC-10 | W-C | 已认证账户的 `owner`→Admin、`operator`／旧 `admin`→Ops；旧值先归一化，未知／缺失 role 失败关闭，不回退 Ops |
| SC-11 | W-A | 手册／帮助可定位「站点角色 vs 授权角色」说明 |
| SC-12 | W-B | 窄 Explorer Token（仅数据面）：合法问数可用；**无**控制面写工具；对照拒绝留证 |
| SC-13 | W-B | capability 元组并集：X/T1、Y/T2 成交，X/T2、Y/T1 拒绝；同源行授予 OR、个人行限制独立 AND；全启用表＋窄授权角色不回收宽授权且个人行限制有效。高危发权与非法配置拒绝无业务写入／成功变更审计（AOC-10）。**不**把 data+ops 同在当作本阶段失败；AOC-14／15 互斥迁移改远期 |
| SC-14 | W-B | 吊销／停用 Explorer 或全启用表 Agent 后旧 Token 失效；无关 Agent 仍可用 |
| SC-20 | W-B | **站点三档与能力分轴（SYNC-01）**：站点 Explorer 的 Agent 经 Admin 显式授予控制面并完成凭据转换后可执行授权内控制面操作；人的站点档仍为 Explorer；配置助手非第四档；未授权对照拒绝；仅改展示名不产生写权（AOC-17） |
| SC-21 | W-B | **统一首次写权（SYNC-02）**：分别从「仅数据面」「仅概念只读」首次授予 Wave-1 写与三项概念写，逐工具覆盖；核对旧 Token（含过期／停用 Agent）持久吊销、既有／新建会话拒写、新凭据合法调用；失去全部写权后重授同样转换。已有概念写→新增 Wave-1 写、已有 Wave-1 写→新增概念写，均须 Admin 复核，原有效单钥合法调用且不重复吊销；Ops 同组扩权拒绝。覆盖多 Agent 共享 Role、签发并发两顺序及吊销／ACL／运行确认失败与重启恢复（AOC-18；Wave-1 对照 LCR-07C；概念细节对照 SC-23／UAT-OPS-CONCEPT-06／08） |
| SC-15 | W-B | 全启用表随新启用表扩大、停用表拒绝；对象 ACL／deny 不豁免 |
| SC-16 | W-B | §7.1 MCP 性能：Explorer 成功／拒绝两组；**无** admin_bound 分组 |
| SC-17 | W-B | 配置助手预览／提交／越权拒绝对齐 REQ-0161 §4／§5；AOC-06 保留独立 LCR 跑次指针，不替代其 AC4／5／8／9／10 |
| SC-18 | 18a：W-A；18b／18c：W-C | SC-18a 显示名不改 API role 枚举与稳定错误码（W-B、W-C 复核）；SC-18b required 双站点角色、SC-18c open 不声称隔离均首次 W-C 完成。W-B 不要求 b／c 通过，分波不得整项假 PASS |

### 7.1 SC-16 性能对照

MIP linked：`SIMPLE_WARM`×`allow_readonly`；`DENIAL_NO_QUERY_WARM`×`deny_no_query`（合法对照 allow_readonly）。**删除** admin_bound 分组。预算与基线键沿用 P1-78／既有 MIP 合同；身份键不含 Admin 专用绑定。

## 8. 受影响画像

基线为**当前实现**：控制台账户使用 `owner`／`operator`（旧 `admin` 读为 `operator`），见 [admins-store.ts](../../webui/server/auth/admins-store.ts)；宽数据面来自普通 `lucy_admin` 授权模板，见 [role-templates.ts](../../webui/server/admin/role-templates.ts)。当前没有已实现的 Admin 专用 MCP／`admin_principal_id`；v1.2／v1.3 的专用绑定仅是已废止待开发设计，不能当作用户已有路径。下表方向是本合同的待验预期，尚无运行证据。

| 画像 | 变更前（当前实现） | 变更后 | 判定（保留最差方向） | 依据 | 补偿与验收 |
|---|---|---|---|---|---|
| P1 问数方 | 普通授权 Agent／Token 问数；可与 ops 同钥；报告走独立账户／URL | 能力元组并集沿用；过渡期不因混权拆钥；报告路径不变 | 整体 ＝；问数面 ＝／报告面 ＝ | 问数 SC-12、13／AOC-09、10；报告沿用[独立报告面](../design/design-agent-live-report.md) | 过渡期无新增问数阻断；远期双钥启用前须另补迁移补偿 |
| P2 治理方 | 控制台治理；宽包／配置发权偏松 | 站点／授权二分；宽包与 `allow.ops` Admin 发权；运维**单 Token**问数＋常用配置；窄包归 Ops | 整体 ↓；语义口径面 ＝／权限授权面 ↓ | SC-04–07、13、17；AOC-03–06、16 | Admin 向同一运维 Agent 签发宽包与／或 ops；单 MCP 装机；AOC-05／06／16 |
| P3 运维方 | Docker 读入／升级；health／version／日志审计 | 本阶段无互斥预检负担；单钥爆破半径需运维制度缓解；观察面沿用 | 整体 ＝／交付运维面 ＝（相对互斥方案）；运行观察面 ＝ | 未触碰 health／version；单钥风险见 §3.2.1 | 泄露即整钥吊销；远期双钥另案 |
| P4 管理层 | 概览、审计摘要、报告消费既有口径和结果 | 角色叙事更明确；未改变质量指标、报告 URL 或业务结果定义 | 整体 ＝；口径质量面 ＝／业务结果面 ＝ | 术语可解释性由 SC-01、11／AOC-01 验证；本条不改口径质量或业务结果的[报告展示面](../design/design-agent-live-report.md)，宽授权仍是显式授予（SC-06） | — |

主路径产品级复核：过渡期单钥**不**对 P1 问数面引入互斥硬阻断（相对 v1.5–v1.7 互斥方案为持平／缓解）。P2 权限授权面因宽包／ops Admin 门禁仍 ↓，补偿为 Admin 代签与单钥装机（AOC-16）。远期启用双钥前必须重做主路径复核与迁移出口，不得无补偿开关互斥。

## 9. 导航信息架构

不增删一级／二级／Tab。文案与向导区分站点角色 vs 授权角色；全启用表走既有角色模板／复制流。**不触发**导航 IA 独立确认。

交互合同适用

本次沿用已登记路由：`/admin/accounts`、`/admin/roles`、`/admin/roles/new`、`/admin/roles/:roleId`、`/admin/agents`、`/admin/agents/:userId`、`/admin/agents/:userId/tokens/new`；没有未登记 path，不使用「新路由」前缀。列表、向导、详情和签发面均在本次范围内。以下合同六问为文档级逐项结论；真实前台浏览器及即时计时均未执行，不能据此声称页面验证通过。

## 交互合同

- 路由：/admin/accounts、/admin/roles、/admin/roles/new、/admin/roles/:roleId、/admin/agents、/admin/agents/:userId、/admin/agents/:userId/tokens/new
- 基准页：/admin/agents
- 一件事：从现有列表／详情入口确认站点身份或 Agent 授权范围，再完成本页的一次治理动作
- 状态：首访：页头和主工作区解释站点／授权用途并展示可用入口；空：对象或可选授权尚未创建，在面板说明原因及创建／返回入口；加载：当前数据区显示加载并禁用重复提交，已填草稿保留；错误：权限、混合能力、冲突或保存失败在面板说明原因与修正／重试路径，保留草稿和取消入口；0 条：筛选结果或可选项为零时解释筛选／权限原因并提供清空筛选或返回；成功：对象读取成功才显示已加载，写入仅在持久终态与运行确认后显示已保存或已签发；部分：独立区域一项加载失败时保留其余已加载内容并显示局部重试，禁止用局部可见冒充整笔写入成功
- 主动作：PageHeader 可见动作至多 3 个且至多一个 primary；列表创建、详情保存、Token 签发按各自 action group 至多一个 primary，危险确认面单独分组；不做 Admin 专用 MCP 领取、不在不可授权状态提供可提交主动作、不重复提交，取消返回保留或明确放弃草稿
- 决定信息：保存前可见站点角色、全部授权角色及数据／配置能力分类、目标 Agent、个人行限制和影响范围；全启用表／等价宽包标明全已启用表且须 Admin 发权；过渡期允许同 Agent 含问数与 `allow.ops` 并提示单钥风险；签发／吊销确认显示目标、到期与影响，截断可展开完整值并说明隐藏凭据原因，失败不交付凭据
- 术语：已登记术语沿用术语标准；本条新增站点角色／授权角色／Admin／Ops／Explorer／全启用表见本 Spec §11 Terminology Compliance；标识符与 URL 做翻译防御
- 台账：无新台账
- 状态维度：请求加载、筛选结果、草稿校验与持久终态分别表达，同一状态维度不得互相否定；对象已加载不代表草稿已保存，局部加载成功不代表变更成功，吊销仅在持久确认后显示完成

## 元素清单

- E1｜/admin/accounts｜首访｜账户列表／编辑面｜页头与主工作区说明控制台账户用途并可开始本页任务
- E2｜/admin/accounts｜空｜账户列表／编辑面｜控制台账户对象或候选尚未建立时说明原因，给出创建或返回入口
- E3｜/admin/accounts｜加载｜账户列表／编辑面｜控制台账户数据区加载可见，草稿保留且禁止重复提交
- E4｜/admin/accounts｜错误｜账户列表／编辑面｜控制台账户权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E5｜/admin/accounts｜0 条｜账户列表／编辑面｜控制台账户筛选或可选结果为零时显示原因，支持清空筛选或返回
- E6｜/admin/accounts｜成功｜账户列表／编辑面｜控制台账户读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E7｜/admin/accounts｜部分｜账户列表／编辑面｜控制台账户独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E8｜/admin/accounts｜主动作｜账户列表／编辑面｜新建账户为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E9｜/admin/accounts｜决定信息｜账户列表／编辑面｜站点 Admin／Ops、目标账户及高危边界；截断可展开，隐藏项说明原因
- E10｜/admin/roles｜首访｜授权角色列表／模板区｜页头与主工作区说明授权角色用途并可开始本页任务
- E11｜/admin/roles｜空｜授权角色列表／模板区｜授权角色对象或候选尚未建立时说明原因，给出创建或返回入口
- E12｜/admin/roles｜加载｜授权角色列表／模板区｜授权角色数据区加载可见，草稿保留且禁止重复提交
- E13｜/admin/roles｜错误｜授权角色列表／模板区｜授权角色权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E14｜/admin/roles｜0 条｜授权角色列表／模板区｜授权角色筛选或可选结果为零时显示原因，支持清空筛选或返回
- E15｜/admin/roles｜成功｜授权角色列表／模板区｜授权角色读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E16｜/admin/roles｜部分｜授权角色列表／模板区｜授权角色独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E17｜/admin/roles｜主动作｜授权角色列表／模板区｜新建或基于模板复制授权角色为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E18｜/admin/roles｜决定信息｜授权角色列表／模板区｜站点与授权二分、全启用表范围及模板来源；截断可展开，隐藏项说明原因
- E19｜/admin/roles/new｜首访｜授权角色向导／确认面｜页头与主工作区说明新建授权角色用途并可开始本页任务
- E20｜/admin/roles/new｜空｜授权角色向导／确认面｜新建授权角色对象或候选尚未建立时说明原因，给出创建或返回入口
- E21｜/admin/roles/new｜加载｜授权角色向导／确认面｜新建授权角色数据区加载可见，草稿保留且禁止重复提交
- E22｜/admin/roles/new｜错误｜授权角色向导／确认面｜新建授权角色权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E23｜/admin/roles/new｜0 条｜授权角色向导／确认面｜新建授权角色筛选或可选结果为零时显示原因，支持清空筛选或返回
- E24｜/admin/roles/new｜成功｜授权角色向导／确认面｜新建授权角色读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E25｜/admin/roles/new｜部分｜授权角色向导／确认面｜新建授权角色独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E26｜/admin/roles/new｜主动作｜授权角色向导／确认面｜保存新授权角色为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E27｜/admin/roles/new｜决定信息｜授权角色向导／确认面｜用途、完整 capability／ops 范围、全部受影响 Agent 及个人限制边界；截断可展开，隐藏项说明原因
- E28｜/admin/roles/:roleId｜首访｜授权角色表单／确认面｜页头与主工作区说明授权角色详情用途并可开始本页任务
- E29｜/admin/roles/:roleId｜空｜授权角色表单／确认面｜授权角色详情对象或候选尚未建立时说明原因，给出创建或返回入口
- E30｜/admin/roles/:roleId｜加载｜授权角色表单／确认面｜授权角色详情数据区加载可见，草稿保留且禁止重复提交
- E31｜/admin/roles/:roleId｜错误｜授权角色表单／确认面｜授权角色详情权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E32｜/admin/roles/:roleId｜0 条｜授权角色表单／确认面｜授权角色详情筛选或可选结果为零时显示原因，支持清空筛选或返回
- E33｜/admin/roles/:roleId｜成功｜授权角色表单／确认面｜授权角色详情读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E34｜/admin/roles/:roleId｜部分｜授权角色表单／确认面｜授权角色详情独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E35｜/admin/roles/:roleId｜主动作｜授权角色表单／确认面｜保存授权角色修改为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E36｜/admin/roles/:roleId｜决定信息｜授权角色表单／确认面｜完整授权、全部引用 Agent、变更影响与混合校验结果；截断可展开，隐藏项说明原因
- E37｜/admin/agents｜首访｜Agent 列表｜页头与主工作区说明Agent用途并可开始本页任务
- E38｜/admin/agents｜空｜Agent 列表｜Agent对象或候选尚未建立时说明原因，给出创建或返回入口
- E39｜/admin/agents｜加载｜Agent 列表｜Agent数据区加载可见，草稿保留且禁止重复提交
- E40｜/admin/agents｜错误｜Agent 列表｜Agent权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E41｜/admin/agents｜0 条｜Agent 列表｜Agent筛选或可选结果为零时显示原因，支持清空筛选或返回
- E42｜/admin/agents｜成功｜Agent 列表｜Agent读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E43｜/admin/agents｜部分｜Agent 列表｜Agent独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E44｜/admin/agents｜主动作｜Agent 列表｜新建 Agent为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E45｜/admin/agents｜决定信息｜Agent 列表｜目标 Agent、完整授权角色摘要及启停状态；截断可展开，隐藏项说明原因
- E46｜/admin/agents/:userId｜首访｜Agent 表单／危险确认面｜页头与主工作区说明Agent 详情用途并可开始本页任务
- E47｜/admin/agents/:userId｜空｜Agent 表单／危险确认面｜Agent 详情对象或候选尚未建立时说明原因，给出创建或返回入口
- E48｜/admin/agents/:userId｜加载｜Agent 表单／危险确认面｜Agent 详情数据区加载可见，草稿保留且禁止重复提交
- E49｜/admin/agents/:userId｜错误｜Agent 表单／危险确认面｜Agent 详情权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E50｜/admin/agents/:userId｜0 条｜Agent 表单／危险确认面｜Agent 详情筛选或可选结果为零时显示原因，支持清空筛选或返回
- E51｜/admin/agents/:userId｜成功｜Agent 表单／危险确认面｜Agent 详情读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E52｜/admin/agents/:userId｜部分｜Agent 表单／危险确认面｜Agent 详情独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E53｜/admin/agents/:userId｜主动作｜Agent 表单／危险确认面｜保存 Agent 绑定为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E54｜/admin/agents/:userId｜决定信息｜Agent 表单／危险确认面｜全部授权角色、数据／ops 分类、个人行限制及拆分影响；截断可展开，隐藏项说明原因
- E55｜/admin/agents/:userId/tokens/new｜首访｜签发表单／确认面｜页头与主工作区说明Agent Token用途并可开始本页任务
- E56｜/admin/agents/:userId/tokens/new｜空｜签发表单／确认面｜Agent Token对象或候选尚未建立时说明原因，给出创建或返回入口
- E57｜/admin/agents/:userId/tokens/new｜加载｜签发表单／确认面｜Agent Token数据区加载可见，草稿保留且禁止重复提交
- E58｜/admin/agents/:userId/tokens/new｜错误｜签发表单／确认面｜Agent Token权限／混合能力／冲突／保存失败可定位原因，可修正、重试或取消；取消不写入，草稿保留或明确确认放弃
- E59｜/admin/agents/:userId/tokens/new｜0 条｜签发表单／确认面｜Agent Token筛选或可选结果为零时显示原因，支持清空筛选或返回
- E60｜/admin/agents/:userId/tokens/new｜成功｜签发表单／确认面｜Agent Token读取与写入结果分开；保存／签发须持久终态及运行确认，展示后可复读核对
- E61｜/admin/agents/:userId/tokens/new｜部分｜签发表单／确认面｜Agent Token独立区域加载失败可局部重试，其他内容保留；不显示整笔写入成功
- E62｜/admin/agents/:userId/tokens/new｜主动作｜签发表单／确认面｜签发 Token为该组唯一 primary；页头动作预算符合规范；取消可达，无 Admin 专用 MCP 领取
- E63｜/admin/agents/:userId/tokens/new｜决定信息｜签发表单／确认面｜目标 Agent、有效能力、到期与 Admin 高危要求；凭据仅一次展示；截断可展开，隐藏项说明原因

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 10. Design System Compliance

### Referenced Specs
- `webui/docs/design-system/25-new-page-blueprint.md`
- `webui/docs/design-system/30-pr-compliance-template.md`

### What This Change Follows
- 复用账户／授权角色／Agent／Token 既有页及 `webui/src/components/ui/` 原语；PageHeader、AsyncRegion、Button、ConfirmDialog 按蓝图组合，不新造页面类型

### Exceptions (If Any)
- None

### Follow-up Needed
- 开发后执行 `npm run lint:design-system`、`npm run lint:terminology`、`npm run lint:ia-boundary`；Protected terms、专业英文、标识符、路径与 URL 对应节点使用 `translate="no"` 与 `notranslate`，并前台验证翻译防御。本轮文档术语检查已通过；设计系统／IA 实施检查与浏览器翻译防御验证待开发后执行。

## 11. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms:

| English | 中文 | 定义 | 禁止混用 |
|---|---|---|---|
| Site Role | 站点角色 | 实例成员档：Admin／Ops／Explorer | 裸称「角色」、授权角色、Tableau Site Role 能力细节 |
| Access Role | 授权角色 | Agent 权限包（`access.yaml` Role） | 站点角色、Admin（站点） |
| Admin | 所有者 | 站点角色：WebUI 全局治理；无专用 MCP Token | `lucy_admin`、全启用表 |
| Ops | 运维 | 站点角色：日常治理 | Infra、配置助手（那是 Agent 能力称呼） |
| Explorer | 探索者 | 站点角色：通常无 WebUI；默认数据面；可另获显式控制面且站点档不变 | Tableau Explorer、Consumer、配置助手（那是 Agent 能力称呼） |
| All Enabled Tables | 全启用表 | 授权角色模板：全部业务已启用表只读，不含平台用量；Platform Explorer／平台探索为旧称 | Admin、第四站点角色、站点 Explorer |
| Ask Agent / Config Assistant | 问数 Agent／配置助手 | 按有效授权的 Agent 能力称呼；后者含控制面写 | 站点角色、第四站点档 |
| Ops Config Assistant | Ops 配置助手（历史用语） | 带 allow.ops 的授权／Agent；并入「配置助手」称呼 | 与数据面授权角色混称、站点 Ops |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0–v1.3 | 2026-12-03 | 见 git／既有 Changelog 行；含 Explorer 主称与 Admin MCP 绑定方案 |
| v1.4 | 2026-12-03 | 站点角色 vs 授权角色；Admin WebUI-only；废止 admin_principal_id；Platform Explorer；数据面并集与 allow.ops 互斥；SC 收为 01–18。历史版本，现值见头部。 |
| v1.5 | 2026-12-03 | 闭合 v1.4 Codex 终审 B1–B5／N1–N3：能力元组并集、全入口互斥与存量问数补偿、交互合同及六问、唯一波次、当前实现画像、REQ-0161 依赖、拒绝审计与枚举失败关闭。S2；待开发授权；UAT NOT RUN。 |
| v1.6 | 2026-12-03 | 委托人确认：Platform Explorer／等价全启用表宽包与 `allow.ops` 并列 Admin 高危发权；人可兼站点 Ops＋问数＋配置助手（多 Agent），单 Agent 禁止 PE＋Ops 混绑。S2；待开发授权；UAT NOT RUN。 |
| v1.7 | 2026-12-03 | 委托人确认运维须 MCP 问数＋MCP 常用配置：正式交付双 MCP 连接（SC-19／AOC-16）；不放开单钥混权。历史版本。 |
| v1.8 | 2026-12-03 | 委托人确认：全系统暂维持单钥；运维单 Token 问数＋常用配置；双钥／互斥与 SC-19 改远期；保留 v1.6 宽包 Admin 发权。历史版本。 |
| v1.9 | 2026-12-03 | 委托人授权 SYNC-01／02：站点三档与 Agent 能力分轴；§4.3 改「默认无写权＋显式控制面」；§3.3／§3.4 统一首次写权含概念写入并复用 REQ-0161 §5.2 协议；增 SC-20／21。S2；**待复核**；待开发授权；UAT NOT RUN。 |
| v1.10 | 2026-12-03 | 委托人授权优化并定稿：统一跨工具族首次写权口径，补齐 SC-20／21 唯一波次出口与双向扩权／故障恢复验收；SYNC-01／02 文档复核通过。S2；终稿已确权；待开发授权；UAT NOT RUN。Batch 2／TB-D3：§3.4 明确为 REQ-0161 v0.5 §5.2.1 三组统一预期的等价摘要；完整判定、顺序及恢复不变量以该节为准。 |
| 授权 | 2026-12-04 | 委托人明示「授权开工 0170」＝**开发授权已获得**；阶段升 **S3｜实施中**。合同正文仍为 v1.10；见[授权记录](../reviews/2026-12-04-req0170-development-authorization.md)。UAT NOT RUN；≠ 可上线。 |
| 落地 | 2026-12-04 | 委托人「推进到 S4」：W-A／W-B／W-C 实现已落地，待验收；阶段 **S4**。UAT 仍 NOT RUN；≠ 功能合同收口；≠ 可上线。实施笔记见 suite `runs/2026-12-04-w{a,b,c}-implementation-note.md`。 |
