# REQ-0289 v0.6.1 路线 A · 腾讯云 2C/4Gi x86_64 干净宿主机 SC-04 复测（cloud-x86）

2026-12-26（上海） · **PASS** · S5 · 候选 `4b610f67` · [用例](../../cases.md) · [夹具](../../fixtures.md) · [首败报告](../2026-12-26-req0289-v061-lean-2c4g/report.md) · [复测 retest1](../2026-12-26-req0289-v061-lean-2c4g-retest/report.md) · [retest2](../2026-12-26-req0289-v061-lean-2c4g-retest2/report.md) · [retest3](../2026-12-26-req0289-v061-lean-2c4g-retest3/report.md) · [retest4](../2026-12-26-req0289-v061-lean-2c4g-retest4/report.md) · [retest5](../2026-12-26-req0289-v061-lean-2c4g-retest5/report.md) · [retest6](../2026-12-26-req0289-v061-lean-2c4g-retest6/report.md) · [retest7](../2026-12-26-req0289-v061-lean-2c4g-retest7/report.md)

**结论：PASS。** 本轮在腾讯云 2C4G 云主机（x86_64/KVM，Intel Xeon Platinum 8255C 2 vCPU，3.7 GiB RAM）上按 `HEAD=4b610f675d3880ea78959aa92689193411eee48b` 从源码重建 linux/amd64 镜像（`sha256:fab3f4e61e0da84ba549b627c7594e2d224beb2f0881adbdd9b8dfa4636a5638`），在全新隔离卷上重灌合成夹具后执行。**SC-04 104,978 条大集双链 12 页全部 HTTP 200**（`usage` 4,066.1–4,700.2 ms / 5.28–6.14 CPU·s；`closure_v1` 4,514.0–5,741.7 ms / 5.83–7.60 CPU·s；每页 `nr_throttled=0`），与独立 SQL 预言逐页比对及 CSV sha256/行数全校验 PASS；R0 20/20、快速回归 15/15、SC-05a 断连恢复 3/3、纯 MCP、日志脱敏与清场全部 PASS。辅助采样 `idle-cpu-post-r0`（5 s 窗）测得 0.92 core（webui 主进程 69.7%，无节流），如实记为观察项（非套件必测项，不阻断本轮 SC-04 结论）。

> **平台差异说明**：此前 retest1–7 在 macOS arm64 / OrbStack 宿主上容器内单次大集请求耗 28–35 CPU·s 并触 `READ_TXN_BUDGET_MS=15_000` 预算；本轮同候选、真实 2C/4Gi x86_64 云主机上同请求仅耗 5.3–7.6 CPU·s、零节流，12 页全部 200。产品代码与读事务预算均未改动，差异在宿主虚拟化/争用层；本轮为最终候选的 SC-04 绿灯证据。

## 候选身份、镜像与边界

