# 概念注册表接入 Lucy Ops 控制面 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能设计基线 / **v0.7** |
| 日期 / 目标版本 | 2026-11-09（v0.7 文档定稿 2026-12-03）／原产品线 `0.30.0`；合同增补随当前分支 |
| 台账号 | 无 |
| 阶段 | S5.superseded |
| 状态 | **S5.superseded｜v0.7**；历史条目阶段保留。SYNC-02 增补终稿已确权（2026-12-03，委托人授权优化并定稿；Codex 完成文档复核），实施与验收归 REQ-0170 W-B，待开发授权；SC-23 无运行证据。v0.5 历史 SC-01–SC-22 自动化证据及实现 CR 结论保留，不表示新增 SC-23 已通过。UAT：历史结果与新增待验范围分列见测试台。**本条不表示可上线／发布取证**（P1-11／REQ-030-032） |
| 授权边界 | **历史 v0.5 的 R4 已授予（2026-11-09）**，仅覆盖已完成的 Plan S1–S7。本次 D24／SC-23 增补仅文档定稿，按 REQ-0170 W-B 另获开发授权后实施；不含 WebUI 概念页及问数热路径注入 |
| 验收 | 见 §7 SC-01–SC-22 及 **SC-23（SYNC-02）**；本条总出口＝Ops 控制面可完成概念 scan／人审写／只读盘点，且不改变业务问数热路径；首次概念写权须旧 Token 转换 |
| 需求来源 | [REQ-030-032](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md)；委托人 2026-11-09：运维＝配置治理；正式立项并进 Lucy Ops；本版 Ops 检查完毕、下版再评估 WebUI |
| 清单条目 | **P1-11**（跟进 [P1-10／REQ-030-031](lucy-20261108-concept-registry-ontology-lite-spec.md)） |
| 实施主体 | Lucy：复用 `scripts/concepts/**` 纯计算核心＋Proxy／ops 控制面编排；**不改 KTX 源码** |
| 相关 Spec | [概念注册表一期](lucy-20261108-concept-registry-ontology-lite-spec.md)；[运维控制面 L25-16](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md) |
| 评审记录 | [Codex 对抗](../reviews/2026-11-09-concept-registry-lucy-ops-control-plane-codex-review.md)（过程对抗；**不构成终稿确权**）；[实现 CR](../reviews/2026-11-13-p1-11-concept-registry-ops-code-review.md)（W1；**不表示可上线**） · [2026-12-03 文档定稿](../reviews/2026-12-03-permission-and-mcp-grant-final-review.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：运维人员经 **Lucy Ops MCP（`lucy_ops_*`）** 完成概念注册表的扫描与人审写（定权威／reject／summary），鉴权与审计走控制面；客户长期交付**不再依赖**独立 CLI。
- 本条出口：§7 SC-01–SC-23；历史 v0.5 为 SC-01–SC-22，v0.7 待开发增补为 SC-23。保留历史证据，不将历史收口套用于新增合同。
- 不在本条出口：业务问数 MCP 注入 canonical；自动改 `lucy_query`／选表／口径绑定；**本版 WebUI「概念权威」页**（下版，D2b）；W-B 语义发布；把概念工具塞进 `lucy_ops_reader` 问数 Role。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- Concept Ops Tools：中文主称「概念运维工具」。`lucy_ops_concept_*` 控制面工具族，用于概念注册表治理，不是业务问数工具。
- （复用 P1-10）Concept／Concept Registry／Binding／Canonical Binding／Conflict——术语标准 §4.16。

Forbidden terms:

- 把本条写成「业务问答增强」或「问数运维」。
- 把 `lucy_ops_reader`（运维问数角色）与本条控制面写权限混称。
- 把机器 `confidence` 写成「权威」。

## 交互合同豁免

- 原因：本条交付面为 Lucy Ops MCP 控制面工具，不改变用户可见 WebUI 表面
- 不改变：无新路由、无导航、无浏览器人审页、无人审浏览器 API

## 1. 背景与判断

### 1.1 问题

P1-10 一期 CLI 已可试点，但独立 CLI 对客户运维过重；运维主线是**配置治理**。Lucy Ops 已是可编程配置通道，概念权威应同族。

### 1.2 产品裁定

| 编号 | 决策 | 说明 |
|---|---|---|
| D1 | **主交付面＝Lucy Ops MCP**；CLI＝共享库＋急救 | — |
| D2 | **路径 A**：Ops 可作首发可编程面（无 WebUI） | 豁免 L25-16「必先 WebUI」字面 |
| D2b | 本版 Ops 检查完毕；**下版**再评估 WebUI | 友好折衷；WebUI 非本条出口 |
| D3 | 用户模型＝配置运维 ≠ 问数 | **默认**禁止把概念工具并进 `lucy_ops_reader`／纯问数 Role；过渡期单钥下，同一 Agent 可另绑显式概念 grant（见 REQ-0170），但问数模板本身仍不得默带概念写 |
| D4 | **写工具一律 preview→commit**（O1＝A） | 对齐 L25-16 §4.1；无直写旁路 |
| D5 | scan 只产 candidate；人审升权威 | 继承 P1-10 |
| D6 | 不改问数热路径；不自动注入 canonical | — |
| D7 | **单一纯计算核心**；服务适配禁止另写匹配／合并／权威规则 | — |
| D8 | 不依赖 W-B | — |
| D9 | R4 前置：效果门通过或委托人书面跳过（O2） | **O2＝B（2026-11-09）** 书面跳过效果门以获 R4。**2026-11-13 委托人结案**：本分支不做 P1-10 CLI／WebUI／效果门跟进；概念产品交付**只走本条 Ops MCP** |
| D10 | 日后 WebUI 行为须等价本控制面 | — |
| D11 | **项目根**仅来自 Proxy 可信 `projectRoot`；请求**禁止**携带／覆盖 project／content 根 | 闭合 F-03 |
| D12 | **内容根**按 P1-10 D13，相对路径相对 `projectRoot`；解析失败／不可读 → 失败关闭（**不得**用 `paths.ts` 软回落冒充成功） | 闭合 F-03 |
| D13 | 写类复用现行 Ops **计划行／digest／claim／幂等／审计生命周期**；preview **可**持久化控制面计划，**不得**写 `concepts/`／semantic／wiki 业务文件 | 闭合 F-01／F-06／F-07 |
| D14 | scan 提交＝**单一 ops 组**含本批全部 concept 目标；`batch_all_or_nothing`；禁止按文件拆成可部分成功的多组 | 闭合 F-02／R2 |
| D15 | 只读工具（list／show／summary）**不**走 preview/commit 计划；不要求幂等键；**不**创建 `concepts/` | 闭合 F-04 |
| D16 | commit **执行持久化计划载荷**（不重算拟写结果）；请求参数与计划规范化比较；成功重放：**先查幂等记录，再对未执行目标做基线比较** | 闭合 F-01／R2 |
| D17 | 写路径顺序固定为现行 `runOpsCommit`：claim（pending）→ 效果阶段 → verify → 审计终结；适配器须提供 execute／rollback／verify | 闭合 F-07／R2 |
| D18 | 共享 store **补齐 P1-10 D20**：`conceptsDir` 与目标文件 `realpath` 围栏；symlink 拒绝；CLI 与服务共用 | 闭合 F-R2-02 |
| D19 | 业务结果与 MCP：`envelope.ok` 表示协议受理；业务成败看 `operation_state`／`per_target`；**不确定效果**走恢复态，不得伪造成「无效果失败」 | 闭合 F-R2-01 |
| D20 | 幂等成功重放：须先绑定持久计划并核验 actor／digest／请求一致性／授权后，才返回先前成功结果；非成功记录不得当成功重放 | 闭合 F-01／R3 |
| D21 | 组进位中断：计划须持久化可恢复前像字节（或 ABSENT）与进位凭据；未收敛前 list／show／scan／裁定 **阻断**该写集概念（稳定 `ops_concept_recovering`）；恢复＝整组回滚到前像或整组核验成功 | 闭合 F-02／R3 |
| D22 | scan 范围：默认服务器登记白名单 `scripts/concepts/seed-whitelist.yaml`（`whitelist_ref` 仅允许预登记 id，禁止任意路径）；preview 计算完整目标集写入计划；commit **只**执行计划内完整单组，**拒绝**请求覆盖／缩减目标集 | 闭合 F-04／R3 |
| D23 | 正常提交路径：概念 adapter 的 `executeGroup` 在同一锁内完成后像核验与效果阶段记录后才返回成功；`verifyGroup` 专用于崩溃恢复。核验失败／未知 → 不得写成功终结审计 | 闭合 F-07／R3 |
| D24 | **统一首次控制面写权转换**（SYNC-02） | 按 REQ-0170 §3.4 判断全部有效控制面写权从无到有；本条覆盖首次授予概念写的路径，适用 REQ-0161 §5.2／§5.2.1。仅概念只读不算已有写权；已有有效控制面写权后新增工具／范围须所有者复核；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用；不按工具族分别计首次，不扩 REQ-0161 Wave-1 出口 |

---

## 2. 范围

### 2.1 工具登记（Normative）

| name | write | managedAssetKinds | connectionScoped | ownerOnly | atomicity |
|---|---|---|---|---|---|
| `lucy_ops_concept_list` | false | `governance` | false | false | n/a |
| `lucy_ops_concept_show` | false | `governance` | false | false | n/a |
| `lucy_ops_concept_summary` | false | `governance` | false | false | n/a |
| `lucy_ops_concept_scan` | true | `governance` | false | false | `batch_all_or_nothing` |
| `lucy_ops_concept_set_canonical` | true | `governance` | false | false | `batch_all_or_nothing` |
| `lucy_ops_concept_reject` | true | `governance` | false | false | `batch_all_or_nothing` |

说明：`governance` 表示概念权威属配置治理面（不新增 OpsAssetKind 枚举）；scan **只读** semantic／wiki 文件，写集仅 `concepts/*.yaml`。

### 2.2 包括／不包括

包括：上表工具；`allow.ops` 显式授予；控制面审计；复用 P1-10 纯计算核心；CLI 保留为库／急救。

不包括：本版 WebUI；问数注入；改 W-A／W-B 既有工具语义；形式化 KG。

---

## 3. 与既有能力关系

| 能力 | 关系 |
|---|---|
| P1-10 | 数据模型／匹配／不变量上游；本条换通道并补纯计算导出 |
| L25-16 | 复用分类、`allow.ops`、计划／digest／claim／审计；新增工具 |
| 业务问答 MCP | 正交 |
| `lucy_ops_reader` | 问数平面；**默认无**本条写／读概念工具 |

---

## 4. 授权、计划、审计（Normative）

### 4.1 授权

1. `ToolClass=ControlPlane`；可见性仅 `allow.ops`（先于 `lucy_`）。
2. `ops.tools` 禁止 `*`。
3. `deny_tools` 仍生效。
4. 逐条 grant：`tools` 含目标工具名；`asset_kinds` 覆盖 `governance`；`instance_scope=read_only` 不得用于写工具。
5. 示例 grant（写）：

```yaml
allow:
  ops:
    - tools: [lucy_ops_concept_scan, lucy_ops_concept_set_canonical, lucy_ops_concept_reject, lucy_ops_concept_list, lucy_ops_concept_show, lucy_ops_concept_summary]
      asset_kinds: [governance]
```

6. 混合角色：仅当存在**完整匹配**的 ops grant 时放行；不得按角色名（含含 ops 字样）一刀切。
7. 概念工具均为 `connectionScoped: false`：**实例级**概念库范围，不被所选业务连接限域；UI／帮助不得暗示「选了连接 A 则概念操作限在 A」。
8. 概念只读（list／show／summary）与概念写入（scan／set_canonical／reject）须分授；不得用单一「概念治理」开关同时默开写入。

### 4.1.1 首次写权与凭据转换（D24／SYNC-02）

1. **判定：** 以 REQ-0170 §3.4 为统一判定入口，按 Agent 完整已提交／候选授权与工具登记表，判断全部有效控制面 `write: true` 能力是否从无到有。本条验收新增至少一项概念写工具的首次转换；仅有概念只读 grant 不算已有写权。不得按概念／Wave-1 工具族分别判定首次。
2. **转换：** 适用 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则) 共同提交、先吊销再授予、部分失败与重启恢复；协议复用边界见 REQ-0161 §5.2.1。转换前旧 Token 须已持久吊销；确认生效后由所有者显式签发新凭据。受影响概念写调用同样纳入待恢复围栏，未确认授权在进程内及重启后均不得开放；历史 W-A 调用范围不能被误读为只拦 Wave-1。
3. **已有写权后再授概念写：** 若 Agent 已具备 Wave-1 或其他控制面写权，再增加概念写属扩权：须所有者显式复核能力变更，**不**误称为首次获权；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用（与 REQ-0170 §3.4／0161 §5.2.1 组 2 一致）。
4. **非本条出口：** 不扩展 REQ-0161 Wave-1 的工具列表或 demo 种子；概念写的业务语义、计划／digest 仍以本 Spec §4.2+ 为准。

