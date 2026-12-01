# REQ-0141 四项未冻结参数冻结记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0141 角色权限保存期间的主路径可用性与自愈归因——四项未冻结参数冻结记录 |
| 文档类型 | Design（参数冻结记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI，W1-D Builder） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261130-role-save-resilience-spec.md) §「授权后仍须冻结的参数」、[Plan](../plans/lucy-20261130-role-save-resilience-plan.md)、P1-75 v1.4 / P1-81 v0.2-r2 / REQ-0132 v1.0 合同、`webui/server` 工作区实现（`display-snapshot.ts`／`stuck-watchdog.ts`／`self-heal.ts`／`causal-diagnostics.ts` 等）、RSR-R0 与 RSR-03 跑次记录 |
| 适用范围 | REQ-0141 四项草案参数写入验收断言／注入器默认值前的冻结裁定建议；供 Wave 3（W3-B UAT-SUITE-ROLE-SAVE-RESILIENCE）开跑前使用 |
| 输出位置 | docs/reviews/2026-12-01-req0141-param-freeze-record.md |

**边界声明**：本文档为纯读分析＋冻结建议，不改运行代码、不改 Spec 状态行、不 git commit／push。冻结裁定权在委托人；本文给建议值与证据出处，待裁定项明确列出而非代决。

---

## 参数一：新鲜窗与宽限值（630s 新鲜窗、750/810s 宽限、watcher 失效边界）

### 候选值

| 参数 | 候选值 | 实现出处 |
|---|---|---|
| 全量摘要新鲜窗 `FULL_DIGEST_FRESH_MS` | **630 秒**（600s 事件驱动兜底间隔 + 30s 分片抖动） | `webui/server/display-snapshot.ts:96-98`（`FULL_DIGEST_INTERVAL_MS = 600_000`，`FULL_DIGEST_FRESH_MS = INTERVAL + 30_000`） |
| 元数据新鲜窗 `METADATA_FRESH_MS` | **630 秒**（与全量窗对齐） | 同上 `:99` |
| 元数据宽限 `METADATA_GRACE_MS` | **750 秒**（630 + 120） | 同上 `:104` |
| 全量摘要宽限 `FULL_DIGEST_GRACE_MS` | **810 秒**（630 + 180） | 同上 `:105` |
| watcher 失效重对账间隔 `WATCHER_DEGRADED_RECONCILE_INTERVAL_MS` | **30 秒** | 同上 `:101`、`:1438`、`:1455`（测试缝） |
| watcher 失效期新鲜上限 `WATCHER_DEGRADED_FRESH_MS` | **35 秒**（30 + 5） | 同上 `:102`、`:713-714`（失效期拒绝 fresh 直至全量重核验完成） |

### 依据

1. **630s 的来源是 REQ-0132 §2.2 事件驱动对齐**：取消 1s/30s 高频轮询后，兜底对账默认每 10 分钟一次（[REQ-0132 Spec](../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md) §2.2 第 2 条「默认每 **10 分钟**一次或手工触发」）。新鲜窗取兜底间隔 600s 加 30s 分片抖动余量，保证「兜底扫描尚未完成时上一次结果仍按 fresh 服务」不出现空窗。
2. **750/810 的来源是 P1-75 §2.5.1 宽限带宽（120s/180s）作为新鲜窗之上的偏移**：P1-75 v1.4 §2.5.1 定义 `grace`＝「同代次已提交视图，年龄在宽限内：元数据 120 秒、全量摘要 180 秒」（[P1-75 Spec](../specs/lucy-20261123-interactive-read-resilience-spec.md) §2.5.1 表）。工作区实现把 120/180 解释为**越 freshness 界后的宽限带宽**，即 630+120=750、630+180=810（`display-snapshot.ts:789-790` 判定同样用偏移式）。
3. **逾期构建返回路径带降级标识已复核**：`display-snapshot.ts:1341-1360`（RSR-03 §3 注释块）——慢构建安全完成并提交槽位后，若核验年龄已过新鲜窗，返回路径强制 `grace`/`stale` 降级标记（`markDegraded`），**绝不以 `fresh` 返回**，且不清除在途降级连续窗；降级标识经 `entry-performance-timing.ts:46-51,165` 进入 P1-75 X3 已冻结响应头族（含 REQ-0132 增补的 `X-Lucy-Display-Reason`）。
4. **watcher 失效边界已复核**：运行时 fs.watch 失效后（`display-snapshot.ts:1435`），新鲜窗切换为 35s（`:713-714`），并以 30s 兜底重对账推进，全量重核验完成前拒绝 `fresh`；单测 `role-save-resilience.test.ts:231`「refuses fresh status after runtime watcher loss until full re-verification completes」覆盖。
5. **运行证据**：RSR-03 臂 2（[跑次](../qa/uat/suites/role-save-resilience/runs/20261130-2400-rsrr03.md)）在容器内验证扣留 metadata+digest 60s 期间读为 `200 fresh`（水印 <630s，非虚假 fresh）、释放后收敛；越窗语义（grace/stale、不清 streak）由单测受控时钟用例覆盖（`display-snapshot.test.ts` 慢构建两用例），容器级越窗子断言受注入器 60s 扣留上限 BLOCKED（详见「缺口」）。

