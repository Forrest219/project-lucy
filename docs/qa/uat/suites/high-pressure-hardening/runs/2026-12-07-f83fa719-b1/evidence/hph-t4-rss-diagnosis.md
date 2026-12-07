# HPH T4（REQ-0213／SC-12）连续负载 RSS 两次进程替换根因诊断

| 元数据 | 内容 |
|---|---|
| 文档名称 | HPH T4 连续负载 RSS 两次进程替换根因诊断 |
| 文档类型 | Review（诊断报告；只读，未改任何运行代码） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Claude Sonnet 子代理（Debugger） |
| 委托人 | xingchen |
| 基于材料 | [fix67 跑次报告](../docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-dcadf9a-fix67-gate-a/report.md)及其 `evidence/`；[e59f9994 Gate A](../docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-gate-a/report.md)、[e59f9994 WRC-03](../docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-wrc03/report.md)；[单次 PATCH 剖析](../docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md)；[万表冷启动诊断](../docs/qa/uat/suites/control-data-plane-decoupling/runs/2026-12-07-req0202-target10k-cold-start-diagnosis/report.md)；REQ-0213 Spec／Plan／HPH 套件；REQ-0171 Spec；`inbox/wrc-fix67-next/` 原编排脚本；supervisor 与 `webui/server/index.ts` 等代码（只读）；12/04 问题反馈目录 |
| 适用范围 | B1 `SC-12`／`HPH-12` 的归因输入，供主代理排 Docker 复现与 T2／T5／T6／T7 交接单；不是 UAT 结论，不代替确权 |
| 输出位置 | inbox/hph-t4-rss-diagnosis.md |

## 0. 结论先行

1. **「两次替换」不是同一根因的两次重现，而是两个不同的触发动作叠在同一个被抬高的 RSS 底线上。** 替换 #1 发生在严格复算保存（写）提交后约 1 秒，进程树里同时有一个 helper 子进程；替换 #2 发生在前台 Chrome 重开编辑器的读／预览流程里，窗内零提交、无 helper 子进程。
2. **「`e59f9994` 上同一编排也出现两次替换」目前没有证据。** fix67 报告原文写明「同基线此前只跑了不同的负载编排，该观察的归因仍待同编排对照」。`e59f9994` 上唯一已登记的「两次替换」是万表冷启动监听前的 645／665 MiB（D171-06），与本题编排无关。这正是 `HPH-12` 要补的对照，本报告的 Docker 编排（第 6 节）就是为此设计。
3. **新发现的结构缺口**：supervisor 的 576 MiB「暂停接新重活」标记，在控制面只被「治理类 GET、诊断收集、ktx 状态刷新、执行探针」读取，**不拦截 `POST preview-row-policy`、`templates/batch`、`PATCH roles／agents` 这类真正推高 RSS 的重 POST／写**。越线后请求仍被受理，只能等 640 MiB 硬替换。该缺口不在 T1～T8 现有范围内。
4. 根因排序（详见第 4 节）：**A 底线抬高＋单操作尖峰放大（T5＋T7）> B 写尾 helper 子进程叠加（另立）> C 暂停标记不拦重 POST／写（另立，或扩 T2）> D 前台编辑器打开扇出（T7＋T2）> E fix6／fix7 备忘缓存未必降峰值（T5）> F 追踪清理与夹具补行耦合（夹具／另立小项）**。

## 1. 证据清单：哪里记录了两次替换

全部时间为 UTC（`07:24Z` ＝ UTC+8 15:24）。supervisor 事件源：[post-server-events.ndjson](../docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-dcadf9a-fix67-gate-a/evidence/gate/post-server-events.ndjson)。进程树 RSS 采样周期为 supervisor 的 2 秒 tick（`scripts/runtime/lucy-supervisor/supervisor/monitor.go` 的 `rssMonitorInterval`）。**Gate A 结束（07:20:11）之后没有 100 ms 的 RSS 采样**，host-stats 也在 07:20:04 停止，所以替换前后的 RSS 轨迹只有 supervisor 事件这一条 2 秒粒度线。

