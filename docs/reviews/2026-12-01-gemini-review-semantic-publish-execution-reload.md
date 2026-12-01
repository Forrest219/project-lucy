退回修订。

# REQ-0148 语义正式发布后问数面装载新口径（v0.1 草案套件）独立对抗审阅报告

| 元数据 | 内容 |
|---|---|
| 评审对象 | REQ-0148 v0.1（S1 草案套件：Spec / Plan / UAT suite / cases / fixtures / backlog entry / 登记行） |
| 评审日期 | 2026-12-01 |
| 评审角色 | project-lucy 独立对抗审阅（非实现者、非终稿确权人） |
| 评审结论 | **退回修订** |
| 权威文本状态 | 权威文本仍是 v0.1 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权 |

---

## 一、发现表

| ID | 严重度 | 位置 | 问题 | 建议处置 | 是否已写入仓库 |
|---|---|---|---|---|---|
| F-01 | **阻塞** | Spec 冻结参数「读回证据」、核心流程、SC-01；`cases.md` SPX-01 | 仅比对「度量名集合一致」；当已有同名度量的 `filter` 或 `expr` 变更时，旧编译仍满足名字一致而被误判为 `confirmed` | 读回证据升级为「规范化度量定义摘要（含 `name`、`expr`、`filter`/`filters`、`agg` 等语义体）一致」；SPX-01 增加同名度量改 `filter` 对照步（见第四节替换句） | 否 |
| F-02 | **阻塞** | Spec 冻结参数「重载预算」、核心流程、SC-01；`docker-entrypoint.sh:506`；`admin/mcp-runtime-reload.ts:46,340,454` | 直接沿用 P1-69 的 60 秒总预算（其中 `ktx_reload_stage 20000` 限启动 20 秒、`callUpstreamTool` 限核验 10 秒），在 `target-3m`（3,200 启用表、2C/2Gi）下叠加全量语义装载与至多 32+ 源逐源读回，无实测预算拆分与可达性证明，却要求 SC-01 必达 `confirmed` | 先在 `target-3m` 2C/2Gi 实测 KTX 重启＋首源读回耗时，明确读回是否计入 60 秒总预算、并发/批读上限及超预算时的诚实失败语义，或将读回与重载解耦为独立有界阶段（见第四节替换句） | 否 |
| F-03 | **阻塞** | Spec 冻结参数「读回证据」、核心流程；`mcp-proxy.ts:8619`；`admin/mcp-runtime-reload.ts:340`；`mcp-process-work.ts:34` | 读回身份、调用路径（直连 KTX `:7878` `sl_read_source` 还是经 Lucy Proxy `:7879` `lucy_read_source`）及是否绕过重载准入屏障全部空白。若走 Proxy 会撞上 `EXECUTION_RUNTIME_RELOADING` 或管理员无 MCP Token/ACL；若在屏障释放后再读回，则窗口关闭后未验证的旧进程已对外服务 | 明确读回为服务端内部直连 KTX 上游 `sl_read_source`（使用 `KTX_INTERNAL_TOKEN`，复用 `callUpstreamTool` 通道，在 `retireReloadOwner` 释放重载屏障前完成），不经对外 Proxy ACL（见第四节替换句） | 否 |
| F-04 | **阻塞** | Spec D5、第一性原理、受影响画像 P1；`semantic-assets.ts:4538`；`field-exposure.ts:973` | 失败不回滚 YAML 且 `activationStatus` 保持 `confirmed`，但完全未规定 `semanticExecutionStatus=failed` 期间、重试成功之前，P1 问数方调 `lucy_query` 返回什么。按现行代码 `admissionMode=OPEN` 且 `reloadWindow=null`，问数方会静默拿到旧口径数或 `not a pre-defined measure`，直接违背「不得静默旧口径」 | 明确 `failed` 期间对受影响源（或整实例）的问数处置合同：要么 fail-closed 返回明确可重试码（附原因与等待管理员重试指引），要么若允许继续读旧口径则必须在响应 `_meta`/告警中显式披露旧口径并把 P1 判 `↓` 走委托人显式取舍（见第四节替换句） | 否 |
| F-05 | **阻塞** | Spec D8、冻结参数「重试」、受影响画像 P3；`admin/mcp-runtime.ts:456-470` | `POST /api/semantic-assets/releases/:id/retry-semantic-execution` 向任一非所有者发布管理员开放，但底层动作仍是全进程 KTX stop/start 并打开全实例 503 重载窗；且无「仅限 `failed` 态」「仅限最新 release」「最小冷却间隔 / 次数上限」约束，实质扩大 Spec 191 所有者门并引入 P1 可用性抖动风险 | 增加四项硬护栏：仅允许 `semanticExecutionStatus === "failed"`、仅允许最新一次已发布 release、复用全局 single-flight 闸门且加有界冷却（如 ≥60s）与审计留痕；重评 P3 画像（见第四节替换句） | 否 |
| F-06 | **阻塞** | Spec SC-02；`cases.md` SPX-02 | SPX-02 允许「在进程停止前已经返回事实行」替代 `EXECUTION_RUNTIME_RELOADING`，在短窗口或请求稍早发出时必然通过，无法证明重载窗准入生效，也无法证明无新旧编译混用 | 拆分为两个必测断言：① 窗内至少命中一次携带匹配 `requestId`/`deadlineAt` 的 HTTP 503 `EXECUTION_RUNTIME_RELOADING`；② 停止前已受理在途请求按旧代次完整返回且不出现新旧字段混用，窗后新请求返回新口径（见第四节替换句） | 否 |
| F-07 | **阻塞** | Spec SC-03；`cases.md` SPX-03；`admin/mcp-runtime.ts:285-330`；`docker-entrypoint.sh:467` | SPX-03 用「执行层启动时间不变」取证，但现行 `GET /api/admin/mcp-runtime/status` 并无 KTX 守护进程启动时间字段；`.ktx-ui/ktx-reload.capability` 的 `startedAt` 是 supervisor 启动时间，KTX 重启时不会变化，会导致 SPX-03 不可执行或误判通过 | 改为以下两者之一：① 作为前置在状态接口暴露真实 `daemonPid` / `daemonStartedAt`；② 在 SPX-03 明确以容器内 `.ktx-ui/ktx.pid`＋进程启动时间不变＋零新增 `execution_runtime_reload` 审计＋`ktx-reload.result` `requestId` 不变取证（见第四节替换句） | 否 |
| F-08 | **阻塞** | Spec 受影响画像；`docs/governance/user-personas.md` §4.2、§4.4 | 正式发布新增自动 KTX 重启窗（对 P1 新增 503 拒绝）且 C3 空白导致 `failed` 期间静默旧数，却将 P1 判为 `↑` 且无纯 MCP 补偿；四行全部 `↑` 且未按 8 子面展开，违反 `user-personas.md` 最差口径与产品级复核门槛 | P1 改为 `P1·问数面 ↓／P1·报告面 ＝`，补纯 MCP 重试补偿路径并挂验收编号，完成 §4.4 产品级复核；其余三画像按子面逐一核对（见第四节替换句） | 否 |
| F-09 | **高** | Spec 背景、具名修订；`webui/docs/191-execution-runtime-reload-spec.md` §1.1 | 草案断言 KTX 在 `mcp start` 时装载度量、推翻 Spec 191 §1.1「`local-sl.js:88-101` 实时读盘」，但未附 KTX 源码锚点或「仅重启 KTX 不改磁盘即恢复」的隔离对照证据（本轮无法读取外部 `/Users/zhangxingchen/Projects/ktx` 源码，KTX 侧机理未核实） | 在 Spec 补齐 KTX `0.16.0` 对应源码文件/符号锚点或可复现的隔离对照证据，证明仅重启 KTX daemon 即可消除 `not a pre-defined measure` | 否 |
| F-10 | **高** | Spec 背景、D1；`semantic-assets.ts:2505-2561`；`field-exposure.ts:973-1010` | `activateFieldExposureServingFromSnapshot`（无论有无 field-exposure 文件）均将上一份 `semanticDefinitionView.digest` 原样带入新代次；草案背景点出了该事实，但 D1–D9 与 SC-01–06 均未要求推进该摘要，导致 `semanticExecutionStatus=confirmed` 后代次摘要仍指向旧定义 | 在 D1/核心流程/SC-01 中明确：语义发布激活或执行层确认后，同步按发布后语义内容推进 `semanticDefinitionView.digest`（或明确其不属于本条并说明无消费方依赖，禁止留空） | 否 |
| F-11 | **高** | Spec 冻结参数「确认集」、核心流程；`semantic-assets.ts:2948-2953` | 未定义「度量集合发生变化」与「仅描述变化」的 diff 口径；现行 `validateSemanticAssets` 对 `schemaManifest` 会把整份文件所有表名全部写入 `changedSources`，整文件写回时易把未改源放大成全库读回并打爆 60 秒预算 | 明确确认集按「发布前后单源 YAML AST 语义 diff」计算（区分度量定义集合变更 vs 仅描述变更 vs 未变更），禁止直接用 `changedSources` 全集或文件哈希代替（见第四节替换句） | 否 |
| F-12 | **高** | Spec D1、与已有合同的边界；`semantic-assets.ts:3632`；`PublishWorkbench.tsx:314`；`index.ts:3195` | 现行系统存在三条语义写/发布路径：① `POST /api/catalog/assets/upload`（Manifest 上传）；② `POST /api/semantic-assets/publish`（既可发 overlay 也可发 `schemaManifest`）；③ `POST /api/semantic-assets/reindex`（发布工作台「同步索引并生效」主按钮）。草案未说明 `schemaManifest`-only 的 `/publish` 是否排除重启，也未说明 `/publish/workbench` 点击「同步索引并生效」（走 `/reindex`）是否触发自动重载 | 逐路由列表明示触发矩阵：`/catalog/assets/upload`、`/schema-manifests/*/tables`、`/catalog/reload`、`/validate` 不重启；明确 `/publish`（含仅 manifest 时是否排除）与 `/reindex`（带业务变更时是否触发）的精确边界 | 否 |
| F-13 | **高** | Spec D7、交互合同、元素清单 E1–E14；`PublishWorkbench.tsx:866,1242`；`PublishRecentReleases.tsx:47`；`semantic-release-status.ts:106` | 工作台中栏步骤条 `PublishWorkbench.tsx:866` 在 `reindex.ok` 时仍显示裸「已生效」，收尾文案 `:1242` 显示「KTX 索引已生效」（仅依赖 `reindex.ok` 而非 `activationStatus=confirmed`），与右栏「索引已生效」/「生效状态待确认」在同一页互相否定；元素清单 E1–E7 仅覆盖右栏「最近发布」，漏掉中栏两处 | 将中栏步骤条 `:866` 与收尾文案 `:1242` 纳入交互合同与元素清单，统一改用与 `activationStatus` 一致的文案，禁止仅凭 `reindex.ok` 显示「已生效」或「KTX 索引已生效」 | 否 |
| F-14 | **高** | Spec SC-02、SC-06；`stability-sentinel.mjs:270-303`；`scale-baseline.md` §1.2 | `stability-sentinel.mjs` 仅豁免 `health.status=degraded`（且 `readyz=200`），并不支持「具名重载窗」起止边界；若传入 `--mcp-url` 则窗内 503 直接判 FAIL，若不传则哨兵根本不测 503。草案未规定具名窗口起止的机读锚点，存在把窗外 503 划入窗内洗绿的漏洞 | 规定具名重载窗起止仅以服务端 `[lucy-reload]` `acquire`/`release` 日志（绑 `requestId` 与 `deadlineAt`）及 503 响应体自带的 `requestId`/`rejectedAt` 精确闭包核对，禁止人工划窗 | 否 |
| F-15 | **高** | Spec 第一性原理；`DEVELOPMENT.md`「第一性原理：主路径可用性优先」 | 第一性原理表未点名部署实况客户端（纯 MCP 客户端无 WebUI 账号），且 `failed` 行只给了发布管理员（P2）的重试逃生，未给出合法问数方（P1）在 `failed` 期间的纯 MCP 下一步 | 补写目标客户端（纯 MCP：Cursor/Claude/WorkBuddy 等，无 WebUI 账号）与 P1 在 `failed` 期间的可执行下一步（与 F-04 联动） | 否 |
| F-16 | **中** | Spec D2；`webui/server/semantic-release-status.ts:13-14,106`；`semantic-batch-audit.ts:174` | `semantic-release-status.ts` 注释把 `activationStatus=confirmed` 定义为「是否已知 Agent 能读到新语义」，且 `describeSemanticActivationStatus` 返回裸「已生效」；草案不改该字段却未明确既有后端读者的口径与该注释/描述函数的修订范围 | 明确修订 `semantic-release-status.ts` 注释与 `describeSemanticActivationStatus`（或将其标记为仅表示索引代次），并列出不改读新字段的既有控制面/恢复读者清单与影响边界 | 否 |
| F-17 | **中** | Spec D7、元素清单 E1/E5/E8/E12；`PublishRecentReleases.tsx:45-50`；`PublishHistory.tsx:480-550` | 对历史 `activationStatus=confirmed` 但缺 `semanticExecutionStatus` 的旧记录，若仅追加新芯片不改旧分支，`PublishRecentReleases` 仍会显示裸「已生效」；`PublishHistory` 目前甚至未渲染 `activationStatus` 列 | 元素清单 E1/E4/E8/E11 显式要求「索引状态芯片固定使用『索引已生效』，不得出现单独的『已生效』，与问数面芯片（含旧记录『问数面未核验』）并列呈现」 | 否 |
| F-18 | **中** | Spec 交互合同「基准页」、交互评审 Q5；`AgentList.tsx`；`PublishHistory.tsx`；`PublishRecentReleases.tsx` | 基准页写 `/admin/agents`，但该页使用 `StatusPill`、`AsyncRegion`、`MetricCard`，而 `PublishRecentReleases` 使用裸 Tailwind `rounded-pill`、`pl-notice`/`pl-error`，`PublishHistory` 使用 `.pl-publish-history-status`；Q5 标「通过」不实 | 将基准页改为 `/publish/history`（或在改造中明确采用 `components/ui` `StatusPill` 并把 Q5 暂标不通过直至对齐） | 否 |
| F-19 | **中** | Spec 冻结参数「确认集」、交互评审 Q4、元素清单；Plan Step 3 | `readbackTruncated=true` 无用户可见文案、无术语登记、无元素清单条目、无 SC/SPX 断言；超过 32 个纯描述变更时仍显示「问数面已装载」，误导治理方以为全部描述均已核验，与 Q4「截断或隐藏时能否看见原因：通过」矛盾 | 为 `readbackTruncated=true` 增加用户可见提示（如「已抽检前 32 项纯描述变更，其余未逐项读回」）、补术语登记并纳入 E4/E11 与 SC-04 | 否 |
| F-20 | **中** | `fixtures.md`；`cases.md` SPX-R0；`scripts/uat/seed-target-3m.mjs:100-175` | `seed-target-3m.mjs` 仅写入 `wideRoleId`/`smallRoleId`/`catalogBoundRoleId` 角色，未在 `fixtures.md` 锁定三角色的选定规则与绑定 Agent/Token 的确定性获取方式；若池中无匹配 Agent，SPX-R0 只能停在 `BLOCKED` | 在 `fixtures.md` 明确选定 `target-3m` 既有 `wideRoleId`（宽）/ `smallRoleId`（窄，选 `t_00021` 为改源、`t_00001` 为未改对照），并规定无现成绑定 Agent 时的前置造数脚本归属（不手工改小 ACL） | 否 |
| F-21 | **中** | `docs/qa/uat/suite-faces.json:6-17`；`CONVENTIONS.md:20-30` | `suite-faces.json` 将本套件标为 `mip: exempt`，但自动重载在 3,200 表上会引入全新的停服与恢复时延；SPX-02 未量化重载窗时长与窗后首查恢复时延 | 若维持稳态问询 `mip: exempt`，须在 SC-02 / SPX-02 补充「重载窗总时长 ≤60s」与「窗后首查恢复时延」实测指标并落盘 | 否 |
| F-22 | **低** | `docs/qa/uat/CONVENTIONS.md:107`；Spec / Plan / `suite.md` / `cases.md` | `CONVENTIONS.md` 登记编号前缀为 `UAT-SPX-*`（含 `UAT-SPX-R0`），但 Spec、Plan、`suite.md`、`cases.md` 全部写成 `SPX-R0`、`SPX-01`–`SPX-06`（缺少 `UAT-` 前缀） | 统一改为 `UAT-SPX-R0`、`UAT-SPX-01` 至 `UAT-SPX-06` | 否 |

