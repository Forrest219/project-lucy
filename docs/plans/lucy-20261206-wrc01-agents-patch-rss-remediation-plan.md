# REQ-0172 宽 Role 绑定写路径内存收敛修复 Plan（`PATCH /api/admin/agents/:userId`）【SUPERSEDED → REQ-0172 v2 Plan】

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0172 宽 Role 绑定写路径内存收敛修复 Plan |
| 文档类型 / 版本 | 修复实施 Plan／**v1.2（终稿）** |
| 撰写日期 | 2026-12-06 |
| 终稿确权 | **委托人明示确权（2026-12-06，v1.1 终审通过；批准按 A→B→C→D 收口推进并吸收本轮诊断与新证据）**；**v1.2 由委托人 2026-12-06 23:31 明示「按计划实施」确权 A 段（T5／T6）范围与资源档口径；B 段（预览摘要化）仍须另行确权** |
| 状态 | **S5.superseded｜已被 [REQ-0172 v2 Plan](lucy-20261202-wide-role-cartesian-elimination-plan.md) 取代（2026-12-09，统一架构合同 §7.2 F-08）**；本文件仅留修订轨迹，不授权任何代码改动。取代前现值：**S4｜v1.1 修复批次已落地（D 步开发授权已获得；T1–T4＋CR2-fix 并入主干 `40267998`；静态 CR2 PASS）；候选 v2 实机 WRC-01 FAIL；v1.2 A 段（T5 热点修复＋T6 分片让出）推进中，B 段摘要化为 Gate A 失败时的条件分支** |
| 关联对象 | `REQ-0172`（`WRC-01`）· `REQ-0171`（`lucy-supervisor` 640 MiB `rss-replace`）· [WRC r1 跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-gday0-wrc-r1/report.md) |
| 授权边界 | 本 Plan 已终稿确权（2026-12-06）；**终稿确权 ≠ 开发授权**——运行代码修改仍须委托人对本修复批次另行明示授权，落地窗口按 G-SUITE closure Plan D 步（C 步并行取证完成后）执行；授权前保持运行代码冻结 |
| 输出位置 | `docs/plans/lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md` |

## 目标

在不破坏 `PATCH /api/admin/agents/:userId` 既有返回合同（`diff`、`proposedYaml`、`gate`、`effectivePermissions`、`baseObjectVersion`、`previewToken`）的前提下，消除单次请求中对宽 Role（2,800 表）的 **3 次重复权限编译** 与 **整库 Myers Diff** 瞬时内存尖刺，使 `target-3m`（2C/4Gi）下绑定宽 Role **不触发 `lucy-supervisor` 的 `640 MiB rss-replace` 且写请求在替换窗口内不丢失（http 存活）**。

**预算倒逼（v1.1 新增）**：宽 Role 绑定 dryRun 预览的参考预算 `heapDelta ≤ 60 MiB`、wall ≤ 3 s。v1.1 根因测算：单请求 3 次重复编译收敛为至多 1 次后，预估驻留自 +340 MiB 量级降至约 +120 MiB 以下（叠加基线 ~310 MiB 留足够预算余量）；若实测仍超预算或 wall > 30 s，触发**升级处置**：对 preview 做惰性摘要化（计数＋分组摘要，详情按需拉取），该合同层变更需委托人另行单独确权，不夹入本批次。`freshSourceMap` 每次调用重建 997 ms/+144 MiB 的问题并入 T1 备忘录键控（按 `ktx.yaml`＋`enabled_tables` digest 缓存 `SourceMapState`），不再单列任务。

## 开工前置

1. G-SUITE closure Plan C 步并行取证完成、进入 D 步（或委托人对窗口顺序另行裁定）；当前正在执行的 UAT 批次（`s4-shared-image-batched-uat-plan` 等）跑次均已落盘。
2. 获得委托人对本修复批次的开发授权（涉及 `webui/server/admin/agents.ts` 运行代码）。终稿确权（2026-12-06）不替代本条。