| 时间（Z） | 事件 | 进程树 RSS | procs | 同窗在做什么 |
|---|---|---:|---:|---|
| 07:20:48–07:22:02 | WRC-03 暖预览：85 次串行 200 表×20 Agent 预览（每次约 0.7 s，批间隔约 4 s），每批前用 `docker exec` 向审计库补行至 55 万 | — | — | 只读 POST；无写 |
| 07:21:09.9 | `budget_admission_pause` | 608.2 MiB | 2 | 第 5 批第 24 样本（1,197 ms，偏慢） |
| 07:21:11.9 | `budget_admission_resume` | 514.1 MiB | — | 2 秒后回落 |
| 07:21:30.1 | `budget_admission_pause` | 596.7 MiB | 2 | 第 9 批第 5 样本（1,228 ms，偏慢） |
| 07:21:31.9 | `budget_admission_resume` | 512.0 MiB | — | |
| 07:21:34.4 | `budget_admission_pause` | 581.4 MiB | 1 | 第 10 批：审计库被保留策略从 550,000 裁到 500,000 行（该批 `traceAfter=500000`，`validSample=false`），样本 9 达 1,925 ms |
| 07:22:24.4 | `budget_admission_resume` | 434.3 MiB | — | 暂停持续 50 s，此间 followup 的严格复算与 WRC-02 首次探针因 `GET` 返回 429／读不到快照而未进入有效保存 |
| 07:24:08.9 | 严格复算保存 `200`，HTTP 3,831 ms，`verifyMs=693.3`、`compileMs=577`、`commitMs=1215.5`、`totalMs=2485.7`、`eventLoopP99Ms=70.4` | — | — | 一次 `GET`＋确认预览＋dryRun＋提交 PATCH，约 10 秒内 4 个重请求 |
| **07:24:09.97** | **`budget_admission_pause`＋`budget_rss_replace`（同一毫秒）** **替换 #1** | **653.2 MiB** | **2** | 提交响应后 **1.07 秒**；上一 tick（2 秒前）未触发暂停，即 <576 MiB。同窗 WRC-02 突发脚本 `GET role` 返回 4 次 `429 WORKLOAD_CAPACITY_BUSY`，随后 `ECONNRESET` |
| 07:24:27.9 | `child_ready`（gen24，冷启 7.45 s） | — | — | |
| 07:26:42–07:28:33 | WRC-02 API 间隔版：共 15 步，间隔约 10 s，含 2 次 200 表提交（4,214／3,922 ms）和 1 次模板保存 | 无暂停事件 | — | 此段 4 分钟内 RSS 始终 <576 MiB |
| 07:28:34–~07:28:50 | WRC-02 前台 Chrome：登录、打开角色编辑页、搜索来源、打开编辑器、改到 33 条谓词、保存被 400 拒绝、重开编辑器。`commits=0`；3 个被追踪请求均 `400`（约 0.85–0.89 s） | | | 时间窗由 `wrc02-paced.ndjson` 末条（07:28:33.7）与 `wrc02-browser` 目录 mtime（15:28:50）推断，无页面级请求时间戳 |
| 07:28:48.4 | `budget_admission_pause` | 617.6 MiB | 1 | |
| **07:28:50.38** | **`budget_rss_replace`** **替换 #2** | **646.4 MiB** | **1** | 2 秒内 +28.8 MiB |
| 07:29:08.4 | `child_ready`（gen25，冷启 7.46 s） | — | — | |

补充事实：

- `replaceAtBytes=671,088,640`（640 MiB）、`pauseAtBytes=603,979,776`（576 MiB），与 Spec 一致。
- 暂停期间 `GET` 治理读返回 `429 WORKLOAD_CAPACITY_BUSY`（`index.ts:1113`），所以报告里的 `429` 是暂停标记的副作用，**不是**交互重活通道 `SC-03`（尚未实现）造成的。
- 容器 `OOMKilled` 没有记录（取证里无 OOM 事件）；两次替换的 `child_exit` 均为 `rss-replace／killed`，与 supervisor 正常阶梯一致，不是 supervisor 误判。
- 12/04 客户反馈目录（`Lucy明细查询与来源歧义问题反馈_20261204.md` 与两张截图）**没有 RSS 替换记录**，只记录 `templates/batch`、`preview-row-policy` 跑满约 60 秒后网关 504，以及 `detail_true_rows_unavailable`、`source_ambiguity_gate`。`存档-历史报错截图` 只核对了文件名（全为探针、liveness、readyz、部署差异类），未发现 RSS 替换主题。仓库内 `docs/lessons/` 没有 RSS 替换相关条目。
- `docs/qa/uat/suites/authorization-write-liveness/.../replace-timeline.txt` 里的替换是 `confirmed_stall`（探活假死），不是 RSS，排除。

