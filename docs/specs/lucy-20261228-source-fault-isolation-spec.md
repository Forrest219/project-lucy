# REQ-0343 语义源单表故障隔离（坏表不影响同连接健康表） Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.1-draft |
| 稳定 ID | `REQ-0343` |
| 台账号 | 无 |
| 需求台 | [REQ-0343](../backlog/entries/REQ-0343-source-fault-isolation.md) · 事故修复 P0（不入既有核心分母）· 目标版本 `—`（上线版本待定） |
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft，待独立评审与终稿确权；未授权实现；未改运行代码；≠ 可上线 |
| 授权边界 | 仅立项与方案草案；不构成终稿确权或开发授权；未获委托人开发授权前不得修改运行代码 |
| 配对 Plan | [lucy-20261228-source-fault-isolation-plan.md](../plans/lucy-20261228-source-fault-isolation-plan.md) |
| 关联既有合同 | [REQ-0173 SC-11 / RWD-FUP-04](lucy-20261202-runtime-work-deduplication-spec.md) · [RWD-FUP-02](../backlog/entries/REQ-0173-runtime-work-deduplication.md) · [P1-91 overlay 发布护栏](lucy-20261125-overlay-publish-guard-spec.md) · [REQ-0292](lucy-20261220-req0292-semantic-execution-stale-recovery-and-ktx-rebuild-spec.md) · [REQ-030-085](lucy-20261120-source-shortname-uniqueness-runtime-ack-spec.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0343-source-fault-isolation.md) · [愿景](../governance/vision.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · 治理面 §2 |
| 基于材料 | 2026-12-28 StarRocks 生产库 `starrocks-prd` 排查记录；配置审计与审计流水；同版本 `@kaelio/ktx@0.16.0` 本地复现；本仓 `webui/server/proxy/acl.ts`、`semantic-overlay-lifecycle.ts`、`ktx.ts` |
| 输出位置 | `docs/specs/lucy-20261228-source-fault-isolation-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：某一个语义源（manifest 条目或 per-table overlay）在配置加载、合并、编译或查询阶段失败时，只将该源标记为来源级错误并拒绝该源请求，同连接其他健康源仍可列目录、读源、问数且角色授权可用；修复或删除坏源后无需重启即可恢复。
- 本条出口：SC-01–SC-06 的自动化测试、真实进程 API / 纯 MCP 检查与隔离 Docker UAT 证据；测试覆盖“坏源被隔离”和“健康源仍可用”两侧；本条收口不表示可上线。
- 不在本条出口：写前契约预检与查重规则的完整设计（另案）；KTX 上游源码仓库直接提交（走构建补丁例外或上游 PR）；自动清理/删除存量文件；WebUI 导航或新页面；整库 Agent 旅程、跨模块系统故障演练、客户现场与发布取证。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: None（复用既有「source」「overlay」「冻结」等术语；若实现引入新的错误码或用户可见状态文案，须在 S3 前按术语标准登记）。

## 需求来源与背景

- 2026-12-28 现场：将 `dwd.dwd_pulsar_maintenance_income_dtl` 登记进 `starrocks-prd/dwd` 并导入指标后，该连接下全部表的 `lucy_query`/`lucy_read_source` 返回 `upstream_error`；回退到接入前 3 张表立即恢复。审计与配置审计确认每次“4 张表故障 / 3 张表恢复”与故障时间一一对应；导入指标生成的 `semantic-layer/starrocks-prd/dwd_pulsar_maintenance_income_dtl.yaml` 含 `grain: []`。
- 本地以 `@kaelio/ktx@0.16.0` 复现：manifest 单表定义本身可加载；加载该坏 overlay 时 `composeOverlay`/`toResolvedWire` 抛出 `grain: Too small: expected array to have >=1 items`，连接下全部 source 加载失败；修正 grain 后恢复。
- 既有设计依据：[REQ-0173](lucy-20261202-runtime-work-deduplication-spec.md) SC-11 已定义“只冻结受影响来源、同窗健康请求照常成交、不因单个来源冻结整体拒绝”，但 T14a/T14b 移出 W1a 记作 `RWD-FUP-04` 尚未实施；执行层与镜像一致性另记 `RWD-FUP-02`。本条把该目标落到执行层，并补齐 Lucy 控制面中会把单源错误放大为整连接失败的路径。

## 产品取舍

任务：治理方接入或维护某张表时出现配置/编译/查询错误；问数方与治理方受影响的只是该表，同连接其他健康表仍须可查数、读源与授权。
取舍：不让单源错误扩散为连接级失败；坏源按来源级冻结并显式暴露可核对原因，健康源继续服务，修复/删除后无需重启恢复；写前预检另案，不用预检替代运行期隔离。
可验证结果：SC-01–SC-06 验证坏源被隔离时不拖垮同连接健康表、管理端可定位坏源、修复后可恢复且无坏源时行为不变。

## 故障域与隔离规则

| 层级 | 单源可隔离错误 | 隔离行为 | 不可隔离（连接级）条件 |
|---|---|---|---|
| 语义层文件加载 | 单条 manifest 条目非法；单份 overlay 解析/合并/契约失败 | 该 source 记入来源级错误集合并标记 `invalid/frozen`；健康 source 继续加载 | `ktx.yaml` 不可读/无法解析；内容根不可读；整份共享 `_schema/<schema>.yaml` 无法解析（该文件内来源按文件级冻结，其他文件仍加载） |
| Source Map / ACL 编译 | 单个 source 的字段、grain、join 或权限编译失败；单个 source 重名 | 该 source 不进入授权结果，记录来源级错误；其余 source 与角色授权继续可用 | 全局授权文件/存储不可读等基础设施错误 |
| 语义查询编译/执行 | 单个 source 的 measure/expr/列引用或 SQL 执行失败 | 只让命中该 source 的请求失败，返回来源级错误与文件/字段信息 | 执行进程崩溃、连接根配置损坏 |
| 目录/读源/刷新 | 单个 source 读取、校验或刷新失败 | 该条目带来源级状态，其他条目正常返回；HTTP 读取面返回 `200` 与源级冻结状态（不签发确认对象） | 索引根不存在且无任何可用索引时的全局不可用 |
| 写入前预检（辅助） | 空 `grain`、非法 overlay、同名/孤儿冲突等 | 作为第二道防线拒绝写入（另案范围）；**不能替代运行期隔离** | — |

**不变式：**

1. 任一 `sourceKey = (connectionId, sourceName)` 的错误不得把 `connectionId` 或全实例的可用 source 集合变为空或整体失败。
2. 健康 source 的 `lucy_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query` 与角色编译结果，在坏源存在时与坏源不存在时一致。
3. 来源级错误必须携带可核对的连接、source、文件与字段/校验项（不返回 SQL、行数据或密钥）。
4. 修复或删除坏源文件后，来源级错误自动消失；无需重启。

## 核心流程（伪代码）

```text
# 1. 按连接加载语义源：单源错误不中断连接
load_connection_sources(connectionId):
  healthy = []
  sourceErrors = []

  for file in list_semantic_files(connectionId):
    # 共享 manifest 文件解析失败：仅冻结该文件内的来源，其他文件继续
    entries = parse_file_or_mark_file_invalid(file, sourceErrors)
    for entry in entries:
      sourceKey = (connectionId, entry.name)
      try:
        merged = compose_manifest_overlay(entry, overlayFor(entry))
        validate_resolved_contract(merged)        # 例：grain 必须非空、字段/measure 合法
        healthy.add(merged)
      catch err:
        sourceErrors.add({
          sourceKey,
          file: err.file ?? file,
          field: err.field ?? null,
          reason: err.safeCode,
          state: "invalid"
        })
        continue                               # 关键：continue，不 throw

  return { healthy, sourceErrors }

# 2. Source Map / ACL 编译：来源级错误进入结果，不让整个连接 compileError
compile_source_map(connectionId):
  result = {}
  errors = {}
  for source in load_connection_sources(connectionId):
    try:
      result[sourceKey] = compile_one_source(source)
    catch err:
      errors[sourceKey] = safeSourceError(err)
  # 仅基础设施/根配置错误才允许设置连接级 compileError
  return { sources: result, sourceErrors: errors }

# 3. 请求路径：命中坏源才拒绝该请求
on_lucy_query(request):
  key = resolve_source_key(request)
  if key in sourceErrors:
    return source_level_error(sourceErrors[key])   # 带 source/文件/字段，不含 SQL/数据
  if key not in healthySources:
    return source_not_found(key)
  return compile_and_execute_healthy_source(key, request)

# 4. 恢复：文件变更或删除后重验来源
on_source_file_changed(connectionId, sourceKey):
  revalidate_source(connectionId, sourceKey)
  if now_valid:
    healthySources.add(sourceKey)
    sourceErrors.remove(sourceKey)
  else if file_deleted:
    sourceErrors.remove(sourceKey)
```

**顺序约束：** 单源错误处理必须在 `compose`/`validate`/`compile` 各层就地收口；不得先抛到连接循环外再兜底。健康源请求不得等待坏源重验完成；重验窗口内保持既有已提交健康源可用，坏源保持冻结状态。

## 实现边界与修复方向

| 编号 | 方向 | 说明 |
|---|---|---|
| F-1 | KTX 执行层单源隔离 | `loadSingleConnectionSourceRecords` 等连接级加载入口按文件/来源 `try/catch`，坏源记入来源级错误继续加载其余源；`sl_query` 命中坏源返回来源级错误，不再因一个 overlay 抛错让整连接所有查询失败。优先上游 PR；若需随镜像先行，按 `docs/governance/ktx-and-semantic-layer.md` 走 `scripts/runtime/patch-ktx-*` 例外（幂等、带标记、锚点唯一、单测、登记 `root-test-registry.json`）。 |
| F-2 | Lucy 控制面 source map / ACL 隔离 | 把单个 source 的编译错误从“设置 `state.compileError` 后整连接返回空/503”改为来源级错误集合；仅保留真正不可恢复的根配置/基础设施错误为连接级或全局失败。 |
| F-3 | Lucy 读取/查询/授权路径 | `read-source-resolution`、`query-guardrails`、`lucy_catalog`、`lucy_read_source`、`lucy_query`、角色/行策略编译按来源级错误短路；健康 source 保持正常；HTTP 读取面返回来源级状态时不签发确认对象。 |
| F-4 | 可观测与恢复 | 复用 `GET /api/semantic-assets/overlays?conn=` 与 DELETE API，增加/确认坏源与孤儿标记；`health`/诊断输出 `sourceErrors`（连接、来源、文件、字段、原因、最近校验时间）；修复/删除后自动重验，无需重启。 |
| F-5 | 回归与契约对照 | 用真实 KTX 版本做对照，确保 Lucy 预检/隔离状态与执行层实际结果一致；新增故障注入单测与真实进程 UAT。 |

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不留空、不写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 某张表配置/编译失败会让同连接全部表的问数与读源失败，健康表也无结果 | 只有坏表失败；同连接健康表仍可 `lucy_catalog` / `lucy_read_source` / `lucy_query`，错误带来源级原因 | `↑` | `SC-01`、`SC-03`、`SC-06`；真实进程 MCP + 隔离 Docker UAT | 坏表请求返回可核对的来源级错误与修复方向；不改变健康表既有返回格式 |
| P2 治理方 | 接入新表时一张表异常会拖垮已有角色和业务表；只能整连接回退 | 坏源被隔离并显式显示状态；角色同时授权好表+坏表时健康表仍可用；可定位文件/字段后修复 | `↑` | `SC-01`、`SC-02`、`SC-04`、`SC-05` | 保持既有 overlay 列表/删除 API 可用；不新增导航入口，先在现有管理 API/诊断中呈现 |
| P3 运维方 | 故障表现为整连接 `upstream_error`，管理端看不到真实原因；需回退表清单并手工清理残留 | 诊断与 health 显示坏源清单和原因；删除/修复后自动恢复，无需重启 | `↑` | `SC-04`、`SC-05` | 错误文本脱敏仍保留安全错误码、连接/来源/文件/字段；提供可引用 traceId |
| P4 管理层 | 同连接健康表不可用会直接影响业务问数与报表，故障影响面大 | 单表问题不再扩散到整个库，业务连续性提升 | `＝` | 未改业务指标定义与报表口径；影响面收敛见 `SC-01`/`SC-03` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。坏源存在时，健康源的原任务仍可完成；无坏源时行为不变。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。坏源仅返回来源级错误与修复提示；运维可经既有 overlay DELETE API 清理，修复后自动恢复；纳入真实进程 MCP/UAT。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」，而不是只覆盖前者？ | 是。SC-01/02/03 验坏源隔离；同时验同连接健康表目录、读源、问数和角色授权成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED，从而掩盖产品不可用？ | 是。UAT 使用真实 Docker + 真实 MCP 与本地数据库夹具；不以宿主缺席代替。 |

## 验收标准

| 编号 | 验收项 | 判定 |
|---|---|---|
| SC-01 | 同一连接至少有 2 张健康表 + 1 张带非法 overlay（如 `grain: []`）的表；坏表存在时，健康表的 `lucy_catalog`、`lucy_read_source`、`lucy_query` 全部成功；坏表请求得到来源级错误（连接/来源/文件/字段/安全原因码），不是整连接不可用 | 必过 |
| SC-02 | 在同一连接注入单条非法 manifest 条目或重复 source 名：只冻结对应 source；同连接其他 source 与无关 schema 的目录、读源、问数正常；同一角色同时授权好表+坏表时好表仍可查 | 必过 |
| SC-03 | 坏表存在时，健康表查询不产生整连接 `source_map_compile_failed`、`503` 或 `degradedGlobal`；KTX 返回来源级错误而非连接级加载失败；并发健康查询不受阻塞 | 必过 |
| SC-04 | 管理端/诊断可看到来源级错误（安全错误码、source、文件、字段、最近校验时间）；响应不泄漏 SQL、行数据或凭据；`GET /api/semantic-assets/overlays` 可盘点覆盖层并标识异常/孤儿 | 必过 |
| SC-05 | 删除或修正坏文件后，不重启即可恢复该 source；下一次健康查询成功；审计/恢复记录可追溯 | 必过 |
| SC-06 | 无坏源回归：既有 source 的目录、读源、问数、角色授权与错误信封不变；坏源错误只影响命中该源的请求；否定路径不产生假成功 | 必过 |

## 不在本条出口

- 写入前契约预检/查重规则的完整实现（另案；不得以预检替代本条运行期隔离）。
- 自动清理或改写存量坏文件（运维可先用既有 overlay 列表/删除 API 处理）。
- KTX 上游源码仓库直接提交（只允许上游 PR 或镜像构建期补丁例外）。
- 新增 WebUI 导航、一级/二级菜单或页内分页 Tab（如确需，委托人对当次清单独立确认）。
- 跨连接故障隔离、集群级高可用、整库 Agent 旅程、客户现场与发布取证。

## 风险与待决

| 编号 | 风险/待决 | 处置 |
|---|---|---|
| R-01 | KTX 执行层为上游制品；构建期补丁有版本漂移风险 | 按 `ktx-and-semantic-layer.md` 的补丁例外：支持版本白名单、锚点缺失/非唯一即构建失败、幂等标记、单测、`root-test-registry.json`、并行上游 PR，合入后撤补丁 |
| R-02 | 共享 `_schema/<schema>.yaml` 整文件无法解析时，文件内多表同时不可用 | 明确为文件级冻结而非单源；其他 schema 文件仍可用；修复文件后整文件恢复 |
| R-03 | 来源级错误集合的内存/计算开销、每请求重复校验 | 复用既有目录/摘要证据与按连接缓存，只在文件变更后重验；对请求只读已提交的健康/冻结映射 |
| R-04 | 实现可能触及执行层共享路径与权限编译，影响面大于局部修复 | S3 前按 `MIP 分级验收` 评估是否需专项/局部 MIP；先做 Day-0 真实现场复现；S2 独立评审确认 |
| R-05 | KTX 与 Lucy 两侧对“合法 source”的判定可能漂移 | F-5 用真实 KTX 版本做对照；预检/隔离测试以 KTX 实际加载结果为 oracle |

## 待评审确认（S1 → S2）

1. 故障域粒度：单 source 优先；共享 manifest 文件不可解析按文件级冻结（R-02）。
2. KTX 执行层落地方式：优先上游 PR；是否允许本轮先在镜像中带构建期补丁，由评审与委托人确认。
3. 来源级错误对外暴露字段与安全脱敏边界（保留连接/来源/文件/字段/安全码，不暴露 SQL/数据）。
4. 是否把“写入前预检”作为后续独立 REQ 或并入本条非核心波次（不影响本条隔离验收）。
5. 上线版本待定：目标版本维持 `—`，待版本列车裁定后再挂入对应 `docs/releases/*-scope.md`。

