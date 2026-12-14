# Cases — UAT-SUITE-HIGH-WATERMARK-503-504-STRESS

> 合同真源：[Spec](../../../../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)（SC-01–08，08 为条件项）；环境与水位引用：[fixtures.md](fixtures.md) 与 [scale-baseline.md](../../scale-baseline.md)。
>
> **完整基准**按 HWS-R0 → Tier 1 → Tier 2 → Tier 3 串行。Tier 1 未全绿不得进后续层，任一硬门失败即停并归档。独立定向验证遵循 [suite](suite.md)，不续接已失败的全套跑次。

---

## HWS-R0 — 镜像冻结、三进程核验与伴随哨兵起跑（Gate 0）

定向执行将下列资源、水位检查、端口和入口替换为所选档实际值，仅查该档。完整基准起点如下。

1. 使用隔离 Compose 项目 `lucy-retest-split` 构建并启动 `split + WAL + 2C/4Gi` 栈（具体命令见 [fixtures.md](fixtures.md) §1，复用镜像务必带 `--no-build`）。
2. 记录 `/api/health` 返回的 `gitSha`、`gitDirty`、`lucyVersion`、`imageId`，并确认容器内进程树包含 `lucy-supervisor` + `ktx-daemon` + `lucy-mcp-proxy` + `lucy-control-plane`。
3. 执行 `npm run uat:scale-baseline:check:target-3m`，确认退出码 **`0`**。水位不足时按 [新卷预检](fixtures.md#新卷预检) 补齐后复验。
4. 启动全程伴随稳定性哨兵（贯穿当前层，层结束时 `SIGINT` 落盘）：
   ```bash
   node scripts/uat/stability-sentinel.mjs \
     --mode=gate \
     --base-url="http://127.0.0.1:55177" \
     --mcp-url="http://127.0.0.1:57882/mcp" \
     --admin-id="admin" \
     --password-file="/path/to/private/admin-password.txt" \
     --log="inbox/retest-sentinel/sentinel.jsonl" \
     --out="inbox/retest-sentinel/summary.json"
   ```
5. **期望**：`check:target-3m` 退出 `0`；三进程在线；合法纯 MCP 预检返回事实行、无效凭据返回 `401`；哨兵正常采样。缺环境或证据记 BLOCKED，已证实的产品违约记 FAIL。

---

## Tier 1：Day-0 案发现场快验（约 15–20 分钟｜`target-3m` + `2C/4Gi`）

### HWS-01 — 宽角色保存零进程替换 + 写窗列表读零 503 + 同窗问数（SC-01）

- **对靶故障**：[2026-12-01 授权写拖死进程](../../../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)、[2026-11-26 大目录写窗读 503](../../../../lessons/2026-11-26-large-catalog-role-write-blocks-display-reads.md)、12-03 `WRC-01`/`CDP-08` 宽角色预览触发控制面替换。
- **操作步骤**：
  1. 真实前台 Chrome `1920×1080` 登录并打开 `/admin/roles/uat_role_wide_3k`（≥2,800 表／200 行级策略／≥500 引用 Agent）。
  2. 勾选新增 1 个工具或表 → 点击「保存权限配置」触发预览抽屉 → 点击「确认保存」；记录页面里程碑耗时与 `preview-row-policy`／`PATCH` API 耗时。
  3. 保存写窗期间，以 200ms 间隔并发轮询 `GET /api/admin/roles` 与 `GET /api/admin/agents`。
  4. 同写窗内用已授权纯 MCP 凭据执行 1 笔 `lucy_query`（如 `superstore_orders` 聚合）。
- **硬通过判据**：
  - 预览与 `PATCH` 均返回 `200`（请求体组内谓词无笛卡尔复制，无 `final_rows_limit_exceeded`，无 60s 网关 `504`）；
  - 控制面进程树 RSS `< 576 MiB`，PID 保持不变、**零 `webui-replace`**；
  - 并发展示读 **`503`／`DISPLAY_SNAPSHOT_BUSY` 计数 = 0**（写窗内命中返回 `200` + `X-Lucy-Display-State: stale`）；
  - 同窗纯 MCP `lucy_query` 正常返回预期事实行。

### HWS-02 — 重叠配置写有界排队准入 + 超队诚实 409 + 零 OOM（SC-02）

- **对靶故障**：[2026-11-26 并发写零等待 503](../../../../lessons/2026-11-26-large-catalog-role-write-blocks-display-reads.md)、[2026-12-01 第一笔写撞锁 503／KTX Killed 500](../../../../lessons/2026-12-01-fix-day0-probe-deferred-to-night.md)。
- **操作步骤**：
  1. 在 target-3m、2C/4Gi 下用三个独立会话修改不同角色，确认一执行、一等待的有效容量。同步发起三笔最终 PATCH，以发布锁实际到达顺序识别超队者，剔除 dryRun 与 preview 对到达顺序的影响。
  2. 记录请求 ID、排队、受理、响应、错误码与草稿。必须证明槽满时确有第三笔到达，不能指定 _c 必须失败。等待两笔完成后仅重试被拒原稿。
  3. 核对容器 `OOMKilled` 状态与 `ktx-daemon` PID。
- **硬通过判据**：
  - 实际准入的 2 笔经有界排队均返回 `200` 且回读生效（不秒抛 `503 PUBLISH_COORDINATOR_BUSY`，且等待总时长不越过网关 60s 引发 `504`）；
  - 唯一超队请求立即返回 `409 ACCESS_WRITE_BUSY`（带 `Retry-After`、前台草稿不丢），槽释放后重试返回 `200`；
  - 容器 `OOMKilled=false`，`ktx-daemon` 零重启／零 Killed。

### HWS-03 — 宽角色行级策略页零 504 + 公开 MCP 长 SSE 保活零 504（SC-03）

- **对靶故障**：`REQ-0189` 客户 186 表宽角色行级策略页 60s 网关 `504`、`REQ-0171` T07 公开 MCP 长 SSE 30s 缓冲 `504 RESPONSE_TIMEOUT`。
- **操作步骤**：
  1. 真实前台 Chrome `1920×1080` 打开宽角色（≥200 表，若起本地 Hive 栈则优先测 Hive 宽角色），切入「行级策略」Tab，静置观察 5s 内的 Network 请求；随后在搜索框搜索单张表名触发预览，记录浏览器与 API 分列耗时。
  2. 使用已授权 Agent 凭据向公开 MCP 发起 `GET /mcp` 建立长连接 SSE，持续保持 >35s（越过有限缓冲时限）。
  3. 对该 Agent 执行权限收窄／撤权，测量下游 SSE 连接关闭耗时。
- **硬通过判据**：
  - 切入行级策略 Tab 后 5s 内模板批量／预览 POST **请求数 = 0**，页面 <1s 可见；搜索单表 `requestedOnly=true` API **<2s 返回 `200`**（零 `504`）；
  - 长 SSE 越过 35s 仍保持开放（**零 `504 RESPONSE_TIMEOUT`**）；撤权后 **≤2s** 内下游流被主动截断，随后同凭据 `initialize` 返回 `403`。

---

## Tier 2：用户高水位 × 控制面故障混压（约 45–60 分钟｜`4C/4Gi` vs `4C/8Gi`）

### HWS-04 — 阶梯并发水位摸高（`C20→C35→C50`）与控制面故障窗吞吐保有率（SC-04）

- **对靶风险**：用户活跃水位大幅抬升（日常 200 → 高峰 300–500 活跃 Agent）超出原单机冗余，叠加控制面负载或崩溃引发数据面雪崩 `502/503/504`（关联 `REQ-0171 SC-09` 与 `UAT-MIP`）。
- **操作步骤**：
  1. 在同一 `target-3m` 卷上分时切换 `4C/4Gi` 与 `4C/8Gi`（见 [fixtures.md](fixtures.md) §2），两档使用完全一致的题组、多枚独立已授权 Agent 凭据与到达参数：
  2. 先按 `C20 → C35 → C50` 阶梯测定常态健康基线的正确率、P95／P99 与有效吞吐；
  3. 在最高达标并发档持续发压期间，**同窗注入控制面持续高压**（循环宽角色预览／保存与目录扫描），并执行 **1 次强杀 `lucy-control-plane` 子进程**（由监督器自动拉起）。
- **硬通过判据**：
  - 公开 MCP 数据面（`7879`）全程 **`502/503/504` = 0**；
  - 控制面高压及重启恢复窗内，MCP 按时返回正确结果的**有效吞吐保有率 ≥ 同档健康基线的 90%**；
  - 如实留存 `4C/4Gi` 与 `4C/8Gi` 的最高达标档、峰值 RSS、P95／P99、OOM=0 与单机推荐冗余档结论。

### HWS-05 — 高并发冷缓存去重与重管理页冷读事件循环看守（SC-05）

- **对靶故障**：[2026-11-13 7 天访问日志阻塞事件循环](../../../../lessons/2026-11-13-audit-read-blocks-event-loop.md)、[2026-11-23 名册与 MCP 握手长尾](../../../../lessons/2026-11-23-roster-busy-and-mcp-latency.md)、`REQ-0173` 同代冷穿透。
- **操作步骤**：
  1. 触发 1 次角色或语义变更使代次前进后，立即并发打入 **20 路**同代冷 MCP 请求（`lucy_catalog` / `lucy_query`），记录后台目录构建次数。
  2. 同窗使用真实前台 Chrome `1920×1080` 冷打开 `/admin/usage`（使用概况，≥500 Agent）与 `/admin/audit`（访问日志，默认 7 天 ≥10,000 问询／100 万调用行），分别记录浏览器与 API 耗时。
- **硬通过判据**：
  - 20 路同代冷请求仅触发 **1 次**底层目录共建；
  - 两张管理重页均 `200` 正常渲染、无超时／无 `503`；
  - 伴随哨兵退出码 **`0`**（全程 `/api/readyz` 100% `200`，无连续 3 轮 `eventLoop.p99Ms > 250ms` 或单次 `maxMs > 1000ms`）。

---

## Tier 3：万表新水位（`target-10k`）冷启与批量写极限（约 30–40 分钟）

### HWS-06 — 万表冷启动稳态与 5,000 表宽角色打开（SC-06）

- **对靶风险**：`REQ-0186` B1 跑次 Finding 1（10k 表 + `2C/4Gi` 冷启出现 `webui-replace`／`startup_deadline`／health flaky）及历史 [2026-11-17 冷启动探针超时 502/503](../../../../lessons/2026-11-17-k8s-upgrade-event-loop-readiness-timeout.md)。
- **分进程冷启证据**：`REQ-0171 / D171-06` 已登记万表 split + WAL 启动在监听前发生控制面 RSS 替换。HWS-06 复验时留存目录扫描、首次就绪及控制面代次证据。[万表冷启动诊断](../control-data-plane-decoupling/runs/2026-12-07-req0202-target10k-cold-start-diagnosis/report.md)
- **操作步骤**：
  1. 启动独立 `lucy-retest-10k` 隔离栈并确认 `npm run uat:scale-baseline:check:target-10k` 退出 `0`（发现 ≥10,000／启用 ≥8,000／`uat_role_wide_5k` ≥5,000）。
  2. 先在 `2C/4Gi` 门禁档执行 `docker restart lucy-retest-10k-lucy-1`，采样启动后 0–5 分钟的 `/api/livez`、`/api/readyz` 与容器日志（若 `2C/4Gi` 复现替换，再切 `4C/8Gi` 补测对照组以界定冗余底线）。
  3. 就绪后用真实前台 Chrome `1920×1080` 打开 `/admin/roles/uat_role_wide_5k` 与 `/tables`，分列记录浏览器与 API 耗时。
- **硬通过判据**：
  - 冷启动一次就绪，**零 `webui-replace`、零 `startup_deadline`、零 curl reset**；
  - 就绪后 5 分钟内哨兵 `readyz` 100% `200`；
  - 前台打开 5,000 表宽角色与 8,000+ 已启用表页正常渲染、零 `503`／`504`。

### HWS-07 — 大批量表启用（2,000–5,000 表）写韧性与同窗问数（SC-07）

- **对靶风险**：大批量勾选启用表导致单请求超 60s 网关 `504` 或触发 KTX 连环重载 `503`（对靶 `REQ-0162`）。
- **操作步骤**：
  1. 在已核实可写的 target-10k、2C/4Gi 下，前台 Chrome 批量勾选 2,000–5,000 张表，读结构后一次保存。固定待启用集合及前后数量，记录进度、浏览器与 API 耗时、落盘和运行时生效回执。
  2. 先以独立 SQL 固定不受启用影响的合法查询真值。读结构、预置停用、启用与恢复窗口各自统计，每秒独立发起纯 MCP 查询，不等上笔返回。记录首发时间、请求 ID、响应、行集摘要和最大等待，按同一时钟对齐重载锁获取与释放。
- **硬通过判据**：
  - 批量启用具备进度／回执并最终 `200` 落盘，**单次 HTTP 请求不撞 60s 网关 `504`**；
  - 仅触发受控单次生效，不打崩 `ktx-daemon`，同窗持续纯 MCP 问数 **成功率 100%、零 `503`**。

  - 启用锁内须有首发样本，分列窗口内发起数、成功数与恢复后完成数。零命中记缺证，重试不抵消原失败。核对每笔协议结果和完整事实，HTTP 200 内嵌错误同样失败。停用与恢复各自的锁不得混算为启用重复生效。
  - [当前等待实现](../../../../../webui/server/runtime/mcp-process-work.ts)仅对表启用重载在准入前等待，上限为剩余期限与 5 秒较小值，最多 128 个等待请求。用受控时钟和单测覆盖截止、断连清理、队列满、非表重载与释放后重新准入，不为这些边界重复造万表。实现上限不构成合法请求 503 豁免。

### SC-08 条件联验

REQ-0172 W2 与 REQ-0171 W3 均交付后关联 GOV3-05。在 target-3m、2C/4Gi 下验证三页 20 并发含写、同窗合法 MCP 与状态分列，硬哨兵全程退出 0。缺前置记 NOT RUN。GOV3-03 也须全程硬哨兵，不替代 05。
