# Cases — UAT-SUITE-WRITE-WINDOW-ZERO-503

规模前置见 [fixtures.md](fixtures.md) 与 [scale-baseline.md §1.3](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138)。全部必做用例须在隔离栈 **`target-3m` + `2C/2Gi`** 下执行。缺水位、缺 `REQ-0138` 造数／断言、或 Spec 开发未落地 → 记 **`BLOCKED`**，禁止缩夹具凑绿。

响应头合同对齐 Spec v0.3：**只用** `X-Lucy-Display-State: stale` + `X-Lucy-Display-Reason: write_pending`（及可选 `X-Lucy-Display-Age-Ms`／`X-Lucy-Display-Generation`／`Server-Timing: degraded;desc=stale`）。**禁止**断言 `X-Lucy-Snapshot-State` 或 JSON `snapshotState: "stale_write_pending"`。

## UAT-WWZ-R0 — 环境与 `target-3m` 门禁前置

1. 核对隔离栈容器 `HostConfig.NanoCpus ≤ 2e9` 且 `HostConfig.Memory ≤ 2Gi`，记录 `gitSha`、`gitDirty`、`lucyVersion`。
2. 核对目录水位：≥12 连接、≥40 Schema、≥3,200 **启用**表、≥200 张 RLS 表（覆盖 ≥60 Role）、≥200 Role、≥500 Agent、≥1,500 Token。优先 `node scripts/uat/check-uat-scale-baseline.mjs --profile target-3m`；若 profile 尚未落地（`REQ-0138`），须手核 COUNT 并在跑次写明「手核」——任一项不足＝本套件 **`BLOCKED`**。
3. 启动 `node scripts/uat/stability-sentinel.mjs --mode=gate`（15s 采样）贯穿整套用例。
4. 期望：环境健康，水位达标，哨兵正常起跑。

## UAT-WWZ-01 — 写期间并发展示读零 503（SC-01）

1. 发起真实大目录 Role／Agent 保存（修改关联 ≥2,000 表的测试 Role 或等价大写），连续 ≥5 轮，每轮间隔 ≥2s。**逐轮记录写请求墙钟 duration**；中位数须落在 **5–12s**（否则本条 FAIL 或 `BLOCKED`——禁止短写冒充写窗）。
2. 写窗内由 10 个并发会话请求**展示快照只读**接口（如 `GET /api/admin/roles`、`GET /api/admin/agents`、概览只读等；**不含**编辑页写前详情／`dryRun`／权限预览）。
3. 核对：
   - 全部并发展示读中 `503`／`DISPLAY_SNAPSHOT_BUSY`（`reason=write_pending`）计数 = **0**；
   - 写锁持有期命中的读响应 HTTP `200`，JSON body 结构相对热态**不变**；
   - 响应头含 `X-Lucy-Display-State: stale` 与 `X-Lucy-Display-Reason: write_pending`。
4. 负控：同窗故意打编辑页写前详情或 `dryRun`——**不得**仅凭陈旧列表快照成交（见 WWZ-06）。

## UAT-WWZ-02 — 写提交后快照收敛与 `D_max`（SC-02）

1. 在 WWZ-01 每次写返回 `200` 后的 1 秒内，发起展示只读请求，核对刚修改字段可见且 `snapshotEpoch`／`X-Lucy-Display-Generation` 严格前进，无永久陈旧锁死。
2. **增量对账失败路径**（开发落地后）：故意制造脏路径对账失败夹具，断言 fail-closed 全量回退后展示读收敛正确。
3. **`D_max=180s`**：用受控写锁挂死夹具（仅隔离栈）使 `write_pending` 连续 >180s，断言出现 `X-Lucy-Display-Prolonged: 1`，且页面提示升级为「长时间未更新」／等价文案，并有 P1-81 假活观测上报痕迹；无法注入＝本子项 `BLOCKED`（不得跳过不记账）。

## UAT-WWZ-03 — 后台全目录扫描降噪 A/B（SC-03）

1. 同一 `target-3m` 卷上分别采集改前基线与改后候选：静置 5 分钟（无配置写入）的 `display-snapshot` `stat()`／`readFile()` 计数与磁盘 I/O。
2. 期望：改后 5 分钟内文件元数据／全量哈希系统调用较改前下降 **≥ 95%**；执行一次真实语义／Role 写提交后，仅对变更路径做增量摘要。

## UAT-WWZ-04 — RLS 目录编译与双纪元（SC-04）

1. 在 200 Role × 200 RLS 表夹具下，连续触发 3 次同 `catalogEpoch` 策略缓存读取／编译，记录 `_schema/*.yaml` 的 `stat()` 次数与编译耗时 → 命中缓存时串行 `stat()` = **0**。
2. **仅**改 `access.yaml`（递增 `permissionGeneration`）后，核对 `_schema` 字段目录缓存**未**被误杀（同 `catalogEpoch` 仍可 0 `stat()` 命中）。
3. 修改 1 张 RLS 表的 Schema Manifest 并发布（递增 `catalogEpoch`），验证字段／变更准确生效且旧目录不被错用。

## UAT-WWZ-05 — 伴随哨兵红线与清理（SC-05）

1. 结束 `stability-sentinel.mjs --mode=gate`，核查 `summary.json`。
2. 期望：退出码 **0**；非预期 502/503 = **0**；`/api/readyz` 200 率 = **100%**；无连续 3 轮 `eventLoop.p99Ms > 250ms`；无单次 `maxMs > 1000ms`。
3. 清理本次临时测试 Role，核对基线计数恢复。

## UAT-WWZ-06 — 展示浏览器臂 + 豁免 fresh + MCP（SC-06）

1. **前台浏览器（必做）**：Chrome 1920×1080、`visibilityState=visible`，在写窗内打开 Role 列表／概览等只读页；断言出现 P1-75 既有「配置保存中／当前展示上一版」类轻提示；记录导航→提示可见计时，与 API 耗时**分列**。禁止只用 HTTP 主张本条 WebUI 面 PASS。
2. **豁免路径**：同写窗内对 Role／Agent 编辑页发起写前详情首读、`dryRun`、权限预览——须走 fresh／受控等待，**不得**静默使用陈旧展示快照作为编辑底稿。
3. **MCP**：写窗内用合法 Token 对「写提交后应撤销／应放行」的 Agent 发 `lucy_query`（或等价）；鉴权结果须与**实时策略**一致，不得因展示页仍显示旧 Role 而放行已撤权查询。展示与鉴权分歧须可观测。
