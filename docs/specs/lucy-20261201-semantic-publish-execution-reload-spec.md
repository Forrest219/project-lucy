# 语义正式发布后问数面装载新口径

| 元数据 | 内容 |
|---|---|
| 文档名称 | 语义正式发布后问数面装载新口径 |
| 文档类型 | Spec |
| 版本 | v0.7 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 ksc 发布回执 `rel_20261201_030944_097_2a0b6159`；同日所有者重载后度量仍空、独立源文件补建后才可问（`Inbox@Projects/20261201-1043-lucy-ksc-audit-trace.md` §5、`Inbox@Projects/20261201-1123-lucy-semantic-publish-ktx-reload-gap.md` §9）；[v0.1 对抗审阅](../reviews/2026-12-01-gemini-review-semantic-publish-execution-reload.md)；[v0.3 对抗审阅](../reviews/2026-12-01-gemini-review-semantic-publish-execution-reload-v03.md)；[Spec 191](../../webui/docs/191-execution-runtime-reload-spec.md) §1.1；[P1-69](lucy-20261120-runtime-reload-drain-spec.md)；[L25-15 激活双轴](../../webui/server/semantic-release-status.ts)；[2026-12-01 lean 漏测](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)；[规模基线 §1.3](../qa/uat/scale-baseline.md) |
| 适用范围 | 功能合同已收口。≠ 可上线 |
| 输出位置 | docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md |
| 稳定 ID | REQ-0148 |
| 阶段 | S5.func |
| 状态 | S5.func｜v0.7。功能合同已收口（[2026-12-02 收口记录](../reviews/2026-12-02-req0148-s5-closure-record.md)）；测试台现值 **BLOCKED**（2026-12-02 改判取证缺口：[Wave B](../qa/uat/suites/semantic-publish-execution-reload/runs/2026-12-02-cursor-spx-waveb.md) 原判定 PASS 保留为 target-3m 历史记录；补证复测见 [处置单 §5](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)）。本条收口不表示可上线 |
| 授权边界 | 收口后运行代码改动须新授权；本条收口不表示可上线 |

## 与已有合同的边界

Spec 191 §1.1 写明：连接配置在守护进程启动时读入，会过期；语义层按实时读盘，内容资产不需要重载。本条只修订正式发布终态这一句。连接创建、启用表保存、Wiki 实时读盘、所有者手动重载的连接级验证，仍按 Spec 191 与 P1-15。

P1-69 写明「上传 Manifest 自动重启 KTX：不新增」。本条不翻这一行。下表之外的路径都不重启执行层。只有正式发布走到索引成功且 field-exposure 激活成功之后，才自动重载一次。

| 路径 | 是否重载执行层 |
|---|---|
| `POST /api/semantic-assets/publish` 走到索引成功且 field-exposure 激活成功 | 同一套装载 |
| `POST /api/semantic-assets/releases/:id/restore` 与 `POST /api/semantic-assets/releases/:id/restore-retry-index` 走到索引确认 | 同一套装载 |
| 发布工作台「同步索引并生效」或 `POST /api/semantic-assets/reindex`，且待发布内容含度量定义或描述变化 | 同一套装载 |
| 没有度量定义变化、也没有描述变化的 `reindex` 或全量重建索引 | 否 |
| `POST /api/semantic-assets/validate`、候选上传、`POST /api/catalog/reload`、`POST /api/catalog/assets/upload` | 否 |

`semanticDefinitionView.digest` 不是问数面证据。本条不推进这份摘要。问数面是否装载只看下面的执行层读回。

`activationStatus` 的枚举、恢复日志和终态审计含义保持 L25-15 原文。本条增加并列字段，不把「问数面已装载」写进 `confirmed`。

REQ-0133 的策略快照指纹不在本条修改。这次旧口径来自 KTX 守护进程的启动编译，不来自策略快照水合。

## 背景

治理面 `GET /api/sources/...` 在 `reloadCatalog` 之后就能读到新 YAML。问数面的 `lucy_read_source` 和度量校验由常驻 KTX 进程在 `mcp start` 时装载。正式发布没有调用 `reloadKtxMcpAfterConfigWrite`。回执上的 `activationStatus=confirmed` 只表示索引与 field-exposure 代次已对齐；`activateFieldExposureServingFromSnapshot` 在没有 field-exposure 文件时只对齐 ServingGeneration，并把上一份语义定义摘要原样带入新代次。

因此治理方看到「已生效」，问数方仍可能拿到旧度量或「不是预定义度量」的报错。健康检查可以一直是成功。

