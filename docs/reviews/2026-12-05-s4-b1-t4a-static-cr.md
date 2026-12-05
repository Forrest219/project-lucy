# S4-B1 静态 Code Review（DEV-T4a · REQ-0172 Wave 3 治理读面与访问关系图线性化）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4-B1 静态 Code Review（DEV-T4a · REQ-0172 Wave 3 治理读面与访问关系图线性化） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 审阅角色 | Wave 2 独立静态 Code Review（Task: CR-T4a） |
| 审阅对象 | DEV-T4a 交付（工作区未提交变更，共 5 个文件：4 修改 + 1 新增） |
| 合同对照 | [REQ-0172 Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md)（CR-03／CR-05／CR-06／SC-06／SC-07）；[REQ-0172 Plan](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md)（Wave 3） |
| 结论 | **静态 CR-PASS（阻塞项：0；非阻塞发现：2）**。可纳入 S4-B1 静态收口；不放行 UAT／功能合同收口，不升 Spec 阶段。 |
| 输出位置 | `docs/reviews/2026-12-05-s4-b1-t4a-static-cr.md` |

## 1. 审阅基线与变更范围

本轮独立审阅 `lucy-v0.40` 工作区中 DEV-T4a 交付的全部 5 个文件：

1. `webui/server/admin/access-map.ts`（`+85 / -44`）
2. `webui/server/admin/row-policy-views.ts`（`+25 / -9`）
3. `webui/server/__tests__/p1-access-map.test.ts`（`+147 / -0`）
4. `webui/server/__tests__/p1-row-policy-views.test.ts`（`+87 / -0`）
5. `scripts/uat/export-wrc-golden-samples.test.mjs`（新增，173 行）

**禁区文件核查**：
- 经 `git status --short` 与 `git diff` 核对，DEV-T4a **未触碰** `webui/server/admin/roles.ts`、前端任何角色／行权限／访问关系图页面代码，亦未修改 `webui/server/proxy/acl.ts`（工作区中 `acl.ts` 的 29 行增量属并发任务 REQ-0191 SQLite 只读守卫，前端 `EditConnectionDialog.tsx` 等属连接管理改动，均与 DEV-T4a 无关）。
- 本轮审阅只写本报告文件，未修改任何运行代码，未修改 `docs/plans/`，未执行 `git commit`。

## 2. 重点核验清单

### 2.1 逐文件变更核对

| 文件 | 变更内容 | 合同对照与核验结果 |
|---|---|---|
| `webui/server/admin/access-map.ts`（`foldAccessMapGraph` L1281–1370） | 预建 `edgesByNode: Map<string, Set<string>>` 邻接表并增量维护 `liveEdgeCount`；抽象 `removeNode(victimId)`；预算折叠阶段将不变的受害序一次排序（`budgetCandidates` + 游标）；列上限阶段按 `depth` 分桶（`columnsByDepth`），仅对超上限列排序并调用 `removeNode`。 | **通过**。详见 §2.2 严格等价性证明。消除预算折叠 `O(V × E)` 全边扫描与 `O(V² log V)` 反复重排，在 3,000 表 × 200 角色夹具下 P95 远低于 SC-07 的 300ms 门槛。 |
| `webui/server/admin/access-map.ts`（`createAdminAccessMapProvider` L2237、L2272–2300） | 将 `options.compileRole` 保留为 `customCompileRole`；在每次 `loadGrantSide()` 内新建请求级 `roleCompileMemo = createAdminSummaryRoleCompileMemo()`，传入 `resolveEffectivePermissionsBatchForAdmin`；逐 Role 贡献编译在未注入 `customCompileRole` 时改调 `compileRoleForAdmin(roleId, context, { roleCompileMemo })`。 | **通过**。详见 §2.3 安全性与兼容性核查。消除授权面解析与逐 Role 贡献编译间的双编译（CR-03／CR-05／SC-06／SC-07）。 |
| `webui/server/admin/row-policy-views.ts`（L182–232、L417–433、L551–560） | `RowPolicyViewBase` 增加可选 `roleCompileMemo`；`readRowPolicyViewBase` 创建请求级 `createAdminSummaryRoleCompileMemo()` 并用于逐 Role 编译；`readAgentBranches` 改用 `Set(grantingRoleIds)` 替代 `.includes()`，并将 `base.roleCompileMemo` 透传给 `resolveEffectivePermissionsBatchForAdmin`；`readRowPolicyTableView` 将 `finalRowsByAgent.find(...)` 改为首命中语义 `Map`。 | **通过**。消除 `readRowPolicyTableView` 中基座编译与 Agent 分支解析的角色双编译，并消除 `O(A × R)` 与 `O(A²)` 线性查找，首命中语义与既有实现完全一致（CR-05／SC-06）。 |
| `webui/server/__tests__/p1-access-map.test.ts`（L953–1095） | 新增 2 项 SC-07 3,000 表 × 200 角色规模测试（40 样本最近秩 P95 ≤ 300ms）：① `countOrphanGrants` 与暴力线性参考预言机逐项精确相等；② `foldAccessMapGraph` 验证流守恒、列上限（`≤ 24`）、`other:table:3` 生成与折叠计数。 | **通过**。完整覆盖 SC-07 的规模门槛、等价性与守恒不变量。 |
| `webui/server/__tests__/p1-row-policy-views.test.ts`（L706–791） | 新增 2 项 SC-06 测试：① 500 Agent 共用宽角色（含禁用 Agent 与带个人约束 Agent），验证清单计数准确、单表视图仅触发 1 次角色编译（`policyRoleCompileInvocationsForTests() === 1`）且禁用／个人约束／普通分支结果精确；② `readRowPolicyViewBase` 复用已提交 T2 `RolePolicyIndex`（无行策略角色零重复编译）。 | **通过**。精确覆盖 SC-06 的 500 Agent 宽角色、个人约束隔离与编译次数硬断言。 |
| `scripts/uat/export-wrc-golden-samples.test.mjs`（全文件） | 新增 5 项 `node:test` 用例：`bash -n` 语法检查、mock `curl` 捕获全部 4 个 Wave 3 读面端点与 `golden-manifest.json` 校验、非 200（401）fail-closed、HTTP 200 返回 SPA HTML（非 JSON）fail-closed、缺失必需环境变量 fail-closed。 | **通过**。详见 §2.4 副作用与 fail-closed 核查。 |