---

## 二、D1–D9 与 SC-01–SC-06 逐项裁定

| 项 | 裁定 | 理由与关键缺口 |
|---|---|---|
| **D1** | **需改** | 必须补齐 KTX 侧缓存机理证据（F-09）、明确 `/publish`（含 `schemaManifest`-only）与 `/reindex`（工作台主按钮）的触发边界（F-12），并明确 `semanticDefinitionView.digest` 推进与发布锁释放时机（F-10、C4） |
| **D2** | **需改** | 保持 `activationStatus` 枚举不改方向成立，但必须明确修订 `semantic-release-status.ts` 注释与 `describeSemanticActivationStatus` 的误导文案，并列出既有后端读者的口径边界（F-16） |
| **D3** | **需改** | 仅比对「度量名集合一致」会放过同名度量改 `filter`/`expr`（F-01，阻塞）；必须改为比对规范化度量定义摘要，并明确内部直连 KTX `sl_read_source` 的读回身份与通道（F-03，阻塞） |
| **D4** | **需改** | 必须定义「度量集合发生变化」与「仅描述变化」的 AST 级 diff 规则以防整文件写回放大确认集（F-11），并为 `readbackTruncated=true` 补用户可见披露文案（F-19） |
| **D5** | **需改** | 60 秒预算在 `target-3m`（3,200 表、2C/2Gi）叠加读回缺乏可达性证明（F-02，阻塞）；且必须明确 `failed` 之后、重试成功之前 P1 问数返回什么（F-04，阻塞） |
| **D6** | **需改** | 重载窗内 `EXECUTION_RUNTIME_RELOADING` 复用 P1-69 成立，但未界定读回是否绕过重载准入屏障，且未定义 `failed` 态问数行为（F-03、F-04） |
| **D7** | **需改** | 漏掉 `PublishWorkbench.tsx` 中栏两处「已生效」/「KTX 索引已生效」（F-13）；旧记录 `confirmed+unknown` 需强制不走裸「已生效」（F-17）；基准页与 Q5 不实（F-18）；缺 `readbackTruncated` 提示（F-19） |
| **D8** | **需改** | 实质向非所有者开放全进程 KTX 重启却无状态/对象/频率护栏（F-05，阻塞）；必须限定仅对最新 release 且处于 `failed` 态可调用，并加单在途与冷却上限 |
| **D9** | **需改** | `target-3m`＋2C/2Gi＋三角色三 Token 方向成立，但必须补齐具名重载窗机读锚点（F-14）、`fixtures.md` 角色/Agent 选定规则（F-20）以及重载恢复时延度量（F-21） |
| **SC-01** | **需改** | 必须把「度量名一致」改为「度量定义（含 filter/expr）一致」并增加同名改 filter 用例（F-01）；同时须先证明 60 秒内可达（F-02） |
| **SC-02** | **需改** | 删去「或在停止前已经正常结束」作为 `EXECUTION_RUNTIME_RELOADING` 的替代条件（F-06，阻塞）；明确具名重载窗机读锚点（F-14）及窗后首查恢复时延（F-21） |
| **SC-03** | **需改** | 现行状态接口无守护进程启动时间字段（F-07，阻塞）；须改写取证手段或先补接口字段 |
| **SC-04** | **需改** | 覆盖范围须补齐 `/publish/workbench` 中栏步骤条与收尾文案（F-13）、旧记录 `confirmed+unknown` 展示（F-17）以及 `readbackTruncated=true` 提示（F-19） |
| **SC-05** | **需改** | 须补齐 `failed` 期间 P1 问数行为断言（F-04）以及 D8 护栏断言（非 `failed` 态/旧 release/冷却期内重试被拒）（F-05） |
| **SC-06** | **需改** | 补齐具名重载窗与哨兵 `requestId` 闭包校验规则（F-14），并统一用例编号为 `UAT-SPX-*`（F-22） |

