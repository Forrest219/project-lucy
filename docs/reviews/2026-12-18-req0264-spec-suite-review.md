# REQ-0264 Spec 套件评审记录（S1 草案）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · S1 草案评审（独立只读复核） |
| 评审对象 | [Spec](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md) · [Plan](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md) · [UAT suite](../qa/uat/suites/ops-schema-manifest-mcp/suite.md) · [需求正文](../backlog/entries/REQ-0264-ops-schema-manifest-append-and-semantic-read-mcp.md) · 三台账与 `suite-faces.json` 登记 |
| 评审基线 | `docs/v044-t1-t2-spec-hardening` @ `1156bfb4`；工作区另有其他条目未提交改动，本评审未触碰、未代改 |
| 评审方式 | 文档与只读代码核对；运行文档门禁；未启动 Docker、未执行产品 UAT、未改运行代码、未操作客户实例 |
| 总体裁决 | **BLOCKED（4 项 P0、13 项 P1、10 项 P2）**；维持 S1，不进入 S2 终稿确权，当前不建议给开发授权 |

## 1. 结论摘要

合同方向成立：以 `gov_*` 规范名补齐「读单表语义 → create-only 追加新表 → 既有 `lucy_ops_source_import` 更新」的无头运维链路，与 MCP 总纲 v0.10 §4.5 的版本切分一致；授权模型（逐目标完整 grant、读写分授、禁止跨 grant 拼接）也与 `matchOpsGrantForTarget` 的现行实现同源。

但当前稿还不能直接进入 S2。阻断点集中在**「直接复用 P1-90」这句话与现有代码事实不一致**：

1. P1-90 的请求合同是单表 `{ table, yaml, dryRun }`，不是 Spec 写的 `tables[]` 结构化数组；多表原子性、字段白名单与错误码均未定义。
2. `writeSchemaManifestAppend` 在锁内只重跑写入门禁，不重读 Manifest、不重做 create-only 判定；SC-06 的「预演后 Manifest 变化则拒绝且零业务写入」没有落地路径，存在丢失更新。
3. 审计来源在模块内硬编码为 `schema_manifest_append_api`；SC-08 的 `source=mcp` 无法通过在外部包装实现。
4. SC-03 的 `history` / `diff` 版本来源未定义：`table-yaml-history` 只覆盖 per-table overlay，P1-90 明确不创建 Manifest 版本快照。

另有一项登记矛盾（P1-13）：`suite.md` 已落盘并声称「套件初稿已登记」，但 INDEX、`suite-faces.json`、`e2e-ledger.md` 均无对应行，Spec 又写「待开发授权后建套件」。

## 2. P0 阻断项

### P0-1 入参合同与 P1-90 不一致，多表原子性未定义

