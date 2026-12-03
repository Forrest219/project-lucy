# Batch 0 宽 Role 预览替换修复：独立代码复审

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Codex CLI（独立代码审阅） |
| 审阅对象 | Batch 0 宽 Role 预览替换修复（指定七个文件的当前工作树；六个已跟踪文件相对 HEAD 的 diff＋一个新增测试） |
| 审阅方式 | 本机 Codex CLI；diff、HEAD／当前函数 AST 差分、定向 Vitest 与合成临时目录探针；仅写本审阅文件，未改运行代码 |
| 结论 | **退回** |
| 阻塞项 | B-04（由 H-01 的本轮修正引入）：遍历前清空 phase，个人约束随后重读另一份 Manifest，而 compileInputsDigest 仍绑定旧内容 |
| 非阻塞项 | 原 B-01／B-02／B-03 已闭合；H-01 主体持有链虽被清空，但释放时机不成立，且约束会重新填充；M-01 仍有 Tools×Sources 中间对象；M-02 测试仅部分补齐 |

## 1. 审阅限制与基线

- 分支：`lucy-v0.40`；HEAD：`94435e474821de5342a5fc3224b9501a2075de8a`。当前工作树还有多项范围外文档／脚本变更，不纳入本次裁定，不回滚、不代改。
- 范围：`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy-preview.ts`、`webui/server/admin/roles.ts`、`webui/src/pages/admin/RoleDetail.tsx`、`webui/src/lib/types.ts`、`webui/server/__tests__/row-policy-preview-compact.test.ts`、`webui/server/__tests__/capability-source-refs-projection.test.ts`。六个已跟踪文件合计增加 400 行、删除 90 行；新增测试 123 行。范围外源码仅用于确认旧代数、字段绑定及共享窗口消费者。
- 上轮审阅只用作待核清单；不以注释、修复说明或上轮裁决代替当前函数证据。旧 oracle 从 `git show HEAD:…` 读取。
- 未改运行代码、测试或配置，未 git commit／push。定向测试使用合成临时项目；本轮主动写入的正式仓库产物仅为本文件。
- 已执行的测试／探针及限制见 §5。未执行完整 typecheck／build、全量测试、Docker Day-0 RSS／替换阈值压测、MCP、真实前台浏览器＋即时计时；不主张 WebUI PASS、UAT PASS、性能修复完成或可上线。

审阅对象 Git blob SHA-1：

| 文件（相对仓库根目录） | Git blob SHA-1 |
|---|---|
| `webui/server/proxy/acl.ts` | `265fd48e7e719db809f5a01680e437fa8e606b1a` |
| `webui/server/proxy/row-policy-preview.ts` | `202c5c8c1bf9a858a9c996f17ea05b0a49ef33a4` |
| `webui/server/admin/roles.ts` | `eb5d884d557f63b2ac39f2ce2f41b232d0bd4f07` |
| `webui/src/pages/admin/RoleDetail.tsx` | `1184bf7dbb2a3bd6b9cf5070d8352fde74475d9f` |
| `webui/src/lib/types.ts` | `450e9c8c91147279af6ed97ff700a9b2f54acd1e` |
| `webui/server/__tests__/row-policy-preview-compact.test.ts` | `c9bc2526712494082d614fe8b1f12a0f6d8707ff` |
| `webui/server/__tests__/capability-source-refs-projection.test.ts` | `9ac52fb53e8507cb2ba0fdc35d8e935008c6a19d` |

其中响应裁剪、页面、类型及 compact 测试的 blob 与上轮记录相同；不能把这些文件原有的覆盖缺口算作本轮已新增覆盖。

## 2. B-01／B-02／B-03 的独立闭合核对

### B-01｜已闭合：多 Role 恢复 tool＋物理表去重及首身份

`mergeCapabilitySourceRefs` 按 Role → tool → source 的同一遍历顺序，以 `capabilityIndexKey(tool, connectionId, source.table)` 建桶；首次写入保留 sourceName／schema／physicalTable，后续仅按原顺序 `mergeRowGrants`。最终先按 tool、再按 canonical key 排序，最后才按 connection＋sourceName 取首（`webui/server/proxy/acl.ts:1149-1200`）。这与旧 `buildCapabilities` → `dedupeCapabilities` 的身份、贡献顺序和排序一致（`webui/server/proxy/acl.ts:1204-1243`）。