## 验收

1. **自动化单测**：在 `webui/server/__tests__/admin-agents.test.ts` 新增 2,800 表宽 Role × `PATCH /api/admin/agents/:userId`（`dryRun=true` 与 `dryRun=false`）用例，断言 `previewAgentPermissionsForAdmin` 对**同一角色集 digest** 的调用在单请求内至多 1 次（before／after 同 digest 亦复用；含原绑定即为宽 Role 的幂等重绑用例），且合同字段完整。
2. **类型与静态门禁**：`npm run typecheck` 及 `npm --prefix webui run test:equivalence` 通过。
3. **实机复验（硬指标）**：重建候选镜像后，在隔离 `target-3m`（2C/4Gi，WAL 权威模式）重跑 `UAT-SUITE-WIDE-ROLE-CARTESIAN` 的 `WRC-01`（服务端与真实前台 Chrome 1920×1080），`PATCH /api/admin/agents/uat_agent_001` 绑定 `uat_role_wide_3k` **正常返回（http=200）且不触发 `rss-replace`（supervisor events 无 `budget_rss_replace`）**，替换窗口写请求（含并发）不丢失。
4. **预算指标（软指标，v1.1 新增）**：同 hard 复验窗口内前台/服务侧分别采样（≥3 次），dryRun 预览 `heapDelta` 与 wall 记录于跑次；对照参考预算 `heapDelta ≤ 60 MiB`／wall ≤ 3 s 评估偏差——超预算或 wall > 30 s 即触发「目标」节升级处置，不阻断硬指标判定，但须在跑次中如实记录并触发升级评审。

## Architecture

仅收敛 `webui/server/admin/agents.ts` 内部计算路径，不改变 HTTP 路由签名、RACS 并发协议或 WAL 写端口契约。

## 完成定义

1. T1–T4 全部落地，改动范围限于 `webui/server/admin/agents.ts` 与 `webui/server/__tests__/admin-agents.test.ts`（如需向 `webui/server/proxy/acl.ts` 透传签名仅做最小扩展）；v1.2 的 T5／T6 另限于「最小修复任务清单」所列编译路径文件及其单测。
2. 「验收」三项全绿：新增宽 Role 单测断言收敛生效、`npm run typecheck` 与 `npm --prefix webui run test:equivalence` 通过、隔离 `target-3m` 实机复验 `WRC-01`（服务端＋真实前台 Chrome 1920×1080）正常返回且无 `rss-replace`。
3. 复验跑次落盘至 `docs/qa/uat/suites/wide-role-cartesian-elimination/runs/`，并同步 UAT INDEX、e2e-ledger、作战进度板与需求台阶段镜像。

## Tech Stack

TypeScript、Fastify、`webui/server/admin/agents.ts`、`webui/server/proxy/acl.ts`、`webui/server/diff.ts`、Vitest。

---

## 1. 根因摘要（基于 `lucy-v0.40@750f43bc` 实测与源码）

`WRC r1` 在 `lucy-gday0`（2C/4Gi、`target-3m`：203 Roles / 500 Agents / 1,500 Tokens / 3,200 表）执行 `PATCH /api/admin/agents/uat_agent_001`（`dryRun: true`、`roles: ["uat_role_wide_3k"]`）时稳定触发 `stopping lucy-control-plane (rss-replace)`（`http=000` 请求丢失），而 20 表 `uat_role_small` 返回 `200`。源码定位原因如下：

1. **同一宽 Role 单请求内被编译 3 次**：
   - 第 1 次：`validateRoleSetForWrite`（L2641 → L1806）调用 `previewRolePermissionsForAdmin`；
   - 第 2 次：`previewWrittenAgent`（L2750）调用 `previewAgentPermissionsForAdmin`（构造 ~8,400 条 `capabilities`）；
   - 第 3 次：`buildAgentGateInput`（L2762 → L796 `resolveAgentSources`）通过 `Promise.all` 并发再次调用 `previewAgentPermissionsForAdmin`，仅为了提取 `sources` 与 `snapshotHash`。