2026-12-01 的所有者重载回执是 `succeeded`／`verified`，`lucy_read_source` 的描述已经更新，Schema Manifest 条目里的度量仍然是空的。随后把同一批度量写入独立源文件 `semantic-layer/<connection>/<source>.yaml` 并再次发布、重载，问数才带上新度量的过滤条件。本条把「描述已更新、度量名对不上」定成不得确认。不改 KTX 的编译规则，也不在发布时自动生成独立源文件。后者记在 [REQ-0149](../backlog/entries/REQ-0149-manifest-measures-execution-boundary.md)。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `target-3m` 大容量池上，正式发布写进独立源文件 `semantic-layer/<connection>/<source>.yaml` 的新度量会装载到问数面。只写在 `semantic-layer/<connection>/_schema/<schema>.yaml` 条目里、独立源文件没有这些度量名的变更，重载成功也不得记成已装载。装载未确认时界面与回执不宣称问数面已换口径。未改到的源和未授权角色在重载后仍按原授权可用或拒绝。
- 本条出口：SC-01 至 SC-07 在测试台有 `target-3m` 跑次。lean 或未达 `target-3m` 的通过不计。
- 不在本条出口：客户 ksc 现场升级、Helm 或 Kubernetes 交付、Spec 191 连接写路径改出口、P1-69 排空预算改数、REQ-0133 指纹、草稿上传自动重启、导航改版。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 发布回执已确认，提问仍走旧口径或直接报度量不存在，没有提示 | 重载窗内新请求得到可重试的执行层正在重载。装载失败期间，本次度量定义有变的源得到可重试的「新口径尚未装载到问数面」，不返回旧编译。未改源仍可问。装载完成后新定义可问。报告面不改 Live Report | P1·问数面 ↓／P1·报告面 ＝ | 问数面：SC-01、SC-02、SC-05。报告面：未触碰 Live Report 固定 URL | 纯 MCP 用原 Token。重载窗结束后，或管理员把可装载的 release 重试到已装载之后，重试同一查询。失败期间未改源仍可直接问数 |
| P2 治理方 | 最近发布把索引确认显示成单独的「已生效」 | 同一条发布分开显示索引与问数面。只改 Schema Manifest 的度量显示未装载。纯描述超过 32 个时看见截断句。权限与角色授权不改 | P2·语义口径面 ↑／P2·权限授权面 ＝ | 语义口径面：SC-01、SC-04、SC-05、SC-07。权限授权面：未触碰角色、ACL、行策略与 Token 签发 | — |
| P3 运维方 | 问数面过期没有记录点；全局重载只有所有者能做 | 发布记录留下问数面状态和这次重载窗的起止。重试只在未装载时发生，同时只跑一次，两次之间冷却 60 秒。交付、升级、备份不改 | P3·运行观察面 ↑／P3·交付运维面 ＝ | 运行观察面：SC-02、SC-05、SC-06。交付运维面：未触碰安装、升级、备份与出包 | — |
| P4 管理层 | 审计里的确认不能证明问数面口径 | 终态审计同时记下索引确认、问数面状态和重载窗起止。对外业务叙事不改 | P4·口径质量面 ↑／P4·业务结果面 ＝ | 口径质量面：SC-04、SC-06。业务结果面：未触碰对外结果叙事 | — |

P1·问数面的 `↓` 是有界、可重试的拒绝，不是主路径被收成无逃生。重载窗沿用 P1-69 的 `EXECUTION_RUNTIME_RELOADING`。失败期间只拒绝本次度量定义有变的源，未改源仍返回事实行。纯 MCP 不需要 WebUI 账号。这个负向不构成「主路径可用性优先」的违反。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 问数面未确认时，不得显示单独的「已生效」 | 索引已确认时仍显示索引已生效；问数面单独显示待确认、已装载或未装载。旧记录显示未核验 |
| 正式发布成功后自动重载执行层一次 | 重载窗内新请求得到 `EXECUTION_RUNTIME_RELOADING`，可在窗口结束后用原 Token 重试。未改到的源仍返回事实行。未授权角色继续被拒 |
| 读回对不上新度量定义则问数面记失败，且不回滚 YAML | 本次度量定义有变的源返回 `SEMANTIC_EXECUTION_STALE`，不返回旧编译。未改源仍返回事实行。发布管理员可在护栏内重试一条可装载的 release |
| 重试会重启整颗执行层 | 仅 `failed` 可重试。同时只跑一次。两次之间冷却 60 秒。全局重载仍只有所有者可调用 |
| 只写在 Schema Manifest 条目里的度量不得记成已装载 | 把同一度量写入该源的独立源文件后再正式发布并达到已装载。该源的拦截随之解除。历史失败记录可以仍是 `failed`。本条不自动展开文件，也不改 KTX |