### 4.2 写工具两段式（O1＝A）

复用 `ops-batch`／`runOpsCommit`：

- **调用参数映射（与现行 ops-tools 对齐）**：`dry_run=true`⇒preview；commit 传 `plan_id`＋`confirm_digest`＋`idempotency_key`（禁止另造 `mode/digest` 平行字段，除非薄别名且同义）。
- preview：授权 → 解析根 → **纯计算**拟写集（单组 targets）→ `savePlanRow`（控制面库）→ **不写**业务文件。
- commit：载入 `plan_id` → 校验 actor／tool／`confirm_digest`／**请求参数 vs 计划载荷** → 重新授权 → 若幂等键已绑定**同一计划且终态 succeeded**：在通过上述核验后复用结果（D20；**不**跳过归属／参数核验）→ 否则 **claim(pending)** → 对未执行目标：取锁→重读前像→比较 → `executeGroup`（内含后像核验，D23）→ 审计终结。
- digest／计划载荷至少含：actor、tool、projectRoot、contentRoot、目标 ID 集合、各目标**可恢复前像字节或 ABSENT**、拟写后指纹、summary／bindingId（若适用）、进位凭据槽位。
- 参数替换、他人计划、授权撤销、基线漂移、过期计划 → 稳定 `ops_*` 拒绝码。