函数级比较确认：`buildCapabilities`、`dedupeCapabilities`、`capabilityIndexKey`、`sourceIndexKey`、`canonicalSourceKeyDisplay` 的 AST 函数文本与 HEAD 一致。运行时也仍使用旧 build／dedupe 链（`webui/server/proxy/acl.ts:2662-2665`），因此本次比较有实际运行时基准。

上轮反例 A=`alias_a / fin.shared / East`、B=`alias_z / fin.shared / all`，同为 `lucy_query`：新增测试得到且显式断言只保留 `alias_a → all`（`webui/server/__tests__/capability-source-refs-projection.test.ts:58-75`）。本次更宽的完整对象／FinalRows 差分亦无不一致，见 §5。闭合判断不依赖源码中的“identical”注释。

### B-02｜已闭合：使用分类／deny 后的零 DataPlane 门槛

单 Role helper 在 `role.dataPlaneTools.length === 0` 时直接返回空数组，多 Role helper 跳过该 Role（`webui/server/proxy/acl.ts:1108-1109`、`webui/server/proxy/acl.ts:1159-1160`）。它们接收的是编译产物；分类器先排除 deny／不可分类工具，再分别归入 DataPlane 与 Meta（`webui/server/proxy/acl.ts:1314-1324`）；编译器把分类后的 `dataPlane` 放入 `dataPlaneTools`（`webui/server/proxy/acl.ts:2440-2445`），不是从原始 `allow.tools` 猜测授权。

`compileRoleForPreview` 将此产物交给投影（`webui/server/proxy/acl.ts:3709-3715`）；candidate limit 遍历及 impact 的 granting Role 判定均消费该 refs（`webui/server/proxy/row-policy-preview.ts:1014-1031`、`webui/server/proxy/row-policy-preview.ts:535-547`）。零工具 refs 不会产生表 grant 索引项，也不会因声明 sources 而进入数据行限制检查。新增测试直接覆盖编译产物为零工具的两条 helper 路径（该测试 `:78-87`）。真实 Meta-only／全 deny／ops-only 配置的端到端回归仍缺，属于测试缺口，不再保留原实现错误。

### B-03｜已闭合：单 Role 恢复物理折叠和 canonical 顺序

单 Role 投影现在以 connection＋physicalTable 建桶，保留首身份，重复物理表按旧链合并 grant，然后按 `canonicalSourceKeyDisplay` 排序（`webui/server/proxy/acl.ts:1117-1136`）。旧链每个工具看到同一组 sources 和 grants；保留其中一个工具的 canonical 序列即可重现单 Role 的双别名索引。新的索引仍按 sourceName／physicalTable 两个键首次注册获胜（`webui/server/proxy/row-policy-preview.ts:955-963`）。

本次提取 HEAD 的实际 `indexCapabilityGrants` 与当前 `indexSourceGrantRefs`，运行上轮 z→a 的 bare physical alias 反例：两边完整索引的键和 grant 相同，`(warehouse, fin, a_source)` 的赢家均为 **West**。新增测试也断言了 a、z 的 canonical 顺序和首 grant（`webui/server/__tests__/capability-source-refs-projection.test.ts:90-106`），但它自身没有调用真实双别名索引。

多 Role refs 提前按 source 取首也没有额外改变个人约束输入：旧 `compileAgentConstraints` 内的 `uniqueCapabilitySources` 本来就对 connection＋sourceName 首次取值（`webui/server/proxy/agent-constraints.ts:180-186`）。

## 3. 新阻塞 B-04｜phase 提前清空破坏同快照绑定，H-01 不能据此关闭

**位置：** `webui/server/proxy/row-policy-preview.ts:702-707`，调用点 `:1594-1602`、`:1813-1820`。

**结论：主体持有链确实被清空，但释放时机不够晚；已复现 digest 与后续字段绑定内容分离。** 这是 H-01 修正引入的正确性问题，列为本轮阻塞 B-04，不撤销前三项的闭合结论。

源码链如下：