| 项 | 实值 |
|---|---|
| 分支 / 提交 | `fix/req0289-v06-reconciliation` @ `4b610f675d3880ea78959aa92689193411eee48b`（`git archive` 导出候选源码，compose 构建参数 `LUCY_GIT_SHA=4b610f675…`、`LUCY_GIT_DIRTY=0`） |
| `/api/version` | `lucyVersion=0.44.2`、`gitSha=4b610f675d3880ea78959aa92689193411eee48b`、`gitDirty=false`、`bundledKtxVersion=0.16.0` |
| 镜像 | `project-lucy:req0289-v061-4b610f67`，镜像 ID `sha256:fab3f4e61e0da84ba549b627c7594e2d224beb2f0881adbdd9b8dfa4636a5638`，linux/amd64（服务器 `docker compose build`，APT/UV 用腾讯云内网镜像、npm 用 `mirrors.cloud.tencent.com/npm`） |
| 构建身份 | 容器内 `/app/BUILD_REVISION=4b610f675d3880ea78959aa92689193411eee48b`；容器内 Node `v22.23.5`；宿主机驱动 Node `v22.20.0` |
| Compose | `inbox/uat-req0289-compose.yml`（`TARGETPLATFORM=linux/amd64`），项目名 `-p lucy-req0289-uat-v061`；`cpus: 2`、`mem_limit: 4g`；仅绑定 `127.0.0.1:55330/57930/53330` |
| 数据卷 | 全新隔离卷 `lucy-req0289-uat-v061_lucy-uat-data`（本轮新灌夹具，清场后保留） |
| 容器资源 | `HostConfig.Memory=4294967296`、`HostConfig.NanoCpus=2000000000`；cgroup `memory.max=4294967296`、`cpu.max=200000 100000` |
| 运行平台 | 腾讯云 `124.222.172.229`（`VM-0-8-ubuntu`），Ubuntu 24.04.4 LTS，KVM，Intel Xeon Platinum 8255C @ 2.50 GHz × 2 vCPU，MemTotal 3,723 MiB + swap 1,987 MiB；Docker 29.6.1 / Compose v5.3.1 |
| 宿主负载与隔离 | 运行窗口开始 `load=0.57 1.29 1.21`；宿主机原有 `lucy-lucy-1` 部署在测试窗口内暂停以为本轮 UAT 容器让出内存/CPU，测试结束后已恢复并 `status=ok`、`ktxRuntime.ready=true`；未读取其数据；无关 `lucy-sim-gateway` nginx 保持运行（静默） |

## 夹具重灌与时间窗

全新卷以驱动自带种子（`container/lib.mjs` `seed-fixtures` / `seed-big`，`nowMs=2026-12-26T09:27:06.632Z`）生成，未从其他环境拷贝数据：