### 4.3 scan 多文件原子协议（D14／D21／D22）

- 白名单：默认内置 seed；`whitelist_ref`∈预登记表，禁止客户端路径。
- 一次 scan＝**恰好一个** ops 组；preview 把完整目标集写入计划；commit 执行该完整集合，拒绝目标覆盖参数。
- execute：staging → 全成功再 rename 进位；同步写下可恢复前像／凭据；任一步失败 → rollback。
- 进程中断致混合前后像：重启后该写集概念对 list／show／scan／裁定返回 `ops_concept_recovering`，直至整组回滚完成或 verify 成功（D21）。
- 空写集：**拒绝空计划**（与现行 ops-batch 一致）。

### 4.4 只读工具

list／show／summary：授权后直接纯读；无计划／无幂等键；目录不存在 → 空；show 缺 id → 稳定 not_found（非 ok 业务码，不建目录）。

### 4.5 审计与信封（D17／D19）

- 顺序：claim → 效果 → verify → 终结审计（不得先写业务再 claim）。
- target 身份：`concept:<id>`；裁定类附加 `binding:<bindingId>`。
- MCP：`isError` 仅反映协议／授权／校验失败；组业务失败时顶层可 `ok` 但 `operation_state=failed`／`per_target` 标明；SC 断言必须读这些字段，不得只看布尔 `ok`。

