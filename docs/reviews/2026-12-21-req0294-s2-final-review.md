# REQ-0294 正式 Spec 套件 S2 独立终审报告

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `REQ-0294` 正式 Spec 套件（`v1.0-rc4` → `v1.0`） |
| 审阅目标 | 独立终审并评估推进至 `S2`（终稿已确权） |
| 审阅日期 | 2026-12-21 |
| 审阅范围 | Spec、Plan、Backlog 正文、UAT 套件（`suite.md`/`cases.md`/`fixtures.md`）、三台账与索引（`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`）、关键源码核对（`row-policy-preview.ts`、`agents.ts`、`acl.ts`、`authorization-write-liveness.ts`、`access-roles-agent-concurrent-edit.ts`） |
| 前序审阅 | [R1](2026-12-21-req0294-adversarial-review-r1.md) · [R2](2026-12-21-req0294-adversarial-review-r2.md) · [R3](2026-12-21-req0294-adversarial-review-r3.md) |
| 审阅结论 | **通过（READY FOR S2）**。独立终审新发现 **5 项问题**（1 阻断、1 高、3 中），全部已在 `v1.0` 中原地闭环；落盘清单逐条可答、四画像与架构对齐复核通过、交互评审 Q1–Q6 全部「通过」、全量机器门禁 0 报错 0 告警。准予推进至 **`S2`（终稿已确权）**。**终稿确权 ≠ 开发授权**，未获委托人明示 S3 开发授权前严禁修改运行代码。 |

---

## 1. 本轮独立终审发现与闭环

| 编号 | 级别 | 位置（`v1.0-rc4`） | 发现内容 | 闭环处置（`v1.0`） |
| --- | --- | --- | --- | --- |
| `S2-F01` | **阻断（形态＋内容）** | Spec `## 7. 受影响画像` | 违反 [`docs/governance/user-personas.md`](../governance/user-personas.md) §0.2/§3/§5.1 及落盘清单第 17 条：原小节自造了 4 个运行时身份/Agent 角色（`P1 现场运维/数据安全管理员`、`P2 平台管理员`、`P3 活跃 Agent`、`P4 停用 Agent`），缺少标准 4 画像（问数方/治理方/运维方/管理层）、缺少 `变更前体验`/`变更后体验`/`判定(↑/＝/↓)`/`依据`/`负向补偿路径` 必填列及事实源引用。 | 按 `user-personas.md` §5.1 标准 6 列模板重写 `## 受影响画像`，逐行完成 P1–P4 及子面判定并附可核对锚点。 |
| `S2-F02` | **HIGH（源码契约）** | Spec D2 & 核心流程伪代码 & Plan T2 | 核对 `webui/server/admin/agents.ts:1487-1501` 与 `webui/server/proxy/acl.ts:3856-3902`：`previewWrittenAgent` 调用 `previewAgentPermissionsForAdmin` 返回 `RoleResolutionResult`，失败时仅返回单字符串 `reason`（首错短路），并无 `failedTables` 数组；与 Spec D2/E16 要求的「多表不合规时全量列出 `failedTables: Array<{ tableKey, reason }>`」存在实现盲点。 | 在 Spec D2、伪代码及 Plan T2 中明确：`enabling === true` 时须对绑定角色覆盖的受影响 `scoped` 表逐表求值并按 `tableKey` 升序聚合 `failedTables`（角色级非表级解析失败以 `tableKey: "*"` 透出），消除 S3 实现歧义。 |
| `S2-F03` | **MEDIUM（治理解耦）** | Spec 闭口层级、Plan 开工前置、UAT `fixtures.md`/`suite.md` | 落盘清单第 23 条要求 Spec、配对 Plan 与 UAT `fixtures.md` 显式声明最低充分夹具档（`lean`｜`scale`｜`target-3m`｜`target-10k`）、复用策略并引用 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；原稿仅写“精简 Docker”。 | 三处统一补齐夹具档 `lean`、复用策略「复用已有卷＋小批量自建」及 `scale-baseline.md` §0 引用。 |
| `S2-F04` | **MEDIUM（一致性）** | UAT `cases.md` `RSDP-04`；三台账版本镜像；源码行号 | 1. `cases.md` `RSDP-04` 误写「检查 E1 横幅」，实际停用 Agent 跳过披露横幅在 Spec 元素清单中为 **E7**。<br>2. `docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md` 仍停留在 `v1.0-rc1`。<br>3. Spec F-A7/D1/D2 与 Plan T1/T2 中部分源码行号存在轻微漂移（`collectAffectedGrantTables` 实为 `502-547`、`computeCompleteImpact` 实为 `565-645`、`previewWrittenAgent` 实为 `1487-1501`、触发判断实为 `2860`）。 | 修正 `RSDP-04` 为 `E7`；全量同步三台账/索引至 `S2` / `v1.0` 并补链本报告；校正相关源码行号。 |
| `S2-F05` | **MEDIUM（交互评审）** | Spec `## 交互评审` | Q1–Q6 仍为「未评」。 | 结合交互合同与元素清单 E1–E18 完成 Q1–Q6 逐项评审并全部标记「通过」及依据。 |

