# 503／504 历史故障与高水位可复用压力测试基准 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 503／504 历史故障与高水位可复用压力测试基准 Spec |
| 文档类型 / 版本 | Spec（压测基准与回归验收合同）／**v1.1** |
| 日期 / 目标版本 | 2026-12-06／`v0.40.0`（已纳入 0.40 核心分母·波次 2·规模闸，并长期跨版本复用） |
| 功能编号 / 优先级 | **REQ-0202**／**P0**（0.40 核心·波次 2·规模闸） |
| 台账号 | 无。挂常青需求池 `REQ-0202` |
| 阶段 | **S3** |
| 状态 | **S3｜套件实施已启动（2026-12-07 委托人授权隔离环境与夹具预检，Gate A 达标且批 2A 干净候选就绪后以同镜像运行 Tier 1–2）**。2026-12-13 12:00 起与 REQ-0143 同栈串行执行：`HWS-R0`／`AWL-R0` 基线 PASS；`HWS-01` 在宽角色预览／保存窗触发控制面 RSS 树峰值 913 MiB，`rss-replace`（generation 15→16）、11 次 admission pause、46 次 429、64 次 503，保存未落盘，Tier 1 **FAIL**；`HWS-02`／`HWS-03` 与 Tier 2／Tier 3 **NOT RUN**。同窗纯 MCP 398/398 正常。**2026-12-13 委托人明示「豁免豁免」后诊断重跑**：放宽 `pause=928 MiB`／`replace=1024 MiB`，`HWS-01` 预览 200、PATCH 200、保存落盘含 `t_03200`、18/18 并发展示读 200、MCP 26/26、已还原，记 **PASS WITH WAIVER／DIAGNOSTIC＋FINDING**（保存后哨兵 `event_loop_max=1270.874ms > 1000ms`）；`HWS-02` 三路重叠写 **BLOCKED**（仅一个行级策略角色）；`HWS-03`、Tier 2／3、AWL 写矩阵 **NOT RUN**。**修复轮**：`computeCompleteImpact` 异步切片、`compileScopedRowGrant` 每 32 source／256 predicate 让出，42/42 测试与 `tsc` 通过；preview `max=461ms`、30s 哨兵 PASS，但保存后哨兵仍 `event_loop_max=1348ms`。[豁免跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-waiver-diagnostic.md)。**干净候选 s5-clean（Docker 重建 #3）**：`HWS-01` 功能 PASS（预览／PATCH 200、保存含 `t_03200`、16/16 并发展示读 200、MCP 20/20、已还原）；伴随哨兵 1 次单点 `event_loop_max=1055.916ms > 1000ms` FINDING，15s 沉降后 PASS（224.788ms／p99 30.048ms）。[干净候选跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-s5-clean.md)。**HWS-02** 三路重叠写 **PASS**（REQ-0260 角色级 confirmation digest 修复后）：2 笔均 200、第 3 笔 409 `ACCESS_WRITE_BUSY`、重试 200、`OOMKilled=false`、`ktx-daemon` 零重启（[跑次](../qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-14-codex-hws02-overlap-pass.md)）。**HWS-03** 行级策略 Tab 69ms 可见、5s 内模板／预览 POST=0、单表搜索 200／677ms、零 504；admission-pause 503 FINDING；长 SSE NOT RUN；记 **PASS WITH FINDING**。Docker 重建 3/3 用尽。≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 允许维护本 Spec 与配对 UAT 套件文档及 `runs/` 跑次归档；**禁止修改产品运行代码与导航 IA**；发现产品缺陷时停跑登记并另行申请对应 REQ 修复授权 |
| 需求来源 | [REQ-0202](../backlog/entries/REQ-0202-high-watermark-503-504-stress-suite.md)；错题本 [README](../lessons/README.md) 历史 503／504 故障族；[规模基线](../qa/uat/scale-baseline.md) |
| 实施主体 | 仅测试台套件 `docs/qa/uat/suites/high-watermark-503-504-stress/*` 与台账勾连；复用既有 `scripts/uat/stability-sentinel.mjs`、`ensure-scale-baseline.mjs`、`check-uat-scale-baseline.mjs` 与 `upgrade-demo-split.sh` |
| 配对计划 | [`docs/plans/lucy-20261206-high-watermark-503-504-stress-suite-plan.md`](../plans/lucy-20261206-high-watermark-503-504-stress-suite-plan.md) |
| 测试台 | [`UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`](../qa/uat/suites/high-watermark-503-504-stress/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.1 | 2026-12-09：按[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §7.2 F-06 登记固定用例 `SC-08`（`GOV3-05`），并写明 `GOV3-03` 与 `GOV3-05` 跑次全程伴随硬哨兵；不改阶段与状态行，不含运行代码开发授权 |
| v1.0 | 2026-12-07：委托人明示终稿确权，由 `v0.1-draft` 升格为 `v1.0`（`S2`），并纳入 `v0.40.0` 核心分母（波次 2·规模闸，升标 `P0`）；本条为压测基准与 UAT 套件合同，不含运行代码开发授权。 |
| v0.1-draft | 2026-12-06：依委托人授权，将 503／504 高水位复测最短必跑清单升级为正式 Spec 与可复用 UAT 套件（`HWS-R0`、`HWS-01`–`HWS-07`），建立 `Gate 0 → Tier 1 → Tier 2 → Tier 3` 分层压力合同与 `runs/` 纵向对比口径。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：将历史上反复出现的四类 `503`／`504` 故障签名（事件循环阻塞致探针超时、大目录写窗阻塞读与零等待拒绝、多 Agent 绑定宽角色重编译拖死数据面／OOM、宽角色行级策略页与长 SSE 超时 `504`）及高水位冗余摸高（`target-3m`、`200→500` 活跃 Agent 并发、`target-10k` 万表冷启与批量写），收敛为一套**每次更新后可重复执行、有 `runs/` 留档、受 `lint:uat-verdict` 强门禁校验**的正式压测合同。
- 本条出口：`SC-01`–`SC-07`（映射套件 `HWS-R0`、`HWS-01`–`HWS-07`）在本机隔离 Docker 上完成分层执行并在 `runs/` 留存可复查证据。v1.1 新增的 `SC-08`（固定用例 `GOV3-05`）在 REQ-0172 W2 与 REQ-0171 W3 交付后判定，此前记 `NOT RUN`，不阻断 `SC-01`–`SC-07`。
- 不在本条出口：产品运行代码修复；替代 `REQ-0171`／`0172`／`0173`／`0143`／`0162`／`0186`／`0189` 各自完整套件收口；客户 K8s／amd64 出包与客户现场压测；导航 IA 变更；宣称可上线。
- 上线关系：本条收口不表示可上线；单次 `PASS` 仅证明该候选镜像在约定高水位下通过本次 503／504 压力回归。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语、菜单或页面文案。`HWS`（High-Watermark 503/504 Stress）、`Tier 1/2/3`、`target-3m`、`target-10k`、`C20/C35/C50` 均为内部测试编排与水位标识。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条为压测基准与 UAT 套件规范，不修改任何 WebUI、Proxy、控制面或 KTX 运行代码，亦不增删改导航结构。
- 不改变：页面路由、页头动作、表单控件、空态、错误态、确认面、用户可见文案与按钮层级。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号） | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 控制面重负载、并发暴涨或长 SSE 缓冲超时易导致在线问数 `502/503/504` 或静默中断 | 每次更新后通过 Tier 1／Tier 2 强制验证同窗问数零 `502/503/504`、长 SSE 保活不落 `504` 与故障窗吞吐保有率 ≥90% | ↑ | `SC-01`、`SC-03`、`SC-04` | — |
| P2 治理方 | 宽角色保存内存冲高替换、写窗列表 `503`、并发写秒拒 `503`、行级策略页 60s `504` 与批量启用超时易在迭代中回归 | 每次更新先跑 15–20 分钟 Day-0 阻断层，覆盖宽角色保存、写窗读、并发写排队、行级策略 Tab 与批量表启用 | ↑ | `SC-01`、`SC-02`、`SC-03`、`SC-07` | — |
| P3 运维方 | 缺统一跨版本 `runs/` 纵向压测档案，难以判断当前版本在 `2C/4Gi`、`4C/4Gi`、`4C/8Gi` 下的冗余边界 | 每次跑次留存 `gitSha`、`imageId`、哨兵 `summary.json`、峰值 RSS 与两档资源对比，支持跨提交趋势对比 | ↑ | `SC-04`、`SC-05`、`SC-06` | — |
| P4 管理层 | 稳定性提升缺乏统一可追溯的高水位压测对比表 | 可直接查阅 `runs/` 历史记录与 `INDEX.md` 最新判定 | ＝ | `SC-01`–`SC-07` | — |

无 `↓` 项。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条不改运行代码；每个压测场景均强制要求已授权纯 MCP 问数与前台治理主路径保持可用。 |
| 2 | 拒绝／限流门禁是否有合法逃生路径？ | 是。超队写返回 `409 ACCESS_WRITE_BUSY`（保留草稿、稍后重试成交）；写窗内展示读返回 `200`（带 `stale` 标头）而非阻断式 `503`。 |
| 3 | 验收是否同时覆盖约束生效与合法用户可用？ | 是。既测超队拒绝、撤权 2s 截断与控制面重启隔离，也测同窗合法纯 MCP 事实行返回与前台保存成交。 |
| 4 | 是否避免以小样本或「重试成功」掩盖高水位卡死？ | 是。全程挂载 `stability-sentinel.mjs --mode=gate`，并强制要求 `target-3m`／`target-10k` 水位，lean 档一律 `BLOCKED`。 |

## 1. 压力合同与分层门禁

本压测基准遵循 [`DEVELOPMENT.md`](../governance/DEVELOPMENT.md#修复后验证分层day-0-与长周期强制) 的「Day-0 第一梯队、长周期高压第二梯队」原则，按三层串行推进；**任一层出现阻断性 `FAIL`，停止进入下一层并记录失败跑次**：

### 1.1 全局不变量（贯穿全部三层）

1. **单一冻结镜像**：一次更新只构建一份候选镜像，三层复用同一 `imageId`／`gitSha`，通过 Compose override 切换资源档与独立卷（带 `--no-build`）。
2. **全程伴随硬哨兵**：每个测试层后台运行 `node scripts/uat/stability-sentinel.mjs --mode=gate`（15s 采样），退出码必须为 **`0`**：
   - 非预期 `502/503/504` = **0**；
   - `/api/readyz` 200 率 = **100%**；
   - 无 `uptimeS` 回退（除 `SC-04` 显式注入的控制面子进程重启外）；
   - 无连续 3 轮 `eventLoop.p99Ms > 250ms`，无单次 `eventLoop.maxMs > 1000ms`。
3. **双端硬取证**：WebUI 面必用真实前台 Chrome `1920×1080`（浏览器可见耗时与 API 耗时分列）；涉及写／高压／故障注入的用例，同窗必验纯 MCP `lucy_query` 返回预期事实行。

### 1.2 验收项矩阵（`SC-01`–`SC-08`）

| SC | 对应 UAT 用例 | 层级与水位档 | 对靶历史 503／504 故障与高水位目标 | 核心通过门槛 |
|---|---|---|---|---|
| **SC-01** | `HWS-01` | Tier 1（Day-0）<br>`target-3m` · `2C/4Gi` | 宽角色保存内存冲高替换 + 写窗列表读 `503 DISPLAY_SNAPSHOT_BUSY` + 同窗问数中断 | 宽角色 `uat_role_wide_3k`（2,800 表／200 行级策略／500 引用 Agent）前台预览与保存均 `200`（无 60s `504`、零谓词复制）；控制面零 `webui-replace`（RSS < 576 MiB）；写窗并发列表读 `503` = 0（返 `200` + `X-Lucy-Display-State: stale`）；同窗纯 MCP 返回事实行 |
| **SC-02** | `HWS-02` | Tier 1（Day-0）<br>`target-3m` · `2C/4Gi` | 并发写零等待 `503 PUBLISH_COORDINATOR_BUSY` + 紧内存下 `ktx-daemon` OOM `500` | 2 笔重叠角色写经有界排队均 `200` 成交（不秒抛 `503`，不堆积至网关 `504`）；第 3 笔超队写立即返 `409 ACCESS_WRITE_BUSY` 且保留草稿、槽释放后重试 `200`；容器 `OOMKilled=false`、`ktx-daemon` 零重启 |
| **SC-03** | `HWS-03` | Tier 1（Day-0）<br>`target-3m` · `2C/4Gi` | 宽角色行级策略页 60s 网关 `504` + 公开 MCP 长连接 SSE 30s 缓冲 `504` | 宽角色（≥200 表）切入行级策略 Tab 5s 内模板／预览 POST = 0（页面 <1s 可见），单表搜索 `requestedOnly=true` <2s 返 `200`（零 `504`）；公开 MCP 长 SSE 越过 35s 不断开（零 `504 RESPONSE_TIMEOUT`），撤权后 ≤2s 截断 |
| **SC-04** | `HWS-04` | Tier 2（并发高压）<br>`target-3m` · `4C/4Gi` vs `4C/8Gi` | 用户并发水位跃升（200→300→500 活跃 Agent）叠加控制面高压／崩溃引发雪崩 `503/504` | 两档同条件执行 `C20 → C35 → C50` 真实多 Token 纯 MCP 持续问数（关联 `UAT-MIP`），同窗注入控制面持续高压与 1 次控制面子进程强杀重启：数据面 `7879` 全程 `502/503/504` = 0，故障窗有效吞吐保有率 ≥ 同档健康基线的 **90%**，留存两档峰值 RSS／P95／P99 与冗余选档结论 |
| **SC-05** | `HWS-05` | Tier 2（冷穿透）<br>`target-3m` · `4C/4Gi` 或 `4C/8Gi` | 换代后高并发冷读雪崩 + 使用概况／访问日志冷读阻塞事件循环致探针 `503` | 换代瞬间 20 路并发冷 MCP 请求仅触发 1 次底层目录共建；同窗前台冷打开 `/admin/usage`（≥500 Agent）与 `/admin/audit`（7 天 ≥10,000 问询／100 万行）均 `200` 无超时，哨兵全程 `readyz=200`、`eventLoop.p99Ms ≤ 250ms` |
| **SC-06** | `HWS-06` | Tier 3（万表冷启）<br>`target-10k` · `2C/4Gi`（及 `4C/8Gi` 对照） | 万表（发现 ≥10k／启用 ≥8k／宽角色 ≥5k）+ 百万审计下冷启动超时与 `webui-replace` `503` | `check:target-10k` 退出 0 的隔离卷冷重启一次就绪，零 `webui-replace`／`startup_deadline`／curl reset；就绪后 5 分钟哨兵 `readyz` 100% `200`；前台打开 `uat_role_wide_5k` 与 `/tables` 正常渲染、零 `503/504` |
| **SC-07** | `HWS-07` | Tier 3（批量写极限）<br>`scale` / `target-10k` · `2C/4Gi` | 一次性批量启用 2,000–5,000 张表撞网关 `504` 或引发 KTX 连环重载 `503` | 前台批量勾选 2,000–5,000 张表启用落盘，单次请求不超 60s 撞 `504`、有进度／回执；仅触发受控单次生效，同窗持续纯 MCP `lucy_query` 100% 成交、零 `503` |
| **SC-08** | `GOV3-05`（固定用例，v1.1；用例正文随 GOV3 套件过审登记） | 联合（REQ-0172 W2 与 REQ-0171 W3 交付后）<br>`target-3m` · `2C/4Gi` | Agent、角色、令牌三页 20 并发混压含写入 | 全程伴随 `stability-sentinel.mjs --mode=gate` 且退出码 `0`；页面与纯 MCP 同窗成交；状态分列符合统一架构合同 §5；跑次按 §3 归档。`GOV3-03`（576 MiB 暂停期间主路径可用）跑次同样全程伴随硬哨兵，但不作本套件 SC |

## 2. 核心流程（伪代码）

```text
runHighWatermarkStressSuite(candidateGitSha, candidateImageId):
  // Gate 0: 冻结单一候选镜像，启动 split + WAL + 2C/4Gi 隔离栈并核验 target-3m 水位
  assert(ensureAndCheck("target-3m", resources="2C/4Gi") == 0)
  sentinel = startBackground("stability-sentinel.mjs --mode=gate")

  // Tier 1: Day-0 一票否决层（约 15–20 分钟）
  r1 = runSerial([HWS_01_wideRoleSaveAndReadZero503, HWS_02_concurrentWriteQueue, HWS_03_rowPolicyAndSseZero504])
  if anyFail(r1) or stopAndCheck(sentinel) != 0:
    archiveRun("FAIL", tierCovered="Tier 1", evidence=r1)
    return FAIL   // 立即阻断，禁止进入 Tier 2 / Tier 3

  // Tier 2: 用户高水位并发 × 控制面高压与重启（4C/4Gi vs 4C/8Gi 配对）
  for profile in ["4C/4Gi", "4C/8Gi"]:
    recreateWithNoBuild(candidateImageId, profile)
    sentinel = startBackground("stability-sentinel.mjs --mode=gate")
    r2[profile] = runSerial([HWS_04_concurrencyC20toC50WithControlFault, HWS_05_coldDedupAndHeavyAdminPages])
    assert(stopAndCheck(sentinel) == 0)

  // Tier 3: 万表新水位（独立 target-10k 隔离卷，复用同一候选镜像）
  assert(ensureAndCheck("target-10k", resources="2C/4Gi", project="lucy-retest-10k") == 0)
  r3 = runSerial([HWS_06_target10kColdRestartAndWideRole5k, HWS_07_bulkTableOnboard2kTo5k])

  archiveRun(aggregateVerdict(r1, r2, r3), gitSha=candidateGitSha, imageId=candidateImageId)
```

## 3. 跑次归档与跨版本对比规则

1. 每次更新执行后，必须在 `docs/qa/uat/suites/high-watermark-503-504-stress/runs/` 下新建独立跑次文件 `YYYY-MM-DD-<executor>-<tag>.md`（禁止覆盖历史跑次）。
2. 跑次必须如实登记：`gitSha`、`gitDirty`、`imageId`、资源档位、伴随哨兵退出码与 `summary.json` 路径、WebUI 前台与 API 分列耗时、以及逐项判定（`PASS`／`PASS WITH GAP`／`FAIL`／`BLOCKED`）。
3. 仅跑完 Tier 1（Day-0）且未跑 Tier 2／Tier 3 时，跑次可如实留档，但套件总判定在 `INDEX.md` 中**不得**标为全量 `PASS`（按缺口标 `NOT PASS` 或 `PASS WITH GAP` 并写明仅覆盖 Tier 1）。