### 4.6 六工具输入／输出（摘要 Normative）

| 工具 | 主要输入 | 主要输出 |
|---|---|---|
| list | （无） | `concepts[]`：id／canonical／conflicts_status／counts |
| show | `concept_id` | 富概念＋conflicts；缺省 → `ops_concept_not_found` |
| summary | （无）或 `concept_id` | totals 或单概念摘要 |
| scan | `dry_run`／commit 三元组；可选 `whitelist_ref` | preview：`plan_id`／digest／targets；commit：operation 摘要 |
| set_canonical | `concept_id`／`binding_id`／`summary`＋两段式字段 | 同上；缺 summary → 校验失败 |
| reject | `concept_id`／`binding_id`＋两段式字段 | 同上 |

完整 JSON schema 落实现 PR；本表为验收最小字段集。

---

## 5. 核心流程（伪代码）

```
function resolveRoots(proxyProjectRoot):
  reject if args contain project/content root overrides
  contentRoot = D13(projectRoot); realpath fence conceptsDir (D18)
  fail_closed if unreadable

function commitViaOpsBatch(actor, tool, planRow, requestArgs):
  // D16/D20/D23 — execute persisted plan only; never trust client recomputation
  assertRequestMatchesPlan(requestArgs, planRow)
  assertConfirmDigest(requestArgs.confirm_digest, planRow)
  reauthorize(actor, tool, planRow.targets)
  prior = lookupIdempotency(requestArgs.idempotency_key)
  if prior.boundTo(planRow) and prior.state == succeeded:
    return prior.result  // only after checks above
  if prior.exists and prior.state != succeeded:
    return dispatchRecoveryOrRetry(prior)
  return runOpsCommit(planRow, adapter={
    executeGroup: (g) => { applyStagingRename(g); assertAfterImages(g); recordEffectPhase(g) },
    rollback: restoreBeforeImagesFromPlan,
    verifyGroup: verifyOnDiskMatchesPlan  // crash recovery only
  })

function opsConceptScan(actor, args):
  requireAllowOps(scan)
  roots = resolveRoots(proxy.projectRoot)
  whitelist = resolveWhitelistRef(args.whitelist_ref)  // D22; default seed
  if args.dry_run != false:
    payload = purePlanScan(roots.contentRoot, whitelist)
    if payload.targets.empty: reject empty plan
    return saveOpsPlan(...)  // stores recoverable before-images
  // commit ignores client target overrides; uses plan targets only
  return commitViaOpsBatch(actor, scan, loadPlan(args.plan_id), args)

function opsConceptSetCanonical(actor, args):
  requireAllowOps(...)
  // preview builds plan from pureSetCanonical; commit executes plan payload only
  ...

function opsConceptList(...):
  requireAllowOps(list); return pureList(roots)  // no mkdir
```

