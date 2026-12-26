# REQ-0289 v0.6.1 路线 A · 隔离 Docker `lean`（2C/4Gi）正式对账实跑

2026-12-26（上海） · **FAIL** · S4.2 · 候选 `545d2f1a` · [用例](../../cases.md) · [夹具](../../fixtures.md)

**结论：FAIL。** 必测的 **SC-04 大集（104,978 条）** 未通过：`usage` 首屏（以及随后的 `closure_v1` 首屏）在 4 次重试中均返回 503 `RECONCILIATION_RESOURCE_LIMIT`（`对账工作量超限：read_transaction_budget_exceeded`），未取得任何一页大集响应；Day-0 的“168h 大集首屏”同样失败。另在 **SC-05a 客户端断连取消** 中，第 2 轮断连后的合法恢复请求收到 429 `WORKLOAD_CAPACITY_BUSY`（第 1 轮恢复 200）。其余 SC-01a、SC-02a–d、SC-03a–d、SC-05a 的 CSV/字段兼容/日志脱敏、429 并发、排空 503 均通过。

本次实跑期间宿主环境出现严重平台级降速（容器内纯 CPU 循环较宿主慢约 10–15×，见“环境异常与证据”），这是上述失败的直接环境条件；报告同时给出可用于独立复核的原始测量与根因，不把环境原因写成通过。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `545d2f1a1426c63e4e19360182d3f638ce56e012`（工作区提交时干净） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=545d2f1a1426c63e4e19360182d3f638ce56e012`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-545d2f1a`，镜像 ID `sha256:77a3603e6e03039b54ebe1ed85c71c861a172603b3d1411f85590d9d46496bd0`，ARM64，5,663,494,601 B |
| 构建身份 | 容器内 `/app/BUILD_REVISION=545d2f1a1426c63e4e19360182d3f638ce56e012`；镜像 Node `v22.23.5` |
| Compose | `inbox/uat-req0289-compose.yml`（临时文件，gitignored），项目名 `-p lucy-req0289-uat-v061`；宿主端口 `127.0.0.1:55330`（WebUI）/ `127.0.0.1:57930`（MCP）/ `127.0.0.1:53330`（MySQL demo） |
| 数据卷 | `lucy-req0289-uat-v061_lucy-uat-data`（隔离卷，清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 本机 macOS 27.0.1 / Apple M4（arm64） / OrbStack，`uname -m=aarch64`，容器内 `node process.arch=arm64` |
| 夹具档位 | 隔离 Docker `lean`，2C/4Gi 硬限；仅使用合成数据，未触碰客户数据、未出包 |

> 说明：为排除镜像 `HEALTHCHECK` 在本机重负载下反复子进程拉起 `ktx admin runtime status` 对 2C 配额的额外挤占，**仅本次 UAT 栈**在 Compose 中设置了 `healthcheck.disable: true`；未改任何产品代码或运行参数。所有 `/api/health`、`/api/livez` 由 UAT 驱动器直接采集。容器镜像、资源限额与代码候选未因此变化。

## R0 环境与候选核对

| 检查 | 实测 |
|---|---|
| `/api/version` | 200；`gitSha`、`gitDirty=false`、产品/KTX 版本与上表一致 |
| `/api/health` | HTTP 200，但 `status=degraded`、`ktxRuntime.ready=false`、`status=error`、`detail="Command failed: ktx admin runtime status\n"`（**FAIL**：15s 探测超时） |
| HostConfig | `Memory=4294967296`、`NanoCpus=2000000000`（`CpuQuota=0/CpuPeriod=0`，由 NanoCpus 生效） |
| cgroup | `memory.max=4294967296`、`cpu.max=200000 100000` |
| 初始审计库 | `access_log_asof_meta.attribution_journal_baseline_seq=0`；`security_projection_cursor=55`，`security_events.maxSeq=55`；`ledger_seq` 列存在 |
| 配置文件摘要 | `access.yaml=344de5fe7d62…`、`admins.yaml=484723d8cca5…`、`ktx.yaml=f7137b9162cb…`（R0 时点） |
| 账号 | owner 引导成功；创建并登录 3 个 operator（`uat-op-valid`、`uat-op-logout`、`uat-op-disable`，`role=operator`）；`/api/admin/audit/test-faults` 可用 |
| 进程代次观察 | 启动/环境排查期间出现过 supervisor `startup_deadline` 替换；初始大数据灌库的单个长事务曾触发一次 `confirmed_stall`。均发生在正式测试前的准备阶段；SC-04 测量窗口内零替换（见 SC-04） |