---

## 三、A–F 逐项审阅结论与源码证据

### A. 根因是否被这条合同打中

- **A1：不通过（KTX 侧缓存机理未核实）**
  - **已核实部分（project-lucy 仓库内）**：
    - `webui/server/semantic-assets.ts`（`publishSemanticAssets` / `runReindex`，行 4280–4590）全路径未调用 `reloadKtxMcpAfterConfigWrite`、`reloadExecutionRuntime` 或 `settleExecutionRuntime`；经全局检索，`settleExecutionRuntime` 仅出现在 `webui/server/index.ts` 的 6 条 `ktx.yaml` 写路径（行 2290、2662、2778、2817、2841、2872）。
    - `webui/server/proxy/mcp-proxy.ts:8619` 将 `lucy_read_source` 改写为上游工具 `sl_read_source` 转发至 KTX `:7878`。
    - `webui/server/ktx-mcp-reload.ts` 与 `webui/server/admin/mcp-runtime-reload.ts`（`verifyConfigLoaded`，行 424–461）的成功判据仅为 `connection_list`＋`ktx.yaml` 摘要，不核验语义度量。
  - **未核实部分**：Spec 191 §1.1（`webui/docs/191-execution-runtime-reload-spec.md:45-56`）明确记录 `local-sl.js:88-101 语义层 | fileStore.readFile 实时读盘 | stale: 否`，`docs/governance/DEVELOPMENT.md` 亦写「改完 yaml 不需要重启 MCP daemon」。KTX 上游源码位于 `/Users/zhangxingchen/Projects/ktx`，**不在本次已授权可读目录内，卡在目录访问边界，无法直接读取 `local-sl.js` / `ktx-sl` 核实 KTX `0.16.0` 是否在 `mcp start` 时常驻缓存度量**。草案自身同样未给出 KTX 源码锚点或「仅重启 KTX 不改盘即消除旧口径」的隔离对照证据，因此不能猜成通过。