1. session 先编译 Role，并从 window 读取 catalog 内容摘要，随后计算并保存 `compileInputsDigest`（`webui/server/proxy/row-policy-preview.ts:849-890`）。
2. confirmationOnly 与 strict compact 都在 Agent 遍历**之前**调用 release；release 同时清空外层 `catalogBySource`、`catalogPhase.entries` 和 `catalogPhase.files`（`:702-707`、`:1594-1602`、`:1813-1820`）。
3. 遍历随后把同一 phase 交给 `resolvePreviewAgentFinalRows`（`:1263-1269`），后者仍会调用 `compileAgentConstraints`（`webui/server/proxy/acl.ts:3640-3646`）。约束绑定通过 `loadSourceFieldCatalog(..., catalogPhase)` 读字段（`webui/server/proxy/agent-constraints.ts:297-302`）。
4. 清空之后这是实际 cache miss：`cachedCatalogEntry` 重建 catalog，`phaseResolvedManifestFile` 重新 `readFile` 并 parse 当前磁盘内容（`webui/server/proxy/row-policy-catalog.ts:895-900`、`:579-585`、`:532-548`）。phase 没有保留不可变快照、旧摘要校验或禁止重读的状态。Role compile memo 却仍保留原编译产物（window 的 memo／phase 关系见 `webui/server/proxy/row-policy-preview.ts:660-669`）。
5. 后面的 strict 比较只读取已保存的 `session.compileInputsDigest`，不会重新绑定到这些重读内容（`webui/server/proxy/row-policy-preview.ts:1856-1865`）。`skipCatalog` 仅跳过展示摘要探测，无法跳过个人约束的字段读取。

### 已执行的真实文件最小反例

通过 stdin 运行 Node＋tsx 探针，动态导入当前真实模块；只在 `os.tmpdir()` 创建合成项目，结束后删除，无业务 loader stub：

- 一个 MySQL 连接 `warehouse`，一个 source `fin_ledger → fin.fin_ledger`；Manifest 初始列为 `region`、`category`，无 overlay。
- Role 用 `lucy_query`，行策略为 `region = East`；一个持有者的个人约束为 `category = Office`。
- 对相同 config／baseAccessVersion 分别构建 full 与 compact session；此时两者 `compileInputsDigest` 相同，Manifest 已读一次。
- 在 session build 后将 Manifest 改为只有 `region`。full 直接调用 `previewSessionTables`；compact 依照产品路径先 release，再调用 `observeSessionTables`。

实际输出：

```json
{
  "before": { "entries": 1, "files": 1, "reads": 1 },
  "released": { "entries": 0, "files": 0 },
  "fullAccepts": true,
  "compactAccepts": false,
  "compactReason": "row_policy_field_unresolved:unknown",
  "sealedDigestUnchanged": true,
  "sameInitialDigest": true,
  "after": { "entries": 1, "files": 1, "reads": 2 },
  "oldContentDigest": "aeb46d21300c1b5395530b2913f306b2",
  "newContentDigest": "13ae788309c58c6f52af6e55a966b56b"
}
```

因此，“同一初始 digest，full 成功、compact 用另一份内容失败”已有函数组合实证。该探针有意在精确窗口改变合成文件；没有声称已复现生产请求竞争、越权或真实保存提交。它证明的是代码未提供所需的同快照保证，不能用“从同一磁盘快照 rehydrate”的注释推定快照存在。

另一个**磁盘完全不变**的探针得到 `accepts=true, readsBefore=1, readsAfter=2, retainedEntries=1, retainedFiles=1`。所以 phase 的两条主体引用确实一度清掉，但个人约束马上把它们重新填回；不能把此实现描述成 compact 遍历不会重读、不会再次保留 catalog。没有测 GC 或 RSS，不能推算实际回收字节或峰值。

共享保存窗口也仍有后续消费者：Role patch 在 strict compact 验证之后继续用 `phaseWindow.roleCompileMemo` 做 governance gate 和 compile-input digest（`webui/server/admin/roles.ts:2531-2572`）。本次未运行“保存中改 Manifest”的完整路由探针；这里只确认消费者尚未结束，不能在通用 helper 内假定 digest 密封就是 phase 的最后使用点。

### 最小补丁建议