`/api/health` 的 `ktxRuntime` 探测超时根因：容器内 `ktx admin runtime status` 本次实测约 14.2s（正常宿主约 0.4s 级），超过 WebUI 15s 探测上限；同时 MCP Proxy 实际监听并正常响应（Day-0 纯 MCP 对照通过）。已如实记 FAIL 并保留原始 `/api/health` 响应。

## 夹具与请求方式

| 夹具 | 规模与特征 | 实测 |
|---|---|---|
| anchor | 4 个 turn（`ok` 1 条、`fact` 2 条、`rev` 1 条、`rel` 1 条），各带来源；`rev` 带 `association_revisions` | 5 条，初始摘要 `access_log=22da…`、`sources=afe2…`、`revisions=f356…` |
| small | 105 条独立时间窗；20 个循环时间戳（相同时间戳跨页）；`alpha.sales.orders` / `beta.sales.orders`；多资产 `customers`/`orders`/`=SUM(A1)`；`unknown` 业务方与身份；两个 turnId；就地归属改写（`ledger_seq=999999`，前像 `turn-b`）；全八桶状态 | 105 条；窗口 `2026-12-25T13:17:14.568Z`–`14:17:14.568Z` |
| big | 同一合成用户 `uat-big` 104,978 条；24 个时间戳跨约 150h；保留 `alpha.sales.orders` / `beta.sales.orders` 双连接样本（各 1 条）、两条 `demo` 助手样本、已知与 `NULL`/unknown 混合主状态，其余助手/表/资产为 unknown | 104,978 条；`ts` 范围 `2026-12-19T02:17:14.568Z`–`2026-12-25T08:17:14.568Z` |

所有写入/故障注入均在可丢弃隔离栈内通过容器内 Node 脚本完成；未修改产品代码。`inbox/uat-req0289-v061/out/` 保存了脱敏检查日志与原始响应摘要（gitignored）。

## Day-0 冒烟（第一梯队）

| 项 | 实测 | 判定 |
|---|---|---|
| 非法游标 | `usage?cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID` | PASS |
| 空游标 | `usage?...&cursor=` → 400 `RECONCILIATION_CURSOR_INVALID` | PASS |
| 未登录 | 无 Cookie 请求 → 401 `AUTH_REQUIRED`；owner 合法读取 200 | PASS |
| 投影滞后（usage） | 正式 409 `RECONCILIATION_PROJECTION_NOT_COVERED`，61,317 ms，`missing=[projection_lag]`、`next.action=wait_projection`；诊断 200 `diagnostic_incomplete`（`course=diagnostic`），67,226 ms | PASS |
| 整列缺 `ledger_seq`（usage） | 正式 409 `RECONCILIATION_LEDGER_SEQ_UNAVAILABLE`，`missing=[ledger_seq_unavailable]`、`next=contact_governance`；诊断 200 `diagnostic_incomplete`，缺 `ledger_seq_unavailable` + base_facts=1 + aggregates=1 | PASS |
| 单行 `ledger_seq=NULL`（usage） | 正式 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，缺 `base_facts=1`、`aggregates=1`；诊断 200 `diagnostic_incomplete` 同缺项 | PASS |
| 小集 105 条双链（首/末页） | `usage` 与 `closure_v1` 各 50/50/5；`partial_page`/`partial_page`/`complete`；`pagination_more=[55,55,null]`；同 S=68、同快照 `22bc3554f2d9…`；SQL 预言 105/105 逐键一致；closure 5 文件摘要/行数通过；非 unknown 桶合计 365，detail 含全八桶 | PASS |
| 168h 104,978 首屏 | **FAIL**：4 次尝试最终 HTTP 503，`RECONCILIATION_RESOURCE_LIMIT`，`对账工作量超限：read_transaction_budget_exceeded`（记录单次 23,098 ms；此前 3 次 33,427 / 26,103 / 26,799 ms） | **FAIL** |
| 合法纯 MCP 主路径对照 | `initialize` HTTP 200 / 2,870 ms；`tools/list` HTTP 200 / 1,953 ms（10 个工具）；只读 `data_catalog_list`（`demo-mysql`）HTTP 200 / 4,587 ms，无 JSON-RPC error | PASS |