### 与既有合同的对照

| 对照点 | 结论 |
|---|---|
| P1-75 §2.5.1 四种 200 状态 | `fresh/grace/stale/pending` 语义全部保留；REQ-0132 只改触发节奏（事件驱动），未改状态机 |
| P1-75 宽限「元数据 120 秒、全量摘要 180 秒」 | 实现采用**偏移解释**（宽限带宽不变、绝对边界随新鲜窗右移）；P1-75 附录 A 该行原文按绝对年龄书写，此解释构成对 P1-75 文本的合同修订解释——按 REQ-0132 §「修订义务」同款口径，须留修订指针（见待确认项 1） |
| P1-75 持续降级上限 `D_max=180s` | 不受影响：`DISPLAY_DEGRADE_MAX_MS = 180_000`（`display-snapshot.ts:89`）未动，D_max 计的是**连续降级服务时长**，与宽限年龄边界是两个维度，810s 宽限不与 180s D_max 冲突 |
| P1-81 假活联动 | 降级 200 不作健康证据的判定链未动；越窗不清 streak 的实现（RSR-03 §3）保证降级连续窗可被 P1-81 观测 |
| REQ-0132 §2.1 `write_pending` SWR | `isDisplayClassAReason`（`display-snapshot.ts:145-148`）把 `write_pending` 排除出 A 类 503 安全网；`serveDegradedSlot` 的 `write_pending_stale` 模式（`:909-947`）服务已提交槽位、带 stale 降级标记、写前复核授权 |

### 风险

- **宽限绝对年龄增大**：事件驱动模式下，grace 视图最老可达 750s/810s（旧轮询模式下最多 120s/180s）。头部 `X-Lucy-Display-Age-Ms` 会如实披露年龄，P1-75 X5 提示条照常显示，但「3 分钟内的旧视图」变成了「最长 13.5 分钟内的旧视图」，治理方对数据新鲜度的直觉需靠年龄披露支撑。
- **容器级越窗证据缺口**：RSR-03 臂 2 越窗子断言 BLOCKED（`display-hold` 单次扣留上限 60s，数学上无法令水印跨 630s 窗）。冻结后 W3-B 开跑前需扩展注入器（时钟注入或可续挂挡板），否则该子断言在 UAT 中仍只能依赖单测受控时钟。

### 建议裁定

**建议冻结**：630s 新鲜窗、750s/810s 宽限、watcher 失效 30s 重对账 / 35s 新鲜上限，可直接写入验收断言与注入器默认值。附加条件：按 REQ-0132 修订义务同款，在 P1-75 附录 A 宽限行补一条「REQ-0141 事件驱动对齐」修订指针（待确认项 1）。

---

## 参数二：独立上游确认的数据源与回执关联字段

### 候选值

**独立上游确认数据源（三源，均独立于 WebUI 事件循环的真实证据）**：

