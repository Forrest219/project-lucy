# lucy-v0.40｜S2／S3／S4 Spec 依赖关系综合评估

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 分支 | `lucy-v0.40` |
| 作者 | Cursor Agent（Auto） |
| 版本 | v1.1（按 [Codex 独立审阅](2026-12-03-s2-s3-s4-spec-dependency-codex-review.md) 退回意见修订） |
| 范围 | 本分支开发台阶段为 **S2／S3／S4** 的 Spec；**28 份 Spec 文件／27 个稳定 ID**（含 P1-75 交互合同附件 1 份，不计独立需求） |
| 目的 | 综合评估依赖关系，重点标出前后矛盾／冲突依赖 |
| 对照编排 | [0.40 架构优化总实施计划](../plans/lucy-20261203-v040-architecture-integration-plan.md) |
| 审阅出口 | [Codex 审阅](2026-12-03-s2-s3-s4-spec-dependency-codex-review.md)（结论曾为 **退回**；本文为吸收其 B1／H1／H2／N1／N2 后的修订稿） |
| 任务拆分 | [可并行 Taskboard＋门禁 v1.1 定稿](../plans/lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md) · [Taskboard Codex 审阅](2026-12-03-s2-s3-s4-dependency-taskboard-codex-review.md)（**可定稿**） |


> **编号映射（2026-12-03／TB-N1／N2，后注）：** 客户作者 Skill 草稿 `REQ-0172-customer-authoring-skills` → **REQ-0180**；作者扩展兼容 `REQ-0173-authoring-skills-extended-compatibility` → **REQ-0181**；完整配置助手 `REQ-0174-ops-full-config-assistant-mcp` → **REQ-0182**。正式池／主列车 `REQ-0172`＝宽角色、`REQ-0173`＝运行去重不变；总计划 `REQ-0174` 仍＝整实例恢复指代／待入池。本审阅正文保留当时撞号证据；下列路径已指到改号后文件，不构成对新编号的既往确权。
**口径：** 开发台＝Spec 头部「阶段」；需求池阶段列为同码镜像。本文件是**依赖分析**，不是终稿确权、不是开发授权、不是 UAT／功能合同收口、不是可上线主张。

**证据分层（Codex）：** 下文区分 **文档事实**（正文／验收已写明的相反或缺失）、**条件风险**（沿用旧检测器才会成立的推断）、**未验证实现**（未审运行检测器／未跑 UAT）。不以需求正文「已补 §5.2.1」类叙述替代 Spec 正文。

---

## 1. 范围清单（28 份 Spec／27 个稳定 ID）

### 1.1 S2（5）— 终稿或近终稿，多数待开发授权

| 稳定 ID | Spec | 要点 |
|---|---|---|
| REQ-0120 | `lucy-20261127-asset-list-zoom-ux-spec.md` | 资产列表 Zoom；非主列车协议前置；与 173 T04 同涉 `TableWhitelist`（实现交集，见 §4 N2） |
| REQ-0121 | `lucy-20261127-semantic-map-canvas-spec.md` | 语义地图；非主列车协议前置 |
| REQ-0159 | `lucy-20261202-admin-usage-enter-perf-spec.md` | 使用概况进入性能；被 0173 作回归对照 |
| REQ-0165 | `lucy-20261202-authorization-summary-ia-declutter-spec.md` | 授权摘要 **前端 IA**；与 0172 **服务端读模型**同功能面、不同文件层（见 §3.2） |
| REQ-0170 | `lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md` | 企业三档角色；开工可与 0161 并行，**验收**须挂 LCR／概念独立证据（见 §4 N1） |

### 1.2 S3（13 份文件／12 个主稳定 ID）— 实施中／已授权为主