## 具名修订

Spec 191 §1.1「内容级资产不需要重载」在正式语义发布终态上改为：

度量或描述已写入磁盘并完成索引后，常驻执行层在下一次装载之前仍持有旧编译。正式发布必须把这次装载做成回执上的独立事实。Wiki、连接配置和草稿上传不适用这一句。

## 冻结参数

| 参数 | 冻结值 | 用途 |
|---|---|---|
| 触发点 | 上表里标成「同一套装载」的路径 | 没有定义或描述变化的重建、校验、上传、目录刷新都不重启 |
| 重载预算 | 进程重载调用级 60 秒，排空上限 20 秒。重载窗从停止前一直握到内部读回结束 | 沿用 P1-69，不另定预算。逐源读回不占这 20 秒连接核验。60 秒用尽则先落盘 `failed` 并拦住改过的源，再放开未改源 |
| 问数面字段 | `semanticExecutionStatus`：`unconfirmed`／`confirmed`／`failed`／`unknown` | 与 `activationStatus` 并列。缺字段的旧记录读作 `unknown` |
| 确认集 | 发布前后按单源比较度量定义。定义含名字、表达式、过滤条件和聚合。Schema Manifest 条目和独立源文件都参加比较。名字相同但过滤或表达式变了，算度量变更 | 不使用 `changedSources` 的整表名单，也不用整文件哈希。整文件写回但定义没变的源不进入。仅描述变化的 source 按源名排序，最多 32 个。超过时 `readbackTruncated=true`。度量变更不抽样 |
| 读回证据 | 服务端用内部凭据直连执行层读源，比对上述度量定义。定义必须写在 `semantic-layer/<connection>/<source>.yaml`。读回期间重载窗不释放 | 不走发布者的 MCP Token，不受该管理员自己的 ACL 限制。现行重载函数返回前会放掉重载窗，本条不得沿用那个返回点。治理面 `GET /api/sources`、连接级 `verified`、描述已更新，都不能充当证据 |
| 失败期间问数 | 按每个源最近一次涉及它的正式发布判定。该次定义有变且未装载时，`lucy_query` 与 `lucy_read_source` 返回 `SEMANTIC_EXECUTION_STALE` | 不返回旧编译。未改源仍返回事实行。未授权身份仍被拒。之后把该源写成独立源文件并发布到已装载，拦截自动解除。更早的失败记录可以仍是 `failed` |
| 重载窗记录 | 这条 release 记下 `reloadRequestId`、`windowStartedAt`、`windowFinishedAt` | 窗内 503 的 `requestId` 必须对上。不许事后把窗外的 503 划进窗内 |
| 重试 | `POST /api/semantic-assets/releases/:id/retry-semantic-execution` | 与正式发布同一管理员面。仅 `failed` 可调用，否则 `409`。在途沿用 `already_running`，不启动第二次停止。冷却 60 秒，未满返回 `429`。写入重载审计。不开放全局重载 |
| 环境 | `target-3m`，容器 CPU ≤ 2 核、内存 ≤ 2Gi，伴随哨兵 | 见规模基线 §1.3。lean 与未达该档的 scale 都不能主张通过 |

## 范围与非目标

范围是语义资产正式发布的终态、该 release 的状态读回、发布工作台「最近发布」、发布记录页，以及这次装载期间和之后的 MCP 问数。

非目标：

- 不修改 `activationStatus` 的写入条件、枚举和恢复日志。
- 不修改 KTX 源码，不让 KTX 开始编译 Schema Manifest 条目内的 `measures`，不实现进程内热更新语义。
- 不在发布时把 Schema Manifest 条目自动展开成独立源文件。语义发布路径尚未套用连接页的 `OVERLAY_FIELD_IN_MANIFEST`。这两件事记在 REQ-0149。本条只保证这种发布不得被确认成问数面已装载。
- 不处理发布底稿取错造成的描述回退。`rel_20261201_041956_406_bf17834a` 用了发布前快照，不在本条。
- 不把 Spec 191 的连接级 `verified` 当成度量已装载。
- 不放宽所有者才能调用的全局重载。
- 不改 REQ-0133 指纹，不改导航，不新增页面。
- 不把 ksc 现场那一次发布说成已经修好。
- 不改判历史 UAT。
- 不把 P1-69 的 60 秒预算改大，不新设问数时延门槛。窗长和窗后第一次问数的耗时只记进跑次。
- 不把用例编号改成另一套前缀。`SPX-*` 仍属于已登记的 `UAT-SPX-*` 族。