2. **整库 YAML 序列化与 Myers Diff**：
   - `agentWritePreview`（L2743 → L1898）对整份 `access.yaml`（203 Roles + 500 Agents + 1,500 Tokens）执行 `stringifySafe(newConfig)`、两次全量 `redactAccessYamlSecrets`，再经 `createTwoFilesPatch`（`webui/server/diff.ts:4`）对上万行文本做 Myers Diff，而实际上只有 1 个 Agent 条目变化。
3. **提交窗内重复重算**：
   - `commitAgentPatch`（`dryRun=false`，L2843–2858）在锁内即使 `freshSnapshot.version === currentVersion`（无并发漂移），仍再次执行 `buildAgentGateInput` 与 `readRolesAgentCompileInputsDigest`。

---

## 2. 最小修复任务清单（待授权后执行）

| 编号 | 改造对象 | 具体改动 | 预期收益 |
|---|---|---|---|
| **T1** | `webui/server/admin/agents.ts`（`buildAgentGateInput` / `PATCH`） | 为 `buildAgentGateInput` 增加 `precompiledAfter?: { sources: string[]; snapshotHash: string | null }`；L2750 `previewWrittenAgent` 完成后直接复用 `compiled.permissions` 结果，省去第 3 次编译；请求内校验与预览共享按**角色集 digest** 键控的 `roleCompileMemo`，覆盖 before（`oldUser`）／after／提交窗三路——before 与 after 角色集相同时复用同一编译结果，不同时各自至多编译 1 次（before 侧同样计入收敛目标） | 同一角色集 digest 单请求全量编译**至多 1 次**（含 before 侧与提交窗），消除并发峰值 |
| **T2** | `webui/server/admin/agents.ts`（`agentWritePreview` / `PATCH`） | 新增单 Agent 局部 Diff 函数 `agentPatchDiff(existingUser, updatedUser)`，仅对变更前后的单个脱敏 Agent 对象调用 `previewDiff(..., ACCESS_YAML_REL)`；`dryRun=false` 分支仅保留局部 `diff` 用于审计，不再构造整库 `proposedYaml` | 消除上万行整库 Myers Diff 与多份全量 YAML 字符串驻留 |
| **T3** | `webui/server/admin/agents.ts`（`commitAgentPatch`） | 当 `freshSnapshot.version === currentVersion`（无并发变更）时，直接复用已算出的 `gate`；`dryRun=false` 提交路径跳过构造 8,400+ 条 `capabilities` 的 `proposedEffectivePermissions` 明细 | 降低提交窗口驻留内存与耗时，减少跨越 `rss-replace` 2s 采样窗的概率 |
| **T4** | `webui/server/__tests__/admin-agents.test.ts` | 新增 2,800 表宽 Role × `PATCH /api/admin/agents/:userId` 单测，验证编译调用次数与返回合同字段 | 锁定防回归 |
| **T5**（v1.2） | `webui/server/proxy/acl.ts`、`row-policy.ts`、`agent-constraints.ts`、`webui/server/admin/access-governance-gate.ts` 等单次宽 Role 编译路径 | 本地 2,800 表合成夹具 CPU／堆剖析定位超线性点，改为索引查找与一次性构建；权限裁决语义不变（等价测试＋ACL 金样本） | 单次宽 Role 预览从 ~175 s／+340 MiB 降到软指标量级 |
| **T6**（v1.2） | 同上逐表循环 | 复用 `webui/server/admin/yield-slices.ts`（`yieldCompileSlice`／`mapSlicesYielding`）分片让出事件循环 | supervisor 探活不被同步展开冻结 |

### 条件分支：B 段预览摘要化（v1.2）