| 稳定 ID | Spec | 要点 |
|---|---|---|
| REQ-0153 | `lucy-20261201-admin-audit-turns-first-page-spec.md` | 访问日志首屏 |
| REQ-0156 | `lucy-20261202-publish-content-scan-hotpath-spec.md` | 发布扫描热路径；173 沿用写前旁路 |
| REQ-0158 | `lucy-20261202-enabled-tables-enter-perf-spec.md` | 启用表进入性能 |
| REQ-0160 | `lucy-20261202-wiki-skill-enter-perf-spec.md` | Wiki／Skill 进入性能 |
| REQ-0161 | `lucy-20261202-lucy-config-control-plane-role-spec.md` | `lucy_config` Wave-1；主列车入口；LCR-07C 已含双向扩权验收 |
| REQ-0162 | `lucy-20261202-bulk-table-onboard-write-resilience-spec.md` | 大批量选表写韧性 |
| REQ-0171 | `lucy-20261202-control-data-plane-decoupling-spec.md` | 控制面／数据面隔离 |
| REQ-0172 | `lucy-20261202-wide-role-cartesian-elimination-spec.md` | 宽角色去笛卡尔（池内正式归属） |
| REQ-0173 | `lucy-20261202-runtime-work-deduplication-spec.md` | 运行路径去重（池内正式归属） |
| REQ-030-096 | `lucy-20261123-interactive-read-resilience-spec.md` | P1-75 握手／名册长尾（主 Spec） |
| REQ-030-096（附件） | `lucy-20261124-p175-degraded-read-ui-contract-spec.md` | 降级读取 UI 合同；**不另立功能编号／阶段**；计入 28 份文件 |
| REQ-030-098 | `lucy-20261123-default-business-context-adoption-spec.md` | 默认业务上下文 |
| REQ-030-100 | `lucy-20261123-long-followup-question-pack-spec.md` | 长追问题组；供 P1-78 消费 |

### 1.3 S4（10）— 实现落地／待验收

| 稳定 ID | Spec | 要点 |
|---|---|---|
| REQ-0143 | `lucy-20261201-authorization-write-liveness-spec.md` | 授权写不拖死；0171 继承／退场前置 |
| REQ-0146 | `lucy-20261201-webui-page-trend-spec.md` | 页面趋势基线 |
| REQ-0151 | `lucy-20261201-role-detail-overview-light-read-spec.md` | 角色详情轻读；与 0165 正交 |
| REQ-0154 | `lucy-20261201-access-map-enter-perf-spec.md` | 访问关系图进入性能 |
| REQ-0167 | `lucy-20261202-continuous-discovery-webui-switch-spec.md` | 持续感知开关 |
| REQ-030-082／083／084／090 | CAV 四条 | 探针／容量／关停／热重载排空；有复用与顺序合同，无互等整套先完成的环 |
| REQ-030-099 | `lucy-20261123-mcp-inquiry-performance-baseline-spec.md` | P1-78；消费 100 题组 |

**相关非 S2–S4 但影响依赖：** 概念控制面 Spec `lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md` 为 **X_DEF**；SYNC-02／D24／SC-23 增量挂 REQ-0170 W-B。

---

## 2. 依赖图（热簇）

```text
S4 止血／基线                 S3 架构主列车（已授权）              S2 产品合同（待授权）
─────────────────            ─────────────────────              ─────────────────
0143 授权写不拖死 ──────────► 0171 控制面／数据面隔离
                                │ 继承 0161 §5.2（W-A＝Wave-1）
0161 lucy_config ◄──────────────┤
  │ Wave-1 两工具               │
  │ LCR-07C 已要求              │
  │ 「概念写→Wave-1」不重复吊销   │
  │                             ├─► 0172 去笛卡尔／治理读（服务端）
  │                             │      │ B-2 发布证明
0156 扫描热路径 ────────────────┼──────┴─► 0173 运行路径去重
0158／0162／0159 ───────────────┘（173 回归／对照；缺证分项 BLOCKED）

0170 三档角色（S2）
  ├─ 开工：可不整套等待 0161
  └─ 验收：AOC-06／18 须同候选挂 LCR／概念独立结果
0165 授权摘要前端 IA ──同功能面／不同层──► 0172 服务端 authorization-summary.ts
```

总实施计划授权范围：**REQ-0161／0171／0172／0173**（0171 沿用既有授权）；**不含 REQ-0170**。任务级可按接口并行；「首次／扩权控制面写」谓词与 LCR-07C 必须与 0170／概念同源，否则主列车验收已自相矛盾。

