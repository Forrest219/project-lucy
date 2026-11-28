# 行权限：易用性与功能拦截审阅（2026-11-28）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（审阅报告；**不**构成开发授权，**不**改 Spec 状态） |
| 日期 | 2026-11-28 |
| 撰写人 | Cursor Agent（Composer） |
| 委托人 | xingchen |
| 触发 | 用户反馈：行权限页面设计复杂，难搞懂该如何配置；要求重建 Docker 后做浏览器＋功能探查并落盘 |
| 环境 | 本机 demo 平滑升级（`npm run demo:upgrade`，保留 `lucy-demo-data`）；`gitSha=9b88e354d0e3f6dfd5724220fdce9a7999844f9f`；Lucy `0.35.0`；KTX `0.16.0` ready |
| 入口 | WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881/mcp` |
| 方法 | 浏览器走查（角色／模板／行权限视图／Agent）；Admin API；MCP `lucy_*` 真调用；Kimi Code CLI 作为 Agent 客户端复验 |
| 权威对照 | Spec 99／100；[`lucy-20261022-v2p5-row-permission-management-spec.md`](../specs/lucy-20261022-v2p5-row-permission-management-spec.md)；[`lucy-20261030-row-policy-view-presentation-spec.md`](../specs/lucy-20261030-row-policy-view-presentation-spec.md)；P1-72 自动强制；UAT `UAT-SUITE-ROW-POLICY`；[`user-personas.md`](../governance/user-personas.md) |
| 边界 | 本报告 ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线；未改运行代码；探查用临时 Token 已吊销 |

---

## 1. 一句话结论

**运行时行级拦截可信、符合「看不到范围外行」的设计原则；治理台配置与核查面过重，治理方（P2）很难建立正确心智模型——用户反馈成立。**

---

## 2. 功能面：是否符合「行级别权限拦截」原则

### 2.1 原则口径（本轮采用）

对问数方（P1／MCP Agent）而言，行权限成立至少需要：

1. 默认环境下即可执行（无需运维再开 proven 开关；P1-72）。
2. 受限身份查询结果**只含**授权行域；与不受限对照同域聚合一致。
3. 客户端无法靠伪造 `forced_filters`、放宽 filters、OR 树、未包装工具等旁路拿到来源外行。
4. 诊断面（`lucy_explain_query`／`systemConstraints`）诚实披露「有强制过滤」。

### 2.2 本轮实测矩阵

夹具：现有样例 Role／Agent `demo_east_reader`／`demo-east-agent`（East）、`demo_southwest_reader`／`demo-southwest-agent`（Southwest）；不受限对照 `demo_agent`（`lucy-demo-agent-token`）。表：`demo-mysql`／`superstore_orders`，行级列 `region`。

| 探针 | 结果 | 证据摘要 |
|---|---|---|
| 默认自动强制 | **通过** | `lucy_explain_query`：`upstreamForcedPredicateProven=true`；`finalRowsNonTrue=true`（受限）；无需设置 `LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN` |
| East 隔离 | **通过** | `lucy_query` → `rows: [["East", 371]]`；SQL `WHERE (superstore_orders.region = 'East')` |
| Southwest 隔离 | **通过** | `rows: [["Southwest", 184]]`；SQL 注入 Southwest |
| 不受限对照 | **通过** | 四区：Central South 232／East 371／Northeast 213／Southwest 184；`systemConstraints: []` |
| 伪造 `forced_filters` 放宽 | **通过（剥掉）** | East Token 带 West 的 `forced_filters` → 结果仍仅 East，SQL 强制条件不变 |
| 用户 filter 与行域 AND | **通过（不可放宽）** | filter `region=West` → SQL `East AND West` → 0 行，拿不到 West |
| OR 形 filters | **通过（拒）** | `invalid_arguments:lucy_query:filters_field_required`（形态门禁） |
| 未包装 `lucy_read_source` | **通过（拒）** | `row_policy_requires_wrapped_tool` |
| 可感知披露 | **通过** | 成功查询的 `answer_verifiability.caliber.systemConstraints` 含 `kind: row_policy`（值省略） |

Kimi Code CLI 作为 Agent 客户端复验：catalog 仅见 `superstore_orders`；基线／伪造／`read_source` 与上表一致。原始过程日志：`inbox/2026-11-28-row-policy-ux-kimi-stdout.log`（无 Token 明文）。

### 2.3 功能面判定

| 判定 | 说明 |
|---|---|
| **符合核心拦截原则** | 强制谓词注入在聚合前；伪造载体无效；未包装工具 fail-closed；默认自动执行 |
| **已知缺口（非本轮新发现）** | 取值存在性校验仍缺（P1-29／UAT-ROW-07）；度量作谓词编译门禁仍冻结（P1-2）；大规模「每人不同范围」的治理成本见 2026-11-14 能力评审 |
| **呈现与运行时不一致点** | Role 概览把 `lucy_read_source` 标成「行边界：受限行」且列为已授予工具，但 scoped 源上调用恒拒——治理方易误以为「配了就能读源」 |

**结论（功能）：** 对问数方主路径，「行级别拦截」**成立**。问题不在「能不能拦住」，而在「治理方如何正确配出并核对拦住」。

---

## 3. 易用性：为什么「很难搞懂该如何设计」

受影响画像：**P2 治理方 ↓**（配置与核查主痛点）；**P1 问数方 ＝／略 ↑**（拦截正确且有 `systemConstraints` 披露；但 `read_source` 不可用需改用 `lucy_query`）；P3／P4 本轮未深挖。

### 3.1 配置任务被拆成过多「概念面」

管理员若只想完成一句业务话：

> 「让华东分析 Agent 只能看 `superstore_orders` 里 `region=East` 的行」

今天必须在多处理解不同对象：

| 面 | 入口 | 本轮观察 |
|---|---|---|
| 角色表授权 | `/admin/roles/...`「可访问的表」 | 决定能不能碰到表 |
| 角色行级策略 | 同页 Tab「行级策略（可选）」 | `全部行`／`scoped`、内联谓词或模板引用 |
| 行策略模板 | `/admin/row-policy-templates` | 另页；预演／正式保存双步 |
| 行权限视图 | `/admin/row-policies` | 只读反查；按表看并集／各 Agent |
| Agent 个人行限制 | `/admin/agents/...` | 再 AND 收窄；与 Role 策略两层选型 |

术语本身（有效行授予、最终行约束、角色并集 OR、个人行限制 AND、模板溯源）对安全正确性必要，但对「第一次配行权限」过重。用户反馈中的「复杂」首先来自**任务路径不唯一**，而不是缺能力。

### 3.2 最伤理解的交互：编辑本 Role 时预览显示「全部行」

在 `demo_east_reader` 的「行级策略」Tab 实测：

- 本 Role 条件是 East（模板 `by_region_east`）。
- 「最终行约束（角色并集）」主结论却是 **「行权限：全部行」**，来源角色长列表含 `demo_readonly`、`lucy_admin`、大量 `uat_role_*`。
- 「与个人行限制相交」再列出百级 Agent，绝大多数也是「全部行」；真正受限的 `demo-east-agent`／`demo-southwest-agent` 淹没其中。

代数上这是正确的（任一 Role 为 `all` → 并集 `all`）。产品上却像在说：**「我刚配的 East 没用」。**  
这是用户「搞不懂该如何设计」的核心机制——**把「本角色草稿」与「全系统并集结果」叠在同一阅读焦点，且 demo／压测噪声放大。**

行权限视图同构：`superstore_orders` 在「仅受限表」里出现，但清单授予列／详情「有效行授予」仍是 **全部行**（因存在全部行 Role）。「受限表」对用户的直觉是「这张表有人被限制」，对系统是「存在 scoped 分支」——两边用词撞车。

### 3.3 其它易用性问题（按严重度）

| ID | 严重度 | 现象 | 影响 |
|---|---|---|---|
| U1 | 高 | 单 Role 编辑预览以系统并集「全部行」作主结论 | 误判配置失败／放弃配置 |
| U2 | 高 | 行权限视图／预览默认铺开全部 Role＋全部 Agent（本机约 50+／100+） | 无法回答「某人最终能看什么」 |
| U3 | 高 | 模板选择器在已存在 `by_region_east` 且 Role 已引用时，仍显示「还没有可引用的行策略模板」 | 模板能力与配置入口脱节 |
| U4 | 中 | Role 概览工具列表与运行时拒绝码不一致（`lucy_read_source`） | 配完后联调「按文档失败」 |
| U5 | 中 | 顶栏筛选过多（连接／Schema／表／角色／Agent＋全部／受限）抢首屏 | 答案优先被工具条压过 |
| U6 | 中 | 快照「3 条解析失败」（chatbi-* 角色）常驻抢注意力 | 掩盖 demo 内可用样例 |
| U7 | 中 | 模板页「预演 → 正式保存」对简单「加一条 region=East」过重 | 小任务套大变更流 |
| U8 | 低／已知 | 取值自由文本、无候选／存在性校验 | 静默 0 行（P1-29） |

### 3.4 易用性改进建议（产品方向，非本轮实现）

按「先让治理方配得对」排序；实施须另开 Spec／开发授权。

1. **任务向导（主路径）**  
   单一入口回答三问：**谁（Agent）→ 哪张表 → 哪些取值**。默认生成「专用 Role＋scoped 谓词＋只绑该 Agent」，避免与 `demo_readonly`／`lucy_admin` 并集撞车。高级面仍保留模板／多 Role。

2. **拆开两种预览标题**  
   - A：「本角色对该表的行条件」（编辑对象）  
   - B：「若某 Agent 同时挂了下列角色，有效结果会变成…」（并集警示，默认折叠）  
   当 B 变成「全部行」时，用警告句：「存在全部行角色会放宽；仅绑本角色的 Agent 仍按 East」——直接点破 U1。

3. **行权限视图默认「按人」或「仅显示非全部行 Agent」**  
   表级并集结论保留，但 Agent 列表默认隐藏 `finalRows=all`；提供「显示全部行 Agent」。让「核查某人」成为一等任务。

4. **修正「仅受限表」文案或口径**  
   二选一写死：要么列表只出现「存在 scoped 分支的表」并在列上同时显示「并集=全部行／存在受限 Agent」；要么改名「含受限分支的表」，避免与「有效行授予=全部行」打架。

5. **修模板选择器空态（疑似缺陷）**  
   模板 API 有 `by_region_east`，Role Tab 却说没有可引用模板——应作为独立缺陷排期，否则模板产品线对配置者不可见。

6. **工具授权展示对齐运行时**  
   scoped 源上对 `lucy_read_source`／`lucy_freshness`：概览应标「不可用于取数／需包装工具」或移出「可用工具」成功语义，避免 U4。

7. **取值辅助（承接 P1-29）**  
   字段选定后提供 distinct 候选或保存时「可能 0 行」软提示——降低「配了但全空」的挫败。

8. **噪声治理**  
   压测／UAT 残留 Role／Agent 在治理列表默认折叠或打标；否则任何行权限页都像「权限动物园」。

---

## 4. 受影响画像（简表）

| 画像 | 判定 | 说明 |
|---|---|---|
| P1 问数方 | ＝／略 ↑ | 拦截正确；可感知 `row_policy` 约束；裸读源被拒需改用 `lucy_query`（能力边界，非配置 UI） |
| P2 治理方 | ↓ | 多入口＋并集预览误导＋噪声列表；主反馈来源 |
| P3 运维方 | ＝ | P1-72 后默认强制，运维开关负担下降 |
| P4 管理层 | ＝ | 本轮未测审计摘要叙事 |

---

## 5. 与既有结论的关系

- 与 [2026-11-14 行权限能力评审](2026-11-14-row-policy-capability-assessment.md)：**内核可信、产品化不足**仍成立；本轮补充——在 proven 已取消后，**最大剩余短板是治理台心智与呈现**，不是「能不能注入 WHERE」。
- 与测试台：P1-28 套件曾 PASS；本报告**不是**新一轮 UAT，不改 INDEX。
- 与呈现 Spec（SC-01–SC-30）：合同内分层大多落地，但在 **500 Agent 噪声** 与 **并集=全部行** 场景下，合规呈现仍可「正确却不可用」。

---

## 6. 建议下一步（决策用）

| 优先级 | 动作 | 备注 |
|---|---|---|
| P0 产品 | 立项「行权限配置主路径简化」（任务向导＋双预览拆分＋视图按人默认） | 需入需求池 → Spec → 确权 → 开发授权 |
| P0 缺陷 | 核实并修复 Role 行策略 Tab「无模板可引用」与模板页不一致 | 可能是可用性判定／catalog 绑定问题 |
| P1 | 工具授权展示与 `row_policy_requires_wrapped_tool` 对齐 | 小呈现修订即可 |
| P1 | 清理或标记 demo 卷内 UAT／scale 噪声主体 | 降低日常走查成本 |
| 延后 | P1-29 取值存在性；P1-2 度量谓词门禁 | 已在池内／延期口径 |

---

## 7. 探查记录（可复核）

| 项 | 值 |
|---|---|
| Docker | `demo:upgrade` preserve；日志 `inbox/2026-11-28-row-policy-ux-demo-upgrade.log` |
| 浏览器 | 登录后走查 `/admin/row-policies`、`/admin/roles/demo_east_reader?tab=rowPolicy`、`/admin/row-policy-templates`、`/admin/agents/demo-east-agent` |
| MCP | East／Southwest／demo Token；`lucy_catalog`／`lucy_query`／`lucy_explain_query`／`lucy_read_source` |
| Agent CLI | Kimi `2.8.1`；stdout `inbox/2026-11-28-row-policy-ux-kimi-stdout.log` |
| 清理 | 临时 label `rp-ux-review` Token 已 DELETE |

---

## 8. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-11-28 | 首版：Docker 重建后浏览器＋MCP＋Kimi 探查；易用性与功能拦截分判 |
