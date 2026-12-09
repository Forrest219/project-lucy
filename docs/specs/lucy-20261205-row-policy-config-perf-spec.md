# 行权限配置链路端到端性能提速 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 行权限配置链路端到端性能提速 Spec |
| 文档类型 / 版本 | Spec / v0.2 |
| 撰写日期 | 2026-12-05 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-04 演示实例（`124.222.172.229:5174`）全链路接口实测耗时记录；`webui/server/admin/routes/row-policy.ts`、`webui/server/admin/row-policy-views.ts`、`webui/server/admin/agents.ts`、`webui/server/semantic-layer.ts`、`webui/server/proxy/acl.ts`、`webui/src/components/RoleRowPolicyPanel.tsx`、`webui/src/components/admin/RowPolicySetupWizard.tsx` 源码审计；2026-12-05 v0.1 评审意见与委托人决策确认 |
| 适用范围 | 行权限配置相关的模板批量读取、写后视图重编译复用与快照预热、向导轻量 Agent 投影、单表字段元数据服务端＋前端缓存预取，以及保存预览证明复用与观测 |
| 输出位置 | `docs/specs/lucy-20261205-row-policy-config-perf-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.2 草案（已按评审意见修订）；终稿未确权；未获开发授权；测试台 NOT RUN；≠ 功能合同收口；≠ 可上线 |
| 关联需求 | [REQ-0194](../backlog/entries/REQ-0194-row-policy-config-perf.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261205-row-policy-config-perf-plan.md) |
| 测试台 | [UAT-SUITE-ROW-POLICY-CONFIG-PERF](../qa/uat/suites/row-policy-config-perf/suite.md) |
| MECE 姊妹条目 | 交互轴见 [REQ-0193](../backlog/entries/REQ-0193-row-policy-config-ux-v2.md)（[Spec](lucy-20261205-row-policy-config-ux-v2-spec.md)） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在不改变任何用户可见 WebUI 表面与行权限安全合同（完整影响面确认、失败关闭、WAL 权威一致）的前提下，消除行权限配置链路中的固定冷开销、写后首查 10 倍抖动、过重统计读取与单表字段解析阻塞，使标准测试档下配置读写全链路耗时落入明确量化预算，且不回归纯 MCP 问数主路径。
- 本条出口：SC-01–SC-07；测试台 `UAT-SUITE-ROW-POLICY-CONFIG-PERF`。
- 不在本条出口：任何页面布局、表单控件、向导步骤、文案或深链交互改动（全部归 [REQ-0193](lucy-20261205-row-policy-config-ux-v2-spec.md)）；上游谓词笛卡尔积与全链路乘法放大消除（归 REQ-0172）；宽角色打开页零请求与 `requestedOnly` 范围裁剪（归 REQ-0189）；2,000–3,000 表 DOM 与 Long Task 门禁（归 REQ-0131）；客户现场压测与发布取证；可上线。
- 上线关系：本条收口不表示可上线

## 1. 实测性能基线、测试档位与 MECE 边界

- **标准测试档口径（验收基准）**：主验收环境为**本机 Docker demo lean 档**（典型量级：15–50 张启用表、≤ 20 个 Role、≤ 20 个 Agent），必须采集**同环境修前 vs 修后配对计时**（浏览器与 API 耗时分列）。下表 2026-12-04 外部演示机实测值用于问题定位参考；若本地栈已处于 scale 水位档，须额外分列记录 scale 档实测值，不与 lean 门槛混记。

| 编号 | 实测接口／操作 | 外部演示机基线（2026-12-04） | 根因定位 | 目标预算（p95，标准测试档 lean） |
|---|---|---|---|---|
| P1 | `POST /api/admin/row-policy/templates/batch`（1–10 张表） | **1227 ms**（1 表）／**1118 ms**（10 表） | 每次请求重新执行 `makeRowPolicyTemplateReadContext`（全量 Role 编译＋目录加载），存在约 1.1s 固定冷开销 | ≤ **150 ms**（暖态缓存命中） |
| P2 | 角色／模板写盘后立即 `GET /api/admin/row-policy/views/tables?restricted=true` | **1074 ms**（稳态 108 ms，写后飙升 ~10×） | 写入后视图快照与下层角色编译记忆全量失效，首次读取同步全量重编译阻塞请求 | ≤ **250 ms**（写后立即读取；压低单次重编译本身＋异步预热兜底） |
| P3 | 向导 Step 1 拉取 Agent 列表 `GET /api/admin/agents?view=picker` | **920 ms**（无参全量冷请求） | 默认无参接口拉取完整权限摘要、时间线与 7 天调用统计；既有 `view=roster&projection=summary` 仍算权限摘要与时间线，而向导仅需身份与角色 | ≤ **80 ms**（轻量 `view=picker` 投影） |
| P4 | 打开单表字段 `GET /api/sources/:conn/:schema/:table`（抽屉／直点／深链／向导） | **812 ms** | `semantic-layer.ts` 的 `readSource` 每次请求重新 YAML AST 解析整份 `_schema/<schema>.yaml` 并序列化 `rawYaml`；前端亦无缓存与预取 | 服务端热态 API ≤ **50 ms**（直点／深链均受益）；前端感知加载 ≤ **100 ms** |
| P5 | 带行权限角色保存 `POST /api/admin/roles`（命中有效 `previewProof`） | **1616 ms**（`hasProof: false`） | 核对并保障预览端全写路径传 `operation` 签发 `previewProof`；无 proof 时走严格全量重算 | `proofUsed === true`，零重复目录全扫；标准测试档保存 ≤ **500 ms** 且相对无 proof 路径耗时下降 ≥ **30%** |

## 2. 设计决策

| ID | 裁定 |
|---|---|
| D1 | **模板批量只读上下文按完整策略编译输入键复用**：`makeRowPolicyTemplateReadContext` 生成的只读视图摘要与单表字段目录结果，按完整版本五元组 `(projectRoot, authorityVersion, sourceMapVersion, enabledTablesDigest, policyGeneration)` 放入进程内有界 LRU 缓存（上限 32 项，TTL 60s）并配同键 single-flight；任一维度变化自动 miss，**禁止**返回过期快照或负缓存错误。单表字段目录缓存在语义发布、Schema Manifest 上传或 Catalog Reload 时主动失效。 |
| D2 | **写后低开销重编译＋异步预热（方案 A，兼顾 WAL 一致性）**：① 排查并消除角色／模板单次写入时对未变 `sourceMap` 及未变 Role 编译记忆的无谓全量清空，在 WAL 模式下统一接入权威快照读取（避免仅依赖文件回读导致视图漂移），将单次写后重编译耗时本身压进 ≤ 250ms 预算；② 角色或行策略模板完成持久化并收到 `runtimeAck === true`、且发布窗口释放后，异步触发一次 `row-policy-views` 快照 single-flight 预热（失败仅记告警日志不影响写回执），并发读共享在途承诺不重复编译。 |
| D3 | **正交轻量 Agent 身份投影 `view=picker`**：`GET /api/admin/agents` 新增与 `view=roster`（及 `projection=summary`）正交的只读模式 `view=picker`，仅返回 `{ id, name, enabled, roles, role }`，同时跳过权限摘要编译、SQLite 配置时间线查询与 7 天统计聚合；WAL 模式下继续走 `readAuthoritySnapshot` 与代际一致性校验，不改变默认无参及 `view=roster`／`projection=summary` 的既有契约。`RowPolicySetupWizard` 消费 `view=picker`。 |
| D4 | **单表字段元数据服务端版本缓存＋前端受控预取（方案 A）**：① 服务端 `webui/server/semantic-layer.ts` 对已解析的 `_schema/<schema>.yaml` 文档／表索引接入按 `(relPath, mtimeMs, size)` 校验的有界 LRU 缓存（上限 32 项，禁负缓存），文件变更即时自动 miss，覆盖悬停、直点、深链直达与向导 Step 3 全场景；② 前端 `RoleRowPolicyPanel` 对 `["source", conn, schema, name]` 查询配置 `staleTime: 300_000`（5 分钟），在用户 hover／focus 单表编辑入口时触发 80ms 防抖静默预取（最大并发 ≤ 2 节流），并在语义发布、Schema Manifest 上传、Catalog Reload 及表 YAML 导入成功后主动失效对应 queryKey。 |
| D5 | **保存预览证明全路径核对与结构化可观测性**：核对并确保 `RoleDetail` 全部写路径（`role.create`／`role.patch`／`role.copy`／`role.delete`）与向导编排接口在完整影响面预览时均传入 `operation` 并稳定签发 `previewProof`；保存路径命中有效 `previewProof` 时跳过重复目录全扫（严格守住 REQ-0172／REQ-0189 完整影响面与签名／版本校验合同，篡改或失配仍失败关闭）；上述读／写热路径输出结构化观测日志（`cacheHit`、`proofUsed`、`durationMs`），不改变 HTTP 响应体契约与任何用户可见 WebUI 表面。 |

## 3. 核心流程（伪代码）

```text
handleTemplatesBatch(request):
  authority = readTemplateAuthority()
  cacheKey = (
    projectRoot,
    authority.version,
    currentSourceMapVersion(),
    currentEnabledTablesDigest(),
    currentPolicyGeneration()
  )
  sharedContext = singleFlightCache.getOrCompute(cacheKey, ttl=60s, maxEntries=32, () =>
    buildRowPolicyTemplateReadContext(projectRoot, authority)
  )
  // never cache error outcomes; evict on error; catalog cache invalidates on publish/manifest/reload
  for table in request.tables:
    catalog = sharedCatalogCache.getOrLoad(cacheKey + tableKey(table))
    items[tableKey] = evaluateTemplateUsability(catalog, templates)
  logPerf({ route: "templates.batch", cacheHit, durationMs })
  return { items, missingCount }