实施顺序（总计划压缩；**不按整条 ID 死串**）：

1. 171 共享提交／激活接口先行；0161 种子／模板等非共享部分可并行；共享写路径串行合入。
2. 172 对接 171 索引／提交，完成并审查 B-2 后交付 173 T01。
3. 173 严格重验及独立 T02–T06 不必等待 171／172 整套；分进程 Ops 正式取证须 171 写转发＋0161 正式身份。
4. 171 T10：新保护故障注入／SC-04／回退证明通过后再撤旧保护。

---

## 3. 有矛盾／未闭合的依赖

### 3.1 【阻塞 B1】首次写／扩权凭据处理的直接合同冲突（已穿入 0161 验收）

#### 3.1.1 文档事实：悬空 §5.2.1 与 W-A 范围

| 文档 | 说法 |
|---|---|
| **REQ-0161** Spec v0.4 | §5.1→§5.2→§5.3，**无 §5.2.1**。§5.2「W-A」结合适用范围指向 **Wave-1 两工具**（非全工具表的独立枚举定义） |
| **REQ-0171** | 跨对象提交继承 0161 §5.2 的 **W-A** 与普通 Token 签发并发 |
| **REQ-0170** v1.10 SYNC-02 | 「首次控制面写」＝登记表全部有效 `write:true`（Wave-1 **＋** 概念写）；引用 **§5.2.1** |
| **概念 Spec** v0.7 D24／§4.1.1 | 同口径，同样引用 §5.2.1 |
| **REQ-0161 需求正文** | 曾称 v0.6／§5.2.1 已统一——**不能替代** Spec 正文缺失，属假闭合风险 |

**高（非阻塞单独项）：** 单纯悬空引用须闭合，但等级低于下方同请求相反判据。

#### 3.1.2 文档事实：同一操作两种相反预期（直接反例）

**场景：** Agent 已有有效**概念写**（首次授予时已完成 Token 转换）；所有者再为其新增 **Wave-1** 连接写。保留同一枚当前有效 Token，是否允许成交？

| 依据 | 对同一操作的要求 |
|---|---|
| 0161 §5.2／0171（按 W-A＝Wave-1） | 从「无 W-A」→「有 W-A」：转换前已签发 Token **必须持久吊销**，再显式签发 |
| 0170 §3.4／SC-21；概念 D24 | 已有控制面写权，新增 Wave-1＝**扩权**：Admin 复核，**原有效单钥继续合法，不重复整钥吊销** |
| **LCR-07C**（0161 套件必做）与 **AOC-18** | **明确要求**概念写→Wave-1 后原 Token 可预览、未新增整钥吊销 |

这不是「概念工具是否并进 Wave-1 出口」的边界问题，而是 **同一 Wave-1 获权操作**已有「必须吊销／保持原 Token」两套判据，且 **LCR-07C 已是 0161 本列车验收必做出口**——冲突已穿入主列车，不能只写成「未来 0170 的外部风险」。

#### 3.1.3 条件风险（非已复现漏洞）

若实现仍只按旧 Wave-1 W-A 检测器判「首次」，**仅授概念写、不授 Wave-1** 时，可能漏触发吊销转换。0170／概念正文**明确要求**阻止该绕过；故此项是 **沿用旧检测器时的条件风险**，不是「合同遗漏了禁止绕过」。本报告不以未跑运行检测器／UAT 主张已复现越权。

#### 3.1.4 闭合要求（文档；不代授权）

在 **0161 Spec 正文**补协议复用边界（可采用 §5.2.1），区分两个维度：

1. Wave-1 **工具交付范围**（两项连接写 AC）；
2. **通用控制面写权转换谓词**（何时首次吊销、何时扩权复核）。

写清通用规则何时替代旧 W-A 判定；0171 事务校验与验收引用同一规则。对齐 P161、LCR-07A／07B／07C、0170 SC-21、AOC-18、概念 SC-23。至少冻结：

1. 无写权／仅概念只读 → 任一有效写权：旧 Token 持久吊销后授予并重签。
2. 概念写→Wave-1、Wave-1→概念写：已有有效写权 → 所有者复核扩权，**不**重复整钥吊销。
3. 失权重授、共享 Role 多 Agent、两种签发并发、部分失败／重启：统一判定；未确认写权与受影响概念调用同一恢复围栏。