## 2. 候选对比：是否同一根因

| 对象 | 与 `e59f9994` 的差异 | 与本题相关性 |
|---|---|---|
| `e59f9994`（worktree `req0161-s5`） | 基线；含 fix4 等价提交（`3ed77e7b` 写时延后 helper、`4a3fe5be` 单槽串行 helper、`6c1220e1` 限界 ktx 子进程、`0c315f3e` V8 老生代、`2c3f319a` Manifest 共享、`a4fcbcb6` 追踪流式清理）与 `39c2db18`（每次写按文本只解析一次） | Gate A 零替换；WRC-03 无 supervisor 事件留存，**无法判断是否出现暂停／替换** |
| fix67 候选 `dcadf9a8`（worktree `wrc-fix67`） | 仅叠入 fix6／fix7 共 11 个文件、`+181/−55`（`f5d4c955`、`d07a06ed`）：`access-config-parse-scope.ts` 扩为 render／digest／access-yaml 三类备忘，新增 `access-config-canonical.ts`，改 `roles.ts`、`agents.ts`、`wal-reader.ts`、`wal-write-service.ts`、`split-wal-write-runtime.ts`、`acl.ts`、`identity.ts`、`access-config.ts` | 这是 T5（D171-07）的部分提前实现；**不触及预览（`row-policy-preview.ts`）、编辑器、helper、supervisor** |
| `fix67-control`、`fix67-compare`（`b92d1a8d`） | 同一提交抽掉 fix6／fix7 的对照树；只用于单测对照，**没有 Docker RSS 数据** | 无 |
| `lucy-v0.40` HEAD（`dd28cea5`） | 比 `e59f9994` 多 25 个提交，运行代码差异集中在 Hive：`webui/server/hive/*`、`admin/routes/hive.ts`、`index.ts`（`/api/project`、`/api/connections` 改读 `readUnifiedProject`／`readUnifiedConnections`，含 `partitionSummary` 读已发布 Hive 清单）、`project.ts`、`acl.ts +20`、`mcp-proxy.ts +42`。`admin/roles.ts`、`agents.ts`、`row-policy-preview.ts`、`split-wal-write-runtime.ts`、`access-store`、`scripts/runtime` **零差异** | 与两次替换的写／预览路径无差异。唯一旁路是页面加载读 `/api/project`；`target-3m` 夹具无 Hive 连接，不触发，但若复现夹具含 Hive 要单列 |

**判断**：

- 两次替换在**触发动作**上不同（写提交 vs 前台读／预览），在**机制**上共享「被抬高的底线＋短时间尖峰」。因此不能归为「同一代码缺陷」，也不能拆成「两个独立缺陷」。
- 把 fix67 与 `e59f9994` 的差异当成根因没有依据：fix6／fix7 只动「一次写内的重复解析」，而 #2 的窗内没有写。
- fix6／fix7 对 RSS 峰值是否有益尚无证据（见 H-E）。Gate A 写窗峰值 497.9 MiB（fix67）对 482.5 MiB（`e59f9994`，主机当时有其他栈争用），冷启峰值 561–586 对 516–604 MiB，**无可见下降**；严格复算 `verifyMs` 693 ms 对 911 ms，延迟下降约 24%。

## 3. 机制要点（代码与剖析）

