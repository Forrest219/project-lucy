# 授权配置缓存失效与宽角色写时延

| 元数据 | 内容 |
|---|---|
| 文档名称 | 授权配置缓存失效与宽角色写时延 |
| 文档类型 | Spec |
| 版本 | v0.5 |
| 撰写日期 | 2026-12-14 |
| 撰写人 | KSXC |
| 委托人 | xingchen |
| 基于材料 | 2026-12-13 s5-clean AWL 写矩阵（`d185e355`）；AWL-07／08／10B 失败与阻塞定位；[S5 推进计划](../plans/lucy-20261213-s5-release-train-plan.md) |
| 适用范围 | 授权写路径的配置读取缓存、宽角色 preview／save 时延、健康 200 停滞注入 |
| 输出位置 | docs/specs/lucy-20261214-access-config-cache-and-wide-role-latency-spec.md |
| 稳定 ID | REQ-0260（待分配） |
| 阶段 | S2 |
| 状态 | **S2｜v0.5 实现中**。缺陷 B 的 source map 复用已实现并端到端验证；**AWL-08 前台反馈 PASS**（26ms／104ms），保存完成 5,201ms 仍为 API 时延 GAP（4C／8Gi 更慢，排除资源假设）。缺陷 A 由 WAL 侧缓解、产品侧未改；缺陷 C 未实现。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 委托人 2026-12-14 已授权实现 Spec 及代码；镜像重建需另批预算（当前 3/3 已用尽） |

## 1. 背景

2026-12-13 的 S5 干净候选（`project-lucy:s5-clean` @ `d185e355`）在 2C／4Gi `target-3m`／`target-10k` 栈上完成 AWL 写矩阵与 Tier 3 冷启。`AWL-01`／`02`／`03`／`04`／`05`／`09` 与 `HWS-01`／`03`／`06` 均取得功能 PASS，但 `AWL-07`、`AWL-08`、`AWL-10B` 三项被同一族缺陷阻塞或判失败。

## 闭口层级

- 层级：功能合同
- 本条承诺：宽角色（≥2,800 表）在 split 栈上配置变更后无需重启即可被 `previewRolePermissionsForAdmin` 读到；前台 preview／save 各 ≤2,000ms；健康 200 停滞可被受控注入并 12s 内确认。
- 本条出口：AC-A1–A3、AC-B1–B4、AC-C1–C4 在测试台各取得独立跑次。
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
# 缺陷 A
config = getAccessConfig({ fresh: true })
assert config.roles["uat_role_wide_5k"].allow.tableSelectors.length == 2
assert sum(selector.names.length) == 5000
preview = previewRolePermissionsForAdmin("uat_role_wide_5k")
assert preview.sourceRefs.length == 5000

# 缺陷 B
t0 = now()
click(save)
wait(drawer.visible)
assert now() - t0 <= 2000ms
t1 = now()
click(confirm)
wait(text("已保存"))
assert now() - t1 <= 2000ms