**不**据此停止所有非共享任务或撤销四条既有开发授权；**不**把概念业务 AC 并入 0161 两工具出口。

---

### 3.2 【原误判已撤回】REQ-0165 ↔ REQ-0172：同功能面，非同文件抢改

| 条目 | 合同层 | 文件归属 |
|---|---|---|
| **0165** | 前端 IA／渐进披露；**不改** API／服务端闭口契约 | `AuthorizationSummary*` 等前端投影 |
| **0172** CR-03／05 | 服务端去笛卡尔读模型、Map、去双编译；输出与授权语义等价 | `authorization-summary.ts` 等服务端 |

**文档事实：** 0165 已钉死前端消费既有字段、不改服务端契约；IA-only 边界**已存在**，无需再造「禁止改 0172 数据结构」条款。

**修订后建议：** 可按各自授权与文件归属**并行**；同候选回归对照字段／排序／计数／部分态／工具级能力与行边界金样本。若后续实质改 API 或前后端契约，再登记新增依赖。**撤回「0165 必须排在 0172 读模型之后」的硬前置。**

---

### 3.3 【高 H2】稳定 ID 撞号（已确认路径）

| ID | 池内／主列车正式归属 | 冲突使用（可核验路径） | 裁定 |
|---|---|---|---|
| **REQ-0172** | 宽角色去笛卡尔（`docs/backlog/README.md`；`lucy-20261202-wide-role-cartesian-elimination-spec.md`） | `docs/backlog/entries/REQ-0180-customer-authoring-skills.md`；`docs/specs/lucy-20261203-customer-authoring-skills-spec.md` | **已确认撞号，高。** 作者包为另一 S1 合同，不得冒充 S3 宽角色镜像 |
| **REQ-0173** | 运行路径去重（池；`lucy-20261202-runtime-work-deduplication-spec.md`） | `docs/backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md`；作者包 Spec 内引用 | **已确认撞号，高** |
| **REQ-0174** | 总计划称「整实例恢复」 | `docs/backlog/entries/REQ-0182-ops-full-config-assistant-mcp.md`（完整配置助手）；活跃／归档池均未检出 0174 行 | **跨文档指代冲突已确认；池级双重分配未确认**——须核定恢复项真实登记后再改计划引用或分配 |

**建议：** 保护已入池 S3 的 0172／0173；核定空闲稳定 ID 后同步草稿需求正文／Spec／Plan／UAT／索引全部引用。草稿改号**不**反向阻塞主列车非共享任务。本分析不实施改号。

---

## 4. 自洽／无环的依赖（对照）

| 关系 | 结论 |
|---|---|
| **0171 → 0143** | 明示：新保护验收前不得撤旧保护。单向继承，无环 |
| **0172 ↔ 0173** | 权限序列化归 172；问数护栏／目录共享归 173；快路径硬依赖 **172 B-2**。任务级无环；172 无「须先等 173 整套」反向前置 |
| **0173 → 0156／0158／0162／0159** | 沿用或回归；缺证据记分项 BLOCKED，不反向阻塞他条推进；**不能**据此宣称 173 整套通过（SC-01–08 仍须齐全） |
| **0170 ↔ 0161／概念（N1）** | 0170 **不吞** LCR／Wave-1 独立 AC；0161 不依赖 0170 整套。开工可并行；**AOC-06／18 关闭必须有同候选独立证据指针**——不得用「软依赖」跳过 LCR／SC-23，也不得反向要求 0161 整套等待 0170 |
| **单钥 vs 双钥** | 0170 v1.8+ 互斥硬门禁改远期；与过渡期单钥一致。凭据转换仍受 §3.1 B1 约束 |
| **P1-78（S4）↔ P1-79（S3）** | 099 消费 100 题组；缺题组／digest 不符 → 对应场景 BLOCKED。单向 |
| **CAV（082／083／084／090）** | 有探针／drain／重载复用与顺序合同；未见「必须互等整套先完成」的环 |
| **0120／0121（N2）** | 非主列车协议前置。0120 与 173 T04 同涉 `TableWhitelist`：若授权 0120，登记文件负责人与串行合入点即可；**不是**新的安全冲突或整条强制后排 |