1. **底线抬高**：剖析报告测得空闲 RSS 359–376 MiB、其中 V8 堆只有 73 MiB，约 460 MiB 为 glibc 线程 arena 与主 heap 滞留；单次宽 Role PATCH 请求尾部非堆匿名内存再涨约 170 MiB。本跑次冷启时 RSS 从 234 MiB 起步。预览暴发后（07:22:24）降到 434 MiB 才解除暂停，比冷空闲高约 60–80 MiB。
2. **helper 子进程**：`start-split-test-plane.ts:75-115` 与 `background-slot.ts`、`diagnostic-snapshot.ts`、`index.ts:4675-4690` 里 ktx 状态探针与诊断收集子进程各占 70–125 MiB（fix4 提交说明；Gate A 采样里子进程 RSS 49–97 MiB），计入 supervisor 进程树。现有保护只有三层：
   - `beginHeavyWrite()` 在 `reply.raw.once("close")` 释放，**响应一关闭就放行 helper，而此时写尾 RSS 还在涨**（`index.ts:1089-1091`）。
   - 诊断 tick 最多延后 `MAX_DEFERRED_TICKS=2` 次，之后「宁可运行也不过期」（`diagnostic-snapshot.ts:51,161`）。
   - `withBackgroundSlot` 最多重试 15 次、间隔 2 s（共 30 s），仍忙就放弃本轮（`background-slot.ts`）。
3. **暂停标记范围窄**：`controlAdmissionPaused` 只在 `index.ts` 的 `onRequest` 对 **GET** 治理读返回 429（1113 行）、诊断收集拒绝（1152 行）、ktx 刷新跳过（4685 行）、执行探针（`mcp-runtime.ts:307`）里使用。`POST /api/admin/roles/preview-row-policy`、`row-policy/templates/batch`、`PATCH roles／agents` 在 split 剖面里是 `return` 放行（1123-1133 行），**从不查暂停标记**。Spec 写的是「暂停接收新的重治理任务」，实现里重治理 POST／写没有被拦。
4. **`SC-03` 现草案不够**：交互重活通道（运行 2、等待 8）只限并发，不读暂停标记，也不改变「先写后降」的总分配量；串行单用户（本题就是串行）零 `429`，对本题无作用。
5. **fix6／fix7 备忘缓存**：`access-config-parse-scope.ts` 每类最多缓存 3 项，**存入时 `structuredClone`，每次命中再 `structuredClone` 返回**（`memoizeYamlParseInScope` 的 `copy`）。解析 CPU 下降，但每次写请求内驻留的克隆数量变多；作用域随 `onRequest` 对**所有**非 GET `/api/admin/*` 请求开启（含预览 POST）。可能使「时间降、峰值不降」，需实测。
6. **追踪行数夹具耦合**：WRC-03 脚本每批前向审计库补到 550,000 行；`TRACE_MAX_ROWS` 为 500,000，保留策略（60 s 一次的 `scheduleTraceMaintenance` Worker，`maxOldGenerationSizeMb=64`）随即裁剪 5 万行。e59f9994 Gate A 报告 F2 已登记此冲突。暂停 #3 与裁剪窗口重叠。

## 4. 根因假设排序

证据强度：**强**＝直接事实可复核；**中**＝多条间接事实互相印证；**弱**＝一条相关性，缺因果隔离。

### H-A 底线抬高＋单操作尖峰放大（解释替换 #1、预览期三次暂停；部分解释 #2）——证据：强（现象）／中（比例）

- **证据**
  1. 仅靠只读预览，进程树就在 581–608 MiB 间三次越过 576 MiB（07:21:09–07:21:34），写不在场。
  2. 暂停后 50 秒才回落到 434 MiB，说明底线随预览累积而不是随请求结束归位。
  3. 同一套严格复算保存在 Gate A 的冷底线上写窗峰值只有 498 MiB（24/24，2,800 表），而在暴发后底线上 1 秒内跨到 653 MiB。
  4. 替换 #1 前一 tick 仍 <576 MiB，随后一个 tick 内跨到 ≥640：单 tick 增量 ≥77 MiB，与剖析报告的写尾 +170 MiB 量级一致。
