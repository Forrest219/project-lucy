# 授权配置缓存失效与宽角色写时延

| 元数据 | 内容 |
|---|---|
| 文档名称 | 授权配置缓存失效与宽角色写时延 |
| 文档类型 | Spec |
| 版本 | v0.6.2 |
| 架构对齐 | 治理面 §2.4 · 治理面 §5.1 · 治理面 §7.1 |
| 配对计划与测试台 | [Plan](../plans/lucy-20261214-access-config-cache-and-wide-role-latency-plan.md) · [专项用例](../qa/uat/suites/authorization-write-liveness/req-0266.md) · [INDEX](../qa/uat/INDEX.md) |
| 撰写日期 | 2026-12-14 |
| 撰写人 | KSXC |
| 委托人 | xingchen |
| 基于材料 | 2026-12-13 s5-clean AWL 写矩阵（`d185e355`）；AWL-07／08／10B 失败与阻塞定位；[S5 推进计划](../plans/lucy-20261213-s5-release-train-plan.md) |
| 适用范围 | 授权写路径的配置读取缓存、宽角色 preview／save 时延、健康 200 停滞注入 |
| 输出位置 | docs/specs/lucy-20261214-access-config-cache-and-wide-role-latency-spec.md |
| 稳定 ID | REQ-0266 |
| 目标版本 | v0.44.0 |
| 排期 | P1 · [0.44 范围单](../releases/v0.44.0-scope.md)。2026-12-17 自 v0.45.0 改挂。REQ-0143 归 0.46，按 2026-12-30 裁定，REQ-0171 Wave 4a 默认迁移另议，切源联验顺序保留，但不把本条继续挂在 0.45 架构余量 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v0.6.2（2026-12-19 PR #160 `c4cca01f` 已合入 `main`：缓存失效与宽角色编译优化及单测落地；共享套件 `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` 仍 FAIL，尚未在新镜像上重建复跑；专项未收口；≠ 可上线）。 |
| 授权边界 | 优化代码已随 PR #160（`c4cca01f`）合入 `main`；尚未重建镜像复跑 `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS`（仍 FAIL）；专项未收口。 |

## 版本边界

0.42 保留已实施优化与冻结范围。0.43 按既有合同回归，若出现越权、撤权失效、授权无法保存或合法问数中断，按独立缺陷及时处理。本条自 2026-12-17 起以 v0.44.0 为计划目标，在默认 WAL 路径核对配置、时延与监管能力。各项分别判定，不重开 REQ-0171 已收口范围，不提前退场旧保护。REQ-0143 归 0.46，按 2026-12-30 裁定，REQ-0171 Wave 4a 默认迁移另议，切源联验顺序保留。

## 1. 背景

12 月 13–14 日的 AWL 写矩阵暴露了三个不同问题。配置来源不一致、操作耗时和业务停滞需要各自的证据。原跑次中的临时 REQ-0260 在本专项统一指 REQ-0266，去代号需求单独管理。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 split + WAL 下，已提交并激活的宽角色（≥2,800 表）变更无需重启即可正确预览。预览、保存首次可见反馈各 ≤2,000 ms，完成时延另列。健康 200 下真实业务停滞可受控复现并于 12 秒内确认。
- 本条出口：AC-A1–A3、AC-B1–B4、AC-C1–C4 分别判定。允许引用同一次 AWL 操作的不同证据。不得以反馈通过关闭完成时延缺口，不将父套件结果直接抄作专项结论。
- 不在本条出口：AWL 写矩阵整体、HWS 高水位套件整体、Tier 3 全量、可上线声明、客户现场升级。
- 上线关系：本条收口不表示可上线。

## 交互合同

