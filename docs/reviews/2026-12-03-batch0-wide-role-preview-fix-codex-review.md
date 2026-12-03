# Batch 0 宽 Role 预览替换修复：独立代码审阅

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Codex CLI（独立代码审阅） |
| 审阅对象 | Batch 0 宽 Role 预览替换修复（下列六个文件的未提交 diff） |
| 审阅方式 | 本机 Codex CLI，`codex exec`，sandbox=workspace-write（仅允许写本审阅文件），未改运行代码 |
| 结论 | **退回** |
| 阻塞项 | B-01：多 Role 合并改变物理表去重语义；B-02：零 DataPlane 工具的 Role 被计为表授权方；B-03：单 Role 投影丢失物理表去重与排序，改变别名 first-hit |
| 非阻塞项 | H-01（高）：catalog 主体仍被 phase 缓存持有；M-01（中）：多 Role helper 仍分配 Tools×Sources Map 项；M-02（中）：新增测试不足以锁住语义等价与内存形状。低：无独立发现 |

## 1. 审阅限制与基线

- 分支：`lucy-v0.40`；HEAD：`94435e474821de5342a5fc3224b9501a2075de8a`。以当前工作树对 HEAD 的 diff 为审阅对象，不采用提交说明、注释中的修复结论或其他审阅文件的裁决。
- 仅审阅：`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy-preview.ts`、`webui/server/admin/roles.ts`、`webui/src/pages/admin/RoleDetail.tsx`、`webui/src/lib/types.ts`、`webui/server/__tests__/row-policy-preview-compact.test.ts`。合计 335 行增加、90 行删除。范围外源码只用于证明调用、缓存所有权和旧语义；不评价范围外未提交变更。
- 没有改运行代码、测试、配置或其他登记文件，没有 git commit／push，没有启动服务或修改 Git 状态。唯一落盘产物为本审阅文件。
- 已执行：范围内 `git diff --check`，退出码 0；若干**纯内存函数差分探针**。后者使用本机 Node `v24.14.1`、现有 TypeScript `6.0.3` 的 AST 提取实际函数声明并转译执行；没有初始化业务模块，没有文件 fixture，也没有执行 HTTP 或真实权限请求。旧索引函数从 `git show HEAD:…` 读取。
- 未执行：Vitest、完整 typecheck／build、Docker、MCP、前台浏览器＋即时计时、Day-0 数据量的 RSS／替换阈值压测。探针结果只证明所述函数分支与对象可达性，不构成 WebUI PASS、UAT PASS 或 RSS 修复成功的证据。

审阅时六个文件的 Git blob 校验值如下，供实施代理核对是否仍是同一批代码：

| 文件（均相对仓库根目录） | Git blob SHA-1 |
|---|---|
| `webui/server/proxy/acl.ts` | `ea81222f1298f145c28e73a0a185dff0c93dacd6` |
| `webui/server/proxy/row-policy-preview.ts` | `1e910ee4f2d2d4579cfa2e113874a21433ca4cfc` |
| `webui/server/admin/roles.ts` | `eb5d884d557f63b2ac39f2ce2f41b232d0bd4f07` |
| `webui/src/pages/admin/RoleDetail.tsx` | `1184bf7dbb2a3bd6b9cf5070d8352fde74475d9f` |
| `webui/src/lib/types.ts` | `450e9c8c91147279af6ed97ff700a9b2f54acd1e` |
| `webui/server/__tests__/row-policy-preview-compact.test.ts` | `c9bc2526712494082d614fe8b1f12a0f6d8707ff` |

## 2. 根因／修复策略是否对准

**部分同意。** 减少预览保留的能力对象、compact 路径省掉不用的 catalog 展示摘要，以及宽 Role 响应省略大数组，方向有源码支持；但本补丁还不能按“等价替换”接受。