- **可证伪复现**：同一镜像、同一数据卷克隆，**臂 A0**＝冷启后空闲 70 s 立即执行严格保存（`wrc03.mjs save 1`）；**臂 A1**＝先执行 85 次预览暴发再空闲 100 s 后执行同一次保存。预测：A0 不替换且峰值 <560 MiB，A1 底线 F1 ≥ F0＋60 MiB 且峰值 ≥ 640 MiB。若 A0 也越 640，则写本身的尖峰（T5）才是主因，H-A 的「底线」成分被证伪。
- **归属**：**T5（D171-07）**覆盖写内尖峰；**T7（SC-09 预览摘要化）**覆盖预览累积底线。**需要补的合同点**：`HPH-07` 目前只在冷底线上测「写窗峰值 <576 MiB、10 轮零替换」，**测不到本题**；建议加一个「暴发后底线」臂（见第 6 节 A1）。归「已被已规划任务覆盖」，但验收口径需补。

### H-B 写尾 helper 子进程叠加（替换 #1）——证据：中

- **证据**：替换 #1 的 `procs=2`（有子进程），#2 为 `procs=1`。本跑次 Gate A 采样里 2,264 个样本只有 103 个出现第二进程，该子进程 RSS 49–97 MiB。反事实算术：653.2 MiB 去掉 50–125 MiB 的子进程后为 528–603 MiB，**低于 640 MiB**。保护在响应关闭时释放（见机制 2），而写尾 RSS 仍在上升。暂停 #1、#2 也都是 `procs=2`，且伴随预览偏慢样本（1,197、1,228 ms）。
- **可证伪复现**：在臂 A1 里用现有采样脚本按进程拆 `main` 与 `child`（`write-rss.ndjson` 已有 `procs[]` 结构），替换前一刻的 `main-only` RSS 若 ≥ 640 MiB 则 H-B 被证伪；若 `main-only` < 600 MiB 且子进程 `lstart` 在写响应后 3 秒内，则成立。
- **归属**：**不在 T1～T8，需另立**（小项）：写后静默窗（响应关闭后 N 秒内不启 helper），或按 RSS 门控（树 RSS ≥ 576 MiB − 最大子进程占用时不启动 helper）。fix4 的 `heavy-write-activity`／`background-slot` 已就位，缺口只在释放时机与门控条件。

### H-C 暂停标记不拦重 POST／写（解释「越线后仍被受理」，是 #1、#2 的共同放大器）——证据：强（代码）／中（行为）

- **证据**：机制 3 的代码事实；#2 在 07:28:48 暂停后的 2 秒内，前台会话仍受理预览与 dryRun PATCH，RSS 继续从 617.6 升到 646.4 MiB。#1 暂停与替换同毫秒，更无反应窗口。
- **可证伪复现（确定性，约 1 分钟）**：在隔离容器里手工创建标记文件 `/data/lucy/.ktx-ui/lucy-control-plane.admission-pause`（运维动作，不改代码），随后发 `GET /api/admin/roles/<id>`、`POST /roles/preview-row-policy`、`POST /row-policy/templates/batch`、`PATCH /roles/<id>?dryRun`。预测：`GET` 返回 `429`，三类 POST／PATCH 返回 `200`。若 POST 也被拒绝则 H-C 被证伪。
- **归属**：**另立**，或扩 T2。T2 白名单（`row-policy-routes.ts`、`routes/row-policy.ts`、`heavy-work-capacity.ts`）**不含 `index.ts`**，而拦截点在 `index.ts` 的 `onRequest`。若放进 T2，须修 SC-03 草案：交互重活通道在暂停标记存在时直接 `429`＋`Retry-After`，并改白名单。**主路径可用性检查**：只对重 POST／写生效；单用户串行在 576 MiB 以下零影响；暂停期间保留草稿与重试按钮，纯 MCP 不受影响。

### H-D 前台编辑器打开／重开的读与预览扇出（替换 #2）——证据：中弱

