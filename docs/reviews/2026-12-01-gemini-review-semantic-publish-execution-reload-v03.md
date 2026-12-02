# REQ-0148 语义正式发布后问数面装载新口径 v0.3 独立对抗审阅报告

退回修订。

| 元数据 | 内容 |
|---|---|
| 评审对象 | REQ-0148 草案套件 v0.3（`Spec` / `Plan` / `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` 的 `suite.md`、`cases.md`、`fixtures.md` / `REQ-0148` 与 `REQ-0149` 需求条目） |
| 评审日期 | 2026-12-01 |
| 评审角色 | 独立对抗审阅（非实现者，非终稿确权人） |
| 基线对照 | 前序 v0.1 审阅报告 `docs/reviews/2026-12-01-gemini-review-semantic-publish-execution-reload.md`（未覆盖）；现行源码只读核对 |
| 评审结论 | **退回修订**（A2 存在未闭合阻塞；另检出 4 项高优先级缺口、1 项中优先级缺口、1 项低优先级元数据漂移） |

## 发现表

| ID | 严重度 | 位置 | 问题 | 建议处置 | 是否已写入仓库 |
|---|---|---|---|---|---|
| V3-01 | 阻塞 | `docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`「冻结参数·读回证据」「核心流程（伪代码）」；`docs/plans/lucy-20261201-semantic-publish-execution-reload-plan.md`「实施顺序」第 2 步；`webui/server/admin/mcp-runtime-reload.ts:486-491` | ① 现行 `reloadExecutionRuntime` 在返回前经 `retireReloadOwner` 释放 `owner.lease`，草案仅写「读回在重载调用返回之后、准入放开之前完成」，未要求重载窗租约跨越读回全阶段；② 核心流程在 60 秒用尽与两处读回失败分支均仅写 `set semanticExecutionStatus = failed; return`，未规定「必须先持久化 `failed` 并对 `changed` 源武装 `SEMANTIC_EXECUTION_STALE` 拦截，再释放重载窗放行新流量」，按字面执行要么先放开准入导致问数拿到旧编译，要么永不放开准入连带阻断未改源 | 将重载窗租约明确延伸至内部读回完成，并在 Spec 核心流程与 Plan 第 2 步写死失败分支的原子顺序：先落盘 `semanticExecutionStatus=failed` 并启用受影响源 `SEMANTIC_EXECUTION_STALE` 拦截，再释放重载窗放行未改源 | 否 |
| V3-02 | 高 | `docs/qa/uat/suites/semantic-publish-execution-reload/cases.md`「SPX-07」第 2–4 步 vs `docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`「冻结参数·确认集 / 失败期间问数」「核心流程（伪代码）」 | `spec.md` 规定 Schema Manifest 条目参加比较（`t_00022` 属于本次度量定义有变的源），且失败期间对定义有变的源调用 `lucy_read_source` 必须返回 `SEMANTIC_EXECUTION_STALE`；但 `cases.md` SPX-07 第 2–4 步要求在 `semanticExecutionStatus=failed` 后用宽角色调 `lucy_read_source` 并断言返回新描述且不含 `uat_spx_manifest_only`，两处合同直接互相否定 | 在 SPX-07 中区分两类证据：宽角色调用 `lucy_read_source` / `lucy_query` 断言返回 `SEMANTIC_EXECUTION_STALE`；「描述已是新文本、度量名缺失」改由服务端内部读回记录或执行层直连取证（或同步修改 Spec 仅对 `lucy_query` 返回 `SEMANTIC_EXECUTION_STALE`） | 否 |
| V3-03 | 高 | `docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`「第一性原理」第 5 行、「冻结参数·失败期间问数」、「核心流程（伪代码）」；`docs/qa/uat/suites/semantic-publish-execution-reload/cases.md`「SPX-07」第 7 步 | 虽已写出「把同一度量写入该源的独立源文件后再正式发布」的逃生路径，但合同未规定跨 release 的 `SEMANTIC_EXECUTION_STALE` 解除规则（仅看该源最新一条正式发布，还是任意历史 `failed` 记录都会继续拦截）。历史只改 Manifest 的 release 永久保持 `failed`，若不写明新 release `confirmed` 后自动覆盖解除，该源可能被旧 `failed` 永久锁死；SPX-07 第 7 步也未说明收回 Manifest 后是否需重发以恢复该源 | 在 Spec「冻结参数·失败期间问数」与核心流程明确：`SEMANTIC_EXECUTION_STALE` 按每个 source 最近一次涉及该源的正式发布状态判定；后续正式发布将该源推进到 `confirmed`（或撤回变更后重新发布确认）即自动解除该源的 `SEMANTIC_EXECUTION_STALE` | 否 |
| V3-04 | 高 | `docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`「与已有合同的边界」触发表；`webui/server/index.ts:3362,3436,3458`；`webui/server/semantic-release-restore.ts:1009,1593`；`webui/src/pages/publish/PublishWorkbench.tsx:336,513,947` | 触发表漏掉了两条现行会落盘正式 YAML 并推到发布/索引终态的写路径：① `/publish/history` 的整批恢复（`POST /api/semantic-assets/releases/:id/restore`）与恢复重试索引（`POST /api/semantic-assets/releases/:id/restore-retry-index`），二者均写入 `status="published"`、`activationStatus="confirmed"`，但在触发表完全缺席；② `/publish/workbench` 既有主按钮「同步索引并生效」（`PublishWorkbench.tsx:513,947`）实际调用 `POST /api/semantic-assets/reindex` 而非 `POST /api/semantic-assets/publish`，触发表仅笼统把 `reindex` 标为「否」，未澄清表编辑后点工作台主按钮是否不重载 | 在触发表中显式列出 `restore` 与 `restore-retry-index` 的归属（自动重载一次，或显式列入非目标并定义其 `semanticExecutionStatus`），并明确澄清工作台主按钮「同步索引并生效」与 `POST /api/semantic-assets/publish` 的关系 | 否 |
| V3-05 | 高 | `docs/specs/lucy-20261201-semantic-publish-execution-reload-spec.md`「验收标准·SC-04」「交互评审·Q5」；`docs/qa/uat/suites/semantic-publish-execution-reload/cases.md`「SPX-04」；`webui/src/components/semantic-assets/PublishRecentReleases.tsx:111-119` | SPX-04 确实要求前端可见「索引已生效」文案，但 SC-04 与 SPX-04 均未对 Q5 要求「开发时两枚状态改用 `/admin/agents` 同套 `StatusPill` 组件」设置任何验收断言，导致实现者可以只改文案不换组件就让 SPX-04 通过，Q5 持续不闭合 | 在 SC-04 与 SPX-04 增补「两枚状态使用与 `/admin/agents` 一致的 `StatusPill` 组件，开发后复核关闭 Q5」的验证项 | 否 |
| V3-06 | 中 | `docs/qa/uat/suites/semantic-publish-execution-reload/cases.md`「SPX-03」第 1 步；`scripts/runtime/docker-entrypoint.sh:696` | 容器启动时会 `rm -f .ktx-ui/ktx-reload.result`（`docker-entrypoint.sh:696`），若 SPX-03 在首次重载前运行，该文件初始不存在而非含 `requestId` 的 JSON；另 PID 启动时间未指定采集命令（应读 `/proc/<pid>/stat` 第 22 字段，避免假设精简镜像安装 `ps`） | 在 SPX-03 第 1 步补充「若 `.ktx-ui/ktx-reload.result` 初始不存在，则断言操作后仍不存在」以及「PID 启动时间以 `/proc/<pid>/stat` 第 22 字段为准」 | 否 |
| V3-07 | 低 | `docs/backlog/entries/REQ-0148-semantic-publish-execution-reload.md` 元数据表「授权边界」 | Spec 与 Plan 已升至 `v0.3`，该条目「授权边界」仍写 `v0.1 起草` | 同步修订为 `v0.3 起草` | 否 |