仅当 T5／T6 后候选实机 WRC-01（Gate A）仍触发 `rss-replace` 时执行，且执行前须委托人另行确权：`capabilities[]` 沿用 `roles.ts` 512 上限做法（恒给 `capabilityCount`，超阈值省略明细）；提交响应精简权限子树；`AgentDetail` 三处渲染改计数回退；`sources[]` 与 row-policy `confirmation` 不动。

### 资源档口径（v1.2）

UAT 判定以测试台套件写明的 `target-3m`、`2C/4Gi` 为准；Spec「闭口层级」历史写法 `2C/2Gi` 作为单列分项记录，不以 4Gi 结果覆盖。

### 协同前置（不改代码的既有决议）

- **`scripts/uat/seed-target-3m.mjs` WAL 兼容**：seed↔WAL 兼容已按 runbook **执行顺序**解决（先灌 legacy → 一次性 `stage-access-wal` 导入复卷）；G-SUITE-WRC r1 已在该顺序下达成 `target-3m` 全夹具水位（check exit 0）。**本批次不改 `seed-target-3m.mjs` 运行代码**；后续如要求 seed 原生走控制面写端口（或受控测试重置入口），另立条目评审。

---

## 3. 风险与回退

| 风险 | 缓解 |
|---|---|
| 前端或 UAT 脚本依赖 `dryRun=true` 返回的 `proposedYaml` | `T2` 仅在 `dryRun=false` 彻底跳过整库 `proposedYaml`，`dryRun=true` 的 `diff` 改为局部 Diff（保留 `access.yaml` 标准头），并核查前端是否消费 `proposedYaml` 全文后再决定是否保留按需生成 |
| 锁内复用 `gate` 忽略外部依赖（如连接/Catalog 变更） | `T3` 仅在 `freshSnapshot.version === currentVersion` **且** `compileInputsDigest` 未变化时复用 `gate`，任一变化仍按原逻辑重算 |
| 修改后引发静态 CR 或等价测试回归 | 严格限制改动在 `agents.ts` 与对应单测内，完成后跑通 `typecheck` 与 `admin-agents*.test.ts` |

## 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.2 | 2026-12-06 | 委托人明示确权：WRC r2 证明收敛调用次数后单次宽 Role 展开仍超预算，新增 T5（热点修复，范围扩到 `acl.ts`／`row-policy.ts`／`agent-constraints.ts`／`access-governance-gate.ts`）与 T6（分片让出）；B 段摘要化改为 Gate A 失败时的条件分支（另确权）；资源档以测试台 `2C/4Gi` 判定，`2C/2Gi` 单列 |
| v1.1 | 2026-12-06 | 终稿确权：吸收 G-SUITE closure B 步归因诊断（宽 Role 预览 175 s／+340 MiB 实测）与委托人对预算倒逼的批准——验收分层为硬指标（不触发 `rss-replace`＋请求不丢）与软指标（heapDelta ≤60 MiB／wall ≤3 s 参考预算）并存，超算上认定收敛 3→1 次后驻留仍可能压线，故以「升级处置」写死摘要化降级路径（合同层变更另确权）；`freshSourceMap` 重建并入 T1 键控备忘录（按 `ktx.yaml`＋`enabled_tables` digest 缓存 `SourceMapState`）。关联分流：F1 拒绝层不一致已单拆登记（不入本批次范围） |
| v1.0 | 2026-12-06 | 终稿确权：①协同前置改口径——seed↔WAL 以 runbook 执行顺序（先灌 legacy → `stage-access-wal` 导入）解决，本批次不改 `seed-target-3m.mjs`；②T1／验收补 before 侧与提交窗编译覆盖（按角色集 digest 键控备忘录；before/after 同 digest 复用）。委托人明示终审通过，进入「待开发授权」状态 |
| v0.1 | 2026-12-06 | 初稿落盘（根因定位＋最小修复任务清单 T1–T4＋风险回退）；G-SUITE closure Plan B 步产出 |