| 数据源 | 候选参数 | 出处 |
|---|---|---|
| 真实工具调用存活证据 | `UPSTREAM_ALIVE_WINDOW_MS = 30 秒`——KTX 在 30s 内完成过任一真实工具调用即视为存活，且存活证据** outrank **超时探针 | `webui/server/runtime/self-heal.ts:35,84`；`upstream-liveness.ts`（`markUpstreamToolCallResponded`／`upstreamRespondedWithin`） |
| 受限速只读执行探针 | `UPSTREAM_PROBE_MAX_AGE_MS = 30 秒`（探针结果最大可信年龄）；探针超时 5s（`DEFAULT_MCP_RUNTIME_PROBE_TIMEOUT_MS`，`admin/mcp-runtime.ts:80`）；看门狗探针超时 8s（`stuck-watchdog.ts:91`）；探针缓存 TTL 5s | `self-heal.ts:33`；`mcp-runtime.ts:80,131` |
| 本地拥塞分类 | `scheduleLag ≥ 500ms` 或事件循环 p99 `≥ 1000ms` 判 `localCongestion`；探针被中止且拥塞时归 `kind:"local_congestion"`，探针过期且拥塞时归 `kind:"uncertain"`——两类**均不触发 STUCK** | `mcp-runtime.ts:82-83,217`；`stuck-watchdog.ts`（`ProbeOutcome.kind: "upstream"|"io"|"local_congestion"|"uncertain"` 及 tick 分类）；I/O 积压阈值 `IO_STALL_MS = 5s`（`self-heal.ts:31`） |

**回执关联字段**：`ts/tsMs/processRunId/kind/faultDomain/requestId/operationId/reloadId/roleId/origin/outcome/timingsMs（verify/compile/commit/total/scheduleLag/elapsed/eventLoopP99）/evidence`（`causal-diagnostics.ts:66-80`）；查询过滤支持 `operationId/requestId/reloadId/processRunId/kind/faultDomain/sinceMs`（`:82-93` 与 `admin/causal-diagnostics-routes.ts`）。`PROCESS_RUN_ID` 为每进程 `randomUUID()`（`:21`），保证跨进程回查可区分。

### 依据

- Spec 功能合同第 3 条要求「独立于 WebUI 事件循环的 Lucy 监管路径」「最近实际查询证据或明确子进程状态」「不得采集业务参数」——三源设计与之一一对应；真实工具调用证据与受限速探针都不携带业务参数，诊断环侧另有 `FORBIDDEN_KEY_RE` 双保险（`causal-diagnostics.ts:101-104`）。
- 单测覆盖：`role-save-resilience.test.ts:86`（local_congestion/uncertain 不触发 STUCK/KTX reload/readyz 摘流）、`:114`（真实上游失败仍触发原位恢复与重启）。
- 容器证据：RSR-03 臂 1a/1b/1c 三档本地迟到强度下 `catalog-reloads.json` reload=0、`.ktx-ui/self-heal-events.jsonl` 不存在（零自愈事件）；臂 1c 捕到真实探针失败 `reason_code=aborted elapsed_ms=4506`（≈5s 预算中止）被后续探针吸收、未升级——5s 探针超时阈值在真实拥塞下得到校准。

### 与既有合同的对照（P1-81 观察窗兼容性）

| 对照点 | 结论 |
|---|---|
| 观察窗 W=60s（`stuck-watchdog.ts:88`） | 探针最大可信年龄 30s < W 60s：一个观察窗内至少完成两轮新鲜探针采样（看门狗 tick 间隔 10s，窗内约 6 次），不存在「整个窗口只有一份过期探针可依据」的窗口 |
| T_A=120s / T_B=180s（`:89` 及 [P1-81 Spec](../specs/lucy-20261124-stuck-state-self-healing-spec.md) OQ-2） | 默认值未改动；STUCK 判定仍只由 `kind:"upstream"` 单路触发（P1-81 v0.2-r2），`local_congestion`/`uncertain`/`io` 均不进入失败连续窗——与 P1-81 §3「仅本进程 I/O 积压不构成 (a)」一致 |
| 30s 存活窗口 | 与 P1-81 v0.2-r2「KTX 在 30 秒内完成过任一工具调用即视为存活，防止饱和误杀」逐字对齐 |
| 降级 200 非健康证据 | `normalizeDegraded` 使降级探针判失败，未改动 P1-75→P1-81 的失败定义对齐 |

### 风险

- **uncertain 长期挂起的延迟恢复**：若 KTX 真实故障与本地拥塞长时间叠加，`uncertain` 归类会持续推迟 STUCK。这是 SC-03「不误伤」的设计代价；缓解是拥塞通常瞬态、且真实工具调用存活证据独立于探针（KTX 死透时存活证据消失，归类收敛回 `upstream`）。W3-B 的 RSR-04 真故障臂需验证此收敛路径。
- **F-R3-1 观测面缺口（部分收敛）**：RSR-03 跑次记录的 F-R3-1 指出 `probe_congestion` 因果种类无写入方；当前工作区已补（`role-save-resilience.test.ts:41,342`「writes probe_congestion only when the probe already classified local congestion」），但探针 timing 向 status 读面的透出仍未做——不影响本参数冻结，列为后续项。