afterPolicyWriteCommitted(projectRoot, newAuthoritySnapshot, changedRoleIds):
  // 1) selectively invalidate only changed roles; keep untouched sourceMap & unchanged role memo
  invalidateRoleViewEntries(projectRoot, changedRoleIds)
  // 2) outside publish lock after runtimeAck == true, warm view snapshot via single-flight
  void singleFlightWarmup(projectRoot, newAuthoritySnapshot.version, () =>
    buildRowPolicyViewSnapshot(projectRoot, newAuthoritySnapshot)
  ).catch(logWarnOnly)

handleListRowPolicyTables(request):
  authority = readCurrentRowPolicyAuthority(projectRoot)   // WAL-aware when WAL enabled
  snapshot = await getOrJoinInflightSnapshot(projectRoot, authority)
  logPerf({ route: "views.tables", cacheHit, durationMs })
  return filterAndPaginate(snapshot, request.filters, request.page)

handleListAgents(request):
  if request.query.view == "picker":
    // WAL-aware authority read with generation check; skip permissions, timeline & 7d stats
    return readAgentsPickerProjection(projectRoot)          // { id, name, enabled, roles, role }
  return handleExistingAgentsRoute(request)                 // default / roster / roster+summary unchanged

readSourceWithManifestCache(projectRoot, conn, schema, table):
  relPath = resolveSchemaManifestPath(projectRoot, conn, schema)
  stat = fs.stat(relPath)
  manifestKey = (projectRoot, relPath, stat.mtimeMs, stat.size)
  parsedManifest = manifestLruCache.getOrParse(manifestKey, maxEntries=32, () =>
    parseSchemaManifest(relPath)
  )
  overlay = readOverlay(projectRoot, conn, table)
  return assembleSourceDetail(parsedManifest, overlay, table)