- 路由：/admin/roles、/admin/roles/:roleId、/connections
- 基准页：新模式：webui/docs/design-system/20-patterns-page-layout.md
- 一件事：治理方在宽角色上增补一张表后，预览与保存各在 2 秒内给出可见反馈，且配置读取不返回旧快照
- 状态：首访：显示角色当前范围；空：不适用：本条不改变没有数据时的既有空态；加载：预览抽屉显示「正在计算」；错误：面板内写明 `table_forbidden` 或缓存未失效原因并提供重试；0 条：不适用：本条不改变零条的含义；成功：显示「已保存」并回读新范围；部分：不适用：本条不引入部分成功
- 主动作：primary 沿用各页既有「保存权限配置」主按钮；不做新的页头按钮
- 决定信息：预览耗时、保存耗时、`sourceRefs` 数量、是否命中旧快照
- 术语：「预览」「保存权限配置」「已保存」均已登记；本条新增「sourceRefs 数量」术语
- 台账：无新台账
- 状态维度：配置读取、预览编译、保存提交分开呈现；同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles｜首访｜角色列表｜显示角色清单与当前授权表数
- E2｜/admin/roles｜加载｜角色列表｜显示加载提示
- E3｜/admin/roles｜错误｜角色列表｜面板内写明原因并提供既有重试
- E4｜/admin/roles｜成功｜角色列表｜显示新的授权范围
- E5｜/admin/roles｜主动作｜页头｜primary 沿用既有「保存权限配置」；不做新按钮
- E6｜/admin/roles｜决定信息｜角色列表｜显示 sourceRefs 数量
- E7｜/admin/roles/:roleId｜首访｜角色详情｜显示当前 2,800 表范围
- E8｜/admin/roles/:roleId｜加载｜预览抽屉｜显示「正在计算」
- E9｜/admin/roles/:roleId｜错误｜面板｜写明 table_forbidden 或缓存未失效，并提供重试
- E10｜/admin/roles/:roleId｜成功｜页头｜显示「已保存」并回读 2,801 表
- E11｜/admin/roles/:roleId｜主动作｜页头｜primary 沿用既有「保存权限配置」；不做新按钮
- E12｜/admin/roles/:roleId｜决定信息｜面板｜显示预览耗时、保存耗时、sourceRefs 数量
- E13｜/connections｜首访｜连接列表｜显示已启用表清单
- E14｜/connections｜加载｜连接列表｜显示加载提示
- E15｜/connections｜错误｜连接列表｜面板内写明原因并提供既有重试
- E16｜/connections｜成功｜连接列表｜显示新的启用表
- E17｜/connections｜主动作｜页头｜primary 沿用既有「保存」；不做新按钮
- E18｜/connections｜决定信息｜连接列表｜显示启用表数量

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过。角色详情页首屏即为当前范围，保存走既有主按钮。
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过。不新增按钮。
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过。错误态写明 `table_forbidden` 或缓存未失效原因。
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过。显示 sourceRefs 数量与耗时。
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过。基准页为 `webui/docs/design-system/20-patterns-page-layout.md`。
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过。预览、保存权限配置、已保存均已登记。

## 核心流程（伪代码）

```text
authority = identifyConfirmedAuthority(mode, process, revision)
preview = previewThroughProductEntry(roleId)
assert exactScope(preview) == expectedScope(authority, enabledTables, restrictions)
for action in [previewClick, confirmClick]:
    observeFirstVisibleFeedback(action, withinMs=2000)
    recordApiAndCompletionSeparately(action)
assert durableResultMatchesEffectivePermissions()
if controlledStallAvailable:
    observeAutomaticDetectionAndRecoveryUsingAWL10()
```

## 验收与证据合同

| 编号 | 本专项判据 | 共享入口 |
|---|---|---|
| AC-A1 | 文件模式同一进程先读旧值，经受控更新后 fresh 立即读新内容。损坏输入不能沿用旧权限冒充成功 | 隔离文件测试 |
| AC-A2 | split + WAL 通过真实入口提交并激活后，在同一进程回读角色版本、摘要与预览集合，无需重启。旧文件不能覆盖已验证权威源 | AWL-01／08 |
| AC-A3 | 增补前后与撤权后分别核对预览、授权和纯 MCP 事实。包括等量换表、别名、多角色并集及未收窄对照，范围不明按原保护处理 | AWL-03／07 |
| AC-B1 | 分开预览、保存的点击至首次可见反馈，各 ≤2,000 ms。待处理态不能提前显示成功 | AWL-08 |
| AC-B2 | 分列首次与重复预览、保存 API、终态可见及权限生效耗时。与同条件改动前基线逐项对比，记录距原 2 秒优化目标的差值和未解缺口。缺少可比样本或目标仍未达不得宣称时延已解决 | AWL-08 同一时间线 |
| AC-B3 | 对实际使用映射复用的路径核对构建数和编译次数。TTL 内同有效版本可复用，换代或失效后不得产生旧授权；预热代价单列 | AWL-04 与工程测试 |
| AC-B4 | 优化前后权限与影响对象集合、合法查询事实、撤权拒绝及唯一提交一致。真实依赖变化仍须拒绝旧确认 | AWL-02／03／07／09 |
| AC-C1 | 同一监管者能观察同代已受理写、待处理治理读与合法 MCP，具备保持健康 200 的受控停滞入口 | AWL-10B 前置 |
| AC-C2 | 三通道连续三个完整采样间隔无进展，按 AWL 统一 T0 在 12 秒内确认停滞，健康 200 同窗有证 | AWL-10B |
| AC-C3 | 系统自动接管，原操作唯一终态可查，原授权查询返回正确事实，下一笔写生效，健康 KTX 身份不变 | AWL-10B 恢复段 |
| AC-C4 | 有实际进展的长写、正常等槽、空闲均不误杀。主循环假死对照独立留证 | AWL-10C／D，05／10A |