- **A2：不通过**
  - **证据**：`webui/server/semantic-assets.ts:2505-2561`（`activateFieldExposureServingFromSnapshot`）与 `webui/server/proxy/field-exposure.ts:973-1010`（`alignServingGenerationAfterSharedIndexSuccess`）。
  - 无 `fieldExposure` 文件时，调用 `alignServingGenerationAfterSharedIndexSuccess`，将 `generationId` 与 `upstreamExecutionGenerationId` 推进为 `gen-${releaseId}`，但把 `previous.semanticDefinitionView.digest` 与 `previous.indexConsumptionVersion.digest` 原样复制进新代次（`field-exposure.ts:993-1000`）；即便有 `fieldExposure` 文件，`semantic-assets.ts:2547-2554` 同样原样复制 `previous.semanticDefinitionView.digest`。
  - **缺口**：草案在「背景」段指出了这一现象，但 D1–D9、冻结参数、核心流程与 SC-01–06 均未要求推进 `semanticDefinitionView.digest`，导致 `semanticExecutionStatus=confirmed` 后，field-exposure 代次中的语义定义摘要仍指向旧值。

- **A3：不通过（阻塞）**
  - **证据**：Spec 冻结参数「读回证据」（`执行层 lucy_read_source 的度量名集合与发布后的 YAML 一致`）、核心流程伪代码（`if measure names differ from the published yaml`）、SC-01（`执行层读回必须已经包含该度量名`）、`cases.md` SPX-01。
  - **缺口**：ksc 事故碰巧是新增度量名，故名字对得上即可；但业务口径修正若只修改已有同名度量的 `filter` 或 `expr`，仅比对度量名集合会把旧编译错误确认成 `confirmed`。按评审硬红线，直接判**阻塞**。

- **A4：不通过**
  - **证据**：`webui/server/semantic-assets.ts:2948-2953`（`validateSemanticAssets` 中 `schemaManifest` 分支遍历 `classification.sourceNames` 全部压入 `changedSources`）；`scripts/uat/seed-target-3m.mjs:392-403`（主 schema manifest 含 500 张表）。
  - **缺口**：草案未定义「度量集合发生变化」与「仅描述变化」以何种 diff 为准（单源 YAML AST 语义 diff 还是文件哈希或 `changedSources`）。若整文件写回 schema YAML，未改源会被一并塞进 `changedSources`，导致「只改一个源」在大文件发布中被放大为数百源读回。

---

### B. 与已收口合同是否冲突