roleRowPolicyPanelPrefetch(table):
  on hover/focus (debounced 80ms, maxConcurrent=2):
    queryClient.prefetchQuery(["source", table.connection, table.schema, table.name], staleTime=300_000)
```

## 4. 验收

| ID | 可观察结果 |
|---|---|
| SC-01 | 标准测试档稳态下对 1 张表与 10 张表调用 `POST /api/admin/row-policy/templates/batch`，响应与无缓存基线逐字段等价，暖态 p95 耗时 ≤ 150 ms；配置、启用表范围、Manifest 或策略世代任一变更后首次请求自动 miss 并返回最新结果，错误态不进缓存。另受 REQ-0172 SC2-01、02 约束，两者同时满足，取更严者（统一架构合同 §7.1，2026-12-09）；逐条核对端点、夹具档位（本条 lean，SC2 为 target-3m／10k）与计时起点均与 SC2 不同，不改为引用，本条数值保留。 |
| SC-02 | 完成一次行策略模板保存或受限角色创建（`runtimeAck: true`）后，**立即**调用 `GET /api/admin/row-policy/views/tables?restricted=true`，返回与当前权威（含 WAL 模式）一致的最新受限表集合且耗时 ≤ 250 ms；并发写后读取经 single-flight 不重复编译。 |
| SC-03 | `GET /api/admin/agents?view=picker` 跳过权限摘要、时间线与 7 天统计聚合，返回全部 Agent 的 `{ id, name, enabled, roles, role }` 且耗时 ≤ 80 ms；默认无参、`view=roster` 及 `view=roster&projection=summary` 响应契约保持不变。 |
| SC-04 | `GET /api/sources/:conn/:schema/:table` 服务端热态命中文件版本缓存时耗时 ≤ 50 ms（Manifest 文件改动后即时 miss）；在 `/admin/roles/:roleId` 行级策略面板直点、悬停预取或深链打开抽屉时前端感知加载 ≤ 100 ms，快速连续划过多张表时在途预取请求数不超过 2，语义发布／Manifest 上传／刷新目录／表 YAML 导入后缓存正确失效。 |
| SC-05 | 完整预览稳定签发 `previewProof`（覆盖 `RoleDetail` 全部写路径与向导）并在保存路径复用：结构化日志记录 `proofUsed: true`、无重复目录全扫，标准测试档保存耗时 ≤ 500 ms 且相对无 proof 路径下降 ≥ 30%；响应与严格重算等价，篡改候选或版本失配时仍严格拒绝（失败关闭）。另受 REQ-0172 SC2-01、02 约束，两者同时满足，取更严者（统一架构合同 §7.1，2026-12-09）；逐条核对端点、夹具档位（本条 lean，SC2 为 target-3m／10k）与计时起点均与 SC2 不同，不改为引用，本条数值保留。 |
| SC-06 | 本机 Docker demo 前台浏览器（1920×1080）执行「打开行权限视图 → 打开向导 → 打开角色行级策略面板 → 打开单表抽屉 → 保存」同环境修前／修后配对计时，浏览器耗时与 API 耗时分列记录，全部达标且页面零视觉／交互回归。 |
| SC-07 | 性能优化前后各执行一次受限 Agent 与全行 Agent 的纯 MCP 问数，拦截与放行结果完全一致且主路径成交。 |

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数走 MCP Proxy，不进入本配置链路 | 问数路径与行权限裁决不变；SC-07 验证受限与合法问数仍成交 | ＝ | SC-07 | — |
| P2 治理方 | 进入角色行级策略卡 1.2s、点开抽屉等 0.8s、向导冷开等 0.9s、保存后立即反查抖动 >1s | 各项读取、写后立即反查与单表字段解析均压至亚秒级，悬停／直点／深链打开抽屉均无卡顿感 | ↑ | SC-01–SC-06 | — |
| P3 运维方 | 写后冷查与重复编译、整份 Manifest 重复 AST 解析造成 CPU／I/O 尖峰 | 缓存有界（上限 32）＋ single-flight 去重＋不缓存错误＋文件 stat 自动失效，降低重复开销且不引入内存泄漏 | ↑ | D1、D2、D4、SC-01、SC-02、SC-04 | — |
| P4 管理层 | 概览与审计页面不变 | 不改概览指标与审计汇总口径 | ＝ | 未触碰 `webui/src/pages/Overview.tsx`、`webui/server/admin/audit.ts` 汇总逻辑 | — |

未触发最差口径：无画像被判为下降；所有缓存均绑定完整版本键或文件 stat 且禁止负缓存，不牺牲权限正确性。

## 6. 导航

不增删改一级分组、二级菜单项或页内分页 Tab，不触发导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条仅优化行权限配置链路的后端缓存复用、写后重编译复用与预热、轻量投影接口、服务端 Manifest 解析缓存与前端数据预取。
- 不改变：页面路由、页头动作、表单控件、空态、错误态、确认面、用户可见文案与按钮层级。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- 不新增或修改任何页面组件外观、间距、颜色、按钮层级与用户可见文案。
- 仅调整数据请求参数、React Query 缓存策略与服务端读／编译路径复用。

### Exceptions (If Any)

- None

### Follow-up Needed

- None

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-05 | 初稿（S1）：与 REQ-0193 按 MECE 原则拆分，覆盖行权限配置链路端到端性能提速 |
| v0.2 | 2026-12-05 | 按评审意见修订（S1）：明确标准测试档（本机 Docker demo lean 同环境配对计时）；D1 补齐完整五元组缓存键（含 `enabledTablesDigest` 与 `policyGeneration`）及主动失效；D2 采用方案 A（增量／复用写后重编译＋WAL 权威对齐＋异步预热兜底）；D3 参数正交命名为 `view=picker`；D4 采用方案 A（服务端 `semantic-layer.ts` 按文件 stat 缓存 Manifest 解析＋前端受控预取与全写入点失效）；D5 补齐 P5 量化指标（`proofUsed: true`、≤ 500ms 且降幅 ≥ 30%） |