## SC-01a · 完整性解释与三类 409（三端点 × 两模式）

矩阵覆盖：`usage`、`inquiries/:turnId`、`export`（旧五类 CSV）与 `export?pack=closure_v1`，均跑 `complete` 与 `diagnostic` 两模式；每格核对 HTTP、`error.code`、`error.detail.completenessExplanation`、`covers` 8 键、`covers.course`、`missing[].code/count/nextAction`、`next.action` 与 closure `manifest.complete/status`。

| 注入条件 | 正式（complete）实测 | 诊断（diagnostic）实测 | 行数 |
|---|---|---|---:|
| 正常 anchor 基线 | 4 变体均 200，`completenessExplanation.status=complete`、`covers.course=complete`、`asOfProof.ok=true`；closure `manifest.complete=true` | 4 变体均 200；`covers.course=diagnostic`、`completenessExplanation.status=complete`；closure `manifest.complete=false`、`manifest.status=diagnostic_incomplete`（符合诊断包不可签正式） | 8/8 PASS |
| 投影未追平（暂停 scheduler + 投影游标写故障） | 4 变体均 409 `RECONCILIATION_PROJECTION_NOT_COVERED`，`fail_closed`，`missing=[projection_lag]`，`next=wait_projection`；等待约 60s 硬预算（usage 61.3s，其余 61–75s） | 4 变体均 200 `diagnostic_incomplete`，`missing=[projection_lag]`，`next=wait_projection`；closure `manifest.complete=false`、`status=diagnostic_incomplete` | 8/8 PASS（usage 2 行在 Day-0 同一故障周期采集，其余 6 行在 SC-01a 采集） |
| 整列缺 `ledger_seq`（列改名，非单行 NULL） | 4 变体均 409 `RECONCILIATION_LEDGER_SEQ_UNAVAILABLE`，`fail_closed`，`missing=[ledger_seq_unavailable]`，`next=contact_governance` | 4 变体均 200 `diagnostic_incomplete`，缺 `ledger_seq_unavailable` + `base_facts=1` + `aggregates=1`；closure `manifest.complete=false` | 8/8 PASS |
| 单行 `ledger_seq=NULL`（事实缺证） | 4 变体均 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，`fail_closed`，缺 `base_facts=1`、`aggregates=1`，`next=use_diagnostic` | 4 变体均 200 `diagnostic_incomplete`，缺 `base_facts=1`、`aggregates=1`；closure `manifest.complete=false` | 8/8 PASS |
| 修订缺证（`association_revisions.ledger_seq=NULL`） | 4 变体均 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，缺 `revisions=1`、`aggregates=1`，`next=use_diagnostic` | 4 变体均 200 `diagnostic_incomplete`，同缺项；closure `manifest.complete=false` | 8/8 PASS |
| 关联/来源缺证（`access_log_sources.ledger_seq=NULL`） | 4 变体均 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，缺 `relations=1`、`aggregates=1`，`next=use_diagnostic` | 4 变体均 200 `diagnostic_incomplete`，同缺项；closure `manifest.complete=false` | 8/8 PASS |
| 故障后恢复与摘要 | 8 组合法请求恢复 200；合成事实表/来源/修订/改写日志摘要与注入前完全一致；触发器清除 0/0；`ledger_seq` 列恢复 | — | PASS |

`covers.course` 在所有 409/200 行均等于请求模式（`complete`/`diagnostic`）；`covers` 8 键（`course/watermarkSeq/snapshotId/metricUnit/timeRange/filter/returned/totalMatched`）齐全。未把整列缺失与单行缺值混用。

## SC-02a–d · 小集双链、状态端口、turnId 与删行