## 验收标准

环境下限只引用 [规模基线 §1.3 `target-3m`](../qa/uat/scale-baseline.md)。开跑前 `uat:scale-baseline:check:target-3m` 退出码须为 0，且容器资源是 2 核 / 2Gi。未达标记 `BLOCKED`。

评测身份是大容量池里已经存在的三个不同正式角色、三枚不同 Token，不得用一枚 Token 轮换冒充：

- 宽角色：能读本次改动的源。
- 窄角色：不能读该源。
- 对照角色：能读另一个本次没有改动的源。

| 编号 | 标准 | 测试台 |
|---|---|---|
| SC-01 | 对一个已启用源，只把新度量写入它的独立源文件并正式发布。确认前，内部读回的度量定义（名字、表达式、过滤、聚合）与该文件一致；对不上则不得确认。确认后，宽角色能问该度量。随后只改这个度量的过滤条件再发布一次：过滤未进入读回之前不得确认；确认后的 `lucy_query` SQL 带上新过滤。窄角色对这个源的 `lucy_query` 仍被拒绝。对照角色对未改源仍得到事实行。60 秒用尽而进程没有起来时，本条记 `failed`，不得写成已装载 | SPX-01 |
| SC-02 | 这条 release 记下重载窗的 `reloadRequestId` 与起止。窗内对照角色的新请求至少命中一次 `EXECUTION_RUNTIME_RELOADING`，响应里的 `requestId` 对上这次记录。停止前已经受理的在途请求可以按旧代次完整返回，但不能代替这一次 503，也不得混用新旧编译。窗口结束后未改源恢复事实行。跑次记下窗长和窗后第一次成功问数的耗时，不另设时延门槛。窗外的 503 不能被划进这条记录 | SPX-02 |
| SC-03 | 草稿校验、候选上传、只刷新目录，以及没有度量定义变化、也没有描述变化的 `reindex`，都不重启执行层。取证是容器内 `.ktx-ui/ktx.pid`、该 PID 在 `/proc/<pid>/stat` 第 22 字段的启动时间、`.ktx-ui/ktx-reload.result` 的 `requestId`、重载审计行数。冷启动后结果文件不存在时，操作后仍不存在。不得用 `capability.startedAt`。待发布内容已有定义或描述变化时，工作台「同步索引并生效」必须进入同一套装载。恢复走到索引确认时也进入同一套装载 | SPX-03 |
| SC-04 | `/publish/workbench` 的最近发布、中栏索引步骤、收尾句，以及 `/publish/history`，都把索引与问数面分成两枚状态，并且两枚都使用与 `/admin/agents` 相同的 `StatusPill`。索引已确认时只显示「索引已生效」，不显示单独的「已生效」，也不凭 `reindex.ok` 显示「KTX 索引已生效」。旧记录是「索引已生效」加「问数面未核验」。纯描述超过 32 个时看见截断句。浏览器耗时与接口耗时分列。这一条通过之后，交互评审 Q5 才改为通过 | SPX-04 |
| SC-05 | 读回失败或重载失败时，`activationStatus` 仍可为 `confirmed`，`semanticExecutionStatus=failed`，已发布 YAML 不回滚。失败期间，宽角色问本次改过的源得到 `SEMANTIC_EXECUTION_STALE`，得不到旧数；对照角色问未改源仍得到事实行。度量已经写在独立源文件里时，非所有者可以重试到 `confirmed`。问数面不是 `failed` 时重试返回 `409`。冷却未满返回 `429`。已有重载在途时返回 `already_running` 且不第二次停止。同一账号调用全局重载仍是 `403 OWNER_REQUIRED` | SPX-05 |
| SC-06 | 跑次写明 `target-3m` 与 2C／2Gi。低于该档或 lean 上的通过整次作废。一枚 Token 充当多个角色，整次失败。release 记录的重载窗之外出现 503，之后重试成功，整次失败 | SPX-06 |
| SC-07 | 只在 Schema Manifest 条目里新增度量名，并改该条目的描述。不创建、不修改独立源文件里的 `measures`。正式发布后允许重载成功。内部读回看到新描述且没有新度量名。`semanticExecutionStatus` 不得为 `confirmed`。宽角色的 `lucy_read_source` 与 `lucy_query` 得到 `SEMANTIC_EXECUTION_STALE`，不得把新描述当成对外读回。对这一条 release 的重试也不得变成 `confirmed`。把该度量写入独立源文件并再次发布到已装载后，这个源的拦截解除。页面显示问数面未装载。索引仍可为 `confirmed`，YAML 不回滚 | SPX-07 |