共享层：导出 pure plan／apply；**S1 必须**给 store 补 symlink／realpath 围栏后再接服务。

---

## 6. 交付分期

| 阶段 | 内容 | 进入条件 |
|---|---|---|
| 立项 | Spec／Plan | 已完成 |
| 评审 | R1→R2→R2-F→R3 | §2.2 |
| 历史 v0.5 实现 | R4 后落地 Ops | O2＝B；历史 SC-01–SC-22 功能合同证据与 CR 结论保留 |
| v0.7 新增转换合同 | REQ-0170 W-B／概念 Plan S8 | 文档定稿；另获开发授权后实施，SC-23 待验，不沿用历史 R4 |
| 下版 WebUI | 另 Spec | Ops 检查完毕后 |

---

## 7. 成功标准

| 编号 | 标准 | 关闭证据（2026-11-09） |
|---|---|---|
| SC-01 | 有效 ops grant 可调授权工具；无 grant 不可见／不可调 | `ops-concepts.test.ts` 授权用例 |
| SC-02 | set_canonical 无 summary／非法 bindingId → 非 ok；磁盘不变 | adapter 校验＋CLI／Ops 夹具 |
| SC-03 | 人设 canonical＋summary 后再 scan：指针／role／summary 不变；仅 evidence 可追加 | Ops SC-03 用例 |
| SC-04 | reject 后再 scan 同 ref 不复活为 candidate | Ops SC-04 用例 |
| SC-05 | 仅问答 Token（无 allow.ops）不可调任何 concept 工具 | `no_ops_agent` 拒 list |
| SC-06 | 默认 `lucy_ops_reader` 不可调概念写工具；亦不可因角色名含 ops 而放行 | `lucy_ops_reader_agent` 拒 list／scan／set_canonical |
| SC-07 | **确认无效果**的失败：写集字节／ABSENT 相对前像不变，且 `operation_state`／`per_target` 标明失败（不要求 MCP `isError`）；**恢复中／效果未知**不得伪造成无效果失败 | 缺概念 set_canonical；concepts 仍不存在 |
| SC-08 | 审计顺序满足 claim→效果→verify→终结；可区分 scan／set_canonical／reject | 复用 `runOpsCommit`；`planChangeType` 三分 |
| SC-09 | 固定 `CONCEPT_OPS_DIFF_BASE`＋本条归属差分；同一夹具比较（基线实现 vs 候选）且（概念资产变更前 vs 后）：选表／口径绑定／查询参数／SQL 不变 | `concepts:check-ask-path`＋语义／wiki 指纹夹具（禁改 ask-path 热文件） |
| SC-10 | 无新增 WebUI 路由／导航／浏览器人审 API | 交互合同豁免；差分无 WebUI 页 |
| SC-11 | 经**服务适配器**调用的结果与直接调纯计算核心的规范化持久化对象／冲突一致 | S5 目标 id 对照 |
| SC-12 | preview **不写** concepts／semantic／wiki；commit 无有效 digest／基线漂移 → 不写业务文件（允许已有控制面计划行） | `planScan` 不落盘；SC-15 漂移 |
| SC-13 | 六工具在 known_tools＋CONTROL_PLANE_TOOLS；ops.tools 禁 `*` | control-plane＋rolePermissionDraft parity |
| SC-14 | 交付文档以 Ops 为主；CLI 标急救 | CLI usage 声明；本 Spec D1 |
| SC-15 | 并发：A preview 后 B 改权威，A 携旧 digest commit → 拒绝 | SC-15 基线漂移用例 |
| SC-16 | 只读 list／show／summary 无 concepts 目录时返回空且不创建目录 | 只读不建目录用例 |
| SC-17 | 客户端传入 project／content 根字段被忽略或拒绝；解析仅信 Proxy projectRoot＋D12 | `rejectConceptRootOverrides` |
| SC-18 | read_only instance_scope grant 不能 commit 任何写工具 | `concept_reader` read_only 拒写 |
| SC-19 | conceptsDir 或目标为 symlink／realpath 逃逸 → 拒绝；根外文件字节不变 | `concepts:test` SC-19 |
| SC-20 | 参数与计划不一致 → 拒绝；成功重放须先通过归属／digest／参数／授权核验后才返回；换 summary 不得命中旧成功 | `assertConceptCommitRequestMatchesPlan`＋summary 篡改用例 |
| SC-21 | 半进位中断后：受影响概念读写返回 recovering，直至整组回滚或核验成功；根外与未在写集内文件不变 | `concepts-recovery-fence`＋围栏用例 |
| SC-22 | `executeGroup` 后像核验失败 → 不得 committed；恢复路径走 `verifyGroup` | after-image mismatch 夹具；adapter verify 失败抛错 |
| SC-23 | **SYNC-02／D24**：从「仅数据面」与「仅概念只读」分别首次授予三项概念写工具，逐工具覆盖；旧 Token（含过期／停用 Agent）持久吊销、既有／新建会话拒写、新凭据可完成授权内 preview；失去全部写权后重授同样转换；已有 Wave-1 写权后再加概念写须所有者复核，原有效单钥合法调用且不重复吊销，运维扩权拒绝。覆盖共享 Role 多 Agent、签发并发两种顺序、吊销失败／ACL 或运行确认失败／重启恢复，未确认概念写不得开放，已吊销凭据不复活 | **待开发／待 UAT**；REQ-0170 SC-21／AOC-18；概念套件 UAT-OPS-CONCEPT-06／08 |