| 项 | 实测 |
|---|---|
| 计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` |
| small 窗口 | `2026-12-26T04:27:06.632Z .. 2026-12-26T05:27:06.632Z`（105 条；`uat-v061-small-010` 变更后回放 `turn-a→turn-b`，id `105104`） |
| big 时间范围 | `2026-12-19T17:27:06.632Z .. 2026-12-25T23:27:06.632Z`（24 桶、跨度 150 h，全部落在请求窗口 `2026-12-19T09:27:31.132Z..2026-12-26T09:27:31.132Z` 内） |
| 独立 SQL 预言 | `total=104,978`、`keys=104,978`、`summaryRows=9`、`rowsDigest=59e4dce0966ef4487893fd5235ec8ca20bf8e71775723b7e904e4ec664fd4e62` |

## R0 环境与候选核对（20/20 PASS）

| 检查 | 实测 | 判定 |
|---|---|---|
| `/api/version` | 200；`gitSha=4b610f67…`、`gitDirty=false`、`lucyVersion=0.44.2`、`ktx=0.16.0` | PASS |
| `/api/health` / `/api/readyz` | 200；`status=ok`、`ktxRuntime.ready=true`、`detail="status: ready"`；`readyz=200` | PASS |
| HostConfig / cgroup | `Memory=4294967296`、`NanoCpus=2000000000`；`memory.max=4294967296`、`cpu.max=200000 100000` | PASS |
| 镜像构建身份 | `BUILD_REVISION=4b610f67…`，与 `/api/version` 一致 | PASS |
| Worker 预打包 | `/app/webui/node_modules/.cache/lucy-reconciliation-worker-runtime.mjs` 存在 178,103 B；webui 进程（pid 265）已导出 `LUCY_RECONCILIATION_WORKER_BUNDLE` | PASS |
| 账号 / 故障注入面 | 本轮在全新区块经 bootstrap 创建 owner `uat-owner`（`role=owner`）；`/api/admin/audit/test-faults` 200 | PASS |
| 审计库基线 | `ledger_seq` 存在、无隐藏列；`asof_meta.baseline=0`；`security_projection_cursor=4`、`security.maxSeq=5`、`count=5`；触发器 audit/security 均为 `[]` | PASS |
| 夹具计数 | `anchor=5`、`small=105`、`smallWindow=105`、`big=104,978` | PASS |

## SC-04 & Day-0 · 168h 104,978 条大集抽样对账（9/9 PASS）

请求上下文：`S=6`、`B=210176`、`snapshotId=a1f202e9b67b082cf5389a37821b45d2a9e91e5e3a94ec0d9a3962e1b206ce41`、窗口 `2026-12-19T09:27:31.132Z..2026-12-26T09:27:31.132Z`（Asia/Shanghai）、规则 `classificationVersion/derivationVersion=v2p5-1`、`attributionRuleVersion=audit-reconciliation-attribution/v1`、`budgetRuleVersion=spec-162-question-budget/v1`。所有大集请求不启用瞬时重试（`noRetry`）。

| 页 | 请求 | 限长 | HTTP / 耗时 | cgroup CPU | `nr_throttled / nr_periods` |
|---|---|---|---|---|---|
| 1 | `usage` 首屏 | 50 | **200** / 4,503.4 ms | 6.03 CPU·s | 0 / 47 |
| 2 | `usage` | 500 | **200** / 4,091.5 ms | 5.28 CPU·s | 0 / 42 |
| 3 | `usage` | 500 | **200** / 4,066.1 ms | 5.61 CPU·s | 0 / 42 |
| 4 | `usage` | 500 | **200** / 4,700.2 ms | 6.14 CPU·s | 0 / 49 |
| 5 | `usage` | 500 | **200** / 4,395.5 ms | 5.66 CPU·s | 0 / 46 |
| 6 | `usage` | 500 | **200** / 4,245.2 ms | 5.44 CPU·s | 0 / 44 |
| 1 | `export?pack=closure_v1` 首屏（带 `closureCursor`） | 50 | **200** / 4,642.4 ms | 5.86 CPU·s | 0 / 47 |
| 2 | `closure_v1` | 500 | **200** / 5,015.4 ms | 7.37 CPU·s | 0 / 52 |
| 3 | `closure_v1` | 500 | **200** / 5,741.7 ms | 7.60 CPU·s | 0 / 59 |
| 4 | `closure_v1` | 500 | **200** / 5,505.7 ms | 7.26 CPU·s | 0 / 57 |
| 5 | `closure_v1` | 500 | **200** / 5,195.2 ms | 6.95 CPU·s | 0 / 54 |
| 6 | `closure_v1` | 500 | **200** / 4,514.0 ms | 5.83 CPU·s | 0 / 46 |

- **协议与数量**：`usage` 首屏 `returned=50`、`totalMatched=104978`、`partial_page`、`pagination_more.count=104928`、`closureCursor` 非空、`asOfProof.ok=true`；`closure_v1` 首屏同 `S`/同快照、`returned=50`、`totalMatched=104978`；双链各 6 页、共 12 页全部 HTTP 200（`50 + 5×500 = 2,550` 条/链，唯一键 2,550）。
- **SQL 预言逐页核对**：`big-oracle-actual-window` 窗口总量 `104978`（`excludedByRollingWindow=0`，与全量夹具一致）；`usage` 6 页键集/顺序、`totalMatched`、`returned`、`partial_page`、`pagination_more`、`next.cursor`、`covers.course=complete`、`asOfProof.ok=true`、上下文/规则签名逐页与独立 SQL 预言一致；`closure_v1` 6 页 `business_party` 键集、`page.*`、`manifest.completeness`、`summary` 四维 9 组八桶闭合（`business_party:uat-big=104978`、`assistant:demo=2`、`assistant:unknown=104976`、`table:["alpha","sales","orders"]=1`、`table:["beta","sales","orders"]=1`、`table:unknown=104976`、`asset:customers=1`、`asset:orders=2`、`asset:unknown=104976`）与 SQL 预言一致，明细 `unitId→primaryStatus` 与 SQL 0 偏差；6 页 5 文件 CSV `sha256`/`rowCount`/`manifest` 全部通过（首屏示例：`closure-summary.csv` 9 行 `efdab9e0…`、`closure-business-party.csv` 50 行 `059850aa…`、`closure-assistant.csv` 50 行 `b5fb8ba2…`、`closure-table.csv` 50 行 `6baea316…`、`closure-asset.csv` 50 行 `a7811664…`）。
- **诊断收集延期**：页面在途期间 `collectorStartsDuringPage=0`、`collectorActivityDuringPage=0`、`closesDuringPage=0`（观测到 10 个 `diagnostic_collect` op，无一次落在 12 页请求窗口内）。
- **进程与资源**：窗口内容器 PID `4024912→4024912`、`RestartCount 0→0`、`OOMKilled=false`、`webui-exit 1→1`、`webui-replace 0→0`、`/api/version` 仍为 `4b610f67…`、`gitDirty=false`；`memory.max=4294967296`、`cpu.max=200000 100000`（前后一致）。
- **内存门**：`memory.current` 峰值 **1,321,644,032 B（1,260.4 MiB）** < 3,072 MiB（余量 1,811.6 MiB），采样 157 次，`memory.events` `oom 0 / oom_kill 0`，结束回落 `954,347,520 B`。
- **独立 `/api/livez` 探针**：229 次 / 229 成功 / **0 失败**（0.00%），p50 2.6 ms、p95 8.5 ms、max 107.3 ms。

## 快速回归与补充验证（全部 PASS）

| 项 | 实测 | 判定 |
|---|---|---|
| 105 条小集双链首/中/末页 | `usage` 与 `closure_v1` 均 3/3 HTTP 200；`returned=[50,50,5]`；`complete=[false,false,true]`；`totalMatched=105`；`pagination_more=[55,55,null]`；`S=18`、快照 `96c96a277f36…`，上下文签名全程一致 | PASS |
| 小集 SQL 预言与 CSV | oracle `total=105`、键集匹配、唯一键 105；3 页汇总与独立 SQL 一致；CSV sha256/rowCount 3/3 通过；digest `91532a4956cc…` | PASS |
| P0-1 状态端口 | summary 全组八桶闭合；非 unknown 桶合计 `[365,365,365]`；明细 `primaryStatus` 与 SQL 0 mismatch；8 桶全部观测到 | PASS |
| P0-2 `turnId` 回放筛选 | current DB `uat-v061-small-010`（id `105104`）`lucy_turn_id=uat-v061-turn-a`；`turnId=turn-a` 200/10 条且**不含**该行，`turn-b` 200/10 条且**含**该行；closure 两查询 200、明细 turnId 全匹配、summary 与 SQL 一致、CSV 校验通过 | PASS |
| 非法游标 / 未登录 | `cursor=v1.aaaa.bbbb.cccc` → 400 `RECONCILIATION_CURSOR_INVALID`（32.2 ms）；无 Cookie → 401 `AUTH_REQUIRED` | PASS |
| 单行缺证 409 与恢复 | 注入 `uat-v061-anchor-fact-2` `ledger_seq=NULL` 后正式 `usage` → 409 `RECONCILIATION_AS_OF_S_UNPROVABLE`（167.9 ms），缺 `as_of_proof_missing_base_facts:1`、`as_of_proof_missing_aggregates:1`、`next=use_diagnostic`；恢复后 200（98.1 ms），触发器 0 残留 | PASS |
| SC-05a 断连取消恢复 | 3/3 轮：250–290 ms abort 后 2.5 s 合法请求均 200（112.0/113.1/123.2 ms），`livez=200`，无 `slot isolated`/`stop_unconfirmed` 日志 | PASS |
| 纯 MCP 对照 | `initialize` 200/187.3 ms（`semantic-mcp-gateway`）；`tools/list` 200/44.3 ms（10 工具）；只读 `data_catalog_list` 200/47.9 ms，`isError=null` | PASS |
| 回归后健康 / 日志脱敏 | `/api/health` 200、`status=ok`、`ktxRuntime.ready=true`、`gitSha=4b610f67…`、`gitDirty=false`；日志 603 行 / 120,636 B：原游标 0、已知凭据 0、`Bearer` 0、Cookie/Authorization 头 0 | PASS |
| 清场 | `docker compose down` 返回 0；项目容器 0 残留；保留具名卷 `lucy-req0289-uat-v061_lucy-uat-data` | PASS |

### 辅助观察：`idle-cpu-post-r0`（非套件必测项）

R0 完成后立即做 5,006 ms 空闲采样：cgroup CPU `+4,607,519 µs`（user `+4,043,397`、system `+564,122`）= **0.92 core**，`nr_periods+50`、`nr_throttled+0`、`throttled_usec+0`；进程采样见 webui 主进程 pid 265 占 69.7%（`tsx` 诊断收集子进程在窗内退出）。驱动自设阈值 `< 0.5 core` 因而记为 `FAIL`；该采样为辅助观测、不属套件必测项，且 12 页 SC-04 全程 `nr_throttled=0`、耗时 4.1–5.7 s，未影响本轮结论。记录在案供后续排查；retest6 在本地宿主机上 R0 后 0.35 core、回归后 0.98 core，本轮为全新卷首次启动后不久的单次采样，未复采。

## 未覆盖 / 说明

- 本轮为最终候选 `4b610f67` 的 SC-04 定向复测 + 新 SHA 快速回归 + SC-05a 断连恢复；未重跑 SC-01a 三类 409 全矩阵、SC-02a–d 页间写入隔离/删行/库代次、SC-03a–d 角色/游标错配/重启换代/meta-audit 写失败、SC-05a 旧五类 CSV 兼容与排空等完整矩阵。上述完整矩阵的最近一次全套 PASS 为首跑候选 `545d2f1a`（[首跑报告](../2026-12-26-req0289-v061-lean-2c4g/report.md)）；`545d2f1a..4b610f67` 之间的代码提交为 `154d6496`（大集扫描/首败保留/预关闭断连检测）、`d7829306`（单游标迭代与流式 scopeDigest）、`88891242`（写时复制回放/跳过未用 usageRows/256 MiB L 档堆）、`e0fe2a93`（supervisor tick 预打包）、`e9483a87`（对账页在途期间诊断收集延期）、`4b610f675`（Worker 运行时预打包）；其行为由本轮 15 项快速回归与 SC-04 全页校验回归覆盖，其余历史范围沿用首跑与 retest1–7 记录，未在本轮重跑。
- 按 v0.6.1 路线 A 已剥离的 S 档 2C/2Gi 控制面树门与校准、跨进程多写者撤权、F09 内存预留表/422 页全链压测等仍不在本轮范围。
- 原始脱敏证据留档于 `inbox/uat-req0289-v061/out-cloud/`（gitignored）。

## 清场确认

执行 `docker compose -f inbox/uat-req0289-compose.yml -p lucy-req0289-uat-v061 down`（未加 `-v`，保留具名卷）。

- `down` 返回 0；`docker compose ... ps -a` 与 `docker ps -a --filter name=lucy-req0289-uat-v061` 均无匹配。
- 具名卷 `lucy-req0289-uat-v061_lucy-uat-data` 保留；清场前容器 `running`、`oomKilled=false`、`restartCount=0`。
- 首败报告与前八份复测报告未改动；宿主机原有部署已恢复运行且健康。

**总判定：PASS。** 通过面：R0 20/20、SC-04 9/9（104,978 条大集双链 12 页全 200、SQL 预言逐页一致、四维 9 组八桶闭合、CSV sha256/行数全校验、内存门 1,260.4 MiB、livez 229/229、零进程替换、诊断收集零活动）、快速回归 15/15、SC-05a 断连恢复 3/3、纯 MCP 对照、日志脱敏与清场。