- **B1：不通过**
  - **证据**：
    - `POST /api/catalog/assets/upload`（`webui/server/catalog-assets.ts:994` `uploadCatalogAsset`）与 `POST /api/schema-manifests/:conn/:schema/tables`（`webui/server/index.ts:1089`）均不走 `publishSemanticAssets`，只调用 `reloadCatalog`（与 P1-69「上传 Manifest 自动 KTX 重启：不新增」一致）。
    - 但 `POST /api/semantic-assets/publish`（`webui/server/semantic-assets.ts:3632`）同样受理 `kind: "schemaManifest"` 资产；而发布工作台主按钮「同步索引并生效」调用的是 `POST /api/semantic-assets/reindex`（`PublishWorkbench.tsx:314`、`index.ts:3195`），并非 `/api/semantic-assets/publish`。
  - **缺口**：草案只笼统写「正式发布走到索引成功且 field-exposure 激活成功之后」，既未排除 `/api/semantic-assets/publish` 仅提交 `schemaManifest` 时的自动重启（有暗翻 P1-69 之嫌），也未澄清工作台 `/api/semantic-assets/reindex` 携带语义变更时是否触发重载。

- **B2：通过**
  - **证据**：`docs/specs/lucy-20261120-semantic-read-write-settle-spec.md`（P1-70 决策一 #3 与决策三「无自等」）；`webui/server/catalog-assets.ts:1169`（`stage.filesSaved()` 在写入＋镜像＋摘要核验＋`markRecoveryJournalFilesSaved` 后立即结算，早于 `reloadCatalog`）；`webui/server/semantic-assets.ts:4224,4588`（`markRecoveryJournalFilesSaved` 在同步阶段完成，`runReindex` 经 `setImmediate` 异步执行）。
  - **判定**：将执行层 reload 放在 `activationStatus=confirmed` 之后，位于 Manifest 写阶段 settle 与 `reloadCatalog` 之后，满足 P1-70 顺序要求，不会让写阶段等待自己触发的 reload（但须同时解决 C4 的发布协调锁持有问题）。

- **B3：不通过**
  - **证据**：`webui/server/semantic-release-status.ts:13-14` 开头注释明写 `` `activationStatus` says: do we KNOW that the agent can read the new semantics? ``，且 `describeSemanticActivationStatus`（行 106）在 `confirmed` 时返回裸「已生效」；`webui/server/semantic-batch-audit.ts:174` 等控制面/审计读者均直接消费 `activationStatus`。
  - **缺口**：草案保留 `activationStatus` 不改，又承认问数面可为 `unconfirmed`/`failed`，却既未要求修订 `semantic-release-status.ts` 注释与描述函数，也未明示既有后端读者是否改读 `semanticExecutionStatus`，导致既有注释与控制面继续把「Agent 已能读到新语义」当真。

- **B4：不通过（阻塞）**
  - **证据**：`webui/server/admin/mcp-runtime.ts:456-470` 对 `POST /api/admin/mcp-runtime/reload` 显式执行 `resolveAuthMode() !== "required"` 与 `requireOwner`（Spec 191 §8 所有者门）；Spec D8 新增 `POST /api/semantic-assets/releases/:id/retry-semantic-execution`，开放给任意非所有者发布管理员，但伪代码 `retrySemanticExecution` 执行的仍是同一套全局 KTX daemon stop/start。
  - **缺口**：换 URL 不改变「全进程重启＋打开全实例 503 重载窗」的破坏半径。草案未限定仅对 `failed` 态、仅对最新 release、无冷却时间/次数上限，任一发布管理员可反复触发重载把 `target-3m` 上的 P1 问数方持续打进 503 窗口。这构成对 Spec 191 所有者门的实质扩大，且画像不得维持全员 `↑`。按评审硬红线判**阻塞**。

- **B5：通过**
  - **证据**：`docs/backlog/entries/REQ-0143-authorization-write-liveness.md`（引用 REQ-0141 §4：「仅由本地拥塞导致的缺测不触发 KTX 重载、MCP 准入暂停或整实例摘流」；`webui/server/runtime/self-heal.ts:129`）。
  - **判定**：REQ-0143 禁止的是「可让出的本地事件循环拥塞（策略编译/展示读缺测）触发自愈重启 KTX」；REQ-0148 是在语义正式发布终态主动触发的预期重载，两者触发点不同，无直接规范冲突（但须在 E6 明确具名重载窗标记，防止伴随哨兵/自愈误判）。

---

### C. 60 秒预算在大容量池上是否做得到

- **C1：不通过（阻塞）**
  - **证据**：P1-69（`docs/specs/lucy-20261120-runtime-reload-drain-spec.md` 决策与预算 #3–#4：总 60 秒＝排空 ≤20s ＋ stop/端口 ≤10s ＋ start ≤20s ＋ verify ≤10s，不逐段重置）；`scripts/runtime/docker-entrypoint.sh:496,506`（`ktx_reload_stage 10000` / `ktx_reload_stage 20000`）；`webui/server/admin/mcp-runtime-reload.ts:46,340,454`（`RELOAD_TIMEOUT_MS = 60_000`、`callUpstreamTool` 上限 `10_000`）。
  - **缺口**：P1-69 的 60 秒冻结对象仅是「连接配置重载＋单次 `connection_list` 核验」。本条在 `target-3m`（3,200 启用表、2C/2Gi）上新增全量语义装载与至多 32+ 源的逐源读回，却既无 `target-3m` 实测数据证明 `ktx mcp start` ≤20s 且读回可在剩余时间完成，也未界定读回循环是否共享该 60 秒截止，SC-01 又硬性要求达到 `confirmed`。按评审硬红线判**阻塞**。

- **C2：不通过（阻塞）**
  - **证据**：`webui/server/admin/mcp-runtime-reload.ts:340-417`（`callUpstreamTool` 使用 `KTX_INTERNAL_TOKEN` 直连 `127.0.0.1:7878/mcp`，绕过 Lucy Proxy）；`webui/server/proxy/mcp-proxy.ts:8619`（`lucy_read_source` 是 Proxy 包装名，KTX 上游工具名为 `sl_read_source`）；`webui/server/runtime/mcp-process-work.ts:34,148`（重载窗口内 Proxy 入口 `admitMcpProcessWork` 返回 503 `EXECUTION_RUNTIME_RELOADING`）。
  - **缺口**：草案既未写读回身份（内部 `KTX_INTERNAL_TOKEN` 直连 `:7878` 还是某 Agent Token 经 `:7879`），也未写是否绕过重载准入屏障，更把上游工具名误写成 `lucy_read_source`。若实现者走对外 Proxy，必然撞上 `EXECUTION_RUNTIME_RELOADING` 或管理员无 ACL；若在 `retireReloadOwner` 释放屏障之后再读回，则在确认前已向外部放行未验态流量。按评审硬红线判**阻塞**。