### 2.2 `foldAccessMapGraph` 严格等价性核查

对照原实现逐项核验改写后的语义等价性：

1. **增量 `liveEdgeCount` 与原 `countEdges()` 严格等价**：
   - 初始化阶段与原 `countEdges()` 一致，仅对 `kept.has(edge.source) && kept.has(edge.target)` 的边计入 `liveEdgeCount`。
   - `removeNode(victimId)` 在执行 `kept.delete(victimId)` **之前**遍历 `edgesByNode.get(victimId)`：
     - 普通边 `(u, v)`：首次删 `u` 时两端均在 `kept` 中，`liveEdgeCount -= 1`、`keptEdges.delete(edgeId)`、`foldedEdges += 1`，并从 `edgesByNode.get(v)` 移除 `edgeId`；后续若删 `v`，不会重复扣减或重复计数（另有 `if (!edge) continue` 防御）。
     - 自环边 `(u, u)`：初始化时因 `edge.target !== edge.source` 仅入集合一次；删 `u` 时 `liveEdgeCount` 与 `foldedEdges` 各变更一次，随后 `edgesByNode.delete(u)` 清理。
     - 悬空边（一端不在 `kept`）：初始化时不计入 `liveEdgeCount`，删另一端时 `kept.has(edge.source) && kept.has(edge.target)` 为 `false` 不扣减 `liveEdgeCount`，但照旧执行 `keptEdges.delete(edgeId)` 与 `foldedEdges += 1`，与原逻辑完全一致。
2. **受害序与预算循环等价**：
   - 受害序比较键 `b.depth - a.depth || foldVictimWeight(a) - foldVictimWeight(b) || a.grantPaths - b.grantPaths || a.id.localeCompare(b.id)` 仅依赖节点不可变字段，`removeNode` 不修改任何节点属性；因此循环前一次性排序 `budgetCandidates` 并用单调游标 `candidateIndex` 消费，与原循环内每轮重排产出完全一致的删除序列。
3. **列上限（D3）与流守恒等价**：
   - `columnsByDepth` 在预算循环之后由剩余 `kept.values()` 构建，跳过 `node.kind === "token"`，仅对 `column.length > columnCap` 的列按相同比较器排序并删除前 `column.length - columnCap` 个节点，与原 `depths` 循环语义完全一致。
   - 下游 `otherByDepth`、`mergedEdges`、`finalEdges` 流守恒聚合逻辑未改动，且输入 `kept` 集合与原实现严格相同。

### 2.3 `roleCompileMemo` 复用安全性核查

1. **无跨请求脏缓存**：
   - `createAdminSummaryRoleCompileMemo()`（`webui/server/proxy/acl.ts:3842`）每次调用新建独立 `RoleCompileMemo` 实例，仅以当前 `effectivePolicyRef?.roleIndex` 为只读种子；命中仍须通过完整编译输入指纹校验（含角色定义、策略、sourceMap、enabledTablesDigest、模板目录等），miss 结果只留在该实例内、绝不回写已提交索引。
   - 在 `access-map.ts` 中，`roleCompileMemo` 在 `loadGrantSide()` **每次调用内**新建（而非在 `createAdminAccessMapProvider()` 闭包中持久化）。
   - 在 `row-policy-views.ts` 中，`roleCompileMemo` 仅挂在单次 `readRowPolicyViewBase()` 返回的 `RowPolicyViewBase` 上；经全仓 `grep` 确认，`readRowPolicyViewBase` 仅由请求级函数（`readRowPolicyTableListSnapshot`、`readRowPolicyTableView`、`listRowPolicyTables`）消费，无跨请求缓存。
2. **自定义 `options.compileRole` 兼容性**：
   - `createAdminAccessMapProvider` 保留 `customCompileRole = options.compileRole`；当调用方注入自定义 `compileRole` 时，逐 Role 编译仍按原双参签名调用 `customCompileRole(roleId, context)`，不破坏任何既有测试注入或扩展契约。