1. `compileRoleForPreview` 已返回 `sourceRefs`，`compileCandidateRoles` 不再保留 capabilities；Agent 预览也改用新 helper（`acl.ts:3578`、`acl.ts:3649-3655`；`row-policy-preview.ts:1009-1026`）。这是实际分配路径的变化。
2. 旧代数的身份并不统一：`buildCapabilities` 从 sources 展开；`dedupeCapabilities` 按 **tool＋connection＋physicalTable** 合并，再按 tool 和完整 canonical source key 排序；`compileFinalRowsBySource` 最后才按 **connection＋sourceName** 取首（`acl.ts:1078-1084`、`acl.ts:1180-1219`；`agent-constraints.ts:469-482`）。新 helper 把这些阶段提前折成 sourceName，遗漏了中间物理表身份和别名赢家。
3. `releaseFieldCatalogs` 只清理外层 Promise Map，真正的 field Set 和 Manifest 文档仍可从 phase 缓存到达，详见 H-01。不能把清外层容器叙述成已释放全部 catalog。
4. Role 响应确实减少了映射和序列化的元组，但 GET 在此之前仍调用完整 `previewRolePermissionsForAdmin`，后者进入 `resolveEffectivePermissions` 并创建 capabilities（`roles.ts:3800-3824`；`acl.ts:3320-3328`、`acl.ts:2603-2616`）。这次省略只能证明响应构造阶段变轻，不能单凭源码证明编译峰值已经降到替换阈值以下。

未实测 RSS，因此不作“整个内存修复已证无效”的裁定；退回的直接依据是下面三个可复现的语义错误。

## 3. 发现与应修补丁建议

### B-01｜阻塞：多 Role 合并改用 sourceName，跨物理表别名时与运行时不等价

**位置：** `webui/server/proxy/acl.ts:1142-1159`，`mergeCapabilitySourceRefs`；调用点 `acl.ts:3578`。

旧 `dedupeCapabilities` 的键是 `(tool, connectionId, physicalTable)`，碰撞后保留先出现的 source 身份并 OR 合并 grant（`acl.ts:1203-1219`）。新 helper 却以 `constraintsSourceKey(connectionId, sourceName)` 建桶，只在桶内按 tool 合并。Manifest 构建器只拒绝同连接的重复 **sourceName**，没有拒绝不同 sourceName 指向同一 physicalTable（`acl.ts:443-460`）；因此不是不可达输入。

**最小反例（Role Set 顺序为 A、B）：**

| Role | DataPlane tools | sourceName | physicalTable | rowGrant |
|---|---|---|---|---|
| A | `lucy_query` | `alias_a` | `fin.shared` | `region = East` |
| B | `lucy_query` | `alias_z` | `fin.shared` | `all` |

实际函数差分探针结果：旧链的 FinalRows 只有 `warehouse\0alias_a → all`；新链变为 `warehouse\0alias_a → East`、`warehouse\0alias_z → all`。这同时改变了键集合与已有键的授权结果。运行时仍使用旧链（`acl.ts:2603-2616`、`acl.ts:2641-2658`），因此预览不能声称与运行时等价。个人约束也从该 refs 绑定（`acl.ts:3581-3586`；`agent-constraints.ts:278-299`），别名是否存在会影响绑定和失败路径。

**普通情况已核对：** 对唯一物理表／唯一 source 身份，多 Role 共享同一 tool 的 grant 仍按角色遍历顺序 OR；不同 tool 的 grant 没有被盲目跨 tool OR，最终仍选 `localeCompare` 最小 tool。探针中“两个 Role 共享最小 tool”得到 East OR West；“B 仅有较后 tool”仍只取 A 的 East，两项与旧链相同。错误发生在物理别名折叠阶段。

**补丁建议：** `acl.ts / mergeCapabilitySourceRefs` 必须先按旧物理身份保留各 tool 的首个 source 元数据和相同顺序的 OR 贡献，再按旧 tool／canonical 排序选择 source 赢家。不得仅把所有 Role 的 grant 按 sourceName OR。最终键集合、grant digest、OR arms 数量及限制拒绝结果应与旧链逐项一致；如果希望改变旧代数，应另立语义变更，不能在本内存补丁中默改。

### B-02｜阻塞：零有效 DataPlane 工具仍产生 sourceRefs，制造表授权／影响面

**位置：** `webui/server/proxy/acl.ts:1098-1113`，`capabilitySourceRefsFromRole`；接入点 `acl.ts:3655`。