- **C3：不通过（阻塞）**
  - **证据**：Spec D5（`失败不回滚 YAML。索引确认保持 confirmed`）、核心流程伪代码（`set semanticExecutionStatus = failed; return`）；现行 `semantic-assets.ts:4538`、`field-exposure.ts:1005`（`admissionMode: "OPEN"`）与 `mcp-process-work.ts:62`（`reloadWindow = null`）。
  - **缺口**：草案通篇未规定 `semanticExecutionStatus=failed` 之后、管理员重试成功之前，P1 问数方调 `lucy_query` 返回什么。按现行代码，宽角色会继续命中旧编译 KTX，静默拿到旧数或 `not a pre-defined measure`，直接击穿「不得静默旧口径」的核心承诺。按评审硬红线判**阻塞**。

- **C4：不通过**
  - **证据**：`webui/server/semantic-assets.ts:4284-4585`（`runReindex`）。发布协调锁 `publishLockHolder` 在 `publishSemanticAssets` 入口取得，直到 `runReindex` 的 `finally` 块（行 4575：`await releasePublishLock(projectRoot)`）才释放。
  - **缺口**：Plan 风险节仅泛称「装载放在索引确认之后，失败只留下问数面失败」，未写明是在 `releasePublishLock` 之前还是之后执行重载。若放在 `runReindex` 内部，发布协调锁将被额外握住最长 60 秒，阻塞所有并发发布、表保存、Manifest 上传、手动 reindex 与 `access.yaml` 写入；若放在 `releasePublishLock` 之后，则必须说明与 `assertNoUnsettledContentRelease`（`semantic-assets.ts:1549`）和并发发布的竞态处置。

---

### D. 页面文案是否还会说已生效

- **D1：不通过**
  - **证据**：
    - 第 1 处：`webui/src/components/semantic-assets/PublishRecentReleases.tsx:47`（`activationStatus === "confirmed" && status === "published"` → `"已生效"`），位于 `/publish/workbench` 右栏。
    - 第 2 处：`webui/src/pages/publish/PublishWorkbench.tsx:866`（`reindexMutation.data?.reindex.ok ? "已生效"`）与 `:1242`（`没有待同步变更，KTX 索引已生效。`），位于 `/publish/workbench` 中栏。
    - 第 3 处：`webui/src/lib/publishHistoryLabels.ts:75`（`statusLabelFor` 对 `published` 返回 `"已发布"`，不返回 `"已生效"`；`PublishHistory.tsx` 未渲染 `activationStatus`）；后端 `webui/server/semantic-release-status.ts:106`（`describeSemanticActivationStatus`）仍返回 `"已生效"`。
  - **缺口**：交互合同与元素清单 E1–E7 仅覆盖 `/publish/workbench` 的「最近发布」和 `/publish/history` 的「发布记录」，漏掉了 `/publish/workbench` 中栏两处。即便 E1–E14 全绿，工作台中栏仍会显示裸「已生效」。

- **D2：不通过**
  - **证据**：`webui/src/pages/publish/PublishWorkbench.tsx:866,1242`（仅判断 `reindexMutation.data?.reindex.ok === true`）对比 Spec Terminology Compliance（`索引已生效` 定义为 `activationStatus=confirmed`）。
  - **缺口**：两者不是同一个意思。`reindex.ok` 为真但 `activateFieldExposureServingFromSnapshot` 或终态审计失败时，`activationStatus` 仍为 `unconfirmed`。同页中栏显示「KTX 索引已生效」、右栏显示「生效状态待确认」，直接违背交互合同「同一状态维度不得互相否定」。

- **D3：不通过**
  - **证据**：`webui/src/components/semantic-assets/PublishRecentReleases.tsx:45-50`（仅判断 `activationStatus === "confirmed" && status === "published"`）；Spec 元素清单 E1/E5/E8/E12。
  - **缺口**：在 v0.25–v0.30 已落盘的历史记录中，存在大量 `activationStatus === "confirmed"` 且无 `semanticExecutionStatus`（即 `unknown`）的记录。元素清单只要求「能看见两枚状态」，未在 E1/E4/E8/E11 强制把旧芯片文案从「已生效」改为「索引已生效」，实现者若只追加一枚「问数面未核验」芯片而保留旧分支，页面就会同时出现「已生效」＋「问数面未核验」。

- **D4：不通过**
  - **证据**：`webui/src/pages/admin/AgentList.tsx`（`/admin/agents`，使用 `StatusPill`、`AsyncRegion`、`MetricCard`、`DisplayDegradedNotice`、`AdminListPagination`）对比 `PublishRecentReleases.tsx`（裸 `rounded-pill border` span、`pl-notice`/`pl-error`）与 `PublishHistory.tsx`（`.pl-publish-history-status` span、原生分页按钮）。
  - **缺口**：两页并非同一套控件，把 `/admin/agents` 写为基准页并将 Q5 标「通过」属于假通过。应改以 `/publish/history` 为基准页，或在改造中明确统一到 `components/ui` 的 `StatusPill` 并将 Q5 暂标不通过。

- **D5：不通过**
  - **证据**：Spec 冻结参数「确认集」（`readbackTruncated=true`）、Plan Step 3、交互评审 Q4（`截断或隐藏时能否看见原因：通过`）、元素清单 E1–E14（无任何截断条目）。
  - **缺口**：超过 32 个纯描述变更时，界面只显示「问数面已装载」而无截断提示，会让 P2 治理方误以为全部描述均已核验（实质构成 P2·语义口径面 `↓` 且 Q4 假通过）。必须补用户可见提示文案并纳入 SC-04 验收。

---

### E. 验收能否打假

- **E1：不通过（阻塞，关联 A3）**
  - **证据**：`cases.md` SPX-01 Step 3–4；`fixtures.md:38`（仅新增度量 `uat_spx_headcount`）。
  - **缺口**：只测新增度量名，盖不住 A3（同名度量改 `filter`/`expr`）与纯描述变更。必须单列「同名度量修改 `filter`/`expr`，验证执行层读回定义与 `lucy_query` 实际结果/SQL 随之变化」用例。