## 受影响画像

问数方 ↑（A3、B4、C3 保护事实与权限）。治理方 ↑（A2、B1–B2 区分反馈与完成）。运维方 ↑（C1–C4 区分不可调度、业务停滞与正常等待）。管理层 ＝（保持原发布门禁）。

## 夹具与验证边界

局部语义采用 lean 或隔离单测。正式宽角色沿用 AWL 的 2C/4Gi 规模档并满足 ≥2,800 表，已有 target-3m 优先复用。先 check，仅资源不足不重灌。具体触发与证据复用见配对 Plan。

## 4. 非目标

- 不改 576／640 MiB 阈值。
- 不引入双写者或手工清锁。
- 不把 `AWL-10B` 的 BLOCKED 改写为 PASS。

## 5. 实现进展

### 5.1 缺陷 B — 启动预热 source map（2026-12-14，局部阶段改善，端到端仍有缺口）

- **已定位的成本**：未提供可复用映射时部分路径重新构建语义目录。8,053 为历史语义层表量，不能等同于被编辑角色的授权表数。
- **实测（容器内，真实 8,053 表语义层）**：
  - `previewRolePermissionsForAdmin` 冷 2,664ms／热 251ms／热 206ms。
  - `buildSourceMapFromDisk` 冷 2,212ms（8,053 表）／热（page cache）87ms。
  - 预热后 `buildAdminPermissionContext` 不传 sourceMap 87ms、传 sourceMap 7ms；`analyzeAccessWriteNarrowing` 传 sourceMap 10ms。
- **修复**：
  - 新增 `warmPreviewSourceMap()`（`webui/server/proxy/acl.ts`），在 `startColdControlPlane` 的 `warmAuditDatabases` 之后、`app.listen` 之前调 `loadSourceMap({ fresh: true })`，把结果落进模块级 `sourceMapState`。
  - 导出 `loadSourceMap`；`analyzeAccessWriteNarrowing` 新增可选 `{ sourceMap }` 并传给 `buildAdminPermissionContext`；`split-wal-write-runtime.ts` 的两处 `analyzeNarrowing` 传入 `await loadSourceMap()`，save 路径复用预热结果。
- **单测**：`cold-start-slices.test.ts` 新增 2 项（构建计数、填充 `sourceMapState` 后 TTL 内命中）；WAL 相关 7 个文件 65 项全过；`tsc --noEmit` 退出 0。
- **端到端实测（容器重启加载新代码，`LUCY_UAT_PHASE_LOGS=1`）**：
  - 启动预热 `[lucy-acl] preview source map warm in 31ms`（page cache 已热）。
  - `[wal][submit]` 阶段：`analyzeMs=30ms`（修复前 ~2,000ms），但 `snapshotMs=405ms`、`projectedDigestMs=274ms`、`commitMs=1,289ms`。
  - `[wal][commit-role] totalMs=2,348ms`（`readMs=290`／`digestMs=48`／`submitMs=2,010`）。
  - AWL-09 客户端 save 5,144 ms，commitRoleWrite 2,348 ms。差值约 2,796 ms 尚需同一操作分段归因，含可能的排队、校验、传输及返回，不能全归入提交前编译。