新函数只读取 `sources` 和 `sourceGrants`，没有读取 `dataPlaneTools`。旧 `buildCapabilities` 的外层是 tool 循环，零个 DataPlane tool 时必为 `[]`（`acl.ts:1185-1198`）。这种 Role 可以合法编译：Meta 工具属于另一集合；全局 deny 也会把工具排除出 DataPlane 列表（`acl.ts:144-168`、`acl.ts:1254-1266`）；编译器只要求声明了工具或 ops 维度，并仍然编译 selectors（`acl.ts:2144-2150`、`acl.ts:2236-2252`、`acl.ts:2380-2393`）。

**反例：** Role 有合法连接／selector，工具只有 `lucy_catalog`；或其唯一 DataPlane 工具被 `defaults.deny_tools` 拒绝。探针对零 DataPlane 的编译产物给出旧 capabilities 数量 0、新 sourceRefs 数量 1。

下游把这些 refs 直接用于 `enforceFinalRowsLimits`、grant 索引和受影响 Agent 归因（`row-policy-preview.ts:1014-1026`、`row-policy-preview.ts:535-547`、`row-policy-preview.ts:1354-1359`）。它会把实际无数据能力的 Role 计作表授权方；持有者的 lean FinalRows 又是空集，可能导致原本无关的 Agent 进入表循环并触发拒绝（`row-policy-preview.ts:1405-1415`；`row-policy-preview.ts:165-170`）。没有 Agent 时，也会把无实际数据授权的 Role 展示成有 grant。另一个函数级探针中，同一零工具产物有 17 个 arms：旧链成功返回空 FinalRows，新投影触发 `final_rows_limit_exceeded`。

**补丁建议：** `acl.ts / capabilitySourceRefsFromRole` 显式接收编译后的 `dataPlaneTools`，为空时立即返回空 refs；门槛应使用分类／deny 后的工具集合。`compileCandidateRoles` 和 impact 必须继续视其为“不贡献数据 grant”，不能从声明的 sources 推导授权。

### B-03｜阻塞：单 Role 投影没有重现物理去重和 canonical 顺序，别名 first-hit 改变

**位置：** `webui/server/proxy/acl.ts:1103-1113`，以及 `webui/server/proxy/row-policy-preview.ts:950-957`。

`capabilitySourceRefsFromRole` 原样遍历 `compiled.role.sources`。该数组保持 selector／source-map 的首次插入顺序，只按 connection＋sourceName 去重（`acl.ts:2236-2252`、`acl.ts:2340-2345`、`acl.ts:2390`）。旧 `compileRoleForPreview` 则先运行 `dedupeCapabilities(buildCapabilities(...))`；这既按物理表去重，又按 canonical key 排序（HEAD diff；保留 helper 见 `acl.ts:1203-1219`）。新 `indexSourceGrantRefs` 仍然是“sourceName 和 physicalTable 两种键，首次注册获胜”。保留 first-insert 规则而更换输入序列，不保留 first-hit 语义。

**可达反例：** 同一连接、同一 schema 的 Manifest 先登记 `a_source → fin.other`，再登记 `z_source → a_source`。Role 的 prefix selectors 先 `z_`／East，再 `a_`／West。prefix 只匹配 sourceName，因此两个不同物理表可独立得到这两个 grant（`acl.ts:1049-1054`），编译结果顺序为 z、a。当前读取器接受 bare physical table 字符串（`acl.ts:443-460`；`source-name-registry.ts:110-115`）。

- 旧 canonical 序列先 a 后 z；grant 索引的 `(warehouse, fin, a_source)` 为 **West**。
- 新序列先 z 后 a；z 的 physical alias 抢先注册同键，变成 **East**。
- 源码函数差分探针复现 `old=West, new=East`。Manifest 中 a 先登记，runtime table 索引也能将 a_source 解析为 a 本身（`row-policy-preview.ts:720-731`、`row-policy-preview.ts:417-431`）；不是只存在于未被查询的索引键上。

此外，同 Role 的多个 `all` source 别名指向同物理表时，旧 capabilities 仅留下首个别名，新投影则全部留下。它会改变 grant 索引键集合，进而改变 impact 的 Agent 归因（`row-policy-preview.ts:535-547`），不仅是展示 grant 先后变化。