- **E2：通过**
  - **证据**：Spec SC-01（宽角色证明读回与新度量可问；窄角色证明仍被拒；对照角色证明未改源事实行）；`cases.md` SPX-01 Step 3–6。
  - **判定**：用例没有把窄角色拒绝写成执行层已装载证据，装载证明落在宽角色读回与查询上（建议在 `cases.md` SPX-01 第 5 步显式注明「仅证明重载未放大 ACL，不作为装载证据」）。

- **E3：不通过（阻塞）**
  - **证据**：`cases.md` SPX-02 Step 3（`期望是 EXECUTION_RUNTIME_RELOADING，或该请求在进程停止前已经返回事实行`）。
  - **缺口**：允许「停止前已正常结束」替代 `EXECUTION_RUNTIME_RELOADING`，在重载窗很短或发包略早时必然通过，完全打不了假。要证明无新旧编译混用，必须强制命中窗内 503 `EXECUTION_RUNTIME_RELOADING`（核对 `requestId`/`deadlineAt`），并对停止前已受理的在途查询核对返回结构属单一旧代次，窗后查询返回新口径。按评审硬红线判**阻塞**。

- **E4：不通过（阻塞）**
  - **证据**：`cases.md` SPX-03 Step 1（`记录执行层启动时间不变，且没有新的重载审计`）；`webui/server/admin/mcp-runtime.ts:285-330`（`readMcpRuntimeStatus` 无 daemon 启动时间字段）；`scripts/runtime/docker-entrypoint.sh:467`（`capability.startedAt` 是 supervisor 启动时间，KTX 重启时不变化）。
  - **缺口**：所依赖字段在现行接口不存在，SPX-03 当前不可执行，若误读 `capability.startedAt` 则必然通过。必须标成「前置须先有证据字段」或改以容器内 `.ktx-ui/ktx.pid`＋进程启动时间＋零新增 `execution_runtime_reload` 审计＋`ktx-reload.result` `requestId` 不变取证。按评审硬红线判**阻塞**。

- **E5：不通过**
  - **证据**：`scripts/uat/seed-target-3m.mjs:100-175,392-403`（创建 `wideRoleId` 覆盖 `t_00001..t_02800`、`smallRoleId` 覆盖 `t_00001..t_00020`、`catalogBoundRoleId`，但未保证每个角色均有预绑定的具名 Agent/Token）；`fixtures.md:25-33`（未写选不中时的处理）。
  - **判定**：这是**合同／夹具缺口**。`fixtures.md` 应直接点名 `target-3m` 既有表与角色配对（如改源选 `t_00021`、对照源选 `t_00001`，宽角色选 `wideRoleId`、窄角色与对照角色分别选不覆盖/覆盖对应表的正式角色），并明确缺绑定 Agent 时的前置造数入口，避免永久 `BLOCKED` 或执行人私改小 ACL。

- **E6：不通过**
  - **证据**：`scripts/uat/stability-sentinel.mjs:270-303`（`evaluateGate` 仅豁免 `health.status=degraded` 且 `readyz=200`，没有「具名重载窗」概念；传 `--mcp-url` 时任意 503 直接判 FAIL）；`docs/qa/uat/scale-baseline.md` §1.2；`cases.md` SPX-02 / SPX-06。
  - **缺口**：草案未规定「具名重载窗」起止如何机读标定，既无法对接 `stability-sentinel.mjs`，也无法防止执行人把窗外 503 事后划入窗内洗成通过。

- **E7：不通过**
  - **证据**：`docs/qa/uat/suite-faces.json:6-17`（`faces: ["webui","mcp","api"]`，`tier: "strict"`，`mip: exempt`）；`docs/qa/uat/CONVENTIONS.md:20-30`。
  - **缺口**：稳态问询热路径时延可归 `UAT-MIP`，但本条在 3,200 表上引入全新的发布触发停服重启窗，SPX-02 仅验「窗口结束后得到事实行」却未采集和约束「重载窗持续时长」与「窗后首查恢复时延」，豁免过宽。

- **E8：不通过（轻微编号不一致）**
  - **证据**：
    - `docs/qa/uat/CONVENTIONS.md:107` 登记前缀为 `UAT-SPX-*`（含 `UAT-SPX-R0`），但 Spec、Plan、`suite.md`、`cases.md` 均写 `SPX-R0`、`SPX-01`–`SPX-06`。
    - 其余登记核对**通过**：`docs/backlog/README.md:25`、`docs/governance/e2e-ledger.md:32`、`docs/qa/uat/INDEX.md:11`、`docs/qa/uat/suite-faces.json:6`（`strict`）、`docs/README.md:48`、`docs/plans/README.md:7` 各有一行；`docs/releases/v0.35.0-scope.md` 中检索 `REQ-0148` 为 0 处（合规）。

---

### F. 画像与主路径

- **F1：不通过**
  - **证据**：Spec「受影响画像」表；`docs/governance/user-personas.md` §2 规则 2–3、§5.3。
  - **判定**：四行虽均有变更前、变更后、判定与 SC 编号，但全部写为 `↑` 且未按 8 个子面展开（如 P1·报告面、P2·权限授权面、P3·交付运维面、P4·业务结果面均未触碰却被整体判成 `↑` 而非 `＝`），不符合 `user-personas.md` §2 与 §5.3。

- **F2：不通过（阻塞）**
  - **证据**：`docs/governance/user-personas.md` §4.2、§4.4；`docs/specs/lucy-20261120-runtime-reload-drain-spec.md` 受影响画像（P1-69 将同类重载窗拒绝诚实判为 `问数面 ↓／报告面 ＝` 并配 SC-10 补偿）；Spec 受影响画像 P1 行。
  - **判定**：① 正式发布新增自动 KTX 重启窗，给原先无 503 的发布路径引入了 503 拒绝窗口；② C3 未规定 `failed` 期间问数行为，导致 P1 在失败期间静默拿旧数或报错且无纯 MCP 逃生。按最差口径，P1 必须判为 `P1·问数面 ↓／P1·报告面 ＝`，补齐补偿路径、挂验收编号并完成 §4.4 产品级复核。C3 未写清前，不得维持 `↑`。按评审硬红线判**阻塞**。