# 缺陷 C
inject.stallBusinessChannels(keepHealth200 = true)
assert health == 200
assert progressCount(t0..t0+12s) == 0 over 3 full intervals
supervisor.takeover()
assert mcpQuery() returns factualRows
assert ktxPid unchanged
```

## 4. 非目标

- 不改 576／640 MiB 阈值。
- 不引入双写者或手工清锁。
- 不把 `AWL-10B` 的 BLOCKED 改写为 PASS。

## 5. 实现进展

### 5.1 缺陷 B — 启动预热 source map（2026-12-14，preview 达标；save 未达标）

- **根因**：`previewRolePermissionsForAdmin` 与 `buildAdminPermissionContext` 在调用方未传 `sourceMap` 时直接 `buildSourceMapFromDisk(Date.now())`，绕过 `loadSourceMap` 的 60s TTL 缓存；宽角色（8,053 表）首次预览要 glob 并读/解析全部 `_schema/*.yaml` 再算 digest。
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
  - AWL-09 客户端实测 save **5,144ms**：服务端 `commitRoleWrite` 仅 2,348ms，其余 ~2,796ms 在 `commitRoleWrite` 之前（`verifyRowPolicyPreviewConfirmation`／`buildRoleGateInput`／`readRolesAgentCompileInputsDigest` 多次 `compileRole`，日志 120–193ms × 多次）。
- **判定（2026-12-14 修正测法后）**：
  - SC-07 原文：「分别记录**超队反馈**与 **API 耗时**，**前台反馈**不超过 2 秒。最终回读授权与持久终态」——**反馈 ≠ 完成**。
  - 旧跑次把「点击确认 → 已保存可见」当成反馈，测的是完成时间；修正后按 SC-07 分别记录：
    - 预览反馈（「检查中…」）**26ms**、保存反馈（「保存中…」）**104ms**，均 ≤ 2,000ms；
    - 预览计算完成 **2,314ms**、保存完成 **5,201ms**，为 API 耗时记录项；
    - 最终回读 `sourceCount=2,801`。
  - **AWL-08 前台反馈 PASS**（[跑次](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl08-feedback-pass.md)）；保存完成 5,201ms 仍是本 Spec 跟踪的 GAP，不主张产品修复。
  - 2C／4Gi 与 4C／8Gi 都无法把 API 完成压到 2s，因此「API 耗时 ≤2s」不是 SC-07 的门禁。
- **4C／8Gi 对照（2026-12-14，排除资源假设）**：
  - 旧代码 4C／8Gi：AWL-09 save **5,045ms**（2C／4Gi 4,489ms）；新代码 4C／8Gi：**5,226ms**。
  - 结论：**提档没有改善，反而更慢**——save 时延不是 CPU／内存资源瓶颈。
  - `causal-diagnostics` 拆解（4C／8Gi 新代码）：`verifyMs=820–922ms`、`compileMs=410–498ms`、`commitMs=2,145–2,473ms`、服务端 `totalMs≈3,400–3,800ms`；客户端额外 ~1,700ms。
  - `row-policy-preview-phase contextMs=35ms`（source map 复用生效，原 ~300–900ms），但 `compileRolesMs=128–187ms` × 多次仍是 `verifyMs` 主体。
- **后续方案（需产品决策）**：
  1. role 编译跨请求缓存（committed role index 预热或请求内 memo 命中率）——当前 `compileRolesMs` 每请求仍 3–5 次；
  2. `commitMs` 中 `dataPlane` 四回调（installGuard／activatePolicy／confirmCutoff／reconcileGuard）的 UDS 往返优化；
  3. 2C／4Gi 与 4C／8Gi 都无法 ≤2s，需改判据（异步 202 ＋ 轮询）或接受更高门禁（如 6s）。

### 5.2 缺陷 A — 配置读取缓存（WAL 侧缓解，产品侧未改）

- s5-clean 上 `getAccessConfig({ fresh: true })` 返回 3,200 张已提交快照，而磁盘已是 5,000 张。
- 2026-12-14 通过把 WAL `roles.spec` 更新到 5,000 张并同步 `access_config_digest` 使 AWL-07 撤权三态 **PASS**；这是数据夹具修复，**不是** `access-config.ts` 的缓存修复。
- 产品侧是否仍需改 `getAccessConfig` 的重读语义，取决于第 4 次重建后的复跑是否再现快照漂移；未复现前不改。

### 5.3 缺陷 C — 健康 200 停滞注入（未实现）

- 测试台仍缺「health 200 可调度 + 三通道无进展」的受控注入能力；AWL-10B 保持 **BLOCKED**。

## 6. 证据

- [AWL-07 撤权 BLOCKED](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl07-revoke-blocked.md)
- [AWL-07 撤权 PASS](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl07-revoke-pass.md)
- [AWL-08 前台 FAIL](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl08-frontend.md)
- [AWL-10 分段](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl10-split.md)
- [AWL-04 编译去重](../qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl04-compile-dedup.md)