### 建议裁定

**建议冻结**：三源构成（存活证据 30s 窗 + 探针 30s 最大年龄 / 5s+8s 超时 + 拥塞分类 500ms/1000ms/5s）与回执关联字段全集（`processRunId/requestId/operationId/reloadId/roleId` + timings）。P1-81 兼容性核对通过，W/T_A/T_B 不动。

---

## 参数三：改前基线校准的压力与计时阈值（SC-03 不误伤 SC-04）

### 候选值

| 类别 | 候选值 | 出处 |
|---|---|---|
| 改前基线版本对 | 事故版本 `f5f2eb95c600493f314ed39c918040ffada6246b` ＋ 候选干净镜像 `project-lucy:rsr-20261130`（`d4395934…-dirty`）；同一份 `target-3m` 目录与数据卷副本、`2C/2Gi`、真实 KTX | [Plan](../plans/lucy-20261130-role-save-resilience-plan.md) 开工前置；[RSR-R0 跑次](../qa/uat/suites/role-save-resilience/runs/20261130-2330-r0.md)（规模基线 PASS：启用表 3,215／角色 223／Agent 560；容器限额实测生效；事故镜像已构建、事故栈就绪） |
| 本地迟到判据（分类阈值） | 探针调度迟到 ≥500ms / 事件循环 p99 ≥1000ms → `localCongestion`；I/O 积压 >5s → `kind:"io"`；探针超时 5s（执行探针）/8s（看门狗） | `mcp-runtime.ts:82-83`、`self-heal.ts:31`、`mcp-runtime.ts:80`、`stuck-watchdog.ts:91` |
| 展示侧计时阈值 | 构建等待预算 10s（`DISPLAY_BUILD_WAIT_BUDGET_MS`）、恢复等待 1.5s、持续降级上限 180s、并发构建上限 4、后台探针队列并发 2／排队 64／截止 60s（单飞：同 `(generation, connection, kind)` 键共享一次执行） | `display-snapshot.ts:87,89,77`；`background-probes.ts:14-18` |
| 注入压力档（跑次校准值，非验收阈值） | 臂 1a 主窗 2.5s 阻塞/每 5s × 24 次；臂 1b 超预算 6.5s × 2；臂 1c 饥饿 4.5s/0.4s 高占空比 ×8 | RSR-03 跑次记录（注入器归档于 `runs/injectors/`） |

### 依据

- **SC-03 不误伤的容器级证据**：RSR-03 臂 1 三档强度全程 livez/readyz/health 全 200、合法 MCP 金样全程命中（除采样器自身截止外零失败）、零摘流/零重载/零自愈事件——事故链「探针超时→整站中断」在候选上未复现。
- **SC-04 真故障路径保留**：`role-save-resilience.test.ts:114` 单测确认真实上游失败仍触发 KTX 原位恢复与重启；看门狗断路器（30 分钟 3 次，`stuck-watchdog.ts:92`）、排空退出 75（`self-heal.ts:29,182`）未改动。
- **区分机制的闭环**：`localCongestion` 分类 → `kind:"local_congestion"/"uncertain"` → tick 分类器不入失败连续窗（SC-03）；`kind:"upstream"` 单路连续失败满 W → STUCK → 原位恢复 → T_A → 排空退出 75（SC-04）。两条链共享探针但按 kind 分流，同事件循环停顿不会双重计票（Plan 风险表第 1 条的处置）。

### 与既有合同的对照

- P1-81 §3 失败定义、W/T_A/T_B 默认值、断路器与退出码全部沿用未改。
- REQ-0132 §2.0 豁免路径（dryRun／权限预览／编辑页写前首读／在途撤权）保持 fresh，不在本参数阈值影响面内。

### 风险与缺口

1. **SC-04 的容器级验证尚未执行**：RSR-04（真 KTX 故障臂）NOT RUN，事故栈已就绪但事故回放臂 RSR-01 也未跑。「SC-03 不误伤 SC-04」目前由单测＋臂 1／臂 3 容器证据支撑，真故障侧只有单测。**分类阈值可以先行冻结（已实现＋已测），但冻结记录应注明：SC-04 侧的最终证实以 W3-B RSR-04 跑次为准。**
2. **越窗注入器天花板**（同参数一）：核验/构建越窗子断言容器级 BLOCKED，需注入器扩展。
3. **F-R3-2**：极端饥饿下合法 MCP 查询可超客户端 15s 截止（臂 1c 5/14）——本地拥塞的真实代价，非拒绝；不影响冻结，UAT 记录实际墙钟即可。