## 核心流程（伪代码）

```text
onSemanticPublishTerminal(release):
  keep the existing activationStatus write
  set semanticExecutionStatus = unconfirmed
  accepted = per-source measure definitions in the governance-accepted content
    definition = name, expr, filter or filters, aggregation
    compare manifest entry and independent source file
    do not use the changedSources list
    same name with a different filter or expr is a measure change
  changed = sources whose definitions differ from the previous publish
  described = up to 32 description-only sources, sorted by name
  if description-only sources were dropped:
    readbackTruncated = true
  hold the reload admission window across the daemon restart and the internal readback
  outcome = reload execution runtime once inside that same window
    drain at most 20s
    whole reload call at most 60s
    record reloadRequestId, windowStartedAt, windowFinishedAt
    do not release the window when the reload function returns
  if outcome is not a restarted daemon within 60s:
    persist semanticExecutionStatus = failed
    arm SEMANTIC_EXECUTION_STALE for sources in changed
    do not roll back the published yaml
    release the window so untouched sources accept new traffic
    return
  for each source in changed ∪ described:
    body = internal execution-runtime source read
    fileDefinitions = definitions in semantic-layer/<connection>/<source>.yaml
    if body definitions differ from accepted
       or (source is in changed and fileDefinitions do not contain accepted):
      persist semanticExecutionStatus = failed
      arm SEMANTIC_EXECUTION_STALE for sources in changed
      do not roll back the published yaml
      release the window so untouched sources accept new traffic
      return
  set semanticExecutionStatus = confirmed
  clear SEMANTIC_EXECUTION_STALE for sources in changed
  release the window

queries during the reload window:
  new calls receive EXECUTION_RUNTIME_RELOADING
  a call accepted before the stop may finish on the old compile
  do not answer from a mixture of old and new compiles

while the latest formal publish that touched a source is failed for a definition change:
  lucy_query and lucy_read_source on that source return SEMANTIC_EXECUTION_STALE
  do not return the old compile
  an untouched source still returns fact rows
  a later formal publish of that source reaching confirmed clears the gate
  older failed release records may stay failed

after confirmed:
  an authorized agent can query the new definition
  an unauthorized agent is still denied
  an untouched source still returns fact rows

retrySemanticExecution(releaseId) by a publisher admin:
  reject with 409 unless this release is failed
  reject with 429 unless 60s have passed since the previous attempt
  if a reload is in flight, return already_running and do not stop a second time
  otherwise run the same settlement once and write the reload audit
  a manifest-only release stays failed
  this route is not the owner-only global reload
```

## 交互合同

- 路由：/publish/workbench、/publish/history
- 基准页：/admin/agents
- 一件事：在现有发布记录上同时看见索引是否生效、问数面是否装载
- 状态：首访：最近发布或发布记录能看见索引与问数面两枚状态，索引只写索引已生效；空：不适用：本条不改变没有发布记录时的既有空态；加载：问数面待确认时记录保持可见并写明待确认；错误：发布记录读取失败时面板内写明原因，并用该页既有重试；0 条：不适用：本条不改变零条的含义；成功：问数面已装载只在度量定义读回成功后出现，纯描述超过 32 个时同时看见截断句；部分：索引已生效且问数面未装载时两枚状态同时可见，中栏索引步骤不显示单独的已生效
- 主动作：不新增 primary。不做新的页头按钮。发布仍用发布工作台既有主按钮。错误态重试用该页既有重试
- 决定信息：问数面待确认、已装载、未装载或未核验时能看见这句和索引已生效。只写在 Schema Manifest 条目里的度量显示未装载，不显示已装载。纯描述被截断时看见「已核验全部度量变更及前 32 项纯描述变更，其余纯描述未逐项读回」
- 术语：本条新增「索引已生效」「问数面待确认」「问数面已装载」「问数面未装载」「问数面未核验」「新口径尚未装载到问数面」。发布、执行层已登记
- 台账：无新台账
- 状态维度：索引状态与问数面状态分开呈现。同一状态维度不得互相否定