- 位置：Spec §2.1 入参规范（[52](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L52)）、§3 伪代码（[95](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L95)）、SC-04／SC-05／SC-06（[114](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L114)）。
- 代码事实：P1-90 端点只接受顶层 `{ table, yaml, dryRun }`（[P1-90 Spec:95](../specs/lucy-20261125-schema-manifest-table-append-spec.md#L95)）；`planSchemaManifestAppend` 用 `extractTableNode(yaml, table)` 抽单表节点（[schema-manifest-append.ts:138](../../webui/server/schema-manifest-append.ts#L138)）；`writeSchemaManifestAppend` 一次只写一张表（[schema-manifest-append.ts:230](../../webui/server/schema-manifest-append.ts#L230)）。
- 后果：若按 Spec 的 `tables[]`（每项 `table_name`／`columns`）实现，MCP 层必须新增「结构化列 → YAML」序列化器和 `TABLE_KEYS` 白名单校验，已不属于「直接复用」；若按 P1-90 的 `{ table, yaml }` 实现，则 Spec 的入参描述与 SC-04「新表落盘」的多表语义不成立。多表时的部分成功、回滚、`plan_id` 粒度也未定义，SC-05／SC-06 的「零业务写入」无法判定。
- 建议：二选一并写死。推荐直接透传 `table` + `yaml` + `dry_run`（与 P1-90 字节级同合同），明确「单次一张表」；若确需批量，另立原子性合同（全成或全拒）并补齐 `TABLE_KEYS`、`OVERLAY_ONLY_KEY`、`TABLE_NAME_MISMATCH`、空节点、YAML 解析失败等错误面。

### P0-2 锁内权威复核缺失，create-only 存在丢失更新

- 位置：Spec SC-06（[116](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L116)）、§3「acquire ops lock → reload authoritative grant & manifest before-image」（[98](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L98)）；Plan 步骤 3（[30](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md#L30)）。
- 代码事实：`writeSchemaManifestAppend` 在 `withPublishCoordinator` 内只重跑 `runSourceWriteGates`（[schema-manifest-append.ts:240](../../webui/server/schema-manifest-append.ts#L240)），没有重读 `_schema/<schema>.yaml`、没有重新判断表是否已存在，直接写入预演时算出的 `plan.proposedYaml`；`openPromotingContentRelease` 的 `expectedNewDigest` 是新内容摘要，不是 before-image CAS（[semantic-assets.ts:1628](../../webui/server/semantic-assets.ts#L1628)）。
- 后果：预演后若有其他写者新增同名表或修改 Manifest，本次提交会覆盖对方变更；「create-only」和 SC-06 的「提交拒绝且零业务写入」均不成立。现有 REST 端点同样存在该窗口，但 REQ-0264 把它写成了 MCP 的硬承诺。
- 建议：在 ops 锁内重新执行 `planSchemaManifestAppend`（或新增「按当前磁盘内容重算 + before-image hash CAS」入口），把重算后的 before-image 摘要与 `confirm_digest` 比对；补并发写者负控（预演后插入同名表、预演后修改其他表节点）与丢失更新断言。Plan 步骤 3 必须点名该结构与新增入口。

### P0-3 审计来源硬编码，SC-08 的 `source=mcp` 无落地路径

- 位置：SC-08（[118](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L118)）、§2.1 回执与审计（[54](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L54)）。
- 代码事实：`writeSchemaManifestAppend` 两处审计写入都硬编码 `source: "schema_manifest_append_api"`（[schema-manifest-append.ts:287](../../webui/server/schema-manifest-append.ts#L287)、[299](../../webui/server/schema-manifest-append.ts#L299)），`changeType` 也固定为 `semantic_table_append` / `semantic_table_append_terminal`。
- 后果：MCP 工具在外部无法改写已落盘的审计来源；SC-08 要求记录 `source=mcp`、`actor`、`delegated_from`，并禁止伪装 `ui_admin`，当前只能得到 `schema_manifest_append_api`。`auditedWriteFile` 的 `actorType` 也由调用方决定（[config-audit-write.ts:87](../../webui/server/admin/config-audit-write.ts#L87)），需要一并定义。
- 建议：给 `writeSchemaManifestAppend` 增加审计上下文参数（`source`、`changeType`、`actorType`，缺省保持现有 REST 行为），Plan 步骤 3 列出签名变更与 REST 回归；补 SC-08 的 `config_change_log` 与 `/admin/ops-steps` 双表断言。

### P0-4 `history` / `diff` 的版本来源未定义，Manifest 无版本快照

- 位置：SC-03（[113](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L113)）、§2.2 支持视图（[58](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L58)）。
- 代码事实：`table-yaml-history` 只快照 `semantic-layer/<conn>/<table>.yaml`（per-table overlay），保留 5 版（[table-yaml-history.ts:18](../../webui/server/table-yaml-history.ts#L18)）；P1-90 明确「追加属 Manifest 新增表操作，不创建既有表编辑的 `TableYamlVersionSnapshot`」（[P1-90 Spec:102](../specs/lucy-20261125-schema-manifest-table-append-spec.md#L102)、[schema-manifest-append.ts:228](../../webui/server/schema-manifest-append.ts#L228)）。
- 后果：`detail` 同时承诺 Manifest 片段与 overlay，但 `history` / `diff` 没有说明版本来自哪一层。实现者可能新建一套 Manifest 版本存储（与 P1-90 的回滚走 release recovery journal 冲突），也可能只返回 overlay 版本却宣称「表语义历史」；`version_id` / `compare_version_id` 的语义随之不确定。
- 建议：按资产类型写死来源与保留期：overlay 版本 = `table-yaml-history`（5 版）；Manifest 历史 = 只读投影 release／recovery journal，或明确列为「不在本条出口」；`diff` 必须声明比较的是 overlay 版本、Manifest 版本，还是 `candidate_yaml` 与当前内容的只读差异。

### P1-13 测试台登记自相矛盾，三台账勾连缺失

- 位置：Spec 测试台行（[25](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L25)）、suite 元数据（[suite.md:6](../qa/uat/suites/ops-schema-manifest-mcp/suite.md#L6)）。
- 代码事实：`docs/qa/uat/suites/ops-schema-manifest-mcp/suite.md` 已被 git 跟踪并声称「套件初稿已登记」；但 [INDEX.md](../qa/uat/INDEX.md) 无该套件行，[suite-faces.json](../qa/uat/suite-faces.json) 无该套件条目，[e2e-ledger.md](../governance/e2e-ledger.md) 无 REQ-0264 行；Spec 又写「待开发授权后建套件」。
- 后果：测试台 SOT 无法定位该套件；`lint:uat-verdict` 只校验已登记套件，因此「门禁全绿」不能证明登记完整；三台账勾连缺口也不会被机器门禁发现。
- 建议：二选一。若维持 S1 未授权，删除或明确标注该 suite 为未登记草稿，并让 Spec 与之一致；若保留 suite，则同步补 INDEX 行、`suite-faces.json`（`faces`／`tier`／`mip.reason`）、`e2e-ledger.md` 行，并把 Spec／Plan 的「待建套件」改为「已登记、NOT RUN」。同时给门禁补「`docs/qa/uat/suites/*/suite.md` 必须能在 INDEX 找到」的扫描。

## 3. P1 应修项

### P1-1 登记面遗漏：`WAVE_A_OPS_WRITE_TOOL_NAMES`、清单与工具面

- `WAVE_A_OPS_WRITE_TOOL_NAMES` 仍是硬编码两项（[ops-grants.ts:232](../../webui/server/ops/ops-grants.ts#L232)），并有精确相等断言（[control-tool-public-mcp-write.test.ts:390](../../webui/server/__tests__/control-tool-public-mcp-write.test.ts#L390)）。新增 `gov_schema_manifest_apply` 若不加入：Wave-A 双阶段回执不会标注（[ops-tools.ts:770](../../webui/server/ops/ops-tools.ts#L770)）、公开 MCP 写通道回执屏障不会开启（[mcp-proxy.ts:9950](../../webui/server/proxy/mcp-proxy.ts#L9950)）、split test plane 的写工具集合也不会包含它（[start-split-test-plane.ts:312](../../webui/server/runtime/start-split-test-plane.ts#L312)）。
- `admin/mcp-tools.ts` 的 `KNOWN_TOOLS` 目前只列 8 个控制面工具（实际 15 个，[mcp-tools.ts:13](../../webui/server/admin/mcp-tools.ts#L13)），没有任何测试保证它与 `CONTROL_PLANE_TOOL_NAMES` 同源；Plan 的「防清单漂移」目前不成立。
- `docs/SYSTEM_HANDBOOK.md` 的工具面（39 个，[1690](../SYSTEM_HANDBOOK.md#L1690)、[3847](../SYSTEM_HANDBOOK.md#L3847)）与 `docs/user-guide/mcp-reference.html` 需要同步；Plan 未列。
- 建议：Plan 步骤 1 增加上述四处登记与对应测试；删除「防清单漂移」的措辞，或补一条 `KNOWN_TOOLS` 与 `CONTROL_PLANE_TOOL_NAMES` 的集合相等断言。

### P1-2 回执字段名与既有 Wave-A 合同不一致

- Spec 写 `persisted`、`runtime_ack`、`operation_id`、`shadow_warnings`（[54](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L54)）；现有 `annotateWaveAWriteReceipt` 返回 `persisted`、`runtimeAck`、`operationId`（[ops-tools.ts:787](../../webui/server/ops/ops-tools.ts#L787)），append 模块返回 `warnings` 而非 `shadow_warnings`。
- 若按 Spec 字面实现，会新增一套与既有回执消费者不一致的字段；SC-07 的 `runtime_ack` 断言无法直接复用现有测试。
- 建议：明确「复用 `annotateWaveAWriteReceipt`，回执字段保持 `persisted`／`runtimeAck`／`operationId`；告警沿用 `warnings[]`」，或定义归一化层并列出兼容矩阵。

### P1-3 SC-01 的「`*` 通配不可见」与现行可见性实现不符

- `roleOpsToolNames` 对非探针工具只检查工具名（探针才额外检查 `asset_kinds`），不检查 `connections`（[acl.ts:362](../../webui/server/proxy/acl.ts#L362)）。因此一个带 `connections: ["*"]` 的 `lucy_admin` 授权（[roles.ts:1541](../../webui/server/admin/roles.ts#L1541)）在 `tools/list` 仍会列出工具，只是调用时被 `matchOpsGrantForTarget` 拒绝。
- SC-01 的「`*` 通配均不可见」因此不成立；「仅持有效 grant 才可见」也过强——连接不匹配的 grant 仍会列出工具。
- 建议：把 SC-01 拆成「可见性（工具名 + 域）」与「调用授权（工具 + 域 + 连接）」两条，或要求可见性也走连接范围匹配（会影响现有探针合同，需单独评估）。

### P1-4 写后管线的 MCP 合同未定义

- REST 端点写完后的 `reloadCatalog`、`validateSource`、`applySharedSemanticLegality`、`changedFiles`、`nextSteps` 都在路由层（[index.ts:1822](../../webui/server/index.ts#L1822)），不在 `schema-manifest-append.ts`；Spec 的「直接复用 …… 及 `reloadCatalog` 能力」把路由级步骤说成了模块能力。
- SC-04 只承诺「新表落盘、可被复读、可被 import 更新」，但未定义写后校验失败、catalog reload 失败、nextSteps 透出等行为；实现者可能只调模块、跳过校验，导致 MCP 与 REST 的 S5.func 行为分叉。
- 建议：在 Spec 中列出写后管线（写盘 → reloadCatalog → validateSource → applySharedSemanticLegality → changedFiles → nextSteps），并定义任一步失败时的 `persisted` / `runtimeAck` 回执；Plan 步骤 3 同步。

### P1-5 版本漂移：引用的总纲版本落后

- Spec 的「基于材料」写 MCP 总纲 v0.8、OPS 能力地图 v0.3（[13](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L13)），正文与 SC-12 又分别写 v0.9／v0.8（[42](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L42)、[122](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L122)）；现行文件分别是 v0.10 与 v0.5（[MCP 总纲头](../design/design-2026-12-11-mcp-capability-architecture-spec.md)、[OPS 能力地图头](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)）。
- `架构对齐` 字段中的 `MCP Phase 0` 是波次名，不是规则编号；按落盘清单第 24 条应登记可识别的规则／ADR 编号。
- 建议：统一到 v0.10／v0.5，并在 S2 前做一次版本漂移复核；`架构对齐` 改为 `MCP §4.5 · MCP §6.1 · AUTH-02` 等可核对的编号。

### P1-6 `list` 视图的「语义完整度摘要」没有定义

- Spec 只写「列出已纳管表清单与语义完整度摘要」（[58](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L58)），但代码库没有现成的语义完整度指标；`lucy_ops_semantic_inventory` 只返回文件计数（[control-plane.ts:180](../../webui/server/ops/control-plane.ts#L180)）。
- 后果：实现者需要自行发明字段与口径，SC-03 无法写出可打假的断言。
- 建议：删除「完整度摘要」，或定义字段（如表数、有 overlay 的表数、最近发布时间、缺失项计数）与计算来源；若复用 `lucy_ops_semantic_inventory`，需明确不重复实现。

### P1-7 错误码与 P1-90 合同枚举不完整

- P1-90 的错误面包括 `INVALID_SCHEMA_APPEND_BODY`、`SCHEMA_MANIFEST_NOT_FOUND`、`AMBIGUOUS_SCHEMA`、`TABLE_ALREADY_EXISTS`、`TABLE_NAME_MISMATCH`、`OVERLAY_ONLY_KEY`、`SCHEMA_APPEND_UNKNOWN_KEY`、YAML 解析失败（[P1-90 Spec:95](../specs/lucy-20261125-schema-manifest-table-append-spec.md#L95)），REQ-0264 的 SC-05 只列了 3 项。
- `not_found`（[SC-03](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L113)）与现有 `SOURCE_NOT_FOUND` / `SCHEMA_MANIFEST_NOT_FOUND` 也不一致。
- 建议：在 Spec 中增加「错误码映射表」（MCP 错误码 ↔ P1-90 错误码 ↔ 退出行为），并明确 1/2/3 段物理表名、大小写归一化、多义 Schema 的判定顺序。

### P1-8 体积上限、分页边界与 `candidate_yaml` 输入限制未定义

- SC-03 只写「超限诚实截断」与 `limit` / `cursor`（[62](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L62)），没有字节上限、最大页大小、cursor 是否不透明、截断时是否保留结构。
- `candidate_yaml` 只写「仅 `diff` 视图可选」，没有大小上限、YAML 深度／别名限制（代码库已有 `lint:yaml-alias` 约束）、是否允许包含 `expr` / `role` 等 overlay-only 键。
- 建议：给出具体常量（如单次返回 ≤ 256 KiB、`limit` 默认／上限、`candidate_yaml` ≤ 64 KiB），并说明超限时返回 `truncated: true` 还是拒绝。

### P1-9 MIP 分类与 `suite-faces.json` 登记

- suite 写 `mip exempt`（[suite.md:8](../qa/uat/suites/ops-schema-manifest-mcp/suite.md#L8)），理由「不主张问数热路径性能」；但追加会触发全量 `reloadCatalog`，属于共享 catalog 缓存失效，按 MIP 表应至少按「普通 MCP 功能」做局部计时对照，或明确论证为何属于「管理配置」豁免。
- `suite-faces.json` 没有该套件条目，`mip.reason` 无处登记；`tier: strict` 也没有登记。
- 建议：在 `suite-faces.json` 登记 `faces: ["mcp", "api"]`、`tier: "strict"`、`mip: { status: "exempt" | "local", reason: ... }`；若坚持 exempt，需写出「reloadCatalog 不改变既有查询执行路径」的边界与负控。

### P1-10 Plan 的路径与函数名错误，登记步骤遗漏

- Plan 写 `proxy/mcp-proxy.ts`、`proxy/acl.ts`（[32](../plans/lucy-20261213-ops-schema-manifest-append-and-semantic-read-plan.md#L32)），实际路径是 `webui/server/proxy/...`；伪代码写 `appendTableToSchemaManifest()`（[100](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L100)），实际导出是 `planSchemaManifestAppend` / `writeSchemaManifestAppend`。
- Plan 步骤 1／3 未列 `WAVE_A_OPS_WRITE_TOOL_NAMES`、`control-tool-public-mcp-write.test.ts`、`start-split-test-plane.ts`、INDEX／suite-faces／e2e-ledger／handbook 的登记。
- 建议：修正路径与函数名；把上述登记项写进步骤 1／3／4，并把「文档形态与术语门禁通过」改为「本清单逐条勾销」。

### P1-11 工具元数据与表级授权边界未定义

- `OpsToolSpec` 需要 `title`、`description`、`managedAssetKinds`、`connectionScoped`、`ownerOnly`、`write`、`atomicity`（[control-plane.ts:35](../../webui/server/ops/control-plane.ts#L35)）；Spec 只给了 `asset_kinds`、`connectionScoped`、`write` 三项，未定义 `ownerOnly`、`probe`、`atomicity`、`title` / `description`。
- Spec 背景写「授权连接下某张表」（[40](../specs/lucy-20261213-ops-schema-manifest-append-and-semantic-read-spec.md#L40)），但 `OpsGrant` 只有连接域，没有表级范围（[ops-grants.ts:23](../../webui/server/ops/ops-grants.ts#L23)）；实际能力是「连接内全表可读」。
- 建议：补齐元数据默认值（写工具 `ownerOnly: false`、`probe: false`、`atomicity: batch_all_or_nothing`）与 `title` / `description` 文案；把「表范围」改为「连接范围」，或明确表级范围不在本条。

### P1-12 「无头闭环」仍需人工 reindex／enabled-tables

- P1-90 写后返回 `nextSteps: ["PUT /api/connections/<conn>/enabled-tables", "POST /api/semantic-assets/reindex"]`（[P1-90 Spec:102](../specs/lucy-20261125-schema-manifest-table-append-spec.md#L102)）；`reloadCatalog` 只刷新 Lucy catalog，不重建 KTX SQLite 索引。
- Spec 的「无头语义运维闭环」没有说明这两步仍由运维执行（`gov_runtime_reload` 在 v0.45.0），SC-04 只承诺文件级复读与 import 更新。
- 建议：在「本条承诺」或「不在本条出口」中明确：新表对 `sl_search` 可见仍需 reindex；enabled-tables 仍需显式操作。避免把「文件可读」写成「Agent 可检索」。

## 4. P2 建议项

- **P2-1**：suite 只有 35 行，缺 `cases.md` / `fixtures.md` / 「必做／可选」/「边界」/「环境档位」小节；对比 [REQ-0284 suite](../qa/uat/suites/orderby-alias-error-envelope/suite.md) 的可执行度差距明显。
- **P2-2**：用例方法不可执行——`dry_run: true` 的「零磁盘写入」需定义快照／哈希方法；锁内变更需定义并发注入；`reloadCatalog` 失败需定义故障注入；SC-09 需定义对照 Explorer 的黄金题集；SC-10 需把首次／扩权／重授三组拆成子用例。
- **P2-3**：R0 只有「目标连接」一个夹具，跨连接负控（SC-02）需要第二条连接与同名表。
- **P2-4**：术语「系统运维职责包」「Ops 站点角色」不是标准词；现行模板是 `lucy_ops_probe_reader` / `template_ops_observer`（[role-templates.ts:225](../../webui/server/admin/role-templates.ts#L225)）。
- **P2-5**：SC-12 要求入参 `snake_case`，但 `tables[].columns` 是业务负载；按 MCP §6.1 应明确「列名／类型不做递归改写」。
- **P2-6**：Plan 风险表缺「全量 `reloadCatalog` 在万表规模下的耗时」「新表短名与既有表冲突导致 `source_ambiguous`」两项。
- **P2-7**：`gov_source_semantic_get` 的 `list` 与 `lucy_catalog` / `lucy_ops_semantic_inventory` 的能力重叠未按 MCP §4.4 拆并法则说明；建议补一段「为何按授权边界拆分」。
- **P2-8**：SC-05 的「完整继承 P1-90 合同」只列 3 项，建议改为「P1-90 SC-01–08 全量继承，其中 X／Y 由 SC-11 回归」。
- **P2-9**：suite 的「必做面」写 `API` 但未说明 API 面具体指哪条 REST 回归；`tier: strict` 只在 suite 内出现，未进 `suite-faces.json`。
- **P2-10**：`dry_run` 默认 `true` 与「提交必填 `plan_id` / `confirm_digest` / `idempotency_key`」的互斥关系建议写成状态机（缺 `dry_run: false` 一律预览；`dry_run: false` 缺任一提交字段 → 明确错误码）。

## 5. SC 可验收性

| SC | 判定 | 说明 |
|---|---|---|
| SC-01 | 部分可验收 | 授权模型可核对；但「`*` 通配不可见」「仅有效 grant 可见」与 `roleOpsToolNames` 的可见性实现不一致（P1-3）。 |
| SC-02 | 可验收 | 读写分授、跨连接、跨 grant 拼接均由 `matchOpsGrantForTarget` 直接支撑。 |
| SC-03 | 部分可验收 | 四视图的 `history` / `diff` 版本来源未定义（P0-4），`list` 完整度摘要未定义（P1-6），体积上限未定义（P1-8）。 |
| SC-04 | 部分可验收 | 入参合同与 P1-90 冲突（P0-1），写后管线未定义（P1-4）。 |
| SC-05 | 部分可验收 | 错误码枚举不完整（P1-7），「完整继承」缺清单（P2-8）。 |
| SC-06 | 不可验收 | 当前 `writeSchemaManifestAppend` 不支持锁内重读与 before-image CAS（P0-2）。 |
| SC-07 | 部分可验收 | 幂等可复用；回执字段名不一致（P1-2），持久化／reload 失败的终态映射未定义（P1-4）。 |
| SC-08 | 不可验收 | 审计来源硬编码（P0-3）。 |
| SC-09 | 可验收 | 需补对照 Explorer 黄金题集与「未隐式扩权」断言（P2-2）。 |
| SC-10 | 可验收 | 统一写权谓词由 `CONTROL_PLANE_TOOLS` 的 `write: true` 自动覆盖；需补三组子用例（P2-2）。 |
| SC-11 | 可验收 | REST 与 `lucy_ops_source_import` 回归可直接跑。 |
| SC-12 | 可验收 | 工具名与入参规范可静态核对；需补 `columns` 业务负载豁免说明（P2-5）。 |

## 6. 门禁结果

本轮运行（均通过，但**不能替代**上面的形态与登记核对）：

- `npm run lint:spec`：exit 0。
- `npm run lint:spec-docs`：exit 0（全量 116 条既有 `arch-align` 告警，非本条新增）。
- `node scripts/lint-spec-docs.mjs --file <Spec>` / `--file <Plan>`：均通过。
- `npm run lint:spec-suite` / `lint:uat-verdict` / `lint:status-vocab` / `lint:status-funnel` / `lint:inventory-stage` / `lint:terminology` / `lint:e2e-ledger` / `lint:ia-boundary` / `lint:codename-freeze` / `lint:release-ledger` / `lint:release-consistency` / `lint:handbook-tool-surface`：exit 0。

门禁盲区：`lint:uat-verdict` 只校验已在 `suite-faces.json` / INDEX 登记的套件，`lint:e2e-ledger` 只校验已有勾连行；因此 P1-13 的登记缺口不会被判红。建议补「`docs/qa/uat/suites/*/suite.md` 必须在 INDEX 可定位」的扫描。

## 7. 处置

维持 REQ-0264 为 **S1**；终稿未确权；未获运行代码开发授权；UAT **NOT RUN**。建议按 P0-1～P0-4、P1-13 修订 Spec／Plan／suite 后，再发起第 2 轮评审；P0 闭合前不进入 S2 终稿确权，也不建议开工。

本轮未修改 Spec、Plan、suite 或运行代码，仅新增本评审记录；工作区其他条目的未提交改动未被触碰。

> 2026-12-18 后续：Spec／Plan 已升 v0.3-draft，UAT 套件补 `cases.md`／`fixtures.md`／`runs/README.md` 并登记 INDEX、`suite-faces.json` 与 `e2e-ledger.md`；本记录保留为第 1 轮底账，待第 2 轮复核确认 P0／P1 闭合。