### 建议裁定

**建议冻结**：分类判据（500ms／1000ms／5s IO／5s+8s 超时）与展示侧计时阈值（10s 构建等待、180s D_max、探针队列 2/64/60s 单飞）写入验收断言；改前基线版本对按 Plan 冻结（两镜像均已就绪）；**注入压力三档作为跑次校准记录引用，不写成验收阈值**（与 Spec「不把它们收成验收阈值」的纪律一致，压力档的通过条件由测试台 cases.md 定义）。

---

## 参数四：诊断读面、管理员授权复用与持久环容量

### 候选值

| 参数 | 候选值 | 出处 |
|---|---|---|
| 保留窗口 | **24 小时** | `causal-diagnostics.ts:17` |
| 容量上限 | **10,000 条或 8 MiB，先到先轮换** | `causal-diagnostics.ts:18-19`；轮换实现 `:263-304`（tmp+rename 原子压实） |
| 存储形态 | 单个有界 JSONL：`.ktx-ui/causal-diagnostics.jsonl`，跨进程持久 | `:185-189` |
| 写入模型 | 有界异步写（`writeTail` 串行队列），失败 30s 节流告警、**不挡业务** | `:108,191-197,310-320` |
| 读面 | `GET /api/admin/diagnostics/causal`，过滤参数 `kind/faultDomain/operationId/requestId/reloadId/processRunId/sinceMs/limit` | `admin/causal-diagnostics-routes.ts:50-95` |
| 授权复用 | 复用 `trustedActorFromRequest`，`role ∈ {owner, operator}` 可读；未认证 401、非管理员 403 | `causal-diagnostics-routes.ts:9,45-47,53-67` |
| 脱敏 | 键名黑名单（token/secret/password/cookie/authorization/sql/body/rows/payload/bearer 等），bearer 与 SQL 片段值级 `[redacted]`，字符串 256 截断、证据键 ≤24 | `causal-diagnostics.ts:101-104,154-183` |

### 依据

- Spec 功能合同第 5 条草案「24 小时、10,000 条或 8 MiB、先到上限即轮换、异步有界写入、失败告警不挡业务、无 Token/请求体/SQL/业务行」——**工作区实现与草案逐字一致**（常量、写模型、脱敏规则均能在源码逐条对上）。
- 单测覆盖：`role-save-resilience.test.ts:259`（跨进程持久与按 operationId/kind 过滤）、`:289`（按条数/字节/24h TTL 轮换）、`:307`（脱敏）、`:325`（写失败不 throw 不阻塞）、`:378`（仅 owner/operator 可读）。
- SC-06 对照：`processRunId` 每进程唯一＋JSONL 持久，满足「同一卷更替进程后仍可查询上一进程的事件」；非管理员 403 满足「非管理员无法读取详细记录」。

### 与既有合同的对照

- 管理员授权复用既有 `TrustedActor` 体系（owner/operator），未新造权限模型；非管理员公开健康摘要走既有健康接口，不在本读面。
- P1-75 X3 响应头族、REQ-0132 双纪元均不受影响；诊断事件中的代次字段引用同一 `catalogEpoch`/`permissionGeneration` 语义。

### 风险与缺口

- **「优先级」维度无实现对应物**：Spec 第 5 条草案提到「诊断字段、时序阈值和**优先级**为草案参数」；当前事件模型（kinds × faultDomains × timings）没有优先级字段，读面也没有按优先级排序或过滤。缺口二选一：(a) 从合同删去优先级维度；(b) 后续补字段。属待裁定项（见待确认项 3）。
- **8 MiB 压实触发阈值**：快速路径在文件超过上限 90% 时才全量压实（`:281`），意味着极端情况下磁盘瞬时占用可短暂贴近上限再回落——对单实例有界目标无实质影响，仅作记录。

### 建议裁定

**建议冻结**：24h／10,000 条／8 MiB 先到先轮换、JSONL 路径、异步非阻塞写、owner/operator 读面授权、脱敏规则——全部可直接写入验收断言（实现＋单测双重在证）。「优先级」维度待委托人裁定后再动合同文本。

