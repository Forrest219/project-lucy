# Batch 0 宽 Role 预览替换修复：B-04 快速复审（二修）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Codex CLI |
| 结论 | **通过** |
| 裁定范围 | **B-04 已闭合；抽检 B-01／B-02／B-03 仍闭合。** 本结论仅覆盖这四项正确性问题 |
| 新阻塞 | 无 |

## 1. 审阅基线与限制

- 分支：`lucy-v0.40`；HEAD：`94435e474821de5342a5fc3224b9501a2075de8a`。审阅当前未提交工作树；范围外已有修改不纳入裁定，不代改、不回滚。
- 指定范围：`webui/server/proxy/row-policy-preview.ts`、`webui/server/proxy/acl.ts`（抽检）、`webui/server/__tests__/capability-source-refs-projection.test.ts`。上两轮审阅文件仅作问题清单；闭合依据为当前源码和本轮执行结果。范围外 catalog／个人约束源码及现有测试只用于确认消费者、缓存机制与回归。
- 本轮只写本审阅文件；未改运行代码、测试、配置，未 commit／push。测试和探针使用临时合成项目；探针结束已删除其目录。
- 已执行定向 Vitest、真实模块／临时 Manifest 漂移探针和 diff 格式检查。未执行全量测试、完整 typecheck／build、Docker Day-0 RSS／替换阈值压测、MCP 或真实前台浏览器＋即时计时。本结论不等于 WebUI PASS、UAT PASS、内存目标完成或可上线。

审阅对象的 Git blob SHA-1：

| 文件 | Git blob SHA-1 |
|---|---|
| `webui/server/proxy/row-policy-preview.ts` | `5ae2363c81b3c630abebac9ad92a08c43d183b66` |
| `webui/server/proxy/acl.ts` | `265fd48e7e719db809f5a01680e437fa8e606b1a` |
| `webui/server/__tests__/capability-source-refs-projection.test.ts` | `9ac52fb53e8507cb2ba0fdc35d8e935008c6a19d` |

后两者与一修后复审记录的 blob 相同；本轮仍抽读关键实现并重新运行测试，没有仅凭历史裁决沿用结论。

## 2. B-04：已闭合

**当前补丁消除了“遍历前清空 phase → 约束重读新内容，而 digest 留在旧内容”的链条。**

1. `releaseFieldCatalogs` 现在只有 `catalogBySource.clear()`，没有清理 `catalogPhase.entries`／`files`；window 仍把同一 phase 交给 role compile memo（`webui/server/proxy/row-policy-preview.ts:661-670`、`:703-705`）。这保留了字段 catalog 与 Manifest 的原引用。
2. confirmationOnly 先 `await observeSessionTables(...)`，随后仅在 `!request.window` 时 release（`webui/server/proxy/row-policy-preview.ts:1591-1601`）。strict compact 同样先完成遍历，随后仅在 `!params.window` 时 release（`:1812-1821`）。普通 full 路径未新增 release（`:1610-1611`、`:1813`）。
3. session 的编译、catalog 摘要及 `compileInputsDigest` 先使用该 window（`webui/server/proxy/row-policy-preview.ts:846-887`）；Agent 遍历把同一 `window.catalogPhase` 传给 `resolvePreviewAgentFinalRows`（`:1260-1266`），后者将其传给个人约束编译（`webui/server/proxy/acl.ts:3640-3646`）。字段绑定仍读取 phase catalog（`webui/server/proxy/agent-constraints.ts:297-302`）。
4. 底层 `cachedCatalogEntry` 在 phase entry 命中时直接返回原 Promise；Manifest file memo 也只在 miss 时读取（`webui/server/proxy/row-policy-catalog.ts:887-900`、`:579-585`）。当前 release 不再制造这两处 miss。因此 wrapper 即使重新建立，也不能通过本次 release 换成另一份已缓存源的字段内容。
5. caller-owned window 的两条入口均跳过 release，保留后续消费者需要的 wrapper 与 phase。探针在入口结束后继续调用 `fieldCatalogFor`、并用同一 window 再建 session，确认没有重读且 digest 保持一致，见 §4。没有把该探针扩大解释为完整保存路由／governance gate 已验。

本轮重放了上轮反例：Role 依赖 `region`，Agent 个人约束依赖 `category`；session 密封后从临时 Manifest 删除 `category`。full 与 compact 均成功使用原快照，三条已建 window 的物理读数均保持 **1**；新的 window 则读到新内容、digest 改变并以 `row_policy_field_unresolved:unknown` 拒绝。故不是通过忽略字段变化或跳过约束验证来消除差异。

## 3. B-01～B-03：抽检仍闭合