### 2.4 `export-wrc-golden-samples.test.mjs` 副作用与 fail-closed 核查

- **无副作用**：所有涉及文件输出的用例均在 `os.tmpdir()` 下的独立 `mkdtempSync` 临时目录执行，通过 `PATH` 前置 mock `curl` 拦截网络调用（零外网／零本机端口请求），并在 `finally` 中 `rmSync(dir, { recursive: true, force: true })` 彻底清理，不触碰仓库目录。
- **fail-closed 覆盖**：完整覆盖 `bash -n` 静态语法检查、4 端点 + `golden-manifest.json` 正向断言、HTTP 401 非 200 失败、HTTP 200 误返 SPA HTML（非 JSON）失败及缺失必需环境变量失败。

## 3. 问题与非阻塞发现

**阻塞项：0。**

**非阻塞发现（不阻塞 DEV-T4a 静态收口，记作后续观察）：**

| ID | 发现说明 | 现状与后续建议 |
|---|---|---|
| N-01 | `webui/server/admin/access-map.ts` 的 `loadGrantSide()` 新增了 `roleCompileMemo` 跨 `resolveEffectivePermissionsBatchForAdmin` 与 `compileRoleForAdmin` 的复用，但 `p1-access-map.test.ts` 未像 `p1-row-policy-views.test.ts` 那样新增直接断言 `policyRoleCompileInvocationsForTests()` 计数的单测。 | 既有 `p1-access-map.test.ts`（57/57）已验证 `createAdminAccessMapProvider` 默认编译路径与自定义 `compileRole` 注入路径的功能等价；后续可在 `p1-access-map.test.ts` 补一条调用计数断言守住不退化。 |
| N-02 | `p1-access-map.test.ts` 的 `foldAccessMapGraph` 3,000 表 × 200 角色基准用例验证了流守恒、列上限、汇总节点与 `P95 ≤ 300ms`，未在该大规模用例内再跑一遍旧 O(V×E) 预言机逐字段对比。 | 小／中规模的精确等价、流守恒与列上限回归已由 `p1-access-map.test.ts`、`p1-access-map-conservation.test.ts`（2/2）和 `p1-access-map-column-cap.test.ts`（4/4）完整覆盖；正式金样本等价对照留待 `target-3m` 运行态 WRC 套件执行。 |

## 4. 实跑命令与结果

于 2026-12-05 在本机独立复跑全部三项验证命令（PATH 含 `/usr/local/bin`）：

1. **Vitest 回归与规模单测**：
   ```bash
   PATH="/usr/local/bin:$PATH" cd webui && PATH="/usr/local/bin:$PATH" npx vitest run --maxWorkers=1 \
     server/__tests__/p1-row-policy-views.test.ts \
     server/__tests__/p1-authorization-summary.test.ts \
     server/__tests__/p1-access-map.test.ts \
     server/__tests__/p1-access-map-column-cap.test.ts \
     server/__tests__/p1-access-map-conservation.test.ts \
     server/__tests__/capability-source-refs-projection.test.ts
   ```
   - **结果**：退出码 `0`；**6 test files passed (6)**，**128 tests passed (128)**（耗时 `8.92s`）：
     - `p1-authorization-summary.test.ts`：**41/41 passed**
     - `p1-row-policy-views.test.ts`：**20/20 passed**
     - `p1-access-map.test.ts`：**57/57 passed**
     - `p1-access-map-conservation.test.ts`：**2/2 passed**
     - `p1-access-map-column-cap.test.ts`：**4/4 passed**
     - `capability-source-refs-projection.test.ts`：**4/4 passed**

2. **金样本导出脚本单测**：
   ```bash
   PATH="/usr/local/bin:$PATH" node --test scripts/uat/export-wrc-golden-samples.test.mjs
   ```
   - **结果**：退出码 `0`；**5/5 passed**（`pass 5, fail 0`，耗时 `1.52s`）。

3. **TypeScript 类型检查**：
   ```bash
   PATH="/usr/local/bin:$PATH" npm --prefix webui run typecheck
   ```
   - **结果**：退出码 `0`（`tsc --noEmit --incremental false -p tsconfig.json`，0 errors）。

## 5. 诚实边界

1. **静态 CR-PASS ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线。** 本报告仅确认 DEV-T4a 交付的 5 个文件在静态代码审阅、单测与类型检查口径下通过，无未修复代码阻塞项。
2. **`target-3m` 实跑导出与 WRC 全套后置。** 本轮未在 `target-3m`（`2C/2Gi`）隔离 Docker 栈上实跑 `export-wrc-golden-samples.sh`、未采集真实金样本深等价对照、未执行 `UAT-SUITE-WIDE-ROLE-CARTESIAN`（含前台 Chrome 1920×1080 E1–E18 与 API 耗时分列）。
3. **约束遵守声明。** 本轮审阅仅新建 `docs/reviews/2026-12-05-s4-b1-t4a-static-cr.md`，未修改任何运行代码，未修改 `docs/plans/`，未升 Spec 阶段，未执行 `git commit`。