---

## 汇总表

| # | 参数 | 建议值 | 证据强度 | 裁定建议 |
|---|---|---|---|---|
| 1 | 新鲜窗与宽限 | 630s fresh；750s/810s grace；watcher 失效 30s 重对账 / 35s fresh | 实现＋单测＋RSR-03 臂 2 容器证据（越窗子断言 BLOCKED） | 冻结，附 P1-75 附录 A 修订指针（待确认 1） |
| 2 | 独立上游确认与关联字段 | 存活证据 30s 窗；探针 30s 最大年龄／5s+8s 超时；拥塞 500ms/1000ms；关联字段 processRunId/requestId/operationId/reloadId/roleId+timings | 实现＋单测＋RSR-03 臂 1 容器证据 | 冻结；W/T_A/T_B 不动 |
| 3 | 改前基线压力与计时阈值 | 基线 f5f2eb95＋rsr-20261130 双镜像、target-3m、2C/2Gi；分类判据 500ms/1000ms/5s/5s/8s；展示侧 10s/1.5s/180s/4 并发/探针队列 2·64·60s 单飞 | 实现＋单测＋R0/RSR-03 校准跑次 | 分类与计时阈值冻结；压力三档留作跑次校准记录；SC-04 终证以 W3-B RSR-04 为准 |
| 4 | 诊断读面与持久环容量 | 24h／10,000 条／8 MiB；JSONL；异步非阻塞；owner/operator 读面；脱敏 | 实现＋单测逐字对齐 Spec 草案 | 冻结；「优先级」维度待裁定（待确认 3） |

## 待委托人确认清单

1. **P1-75 宽限语义解释确认**：工作区把「元数据 120 秒、全量摘要 180 秒」实现为新鲜窗之上的**宽限带宽偏移**（750/810s 绝对边界），而 P1-75 附录 A 原文按绝对年龄书写。是否接受此解释并按 REQ-0132 修订义务同款在附录 A 补修订指针？不接受则 750/810 不可冻结，需回退为绝对 120/180（将使事件驱动模式几乎永远 stale，须另议）。
2. **write_pending 测试分歧的处置方向（仅分析，不在本轮修复）**：集成测试 1 项分歧定位在 `webui/server/__tests__/display-http.test.ts:72`（「B class write_pending keeps the retryable 503」对路由级抛出的 `DisplaySnapshotBusyError("write_pending")` 仍断言 503），与 REQ-0132 §2.1 已收口合同（200＋stale 头＋原响应体；无已提交快照时 200 pending）冲突。主路径实现已按 REQ-0132 执行（`display-snapshot.ts:145-148,909-947`）。建议后续将该用例对齐 REQ-0132 §2.1 补验口径：响应头族（`X-Lucy-Display-State: stale`＋`X-Lucy-Display-Reason: write_pending`）、无已提交快照时的 pending 等待体、授权不泄漏与释放后恢复；HTTP 状态单项不足以判定。是否按此方向在 W1 后续批次排修复，请裁定。
3. **诊断「优先级」维度去留**：Spec 草案的「优先级」在事件模型与读面中均无对应物。删去合同文本，还是后续补字段？
4. **SC-04 终证时点确认**：参数三的分类阈值先行冻结是否可接受，SC-04 侧留待 W3-B RSR-04 真故障臂终证？
5. **越窗注入器扩展授权**：630s 窗的容器级越窗断言需注入器扩展（时钟注入或可续挂挡板）。是否列入 W3-B 前置？

---

## 裁定补记（2026-12-01）

委托人 2026-12-01 裁定：

1. **冻结参数采纳**：三项建议值按本文采纳——630s 新鲜窗、750s/810s 宽限（偏移解释成立）、watcher 失效 30s 重对账／35s 新鲜上限，同步写入验收断言与注入器默认值。
2. **P1-75 附录 A 修订指针**：接受宽限偏移解释，P1-75 附录 A `grace` 行按 REQ-0132 修订义务同款补「REQ-0141 事件驱动对齐」修订指针（待确认 1 关闭）。
3. **越窗注入器扩展**：列入 W3-B 前置（R1 裁决项 D5 关闭；待确认 5 关闭）。

未在上列裁定范围内的待确认项（2／3／4）维持原文待裁定状态。