**补丁建议：** `acl.ts / capabilitySourceRefsFromRole` 在不展开 tool 元组的前提下，重现单 Role 的物理身份折叠、实际 grant 合并及 canonical 顺序；然后交给现有的双别名 first-insert 索引。不要用一个简单的 `sources.sort(...)` 代替物理去重，也不要假定“每个 sourceName 唯一”就代表“物理表唯一”。

### H-01｜高：releaseFieldCatalogs 没有释放 field catalog 主体和 Manifest 文档

**位置：** `webui/server/proxy/row-policy-preview.ts:701-702`，`createRowPolicyPreviewWindow.releaseFieldCatalogs`。

该方法只 `catalogBySource.clear()`。同一个 window 仍持有 `catalogPhase` 和携带它的 role memo（`row-policy-preview.ts:659-668`）。真实缓存链为：

```text
session.window.catalogPhase.entries
  → Promise<CachedCatalog>
  → catalog
  → columns / measures Set

session.window.catalogPhase.files
  → Promise<ResolvedManifestFile>
  → tables / tableIndex
```

证据：`row-policy-catalog.ts:272-289`、`row-policy-catalog.ts:887-900`、`row-policy-catalog.ts:830-855`、`row-policy-catalog.ts:508-522`、`row-policy-catalog.ts:579-585`。外层 provenance 返回的 `catalog` 就是缓存 entry 的同一引用（`row-policy-catalog.ts:1024-1039`）。

纯内存所有权探针提取实际 window、phase、缓存及 provenance 函数，仅将 catalog 构建器替换成无 I/O 的固定对象：调用 release 后 `phase.entries.size` 仍是 `1`，`retained.catalog === result.catalog` 为 `true`。所以清掉的是外层 wrapper 和索引，不能据此声称 field Set／parsed Manifest 已可回收。

**等级边界：** 这是已证实的释放范围不足；未测字节数和 RSS，不能据此断言响应省略等其余优化完全无效，因此列高而非把全补丁判为“内存无效”的阻塞。

**补丁建议：** `row-policy-preview.ts / createRowPolicyPreviewWindow、traverseSessionTables` 先明确完整 phase 的消费者和释放点，再实现真实的重对象释放／紧凑保留。不能只在 digest 密封后清空 `catalogPhase.entries/files`：Agent 个人约束随后仍经同一 phase 绑定字段（`acl.ts:3581-3583`；`agent-constraints.ts:297-301`），共享保存窗口后面还会运行 governance gate 与 compile-input digest（`roles.ts:2532-2572`）。须保留其所需的同快照事实，或先完成相关验证，避免释放后重读导致 digest 与绑定所用内容漂移。需要调整底层 catalog 生命周期时，应把该辅助文件纳入后续修复范围。

### M-01｜中：merge helper 仍在峰值上保留 Tools×Sources 项

**位置：** `webui/server/proxy/acl.ts:1139-1159`，`mergeCapabilitySourceRefs`。

它为每个 source 创建 `Map<tool, RowGrant>`，并遍历全部 tools 插入。返回值虽只有 S 个 refs，内部仍有 S×T 个 Map 项；scoped grant 的跨 Role 合并还会为各 tool 分配谓词／arms 数组（`row-policy.ts:506-514`）。

用提取的实际 helper、2800 个 source、实际六个 DataPlane 工具及只计数的 Map 子类运行：返回 2800 refs，但期间创建 2800 个 tool Map、写入 **16800 个不同 tool 项**。所以只能证明取消了 capabilities 元组对象，不能证明 helper 已无 Tools×Sources 的时间／临时空间维度。当前 DataPlane 集合为六个工具（`acl.ts:144-151`）；本项不推定实际 RSS 必然超阈值。

**补丁建议：** `acl.ts / mergeCapabilitySourceRefs` 在修正 B-01 的物理身份语义后，可先求每个物理身份实际存活的最小 tool，再只归并该 tool 的贡献与首个身份；最终仍须重现 canonical 取首规则和 OR 顺序。验证输出等价后，再用分配计数及峰值内存确认收益。

### M-02｜中：新增测试没有锁住旧代数、真实分配上界与坏 catalog 分支

**位置：** `webui/server/__tests__/row-policy-preview-compact.test.ts:482-555`。