1. **先移除两处遍历前 release，恢复 phase 生命周期。** 独立预览可以在全部 Agent 绑定／遍历结束后释放；传入 caller-owned window 的路径，应由拥有者在 governance gate、compile-input digest 等最后消费者完成后释放，或直接随请求结束回收。只保留正确快照而暂缓主动回收，是可审阅的最小正确性修正；这不等于内存目标已经完成。
2. 若必须在 Agent 遍历前释放，应先用同一 phase 完成全部个人约束绑定和后续所需验证，并紧凑保存结果；或者实现可校验内容身份的不可变快照。不能直接清空后无条件重读，也不能仅补一次展示摘要探测。
3. 增加上述稳定文件／窗口内漂移回归，断言绑定内容与 digest 对应、full／compact 的接受结果及错误优先级；覆盖 caller-owned window 后续消费者，观测真实读数和 phase 主体引用。变更后的实现必须证明不会出现“旧 Role 编译产物＋新约束 catalog＋旧 digest”。

## 4. 新增测试是否真锁住旧 oracle

**部分锁住，尚不能称为完整独立旧 oracle。** 当前 `classicMergedCapabilitySourceRefsForTests` 真实调用生产 `buildCapabilities`／`dedupeCapabilities`，再按 connection＋sourceName 首次取值（`webui/server/proxy/acl.ts:1247-1279`）。本次已确认这两个底层函数与 HEAD 相同，因此当前比较基准有效；测试并非直接调用新 merge 假装 oracle。但 oracle 没有在测试中冻结旧实现，未来同时改变生产旧链与投影时，相等断言可能一起通过。

新增文件只有四条用例（`webui/server/__tests__/capability-source-refs-projection.test.ts:58-122`），缺口如下：

| 已有覆盖 | 尚未锁住的可观察语义 |
|---|---|
| B-01 同 tool、跨 Role、同物理表，scoped＋all | all 吸收会掩盖 OR 错误；无 scoped＋scoped 的 predicates／orArms／digest 完整比较，无角色反序、相交／不相交工具集合及最小 tool 赢家 |
| B-02 人工构造 `dataPlaneTools: []` | 未经真实编译验证 Meta-only、全局 deny、ops-only 的投影／impact；无“零工具＋17 arms 仍为空且不被限额拒绝”的回归 |
| B-03 两个不同物理表的 canonical 重排 | 无单 Role 多别名同物理表的折叠用例；无实际 `indexSourceGrantRefs` first-hit、个人约束结果、impact Agent 集合断言 |
| 单 Role 两个 DataPlane 工具，最终 refs 长度为 1 | 未观测中间分配；不覆盖跨 Role 工具贡献选择；无法证明无 Tools×Sources 中间对象 |

此外，`summarize` 仅保留 sourceName、physicalTable 和 grant kind／digest，丢弃 connectionId、schema、predicates、orArms 等（该测试 `:47-54`）。连接／schema 隔离、OR arms 16／17、谓词 32／33、约束冲突、错误及 firstRejection 都不在这套断言内。`row-policy-preview-compact.test.ts:531-554` 比较健康、静态文件下同一新实现的 full／compact digest，无法发现 B-04；也没有断言 release 后的底层 Map、读数或共享窗口稳定性。

**最小补测：** 保留现有四条，加入显式的 scoped OR 完整期望与角色／工具排列；加入单 Role 同物理表多别名及真实双别名索引／约束／impact 断言；通过实际编译覆盖 Meta-only／deny；补 §3 的 phase 生命周期反例。为 oracle 增加稳定的独立期望或测试内旧算法，不仅比较两个生产 helper 的摘要。

## 5. 已执行验证与证据边界