## A1–A10 逐项判定与证据

| 编号 | 判定 | 文件与小节／源码证据 | 判定说明 |
|---|---|---|---|
| **A1** | **通过** | `spec.md`「冻结参数·确认集 / 读回证据」「验收标准·SC-01」「核心流程（伪代码）」；`cases.md`「SPX-01」第 3、5 步 | 确认集与内部读回明确覆盖名字、表达式、过滤条件与聚合，禁止只比名字；同名改过滤的第二次发布在 SC-01 与 SPX-01 第 5 步均为必做前置门槛，未进入内部读回前不得 `confirmed`，确认后要求 `lucy_query` SQL 带上新过滤。 |
| **A2** | **不通过（阻塞）** | `spec.md`「冻结参数·读回证据」「核心流程（伪代码）」；`plan.md`「实施顺序」第 2 步；`webui/server/admin/mcp-runtime-reload.ts:486-491`；`webui/server/runtime/mcp-process-work.ts:34-66` | 现行 `reloadExecutionRuntime` 返回前经 `retireReloadOwner` 调用 `owner.lease?.release()` 释放重载窗；而 Spec 核心流程在 60 秒用尽和两处读回失败分支均直接 `set semanticExecutionStatus = failed; return`，既未规定租约延展至读回结束，也未规定「先落盘 `failed` 并对 `changed` 源武装 `SEMANTIC_EXECUTION_STALE`，再放开新流量」，存在先放行漏旧编译或失败后永不放行未改源的双重缺口。 |
| **A3** | **通过** | `spec.md`「受影响画像·P1」「第一性原理」「冻结参数·失败期间问数」「验收标准·SC-05」「核心流程（伪代码）」；`cases.md`「SPX-05」第 3 步 | `SEMANTIC_EXECUTION_STALE` 严格限定在本次度量定义有变的源，未改源明确保持返回事实行，不会把未改源连带拒绝。（注：SPX-07 第 3 步对改过 Manifest 的源调 `lucy_read_source` 却断言读出新描述，与本规则存在内部冲突，已另记 V3-02。） |
| **A4** | **通过** | `spec.md`「第一性原理」第 5 行、「背景」第 3 段、「验收标准·SC-07」；`REQ-0149` 条目 | 合同已在「第一性原理」第 5 行明确给出逃生：「把同一度量写入该源的独立源文件后再正式发布。本条不自动展开文件，也不改 KTX」。但跨 release 解除 `SEMANTIC_EXECUTION_STALE` 的状态覆盖规则仍未写清，已另记高优先级发现 V3-03。 |
| **A5** | **通过** | `spec.md`「冻结参数·重载预算」「验收标准·SC-01」；`cases.md`「SPX-02」第 5 步 | SC-01 末尾明确规定「60 秒用尽而进程没有起来时，本条记 `failed`，不得写成已装载」，与成功路径要求不互相否定。 |
| **A6** | **通过** | `spec.md`「验收标准·SC-02」；`suite.md`「判定」；`cases.md`「SPX-02」第 3–4 步 | 已明确禁止用「停止前已经返回事实行」代替窗内 `EXECUTION_RUNTIME_RELOADING` 的 503 命中，并将停止前已受理请求的旧代次返回拆分为独立第 4 步。 |
| **A7** | **通过**（实操细化见 V3-06；运行态容器 `ps` 未核实） | `scripts/runtime/docker-entrypoint.sh:112,115,329-345,445,696`；`webui/server/admin/mcp-runtime.ts:365-391`；`cases.md`「SPX-03」第 1–3 步 | 四项取证在现行容器设计中均存在对应事实源：`.ktx-ui/ktx.pid` 由 `ktx_start_daemon` 写入（445 行）；PID 启动时间在 Linux 容器内可由 `/proc/<pid>/stat` 读取（运行态镜像是否装有 `ps` 本轮未核实）；`.ktx-ui/ktx-reload.result` 由 `ktx_write_reload_result` 写入 `requestId`（但冷启 696 行会清空，须补「不存在→仍不存在」口径）；重载审计写入 `config_change_log` 的 `change_type='execution_runtime_reload'`（`mcp-runtime.ts:375`）。未回退到 `capability.startedAt`。 |
| **A8** | **不通过（高）** | `spec.md`「验收标准·SC-04」「交互评审·Q5」；`plan.md`「实施顺序」第 4 步；`cases.md`「SPX-04」第 2–4 步；`webui/src/components/semantic-assets/PublishRecentReleases.tsx:111-119` | SPX-04 确实能看到「索引已生效」文案，且排除了中栏与收尾句的单独「已生效」和「KTX 索引已生效」；但 SC-04 与 SPX-04 未把 Q5 要求的「改用 `/admin/agents` 同套 `StatusPill` 组件」写成验收项，实现者可不换芯片直接让 SPX-04 通过。 |
| **A9** | **不通过（高）** | `spec.md`「与已有合同的边界」触发表；`cases.md`「SPX-03」第 2 步；`webui/server/index.ts:3362,3436,3458`；`webui/server/semantic-release-restore.ts:1009,1593`；`webui/src/pages/publish/PublishWorkbench.tsx:336,513,947` | 「只 reindex 不重载」已写入 SPX-03 第 2 步；但触发表遗漏了 `/publish/history` 的 `POST /api/semantic-assets/releases/:id/restore` 与 `restore-retry-index`（现行均走到 `status="published"` 与 `activationStatus="confirmed"`），且未澄清 `/publish/workbench` 主按钮「同步索引并生效」实际走 `POST /api/semantic-assets/reindex` 而非 `POST /api/semantic-assets/publish` 的边界。 |
| **A10** | **通过** | `spec.md`「受影响画像」4 行及表下说明、「第一性原理」 | 4 类画像均给出复合判定并写明未触碰子面；`P1·问数面 ↓` 的补偿路径挂在 SC-01、SC-02、SC-05 上，且明确论证了有界可重试拒绝与未改源直出事实行不违反「主路径可用性优先」。 |