- **判定（2026-12-14 修正测法后）**：
  - SC-07 原文：「分别记录**超队反馈**与 **API 耗时**，**前台反馈**不超过 2 秒。最终回读授权与持久终态」——**反馈 ≠ 完成**。
  - 旧跑次把「点击确认 → 已保存可见」当成反馈，测的是完成时间；修正后按 SC-07 分别记录：
    - 预览反馈（「检查中…」）**26ms**、保存反馈（「保存中…」）**104ms**，均 ≤ 2,000ms；
    - 预览计算完成 **2,314ms**、保存完成 **5,201ms**，为 API 耗时记录项；
    - 最终回读 `sourceCount=2,801`。
  - **AWL-08 前台反馈 PASS**（[跑次](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl08-feedback-pass.md)）；保存完成 5,201ms 仍是本 Spec 跟踪的 GAP，不主张产品修复。
  - 2C／4Gi 与 4C／8Gi 都无法把 API 完成压到 2s，因此「API 耗时 ≤2s」不是 SC-07 的门禁。
- **4C／8Gi 对照（2026-12-14，历史诊断）**：
  - 旧代码 4C／8Gi：AWL-09 save **5,045ms**（2C／4Gi 4,489ms）；新代码 4C／8Gi：**5,226ms**。
  - 该组观测未显示提档改善。候选、缓存冷热、请求类型和样本量不足以排除资源影响，不能据此默认再跑双档。
  - `causal-diagnostics` 拆解（4C／8Gi 新代码）：`verifyMs=820–922ms`、`compileMs=410–498ms`、`commitMs=2,145–2,473ms`、服务端 `totalMs≈3,400–3,800ms`；客户端额外 ~1,700ms。
  - `row-policy-preview-phase contextMs=35ms`（source map 复用生效，原 ~300–900ms），但 `compileRolesMs=128–187ms` × 多次仍是 `verifyMs` 主体。
- **后续方案（需产品决策）**：
  1. 优先统计每操作的编译次数与请求内 memo 命中，保持候选摘要校验和代次隔离，不跨请求共享未经验证的权限结果。
  2. `commitMs` 中 `dataPlane` 四回调（installGuard／activatePolicy／confirmCutoff／reconcileGuard）的 UDS 往返优化；
  3. 先验证同一候选下的分段收益。异步回执或调整时限须另行决策，本次不引入 202 或 6 秒门槛。

### 5.2 缺陷 A — 配置读取缓存（WAL 侧缓解，产品侧未改）

- 历史报告记录了 3,200 与 5,000 张表的差异。未绑定同进程、同路径和同一生效版本，不能从差值直接认定文件缓存失效。
- 2026-12-14 通过把 WAL `roles.spec` 更新到 5,000 张并同步 `access_config_digest` 使 AWL-07 撤权三态 **PASS**；这是数据夹具修复，**不是** `access-config.ts` 的缓存修复。
- [identity.ts](../../webui/server/proxy/identity.ts) 的 fresh 跳过文件缓存，使用环境覆盖路径或项目默认文件。[acl.ts](../../webui/server/proxy/acl.ts) 预览优先采用调用方传入的 config，未提供时才 fresh 读文件。WAL 已验证配置与旧文件不一致时以生效权威源为准，禁止为追平文件强制回读或绕过提交。

### 5.3 缺陷 C — 健康 200 停滞注入（未实现）

- 测试台仍缺「health 200 可调度 + 三通道无进展」的受控注入能力；AWL-10B 保持 **BLOCKED**。

### 5.4 当前实现与验证边界

- [启动预热](../../webui/server/index.ts)、[角色 PATCH](../../webui/server/admin/roles.ts) 的 strictBaseConfig 分支和 [WAL 收窄分析](../../webui/server/runtime/split-wal-write-runtime.ts) 已接入映射复用。映射 TTL 为 60 秒，不能据此假定每次独立预览命中缓存。角色编译 memo 保持请求内隔离。
- [影响范围计算](../../webui/server/proxy/row-policy-preview.ts)已共享受影响表展开。[推进计划 §5.28](../plans/lucy-20261213-s5-release-train-plan.md)记录别名和多角色归属修复及 44／44、275／275 工程结果。它们支持 B4 的代码回归，未证明当前候选端到端时延。
- [AWL-10C／D](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl10cd.md) 使用单进程补丁环境。不能与 split 下的业务信号拼为同一次健康 200 停滞。

## 6. 证据

- [AWL-07 撤权 BLOCKED](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl07-revoke-blocked.md)
- [AWL-07 撤权 PASS](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl07-revoke-pass.md)
- [AWL-08 前台 FAIL](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl08-frontend.md)
- [AWL-10 分段](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl10-split.md)
- [AWL-04 编译去重](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl04-compile-dedup.md)