---

## 2. 落盘清单与核心治理项逐条核对

| # | 审查项 | 结论 | 核对依据 | 意见 |
| --- | --- | --- | --- | --- |
| 1 | 落位与命名（清单 #1, #9） | **通过** | `docs/specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md` 与配对 `docs/plans/...-plan.md` | 日期与 slug 一致，无版本号入文件名，台账号仅写于元数据 |
| 2 | 头部元数据、阶段码与中文状态词（清单 #3, #19, #20） | **通过** | Spec/Plan 头部 `阶段: S2`、`状态: S2｜v1.0 终稿已确权...`；`docs/backlog/README.md` `S2｜` | 无禁用英文状态词，未越权写入「开发授权已获得」 |
| 3 | 闭口层级与作废句检查（清单 #11, #12） | **通过** | Spec `## 闭口层级`（层级：功能合同；上线关系：本条收口不表示可上线） | 出口仅含本条功能合同与局部故障注入，无已作废状态句 |
| 4 | 核心流程伪代码（清单 #2） | **通过** | Spec `## 核心流程（伪代码）` | 覆盖 Track A-1（防幽灵表＋源头分离＋三模式披露）、Track A-2（重启用逐表聚合 `failedTables`＋锁内复核）、Track B（双阶段独立预算＋协作中止＋票据滞后释放＋409 全路径映射） |
| 5 | 交互合同、元素清单与交互评审（清单 #13） | **通过** | Spec `## 交互合同`、`## 元素清单`（E1–E18）、`## 交互评审`（Q1–Q6 全通过） | 路由 `/admin/roles/:roleId`、`/admin/agents` 均为已登记路由，Plan 含 `## 浏览器验证`（`1920×1080`，覆盖 E1–E18，证据：未执行） |
| 6 | 导航 IA 边界（清单 #21） | **通过** | Spec `## 交互合同` 主动作 & `§2.2` Out of Scope | 不增删改一级/二级导航或页内分页 Tab，不新增写锁管理页，无需额外 IA 独立确认 |
| 7 | 受影响画像判定（4 画像，清单 #17） | **通过** | Spec `## 受影响画像`；`SC-01`–`SC-10`；`RSDP-01`–`RSDP-10`；`acl.ts` | `S2-F01` 已按 `user-personas.md` §5.1 重写闭合，详见 §3 五问回答 |
| 8 | 架构对齐与总纲版本复核（清单 #24） | **通过** | Spec/Plan 头部 `AUTH-02 · 治理面 §2`；核对 [`lucy-20261212-product-architecture-framework.md`](../roadmap/lucy-20261212-product-architecture-framework.md) §1 与 [`arch-decisions.md`](../governance/arch-decisions.md) | 权限与授权总纲 `v1.0（2026-12-12）`、治理面统一架构合同 `v1.1（2026-12-09）` 与本 Spec 要求一致；不改变 MCP 工具注册与运行态权限语义，未触发 `ADJ-001`–`ADJ-005` 冲突 |
| 9 | 最低充分夹具档与复用策略（清单 #23） | **通过** | Spec 闭口层级、Plan 开工前置、UAT `fixtures.md` §0 | `S2-F03` 已补齐 `lean` 档位、复用已有卷＋小批量自建策略及 `scale-baseline.md` §0 引用 |
| 10 | 术语规范与三台账勾连（清单 #5, #7, #14, #15） | **通过** | Spec §8 `Terminology Compliance`；`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md` | 全部镜像同步至 `S2` / `v1.0` 且机器门禁 0 报错 |
| 11 | 主路径可用性优先（清单 #16） | **通过** | Spec `SC-01`–`SC-06`（含 `RSDP-06` 纯 MCP 回归） | 同时覆盖「约束生效（活跃失败阻断、重启用阻断、停用运行态 `agent_disabled`）」与「合法用户仍可用（含停用 Agent 角色可预览保存、慢准备不被误报锁忙、合规重启用可放行）」 |