> **收口说明**：上表关闭＝功能合同层自动化证据齐；**≠** 客户环境验收、**≠** 可上线／发布取证。

---

## 8. 风险

| 风险 | 缓解 |
|---|---|
| 未过效果门铺 Ops | D9／O2 |
| 双实现漂移 | D7／SC-11 |
| digest 竞态 | D13／SC-15 |
| 与问数 Role 混淆 | D3／SC-05／06／18 |

---

## 9. 开工前必答（R3）

| 编号 | 问题 | 裁定 |
|---|---|---|
| O1 | 写操作是否强制 preview→commit？ | **A（已定，2026-11-09 文档闭合）**：scan／set_canonical／reject 一律两段式 |
| O2 | 效果门未完成时可否 R4？ | **B（2026-11-09 委托人裁定）**：书面跳过效果门；获 R4 后可开工。**不**表示 P1-10 效果门已通过 |

---

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.5 | 2026-11-09 | 功能合同收口；实现 CR PASS（历史） |
| v0.6 | 2026-12-03 | SYNC-02：D24／§4.1.1／授权条 7–8／SC-23；统一首次概念写权凭据转换；待复核、SC-23 无运行证据 |
| v0.7 | 2026-12-03 | 委托人授权优化并定稿：统一 D24 与 §4.1.1 的首次判定；闭口出口纳入 SC-23；明确历史授权不覆盖新增合同，实施挂 REQ-0170 W-B；文档终稿已确权，新增合同待开发／待验 |