## 元素清单

- E1｜/publish/workbench｜首访｜最近发布｜能看见索引与问数面两枚状态。索引只写索引已生效。中栏步骤和收尾句不显示单独的已生效
- E2｜/publish/workbench｜加载｜最近发布｜问数面待确认时记录保持可见并写明待确认
- E3｜/publish/workbench｜错误｜最近发布｜读取失败时面板内写明原因，并用该页既有重试
- E4｜/publish/workbench｜成功｜最近发布｜问数面已装载只在度量定义读回成功后出现。超过 32 个纯描述时看见截断句
- E5｜/publish/workbench｜部分｜最近发布｜索引已生效且问数面未装载时两枚状态同时可见。中栏不显示单独的已生效
- E6｜/publish/workbench｜主动作｜页头｜不新增主按钮，不做新按钮
- E7｜/publish/workbench｜决定信息｜最近发布｜能看见索引已生效和问数面状态。只改 Schema Manifest 时看见未装载。截断时看见截断句
- E8｜/publish/history｜首访｜发布记录｜能看见索引与问数面两枚状态。旧记录是索引已生效加问数面未核验，不出现单独的已生效
- E9｜/publish/history｜加载｜发布记录｜问数面待确认时记录保持可见并写明待确认
- E10｜/publish/history｜错误｜发布记录｜读取失败时面板内写明原因，并用该页既有重试
- E11｜/publish/history｜成功｜发布记录｜问数面已装载只在度量定义读回成功后出现。超过 32 个纯描述时看见截断句
- E12｜/publish/history｜部分｜发布记录｜索引已生效且问数面未装载时两枚状态同时可见
- E13｜/publish/history｜主动作｜页头｜不新增主按钮，不做新按钮
- E14｜/publish/history｜决定信息｜发布记录｜能看见索引已生效和问数面状态。只改 Schema Manifest 时看见未装载。截断时看见截断句

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 「索引已生效」「问数面待确认」「问数面已装载」「问数面未装载」「问数面未核验」「新口径尚未装载到问数面」。索引已生效只表示 activationStatus 已确认，不写成单独的「已生效」，也不写成「KTX 索引已生效」。问数面四词只表示执行层读回，不替代索引状态。开发授权后再写入术语标准。旧记录没有该字段时用问数面未核验，不得显示问数面已装载。截断句是：「已核验全部度量变更及前 32 项纯描述变更，其余纯描述未逐项读回」。

本条新增的用户可见状态，先在这里登记，开发授权后再写入术语标准：

| 英文 | 中文 | 不用 | 含义 |
|---|---|---|---|
| Index activation | 索引已生效 | 单独的「已生效」 | `activationStatus=confirmed`。只表示索引与 field-exposure 代次 |
| Semantic execution unconfirmed | 问数面待确认 | 发布完成 | 自动装载尚未读回 |
| Semantic execution confirmed | 问数面已装载 | 已生效 | 内部读回的度量定义与治理面接受的发布内容一致，且定义写在独立源文件里 |
| Semantic execution failed | 问数面未装载 | 发布失败 | 索引可以已生效；YAML 不因此回滚。只写在 Schema Manifest 条目里的度量也落在这里 |
| Semantic execution unknown | 问数面未核验 | 已装载 | 旧记录没有该字段。旁边的索引芯片仍是索引已生效，不是单独的已生效 |
| Semantic execution stale | 新口径尚未装载到问数面 | 度量不存在 | `SEMANTIC_EXECUTION_STALE`。失败期间，本次定义有变的源不返回旧编译。请等待治理管理员重试装载后再问 |
| Retry not failed | 这条发布的问数面不是未装载，不能重试装载 | 发布失败 | 问数面不是 `failed` 时，重试返回 `409` |
| Retry cooling down | 问数面装载刚刚重试过，请稍后再试 | 请联系所有者 | 冷却 60 秒未满时，重试返回 `429` |

`MCP`、`KTX`、执行层、重载执行层沿用术语标准已有条目。

交互评审 Q5 说明：v0.4 的不通过原因是发布工作台和发布记录的状态芯片与 /admin/agents 的 StatusPill 不是同一套。修复已写入本 Spec 冻结参数与 SC-04：开发时两枚状态改用该套 StatusPill，基准页仍是 /admin/agents。浏览器证据由 SPX-04 独立取证，Q5 通过不主张 UAT。

## 候选说明

工作区里的发布终态、重载函数和「已生效」文案都还是现行行为。本草案不把它们写成已经满足出口。