---

## 3. 受影响画像评审五问（`user-personas.md` §6.1）

1. **本次变更触及哪几个画像的哪几个子面？依据是什么？**
   - 直接正向触及 **P2·权限授权面**（`row-policy-preview.ts`、`row-policy-routes.ts`、`agents.ts`、`roles.ts`、`access-roles-agent-concurrent-edit.ts`、`rolesAgentAccessWrite.ts`、`apiClient.ts`）与 **P3·运行观察面**（`authorization-write-liveness.ts` 结构化 warn 日志、`504` vs 四类 `409`、脱敏 `PublicBusyHolder`、`LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS` 调优变量）。
   - 未触及 **P1·问数面**（`acl.ts` 停用拦截零修改，`SC-06`/`RSDP-06` 回归验证）、**P1·报告面**、**P2·语义口径面**、**P3·交付运维面**（不改锁文件与持久化格式）、**P4 管理层**。
2. **每个被触及画像变更前后的可观察行为分别是什么？**
   - **P2·权限授权面**：变更前大角色含停用 Agent 时预览报 `agent_disabled` 阻断 `confirmation`，慢准备误报 `409 ACCESS_WRITE_BUSY (holder: null)`，仅切 `enabled: true` 跳过行策略检查；变更后预览源头跳过停用 Agent 并展示 E7 披露横幅签发 `confirmation`，重启用执行锁外+锁内逐表复核并返回受阻表清单，超时与四类写锁忙分级展示且兜底非 JSON `504`、完整保留草稿。
   - **P3·运行观察面**：变更前 `409 (holder: null)` 误导排查“孤儿写锁”；变更后可通过 `504`/`409` `detail.reason`、脱敏 `holder.lockAgeMs` 与单行结构化 warn 日志精准归因，并可按环境变量调优准备预算。
3. **判定为 `↓` 的行：补偿路径是什么、在哪个部署实况下可达、挂哪条验收编号？**
   - 无 `↓` 行。停用 Agent 重新启用虽新增拦截门禁，但拦截对象仅为本身存在不合规行策略的配置，且给出逐表冲突清单，修正角色行策略后即可启用（`SC-05`、`RSDP-05`），属于纠偏而非合法主路径退化。
4. **是否触发 §4.4 的「最差口径」或「产品级复核」？结论是什么？**
   - P2（`P2·权限授权面 ↑／P2·语义口径面 ＝`）与 P3（`P3·运行观察面 ↑／P3·交付运维面 ＝`）均已按子面分别列明，无 `↓` 子面，未触发产品级负向复核。
5. **是否存在未列出但实际受影响的画像（画像集漏检）？**
   - 核对完毕，无漏检。

---

## 4. 终审结论与后续动作

- **S2 终稿确权结论**：`REQ-0294` 正式 Spec 套件（`v1.0`）阻断项已清零，文档形态、技术契约、安全红线、四画像与三台账镜像全部闭环，**正式推进至 `S2`（终稿已确权）**。
- **授权边界**：当前未获委托人 `S3` 开发授权，全仓库零运行代码修改；待委托人明示 `S3` 开发授权后，按配对 Plan Wave 1–3（T1–T6）实施并执行 `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（夹具档 `lean`）。