| 用例 | 实测 |
|---|---|
| SC-02a 同 S 双链（105 条） | `usage` 首屏签发 `closureCursor`；`usage` 与 `closure_v1` 首屏同 S=151、同快照 `ba1c9769e30e…`、同时间窗；两链均 50/50/5，前两页 `partial_page` 且 `pagination_more.count=55`，末页 5 条 `complete=true` 无 `pagination_more`；全过程 S/快照/规则/时间窗不变 |
| SC-02a 页间写入隔离 | 首屏后插入 2 条（ids `210182`/`210183`，均 > B=210181；`ledger_seq` 分别 S1+1=152 与 S1=151）；旧链 3 页仍 105 条，SQL 预言 105/105 逐键无差；新开首屏 107 条（limit=500 单页 complete=true），SQL 预言 107/107 匹配，两条新调用均可见 |
| SC-02a CSV | 每页 5 文件（`closure-summary.csv` + 4 维度明细）；逐文件核对 `sha256`、`rowCount` 与 `manifest.files`；第 1 页摘要 CSV 13 数据行，明细行数 50/50/50/51；公式前缀已转义为 `'=SUM(A1)`（无裸 `=SUM(A1)` 单元格） |
| P0-1 状态端口（摘要） | 四维汇总与独立 SQL 预言完全一致；八桶闭合（每组 buckets 之和 = group.callCount）；全部 8 桶被观测到：`succeeded/failed/denied/budget_stopped/cancelled/timeout/indeterminate/unknown`；非 unknown 桶合计 365（每页相同）；资产多值成员合计 106 而非 105；表分组 `["alpha","sales","orders"]`/`["beta","sales","orders"]` 分离；unknown 带 `not_collected` |
| P0-1 状态端口（明细） | 三页明细每行 `primaryStatus` 与独立 SQL 逐 unitId 一致；unknown 行均带 `primaryStatusNullReason=not_collected`；不存在“全 unknown”退化 |
| SC-02b P0-2 `turnId` 筛选与回放 | 就地改写行 id `105105`（`uat-v061-small-010`）当前 DB `lucy_turn_id=uat-v061-turn-a`，改写日志 `before_turn_id=turn-b`（`ledger_seq=999999 >= S`）；`usage?turnId=turn-a` 返回 10 条（不含该行），`turnId=turn-b` 返回 10 条（含该行）；closure_v1 两查询各 10 条、明细 `turnId` 全匹配、summary 与 SQL 预言一致、CSV 校验通过 |
| SC-02a/b 删除旧链成员 | 删除旧链成员 id `105124`（`uat-v061-small-029`）后：正式 `usage`/`closure_v1` 下一页均 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`，`completenessExplanation.status=fail_closed`，缺 `as_of_proof_missing_base_facts`；诊断模式均 200 `diagnostic_incomplete`，`calls.nextCursor/page.nextCursor=null`、closure `manifest.complete=false/status=diagnostic_incomplete`，不续发 |

## SC-03a–d · 安全、权限、游标与审计边界

| 项 | 实测 |
|---|---|
| 角色合法性 | `owner`：4 变体 × 2 模式 = 8/8 HTTP 200；`operator`：8/8 HTTP 200，`role=operator`，八行分别覆盖 `usage`/`inquiries`/`export` 旧包/`closure_v1` 的两模式 |
| 未登录 / 失效 | 未登录三入口 8/8 → 401；登出后旧 Cookie → 401 `AUTH_REQUIRED`；停用 `uat-op-disable` 后旧会话 → 401，重新登录 → 401（禁用）；篡改 Cookie → 401；删除账号/改角色等不在现有模型内，未额外构造；纯权限 403 按 2026-12-24 委托人裁定记 **N/A** |
| 游标错配矩阵 | 15/15 → 400 `RECONCILIATION_CURSOR_INVALID`（空、损坏、旧版格式、篡改、usage↔closure、usage↔legacy export、closure_start 误用、模式错配、筛选（until/user）错配、窗口 `hours` 错配、operator 使用 owner 游标）；非法 `pack=other` → 400 `RECONCILIATION_PACK_UNSUPPORTED` |
| 重启换代 | 重置 supervisor 预算状态后 `docker compose restart lucy`；恢复 200；重启前捕获的 `usage`/`closure_v1` 旧游标 → 400 `RECONCILIATION_CURSOR_INVALID`；同一管理员新首屏 → 200、`totalMatched=106` |
| meta-audit 写失败 | 在 `security_events` 上注入 `BEFORE INSERT` 拒绝触发器后：4 变体 × 2 模式均 503 `RECONCILIATION_READ_REFUSED`（8/8，无 data）；坏游标也先被审计拒绝为 503；未登录仍先 401。故障期间合成事实/配置摘要不变、`projection_cursor` 保持 254、`security_events` 计数保持 254、完整性日志计数不变（无读任务/无投影写副作用）；移除触发器后 4/4 恢复 200，事实与配置摘要仍一致、触发器残留 0 |

## SC-04 · 168h 104,978 条抽样对账与 2C/4Gi 门

**SC-04 失败（阻断项）。** 独立 SQL 预言预计算成功：匹配 `104,978` 条、键数 `104,978`、时间范围覆盖上述 `ts` 边界、四维汇总共 9 组（业务方 1 组、助手 2 组、表 3 组、资产 3 组，供后续逐页比对）。但首个 `usage?user=uat-big&hours=168&limit=50` 在 4 次尝试中每次都返回：

- HTTP 503 · `RECONCILIATION_RESOURCE_LIMIT` · `对账工作量超限：read_transaction_budget_exceeded`（4 次单次耗时约 33.4s / 26.1s / 26.8s / 23.1s；含重试总耗时 114,701 ms）。
- 随后的 `export?pack=closure_v1` 首屏同样 4 次 503、总耗时 107,463 ms。
- 未取得任何大集 `usage`/`closure_v1` 页，因此 **未完成** 50 + 5×500 页的键集、四维汇总、CSV sha256/行数或独立 SQL 对照；不据首屏或小集推断通过。

其他同窗口观测（均如实记录）：

| 项 | 实测 | 判定 |
|---|---|---|
| 进程替换 | 测量窗口内容器 PID `1045531` 前后一致；`RestartCount 0→0`；`webui-exit 2→2`、`webui-replace 3→3`；`OOMKilled=false`；`/api/version` 仍为候选 SHA | PASS（窗口内零替换） |
| 内存门 | cgroup `memory.max=4294967296`；`memory.current` 峰值 `497,655,808 B`（474.6 MiB），低于 `0.75M=3,221,225,472 B`（3072 MiB），余量 2597.4 MiB；采样 127 次；结束回落至约 355 MB；`memory.events` 无 oom/oom_kill 增长（容器 `OOMKilled=false`） | PASS |
| 独立 `/api/livez` 探针 | 416 次：385 次 HTTP 200，31 次失败（超时/连接异常），p50 177.2 ms、p95 1002.1 ms、max 1046.1 ms | **FAIL**（31/416 失败，呈宿主级卡顿） |
| 请求失败 | 首个 `usage` 与大集 `closure_v1` 首屏均失败（上述 503） | **FAIL** |

环境测量证据（用于解释上述失败，非为候选免责）：同一时段宿主 Node 100M 简单循环约 430 ms（user 390 ms），容器内约 6,526 ms（user 4,028 ms）；Python 20M 循环宿主约 788 ms、容器内 8,977 ms；容器内完整 `server/index.ts` tsx import 33,491 ms wall / 37,502 ms CPU，而宿主同导入 1,060 ms real / 840 ms user。宿主 load average 约 12–14，同机另有并行会话持续占用 OrbStack VM；容器内 `ktx admin runtime status` 单次约 14.2s（15s 探测上限边缘）。这些直接导致 15s worker `read_transaction_budget_exceeded` 与 supervisor 55s `startup_deadline` 等超时。

## SC-05a 与核心运行时故障

| 项 | 实测 |
|---|---|
| 旧五类 CSV 兼容 | anchor 正常导出 5 文件行数（`inquiry-summary=1`、`complete-table-list=1`、`calls-attempts=1`、`token-reconciliation=3`、`difference-sets=5`）；小集窗口导出行数（2/2/20/5/9）；逐文件 `sha256`、行数与 `manifest` 一致，`manifest.completeness.complete=true` |
| 三端点字段兼容 | `usage` 8 键、`inquiries` 6 键、legacy export 7 键、closure 8 键均存在且无缺失（`missingKeys` 全空）；closure 5 文件校验通过 |
| 日志脱敏扫描 | 最终容器日志 699 行 / 119,829 B：原始游标模式匹配 0、已知 Cookie/密码/引导令牌/演示 Token 命中 0、`Bearer ...` 0、Cookie/Authorization 头 0。预扫描（清场前）559 行同为零命中 |
| 并发超容 429 | 6 个同身份并发小请求：1×200 + 5×429 `WORKLOAD_CAPACITY_BUSY`，全部 429 均带 `Retry-After: 1`、无 data；总耗时 11,014 ms；随后合法请求 200（5,040 ms） |
| 客户端断连取消 | 第 1 轮：250ms 客户端 abort（`AbortError`），300ms 后合法请求 200（4,066 ms）；第 2 轮：250ms abort，随后合法请求 **429 `WORKLOAD_CAPACITY_BUSY`（6,845 ms）**，未在等待窗口恢复 200；`/api/livez` 200。**FAIL**（另见排空日志 `inFlight=3` 残留，疑与请求在 handler 挂 abort 监听前断连及连接断连不 retire drain ticket 有关；未修改运行代码） |
| 进程排空 503 | 写 `lucy-process-drain.request` 触发排空；在途 `usage` 请求返回 503 `SERVICE_DRAINING`（2,315 ms）；新请求 503 `SERVICE_DRAINING`（456 ms；期间另一次未入闸请求 429）；未出现 HTTP 499，也未外露 `HEAVY_WORK_ABORTED`；日志有 `[process-drain] draining/settled` |
| 合法纯 MCP 主路径 | 见 Day-0：`initialize`/`tools/list`/只读 `data_catalog_list` 均 200，未因对账功能改动被破坏 |

## 未覆盖 / 已剥离项（按 v0.6.1 路线 A 与本次约束）

- **已剥离出功能合同 S5 出口**：S 档 `2C/2Gi` 分离控制面 576/640 树门与 5+5 min 校准；跨进程多写者并发撤权与 64 KiB 块级 SQLite 复核；F09 全仓后台辅助进程统一内存预留表与 422 页 90 分钟全链串行压测（归平台容量治理 / 发布取证第二梯队）。
- **本次未执行或未完成**：SC-04 全量 211 页逐页对照与首/中/末页抽样（因首屏即被 15s 读事务预算拒绝，未达终点）；Day-0/SC-01a 中“投影滞后 + 缺列 + 证明缺失”叠加组合未单独构造；SC-03 的删除账号/改角色/引导未完成/安全库不可用/开放模式等扩展矩阵未执行；Worker 异常退出回收注入未单独构造（仅通过 429/排空/断连/重启覆盖核心路径）；WebUI 浏览器验证按套件范围豁免（仅管理 API/CSV）；未执行发版门禁与自动化全量夹具（本次为实跑 UAT）。
- **环境性重试披露**：UAT 驱动器仅对宿主争用导致的临时错误做了有界重试（`AUTH_STATE_UNAVAILABLE` 503、worker 停工确认/隔离 503、socket reset）；语义性 4xx/409、429、`RECONCILIATION_READ_REFUSED`、`SERVICE_DRAINING` 从不重试。共记录瞬时重试 93 次（其中 `/api/version`+`/api/health` 的启动/重启期 socket reset 78 次；`RECONCILIATION_RESOURCE_LIMIT` 8 次，最终大集仍失败；`AUTH_STATE_UNAVAILABLE` 6 次；TimeoutError 1 次）。这些重试未改变任何最终断言语义，且已保留原始 5xx/重试记录。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `docker compose ... ps -a`：本 project 无任何容器（运行中或 Exited 均无）；`docker ps -a --filter name=lucy-req0289-uat-v061`：无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留用于复核。
- `docker compose ls -a` 仅见本机其他会话项目，未见 `lucy-req0289-uat-v061` 残留运行容器。
- 注：清场时发现上次排空测试遗留的 `lucy-process-drain.request` 会导致新进程继续排空；已在清场前移除该运行时请求文件，并最终 `down` 确认无容器残留。

**总判定：FAIL。** 通过面覆盖 SC-01a、SC-02a–d、SC-03a–d、SC-05a 兼容/脱敏/429/排空与纯 MCP 对照；阻断项为 SC-04 大集全链（以及 Day-0 大集首屏、SC-05a 客户端断连恢复、SC-04 `/api/livez` 探针与 R0 `health.ktxRuntime.ready`）。原始检查汇总与脱敏日志位于 `inbox/uat-req0289-v061/out/`（gitignored）。