第一条新测试只检查单 Role、单表的最终 `sourceRefs.length=1` 和没有 `capabilities` 属性（`:522-528`）。它没有触发 `resolvePreviewAgentFinalRows` 的多 Role merge，没有观测中间分配，即使先构造再丢弃笛卡尔数组也能满足断言。声明的三个工具中 `lucy_catalog` 实属 Meta，实际只有两个 DataPlane 工具（`acl.ts:144-168`）。

第二条只比较同一新实现的 full 与 confirmationOnly 摘要和覆盖集（`:531-555`）。这是有价值的模式对齐检查，但 session 在遍历前已计算各 digest（`row-policy-preview.ts:878-885`）；full 与 compact 共享同一个错误投影时仍会一致。它不能充当与旧权限代数等价的 oracle，也没有断言 catalog 主体实际被释放。

现存测试另有 grantless 拒绝、strict full／compact 验证和 Role 删除接受规则（该测试文件 `:328-418`、`:422-477`）；这些覆盖不能抹掉，但其 fixture 仍是单表、相同 `lucy_query`、健康 catalog（`:42-88`）。

**最小补测建议（同测试文件及相应现有测试槽）：**

| 对抗场景 | 必须断言 |
|---|---|
| 同 source、多个 Role 的工具集合相同／相交／不相交，含 all、角色反序 | 对旧 build→dedupe→FinalRows 的独立期望；最小 tool、OR arms／digest、错误均一致 |
| 不同 sourceName 指向同 physicalTable；单 Role／跨 Role；bare physical alias 与另一 sourceName 碰撞 | B-01／B-03 的键集合、首个身份、grant、个人约束结果和 impact Agent 集合 |
| Meta-only、DataPlane 全被 deny、纯 ops 配置带声明 sources | 不贡献数据 grant；无虚假受影响 Agent；无新增数据行限制拒绝 |
| OR arms 16／17、单 arm 谓词 32／33、个人约束冲突 | 与旧链相同的成功／失败、firstRejection，以及 strict 的 preview_failed 优先级 |
| capability unknown、不支持、Manifest resolve/read/parse/catalog 失败、overlay 失败 | full／compact 接受结果、失败快照和 compileInputsDigest 一致；保留原有 all-grant 的实际接受规则 |
| confirmationOnly、strict compact、普通 full；共享 window 后续读取 | compact 不重探测展示摘要；full 不误释；释放后不破坏个人字段绑定和同快照语义；检验重对象实际可达性 |
| capability 数量 0／512／513；兼容旧响应仅有数组 | 数量与数组省略边界正确，RoleDetail 显示 0／512／513；前台浏览器＋即时计时另留证据 |
| source 数量和 DataPlane tool 数量分别增长 | 同时观测 candidate 编译与 Agent merge 的真实分配；不能只数输出 refs |

**补丁建议：** `row-policy-preview-compact.test.ts` 添加旧链独立 oracle 和上述最小反例，先让 B-01～B-03 用例在修前失败，再验证实施补丁。对 RSS 的最终主张另补 Docker Day-0 宽 Role 与重叠预览实测，记录数据量、峰值、耗时和是否发生替换；本次未执行这些检查。

## 4. 逐文件／其余风险裁定