## 建议替换句（供修订参考，未写入仓库）

### 1. 闭合 V3-01（替换 `spec.md`「核心流程（伪代码）」重载与读回段落）

```text
  acquire reload admission window (held across daemon restart AND internal readback)
  outcome = reload execution runtime once (sharing the same admission window lease)
    drain at most 20s
    whole reload call at most 60s
    record reloadRequestId, windowStartedAt, windowFinishedAt
  if outcome is not a restarted daemon within 60s:
    set semanticExecutionStatus = failed
    arm per-source SEMANTIC_EXECUTION_STALE gate for all sources in changed
    do not roll back the published yaml
    release reload admission window (open new traffic for untouched sources)
    return
  // Keep reload admission window closed during readback
  for each source in changed ∪ described:
    body = internal execution-runtime source read (bypasses external proxy admission)
    fileDefinitions = definitions in semantic-layer/<connection>/<source>.yaml
    if body definitions differ from accepted
       or (source in changed and fileDefinitions do not contain accepted):
      set semanticExecutionStatus = failed
      arm per-source SEMANTIC_EXECUTION_STALE gate for all sources in changed
      do not roll back the published yaml
      release reload admission window (open new traffic for untouched sources)
      return
  set semanticExecutionStatus = confirmed
  clear per-source SEMANTIC_EXECUTION_STALE gate for all sources in changed
  release reload admission window (open new traffic)
```