---

## 5. 按簇一句话

1. **架构主列车（0161／0171／0172／0173）：** 任务级无环；按接口并行／串行。**但** 0161 验收 LCR-07C 与 §5.2 W-A 吊销规则对「概念写→Wave-1」**直接相反** → 主列车文档／验收未自洽，须先闭 B1。
2. **角色／Ops（0170＋概念 X_DEF）：** 与 0161 共用写权谓词；悬空 §5.2.1；验收硬挂 LCR／概念证据。待独立开发授权。
3. **治理摘要（0165 vs 0172）：** 前端 IA vs 服务端读模型，**可并行**；同候选金样本回归即可。
4. **性能／韧性尾项：** 多数正交或单向消费 P1-78；CAV 有复用无互等环。
5. **编号：** 0172／0173 WIP 撞号为高；0174 为计划指代 vs 草稿主题冲突。

---

## 6. 建议闭合顺序（吸收 Codex §4；不含开发授权主张）

1. **先闭 B1（文档基线）。** 核对 0161 Spec 真实版本与缺失 §5.2.1；统一谓词、替代时点、双向扩权、恢复围栏与 LCR-07C／AOC-18／SC-21／SC-23。协议修订按各条既有治理授权办理。
2. **并行清号与维持本分析准确。** 保护池内 0172／0173；核定 0174；草稿改号不挡主列车非共享任务。
3. **实施依任务接口接续**（总计划 51–56），不按整条 ID 死串：171 共享接口 → 0161／172 消费；B-2 审查后交 173 T01；173 独立路径可提前；Ops 分进程取证待 171 写转发＋0161 正式身份。
4. **0165** 依各自授权与稳定 API 组织前端任务；**无**「必须后于 0172」硬前置。0170／概念转换待独立开发授权后验收挂独立跑次。
5. **最后** 171 T10 切源／故障注入／完整 SC-04／回退后撤旧保护；各套件独立判定。

---

## 7. 主要证据路径

- Spec：`docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md`（§5.2；无 §5.2.1）
- UAT：`docs/qa/uat/suites/lucy-config-control-plane-role/suite.md`（**LCR-07C**）
- Spec：`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md`（§3.3／§3.4；SC-21）
- UAT：`docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md`（**AOC-06／18**）
- Spec：`docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md`（D24／SC-23）
- Spec：`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md`（与 0143／0161）
- Spec／Plan：`lucy-20261202-wide-role-cartesian-elimination-*`；`lucy-20261202-runtime-work-deduplication-*`（B-2）
- Spec／Plan：`lucy-20261202-authorization-summary-ia-declutter-*`（前端 IA-only）
- Plan：`docs/plans/lucy-20261203-v040-architecture-integration-plan.md`
- 池：`docs/backlog/README.md`（0172／0173）
- 撞号草稿：`docs/backlog/entries/REQ-0180-customer-authoring-skills.md`；`REQ-0181-authoring-skills-extended-compatibility.md`；`REQ-0182-ops-full-config-assistant-mcp.md`
- 审阅：`docs/reviews/2026-12-03-s2-s3-s4-spec-dependency-codex-review.md`

---

## 8. 总判（v1.1）

**任务级：主架构列车无必然环依赖；172 B-2→173 单向；0143 退场顺序清楚；总计划不含 0170 授权。**

**阻塞未闭：B1——「概念写→Wave-1」在 0161／0171（须吊销）与 0170／LCR-07C／AOC-18（不重复吊销）上要求相反，且已进入 0161 必做验收。** 悬空 §5.2.1 与需求正文假闭合为高优先级文档债，从属于 B1 闭合。

**已撤回：** 0165 必须后排／同文件抢改。  
**已升格：** 0172／0173 草稿撞号为高，并给出路径；0174 为跨文档指代冲突。  
**已补：** 0170 验收证据硬依赖；0120／`TableWhitelist` 实现交集；28 份／27 ID 计数单位。