| 问题 | 当前源码证据与本轮抽检 |
|---|---|
| B-01：跨 Role 物理别名合并 | `mergeCapabilitySourceRefs` 仍按 Role → tool → source 遍历，以 tool＋connection＋physicalTable 建桶，保留首身份并按原顺序 OR，随后按 tool／canonical 排序并对 connection＋sourceName 取首（`webui/server/proxy/acl.ts:1158-1200`）。与保留的旧 build／dedupe 链对应（`:1204-1243`）。测试显式断言同物理表的 alias_a／alias_z 只保留 `alias_a → all`（`webui/server/__tests__/capability-source-refs-projection.test.ts:58-75`），本轮通过 |
| B-02：零 DataPlane 工具 | 单 Role 在零工具时返回空 refs，多 Role 跳过该 Role（`webui/server/proxy/acl.ts:1108-1109`、`:1159-1160`）。测试检查两条 helper 与 classic oracle 均为空（`webui/server/__tests__/capability-source-refs-projection.test.ts:78-87`），本轮通过。此项为编译产物门槛抽检，不声称新增了真实 Meta-only／全 deny 配置端到端覆盖 |
| B-03：单 Role 物理折叠与排序 | 单 Role 仍按 connection＋physicalTable 合并、保留首身份及 OR 顺序，再按 canonical key 排序（`webui/server/proxy/acl.ts:1117-1136`）。测试保留 z／a 反例，比较 classic 结果并显式断言顺序为 a、z 以及首 grant 为 West（`webui/server/__tests__/capability-source-refs-projection.test.ts:90-106`），本轮通过 |

本轮没有发现这三项修复被二修撤销；没有重跑上轮 5,000 组差分，也不将历史运行数冒充本轮结果。

## 4. 本轮补充验证

### 定向测试与格式检查

```text
cd webui
./node_modules/.bin/vitest run --maxWorkers=1 \
  server/__tests__/capability-source-refs-projection.test.ts \
  server/__tests__/row-policy-preview-compact.test.ts \
  server/__tests__/row-policy-catalog-phase.test.ts \
  server/__tests__/row-policy-patch-window.test.ts
```

结果：**4 个文件、15 条用例全部通过，退出码 0**。这包括已有 compact／full 对齐、phase 新鲜度和 patch window 回归；不等于新增了持久化的 B-04 漂移测试。

- 两个源码文件 `git diff --check -- …`：退出码 0。
- 新增 projection 测试 `git diff --no-index --check /dev/null …`：退出码 1，无空白错误诊断；该命令比较空文件与新增内容，存在差异。审阅文件同项检查结果相同。未把此退出码记为 0。

### 真实模块漂移探针

本机 Node `v24.14.1`，通过 `node --import tsx --input-type=module` 的 stdin 导入当前真实模块；临时项目只有合成 MySQL 连接配置、单表 Manifest、一个 scoped Role 及一个带个人约束的 Agent。没有替换业务 loader，没有连接真实数据库。

| 场景 | 断言与实际结果 |
|---|---|
| 密封后删除 category；full 对比 compact | full 接受，compact 接受；原 digest 不变，各 phase 的 Manifest 物理读取均为 1 |
| 删除后显式清 wrapper、再次读取并遍历 | 返回的 `catalog` 与清理前为同一对象，内容摘要相同；个人约束接受；物理读取仍为 1。此额外防御探针不代表产品仍在遍历前调用 release |
| compact 遍历后 release | `phase.entries.size=1`、`phase.files.size=1`，物理读数仍为 1；保留快照而非清空后重新填充 |
| 新建独立 window 读取已删除字段的 Manifest | digest 改变；个人约束拒绝，reason=`row_policy_field_unresolved:unknown` |
| caller-owned confirmationOnly | 在 `fieldCatalogFor` 已取得原快照、返回给 session builder 前写入变更；入口接受；release 调用数 0；后续同 window catalog 仍含 category，再建 session 的 digest 不变；物理读数 1→1，外层 fieldCatalogReads 保持 1 |
| caller-owned strict compact | 同样在取得原 catalog 后注入变更；校验原 confirmation 成功；release 调用数 0；后续读取及再建 session 的 digest 保持原快照；物理读数 1→1，外层 fieldCatalogReads 保持 1 |

探针只操纵临时文件和传入 window 的观测包装方法，未修改运行源码。它验证确定性窗口中的同快照绑定及共享 window 保留，不是生产竞争、实际保存提交或性能验证。

## 5. 保留边界与非阻塞建议

- **H-01 未因本轮关闭。** 当前明确只释放外层 wrapper；field Set／parsed Manifest 仍由 phase 持有（`webui/server/proxy/row-policy-preview.ts:661-670`、`:703-705`；探针亦确认 entries／files 均保留）。这是恢复正确生命周期的最小修正；不能叙述为 catalog 主体已主动释放或 Day-0 RSS 目标已达成。
- 原 M-01／M-02 不在本轮关闭范围：多 Role 中间结构仍按 tool＋physical 建桶（`webui/server/proxy/acl.ts:1158-1185`）；projection 文件仍是四条测试，摘要仅比较身份及 grant kind／digest（`webui/server/__tests__/capability-source-refs-projection.test.ts:47-54`、`:57-123`）。本轮探针没有成为仓库内长期回归，建议后续将 B-04 的漂移及 caller-owned 场景纳入现有测试槽。
- 两处注释还在描述遍历前已释放 digest cache（`webui/server/proxy/row-policy-preview.ts:1126-1129`、`:1295-1297`），与现实现不符。建议随下一次允许的源码维护同步文案；不影响本次基于实现和探针的闭合判断。

**最终裁定：通过。B-04 已闭合，B-01～B-03 抽检仍闭合；其余历史内存／测试缺口保持原证据边界。**