| 检查 | 结果与边界 |
|---|---|
| 六个已跟踪文件 `git diff --check HEAD -- …`；新增文件 `git diff --no-index --check /dev/null …` | 均退出 0 |
| `cd webui && ./node_modules/.bin/vitest run --maxWorkers=1 server/__tests__/capability-source-refs-projection.test.ts server/__tests__/row-policy-preview-compact.test.ts` | **2 个文件、9 条通过**，退出 0 |
| 扩展运行 `row-policy-catalog-phase.test.ts`、`row-policy-preview.test.ts`、`row-policy-patch-window.test.ts`、`acl-capability.test.ts`，同样 `--maxWorkers=1` | **3 个文件通过、1 个文件失败；28 条通过、2 条失败，退出 1**。两条失败均为 `row-policy-preview.test.ts:531`／`:553` 的 Supertest 尝试监听 `0.0.0.0`，沙箱返回 `listen EPERM`，继而读取 null.port；另报 2 个未处理监听异常。HTTP 断言未完成，不能记通过，也没有证据将其归因本补丁 |
| HEAD／当前函数差分 | Node `v24.14.1`、TypeScript `6.0.3` AST 提取实际函数，旧 helper 文本一致；seed=172，5,000 组 Role Set，25,068 次完整 refs／FinalRows 比较，0 差异。输入包含不同工具集合、跨连接、schema、物理别名、scoped／all 和不同 source 顺序；FinalRows 比较使用实际函数但无个人约束。不替代真实编译／配置回归 |
| B-03 真实双别名索引差分 | HEAD `indexCapabilityGrants` 对旧 capabilities，与当前 `indexSourceGrantRefs` 对单 Role refs：键／grant 全等，a_source 赢家均 West |
| 合成项目 phase 生命周期 | §3 漂移与稳定文件两条均真实重读；已确认 digest／绑定分离及重新持有；不是 RSS 压测 |
| 多 Role merge 分配计数 | 提取实际 helper，以当前六个 `DATA_PLANE_TOOLS`、2,800 sources 及计数 Map 执行：返回 2,800 refs，内部写入 **16,800 个 Map 项** |
| Role 响应边界函数探针 | 提取实际 `effectivePermissionsToPreview`，输入 0／512／513 个 capability：count 正确，数组分别保留／保留／省略。不等于 HTTP 或页面验证 |

上述探针未修改任何运行函数。内存差分使用合成编译产物，phase 探针使用临时文件；新增测试之外仍缺的真实路径没有因探针成功而被记为 PASS。

## 6. 其余风险与未发现新增问题

| 对象 | 裁定与证据 |
|---|---|
| M-01：Tools×Sources 中间结构 | **仍存在。** 当前 multi-Role helper 为每个 tool＋物理表存一个含 tool／身份／grant 的 Acc，排序数组也包含全部这些项（`webui/server/proxy/acl.ts:1158-1185`）。虽然没有先构造 flatMap capabilities 数组，临时空间仍有 T×S 维度；16,800 项计数见 §5。未实测 RSS，不据此判定所有内存收益为零。修正确性后可考虑只保留决定最终 source 赢家的工具贡献，但必须继续保留首身份、OR 顺序和限制语义 |
| M-02：测试 | **部分改善，未闭合。** 新增 oracle 与三个历史反例有实际价值；完整 grant、工具选择、字段生命周期及分配上界缺口见 §4 |
| Role 响应／类型 | **未发现新增权限放宽。** `<=512` 保留数组，`>512` 省略，count 取完整数组长度（`webui/server/admin/roles.ts:201-229`）；`capabilityCount` 和 capabilities 均可选（`webui/src/lib/types.ts:1305-1313`）。GET 仍先执行完整权限预览（`webui/server/admin/roles.ts:3800-3824`）；响应裁剪不能证明上游编译峰值已消除 |
| RoleDetail | **0 和旧响应回退正确。** `capabilityCount ?? capabilities?.length ?? 0`（`webui/src/pages/admin/RoleDetail.tsx:588-590`）不吞 0，兼容只有数组的旧响应。本 diff 未引入导航项／Tab，也未新增产品术语；未执行前台浏览器，不能宣称页面已通过 |
| full 展示与 compact catalog 摘要 | full 仍真实读取摘要，compact 的假 loaded／supported 只进入临时摘要；接受判断仍读 preview／error（`webui/server/proxy/row-policy-preview.ts:1301-1337`、`:1377-1453`、`:1538-1553`）。本次未发现这些临时展示值独立放宽授权；真正新增阻塞在字段绑定的重读生命周期 |

本轮恢复正确性的最小范围是 B-04 的释放时机及回归测试。B-01／B-02／B-03 无需再退回重写；主动回收与 Tools×Sources 优化是否满足 Day-0 目标，仍需在正确性成立后另用 Docker 场景的真实峰值、耗时及替换结果取证。