- **证据**：#2 窗内 `commits=0`，`procs=1`，此前 4 分钟（含两次 200 表提交）RSS 一直 <576 MiB，进入前台流程后 14–16 秒内跨到 617→646 MiB。前台流程会加载角色详情、行级策略页的 `templates/batch`、`preview-row-policy`、`context-access`，就是 12/04 客户 504 的那一对重请求（客户是 186 表，这里是 200 表×20 Agent）。反馈截图里工程判断「每张表重跑全量角色编译、建会话时读一遍、预览时再读一遍」也指向此类扇出。
- **弱点**：没有页面级请求时间戳，窗口来自文件 mtime 推断；浏览器脚本里有首次导航失败后 `page.reload` 的分支，可能多发一遍请求，报告未记录是否触发。
- **可证伪复现**：冷启后空闲 70 s，只跑 `wrc02-browser.mjs`（臂 D0），再对比先跑 85 次预览再跑（臂 D1）。给 Playwright 加 `page.on('request'|'response')` 毫秒时间戳与每个请求的耗时。预测：D0 不替换，D1（或「API 间隔版」之后）替换。若 D0 就越线，则前台一次编辑器打开本身就压线（直接对应 12/04 客户页面）。
- **归属**：**T7（SC-09 预览摘要化与逐表分片让出）为主、T2（SC-02 截止、SC-04 同键合并）为辅**。`templates/batch` 与 `preview-row-policy` 在页面里并发但键不同，`SC-04` 不会合并；`SC-03` 通道（运行 2）仍会让两者同时运行。已被已规划任务覆盖。**T1 不相关**（本窗无失败，不存在重试放大）。

### H-E fix6／fix7 备忘缓存对峰值无益或略增（影响对 T5 的预期）——证据：弱

- **证据**：机制 5 的克隆路径；Gate A 写窗峰值 497.9 对 482.5 MiB（不同主机负载，不严格可比）；没有 fix67 上「整份配置全量处理次数」的调用计数证据，`accessConfigParseScopeStats` 存在但未在任何证据里输出。
- **可证伪复现**：两镜像各从相同底线连续 10 次严格保存，用已有 CDP 采样脚本（`patch-stage-profile/evidence/cdp-mem-poll-incontainer.mjs`）记录 `heapUsed` 峰值与进程树峰值。若 fix67 峰值不低于 `e59f9994` 5% 以上，则该备忘「降 CPU 不降峰值」成立。
- **归属**：**T5（D171-07）**。建议 T5 以 fix67 的 11 文件为起点而不是重做，但验收加两条：调用计数日志（11→≤2）与「暴发后底线」臂的峰值，并复核 `structuredClone` 存取是否抬高请求内驻留。

### H-F 追踪保留策略与夹具补行耦合（影响归因，不是独立根因）——证据：弱中

- **证据**：暂停 #3 与 `traceAfter` 由 550,000 降到 500,000 同窗；e59f9994 Gate A F2 已登记同类冲突；`topup` 用 `docker exec node` 写同一审计库，也会抢 I/O。
- **归属**：**夹具协议问题**，不另立产品项。`SC-12` 的复现把追踪行数固定在 ≤500,000，或单列一个「55 万行＋裁剪」臂。若该臂单独就触发暂停且 `procs=1`，再另立「裁剪 Worker 峰值」项（`a4fcbcb6` 已改流式扫描，应先复测）。

### 已排除

- 冷启动（D171-06／T6）：两次替换所在代际均已 `child_ready` 多分钟；gen24 冷启峰值 <576 MiB、期间零暂停。T6 只能间接抬高底线，本题不归 T6。
- MCP 上游（T8／`SC-06`）与推断补算（T3／`SC-11`）：窗内无 MCP 并发或审计冷补算。
- 容器 OOM：无事件；cgroup 峰值未见异常。
- supervisor 误判：阶梯与 Spec 一致，进程树含 helper 子进程是设计（`monitor.go`）。
- 其余 25 个 Hive 提交：未进入任何一个候选的写／预览路径。
- 12/04 的 11 遍整份配置处理：属 PATCH 窗，仅与 #1 同源（T5）；12/04 反馈本身是 504，不是 RSS。

## 5. 归属汇总