- **F3：不通过**
  - **证据**：Spec D8 与受影响画像 P3 行；`webui/server/admin/mcp-runtime.ts:456-470`。
  - **判定**：在 D8 缺少护栏（F-05）时，任一发布管理员可反复重启全进程 KTX，增加运行面抖动风险，P3·运行观察面应判 `↓`（P3·交付运维面 `＝`）；全局重载仍 403 不足以补偿同一破坏半径的新入口。只有在补齐 F-05 护栏并纳入 SC-05 后，P3 才可评估为 `P3·运行观察面 ↑／P3·交付运维面 ＝`。

- **F4：不通过**
  - **证据**：Spec「第一性原理」表；`docs/governance/DEVELOPMENT.md`「第一性原理：主路径可用性优先」。
  - **判定**：存在无逃生约束：① 未点名纯 MCP 部署实况（无 WebUI 账号）；② `semanticExecutionStatus=failed` 之后，只给了发布管理员（P2）的重试逃生，未给出合法问数方（P1）的纯 MCP 可执行下一步；③ `readbackTruncated=true` 无面向 P2 的截断告知。

---

## 四、可逐字闭合缺口的建议替换句（仅写在本报告，未写入仓库）

1. **替换 Spec 冻结参数「读回证据」（闭合 F-01、F-03）**：
   > 服务端使用内部凭据（`KTX_INTERNAL_TOKEN`）直连 KTX 上游 `sl_read_source`（不经对外 Proxy ACL，并在重载准入屏障释放前执行），比对确认集内每个 source 的规范化度量定义摘要（包含 `name`、`expr`、`filter`/`filters` 及聚合定义）与发布后磁盘 YAML 一致。治理面 `GET /api/sources` 与连接级 `verified` 均不得充当证据。

2. **替换 Spec 冻结参数「确认集」（闭合 F-11、F-19）**：
   > 基于本次 release 发布前后单源 YAML 的 AST 语义 diff 计算：度量定义（名称、表达式或过滤条件）发生变更的全部 source（不抽样），加上按源名排序最多 32 个仅描述变更的 source；整文件写回但 AST 无变化的未改源不进入确认集。超过 32 个纯描述变更时写 `readbackTruncated=true`，并在 `/publish/workbench` 与 `/publish/history` 提示「已核验全部度量变更及前 32 项纯描述变更，其余纯描述未逐项读回」。

3. **增补 Spec 核心流程 `failed` 期间问数合同（闭合 F-04、F-15）**：
   > 当最近一次已发布 release 的 `semanticExecutionStatus=failed` 且尚未重试成功时，对本次 release 度量变更集合内的 source 发起的 `lucy_query` / `lucy_read_source` 不得静默返回旧编译结果：统一 fail-closed 返回可重试错误码 `SEMANTIC_EXECUTION_STALE`（附受影响源名与「新口径尚未装载到问数面，请等待治理管理员重试装载后重试」提示）；未受本次变更影响的 source 仍按原授权正常返回事实行。

4. **替换 Spec 冻结参数「重试」与 D8（闭合 F-05）**：
   > `POST /api/semantic-assets/releases/:id/retry-semantic-execution` 与正式发布同一管理员面，但须同时满足四项护栏：① 仅允许对当前最新一次 `status=published` 且 `semanticExecutionStatus=failed` 的 release 调用（否则返回 409）；② 复用全局 single-flight 重载闸门（在途返回 `already_running`）；③ 两次重试之间至少间隔 60 秒冷却期（否则返回 429）；④ 写入 `execution_runtime_reload` 审计（含 `releaseId` 与操作者）。全局重载 `POST /api/admin/mcp-runtime/reload` 仍严格仅限所有者（`403 OWNER_REQUIRED`）。

5. **替换 `cases.md` SPX-02 第 3–5 步（闭合 F-06、F-14、F-21）**：
   > 3. 具名重载窗起止以服务端 `[lucy-reload]` `acquire` 与 `release` 日志（绑定同一 `requestId` 与 `deadlineAt`）为唯一机读边界。窗内对照角色发起的新请求必须至少命中一次 HTTP 503 `EXECUTION_RUNTIME_RELOADING`（且响应体携带同一 `requestId` 与落在窗内的 `rejectedAt`），不得以「停止前已返回事实行」替代本断言。
   > 4. 另发一路在 `acquire` 前已受理的在途查询，证明其按旧代次完整返回且不出现新旧编译混用；窗口结束后新请求恢复事实行，并记录重载窗总时长（≤60s）与窗后首查恢复时延。
   > 5. 哨兵在 `[acquire, release]` 具名窗口之外不得出现任何非预期 502/503；窗内 `/api/health` 返回 200 不算问数面已装载。

6. **替换 `cases.md` SPX-03 第 1–2 步（闭合 F-07）**：
   > 1. 校验前记录容器内 `.ktx-ui/ktx.pid`、该 PID 的进程启动时间戳、`.ktx-ui/ktx-reload.result` 最近 `requestId` 以及审计表中 `changeType=execution_runtime_reload` 的行数。
   > 2. 依次执行草稿校验、候选上传、仅刷新目录（`POST /api/catalog/reload`），复核上述 KTX PID、进程启动时间戳、`ktx-reload.result` `requestId` 与重载审计行数全部不变。

7. **替换 Spec 受影响画像 P1 行（闭合 F-08、F-04）**：
   > | P1 问数方 | 发布回执确认后仍静默读旧口径或报度量不存在 | 重载窗内新请求收到可重试 `EXECUTION_RUNTIME_RELOADING`；装载失败期间受影响源返回可重试 `SEMANTIC_EXECUTION_STALE` 不静默旧数；装载完成后新度量可问，未改源持续可问；报告面未触碰 | P1·问数面 ↓／P1·报告面 ＝ | SC-01、SC-02、SC-05（报告路径未触碰） | 纯 MCP（Cursor/Claude/WorkBuddy，无 WebUI 账号）下，重载窗结束或管理员重试确认后用原 Token 重试同一查询成交（SC-01、SC-02、SC-05）；未改源在 `failed` 期间仍可直接问数。产品级复核：有限可重试拒绝且不静默旧口径，不构成无逃生主路径禁用 |

---

权威文本仍是 v0.1 S1；本轮未改运行代码；SC 未执行；未终稿确权；未开发授权。