| 文件／风险 | 裁定及证据 |
|---|---|
| `acl.ts` | **不通过。** B-01～B-03 改变权限投影语义；M-01 仍有乘工具的中间结构。普通唯一 source 的按 tool OR／取首已核对相同，不能将局部通过扩展到别名输入。 |
| `row-policy-preview.ts / compileCandidateRoles、computeCompleteImpact` | **受 B-02／B-03 阻塞。** refs 既用于 limit，也用于 impact 和展示归因（`:535-547`、`:1014-1026`、`:1354-1359`）；二者共享同一错误索引只能保证内部一致，不能保证与运行时一致。 |
| `row-policy-preview.ts / skipCatalog` | **当前未发现伪状态污染接受判定或 digest。** `loaded/supported` 仅放在临时 `tableOutcome.catalog`（`:1296-1328`、`:1362-1369`）；后续错误分支只读 roleFailure、grant 和 Agent 计算结果（`:1372-1449`）。`previewOutcomeAcceptsConfirmation` 只读 preview／删除时 no_applicable_grant（`:1709-1715`）；compact sink 不返回 catalog（`:1533-1549`）。digest 在此之前由真实读取生成（`:858-885`），保存路径仍依次比较 baseline、compile inputs、impact、candidate 和覆盖集（`:1837-1939`）。没有把假 loaded 当作新的权限依据。当前 all-grant 即使 catalog 不可用也可能接受的行为在本 diff 前就存在，不能归罪于本补丁。建议随生命周期修正把摘要建模为“不需要”，避免再构造虚假事实；这不是新增独立阻塞。 |
| `row-policy-preview.ts / release 时机、full display` | **没有发现普通 full 路径误释。** confirmationOnly 在 session 返回后才释放（`:1572-1594`），strict 仅 `retention === compact` 才释放（`:1792-1815`）；full 仍真实读取摘要（`:1461-1473`）。已发现的是 H-01 的主体未释放。若修为真正释放，必须重新核对后续个人约束及共享窗口，不能沿用“digest 密封即可”的假设。 |
| `admin/roles.ts` | **数量／省略边界正确，编译峰值未获证明。** `<=512` 保留数组，`>512` 省略；两路都返回真实 `capabilityCount` 和 digest（`:201-228`）。该 helper 也用于 Role `_preview` 与写后响应，不只 GET（如 `:3901-3908`、`:3074`）；因此后续接口回归测试应覆盖这些调用。权限的内部 capabilities 仍完整存在，未发现这项响应裁剪直接放宽权限。 |
| `RoleDetail.tsx` | **0 值回退正确。** `capabilityCount ?? capabilities?.length ?? 0`（`:588-590`）保留数字 0；没有 `||` 或条件渲染吞掉 0。无 count 的旧响应仍可使用数组长度。仅作源码和表达式探针验证，未主张浏览器通过。 |
| `src/lib/types.ts` | **未发现类型合同新增缺陷。** count 和 capabilities 均为可选（`:1305-1313`），兼容新省略响应及旧响应；可选性不代表其他接口也开始省略数组。 |
| `row-policy-preview-compact.test.ts` | **覆盖不足，见 M-02。** 保留已有正常、grantless、删除及 strict 对齐覆盖的评价；本次没有运行这些测试。 |

## 5. 建议的最小修正顺序

1. **先补独立 oracle 和三个失败反例。** 以当前运行时的 build→物理 dedupe→tool／canonical 排序→source 取首为基准，覆盖 B-01～B-03、零工具及个人约束，先固定可观察语义。
2. **修 `acl.ts` 两个投影 helper。** 优先补零 DataPlane 门槛，再恢复物理身份合并、首个 source 元数据及 canonical 顺序；同步验证 `compileCandidateRoles`、impact、Agent FinalRows 的一致性。继续保持预览不生成全量 capabilities 的目标。
3. **再修内存生命周期与中间分配。** 在 B-01 的正确身份上消除不必要的按 tool Map 项；为 catalog 画清 window、phase、Role memo、个人约束和保存窗口的全部持有关系，确定重对象的最后消费者后再释放。不可直接清底层 phase 然后让约束重新读盘。
4. **补 full／compact 坏输入与响应边界回归。** 验证错误优先级、删除接受、真实 digest、full 摘要和共享 window 后续消费者；覆盖 count 0／512／513 及旧响应兼容。
5. **最后做 Docker 场景的性能与页面取证。** 宽 Role GET、full 预览、confirmationOnly、strict compact、两次重叠预览分别记录峰值与耗时；RoleDetail 做真实前台浏览器＋即时计时。只有这些证据才能支持“RSS 不再触发替换”和“合法用户仍能预览／保存”的结论。

## 6. 最终判定

**退回。** 三个阻塞项均有当前源码链和实际函数差分支持，属于预览与现行运行时之间的语义偏离；即使 full／compact 摘要相同，也不能抵消。当前没有证据认定生产运行时权限已被本补丁直接放宽，但管理预览、个人约束绑定和保存前确认不能接受不同的权限投影。

RoleDetail 的 0 值及 512 省略边界通过静态核验；`skipCatalog` 暂未发现污染 confirmation 的现行路径；普通 full 没有误释。catalog 主体释放及总体 RSS 收益仍未完成验证。实施代理应按上述顺序修正，再提交新的代码与验证证据复审。