| 根因 | 归属 | 已规划覆盖？ | 备注 |
|---|---|---|---|
| H-A 写内尖峰 | **T5（D171-07，SC-07）** | 已覆盖，**验收口径需补**暴发后底线臂 | 以 fix67 diff 为起点；加调用计数 |
| H-A 预览累积底线 | **T7（SC-09）** | 已覆盖 | 依赖 T2 已合入的顺序不变 |
| H-B 写尾 helper 叠加 | **另立（小项）** | **否** | 写后静默窗＋RSS 门控；基于 fix4 现有文件 |
| H-C 暂停标记不拦重 POST／写 | **另立，或扩 T2** | **否** | 拦截点在 `index.ts`，超出 T2／T5 现有白名单；SC-03 草案需改 |
| H-D 前台打开扇出 | **T7＋T2（SC-02／04）** | 已覆盖 | T1 不相关 |
| H-E 备忘缓存峰值 | **T5** | 已覆盖（待实测） | |
| H-F 追踪裁剪与夹具 | 夹具协议（`HPH-12`） | 不适用 | 视复现再决定是否另立 |
| 冷启动 | T6（间接） | 已覆盖 | 本题不归 T6 |

需要主代理在 B1 确权时明确的两点：（1）H-B／H-C 是否另立（或把 H-C 并入 T2 并扩白名单）；（2）`HPH-07`／`HPH-12` 验收是否加「暴发后底线」臂。子代理发现的缺口按 Plan 约定应交 `SPEC_GAP_REPORT.md`，这里不私改 Spec。

## 6. 主代理 Docker 最小复现编排（`SC-12`／`HPH-12`）

### 6.1 环境与冻结

- 独立 Compose、`target-3m`、split＋WAL、Lucy `2 CPU／4 GiB`；先停掉 Docker VM 里其他栈（本机另有 `lucy-rss`、`lucy-v3-wrc`、`lucy-retest-10k` 等；`e59f9994` Gate A 与 `fix4` 的数据都记过主机争用，Docker VM 约 5 CPU／7.75 GiB）。宿主机负载在每轮前后各记一次，超标轮作废。
- 镜像两个：`project-lucy:req0161-e59f9994`（`sha256:b8d4c031…`）、`project-lucy:wrc-fix67-dcadf9a`（`sha256:a1af8907…`）。两臂各从**同一份数据卷克隆**起步（用 fix67 跑次的 WRC-03 克隆卷：200 表×20 Agent 的 `uat_role_wrc_200`），记 `/api/health` 的 `gitSha`、`imageId`。
- 采样：沿用 `inbox/wrc-fix67-next/gate.sh` 的 100 ms 进程树 RSS 采样，**必须持续到整条编排结束**（上轮在 Gate A 后断了），并拆 `main`／`child`（`procs[]`、`anon`、`file`）。再加 supervisor `events.ndjson` 全量、`/api/health` 事件循环 p99、每个请求的毫秒时间戳。记录每个子进程 `lstart`。
- 追踪行数：主臂固定 **≤500,000**（避免保留策略裁剪）；另设一个 55 万行臂（H-F）。
- 编排脚本沿用 `inbox/wrc-fix67-next/` 下的 `wrc03.mjs`、`wrc02.mjs`、`wrc02-browser.mjs`，**必须逐字复用**以保证「同编排」。前台 Chrome 臂 `1920×1080` 前台，浏览器耗时与 API 耗时分列。

### 6.2 主编排 S（同编排对照，每镜像 ≥3 次，每次独立冷启动；`HPH-12` 要求每个候选 ≥2 次复现）

| 步 | 动作 | 记录 |
|---|---|---|
| S0 | 冷启，等就绪后再空闲 70 s；再空闲 60 s 采底线 **F0** | 底线、冷启峰值 |
| S1 | `wrc03.mjs … official-preview 40`（两种响应各 40 个有效样本，含 3 次预热） | 暂停／恢复事件、慢样本时间点 |
| S2 | 空闲 100 s，采底线 **F1** | F1 − F0 |
| S3 | `wrc03.mjs … save 1`（严格复算保存） | 提交时刻、替换时刻、`main`／`child` RSS |
| S4 | `wrc02.mjs`（间隔版，10 s 间隔，15 步） | |
| S5 | `wrc02-browser.mjs`（前台 Chrome） | 页面级请求时间戳 |
| S6 | 空闲 60 s | 末底线 |

### 6.3 隔离臂（每臂每镜像 ≥3 次）