### 2. 闭合 V3-02（替换 `cases.md` SPX-07 第 3–4 步）

> 3. `semanticExecutionStatus` 为 `failed`，不是 `confirmed`。同时留存本次服务端内部读回证据（或测试台直连执行层读源结果），证明该源描述已是新文本、度量名不含 `uat_spx_manifest_only`。
> 4. 用宽角色调 `lucy_read_source` 与 `lucy_query`，均得到 `SEMANTIC_EXECUTION_STALE`，不得返回旧编译；对照角色问未改源 `t_00001` 仍返回事实行。

### 3. 闭合 V3-03（补充 `spec.md`「冻结参数·失败期间问数」）

> 本次度量定义有变的源，`lucy_query` 与 `lucy_read_source` 返回 `SEMANTIC_EXECUTION_STALE`，不返回旧编译。未改源仍返回事实行，未授权身份仍被拒。该拦截按每个 source 最近一次涉及该源的正式发布状态判定：当管理员把度量写入独立源文件并完成后续正式发布达到 `confirmed`（或撤回无效变更并重新发布达到 `confirmed`）后，该源的 `SEMANTIC_EXECUTION_STALE` 自动解除，即使历史只改 Manifest 的 release 记录仍保持 `failed`。

### 4. 闭合 V3-04（补充 `spec.md`「与已有合同的边界」触发表）

| 路径 | 是否重载执行层 |
|---|---|
| `POST /api/semantic-assets/publish` 走到索引成功且 field-exposure 激活成功 | 自动一次 |
| `POST /api/semantic-assets/releases/:id/restore` 与 `POST /api/semantic-assets/releases/:id/restore-retry-index` 走到 `activationStatus=confirmed` | 【需委托人定稿二选一：自动一次（同正式发布确认流程），或显式列入本条非目标并将问数面标为 `unknown`】 |
| `POST /api/semantic-assets/validate`、候选上传、`POST /api/catalog/reload`、`POST /api/catalog/assets/upload` | 否 |
| 发布工作台调用 `POST /api/semantic-assets/reindex`（含未走 `POST /api/semantic-assets/publish` 的「同步索引并生效」／「同步索引」／「全量重建索引」） | 否（若表编辑页变更走「同步索引并生效」亦需更新问数面，须另行明确是否纳入自动重载） |

### 5. 闭合 V3-05（补充 `spec.md` SC-04 与 `cases.md` SPX-04）

> SC-04 补充：两枚状态芯片改用与基准页 `/admin/agents` 一致的 `StatusPill` 组件，验收时同步确认交互评审 Q5 由「不通过」转为「通过」。

### 6. 闭合 V3-06（替换 `cases.md` SPX-03 第 1 步）

> 1. 记录容器内 `.ktx-ui/ktx.pid`、该 PID 的进程启动时间（读 `/proc/<pid>/stat` 第 22 字段）、`.ktx-ui/ktx-reload.result` 的 `requestId`（若容器冷启后尚未重载、文件不存在，则记为 `absent` 并断言操作后仍为 `absent`），以及重载审计行数（`config_change_log` 中 `change_type='execution_runtime_reload'`）。

---

权威文本仍是 v0.3 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权。