| 臂 | 动作 | 判什么 | 预测／证伪 |
|---|---|---|---|
| **A0／A1**（H-A） | A0：冷启空闲后立即 S3；A1：S0→S1→S2→S3 | 写尖峰 vs 底线 | A0 不替换且峰值 <560 MiB；A1 替换。A0 也越 640 → 写尖峰是主因 |
| **B**（H-B，被动） | 取 A1 的拆分采样 | 子进程是否必要条件 | `main-only` <600 MiB 且子进程在写响应后 3 s 内出现 → 成立；`main-only` ≥640 → 证伪 |
| **C**（H-C，确定性） | 容器内 `touch` 暂停标记文件，依次发 `GET role`、`preview-row-policy`、`templates/batch`、`PATCH dryRun`；测完删除标记 | 暂停是否拦重 POST／写 | GET `429`、其余 `200` → 成立。**这是 1 分钟内可得结论的判别臂，建议最先跑** |
| **D0／D1**（H-D） | D0：冷启空闲后只跑 S5；D1：S0→S1→S2→S5 | 编辑器本身是否压线 | D0 不替换、D1 替换 → 成立；D0 就越线 → 一次编辑器打开本身压线 |
| **E**（H-E） | 两镜像各从 F1 起连续 10 次严格保存，叠 CDP `heapUsed` 与树 RSS | 备忘缓存是否降峰值 | fix67 峰值比 `e59f9994` 低不到 5% → 「降 CPU 不降峰值」成立 |
| **F**（H-F） | S1 在 550,000 行与 ≤500,000 行各跑一次 | 裁剪窗是否单独触发暂停 | 单独触发且 `procs=1` → 另立 |

### 6.4 观测指标与判定阈值

- **替换**：`budget_rss_replace` 与 `child_replace`，要列出时间、树 RSS、`procs`、`main`／`child` 占比、所处步骤、同窗请求。
- **暂停**：`budget_admission_pause`／`resume` 次数与持续时间。
- **底线**：F0、F1、F1 − F0。判定：暴发后 120 s 空闲，F1 − F0 > 60 MiB 视为底线抬高成立。
- **写峰值**：S3 窗内树 RSS 峰值；通过口径 <576 MiB；<640 MiB 且无暂停为可接受边界。
- **复现判定**：某镜像在 S 编排里 ≥3 次中 ≥2 次出现替换才算「复现」；单次偶发记「偶发」并列环境差异（主机负载）。
- **同编排对照结论格式**：`e59f9994` 与 fix67 并列同一张表（替换次数、阶段、F0／F1、S3 峰值、`main-only` 峰值），再给「同一根因／两个根因」判定。

### 6.5 不改代码前提下的备用手段

- 暂停标记：手工创建／删除标记文件（臂 C）。
- 降低阈值复现：supervisor 支持 `-rss-pause-mib`／`-rss-replace-mib`（`main.go`）。可把暂停线降到 480 MiB、替换线降到 540 MiB 加速判别，但**正式判定仍用 576／640**。
- 任何需要改代码才能做的探针（如暴露 `accessConfigParseScopeStats`）不在本轮；需要时由 T5 的交接单承接。

## 7. 未能确认的点

1. `e59f9994` 在同一编排（S）上的 RSS 轨迹：e59f9994 WRC-03 没有保留 supervisor 事件，**不知道它是否也在预览暴发期暂停或被替换**。
2. Gate A 结束后的 RSS 只有 2 秒粒度的 supervisor 事件，没有 `main`／`child` 拆分；H-B 目前是反事实算术，不是直接观测。
3. 替换 #2 的窗口来自文件 mtime 推断，页面级请求序列与是否发生 `page.reload` 未知。
4. fix6／fix7 把「整份配置全量处理次数」降到几次没有计数证据；对峰值的作用仅为推测。
5. 追踪裁剪（H-F）与暂停 #3 的因果未隔离。
6. 备忘缓存 `structuredClone` 对请求内驻留的贡献未测量。
7. 底线抬高的微观来源（glibc arena、`[heap]`、V8 external）本轮没有 smaps 数据；剖析报告只给了 2,800 表单次 PATCH 的数据。
8. 本报告没有运行 Docker、没有执行任何复现命令，只读了仓库证据、代码和 worktree 的 git 状态。`存档-历史报错截图` 只核对了文件名。
